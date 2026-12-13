import assert from 'node:assert/strict';
import test from 'node:test';
import {createProject} from './seed.ts';
import {manuscriptRevision} from './runtime.ts';
import type {Chapter, Project} from './types.ts';
import {
  applyChapterRecovery, canApplyChapterRecovery, prepareChapterRecovery, previewChapterRecovery,
  type ChapterRecoveryPlan,
} from './chapter-recovery.ts';

const chapter = (id: string, title = '同名', body = '正文'): Chapter => ({id, title, body});
function fixture() {
  const project = createProject('合成测试');
  project.title = '  当前书名🙂  ';
  project.chapters = [chapter('left', '同名', '当前左侧\r\n'), chapter('right', '', '当前右侧')];
  project.versions = [
    {id: 'source', label: '旧稿', date: '2026-01-02', chapters: [
      chapter('__proto__', '同名', '\r\n  𠮷🙂e\u0301\t末尾  \r'),
      chapter('left', '旧章名', '同 ID 旧正文不能覆盖当前章'),
      chapter('skip', '未选章节', '未选章原文'),
      chapter('current', ' \t', ''),
      chapter('last', '', '<script>字面文本</script>'),
    ]},
    {id: 'other', label: '旧稿', title: '另一书名', date: '2026-02-03', chapters: [
      chapter('last', '另一份存稿', '不同历史正文'), chapter('foreign'),
    ]},
  ];
  project.messages = [{role: 'assistant', text: '合成消息', turnStatus: 'completed'}];
  project.pendingEdits = [{id: 'done', chapterId: 'left', before: '原', after: '改', reason: '合成', status: 'accepted'}];
  project.docMode = 'edit';
  project.editorBaseline = structuredClone(project.chapters);
  project.editorVersionId = 'other';
  project.editorVersionCompare = true;
  const plan = prepareChapterRecovery(project, 'source');
  assert.ok(plan);
  return {project, plan};
}
function freeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}
function rejectWithoutMutation(project: Project, plan: ChapterRecoveryPlan, ids: readonly string[], afterId: string | null) {
  const before = structuredClone(project);
  assert.equal(applyChapterRecovery(project, plan, ids, afterId), false);
  assert.deepEqual(project, before);
}

test('projection freezes both manuscripts independently including absent, empty and whitespace historical titles', () => {
  const {project} = fixture();
  for (const title of [undefined, '', ' \t ', '旧书名']) {
    const source = project.versions[0];
    if (title === undefined) delete source.title;
    else source.title = title;
    const plan = prepareChapterRecovery(project, source.id);
    assert.ok(plan);
    assert.equal(plan.title, project.title);
    assert.deepEqual(plan.source, source);
    assert.deepEqual(plan.chapters, project.chapters);
    assert.notEqual(plan.source.chapters[0], source.chapters[0]);
    assert.notEqual(plan.chapters[0], project.chapters[0]);
    assert.notEqual(plan.beforeVersionId, plan.afterVersionId);
    assert.ok(project.versions.every(v => v.id !== plan.beforeVersionId && v.id !== plan.afterVersionId));
  }
});

test('noncontiguous reverse clicks insert one block in source order at beginning, middle or end', () => {
  const ids = Object.freeze(['last', 'current', '__proto__']);
  for (const [anchor, index] of [[null, 0], ['left', 1], ['right', 2]] as const) {
    const {project, plan} = fixture();
    const original = structuredClone(plan);
    freeze(plan);
    const expected = structuredClone(project.chapters);
    expected.splice(index, 0, ...[0, 3, 4].map(i => project.versions[0].chapters[i]));
    const preview = previewChapterRecovery(plan, ids, anchor);
    assert.deepEqual(preview, expected);
    assert.ok(preview);
    preview[0].body = '改变预览副本';
    assert.deepEqual(previewChapterRecovery(plan, ids, anchor), expected);
    assert.ok(applyChapterRecovery(project, plan, ids, anchor));
    assert.deepEqual(project.chapters, expected);
    assert.equal(project.selectedChapter, index);
    assert.equal(project.chapters[index].id, '__proto__');
    assert.deepEqual(plan, original);
  }
});

