import assert from 'node:assert/strict';
import test from 'node:test';
import {compareBatches} from './scan-comparison.ts';
import {batchComparisonText} from './scan-comparison-text.ts';
import type {BatchResults, ResultRow} from './scan-results.ts';

function batch(size: number, attempt: number): BatchResults {
  const rows = Array.from({length:size}, (_, index): ResultRow => ({
    id:'private-' + index, order:index + 1, kind:'error', status:'error', attempts:attempt,
    before:'旧章' + index, after:'章名\n\u202e' + index, reason:'超限\r请检查',
    get body(): never {throw new Error('must not read text');},
  } as ResultRow));
  return {rows, stopped:false, hidden:0, counts:{matched:0, context:0, error:size, ineligible:0, unprocessed:0}};
}

test('comparison download preserves both ordinals, all filtered pages and sanitized metadata', () => {
  const previous = batch(13, 1);
  const current = batch(12, 3);
  current.rows.shift();
  current.rows.forEach((row, i) => {row.order = i + 1;});
  const comparison = compareBatches(previous, current);
  const text = batchComparisonText(comparison, 'persistent')!;
  assert.match(text, /导出范围 · 仍失败 · 共 11 章/);
  assert.match(text, /上次第 12 项 · 失败 · 累计核对 1 次/);
  assert.match(text, /本次第 11 项 · 失败 · 累计核对 3 次/);
  assert.match(text, /超限 请检查\n来源：旧章11\n目标：章名  11/);
  assert.doesNotMatch(text, /private-|旧章0\b|旧章12|[\r\u202e]/);
  assert.equal(batchComparisonText(comparison, 'first'), null);
});

test('absent sides, interrupted tasks and successful retries are distinct in exported text', () => {
  const previous = batch(3, 1);
  const current = batch(3, 2);
  current.rows[0].id = 'new-id';
  Object.assign(current.rows[1], {status:'unprocessed', attempts:1, reason:'已停止'});
  Object.assign(current.rows[2], {status:'context', reason:''});
  const comparison = compareBatches(previous, current);
  const all = batchComparisonText(comparison, 'all')!;
  assert.match(all, /本次未纳入\n上次第 1 项/);
  assert.match(all, /上次未纳入\n本次第 1 项/);
  assert.match(batchComparisonText(comparison, 'unprocessed')!, /本次第 2 项 · 未执行 · 累计核对 1 次/);
  assert.match(batchComparisonText(comparison, 'resolved')!, /本次第 3 项 · 仅上下文/);
  assert.doesNotMatch(all, /new-id|private-/);
});
