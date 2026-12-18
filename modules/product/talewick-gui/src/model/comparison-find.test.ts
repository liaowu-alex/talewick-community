import assert from 'node:assert/strict';
import test from 'node:test';
import {buildComparisonOverview, filterComparisonEntries, type ComparisonEntry} from './comparison-overview.ts';
import {findComparisonHits, toFragmentQuery, type ComparisonQuery} from './comparison-find.ts';
import {findFragmentHits} from './fragment-find.ts';
import {listFragmentChanges, prepareChapterFragmentRestore} from './fragment-restore.ts';
import {createProject} from './seed.ts';
import type {Chapter} from './types.ts';

const chapter = (id: string, body: string, title = '同名'): Chapter => ({id, title, body});
const compare = (before: Chapter[], after: Chapter[]) =>
  buildComparisonOverview({title: '来源书名', chapters: before}, {title: '目标书名', chapters: after}).entries;
const pair = (before: string, after: string) => compare([chapter('a', before)], [chapter('a', after)]);

function hits(entries: readonly ComparisonEntry[], text: string, side: ComparisonQuery['side'] = 'both') {
  const result = findComparisonHits(entries, {text, side});
  assert.ok(result.ok);
  return result.hits;
}

test('overlapping counts and first UTF-16 offsets are independent per side, including an offset of zero', () => {
  const entries = pair('aaaaa', '𠮷🙂aaaa');
  assert.deepEqual([...hits(entries, 'aaa')], [['a', {before: {first: 0, count: 3}, after: {first: 4, count: 2}}]]);
  assert.deepEqual(hits(entries, 'aa', 'before').get('a'), {before: {first: 0, count: 4}});
  assert.deepEqual(hits(entries, 'aa', 'after').get('a'), {after: {first: 4, count: 3}});
  assert.deepEqual(hits(pair('🙂🙂🙂', '𠮷🙂🙂'), '🙂🙂').get('a'),
    {before: {first: 0, count: 2}, after: {first: 2, count: 1}});
  assert.deepEqual(hits(pair('', 'x'.repeat(50000)), 'xx').get('a'), {after: {first: 0, count: 49999}});
});

test('changed chapters keep overview order, single-sided additions/removals and equal bodies of moved or renamed chapters', () => {
  const before = [
    chapter('a', '共通旧'), chapter('b', '共通移动'), chapter('c', '共通改名', '原章名'),
    chapter('d', '共通不变'), chapter('__proto__', '共通移除'),
  ];
  const after = [
    chapter('b', '共通移动'), chapter('a', '共通新', '改名兼修改'), chapter('c', '共通改名', '新章名'),
    chapter('d', '共通不变'), chapter('current', '共通新增'),
  ];
  const entries = compare(before, after);
  const found = hits(entries, '共通');
  assert.deepEqual([...found.keys()], ['b', 'a', 'c', 'current', '__proto__']);
  assert.deepEqual(found.get('current'), {after: {first: 0, count: 1}});
  assert.deepEqual(found.get('__proto__'), {before: {first: 0, count: 1}});
  for (const id of ['a', 'b', 'c']) {
    assert.deepEqual(found.get(id), {before: {first: 0, count: 1}, after: {first: 0, count: 1}});
  }
  assert.deepEqual([...hits(entries, '共通', 'before').keys()], ['b', 'a', 'c', '__proto__']);
  assert.deepEqual([...hits(entries, '共通', 'after').keys()], ['b', 'a', 'c', 'current']);
  for (const term of ['共通不变', '原章名', '改名兼修改', '来源书名', '目标书名', '同名']) {
    assert.equal(hits(entries, term).size, 0);
  }
});