test('empty, unknown, duplicate, already-present or malformed IDs and non-current anchors reject the whole action', () => {
  const {project, plan} = fixture();
  for (const selection of [[], [''], [' '], ['skip', 'skip'], ['left'], ['right'], ['foreign'],
    ['skip', 'left'], ['skip', 'foreign'], ['skip', 'missing'], [false], null, undefined, 'skip', new Array(1)]) {
    const ids = selection as readonly string[];
    assert.equal(previewChapterRecovery(plan, ids, 'left'), null);
    rejectWithoutMutation(project, plan, ids, 'left');
  }
  for (const anchor of ['', ' ', 'foreign', 'skip', 'missing', undefined, 0]) {
    assert.equal(previewChapterRecovery(plan, ['skip'], anchor as string), null);
    rejectWithoutMutation(project, plan, ['skip'], anchor as string);
  }
});

test('no missing ID, absent source, ambiguous identities and malformed manuscripts cannot start', () => {
  const {project} = fixture();
  for (const id of ['', ' ', 'unknown']) assert.equal(prepareChapterRecovery(project, id), null);
  for (const change of [
    (p: Project) => {p.versions[0].chapters = [chapter('left', '异名', '旧正文')];},
    (p: Project) => {p.versions[0].chapters = [];},
    (p: Project) => {p.chapters = [];},
    (p: Project) => {p.versions.push(structuredClone(p.versions[0]));},
    (p: Project) => {p.versions[0].chapters.push(chapter('last'));},
    (p: Project) => {p.chapters.push(chapter('right'));},
    (p: Project) => {p.versions[0].chapters[1].id = ' ';},
    (p: Project) => {Object.assign(p.versions[0], {label: null});},
    (p: Project) => {Object.assign(p.versions[0].chapters[0], {body: 1});},
    (p: Project) => {Object.assign(p.chapters[0], {title: false});},
  ]) {
    const p = structuredClone(project);
    change(p);
    assert.equal(prepareChapterRecovery(p, 'source'), null);
  }
});

test('limit applies to the complete result, allowing an exact 300 and rejecting an overflowing group without partial insertion', () => {
  const {project} = fixture();
  project.chapters = Array.from({length: 299}, (_, index) => chapter(String(index)));
  const plan = prepareChapterRecovery(project, 'source');
  assert.ok(plan);
  assert.equal(previewChapterRecovery(plan, ['skip', 'last'], '298'), null);
  rejectWithoutMutation(project, plan, ['skip', 'last'], '298');
  assert.equal(previewChapterRecovery(plan, ['skip'], '298')?.length, 300);
  assert.ok(applyChapterRecovery(project, plan, ['skip'], '298'));
  assert.equal(project.selectedChapter, 299);
  assert.equal(prepareChapterRecovery(project, 'source'), null);
  project.chapters = [chapter('solo')];
  project.versions[0].chapters = Array.from({length: 301}, (_, index) => chapter(String(index)));
  assert.equal(prepareChapterRecovery(project, 'source'), null);
});

test('submitting, queued/running tasks, a running conversation or a pending proposal block preparation and confirmation', () => {
  const blockers: Array<(p: Project) => void> = [
    p => {p.runtime = {submitting: true} as Project['runtime'];},
    p => {p.runtime = {task: {status: 'queued'}} as Project['runtime'];},
    p => {p.runtime = {task: {status: 'running'}} as Project['runtime'];},
    p => {p.messages.unshift({role: 'user', text: '合成', turnStatus: 'running'});},
    p => {p.pendingEdits[0].status = 'pending';},
  ];
  for (const block of blockers) {
    const {project, plan} = fixture();
    block(project);
    assert.equal(prepareChapterRecovery(project, 'source'), null);
    assert.equal(canApplyChapterRecovery(project, plan), false);
    rejectWithoutMutation(project, plan, ['skip'], null);
  }
});

