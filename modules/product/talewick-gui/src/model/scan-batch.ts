import type {ListItem} from './scan-list.ts';

export type BatchPlan = {items: ListItem[]; pending: number; errors: number; hidden: number};

function validItem(item: ListItem): boolean {
  return typeof item?.id === 'string' && Boolean(item.id.trim()) && item.entry?.id === item.id &&
    (item.kind === 'pending' || item.kind === 'error') && Number.isSafeInteger(item.attempts) && item.attempts >= 0;
}

/** Intersect all pages of the current filter with the selection, in list order. */
export function planBatch(items: readonly ListItem[], selected: ReadonlySet<string>): BatchPlan {
  const plan: BatchPlan = {items: [], pending: 0, errors: 0, hidden: selected.size};
  const seen = new Set<string>();
  for (const item of items) {
    if (!validItem(item) || !selected.has(item.id) || seen.has(item.id)) continue;
    const {id, kind, attempts, entry, reason} = item;
    seen.add(id);
    // Capture the preview fields without copying or reading chapter bodies.
    plan.items.push({id, kind, attempts, entry, reason});
    if (kind === 'pending') plan.pending++;
    else plan.errors++;
    plan.hidden--;
  }
  return plan;
}

/** The caller supplies one row, one page, or all filtered pages. Other selections survive. */
export function selectBatch(
  selected: ReadonlySet<string>, items: readonly ListItem[], checked: boolean,
): ReadonlySet<string> {
  const next = new Set(selected);
  for (const item of items) {
    if (!validItem(item)) continue;
    if (checked === true) next.add(item.id);
    else if (checked === false) next.delete(item.id);
  }
  return next;
}

/** Compare the preview with a fresh plan before submitting its nonempty queue. */
export function sameBatch(a: BatchPlan, b: BatchPlan): boolean {
  if (a.pending !== b.pending || a.errors !== b.errors || a.hidden !== b.hidden ||
      a.items.length !== b.items.length) return false;
  return a.items.every((item, index) => {
    const other = b.items[index];
    return item.id === other.id && item.kind === other.kind && item.attempts === other.attempts;
  });
}