test('empty search keeps every changed chapter for every scope, with no invented positions or body reads', () => {
  const entries = compare([chapter('removed', '旧')], [chapter('added', '新')]);
  for (const entry of entries) {
    Object.defineProperty(entry.before ?? entry.after!, 'body', {get() {throw new Error('unexpected body read');}});
  }
  for (const side of ['both', 'before', 'after'] as const) {
    assert.deepEqual([...hits(entries, '', side)], [['added', {}], ['removed', {}]]);
    assert.equal(hits([], '', side).size, 0);
  }
  assert.equal(hits(compare([chapter('x', '相同')], [chapter('x', '相同')]), '相同').size, 0);
});

test('body filtering intersects with original title and kind filters without reordering or duplicating chapters', () => {
  const entries = compare(
    [chapter('a', '甲关键词', '茶园旧名'), chapter('b', '其他', '茶园二'), chapter('c', '关键词', '花园')],
    [chapter('a', '乙关键词', '新名'), chapter('b', '其他改', '茶园二'), chapter('c', '关键词改', '花园'),
      chapter('d', '关键词', '茶园三')],
  );
  const matches = hits(entries, '关键词', 'after');
  const filtered = filterComparisonEntries(entries, 'edited', '茶园').filter(entry => matches.has(entry.id));
  assert.deepEqual(filtered.map(entry => entry.id), ['a']);
  assert.deepEqual([...hits(filterComparisonEntries(entries, 'edited', '茶园'), '关键词', 'after').keys()], ['a']);
  assert.deepEqual([...hits(entries, '关键词', 'after').keys()], ['a', 'c', 'd']);
});

test('space and case are exact, Unicode is not normalized, and regular expressions and markup are literal', () => {
  const text = '  A\ta [a-z]+.*($&) <b>𠮷</b> e\u0301\r\n行尾  ';
  const entries = pair(text, '目标正文');
  for (const needle of [' A\t', 'a ', '[a-z]+.*($&)', '<b>𠮷</b>', 'e\u0301', '行尾  ']) {
    assert.deepEqual(hits(entries, needle).get('a'), {before: {first: text.indexOf(needle), count: 1}});
  }
  assert.deepEqual(hits(entries, '  ').get('a'), {before: {first: 0, count: 2}});
  for (const needle of [' a\t', 'é', ' A ', '   ', '<B>', '.*?', '行尾  目']) {
    assert.equal(hits(entries, needle).size, 0);
  }
  const sides = compare([chapter('a', '左'), chapter('b', '右')], [chapter('a', '右'), chapter('b', '左')]);
  assert.equal(hits(sides, '左右').size, 0);
  assert.equal(hits(sides, '右左').size, 0);
});

test('direction follows the compared manuscripts and maps saved source and current target into the restore filter', () => {
  const before = [chapter('x', '左🙂旧右')], after = [chapter('x', '左🙂新右')];
  const forward = compare(before, after), reverse = compare(after, before);
  assert.deepEqual(hits(forward, '旧').get('x'), {before: {first: 3, count: 1}});
  assert.deepEqual(hits(reverse, '旧').get('x'), {after: {first: 3, count: 1}});
  for (const [side, expected] of [['before', 'saved'], ['after', 'current'], ['both', 'both']] as const) {
    const query = Object.freeze({text: '  原文🙂\t', side});
    assert.deepEqual(toFragmentQuery(query), {text: query.text, side: expected});
  }
  const project = createProject('合成测试');
  project.chapters = after;
  project.versions = [{id: 'old', label: '合成存稿', date: '2026-12-18', chapters: before}];
  const plan = prepareChapterFragmentRestore(project, 'old', 'x');
  assert.ok(plan);
  const result = listFragmentChanges(plan);
  assert.ok(result.ok);
  for (const [text, side, expected] of [
    ['🙂旧', 'before', {saved: 1}], ['新右', 'after', {current: 3}], ['旧右', 'both', {saved: 3}],
    ['左🙂', 'both', undefined],
  ] as const) {
    assert.ok(hits(forward, text, side).has('x'));
    const filtered = findFragmentHits(plan, result.changes, toFragmentQuery({text, side}));
    assert.ok(filtered.ok);
    assert.deepEqual([...filtered.hits], expected ? [[0, expected]] : []);
  }
});

