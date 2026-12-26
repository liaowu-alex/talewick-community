import {changeLabels, filterChanges, type BatchComparison, type ChangeFilter} from './scan-comparison.ts';
import {resultLabels, type ResultRow} from './scan-results.ts';
import {field} from './scan-results-text.ts';

function describe(label: string, row?: ResultRow) {
  if (!row) return label + '未纳入';
  const reason = row.reason ? ' · 原因 ' + field(row.reason) : '';
  return [
    `${label}第 ${row.order} 项 · ${resultLabels[row.status]} · 累计核对 ${row.attempts} 次${reason}`,
    '来源：' + field(row.before), '目标：' + field(row.after),
  ].join('\n');
}

/** Both sides are from confirmed batches. Never consult live attempts or the checklist. */
export function batchComparisonText(comparison: BatchComparison, filter: ChangeFilter) {
  const rows = filterChanges(comparison, filter);
  if (!rows.length) return null;
  const lines = [
    '两次批次对比',
    `导出范围 · ${changeLabels[filter]} · 共 ${rows.length} 章`,
    '未纳入表示不在该批次范围内。未执行表示已纳入，但停止前尚未核对。',
    '仅记录两次批次当时的文字核对结果，不反映此后的单章核对或文学质量。',
  ];
  for (const {kind, previous, current} of rows) {
    lines.push('', changeLabels[kind], describe('上次', previous), describe('本次', current));
  }
  return lines.join('\n') + '\n';
}
