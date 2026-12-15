import {canApplyChapterOrganization, prepareChapterOrganization} from './chapter-organization.ts';
import type {ChapterRecoveryPlan} from './chapter-recovery.ts';
import {canExportVersion, prepareVersionExport} from './version-export.ts';
import {diffVersionText} from './version-text-diff.ts';
import type {Chapter, Project, Version} from './types.ts';

export type FragmentRestorePlan = ChapterRecoveryPlan;
export type FragmentChange = {
  chapterIndex: number;
  sourceIndex: number;
  start: number;
  end: number;
  current: string;
  saved: string;
};

const maxChapters = 300;
const maxChanges = 500;
const maxUnits = 500_000;

const validId = (id: unknown): id is string => typeof id === 'string' && Boolean(id.trim());
const copyChapter = ({id, title, body}: Chapter): Chapter => ({id, title, body});

export function prepareFragmentRestore(project: Project, versionId: string): FragmentRestorePlan | null {
  if (!validId(versionId)) return null;
  const current = prepareChapterOrganization(project);
  if (!current) return null;
  const source = prepareVersionExport(project, versionId)?.version;
  return source && source.chapters.length <= maxChapters ? {...current, source} : null;
}

export function canApplyFragmentRestore(project: Project, plan: FragmentRestorePlan): boolean {
  return Boolean(plan && canApplyChapterOrganization(project, plan) &&
    canExportVersion(project, {projectId: plan.projectId, version: plan.source}) &&
    plan.source.chapters.length <= maxChapters);
}

function validChapters(chapters: Chapter[]): boolean {
  if (!Array.isArray(chapters) || chapters.length < 1 || chapters.length > maxChapters) return false;
  const ids = new Set<string>();
  for (const chapter of chapters) {
    if (!chapter || !validId(chapter.id) || ids.has(chapter.id) ||
        typeof chapter.title !== 'string' || typeof chapter.body !== 'string') return false;
    ids.add(chapter.id);
  }
  return true;
}

/** Diff only shared, changed bodies. Indices refer to the two original arrays, even after reordering. */
export function listFragmentChanges(plan: FragmentRestorePlan):
  {ok: true; changes: FragmentChange[]} | {ok: false; error: string} {
  if (!plan || !validId(plan.projectId) || typeof plan.title !== 'string' ||
      !validId(plan.beforeVersionId) || !validId(plan.afterVersionId) || plan.beforeVersionId === plan.afterVersionId ||
      !plan.source || !validId(plan.source.id) || plan.source.id === plan.beforeVersionId || plan.source.id === plan.afterVersionId ||
      typeof plan.source.label !== 'string' || typeof plan.source.date !== 'string' ||
      (plan.source.title !== undefined && typeof plan.source.title !== 'string') ||
      !validChapters(plan.chapters) || !validChapters(plan.source.chapters)) {
    return {ok: false, error: '稿件或存稿信息无效，请重新选择存稿。'};
  }
  const sourceIndices = new Map(plan.source.chapters.map((chapter, index) => [chapter.id, index]));
  const pairs: {chapterIndex: number; sourceIndex: number}[] = [];
  let units = 0;
  for (const [chapterIndex, chapter] of plan.chapters.entries()) {
    const sourceIndex = sourceIndices.get(chapter.id);
    if (sourceIndex === undefined) continue;
    const saved = plan.source.chapters[sourceIndex].body;
    if (chapter.body === saved) continue;
    units += chapter.body.length + saved.length;
    if (units > maxUnits) return {ok: false, error: '有差异的共有章节两侧正文合计超过 500000 个 UTF-16 单位，无法恢复片段。'};
    pairs.push({chapterIndex, sourceIndex});
  }

  const changes: FragmentChange[] = [];
  for (const {chapterIndex, sourceIndex} of pairs) {
    const current = plan.chapters[chapterIndex].body;
    const saved = plan.source.chapters[sourceIndex].body;
    let offset = 0;
    let group: FragmentChange | undefined;
    for (const part of diffVersionText(current, saved)) {
      if (part.kind === 'equal') {
        group = undefined;
        offset += part.text.length;
        continue;
      }
      if (!group) {
        if (changes.length >= maxChanges) return {ok: false, error: '正文差异超过 500 处，请选择差异较少的存稿。'};
        group = {chapterIndex, sourceIndex, start: offset, end: offset, current: '', saved: ''};
        changes.push(group);
      }
      if (part.kind === 'delete') {
        group.current += part.text;
        offset += part.text.length;
        group.end = offset;
      } else {
        group.saved += part.text;
      }
    }
  }
  return {ok: true, changes};
}

/** Rebuild from the original offsets. Never accept caller-supplied ranges or preview text. */
function restoreSelection(plan: FragmentRestorePlan, indices: readonly number[]) {
  if (!Array.isArray(indices) || !indices.length || indices.length > maxChanges) return null;
  const result = listFragmentChanges(plan);
  if (!result.ok) return null;
  const selected = new Set<number>();
  for (const index of indices) {
    if (!Number.isInteger(index) || index < 0 || index >= result.changes.length || selected.has(index)) return null;
    selected.add(index);
  }
  const changes = result.changes.filter((_, index) => selected.has(index));
  const chapters = plan.chapters.map(copyChapter);
  let i = 0;
  while (i < changes.length) {
    const {chapterIndex} = changes[i];
    const original = plan.chapters[chapterIndex].body;
    const parts: string[] = [];
    let cursor = 0;
    while (i < changes.length && changes[i].chapterIndex === chapterIndex) {
      const {start, end, current, saved} = changes[i++];
      if (start < cursor || original.slice(start, end) !== current) return null;
      parts.push(original.slice(cursor, start), saved);
      cursor = end;
    }
    parts.push(original.slice(cursor));
    chapters[chapterIndex].body = parts.join('');
  }
  if (chapters.every((chapter, index) => chapter.body === plan.chapters[index].body)) return null;
  return {chapters, selectedChapter: changes[0].chapterIndex};
}

export function previewFragmentRestore(plan: FragmentRestorePlan, indices: readonly number[]): Chapter[] | null {
  return restoreSelection(plan, indices)?.chapters ?? null;
}

/** Apply on a caller-owned clone. The caller publishes it only after persistence succeeds. */
export function applyFragmentRestore(project: Project, plan: FragmentRestorePlan, indices: readonly number[]): boolean {
  if (!canApplyFragmentRestore(project, plan)) return false;
  const result = restoreSelection(plan, indices);
  if (!result) return false;
  const date = new Date().toISOString();
  const before: Version = {id: plan.beforeVersionId, label: '恢复片段前的稿件', title: plan.title,
    date, chapters: plan.chapters.map(copyChapter)};
  const after: Version = {id: plan.afterVersionId, label: '恢复片段后的稿件', title: plan.title,
    date, chapters: result.chapters.map(copyChapter)};
  project.versions = [...project.versions, before, after];
  project.chapters = result.chapters;
  project.selectedChapter = result.selectedChapter;
  project.docMode = 'read';
  project.editorBaseline = null;
  project.editorVersionId = null;
  project.editorVersionCompare = false;
  project.updatedAt = date;
  return true;
}
