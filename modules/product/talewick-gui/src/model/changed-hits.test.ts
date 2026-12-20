import assert from 'node:assert/strict';
import test from 'node:test';
import {indexChangedHits} from './changed-hits.ts';
import type {FragmentChange} from './fragment-restore.ts';

const edit = (start: number, current: string, saved: string): FragmentChange =>
  ({chapterIndex:1, sourceIndex:2, start, end:start+current.length, current, saved});

test('strict insertion gaps skip touching ends, include overlaps and keep sparse original ordinals', () => {
  const changes = [edit(2,'','新'), edit(5,'','旧')];
  const index = indexChangedHits('甲甲甲甲甲甲甲','甲甲','current',changes);
  assert.ok(index.ok);
  assert.equal(index.count,2);
  assert.deepEqual(index.at(0), {start:1,number:2});
  assert.deepEqual(index.at(1), {start:4,number:5});
  assert.deepEqual([1,2,3,4,5,6].map(index.lowerBound),[0,0,1,1,1,2]);
  for (const i of [-1,0.5,NaN,2]) assert.equal(index.at(i),undefined);
});

test('saved-side gaps include all preceding shifts and a hit crossing several edits appears once', () => {
  const changes = [edit(0,'🌙旧',''), edit(4,'','甲'), edit(5,'乙','甲'), edit(7,'新','')];
  // 🌙旧甲甲乙甲新甲 -> 甲甲甲甲甲甲
  const index = indexChangedHits('甲'.repeat(6),'甲甲甲','saved',changes);
  assert.ok(index.ok);
  assert.equal(index.count,4);
  for (let i=0; i<4; i++) assert.deepEqual(index.at(i),{start:i,number:i+1});
  const single = indexChangedHits('甲'.repeat(6),'甲','saved',changes);
  assert.ok(single.ok);
  assert.equal(single.count,2);
  assert.deepEqual(single.at(1),{start:3,number:4});
});

test('reject invalid queries, stale offsets, mixed chapters and unordered changes', () => {
  const change = edit(0,'甲','乙');
  for (const text of ['', '甲\n', '甲'.repeat(201), '\ud800']) {
    assert.equal(indexChangedHits('甲',text,'current',[change]).ok,false);
  }
  for (const changes of [[edit(0,'错','乙')], [edit(1,'甲','乙'),change],
    [change,{...edit(1,'甲',''),sourceIndex:3}], [{...change,end:2}]]) {
    assert.equal(indexChangedHits('甲甲','甲','current',changes).ok,false);
  }
  const none = indexChangedHits('甲甲','甲','current',[]);
  assert.ok(none.ok);
  assert.equal(none.count,0);
  assert.equal(none.at(0),undefined);
});

test('dense overlapping matches return stable independent cursors up to the body budget', () => {
  const body = '甲'.repeat(500000);
  const index = indexChangedHits(body,'甲甲','current',[edit(0,body,'')]);
  assert.ok(index.ok);
  assert.equal(index.count,499999);
  const last = index.at(index.lowerBound(499999));
  assert.deepEqual(last,{start:499998,number:499999});
  last.start = 0;
  assert.equal(index.at(index.count-1)?.start,499998);
});
