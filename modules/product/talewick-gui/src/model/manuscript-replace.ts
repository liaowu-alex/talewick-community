import {
  canApplyChapterOrganization, prepareChapterOrganization, type ChapterOrganizationPlan,
} from './chapter-organization.ts';
import {MANUSCRIPT_MATCH_LIMIT} from './manuscript-find.ts';
import type {Chapter, Project, Version} from './types.ts';

export type ReplacePlan = ChapterOrganizationPlan;
export type ReplaceQuery = {find: string; replacement: string; chapterId: string | null};
export type ReplaceHit = {chapterId: string; chapterIndex: number; start: number; end: number};

export const prepareReplace = prepareChapterOrganization;
export const canApplyReplace = canApplyChapterOrganization;

const validId = (value: unknown): value is string => typeof value === 'string' && Boolean(value.trim());
const copyChapter = ({id, title, body}: Chapter): Chapter => ({id, title, body});

function queryError(query: ReplaceQuery): string | null {
  if (!query || typeof query.find !== 'string' || typeof query.replacement !== 'string') return '请检查查找文字和替换内容。';
  if (!query.find.length) return '请输入查找文字。';
  for (const text of [query.find, query.replacement]) {
    if (text.length > 200) return '查找文字和替换内容各不能超过 200 个 UTF-16 单位。';
    // for...of yields a surrogate code unit only when it is unpaired.
    for (const character of text) {
      if ('\r\n\v\f\u0085\u2028\u2029'.includes(character)) return '查找文字和替换内容只能是单行，不能含换行符。';
      const point = character.codePointAt(0)!;
      if (point >= 0xd800 && point <= 0xdfff) return '查找文字或替换内容含有不完整的字符，请重新输入。';
    }
  }
  return null;
}

/** Search original bodies only. Offsets are UTF-16, end exclusive. */
export function findReplaceHits(plan: ReplacePlan, query: ReplaceQuery):
  {ok: true; hits: ReplaceHit[]} | {ok: false; error: string} {
  const error = queryError(query);
  if (error) return {ok: false, error};
  const invalid = {ok: false, error: '稿件信息无效，请重新打开查找替换。'} as const;
  if (!plan || !validId(plan.projectId) || typeof plan.title !== 'string' ||
      !validId(plan.beforeVersionId) || !validId(plan.afterVersionId) || plan.beforeVersionId === plan.afterVersionId ||
      !Array.isArray(plan.chapters) || !plan.chapters.length || plan.chapters.length > 300) return invalid;
  const ids = new Set<string>();
  const hits: ReplaceHit[] = [];
  for (const [chapterIndex, chapter] of plan.chapters.entries()) {
    if (!chapter || !validId(chapter.id) || ids.has(chapter.id) ||
        typeof chapter.title !== 'string' || typeof chapter.body !== 'string') return invalid;
    ids.add(chapter.id);
    if (query.chapterId !== null && query.chapterId !== chapter.id) continue;
    const {body} = chapter;
    let start = body.indexOf(query.find);
    while (start !== -1) {
      if (hits.length === MANUSCRIPT_MATCH_LIMIT) {
        return {ok: false, error: `匹配超过 ${MANUSCRIPT_MATCH_LIMIT} 处，请缩小查找范围或输入更长的查找文字。`};
      }
      const end = start + query.find.length;
      hits.push({chapterId: chapter.id, chapterIndex, start, end});
      start = body.indexOf(query.find, end);
    }
  }
  if (query.chapterId !== null && !ids.has(query.chapterId)) return {ok: false, error: '请选择有效的查找范围。'};
  return {ok: true, hits};
}

/** Recompute offsets from the snapshot, never from a previous preview or caller-provided text. */
function buildReplacement(plan: ReplacePlan, query: ReplaceQuery, indices: readonly number[]) {
  if (!Array.isArray(indices) || !indices.length || indices.length > MANUSCRIPT_MATCH_LIMIT) return null;
  const result = findReplaceHits(plan, query);
  if (!result.ok || query.find === query.replacement) return null;
  const selected = new Set<number>();
  for (const index of indices) {
    if (!Number.isInteger(index) || index < 0 || index >= result.hits.length || selected.has(index)) return null;
    selected.add(index);
  }
  const hits = result.hits.filter((_, index) => selected.has(index));
  const chapters = plan.chapters.map(copyChapter);
  let i = 0;
  while (i < hits.length) {
    const {chapterIndex} = hits[i];
    const original = plan.chapters[chapterIndex].body;
    const parts: string[] = [];
    let cursor = 0;
    while (i < hits.length && hits[i].chapterIndex === chapterIndex) {
      const {start, end} = hits[i++];
      parts.push(original.slice(cursor, start), query.replacement);
      cursor = end;
    }
    parts.push(original.slice(cursor));
    chapters[chapterIndex].body = parts.join('');
  }
  return {chapters, selectedChapter: hits[0].chapterIndex};
}

export function previewReplace(plan: ReplacePlan, query: ReplaceQuery, indices: readonly number[]): Chapter[] | null {
  return buildReplacement(plan, query, indices)?.chapters ?? null;
}

/** Apply to a caller-owned project clone. Publish only after successful persistence. */
export function applyReplace(project: Project, plan: ReplacePlan, query: ReplaceQuery, indices: readonly number[]): boolean {
  if (!canApplyReplace(project, plan)) return false;
  const result = buildReplacement(plan, query, indices);
  if (!result) return false;
  const date = new Date().toISOString();
  const before: Version = {id: plan.beforeVersionId, label: '替换正文前的稿件', title: plan.title,
    date, chapters: plan.chapters.map(copyChapter)};
  const after: Version = {id: plan.afterVersionId, label: '替换正文后的稿件', title: plan.title,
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
