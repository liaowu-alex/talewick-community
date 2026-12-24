import type {BatchPlan} from './scan-batch.ts';
import type {ScanRecords} from './scan-queue.ts';

export type ResultStatus = 'matched' | 'context' | 'ineligible' | 'error' | 'unprocessed';
export type ResultFilter = 'all' | ResultStatus;
export type ResultRow = {
  id: string;
  order: number;
  kind: 'pending' | 'error';
  status: ResultStatus;
  attempts: number;
  reason: string;
  before: string;
  after: string;
};
export type BatchResults = {
  rows: ResultRow[];
  hidden: number;
  stopped: boolean;
  counts: Record<ResultStatus, number>;
};

export const resultLabels: Record<ResultFilter, string> = {
  all: '全部结果', matched: '涉及改动', context: '仅上下文',
  ineligible: '不适用', error: '失败', unprocessed: '未执行',
};

function position(chapter: {title: string} | undefined, index: number): string {
  if (!chapter) return '无此章';
  return `第 ${index + 1} 章「${chapter.title.trim() ? chapter.title : '未命名章节'}」`;
}

/** Capture only the confirmed tasks. An old failure outside the executed prefix
 * belongs to an earlier run and must not be reported as this batch's outcome. */
export function captureResults(
  plan: BatchPlan, processed: number, records: ScanRecords, attempts: ReadonlyMap<string, number>,
): BatchResults {
  const rows: ResultRow[] = [];
  const counts = {matched: 0, context: 0, ineligible: 0, error: 0, unprocessed: 0};
  const seen = new Set<string>();
  const end = Number.isSafeInteger(processed) ? processed : 0;
  for (const [index, item] of plan.items.entries()) {
    const {id, kind, entry} = item;
    if (seen.has(id)) continue;
    seen.add(id);
    let status: ResultStatus = 'unprocessed';
    let reason = '本批次已停止，未执行本章核对。';
    if (index < end) {
      const result = records.get(id);
      status = result?.status ?? 'error';
      if (!result) reason = '未取得本章核对结果。';
      else if (result.status === 'error' || result.status === 'ineligible') reason = result.reason;
      else reason = '';
    }
    rows.push({
      id, order: rows.length + 1, kind, status, attempts: attempts.get(id) ?? item.attempts, reason,
      before: position(entry.before, entry.beforeIndex),
      after: position(entry.after, entry.afterIndex),
    });
    counts[status]++;
  }
  return {rows, hidden: plan.hidden, stopped: counts.unprocessed > 0, counts};
}

export function filterResults(batch: BatchResults, filter: ResultFilter): ResultRow[] {
  return batch.rows.filter(row => filter === 'all' || row.status === filter).map(row => ({...row}));
}
