import { createContext, useContext } from 'react';
import type { AppState, Chapter } from '@/model/types';
import type {ChapterOrganizationPlan} from '@/model/chapter-organization';
import type {FragmentRestorePlan} from '@/model/fragment-restore';
import type {ReplacePlan, ReplaceQuery} from '@/model/manuscript-replace';
import type {ChapterRecoveryPlan} from '@/model/chapter-recovery';

export interface WorkspaceActions {
  state: AppState;
  update: (recipe: (draft: AppState) => void) => void;
  notify: (message: string) => void;
  openProject: (id: string) => void;
  startNew: () => void;
  restoreFragments?: (plan: FragmentRestorePlan, indices: readonly number[]) => {ok: boolean; error?: string};
  replaceText?: (plan: ReplacePlan, query: ReplaceQuery, indices: readonly number[]) => {ok: boolean; error?: string};
  recoverChapters?: (plan: ChapterRecoveryPlan, ids: readonly string[], afterId: string | null) => {ok: boolean; error?: string};
  organizeChapters?: (plan: ChapterOrganizationPlan, chapters: readonly Chapter[]) => {ok: boolean; error?: string};
}

export const WorkspaceContext = createContext<WorkspaceActions | null>(null);
export function useWorkspace() {
  const value = useContext(WorkspaceContext);
  if (!value) throw new Error('Talewick workspace is not initialized.');
  return value;
}
