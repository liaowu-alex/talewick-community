import assert from 'node:assert/strict';
import test from 'node:test';
import type {ChapterScan} from './chapter-hit-scan.ts';
import type {ComparisonEntry} from './comparison-overview.ts';
import {buildScanList, type ListKind} from './scan-list.ts';

const failed: ChapterScan = {status: 'error', reason: '本章计算失败。'};
const matched: ChapterScan = {status: 'matched', after: {count: 1, first: {start: 0, number: 1}}};
const context: ChapterScan = {status: 'context', before: {count: 0}, after: {count: 0}};
const ineligible: ChapterScan = {status: 'ineligible', reason: '两侧正文相同。'};

function rows(...ids: string[]): ComparisonEntry[] {
  return ids.map((id, i) => ({
    id, beforeIndex: ids.length - i - 1, afterIndex: i, moved: true, kinds: ['moved', 'edited'],
    before: {id, title: '同名', get body(): string { throw new Error('read saved body'); }},
    after: {id, title: '同名', get body(): string { throw new Error('read current body'); }},
  }));
}

test('the list follows matches, keeps both original chapter positions and excludes completed or unrelated IDs', () => {
  const entries = rows('a', 'b', 'c', 'd', 'e', 'f');
  const records = new Map<string, ChapterScan>([
    ['outside', failed], ['e', failed], ['c', context], ['f', ineligible], ['b', matched], ['a', failed],
  ]);
  const attempts = new Map([['e', 3], ['a', 1], ['outside', 7]]);
  const {items, neighbors} = buildScanList(entries, records, attempts, 'all');
  assert.deepEqual(items.map(({id, kind, attempts}) => [id, kind, attempts]), [
    ['a', 'error', 1], ['d', 'pending', 0], ['e', 'error', 3],
  ]);
  assert.equal(items[0].reason, failed.reason);
  assert.match(items[1].reason, /未核对/);
  assert.equal(items[2].entry, entries[4]);
  assert.deepEqual([items[2].entry.beforeIndex, items[2].entry.afterIndex], [1, 4]);
  assert.deepEqual([...neighbors], [
    ['a', {next: 'd'}], ['b', {prev: 'a', next: 'd'}], ['c', {prev: 'a', next: 'd'}],
    ['d', {prev: 'a', next: 'e'}], ['e', {prev: 'd'}], ['f', {prev: 'e'}],
  ]);
});

test('filters change destinations for every chapter, including completed and filtered-out chapters', () => {
  const entries = rows('a', 'b', 'c', 'd', 'e');
  const records = new Map<string, ChapterScan>([['b', failed], ['c', matched], ['d', failed]]);
  const errors = buildScanList(entries, records, new Map(), 'error');
  assert.deepEqual(errors.items.map(item => item.id), ['b', 'd']);
  assert.deepEqual([...errors.neighbors], [
    ['a', {next: 'b'}], ['b', {next: 'd'}], ['c', {prev: 'b', next: 'd'}],
    ['d', {prev: 'b'}], ['e', {prev: 'd'}],
  ]);
  const pending = buildScanList(entries, records, new Map(), 'pending');
  assert.deepEqual(pending.items.map(item => item.id), ['a', 'e']);
  assert.deepEqual([...pending.neighbors], [
    ['a', {next: 'e'}], ['b', {prev: 'a', next: 'e'}], ['c', {prev: 'a', next: 'e'}],
    ['d', {prev: 'a', next: 'e'}], ['e', {prev: 'a'}],
  ]);
});

test('first occurrence wins for repeated IDs, with no sorting, trimming or self-links', () => {
  const entries = rows('__proto__', ' x ', '__proto__', 'x', ' x ', 'constructor', 'x');
  for (const entry of entries) Object.freeze(entry);
  Object.freeze(entries);
  const {items, neighbors} = buildScanList(entries, new Map(), new Map(), 'all');
  assert.deepEqual(items.map(item => item.id), ['__proto__', ' x ', 'x', 'constructor']);
  assert.equal(items[0].entry, entries[0]);
  assert.equal(items[1].entry, entries[1]);
  assert.equal(items[2].entry, entries[3]);
  assert.deepEqual([...neighbors], [
    ['__proto__', {next: ' x '}], [' x ', {prev: '__proto__', next: 'x'}],
    ['x', {prev: ' x ', next: 'constructor'}], ['constructor', {prev: 'x'}],
  ]);
});

test('empty, exhausted and single-item lists never wrap or point to self', () => {
  const entries = rows('left', 'only', 'right');
  const records = new Map<string, ChapterScan>([['left', context], ['right', ineligible]]);
  const pending = buildScanList(entries, records, new Map(), 'all');
  assert.deepEqual([...pending.neighbors], [['left', {next: 'only'}], ['only', {}], ['right', {prev: 'only'}]]);
  records.set('only', matched);
  for (const kind of ['all', 'pending', 'error'] as const) {
    assert.deepEqual(buildScanList([], records, new Map(), kind), {items: [], neighbors: new Map()});
    const exhausted = buildScanList(entries, records, new Map(), kind);
    assert.deepEqual(exhausted.items, []);
    assert.deepEqual([...exhausted.neighbors], [['left', {}], ['only', {}], ['right', {}]]);
  }
});

test('rebuilding after priority, failed retry and success updates attempts and links without mutating prior lists', () => {
  const entries = rows('a', 'b', 'c');
  const records = new Map<string, ChapterScan>();
  const attempts = new Map<string, number>();
  const list = (kind: ListKind) => buildScanList(entries, records, attempts, kind);
  const initial = list('all');
  assert.equal(records.size, 0);
  assert.equal(attempts.size, 0);
  records.set('b', failed);
  attempts.set('b', 1);
  const first = list('error');
  assert.deepEqual(list('pending').items.map(item => item.id), ['a', 'c']);
  records.set('b', {status: 'error', reason: '重试仍失败。'});
  attempts.set('b', 2);
  const retry = list('all');
  assert.equal(retry.items[1].attempts, 2);
  assert.equal(retry.items[1].reason, '重试仍失败。');
  records.set('b', matched);
  attempts.set('b', 3);
  assert.deepEqual(list('error').items, []);
  assert.deepEqual(list('all').neighbors.get('a'), {next: 'c'});
  assert.deepEqual(initial.neighbors.get('a'), {next: 'b'});
  assert.equal(initial.items[1].kind, 'pending');
  assert.equal(first.items[0].attempts, 1);
  assert.equal(first.items[0].reason, failed.reason);
});

test('all pages are retained and nearest links cross page boundaries under each filter', () => {
  const entries = rows(...Array.from({length: 45}, (_, i) => String(i)));
  const records = new Map<string, ChapterScan>();
  for (let i = 0; i < entries.length; i += 2) records.set(String(i), failed);
  for (const kind of ['all', 'pending', 'error'] as const) {
    const {items, neighbors} = buildScanList(entries, records, new Map(), kind);
    const expected = entries.filter((_, i) => kind === 'all' || i % 2 === (kind === 'error' ? 0 : 1));
    assert.deepEqual(items.map(item => item.id), expected.map(entry => entry.id));
    for (const [i, entry] of entries.entries()) {
      const links = neighbors.get(entry.id);
      assert.ok(links);
      assert.equal(links.prev, expected.filter(e => e.afterIndex < i).at(-1)?.id);
      assert.equal(links.next, expected.find(e => e.afterIndex > i)?.id);
    }
  }
});
