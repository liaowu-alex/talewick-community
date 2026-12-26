import assert from 'node:assert/strict';
import test from 'node:test';
import {changeLabels, compareBatches, filterChanges, type ChangeKind} from './scan-comparison.ts';
import type {BatchResults, ResultRow, ResultStatus} from './scan-results.ts';

function result(id: string, status: ResultStatus, kind: ResultRow['kind'] = 'pending', order = 1): ResultRow {
  return {
    id, order, kind, status, attempts: kind === 'pending' ? 1 : 3,
    reason: status === 'error' ? '核对失败' : '', before: '第 8 章「同名」', after: '第 2 章「同名」',
  };
}

function batch(...rows: ResultRow[]): BatchResults {
  const counts = {matched: 0, context: 0, ineligible: 0, error: 0, unprocessed: 0};
  for (const row of rows) counts[row.status]++;
  return {rows, counts, hidden: 2, stopped: counts.unprocessed > 0};
}

test('union preserves prior order then appends new tasks in current order, counting each outcome once', () => {
  const previous = batch(
    result('A', 'error', 'pending', 1), result('B', 'error', 'error', 2),
    result('C', 'error', 'pending', 3), result('D', 'error', 'pending', 4),
    result('E', 'error', 'pending', 5), result('F', 'unprocessed', 'pending', 6),
  );
  const current = batch(
    result('G', 'error', 'error', 1), result('E', 'ineligible', 'error', 2),
    result('B', 'error', 'error', 3), result('F', 'context', 'pending', 4),
    result('H', 'matched', 'error', 5), result('A', 'context', 'error', 6),
    result('D', 'unprocessed', 'error', 7),
  );
  const {rows, counts} = compareBatches(previous, current);
  assert.deepEqual(rows.map(r => [r.id, r.kind]), [
    ['A', 'resolved'], ['B', 'persistent'], ['C', 'omitted'], ['D', 'unprocessed'],
    ['E', 'ineligible'], ['F', 'first'], ['G', 'failed'], ['H', 'checked'],
  ]);
  assert.deepEqual(counts, {resolved: 1, persistent: 1, failed: 1, first: 1, checked: 1, ineligible: 1, unprocessed: 1, omitted: 1});
  assert.deepEqual(rows[0], {id: 'A', kind: 'resolved', previous: previous.rows[0], current: current.rows[5]});
  assert.deepEqual(rows[2], {id: 'C', kind: 'omitted', previous: previous.rows[2]});
  assert.deepEqual(rows[6], {id: 'G', kind: 'failed', current: current.rows[0]});
});

test('previous status, not task intent or attempt count, determines whether a failure persisted or resolved', () => {
  for (const old of ['error', 'matched', 'context', 'ineligible', 'unprocessed'] as const) {
    const previous = batch(result('x', old, 'error'));
    for (const kind of ['pending', 'error'] as const) {
      const outcome = (status: ResultStatus) => compareBatches(previous, batch(result('x', status, kind))).rows[0].kind;
      assert.equal(outcome('error'), old === 'error' ? 'persistent' : 'failed');
      const success = old === 'error' ? 'resolved' : kind === 'pending' ? 'first' : 'checked';
      assert.equal(outcome('matched'), success);
      assert.equal(outcome('context'), success);
      assert.equal(outcome('ineligible'), 'ineligible');
      assert.equal(outcome('unprocessed'), 'unprocessed');
    }
  }
});

test('duplicate IDs keep each side’s first row independently and exact IDs distinguish identical titles', () => {
  const previous = batch(result('__proto__', 'error'), result(' x ', 'matched'), result('__proto__', 'context'));
  const current = batch(
    result('x', 'context'), result('__proto__', 'error', 'error', 2),
    result('__proto__', 'matched', 'error', 3), result('x', 'error'), result('constructor', 'unprocessed'),
  );
  const {rows, counts} = compareBatches(previous, current);
  assert.deepEqual(rows.map(row => [row.id, row.kind]), [
    ['__proto__', 'persistent'], [' x ', 'omitted'], ['x', 'first'], ['constructor', 'unprocessed'],
  ]);
  assert.equal(rows[0].current?.order, 2);
  assert.equal(rows[0].previous?.status, 'error');
  assert.equal(Object.values(counts).reduce((sum, n) => sum + n, 0), 4);
});

