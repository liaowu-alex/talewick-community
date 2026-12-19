import assert from 'node:assert/strict';
import test from 'node:test';
import {createProject} from './seed.ts';
import {buildComparisonOverview} from './comparison-overview.ts';
import {findComparisonHits} from './comparison-find.ts';
import {findFragmentHits} from './fragment-find.ts';
import {listFragmentChanges, prepareChapterFragmentRestore, prepareFragmentRestore} from './fragment-restore.ts';
import {findOccurrenceHits, type FragmentOccurrence} from './fragment-occurrence.ts';

const chapterId = '__proto__';
const chapter = (id: string, body: string) => ({id, title: '同名', body});
const occurrence = (side: FragmentOccurrence['side'], text: string, start: number, number = 1): FragmentOccurrence =>
  ({chapterId, side, text, start, number});

function session(current: string, saved: string) {
  const project = createProject('合成命中定位');
  project.chapters = [chapter('other', '重复今'), chapter('new', '独有章节'), chapter(chapterId, current)];
  project.versions = [{id: 'source', label: '合成存稿', date: '2026-12-19',
    chapters: [chapter(chapterId, saved), chapter('other', '重复昔')]}];
  const plan = prepareChapterFragmentRestore(project, 'source', chapterId);
  assert.ok(plan);
  const result = listFragmentChanges(plan);
  assert.ok(result.ok);
  return {project, plan, changes: result.changes};
}

function locate({plan, changes}: ReturnType<typeof session>, cursor: FragmentOccurrence) {
  const result = findOccurrenceHits(plan, changes, cursor);
  assert.ok(result.ok);
  return [...result.hits];
}

test('a single occurrence spanning multiple fragments returns original keys and one exact highlight per card', () => {
  const s = session('新前甲锚乙尾', '旧前丙锚丁尾');
  assert.equal(s.changes.length, 3);
  assert.ok(s.changes.every(c => c.chapterIndex === 2 && c.sourceIndex === 0));
  assert.deepEqual(locate(s, occurrence('current', '甲锚乙', 2)), [[1, {current: 2}], [2, {current: 2}]]);
  assert.deepEqual(locate(s, occurrence('saved', '丙锚丁', 2)), [[1, {saved: 2}], [2, {saved: 2}]]);
  assert.deepEqual(locate(s, occurrence('current', '锚', 3)), []);
  assert.deepEqual(locate(s, occurrence('saved', '旧前', 0)), [[0, {saved: 0}]]);
});

test('unchanged middle occurrence has no hits even when earlier and later occurrences have edits', () => {
  const s = session('词A词B词C', '字A词B字C');
  assert.deepEqual(locate(s, occurrence('current', '词', 0, 1)), [[0, {current: 0}]]);
  assert.deepEqual(locate(s, occurrence('current', '词', 2, 2)), []);
  assert.deepEqual(locate(s, occurrence('current', '词', 4, 3)), [[1, {current: 4}]]);
  assert.deepEqual(locate(s, occurrence('saved', '词', 2, 1)), []);
  const wider = findFragmentHits(s.plan, s.changes, {text: '词', side: 'current'});
  assert.ok(wider.ok);
  assert.deepEqual([...wider.hits.keys()], [0, 1]);
});

test('one fragment can contain many overlapping occurrences on either side, preserving the chosen one', () => {
  for (const side of ['current', 'saved'] as const) {
    const s = side === 'current' ? session('aaaaa', '') : session('', 'aaaaa');
    assert.equal(s.changes.length, 1);
    const entries = buildComparisonOverview(s.plan.source, s.plan).entries;
    const comparison = findComparisonHits(entries, {text: 'aaa', side: side === 'current' ? 'after' : 'before'});
    assert.ok(comparison.ok);
    const matches = comparison.hits.get(chapterId)?.[side === 'current' ? 'after' : 'before'];
    assert.deepEqual(matches, {first: 0, count: 3});
    for (let i = 0; i < 3; i++) {
      assert.deepEqual(locate(s, occurrence(side, 'aaa', i, i + 1)), [[0, {[side]: i}]]);
    }
    assert.equal(findOccurrenceHits(s.plan, s.changes, occurrence(side, 'aaa', 2, 2)).ok, false);
    assert.equal(findOccurrenceHits(s.plan, s.changes, occurrence(side, 'aaa', 1, 3)).ok, false);
  }
});

