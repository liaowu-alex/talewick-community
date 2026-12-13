import {canApplyChapterOrganization, prepareChapterOrganization} from './chapter-organization.ts';
import {canExportVersion, prepareVersionExport, selectExportChapters} from './version-export.ts';
import type {Chapter, Project, Version} from './types.ts';

export type ChapterRecoveryPlan = {
  projectId: string;
  title: string;
  chapters: Chapter[];
  source: Version;
  beforeVersionId: string;
  afterVersionId: string;
};

const limit = 300;
const validId = (id: unknown): id is string => typeof id === 'string' && Boolean(id.trim());
const copyChapter = ({id, title, body}: Chapter): Chapter => ({id, title, body});

function hasMissingChapters(current: Chapter[], source: Chapter[]): boolean {
  if (current.length >= limit || source.length > limit) return false;
  const present = new Set(current.map(chapter => chapter.id));
  return source.some(chapter => !present.has(chapter.id));
}

/** Freeze the saved current manuscript and one historical version independently. */
export function prepareChapterRecovery(project: Project, versionId: string): ChapterRecoveryPlan | null {
  if (!validId(versionId)) return null;
  const current = prepareChapterOrganization(project);
  if (!current || current.chapters.length >= limit) return null;
  const source = prepareVersionExport(project, versionId)?.version;
  if (!source || !hasMissingChapters(current.chapters, source.chapters)) return null;
  return {...current, source};
}

export function canApplyChapterRecovery(project: Project, plan: ChapterRecoveryPlan): boolean {
  return Boolean(plan && canApplyChapterOrganization(project, plan) &&
    canExportVersion(project, {projectId: plan.projectId, version: plan.source}) &&
    hasMissingChapters(plan.chapters, plan.source.chapters));
}

/** A null anchor means the beginning. The caller selects the last current ID for append. */
export function previewChapterRecovery(
  plan: ChapterRecoveryPlan, ids: readonly string[], afterId: string | null,
): Chapter[] | null {
  if (!plan || !validId(plan.projectId) || typeof plan.title !== 'string' ||
      !validId(plan.beforeVersionId) || !validId(plan.afterVersionId) || plan.beforeVersionId === plan.afterVersionId ||
      !plan.source || !validId(plan.source.id) || plan.source.id === plan.beforeVersionId || plan.source.id === plan.afterVersionId ||
      typeof plan.source.label !== 'string' || typeof plan.source.date !== 'string' ||
      (plan.source.title !== undefined && typeof plan.source.title !== 'string') ||
      !Array.isArray(plan.source.chapters) || plan.source.chapters.length > limit ||
      !Array.isArray(plan.chapters) || !plan.chapters.length || !Array.isArray(ids) || !ids.length ||
      plan.chapters.length + ids.length > limit) return null;

  const present = new Set<string>();
  for (const chapter of plan.chapters) {
    if (!chapter || !validId(chapter.id) || present.has(chapter.id) ||
        typeof chapter.title !== 'string' || typeof chapter.body !== 'string') return null;
    present.add(chapter.id);
  }
  if (afterId !== null && !present.has(afterId)) return null;
  // Selection validates the entire source, projects detached fields and retains source order.
  const selected = selectExportChapters({projectId: plan.projectId, version: plan.source}, ids);
  if (!selected || selected.some(chapter => present.has(chapter.id))) return null;
  const result = plan.chapters.map(copyChapter);
  const index = afterId === null ? 0 : result.findIndex(chapter => chapter.id === afterId) + 1;
  result.splice(index, 0, ...selected);
  return result;
}

/** Apply to a caller-owned project clone. Persistence and publishing belong to the caller. */
export function applyChapterRecovery(
  project: Project, plan: ChapterRecoveryPlan, ids: readonly string[], afterId: string | null,
): boolean {
  if (!canApplyChapterRecovery(project, plan)) return false;
  const result = previewChapterRecovery(plan, ids, afterId);
  if (!result) return false;
  const date = new Date().toISOString();
  const before: Version = {id: plan.beforeVersionId, label: '取回章节前的稿件', title: plan.title,
    date, chapters: plan.chapters.map(copyChapter)};
  const after: Version = {id: plan.afterVersionId, label: '取回章节后的稿件', title: plan.title,
    date, chapters: result.map(copyChapter)};
  const selectedChapter = afterId === null ? 0 : plan.chapters.findIndex(chapter => chapter.id === afterId) + 1;
  project.versions = [...project.versions, before, after];
  project.chapters = result;
  project.selectedChapter = selectedChapter;
  project.docMode = 'read';
  project.editorBaseline = null;
  project.editorVersionId = null;
  project.editorVersionCompare = false;
  project.updatedAt = date;
  return true;
}