test('frozen snapshots and private getters are untouched, filtered rows do not alias comparison results', () => {
  const previous = batch(result('id', 'error'));
  const current = batch(result('id', 'matched', 'error'));
  for (const input of [previous, current]) {
    Object.defineProperty(input.rows[0], 'body', {enumerable: true, get() { throw new Error('body read'); }});
    Object.freeze(input.rows[0]);
    Object.freeze(input.rows);
    Object.freeze(input.counts);
    Object.freeze(input);
  }
  const comparison = compareBatches(previous, current);
  const filtered = filterChanges(comparison, 'resolved');
  filtered[0].previous!.reason = '覆盖';
  filtered[0].current!.attempts = 99;
  filtered[0].kind = 'failed';
  assert.equal(comparison.rows[0].kind, 'resolved');
  assert.equal(comparison.rows[0].previous!.reason, '核对失败');
  assert.equal(comparison.rows[0].current!.attempts, 3);
  comparison.rows[0].previous!.order = 80;
  comparison.rows[0].current!.after = '改名';
  assert.equal(previous.rows[0].order, 1);
  assert.equal(current.rows[0].after, '第 2 章「同名」');
});

test('filters retain both original ordinals across all pages, without replacing the underlying union', () => {
  const previous = batch(...Array.from({length: 40}, (_, i) => result(String(i), 'error', 'pending', i + 1)));
  const current = batch(...Array.from({length: 40}, (_, i) =>
    result(String(39 - i), i % 2 ? 'matched' : 'error', 'error', i + 1)));
  const comparison = compareBatches(previous, current);
  const resolved = filterChanges(comparison, 'resolved');
  assert.deepEqual(resolved.map(r => [r.previous!.order, r.current!.order]),
    Array.from({length: 20}, (_, i) => [2 * i + 1, 40 - 2 * i]));
  for (const kind of Object.keys(comparison.counts) as ChangeKind[]) {
    assert.equal(filterChanges(comparison, kind).length, comparison.counts[kind]);
    assert.ok(filterChanges(comparison, kind).every(r => r.kind === kind));
  }
  assert.equal(filterChanges(comparison, 'all').length, 40);
  assert.equal(filterChanges(comparison, 'omitted').length, 0);
  assert.deepEqual(changeLabels, {
    all: '全部变化', resolved: '失败已解决', persistent: '仍失败', failed: '本次失败', first: '首次核对成功',
    checked: '重新核对成功', ineligible: '本次不适用', unprocessed: '本次未执行', omitted: '本次未纳入',
  });
});

test('rolling to the next pair uses only its snapshots, independent of earlier comparisons', () => {
  const first = batch(result('a', 'error'), result('b', 'error'));
  const second = batch(result('b', 'error', 'error'), result('c', 'unprocessed'));
  const third = batch(result('c', 'matched'), result('a', 'error', 'error'));
  const prior = compareBatches(first, second);
  const next = compareBatches(second, third);
  assert.deepEqual(next.rows.map(r => [r.id, r.kind]), [['b', 'omitted'], ['c', 'first'], ['a', 'failed']]);
  assert.deepEqual(prior.rows.map(r => [r.id, r.kind]), [['a', 'omitted'], ['b', 'persistent'], ['c', 'unprocessed']]);
  second.rows[0].status = 'matched';
  assert.equal(prior.rows[1].current?.status, 'error');
  assert.equal(next.rows[0].previous?.status, 'error');
});

test('empty batches and hidden counts introduce no invented rows', () => {
  const empty = compareBatches(batch(), batch());
  assert.deepEqual(empty.rows, []);
  assert.deepEqual(empty.counts, {resolved: 0, persistent: 0, failed: 0, first: 0, checked: 0, ineligible: 0, unprocessed: 0, omitted: 0});
  const only = batch(result('once', 'unprocessed'));
  assert.equal(compareBatches(only, batch()).rows[0].kind, 'omitted');
  assert.equal(compareBatches(batch(), only).rows[0].kind, 'unprocessed');
});