test('a zero-width side requires strict crossing, including the middle overlapping aa and neither neighbour', () => {
  for (const side of ['current', 'saved'] as const) {
    const s = side === 'current' ? session('aaaa', 'aaXaa') : session('aaXaa', 'aaaa');
    assert.deepEqual(locate(s, occurrence(side, 'aa', 0, 1)), []);
    assert.deepEqual(locate(s, occurrence(side, 'aa', 1, 2)), [[0, {[side]: 1}]]);
    assert.deepEqual(locate(s, occurrence(side, 'aa', 2, 3)), []);
    for (let i = 0; i < 4; i++) assert.deepEqual(locate(s, occurrence(side, 'a', i, i + 1)), []);
  }
  const s = session('前中后', '中');
  assert.deepEqual(locate(s, occurrence('saved', '中', 0)), []);
  assert.deepEqual(locate(s, occurrence('current', '前中后', 0)), [[0, {current: 0}], [1, {current: 0}]]);
});

test('saved offsets reflect every preceding insertion and deletion, including a gap crossed by a later phrase', () => {
  const s = session('甲锚删删乙今尾', '补充段甲锚乙昔尾');
  assert.deepEqual(locate(s, occurrence('saved', '锚乙昔', 4)), [[1, {saved: 4}], [2, {saved: 4}]]);
  assert.deepEqual(locate(s, occurrence('saved', '乙昔', 5)), [[2, {saved: 5}]]);
  assert.deepEqual(locate(s, occurrence('current', '乙今', 4)), [[2, {current: 4}]]);
  const shifted = session('前文删除🙂旧末', '🙂新末');
  assert.deepEqual(locate(shifted, occurrence('saved', '新', 2)), [[1, {saved: 2}]]);
});

test('literal Unicode, CRLF, case, spaces and metacharacters are preserved at exact UTF-16 offsets', () => {
  const text = '🙂𠮷\r\ne\u0301\tA.*$&  A.*$& ';
  const s = session(text, '');
  assert.deepEqual(locate(s, occurrence('current', 'e\u0301', 6)), [[0, {current: 6}]]);
  const start = text.lastIndexOf('A.*$& ');
  assert.deepEqual(locate(s, occurrence('current', 'A.*$& ', start, 2)), [[0, {current: start}]]);
  assert.deepEqual(locate(s, occurrence('current', '  ', text.indexOf('  '))), [[0, {current: text.indexOf('  ')}]]);
  for (const cursor of [occurrence('current', 'é', 6), occurrence('current', 'a.*$& ', start, 2),
    occurrence('current', '🙂', 1), occurrence('current', '𠮷', 1), occurrence('current', 'A.*$& ', start - 1, 2)]) {
    assert.equal(findOccurrenceHits(s.plan, s.changes, cursor).ok, false);
  }
});

test('cross-chapter, global, unshared or mismatched change lists cannot be used as scoped cursors', () => {
  const s = session('重复今', '重复昔');
  const cursor = occurrence('current', '今', 2);
  const global = prepareFragmentRestore(s.project, 'source');
  const other = prepareChapterFragmentRestore(s.project, 'source', 'other');
  assert.ok(global && other);
  const otherList = listFragmentChanges(other);
  assert.ok(otherList.ok);
  assert.deepEqual(locate(s, cursor), [[0, {current: 2}]]);
  assert.equal(findOccurrenceHits(global, s.changes, cursor).ok, false);
  assert.equal(findOccurrenceHits(other, otherList.changes, cursor).ok, false);
  assert.equal(findOccurrenceHits(s.plan, otherList.changes, cursor).ok, false);
  for (const id of ['other', 'new', 'missing', ' ', '', '同名']) {
    assert.equal(findOccurrenceHits(s.plan, s.changes, {...cursor, chapterId: id}).ok, false);
  }
  assert.equal(findOccurrenceHits({...s.plan, scopeChapterId: 'new'}, s.changes, {...cursor, chapterId: 'new'}).ok, false);
  const wrongSide = {...cursor, side: 'saved'} as const;
  assert.equal(findOccurrenceHits(s.plan, s.changes, wrongSide).ok, false);
});

