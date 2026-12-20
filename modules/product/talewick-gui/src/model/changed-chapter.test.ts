import assert from 'node:assert/strict';
import test from 'node:test';
import {createProject} from './seed.ts';
import {indexChangedHits} from './changed-hits.ts';
import {findOccurrenceHits} from './fragment-occurrence.ts';
import {listChapterChanges, listFragmentChanges, prepareChapterFragmentRestore} from './fragment-restore.ts';

function scoped(current: string, saved: string) {
  const project = createProject('合成对比');
  const chapter = {id:'a', title:'同名', body:current};
  const other = {...chapter,id:'b', body:'甲'};
  project.chapters = [other, chapter];
  project.versions = [{id:'saved', label:'合成', date:'2026-01-01', chapters:[
    {...chapter, body:saved}, {...other, body:'乙'},
  ]}];
  const plan = prepareChapterFragmentRestore(project, 'saved', 'a');
  assert.ok(plan);
  return plan;
}

test('comparison and scoped recovery agree for ambiguous edits, overlapping hits and reordered chapters', () => {
  for (const [a,b] of [['甲乙甲甲乙甲', '乙甲甲乙甲甲'], ['前甲甲甲甲乙🌙甲', '前🌙甲甲插甲乙🌙甲']]) {
    for (const [current, saved] of [[a,b], [b,a]]) {
      const plan = scoped(current, saved);
      const actual = listFragmentChanges(plan), pair = listChapterChanges(current, saved);
      assert.ok(actual.ok && pair.ok);
      assert.deepEqual(pair.changes.map(c => ({...c,chapterIndex:1})), actual.changes);
      for (const side of ['current','saved'] as const) {
        const body = side === 'current' ? current : saved;
        for (const text of ['甲', '甲甲', '甲乙', '乙甲', '🌙甲']) {
          const index = indexChangedHits(body, text, side, pair.changes);
          assert.ok(index.ok);
          let ordinal = 0, rank = 0;
          for (let start = body.indexOf(text); start >= 0; start = body.indexOf(text, start+1)) {
            const cursor = {start, number:++ordinal};
            const result = findOccurrenceHits(plan, actual.changes, {chapterId:'a',side,text,...cursor});
            assert.ok(result.ok);
            assert.equal(index.lowerBound(ordinal), rank);
            if (result.hits.size) assert.deepEqual(index.at(rank++), cursor);
          }
          assert.equal(index.count, rank);
        }
      }
    }
  }
});

test('comparison and scoped recovery reject the same over-limit pairs without partial navigation', () => {
  const lines = (letter: string) => Array.from({length:25}, (_,i) =>
    (letter+'锚').repeat(20)+'\n分隔'+i+'\n').join('');
  const current = lines('甲'), saved = lines('乙');
  const allowed = listChapterChanges(current,saved);
  assert.ok(allowed.ok);
  assert.equal(allowed.changes.length,500);
  const large = '🌙'.repeat(125000);
  assert.ok(listChapterChanges(large, '文'.repeat(250000)).ok);
  for (const [a,b] of [[current+'甲',saved+'乙'],[large,'文'.repeat(250001)]]) {
    for (const result of [listChapterChanges(a,b), listFragmentChanges(scoped(a,b))]) {
      assert.ok(!result.ok);
      assert.match(result.error,/500/);
      assert.equal('changes' in result,false);
    }
  }
});
