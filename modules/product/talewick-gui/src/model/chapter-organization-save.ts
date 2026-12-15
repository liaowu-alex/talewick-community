import {applyFragmentRestore, type FragmentRestorePlan} from './fragment-restore.ts';
import {applyReplace, type ReplacePlan, type ReplaceQuery} from './manuscript-replace.ts';
import {saveState} from './store.ts';
import {applyChapterOrganization, type ChapterOrganizationPlan} from './chapter-organization.ts';
import {applyChapterRecovery, type ChapterRecoveryPlan} from './chapter-recovery.ts';
import type {AppState, Chapter, Project} from './types.ts';

export type ChapterOrganizationSaveResult = {ok: true; state: AppState} | {ok: false; error: string};

type Persist = (next: AppState) => {ok: boolean; error?: string};
export function persistChapterOrganization(
  current: AppState,
  plan: ChapterOrganizationPlan,
  chapters: readonly Chapter[],
  persist: Persist = saveState,
): ChapterOrganizationSaveResult {
  return persistManuscriptChange(current, plan.projectId, project => applyChapterOrganization(project, plan, chapters), persist);
}

export function persistChapterRecovery(
  current: AppState,
  plan: ChapterRecoveryPlan,
  ids: readonly string[],
  afterId: string | null,
  persist: Persist = saveState,
): ChapterOrganizationSaveResult {
  return persistManuscriptChange(current, plan.projectId, project => applyChapterRecovery(project, plan, ids, afterId), persist);
}

export function persistFragmentRestore(
  current: AppState,
  plan: FragmentRestorePlan,
  indices: readonly number[],
  persist: Persist = saveState,
): ChapterOrganizationSaveResult {
  return persistManuscriptChange(current, plan.projectId, project => applyFragmentRestore(project, plan, indices), persist);
}

export function persistManuscriptReplace(
  current: AppState,
  plan: ReplacePlan,
  query: ReplaceQuery,
  indices: readonly number[],
  persist: Persist = saveState,
): ChapterOrganizationSaveResult {
  return persistManuscriptChange(current, plan.projectId, project => applyReplace(project, plan, query, indices), persist);
}

/** Persist both snapshots and the new manuscript before exposing the change to the workspace. */
function persistManuscriptChange(current: AppState, projectId: string, apply: (project: Project) => boolean, persist: Persist): ChapterOrganizationSaveResult {
  try {
    if (current.activeProjectId !== projectId) return {ok: false, error: '当前作品已切换，请重新选择稿件。'};
    const next = structuredClone(current);
    const matches = next.projects.filter(project => project.id === projectId);
    if (matches.length !== 1 || !apply(matches[0])) {
      return {ok: false, error: '存稿、当前稿件或任务状态已变化，或选择无效。请取消后重新核对。'};
    }
    // A previous quotation refers to offsets in the old manuscript.
    next.quote = '';
    delete next.quoteSource;
    const result = persist(next);
    if (!result.ok) return {ok: false, error: result.error || '章节变更未保存，请检查本地存储后重试。'};
    return {ok: true, state: next};
  } catch {
    return {ok: false, error: '章节变更未保存，请检查本地存储后重试。'};
  }
}
