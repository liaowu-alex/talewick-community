import assert from 'node:assert/strict';
import test from 'node:test';
import {planBatch, sameBatch, selectBatch} from './scan-batch.ts';
import type {ListItem} from './scan-list.ts';

function row(id: string, kind: ListItem['kind'] = 'pending', attempts = kind === 'error' ? 1 : 0): ListItem {
  return {
    id, kind, attempts, reason: kind === 'error' ? '核对失败' : '尚未核对',
    entry: {
      id, beforeIndex: 4, afterIndex: 1, moved: true, kinds: ['moved', 'edited'],
      before: {id, title: '同名', get body(): string { throw new Error('read saved body'); }},
      after: {id, title: '同名', get body(): string { throw new Error('read current body'); }},
    },
  };
}

const ids = (items: readonly ListItem[]) => items.map(item => item.id);

test('row, page and all-filter actions preserve selections elsewhere without mutating inputs', () => {
  const rows = Array.from({length: 19}, (_, i) => row(String(i), i % 2 ? 'error' : 'pending'));
  const initial = new Set(['outside']);
  const one = selectBatch(initial, [rows[18]], true);
  const page = selectBatch(one, rows.slice(8, 16), true);
  const errors = rows.filter(item => item.kind === 'error');
  const allErrors = selectBatch(page, errors, true);
  assert.deepEqual([...initial], ['outside']);
  assert.deepEqual([...one], ['outside', '18']);
  assert.deepEqual([...page], ['outside', '18', '8', '9', '10', '11', '12', '13', '14', '15']);
  const filtered = planBatch(errors, allErrors);
  assert.deepEqual(ids(filtered.items), ids(errors));
  assert.deepEqual([filtered.pending, filtered.errors, filtered.hidden], [0, 9, 6]);
  const removed = selectBatch(allErrors, rows.slice(8, 16), false);
  assert.deepEqual(ids(planBatch(rows, removed).items), ['1', '3', '5', '7', '17', '18']);
  assert.equal(removed.has('outside'), true);
  assert.equal(allErrors.size, 15);
});

test('first matching ID wins in list order regardless of selection order, title or duplicate status', () => {
  const rows = [row('__proto__', 'error', 3), row(' x '), row('x'), row('__proto__'), row('constructor', 'error')];
  for (const item of rows) Object.freeze(item);
  Object.freeze(rows);
  const selected = new Set(['constructor', 'x', ' x ', 'missing', '__proto__']);
  const plan = planBatch(rows, selected);
  assert.deepEqual(ids(plan.items), ['__proto__', ' x ', 'x', 'constructor']);
  assert.equal(plan.items[0].attempts, 3);
  assert.equal(plan.items[0].kind, 'error');
  assert.equal(plan.items[0].entry, rows[0].entry);
  assert.deepEqual([plan.pending, plan.errors, plan.hidden], [2, 2, 1]);
  assert.deepEqual([...selectBatch(selected, rows, false)], ['missing']);
  assert.equal(selected.size, 5);
});

test('empty and entirely hidden selections produce no work and never select a fallback page', () => {
  const rows = [row('a'), row('b', 'error')];
  const empty = {items: [], pending: 0, errors: 0, hidden: 0};
  assert.deepEqual(planBatch(rows, new Set()), empty);
  const other = new Set(['other']);
  assert.deepEqual(planBatch(rows, other), {...empty, hidden: 1});
  assert.deepEqual(planBatch([], other), {...empty, hidden: 1});
  assert.deepEqual(selectBatch(other, [], true), other);
  assert.deepEqual(selectBatch(other, [], false), other);
});

test('malformed rows and non-boolean actions cannot add IDs to the batch', () => {
  const rows = [
    row(''), row(' \t'), row('negative', 'error', -1), row('fraction', 'pending', 0.5),
    row('nan', 'error', NaN), {...row('a'), id: 'b'}, {...row('stale'), kind: 'matched'},
  ] as ListItem[];
  const selected = new Set(ids(rows));
  assert.equal(selectBatch(new Set(), rows, true).size, 0);
  assert.deepEqual(planBatch(rows, selected), {items: [], pending: 0, errors: 0, hidden: selected.size});
  assert.deepEqual(selectBatch(selected, [row('new')], 'false' as unknown as boolean), selected);
});

test('sameBatch checks ordered IDs, status, attempts and all counts, ignoring display-only differences', () => {
  const selected = new Set(['a', 'b', 'outside']);
  const plan = planBatch([row('a'), row('b', 'error', 2)], selected);
  const equivalent = planBatch([row('a'), {...row('b', 'error', 2), reason: '另一条说明'}], selected);
  assert.ok(sameBatch(plan, equivalent));
  assert.ok(!sameBatch(plan, {...plan, items: [...plan.items].reverse()}));
  assert.ok(!sameBatch(plan, {...plan, items: plan.items.slice(1)}));
  assert.ok(!sameBatch(plan, {...plan, items: [row('other'), plan.items[1]]}));
  assert.ok(!sameBatch(plan, {...plan, items: [row('a', 'error', 0), row('b', 'pending', 2)]}));
  assert.ok(!sameBatch(plan, planBatch([row('a'), row('b', 'error', 3)], selected)));
  for (const key of ['pending', 'errors', 'hidden'] as const) {
    assert.ok(!sameBatch(plan, {...plan, [key]: plan[key] + 1}));
  }
});

test('a preview snapshots attempt counts even when the input row is later updated in place', () => {
  const rows = [row('a', 'error')];
  const selected = new Set(['a']);
  const preview = planBatch(rows, selected);
  rows[0].attempts++;
  selected.clear();
  assert.equal(preview.items[0].attempts, 1);
  assert.ok(!sameBatch(preview, planBatch(rows, new Set(['a']))));
  assert.ok(!sameBatch(preview, planBatch(rows, selected)));
});

test('deselecting processed rows leaves a failed retry unselected and preserves untouched and hidden IDs', () => {
  const rows = [row('a', 'error'), row('b'), row('c', 'error'), row('d')];
  const selected = new Set(['outside', 'd', 'c', 'b', 'a']);
  const preview = planBatch(rows, selected);
  const remaining = selectBatch(selected, preview.items.slice(0, 2), false);
  const fresh = planBatch([row('a', 'error', 2), rows[2], rows[3]], remaining);
  assert.deepEqual(ids(fresh.items), ['c', 'd']);
  assert.deepEqual([fresh.pending, fresh.errors, fresh.hidden], [1, 1, 1]);
  assert.equal(remaining.has('outside'), true);
  assert.ok(!sameBatch(preview, fresh));
});
