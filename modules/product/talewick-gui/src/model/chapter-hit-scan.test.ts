import assert from 'node:assert/strict';
import test from 'node:test';
import {scanChapterHits, type ChapterScan} from './chapter-hit-scan.ts';
import type {ComparisonQuery} from './comparison-find.ts';
import {buildComparisonOverview, type ComparisonEntry} from './comparison-overview.ts';

function entry(saved: string, current: string): ComparisonEntry {
  return buildComparisonOverview(
    {chapters: [{id: 'shared', title: '旧章名', body: saved}]},
    {chapters: [{id: 'shared', title: '新章名', body: current}]},
  ).entries[0];
}

function scan(row: ComparisonEntry, text: string, side: ComparisonQuery['side'] = 'both') {
  return scanChapterHits(row, {text, side});
}

function problem(result: ChapterScan, status: 'ineligible' | 'error') {
  assert.equal(result.status, status);
  assert.ok('reason' in result && result.reason.trim());
  assert.deepEqual(Object.keys(result).sort(), ['reason', 'status']);
  return result.reason;
}

test('both sides preserve original UTF-16 offsets and ordinals after an earlier length change', () => {
  const row = entry('🙂词A额外B昔C词D末E词F', '🙂词AB词C新D末E词F');
  const before = {count: 1, first: {start: 9, number: 2}};
  const after = {count: 1, first: {start: 5, number: 2}};
  assert.deepEqual(scan(row, '词'), {status: 'matched', before, after});
  assert.deepEqual(scan(row, '词', 'before'), {status: 'matched', before});
  assert.deepEqual(scan(row, '词', 'after'), {status: 'matched', after});
});

test('only requested sides contribute, including explicit zero for context or absent text', () => {
  const row = entry('词锚词锚词', '词锚字锚字');
  assert.deepEqual(scan(row, '词'), {
    status: 'matched', before: {count: 2, first: {start: 2, number: 2}}, after: {count: 0},
  });
  assert.deepEqual(scan(row, '词', 'after'), {status: 'context', after: {count: 0}});
  assert.deepEqual(scan(row, '锚'), {status: 'context', before: {count: 0}, after: {count: 0}});
  assert.deepEqual(scan(row, '字'), {
    status: 'matched', before: {count: 0}, after: {count: 2, first: {start: 2, number: 1}},
  });
});

test('overlapping occurrences must strictly cross an empty edit on either side', () => {
  const gap = {count: 1, first: {start: 1, number: 2}};
  const adjacent = {count: 0};
  assert.deepEqual(scan(entry('aaaa', 'aaXaa'), 'aa'), {status: 'matched', before: gap, after: adjacent});
  assert.deepEqual(scan(entry('aaXaa', 'aaaa'), 'aa'), {status: 'matched', before: adjacent, after: gap});
  assert.deepEqual(scan(entry('aaXaa', 'aaaa'), 'a'), {status: 'context', before: adjacent, after: adjacent});
});

test('one phrase across several edits counts once, several overlapping hits in one edit all count', () => {
  assert.deepEqual(scan(entry('甲乙丙丁戊', '甲X丙Y戊'), '甲乙丙丁戊', 'before'), {
    status: 'matched', before: {count: 1, first: {start: 0, number: 1}},
  });
  assert.deepEqual(scan(entry('', 'aaaaa'), 'aa'), {
    status: 'matched', before: {count: 0}, after: {count: 4, first: {start: 0, number: 1}},
  });
});

test('ambiguous alignment uses restoration direction from current to saved', () => {
  const row = entry('ab', 'ba');
  assert.deepEqual(scan(row, 'a'), {status: 'context', before: {count: 0}, after: {count: 0}});
  assert.deepEqual(scan(row, 'b'), {
    status: 'matched', before: {count: 1, first: {start: 1, number: 1}}, after: {count: 1, first: {start: 0, number: 1}},
  });
});

test('added, removed and renamed-only entries are ineligible, even with a body hit', () => {
  const rows = buildComparisonOverview(
    {chapters: [{id: 'gone', title: '', body: '词'}]},
    {chapters: [{id: 'new', title: '', body: '词'}]},
  ).entries;
  assert.equal(rows.length, 2);
  for (const row of [...rows, entry('词', '词')]) problem(scan(row, '词'), 'ineligible');
});

test('literal spaces, case and metacharacters survive, inputs are read-only and results retain no index', () => {
  const row = entry(' A.* ', ' a.* ');
  Object.defineProperty(row, 'privateNote', {get() { throw new Error('private'); }});
  Object.freeze(row.before);
  Object.freeze(row.after);
  Object.freeze(row);
  const query = Object.freeze({text: ' a.* ', side: 'both'} as const);
  const result = scanChapterHits(row, query);
  assert.deepEqual(result, {status: 'matched', before: {count: 0}, after: {count: 1, first: {start: 0, number: 1}}});
  assert.equal(typeof structuredClone(result), 'object');
  assert.deepEqual(scan(entry('甲 乙', '甲乙'), ' '), {
    status: 'matched', before: {count: 1, first: {start: 1, number: 1}}, after: {count: 0},
  });
});

test('invalid query and inconsistent chapter identity fail without partial counts', () => {
  const row = entry('甲', '乙');
  for (const text of ['', '\r', '甲\n乙', '\u2028', '\ud800', '🙂'.repeat(100) + 'x']) {
    problem(scan(row, text), 'error');
  }
  problem(scan(row, '甲', 'saved' as ComparisonQuery['side']), 'error');
  problem(scan({...row, id: 'other'}, '甲'), 'error');
  problem(scan({...row, after: {...row.after!, body: null as unknown as string}}, '甲'), 'error');
  const broken = {...row.after!, get body(): string { throw new Error('sensitive-detail'); }};
  assert.doesNotMatch(problem(scan({...row, after: broken}, '甲'), 'error'), /sensitive-detail/);
});

test('500000 combined UTF-16 units and a 200-unit query pass, overflow fails even on one side', () => {
  const query = '🙂'.repeat(100);
  const body = query + '甲'.repeat(499800);
  assert.deepEqual(scan(entry(body, ''), query, 'before'), {
    status: 'matched', before: {count: 1, first: {start: 0, number: 1}},
  });
  assert.match(problem(scan(entry(body, '乙'), query, 'before'), 'error'), /500000/);
});

test('500 changes count normally, a 501st fails the whole chapter without leaking earlier counts', () => {
  const many = (token: string) =>
    Array.from({length: 10}, (_, i) => (token + '锚').repeat(50) + '\n相同段落' + i + '\n').join('');
  const saved = many('昔');
  const current = many('今');
  assert.deepEqual(scan(entry(saved, current), '今'), {
    status: 'matched', before: {count: 0}, after: {count: 500, first: {start: 0, number: 1}},
  });
  assert.match(problem(scan(entry(saved, current + '多'), '今'), 'error'), /500 处/);
});
