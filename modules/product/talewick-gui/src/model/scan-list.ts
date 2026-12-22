import type {ComparisonEntry} from './comparison-overview.ts';
import type {ScanRecords} from './scan-queue.ts';

export type ListKind = 'all' | 'pending' | 'error';
export type ListItem = {
  id: string;
  kind: 'pending' | 'error';
  entry: ComparisonEntry;
  attempts: number;
  reason: string;
};

type Neighbors = {prev?: string; next?: string};

/** Use all search matches in comparison order, before applying any list pagination. */
export function buildScanList(
  entries: readonly ComparisonEntry[], records: ScanRecords, attempts: ReadonlyMap<string, number>, kind: ListKind,
): {items: ListItem[]; neighbors: Map<string, Neighbors>} {
  const items: ListItem[] = [];
  const neighbors = new Map<string, Neighbors>();
  for (const entry of entries) {
    const {id} = entry;
    if (neighbors.has(id)) continue;
    neighbors.set(id, {});
    const result = records.get(id);
    if (result && result.status !== 'error') continue;
    const status = result ? 'error' : 'pending';
    if (kind !== 'all' && kind !== status) continue;
    items.push({
      id, kind: status, entry, attempts: attempts.get(id) ?? 0,
      reason: result ? result.reason : '本章尚未核对。',
    });
  }

  // The cursor points at the first list item at or after this chapter. Skip self
  // between the two lookups so even chapters outside the list can navigate it.
  let cursor = 0;
  for (const [id, links] of neighbors) {
    if (cursor > 0) links.prev = items[cursor - 1].id;
    if (items[cursor]?.id === id) cursor++;
    if (cursor < items.length) links.next = items[cursor].id;
  }
  return {items, neighbors};
}
