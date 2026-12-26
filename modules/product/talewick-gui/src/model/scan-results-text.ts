import {filterResults, resultLabels, type BatchResults, type ResultFilter} from './scan-results.ts';

export function field(value: string) {
  return value.replace(/[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/gu, ' ').trim();
}

/** Export the recorded outcome, never the current scan or page. */
export function batchResultsText(batch: BatchResults, filter: ResultFilter) {
  const rows = filterResults(batch, filter);
  if (!rows.length) return null;
  const count = batch.rows.length;
  const lines = [
    `最近批次明细 · ${batch.stopped ? '已停止' : '已结束'}`,
    `已处理 ${count - batch.counts.unprocessed} / ${count} 章 · 未执行 ${batch.counts.unprocessed} 章 · 筛选外跳过 ${batch.hidden} 章`,
    `导出范围 · ${resultLabels[filter]} · 共 ${rows.length} 章`,
    '保留批次内的原序号和当时的累计核对次数。后续核对不会改写这份记录。',
  ];
  for (const row of rows) {
    lines.push('', `${row.order}. ${row.kind === 'pending' ? '计划首次核对' : '计划重试'} · ${resultLabels[row.status]} · 累计核对 ${row.attempts} 次`,
      `来源：${field(row.before)}`, `目标：${field(row.after)}`);
    if (row.reason) lines.push(`原因：${field(row.reason)}`);
  }
  return lines.join('\n') + '\n';
}
