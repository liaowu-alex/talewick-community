import type {ChapterScan} from './chapter-hit-scan.ts';
import type {ComparisonEntry} from './comparison-overview.ts';

export type ScanView = 'all' | 'matched' | 'error' | 'pending';
export type ScanRecords = ReadonlyMap<string, ChapterScan>;
type ScanKind = 'error' | 'pending';

function eligible(records: ScanRecords, id: string, kind: ScanKind): boolean {
  return kind === 'pending' ? !records.has(id) : kind === 'error' && records.get(id)?.status === 'error';
}

/** Always follow comparison order, including after a chapter was scanned out of turn. */
export function scanEntries(entries: ComparisonEntry[], records: ScanRecords, view: ScanView): ComparisonEntry[] {
  if (view === 'all') return entries;
  return entries.filter(({id}) => view === 'matched' ? records.get(id)?.status === 'matched' : eligible(records, id, view));
}

/** Snapshot the IDs once per action. A failed retry must not rejoin the running queue. */
export function scanQueue(entries: ComparisonEntry[], records: ScanRecords, kind: ScanKind, targetId?: string): string[] {
  const ids = new Set<string>();
  for (const {id} of entries) {
    if (targetId !== undefined && id !== targetId) continue;
    if (id.trim() && eligible(records, id, kind)) ids.add(id);
  }
  return [...ids];
}

/** The caller owns search/session invalidation. Recheck the queued ID's status at publication. */
export function applyScanResult(records: ScanRecords, id: string, kind: ScanKind, result: ChapterScan): ScanRecords {
  if (!eligible(records, id, kind)) return records;
  return new Map(records).set(id, result);
}
