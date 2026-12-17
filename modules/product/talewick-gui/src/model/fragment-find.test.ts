import assert from 'node:assert/strict';
import test from 'node:test';
import {createProject} from './seed.ts';
import {listFragmentChanges, prepareChapterFragmentRestore, prepareFragmentRestore} from './fragment-restore.ts';
import {findFragmentHits, sourcePositions, type FragmentQuery} from './fragment-find.ts';
import type {Chapter} from './types.ts';

const chapter = (id: string, body: string): Chapter => ({id, title: '同名标题', body});

function session(current: Chapter[], saved: Chapter[], scope?: string) {
  const project = createProject('合成片段查询');
  project.chapters = current;
  project.versions = [{id: 'old', label: '合成存稿', date: '2026-12-17', chapters: saved}];
  const plan = scope === undefined ? prepareFragmentRestore(project, 'old')
    : prepareChapterFragmentRestore(project, 'old', scope);
  assert.ok(plan);
  const result = listFragmentChanges(plan);
  assert.ok(result.ok);
  return {plan, changes: result.changes};
}

const pair = (current: string, saved: string) => session([chapter('a', current)], [chapter('a', saved)]);
function hits({plan, changes}: ReturnType<typeof session>, text: string, side: FragmentQuery['side'] = 'both') {
  const result = findFragmentHits(plan, changes, {text, side});
  assert.ok(result.ok);
  return [...result.hits];
}

test('a phrase may touch either changed edge or span multiple fragments, retaining original change indices', () => {
  const data = pair('开甲中乙末', '开丙中丁末');
  assert.equal(data.changes.length, 2);
  assert.deepEqual(hits(data, '甲中乙'), [[0, {current: 1}], [1, {current: 1}]]);
  assert.deepEqual(hits(data, '开丙中丁末'), [[0, {saved: 0}], [1, {saved: 0}]]);
  assert.deepEqual(hits(data, '开甲'), [[0, {current: 0}]]);
  assert.deepEqual(hits(data, '乙末'), [[1, {current: 3}]]);
  assert.deepEqual(hits(data, '中丁'), [[1, {saved: 2}]]);
  for (const text of ['开', '中', '末', '同名标题', '合成存稿']) assert.deepEqual(hits(data, text), []);
  assert.deepEqual(hits(data, '甲中乙', 'saved'), []);
  assert.deepEqual(hits(data, '中丁', 'current'), []);
});

test('overlapping occurrences count and only the first qualifying start is retained per side', () => {
  const data = pair('aaaa', 'aaX');
  // The first "aa" ends exactly where the change starts. The next two overlap it.
  assert.deepEqual(hits(data, 'aa'), [[0, {current: 1}]]);
  assert.deepEqual(hits(data, 'a'), [[0, {current: 2}]]);
  assert.deepEqual(hits(pair('aaX', 'aaaa'), 'aa'), [[0, {saved: 1}]]);
  assert.deepEqual(hits(pair('aaaaa', ''), 'aa'), [[0, {current: 0}]]);
});

test('zero-width insertion/deletion requires a strict crossing, never a touch at either end', () => {
  for (const insert of [true, false]) {
    const data = insert ? pair('aaaa', 'aaXaa') : pair('aaXaa', 'aaaa');
    const gap = insert ? 'current' : 'saved';
    const content = insert ? 'saved' : 'current';
    assert.deepEqual(hits(data, 'aa'), [[0, {[gap]: 1}]]);
    assert.deepEqual(hits(data, 'a', gap), []);
    assert.deepEqual(hits(data, 'aXa'), [[0, {[content]: 1}]]);
    assert.deepEqual(hits(data, 'X', gap), []);
  }
  const ends = pair('中间', '前中间后');
  assert.equal(ends.changes.length, 2);
  assert.deepEqual(hits(ends, '中间'), []);
  assert.deepEqual(hits(ends, '前中间后'), [[0, {saved: 0}], [1, {saved: 0}]]);
  assert.deepEqual(hits(pair('', '原文'), '原文'), [[0, {saved: 0}]]);
});