test('invalid cursor values and nonliteral or multiline queries return an error with no fallback hits', () => {
  const s = session('词词词', '甲乙丙');
  const valid = occurrence('current', '词', 1, 2);
  const invalid: unknown[] = [null, undefined, {}, 1, {start: 1, number: 2},
    ...['currentx', 'both', 'before', 'after', undefined, null].map(side => ({...valid, side})),
    ...[-1, 3, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER, '1', null].map(start => ({...valid, start})),
    ...[-1, 0, 1, 3, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER, '2', null].map(number => ({...valid, number})),
    ...['', '不同', '词\n', '\r', '\u0085', '\u2028', '\u2029', '\ud800', '\udfff', 1, null].map(text => ({...valid, text}))];
  for (const bad of invalid) {
    const result = findOccurrenceHits(s.plan, s.changes, bad as FragmentOccurrence);
    assert.ok(!result.ok);
    assert.match(result.error, /[\u4e00-\u9fff]/);
    assert.equal('hits' in result, false);
  }
  const full = '🙂'.repeat(100);
  const long = session(full + 'x', '');
  assert.deepEqual(locate(long, occurrence('current', full, 0)), [[0, {current: 0}]]);
  const tooLong = findOccurrenceHits(long.plan, long.changes, occurrence('current', full + 'x', 0));
  assert.ok(!tooLong.ok);
  assert.match(tooLong.error, /200/);
});

test('filtered, reordered or stale change lists fail instead of returning renumbered cards', () => {
  const s = session('今甲今乙今丙', '昔甲昔乙昔丙');
  const {plan, changes} = s;
  const cursor = occurrence('current', '今', 2, 2);
  assert.deepEqual(locate(s, cursor), [[1, {current: 2}]]);
  for (const bad of [[], changes.slice(1), changes.slice(0, 2), [...changes].reverse(), [...changes, changes[2]],
    changes.map((c, i) => i === 2 ? {...c, saved: '伪'} : c),
    changes.map((c, i) => i === 2 ? {...c, end: 99} : c),
    changes.map((c, i) => i === 2 ? {...c, chapterIndex: 0} : c),
    changes.map((c, i) => i === 2 ? {...c, sourceIndex: 1} : c)]) {
    const result = findOccurrenceHits(plan, bad, cursor);
    assert.ok(!result.ok);
    assert.equal('hits' in result, false);
  }
});

test('frozen inputs, large overlapping ordinals and independent return maps remain exact', () => {
  const s = session('a'.repeat(10001), '');
  const cursor = Object.freeze(occurrence('current', 'aa', 9999, 10000));
  const snapshot = structuredClone(s);
  s.changes.forEach(Object.freeze);
  Object.freeze(s.changes);
  for (const chapters of [s.plan.chapters, s.plan.source.chapters]) {
    chapters.forEach(Object.freeze);
    Object.freeze(chapters);
  }
  Object.freeze(s.plan.source);
  const result = findOccurrenceHits(s.plan, s.changes, cursor);
  assert.ok(result.ok);
  assert.deepEqual([...result.hits], [[0, {current: 9999}]]);
  result.hits.get(0)!.current = 0;
  result.hits.clear();
  assert.deepEqual(locate(s, cursor), [[0, {current: 9999}]]);
  assert.deepEqual(s, snapshot);
});

test('independent exhaustive cursor and intersection checks cover repeated mixed-length edits on both sides', () => {
  let state = 83;
  const next = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0);
  const tokens = ['a', 'a', 'b', ' ', '🙂', '甲'];
  const sample = () => Array.from({length: 5 + next() % 15}, () => tokens[next() % tokens.length]).join('');
  for (let trial = 0; trial < 35; trial++) {
    const current = sample(), saved = sample();
    if (current === saved) continue;
    const s = session(current, saved);
    let prevEnd = 0, savedEnd = 0;
    const savedStarts = s.changes.map(change => {
      const from = savedEnd + change.start - prevEnd;
      prevEnd = change.end;
      savedEnd = from + change.saved.length;
      return from;
    });
    for (const side of ['current', 'saved'] as const) {
      const body = side === 'current' ? current : saved;
      for (const text of ['a', 'aa', 'b', ' ', '🙂', '甲', '🙂a', 'a甲']) {
        let number = 0;
        for (let start = 0; start + text.length <= body.length; start++) {
          if (body.slice(start, start + text.length) !== text) continue;
          number++;
          const expected = [];
          for (const [i, change] of s.changes.entries()) {
            const from = side === 'current' ? change.start : savedStarts[i];
            const to = from + change[side].length;
            const overlaps = from === to ? start < from && from < start + text.length
              : Math.max(start, from) < Math.min(start + text.length, to);
            if (overlaps) expected.push([i, {[side]: start}]);
          }
          assert.deepEqual(locate(s, occurrence(side, text, start, number)), expected);
        }
      }
    }
  }
});
