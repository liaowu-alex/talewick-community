import assert from 'node:assert/strict';
import test from 'node:test';
import type {ChapterScan} from './chapter-hit-scan.ts';
import {planBatch, sameBatch} from './scan-batch.ts';
import {planFollowup} from './scan-followup.ts';
import {buildScanList, type ListItem} from './scan-list.ts';
import {captureResults, filterResults, type ResultRow} from './scan-results.ts';

function row(id: string, status: ResultRow['status'], order = 1): ResultRow {
  return {id, status, order, kind: 'pending', attempts: 0, reason: '旧记录', before: '旧名', after: '同名'};
}

function item(id: string, attempts = 0): ListItem {
  return {
    id, attempts, kind: attempts ? 'error' : 'pending', reason: attempts ? '最新失败' : '尚未核对',
    entry: {
      id, beforeIndex: 2, afterIndex: 0, moved: true, kinds: ['moved', 'edited'],
      before: {id, title: '旧名', get body(): string { throw new Error('read saved text'); }},
      after: {id, title: '同名', get body(): string { throw new Error('read current text'); }},
    },
  };
}

const ids = (items: readonly ListItem[]) => items.map(task => task.id);

test('only failed or unprocessed rows still outstanding qualify, in batch order with live intent', () => {
  const rows = (['matched', 'error', 'ineligible', 'unprocessed', 'error', 'context', 'unprocessed'] as const)
    .map((status, i) => row(String(i), status, i + 1));
  const current = [item('outside'), item('6', 2), item('5'), item('3'), item('2'), item('1', 4), item('0')];
  const {available, plan, skipped} = planFollowup(rows, current, new Set());
  assert.deepEqual(ids(available), ['1', '3', '6']);
  assert.deepEqual(plan.items.map(task => [task.id, task.kind, task.attempts, task.reason]), [
    ['1', 'error', 4, '最新失败'], ['3', 'pending', 0, '尚未核对'], ['6', 'error', 2, '最新失败'],
  ]);
  assert.deepEqual([plan.pending, plan.errors, plan.hidden, skipped], [1, 2, 0, 4]);
});

test('filter covers every result page; exclusions neither enlarge scope nor count as skipped or hidden', () => {
  const current = Array.from({length: 37}, (_, i) => item(String(i)));
  const original = planBatch(current, new Set(ids(current)));
  const records = new Map<string, ChapterScan>();
  for (const {id} of current) records.set(id, Number(id) % 2 ? {status: 'context'} : {status: 'error', reason: '失败'});
  const batch = captureResults(original, 36, records, new Map());
  const rows = filterResults(batch, 'error');
  const live = buildScanList(current.map(task => task.entry).reverse(), records, new Map(), 'all').items;
  const excluded = new Set(['0', '16', '34', '36', 'outside']);
  const {available, plan, skipped} = planFollowup(rows, live, excluded);
  assert.equal(available.length, 18);
  assert.deepEqual(ids(available), rows.map(r => r.id));
  assert.deepEqual(ids(plan.items), rows.filter(r => !excluded.has(r.id)).map(r => r.id));
  assert.deepEqual([plan.pending, plan.errors, plan.hidden, skipped], [0, 15, 0, 0]);
  assert.deepEqual([...excluded], ['0', '16', '34', '36', 'outside']);
  assert.equal(planFollowup(rows, live, new Set()).plan.items.length, 18);
});

test('empty, resolved, non-actionable and fully excluded inputs never expand to all work', () => {
  const empty = {items: [], pending: 0, errors: 0, hidden: 0};
  const rows = [row('a', 'error'), row('b', 'unprocessed', 2)];
  const current = [item('outside'), item('a', 1)];
  assert.deepEqual(planFollowup([], current, new Set()), {available: [], plan: empty, skipped: 0});
  assert.deepEqual(planFollowup(rows, [], new Set()), {available: [], plan: empty, skipped: 2});
  assert.deepEqual(planFollowup([row('a', 'matched')], current, new Set()), {available: [], plan: empty, skipped: 1});
  const excluded = planFollowup(rows, current, new Set(['a']));
  assert.deepEqual(ids(excluded.available), ['a']);
  assert.equal(excluded.skipped, 1);
  assert.deepEqual(excluded.plan, empty);
});

test('deduplication uses exact IDs and first valid live task, rejecting malformed list data', () => {
  const rows = [' x ', 'x', '__proto__', 'x', ' ', 'bad', 'missing'].map((id, i) => row(id, 'error', i + 1));
  const current = [item('__proto__', 1), item('x', -1), item('x', 2), item('x', 3), item(' x '),
    item(' '), {...item('other'), id: 'bad'}];
  const {available, plan, skipped} = planFollowup(rows, current, new Set([' x ']));
  assert.deepEqual(ids(available), [' x ', 'x', '__proto__']);
  assert.deepEqual(plan.items.map(task => [task.id, task.attempts]), [['x', 2], ['__proto__', 1]]);
  assert.deepEqual([plan.hidden, skipped], [0, 4]);
});

test('old preview survives later retries, while a fresh plan detects intent and attempt drift', () => {
  const rows = Object.freeze([Object.freeze(row('a', 'unprocessed'))]);
  const current = [item('a')];
  const preview = planFollowup(rows, current, new Set());
  current[0].kind = 'error';
  current[0].attempts = 1;
  const retry = planFollowup(rows, current, new Set());
  assert.equal(preview.available[0].kind, 'pending');
  assert.equal(preview.plan.items[0].attempts, 0);
  assert.equal(sameBatch(preview.plan, retry.plan), false);
  current[0].attempts++;
  assert.equal(sameBatch(retry.plan, planFollowup(rows, current, new Set()).plan), false);
});

test('a stopped follow-up can resume from its own snapshot without reviving prior exclusions', () => {
  const rows = ['done', 'retry', 'later', 'omitted'].map((id, i) => row(id, 'unprocessed', i + 1));
  const current = [item('later'), item('retry', 2), item('omitted'), item('done')];
  const first = planFollowup(rows, current, new Set(['omitted']));
  const records = new Map<string, ChapterScan>([
    ['done', {status: 'matched'}], ['retry', {status: 'error', reason: '先前失败'}],
  ]);
  const attempts = new Map([['done', 1], ['retry', 2]]);
  const stopped = captureResults(first.plan, 1, records, attempts);
  const live = buildScanList(current.map(task => task.entry), records, attempts, 'all').items;
  const next = planFollowup(stopped.rows, live, new Set());
  assert.deepEqual(next.plan.items.map(task => [task.id, task.kind, task.attempts]), [
    ['retry', 'error', 2], ['later', 'pending', 0],
  ]);
  assert.deepEqual([next.plan.hidden, next.skipped], [0, 1]);
});
