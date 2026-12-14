import assert from 'node:assert/strict';
import test from 'node:test';
import {createProject} from './seed.ts';
import {applyVersionRestore, loadState, prepareVersionRestore, saveState} from './store.ts';
import {findReportVersions} from './report-version.ts';
import {manuscriptRevision} from './runtime.ts';
import {prepareReplace} from './manuscript-replace.ts';
import {persistManuscriptReplace} from './chapter-organization-save.ts';

function fixture() {
  let disk = '';
  const storage = {getItem: () => disk, setItem: (_key: string, value: string) => {disk = value;}};
  const state = loadState(storage);
  const project = createProject('合成替换测试');
  project.title = '春风'; project.phase = 'done'; project.status = 'ready'; project.docOpen = true;
  project.chapters = [
    {id: 'a', title: '春风', body: '春风\r\n同名春风。'},
    {id: 'b', title: '春风', body: '  🌿春风 e\u0301  '},
  ];
  project.versions = [{id: 'v', label: '更早的存稿', date: '2026-12-01', title: project.title,
    chapters: [{id: 'a', title: '旧章名', body: '春风'}]}];
  const other = createProject('相邻作品');
  state.projects = [project, other];
  state.activeProjectId = project.id;
  state.quote = '春风'; state.quoteSource = {chapterId: 'a', start: 0};
  assert.ok(saveState(state, storage).ok);
  const live = loadState(storage);
  const plan = prepareReplace(live.projects[0]);
  assert.ok(plan);
  return {live, storage, plan, query: {find: '春风', replacement: '春风$&', chapterId: null}};
}

test('durable partial replacement keeps old report on the before snapshot, with exact reload and rollback', () => {
  const {live, storage, plan, query} = fixture();
  const original = structuredClone(live);
  const report = {id: 'synthetic', createdAt: '2026-12-14', title: live.projects[0].title,
    synthetic: true, manuscriptRevision: manuscriptRevision(live.projects[0])};
  const save = (next: typeof live) => saveState(next, storage);
  const result = persistManuscriptReplace(live, plan, query, [2, 0], save);
  assert.ok(result.ok);
  assert.deepEqual(live, original);
  const saved = loadState(storage);
  assert.deepEqual(saved.projects[1], original.projects[1]);
  assert.equal(saved.quote, ''); assert.equal(saved.quoteSource, undefined);
  const p = saved.projects[0];
  assert.deepEqual(p.chapters, [
    {id: 'a', title: '春风', body: '春风$&\r\n同名春风。'},
    {id: 'b', title: '春风', body: '  🌿春风$& e\u0301  '},
  ]);
  assert.equal(p.versions.length, 3);
  assert.deepEqual(p.versions[0], original.projects[0].versions[0]);
  assert.equal(findReportVersions(p.versions, [report]).get(report.id)?.id, plan.beforeVersionId);
  assert.equal(findReportVersions([p.versions[2]], [report]).size, 0);
  assert.notEqual(manuscriptRevision(p), report.manuscriptRevision);
  const undo = prepareVersionRestore(p, plan.beforeVersionId);
  assert.ok(undo && applyVersionRestore(p, undo));
  assert.deepEqual(p.chapters, original.projects[0].chapters);
  assert.equal(manuscriptRevision(p), report.manuscriptRevision);
});

test('deleting a whole chapter body survives a failed write and retry, with no stale replay', () => {
  const {live, storage, plan} = fixture();
  const original = structuredClone(live), disk = storage.getItem();
  const query = {find: live.projects[0].chapters[1].body, replacement: '', chapterId: 'b'};
  for (const fail of [() => ({ok: false}), () => {throw new Error('storage unavailable');}]) {
    const result = persistManuscriptReplace(live, plan, query, [0], fail);
    assert.equal(result.ok, false);
    assert.equal('state' in result, false);
    assert.deepEqual(live, original); assert.equal(storage.getItem(), disk);
  }
  let writes = 0;
  const write = (next: typeof live) => {writes++; return saveState(next, storage);};
  const switched = structuredClone(live);
  switched.activeProjectId = switched.projects[1].id;
  assert.equal(persistManuscriptReplace(switched, plan, query, [0], write).ok, false);
  const drift = structuredClone(live);
  drift.projects[0].chapters[0].body += '后来新增';
  assert.equal(persistManuscriptReplace(drift, plan, query, [0], write).ok, false);
  assert.equal(writes, 0);
  assert.ok(persistManuscriptReplace(live, plan, query, [0], write).ok);
  const saved = loadState(storage);
  assert.deepEqual(saved.projects[0].chapters[1], {id: 'b', title: '春风', body: ''});
  assert.equal(saved.projects[0].versions.length, 3);
  assert.equal(persistManuscriptReplace(saved, plan, query, [0], write).ok, false);
  assert.equal(writes, 1);
});
