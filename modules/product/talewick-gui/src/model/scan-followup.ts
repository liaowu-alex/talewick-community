import {planBatch, type BatchPlan} from './scan-batch.ts';
import type {ListItem} from './scan-list.ts';
import type {ResultRow} from './scan-results.ts';

export type FollowupPlan = {available: ListItem[]; plan: BatchPlan; skipped: number};

/** Pass all pages of the filtered results and the unfiltered live work list.
 * The old batch determines order and eligibility, the live list determines intent. */
export function planFollowup(
  rows: readonly ResultRow[], current: readonly ListItem[], excluded: ReadonlySet<string>,
): FollowupPlan {
  const candidates = new Set<string>();
  for (const row of rows) {
    if (row.status === 'error' || row.status === 'unprocessed') candidates.add(row.id);
  }

  // Reuse batch validation and first-valid-ID deduplication before offering a task.
  const live = new Map(planBatch(current, candidates).items.map(item => [item.id, item]));
  const available: ListItem[] = [];
  const selected = new Set<string>();
  for (const id of candidates) {
    const item = live.get(id);
    if (!item) continue;
    available.push(item);
    if (!excluded.has(id)) selected.add(id);
  }
  return {available, plan: planBatch(available, selected), skipped: rows.length - available.length};
}
