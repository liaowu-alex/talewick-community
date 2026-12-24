import assert from 'node:assert/strict';
import test from 'node:test';
import type {BatchResults, ResultRow} from './scan-results.ts';
import {batchResultsText} from './scan-results-text.ts';

function sample(): BatchResults {
  const rows = Array.from({length:12}, (_, i): ResultRow => ({
    id:'INTERNAL_' + i, order:i + 1, kind:'error', attempts:i === 11 ? 1 : 2,
    status:i === 11 ? 'unprocessed' : i === 2 ? 'matched' : 'error',
    reason:i === 11 ? '批次已停止' : i === 2 ? '' : '超限\n请检查',
    before:'旧章' + (i + 1), after:'同名\r\n章\u202e',
  }));
  return {rows, counts:{error:10, matched:1, unprocessed:1, ineligible:0, context:0}, hidden:3, stopped:true};
}

test('all filtered pages use original numbering without exposing IDs or other result rows', () => {
  const batch = sample();
  const text = batchResultsText(batch, 'error')!;
  assert.match(text, /已处理 11 \/ 12 章 · 未执行 1 章 · 筛选外跳过 3 章/);
  assert.match(text, /导出范围 · 失败 · 共 10 章/);
  assert.deepEqual([...text.matchAll(/^(\d+)\. /gm)].map(m=>Number(m[1])), [1,2,4,5,6,7,8,9,10,11]);
  assert.match(text, /旧章11\n目标：同名  章\n原因：超限 请检查/);
  assert.doesNotMatch(text, /旧章3\b|旧章12|INTERNAL|[\r\u202e]/);
});

test('a prior failure skipped on stop is unprocessed and an empty subset has no file', () => {
  const batch = sample();
  assert.equal(batchResultsText(batch, 'context'), null);
  const text = batchResultsText(batch, 'unprocessed')!;
  assert.match(text, /12\. 计划重试 · 未执行 · 累计核对 1 次/);
  assert.doesNotMatch(text, /超限|INTERNAL/);
  assert.equal(batchResultsText(batch, 'all')!.split('来源：').length, 13);
});
