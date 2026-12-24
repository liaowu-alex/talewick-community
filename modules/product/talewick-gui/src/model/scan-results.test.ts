import assert from 'node:assert/strict';
import test from 'node:test';
import type {ChapterScan} from './chapter-hit-scan.ts';
import type {BatchPlan} from './scan-batch.ts';
import type {ListItem} from './scan-list.ts';
import {captureResults, filterResults, resultLabels, type ResultStatus} from './scan-results.ts';

function task(id: string, kind: ListItem['kind'] = 'pending', attempts = 0): ListItem {
  return {
    id, kind, attempts, reason: 'OLD_REASON',
    entry: {
      id, beforeIndex: 5, afterIndex: 1, moved: true, kinds: ['moved', 'edited'],
      before: {id, title: ' 旧名🙂 ', get body(): string { throw new Error('read saved body'); }},
      after: {id, title: '新名', get body(): string { throw new Error('read current body'); }},
    },
  };
}

function batch(...items: ListItem[]): BatchPlan {
  const pending = items.filter(item => item.kind === 'pending').length;
  return {items, pending, errors: items.length - pending, hidden: 0};
}

test('stopping preserves confirmation order and separates old failures from actual batch outcomes', () => {
  const plan = batch(task('d', 'error', 2), task('a'), task('c'), task('b'), task('e', 'error', 4), task('f'));
  plan.hidden = 1;
  const records = new Map<string, ChapterScan>([
    ['hidden', {status: 'error', reason: 'HIDDEN'}],
    ['e', {status: 'error', reason: 'PREVIOUS_FAILURE'}],
    ['b', {status: 'error', reason: '本次失败'}],
    ['c', {status: 'ineligible', reason: '两侧正文相同'}],
    ['a', {status: 'context', before: {count: 0}}],
    ['d', {status: 'matched', after: {count: 2, first: {start: 8, number: 3}}}],
  ]);
  const attempts = new Map([['a', 1], ['b', 1], ['c', 1], ['d', 3], ['e', 4], ['hidden', 2]]);
  const result = captureResults(plan, 4, records, attempts);
  assert.equal(result.stopped, true);
  assert.equal(result.hidden, 1);
  assert.deepEqual(result.counts, {matched: 1, context: 1, ineligible: 1, error: 1, unprocessed: 2});
  assert.deepEqual(result.rows.map(r => [r.order, r.id, r.kind, r.status, r.attempts]), [
    [1, 'd', 'error', 'matched', 3], [2, 'a', 'pending', 'context', 1],
    [3, 'c', 'pending', 'ineligible', 1], [4, 'b', 'pending', 'error', 1],
    [5, 'e', 'error', 'unprocessed', 4], [6, 'f', 'pending', 'unprocessed', 0],
  ]);
  assert.equal(result.rows[2].reason, '两侧正文相同');
  assert.equal(result.rows[3].reason, '本次失败');
  assert.doesNotMatch(JSON.stringify(result), /PREVIOUS_FAILURE|OLD_REASON|HIDDEN/);
});

test('stopping before the first task never reads stale records and retains earlier attempt counts', () => {
  const plan = batch(task('a', 'error', 5), task('b'));
  const records = new Map<string, ChapterScan>();
  records.get = () => { throw new Error('unexpected lookup'); };
  const result = captureResults(plan, 0, records, new Map());
  assert.equal(result.stopped, true);
  assert.deepEqual(result.rows.map(r => [r.status, r.attempts]), [['unprocessed', 5], ['unprocessed', 0]]);
  assert.equal(result.counts.error, 0);
});

test('finished details contain only primitive metadata, detached from later scans and edits', () => {
  const item = task('a', 'error', 1);
  Object.defineProperty(item.entry, 'query', {enumerable: true, get() { throw new Error('read query'); }});
  const plan = batch(item);
  const failure: ChapterScan = {status: 'error', reason: '核对失败'};
  const records = new Map<string, ChapterScan>([['a', failure]]);
  const attempts = new Map([['a', 2]]);
  const result = captureResults(plan, 1, records, attempts);
  failure.reason = '已更新';
  records.set('a', {status: 'matched'});
  attempts.set('a', 3);
  item.entry.before!.title = '改名';
  item.entry.afterIndex = 40;
  item.kind = 'pending';
  plan.items.length = 0;
  plan.hidden = 10;
  assert.deepEqual(result, {
    stopped: false, hidden: 0,
    counts: {matched: 0, context: 0, ineligible: 0, error: 1, unprocessed: 0},
    rows: [{id: 'a', order: 1, kind: 'error', status: 'error', attempts: 2,
      reason: '核对失败', before: '第 6 章「 旧名🙂 」', after: '第 2 章「新名」'}],
  });
});

