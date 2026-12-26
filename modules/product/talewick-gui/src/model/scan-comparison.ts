import type {BatchResults, ResultRow} from './scan-results.ts';

export type ChangeKind = 'resolved' | 'persistent' | 'failed' | 'first' | 'checked' | 'ineligible' | 'unprocessed' | 'omitted';
export type ChangeFilter = 'all' | ChangeKind;
export type ChangeRow = {id: string; kind: ChangeKind; previous?: ResultRow; current?: ResultRow};
export type BatchComparison = {rows: ChangeRow[]; counts: Record<ChangeKind, number>};

export const changeLabels: Record<ChangeFilter, string> = {
  all: '全部变化', resolved: '失败已解决', persistent: '仍失败', failed: '本次失败',
  first: '首次核对成功', checked: '重新核对成功', ineligible: '本次不适用',
  unprocessed: '本次未执行', omitted: '本次未纳入',
};

function classify(previous: ResultRow | undefined, current: ResultRow): ChangeKind {
  if (current.status === 'unprocessed' || current.status === 'ineligible') return current.status;
  if (current.status === 'error') return previous?.status === 'error' ? 'persistent' : 'failed';
  // Both matched and context mean the scan completed, regardless of the hit count.
  if (previous?.status === 'error') return 'resolved';
  return current.kind === 'pending' ? 'first' : 'checked';
}

function copyResult({id, order, kind, status, attempts, reason, before, after}: ResultRow): ResultRow {
  return {id, order, kind, status, attempts, reason, before, after};
}

/** Map insertion order keeps the first occurrence in each batch and appends new IDs last. */
export function compareBatches(previous: BatchResults, current: BatchResults): BatchComparison {
  const byId = new Map<string, ChangeRow>();
  for (const row of previous.rows) {
    if (!byId.has(row.id)) byId.set(row.id, {id: row.id, kind: 'omitted', previous: copyResult(row)});
  }
  for (const row of current.rows) {
    const existing = byId.get(row.id);
    if (existing?.current) continue;
    const kind = classify(existing?.previous, row);
    if (existing) {
      existing.kind = kind;
      existing.current = copyResult(row);
    } else {
      byId.set(row.id, {id: row.id, kind, current: copyResult(row)});
    }
  }
  const rows = [...byId.values()];
  const counts = {resolved: 0, persistent: 0, failed: 0, first: 0, checked: 0, ineligible: 0, unprocessed: 0, omitted: 0};
  for (const row of rows) counts[row.kind]++;
  return {rows, counts};
}

export function filterChanges(comparison: BatchComparison, filter: ChangeFilter): ChangeRow[] {
  return comparison.rows.filter(row => filter === 'all' || row.kind === filter).map(({id, kind, previous, current}) => {
    const row: ChangeRow = {id, kind};
    if (previous) row.previous = copyResult(previous);
    if (current) row.current = copyResult(current);
    return row;
  });
}