test('saved positions include all earlier shifts in the chapter and reset across reordered same-title chapters', () => {
  const data = session(
    [chapter('new', '新增'), chapter('__proto__', '甲锚删删乙今尾'), chapter('b', '🙂今末')],
    [chapter('b', '🙂昔末'), chapter('old-only', '旧'), chapter('__proto__', '补充段甲锚乙昔尾')],
  );
  assert.deepEqual(data.changes.map(c => [c.chapterIndex, c.sourceIndex, c.start]), [
    [1, 2, 0], [1, 2, 2], [1, 2, 5], [2, 0, 2],
  ]);
  assert.deepEqual(sourcePositions(data.changes), [0, 5, 6, 2]);
  assert.deepEqual(hits(data, '昔'), [[2, {saved: 6}], [3, {saved: 2}]]);
  assert.deepEqual(hits(data, '今'), [[2, {current: 5}], [3, {current: 2}]]);
  assert.deepEqual(hits(data, '锚乙昔'), [[1, {saved: 4}], [2, {saved: 4}]]);
  assert.deepEqual(hits(data, '尾🙂'), []);
  assert.deepEqual(hits(data, '旧'), []);
});

test('both sides can yield different first positions in a single changed block', () => {
  // The existing bounded diff groups this wholesale rewrite as a single replacement.
  const current = '甲'.repeat(80) + '目标目标' + '甲'.repeat(80);
  const saved = '乙'.repeat(90) + '目标目标' + '乙'.repeat(80);
  const data = pair(current, saved);
  assert.equal(data.changes.length, 1);
  assert.deepEqual(hits(data, '目标'), [[0, {current: 80, saved: 90}]]);
  assert.deepEqual(hits(data, '目标', 'current'), [[0, {current: 80}]]);
  assert.deepEqual(hits(data, '目标', 'saved'), [[0, {saved: 90}]]);
});

test('literal case, whitespace, metacharacters, combining marks and astral characters keep exact UTF-16 offsets', () => {
  const data = pair('🙂𠮷 A\t.*[x]$& e\u0301  ', '');
  for (const [text, start] of [['🙂', 0], ['𠮷', 2], [' A\t', 4], ['\t', 6], ['.*[x]$&', 7], ['e\u0301', 15], ['  ', 17]] as const) {
    assert.deepEqual(hits(data, text), [[0, {current: start}]]);
  }
  for (const text of ['a', 'é', ' A ', '   ', '[X]', '.*?']) assert.deepEqual(hits(data, text), []);
  const unicode = pair('🙂\r\n👩🏽‍🚀后', '🙂\r\n👩🏻‍🚀后');
  assert.deepEqual(hits(unicode, '👩🏻‍🚀后'), [[0, {saved: 4}]]);
  assert.deepEqual(hits(unicode, '👩🏽‍🚀'), [[0, {current: 4}]]);
});

test('empty text returns all original keys without fabricated positions, including an empty difference list', () => {
  const data = pair('新甲新乙', '旧甲旧乙');
  for (const side of ['both', 'current', 'saved'] as const) assert.deepEqual(hits(data, '', side), [[0, {}], [1, {}]]);
  const unchanged = pair('同文', '同文');
  assert.deepEqual(hits(unchanged, ''), []);
  assert.deepEqual(hits(unchanged, '同文'), []);
});

test('single-chapter plans keep full manuscript indices while restricting searches and never join adjacent chapters', () => {
  const current = [chapter('left', '今左'), chapter('current', '今右')];
  const saved = [chapter('current', '昔右'), chapter('left', '昔左')];
  const all = session(current, saved);
  assert.deepEqual(hits(all, '今'), [[0, {current: 0}], [1, {current: 0}]]);
  assert.deepEqual(hits(all, '左今'), []);
  assert.deepEqual(hits(all, '右昔'), []);
  const scoped = session(current, saved, 'current');
  assert.equal(scoped.changes[0].chapterIndex, 1);
  assert.equal(scoped.changes[0].sourceIndex, 0);
  assert.deepEqual(hits(scoped, '今'), [[0, {current: 0}]]);
  assert.deepEqual(hits(scoped, '昔右'), [[0, {saved: 0}]]);
  assert.deepEqual(hits(scoped, '今左'), []);
  assert.deepEqual(hits(scoped, ''), [[0, {}]]);
});