test('missing sides, whitespace titles and same-name chapters retain their own positions', () => {
  const added = task('new');
  added.entry.before = undefined;
  added.entry.after!.title = ' \t';
  const removed = task('gone');
  removed.entry.after = undefined;
  removed.entry.before!.title = '';
  const moved = task('same');
  moved.entry.before!.title = moved.entry.after!.title;
  const plan = batch(added, removed, moved);
  const records = new Map<string, ChapterScan>(plan.items.map(item => [item.id, {status: 'ineligible', reason: '不适用'}]));
  const result = captureResults(plan, 3, records, new Map());
  assert.deepEqual(result.rows.map(r => [r.before, r.after]), [
    ['无此章', '第 2 章「未命名章节」'], ['第 6 章「未命名章节」', '无此章'], ['第 6 章「新名」', '第 2 章「新名」'],
  ]);
  assert.equal(result.stopped, false);
});

test('repeated IDs use their first task; a missing executed record fails without shifting the prefix', () => {
  const plan = batch(task('__proto__'), task('__proto__', 'error', 2), task('x'), task(' x '));
  Object.freeze(plan.items);
  const records = new Map<string, ChapterScan>([['__proto__', {status: 'context'}], [' x ', {status: 'matched'}]]);
  const result = captureResults(plan, 3, records, new Map());
  assert.deepEqual(result.rows.map(r => [r.id, r.order, r.status]), [
    ['__proto__', 1, 'context'], ['x', 2, 'error'], [' x ', 3, 'unprocessed'],
  ]);
  assert.equal(result.rows[0].kind, 'pending');
  assert.ok(result.rows[1].reason);
  assert.equal(result.counts.error, 1);
  assert.equal(result.counts.unprocessed, 1);
});

test('all five filters keep original numbers across pages and do not mutate the batch', () => {
  assert.deepEqual(resultLabels, {
    all: '全部结果', matched: '涉及改动', context: '仅上下文', ineligible: '不适用', error: '失败', unprocessed: '未执行',
  });
  const plan = batch(...Array.from({length: 50}, (_, i) => task(String(i))));
  const results: ChapterScan[] = [
    {status: 'matched'}, {status: 'context'}, {status: 'ineligible', reason: '同文'}, {status: 'error', reason: '失败'},
  ];
  const records = new Map(plan.items.map(({id}, i) => [id, results[i % 4]]));
  const result = captureResults(plan, 40, records, new Map());
  Object.freeze(result.rows);
  const all = filterResults(result, 'all');
  assert.equal(all.length, 50);
  all[0].order = 99;
  assert.equal(result.rows[0].order, 1);
  const statuses: ResultStatus[] = ['matched', 'context', 'ineligible', 'error', 'unprocessed'];
  for (const [i, status] of statuses.entries()) {
    const rows = filterResults(result, status);
    assert.equal(result.counts[status], 10);
    assert.deepEqual(rows.map(r => r.order), Array.from({length: 10}, (_, j) => i === 4 ? 41 + j : 4 * j + i + 1));
  }
  assert.deepEqual(filterResults(result, 'all').map(r => r.id), plan.items.map(item => item.id));
});

test('an empty plan or empty filter has no download rows', () => {
  const result = captureResults({...batch(), hidden: 3}, 0, new Map(), new Map());
  assert.equal(result.hidden, 3);
  assert.equal(result.stopped, false);
  assert.deepEqual(filterResults(result, 'all'), []);
  const done = captureResults(batch(task('a')), 1, new Map([['a', {status: 'matched'}]]), new Map([['a', 1]]));
  assert.deepEqual(filterResults(done, 'error'), []);
});
