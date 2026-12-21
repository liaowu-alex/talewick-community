import assert from 'node:assert/strict';
import test from 'node:test';
import type {ChapterScan} from './chapter-hit-scan.ts';
import type {ComparisonEntry} from './comparison-overview.ts';
import {applyScanResult, scanEntries, scanQueue, type ScanRecords} from './scan-queue.ts';

const matched: ChapterScan = {status: 'matched', before: {count: 1, first: {start: 5, number: 3}}, after: {count: 0}};
const context: ChapterScan = {status: 'context', before: {count: 0}, after: {count: 0}};
const ineligible: ChapterScan = {status: 'ineligible', reason: '正文相同'};
const failed: ChapterScan = {status: 'error', reason: '首次核对失败'};

function entries(...ids: string[]): ComparisonEntry[] {
  return ids.map((id, i) => ({
    id, before: {id, title: '同名章', body: '甲'}, after: {id, title: '同名章', body: '乙'},
    beforeIndex: i, afterIndex: i, moved: false, kinds: ['edited'],
  }));
}

test('views preserve comparison order and identity despite sparse out-of-order records and unrelated IDs', () => {
  const rows = entries('a', 'b', 'c', 'd', 'e', 'f', 'g', 'h');
  const records: ScanRecords = new Map<string, ChapterScan>([
    ['h', matched], ['g', failed], ['e', context], ['d', ineligible], ['b', matched], ['a', failed], ['other', failed],
  ]);
  const original = rows.slice();
  rows.forEach(row => Object.freeze(row));
  Object.freeze(rows);
  assert.deepEqual(scanEntries(rows, records, 'all'), original);
  const visible = scanEntries(rows, records, 'matched');
  assert.deepEqual(visible, [rows[1], rows[7]]);
  assert.equal(visible[0], rows[1]);
  assert.deepEqual(scanEntries(rows, records, 'error'), [rows[0], rows[6]]);
  assert.deepEqual(scanEntries(rows, records, 'pending'), [rows[2], rows[5]]);
  assert.deepEqual(scanQueue(rows, records, 'pending'), ['c', 'f']);
  assert.deepEqual(scanQueue(rows, records, 'error'), ['a', 'g']);
  assert.deepEqual(scanEntries([], records, 'all'), []);
  assert.deepEqual(scanQueue([], records, 'error'), []);
});

test('prioritizing a pending chapter leaves earlier gaps for resume and preserves completed records', () => {
  const rows = entries('a', 'b', 'c', 'd', 'e');
  const original: ScanRecords = new Map<string, ChapterScan>([['a', context], ['c', failed]]);
  assert.deepEqual(scanQueue(rows, original, 'pending', 'e'), ['e']);
  const next = applyScanResult(original, 'e', 'pending', matched);
  assert.notEqual(next, original);
  assert.equal(original.has('e'), false);
  assert.equal(next.get('a'), context);
  assert.equal(next.get('c'), failed);
  assert.equal(next.get('e'), matched);
  assert.deepEqual(scanQueue(rows, next, 'pending'), ['b', 'd']);
  assert.deepEqual(scanQueue(rows, next, 'error'), ['c']);
  assert.equal(applyScanResult(next, 'e', 'pending', failed), next);
});

test('explicit targets require exact membership in the filtered list and the requested state', () => {
  const rows = entries('current', '__proto__', 'constructor', ' x ', 'done');
  const records: ScanRecords = new Map<string, ChapterScan>([
    ['current', failed], ['__proto__', failed], ['outside', failed], ['done', matched],
  ]);
  assert.deepEqual(scanQueue(rows, records, 'error', '__proto__'), ['__proto__']);
  assert.deepEqual(scanQueue(rows, records, 'pending', 'constructor'), ['constructor']);
  assert.deepEqual(scanQueue(rows, records, 'pending', ' x '), [' x ']);
  for (const id of ['', ' ', 'outside', 'x', 'done', 'unknown']) {
    assert.deepEqual(scanQueue(rows, records, 'pending', id), []);
    assert.deepEqual(scanQueue(rows, records, 'error', id), []);
  }
  assert.deepEqual(scanQueue(rows, records, 'error', 'constructor'), []);
  assert.deepEqual(scanQueue(rows, records, 'pending', 'current'), []);
});

test('a single retry replaces only its failure and keeps the restored first cursor', () => {
  const rows = entries('a', 'b', 'c');
  const original: ScanRecords = new Map([['a', failed], ['b', failed]]);
  assert.deepEqual(scanQueue(rows, original, 'error', 'b'), ['b']);
  const next = applyScanResult(original, 'b', 'error', matched);
  assert.equal(original.get('b'), failed);
  assert.equal(next.get('a'), failed);
  assert.deepEqual(next.get('b'), {status: 'matched', before: {count: 1, first: {start: 5, number: 3}}, after: {count: 0}});
  assert.deepEqual(scanEntries(rows, next, 'matched'), [rows[1]]);
  assert.deepEqual(scanQueue(rows, next, 'error'), ['a']);
  assert.deepEqual(scanQueue(rows, next, 'pending'), ['c']);
  assert.equal(applyScanResult(next, 'b', 'error', failed), next);
});

test('bulk retry snapshots only initial failures once, even when another chapter fails mid-run', () => {
  const rows = entries('a', 'b', 'c', 'd', 'a');
  let records: ScanRecords = new Map<string, ChapterScan>([['c', failed], ['a', failed], ['d', matched]]);
  const queue = scanQueue(rows, records, 'error');
  assert.deepEqual(queue, ['a', 'c']);
  const again: ChapterScan = {status: 'error', reason: '重试失败'};
  records = applyScanResult(records, 'b', 'pending', failed);
  for (const id of queue) records = applyScanResult(records, id, 'error', id === 'a' ? again : context);
  assert.deepEqual(queue, ['a', 'c']);
  assert.equal(records.get('a'), again);
  assert.equal(records.get('c'), context);
  assert.equal(records.get('d'), matched);
  assert.deepEqual(scanQueue(rows, records, 'error'), ['a', 'b']);
  assert.deepEqual(scanQueue(rows, records, 'pending'), []);
});

test('wrong-state writes return the exact previous map for every completed status and missing retry', () => {
  const empty: ScanRecords = new Map();
  assert.equal(applyScanResult(empty, 'a', 'error', matched), empty);
  for (const result of [matched, context, ineligible, failed]) {
    const next = applyScanResult(empty, 'a', 'pending', result);
    assert.equal(next.get('a'), result);
    assert.equal(applyScanResult(next, 'a', 'pending', context), next);
    if (result.status !== 'error') assert.equal(applyScanResult(next, 'a', 'error', failed), next);
  }
  assert.equal(empty.size, 0);
});