test('current or source drift, even on unselected or already-present chapters, prevents stale confirmation', () => {
  const changes: Array<(p: Project) => void> = [
    p => {p.id += '-other';}, p => {p.title += '改';}, p => {p.chapters.reverse();},
    p => {p.chapters[0].title += '改';}, p => {p.chapters[1].body += '改';}, p => {p.chapters[0].id = 'other';},
    p => {p.chapters.push(chapter('skip'));}, p => {p.versions.shift();},
    p => {p.versions.push(structuredClone(p.versions[0]));}, p => {p.versions[0].id += '改';},
    p => {p.versions[0].label += '改';}, p => {p.versions[0].date += '改';}, p => {p.versions[0].title = '';},
    p => {p.versions[0].chapters.reverse();}, p => {p.versions[0].chapters[0].title += '改';},
    p => {p.versions[0].chapters[1].body += '改';}, p => {p.versions[0].chapters[2].body += '改';},
    p => {p.versions[0].chapters.pop();},
  ];
  for (const change of changes) {
    const {project, plan} = fixture();
    change(project);
    assert.equal(canApplyChapterRecovery(project, plan), false);
    rejectWithoutMutation(project, plan, ['skip'], null);
  }
});

test('tampered snapshots, occupied checkpoint IDs and repeated confirmation are rejected', () => {
  const changes: Array<(p: Project, plan: ChapterRecoveryPlan) => void> = [
    (p, plan) => {p.versions.push({...p.versions[1], id: plan.beforeVersionId});},
    (p, plan) => {p.versions.push({...p.versions[1], id: plan.afterVersionId});},
    (_, plan) => {plan.afterVersionId = plan.beforeVersionId;},
    (_, plan) => {plan.beforeVersionId = plan.source.id;},
    (_, plan) => {plan.chapters[0].body = '篡改';},
    (_, plan) => {plan.source.chapters[2].body = '篡改';},
    (_, plan) => {plan.source.chapters.reverse();},
    (_, plan) => {plan.source.label += '改';},
  ];
  for (const change of changes) {
    const {project, plan} = fixture();
    change(project, plan);
    assert.equal(canApplyChapterRecovery(project, plan), false);
    rejectWithoutMutation(project, plan, ['skip'], null);
  }
  const {project, plan} = fixture();
  assert.ok(applyChapterRecovery(project, plan, ['skip'], null));
  rejectWithoutMutation(project, plan, ['skip'], null);
  project.chapters = structuredClone(plan.chapters);
  rejectWithoutMutation(project, plan, ['last'], null);
});

test('two complete checkpoints preserve the current title, report revision and detached before/after manuscripts', () => {
  const {project, plan} = fixture();
  project.runtime = {task: {status: 'completed', report: {text: '历史评阅'}}} as unknown as Project['runtime'];
  project.updatedAt = '2000-01-02T00:00:00.000Z';
  project.messages[0].text += '已完成的变更';
  project.versions[1].chapters[0].body += '其他版本变化';
  project.versions.reverse();
  const original = structuredClone(project);
  const revision = manuscriptRevision(project);
  const oldVersions = freeze(project.versions);
  const runtime = freeze(project.runtime), messages = freeze(project.messages), edits = freeze(project.pendingEdits);
  const expected = previewChapterRecovery(plan, ['current', '__proto__'], 'left');
  assert.ok(expected);
  assert.ok(canApplyChapterRecovery(project, plan));
  assert.ok(applyChapterRecovery(project, plan, ['current', '__proto__'], 'left'));
  assert.equal(project.title, original.title);
  assert.equal(project.versions.length, oldVersions.length + 2);
  assert.deepEqual(project.versions.slice(0, -2), original.versions);
  assert.equal(project.versions[0], oldVersions[0]);
  const [before, after] = project.versions.slice(-2);
  assert.equal(before.id, plan.beforeVersionId);
  assert.equal(after.id, plan.afterVersionId);
  assert.equal(before.label, '取回章节前的稿件');
  assert.equal(after.label, '取回章节后的稿件');
  assert.equal(before.title, original.title);
  assert.equal(after.title, original.title);
  assert.equal(before.date, after.date);
  assert.equal(after.date, project.updatedAt);
  assert.ok(Number.isFinite(Date.parse(after.date)));
  assert.notEqual(project.updatedAt, original.updatedAt);
  assert.deepEqual(before.chapters, original.chapters);
  assert.deepEqual(after.chapters, expected);
  assert.deepEqual(project.chapters, expected);
  assert.equal(manuscriptRevision({title: before.title!, chapters: before.chapters}), revision);
  assert.notEqual(manuscriptRevision(project), revision);
  assert.equal(manuscriptRevision({title: after.title!, chapters: after.chapters}), manuscriptRevision(project));
  assert.equal(project.messages, messages);
  assert.equal(project.runtime, runtime);
  assert.equal(project.pendingEdits, edits);
  assert.equal(project.docMode, 'read');
  assert.equal(project.editorBaseline, null);
  assert.equal(project.editorVersionId, null);
  assert.equal(project.editorVersionCompare, false);
  project.chapters[1].body = '后续编辑';
  before.chapters[0].title = '存稿副本改名';
  assert.deepEqual(after.chapters, expected);
  assert.deepEqual(plan.chapters, original.chapters);
  assert.deepEqual(plan.source, original.versions[1]);
});