test('200 UTF-16 units accepted, longer or malformed text, invalid side and line separators return clear errors', () => {
  const full = '🙂'.repeat(100);
  const {plan, changes} = pair(full + 'x', '');
  assert.deepEqual(hits({plan, changes}, full), [[0, {current: 0}]]);
  const invalid: unknown[] = [
    'x', {}, null, {text: 0, side: 'saved'}, {text: '', side: 'something'},
    ...[full + 'x', 'x'.repeat(201), '\r', '\n', '\r\n', '\v', '\f', '\u0085', '\u2028', '\u2029',
      '\ud800', '\udc00', '\ud800x\udc00', '🙂\udfff'].map(text => ({text, side: 'both'})),
  ];
  for (const query of invalid) {
    const result = findFragmentHits(plan, changes, query as FragmentQuery);
    assert.ok(!result.ok);
    assert.match(result.error, /[\u4e00-\u9fff]/);
    assert.equal('hits' in result, false);
  }
});

test('frozen inputs and independent results retain stable keys for 500 differences and the last page', () => {
  const current = Array.from({length: 250}, (_, i) => chapter(String(i), '今锚今'));
  const saved = current.map(c => chapter(c.id, '昔锚昔')).reverse();
  const {plan, changes} = session(current, saved);
  assert.equal(changes.length, 500);
  const original = structuredClone({plan, changes});
  for (const ch of [...plan.chapters, ...plan.source.chapters, ...changes]) Object.freeze(ch);
  Object.freeze(plan.chapters);
  Object.freeze(plan.source.chapters);
  Object.freeze(plan.source);
  Object.freeze(plan);
  Object.freeze(changes);
  const query = Object.freeze({text: '昔锚昔', side: 'both' as const});
  const result = findFragmentHits(plan, changes, query);
  assert.ok(result.ok);
  assert.equal(result.hits.size, 500);
  assert.deepEqual(result.hits.get(499), {saved: 0});
  result.hits.get(0)!.saved = 100;
  result.hits.delete(499);
  assert.deepEqual(hits({plan, changes}, '昔锚昔').at(-1), [499, {saved: 0}]);
  assert.deepEqual({plan, changes}, original);
});

test('windowed matching agrees with exhaustive overlapping searches on repeated, mixed-length edits', () => {
  let state = 37;
  const next = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0);
  const tokens = ['a', 'a', 'b', ' ', '🙂', '甲'];
  const sample = () => Array.from({length: next() % 24}, () => tokens[next() % tokens.length]).join('');
  for (let trial = 0; trial < 50; trial++) {
    const current = sample(), saved = sample();
    const data = pair(current, saved);
    const sourceStarts: number[] = [];
    let currentOffset = 0, savedOffset = 0;
    for (const change of data.changes) {
      savedOffset += change.start - currentOffset;
      sourceStarts.push(savedOffset);
      assert.equal(saved.slice(savedOffset, savedOffset + change.saved.length), change.saved);
      savedOffset += change.saved.length;
      currentOffset = change.end;
    }
    assert.deepEqual(sourcePositions(data.changes), sourceStarts);
    for (const text of ['a', 'aa', 'aaa', ' ', 'a ', '🙂', '🙂甲', 'b甲', 'a🙂a']) {
      const expected: Array<[number, {current?: number; saved?: number}]> = [];
      for (const [i, change] of data.changes.entries()) {
        const found: {current?: number; saved?: number} = {};
        for (const side of ['current', 'saved'] as const) {
          const body = side === 'current' ? current : saved;
          const start = side === 'current' ? change.start : sourceStarts[i];
          const end = start + change[side].length;
          for (let pos = 0; pos + text.length <= body.length; pos++) {
            if (!body.startsWith(text, pos)) continue;
            const matches = start === end ? pos < start && pos + text.length > start
              : Math.max(pos, start) < Math.min(pos + text.length, end);
            if (matches) {found[side] = pos; break;}
          }
        }
        if (found.current !== undefined || found.saved !== undefined) expected.push([i, found]);
      }
      assert.deepEqual(hits(data, text), expected);
    }
  }
});
