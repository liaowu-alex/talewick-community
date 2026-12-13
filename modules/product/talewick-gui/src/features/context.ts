import { createContext, useContext } from 'react';
import type { AppState, Chapter } from '@/model/types';
import type {ChapterOrganizationPlan} from '@/model/chapter-organization';
import type {ChapterRecoveryPlan} from '@/model/chapter-recovery';

export interface WorkspaceActions {
  state: AppState;
  update: (recipe: (draft: AppState) => void) => void;
  notify: (message: string) => void;
  openProject: (id: string) => void;
  startNew: () => void;
  recoverChapters?: (plan: ChapterRecoveryPlan, ids: readonly string[], afterId: string | null) => {ok: boolean; error?: string};
  organizeChapters?: (plan: ChapterOrganizationPlan, chapters: readonly Chapter[]) => {ok: boolean; error?: string};
}

export const WorkspaceContext = createContext<WorkspaceActions | null>(null);
export function useWorkspace() {
  const value = useContext(WorkspaceContext);
  if (!value) throw new Error('Talewick workspace is not initialized.');
  return value;
}