test('only necessary fields are read, even for enumerable private getters, and only manuscript fields reach snapshots', () => {
  const {project} = fixture();
  function deny(target: object, field: string) {
    Object.defineProperty(target, field, {enumerable: true, get() {throw new Error('unexpected field: ' + field);}});
  }
  for (const target of [project, ...project.chapters, project.versions[0], ...project.versions[0].chapters]) {
    deny(target, 'privateNote');
    deny(target, 'toJSON');
  }
  deny(project.messages[0], 'text');
  deny(project.pendingEdits[0], 'reason');
  deny(project.versions[1], 'label');
  deny(project.versions[1].chapters[0], 'body');
  project.runtime = {task: {status: 'completed'}} as Project['runtime'];
  deny(project.runtime!, 'request');
  deny(project.runtime!.task!, 'report');
  const plan = prepareChapterRecovery(project, 'source');
  assert.ok(plan);
  assert.deepEqual(Object.keys(plan).sort(), ['afterVersionId', 'beforeVersionId', 'chapters', 'projectId', 'source', 'title']);
  assert.deepEqual(Object.keys(plan.source).sort(), ['chapters', 'date', 'id', 'label']);
  for (const target of [plan, plan.source, ...plan.chapters, ...plan.source.chapters]) deny(target, 'secret');
  assert.ok(canApplyChapterRecovery(project, plan));
  assert.ok(applyChapterRecovery(project, plan, ['last'], 'right'));
  for (const ch of [...project.chapters, ...project.versions.slice(-2).flatMap(v => v.chapters)]) {
    assert.deepEqual(Object.keys(ch).sort(), ['body', 'id', 'title']);
  }
});

test('planning and preview tolerate deep-frozen inputs, while invalid standalone plans fail closed', () => {
  const {project, plan} = fixture();
  const original = structuredClone({project, plan});
  freeze(project);
  freeze(plan);
  assert.ok(prepareChapterRecovery(project, 'source'));
  assert.ok(canApplyChapterRecovery(project, plan));
  const preview = previewChapterRecovery(plan, Object.freeze(['last']), null);
  assert.ok(preview);
  preview[0].body = '改动取回章';
  preview[1].title = '改动当前章';
  assert.deepEqual({project, plan}, original);
  const changes: Array<(p: ChapterRecoveryPlan) => void> = [
    p => {p.chapters = [];}, p => {p.chapters.push(p.chapters[0]);},
    p => {p.source.chapters.push(p.source.chapters[0]);},
    p => {p.source.chapters[0].id = '';}, p => {p.afterVersionId = p.beforeVersionId;},
    p => {Object.assign(p.source, {date: false});}, p => {Object.assign(p.chapters[0], {body: null});},
  ];
  for (const mutate of changes) {
    const bad = structuredClone(plan);
    mutate(bad);
    assert.equal(previewChapterRecovery(bad, ['last'], null), null);
  }
});
