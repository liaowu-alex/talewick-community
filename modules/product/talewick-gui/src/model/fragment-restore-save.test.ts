import assert from 'node:assert/strict';
import test from 'node:test';
import {createProject} from './seed.ts';
import {loadState, saveState} from './store.ts';
import {findReportVersions} from './report-version.ts';
import {manuscriptRevision} from './runtime.ts';
import {prepareReplace} from './manuscript-replace.ts';
import {prepareFragmentRestore, previewFragmentRestore} from './fragment-restore.ts';
import {persistFragmentRestore, persistManuscriptReplace} from './chapter-organization-save.ts';

function afterRewrite() {
  let disk = '';
  const storage = {getItem: () => disk, setItem: (_key: string, value: string) => {disk = value;}};
  const state = loadState(storage);
  const project = createProject('合成片段恢复');
  project.phase = 'done'; project.status = 'ready'; project.docOpen = true;
  project.title = '同名章';
  project.chapters = [
    {id: 'a', title: '同名章', body: '红灯在。\n红灯亮。'},
    {id: 'b', title: '同名章', body: '红灯灭。'},
  ];
  project.versions = [];
  const report = {id: 'synthetic', createdAt: '2026-12-15', title: project.title, synthetic: true,
    manuscriptRevision: manuscriptRevision(project)};
  state.projects = [project, createProject('相邻作品')];
  state.activeProjectId = project.id;
  const plan = prepareReplace(project);
  assert.ok(plan);
  const save = (next: typeof state) => saveState(next, storage);
  const replaced = persistManuscriptReplace(state, plan, {find:'红灯', replacement:'青灯', chapterId:null}, [0, 1, 2], save);
  assert.ok(replaced.ok);
  const updated = loadState(storage);
  updated.projects[0].chapters[0].body += '\n新段落';
  updated.quote = '青灯'; updated.quoteSource = {chapterId:'a', start:0};
  assert.ok(save(updated).ok);
  const live = loadState(storage);
  const selection = prepareFragmentRestore(live.projects[0], plan.beforeVersionId);
  assert.ok(selection);
  return {live, selection, storage, save, report};
}

test('recover two nonadjacent edits after a batch replacement without losing new prose or transferring a review', () => {
  const {live, selection, storage, save, report} = afterRewrite();
  const original = structuredClone(live);
  const expected = [
    {id: 'a', title: '同名章', body: '青灯在。\n红灯亮。\n新段落'},
    {id: 'b', title: '同名章', body: '红灯灭。'},
  ];
  const preview = previewFragmentRestore(selection, [3, 1]);
  assert.deepEqual(preview, expected);
  preview![0].body = '篡改预览不应影响落盘';
  assert.ok(persistFragmentRestore(live, selection, [3, 1], save).ok);
  assert.deepEqual(live, original);
  const reloaded = loadState(storage), project = reloaded.projects[0];
  assert.equal(reloaded.quote, '');
  assert.equal(reloaded.quoteSource, undefined);
  assert.deepEqual(reloaded.projects[1], live.projects[1]);
  assert.deepEqual(project.chapters, expected);
  assert.deepEqual(project.versions.slice(0, 2), live.projects[0].versions);
  assert.deepEqual(project.versions[2].chapters, live.projects[0].chapters);
  assert.deepEqual(project.versions[3].chapters, expected);
  assert.equal(findReportVersions(project.versions, [report]).get(report.id)?.id, selection.source.id);
  assert.equal(findReportVersions(project.versions.slice(2), [report]).size, 0);
  assert.notEqual(manuscriptRevision(project), report.manuscriptRevision);
  const undo = prepareFragmentRestore(project, selection.beforeVersionId);
  assert.ok(undo && persistFragmentRestore(reloaded, undo, [0, 1], save).ok);
  assert.deepEqual(loadState(storage).projects[0].chapters, live.projects[0].chapters);
});

test('late drift, wrong project and storage errors do not publish the candidate or consume the plan', () => {
  const {live, selection, storage, save} = afterRewrite();
  const original = structuredClone(live), disk = storage.getItem();
  for (const fail of [() => ({ok:false}), () => { throw new Error('quota'); }]) {
    assert.equal(persistFragmentRestore(live, selection, [1], fail).ok, false);
    assert.deepEqual(live, original);
    assert.equal(storage.getItem(), disk);
  }
  let writes = 0;
  const persist = (state: typeof live) => { writes++; return save(state); };
  for (const change of [
    (s: typeof live) => {s.activeProjectId = s.projects[1].id;},
    (s: typeof live) => {s.projects.push(structuredClone(s.projects[0]));},
    (s: typeof live) => {s.projects[0].chapters[1].body += '续写';},
    (s: typeof live) => {s.projects[0].versions[0].chapters[0].body += '旧稿变化';},
  ]) {
    const drifted = structuredClone(live);
    change(drifted);
    assert.equal(persistFragmentRestore(drifted, selection, [1], persist).ok, false);
  }
  assert.equal(writes, 0);
  assert.ok(persistFragmentRestore(live, selection, [1], persist).ok);
  assert.equal(persistFragmentRestore(loadState(storage), selection, [1], persist).ok, false);
  assert.equal(writes, 1);
});