test('the two filters share one 200-unit, single-line and well-formed UTF-16 rule', () => {
  const exact = '🙂'.repeat(100);
  const entries = pair(exact + 'x', '');
  const project = createProject('校验边界');
  project.chapters = [chapter('a', '')];
  project.versions = [{id: 'old', label: '旧稿', date: '2026-12-18', chapters: [chapter('a', exact + 'x')]}];
  const plan = prepareChapterFragmentRestore(project, 'old', 'a');
  assert.ok(plan);
  const result = listFragmentChanges(plan);
  assert.ok(result.ok);
  assert.deepEqual(hits(entries, exact).get('a'), {before: {first: 0, count: 1}});
  const accepted = findFragmentHits(plan, result.changes, {text: exact, side: 'saved'});
  assert.ok(accepted.ok);
  assert.deepEqual(accepted.hits.get(0), {saved: 0});
  for (const text of [exact + 'x', 'a'.repeat(201), '前\r后', '前\n后', '前\r\n后', '\v', '\f', '\u0085',
    '\u2028', '\u2029', '\ud800', '\udfff', '\ud800x\udc00', '🙂\udfff']) {
    const query = {text, side: 'before'} as const;
    const comparison = findComparisonHits(entries, query);
    assert.ok(!comparison.ok);
    assert.match(comparison.error, /[\u4e00-\u9fff]/);
    assert.equal('hits' in comparison, false);
    assert.deepEqual(findFragmentHits(plan, result.changes, toFragmentQuery(query)), comparison);
  }
  for (const bad of [null, undefined, 'x', {}, {text: 1, side: 'both'}, {text: '', side: 'saved'}, {text: 'x', side: null}]) {
    assert.equal(findComparisonHits(entries, bad as ComparisonQuery).ok, false);
  }
});

test('querying one side ignores unrelated fields, does not mutate frozen inputs or retain caller-modified results', () => {
  const entries = pair('正文正文', '变化');
  const before = entries[0].before!, after = entries[0].after!;
  for (const [object, field] of [[before, 'title'], [after, 'body'], [entries[0], 'privateNote']] as const) {
    Object.defineProperty(object, field, {enumerable: true, get() {throw new Error('unexpected field read');}});
  }
  Object.freeze(before);
  Object.freeze(after);
  Object.freeze(entries[0]);
  Object.freeze(entries);
  const query = Object.freeze({text: '正文', side: 'before'} as const);
  const found = findComparisonHits(entries, query);
  assert.ok(found.ok);
  found.hits.get('a')!.before!.count = 0;
  found.hits.clear();
  assert.deepEqual([...hits(entries, '正文', 'before')], [['a', {before: {first: 0, count: 2}}]]);
});

test('overlapping body counts agree with an independent scan of every possible UTF-16 start', () => {
  let state = 73;
  const next = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0);
  const alphabet = ['a', 'a', 'b', '🙂', '甲', ' '];
  const sample = () => Array.from({length: next() % 55}, () => alphabet[next() % alphabet.length]).join('');
  for (let n = 0; n < 60; n++) {
    const before = sample(), after = sample();
    const entries = pair(before, after);
    for (const text of ['a', 'aa', 'aaa', '🙂', '🙂🙂', 'a🙂', '甲 ', ' ', 'b甲']) {
      const expected: Record<string, {first: number; count: number}> = {};
      for (const [side, body] of [['before', before], ['after', after]] as const) {
        const positions = [];
        for (let i = 0; i + text.length <= body.length; i++) {
          if (body.slice(i, i + text.length) === text) positions.push(i);
        }
        if (positions.length) expected[side] = {first: positions[0], count: positions.length};
      }
      const actual = hits(entries, text);
      assert.deepEqual([...actual], before !== after && Object.keys(expected).length ? [['a', expected]] : []);
    }
  }
});
