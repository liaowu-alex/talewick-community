import assert from 'node:assert/strict';
import test from 'node:test';
import {createProject} from './seed.ts';
import {manuscriptRevision} from './runtime.ts';
import type {Project} from './types.ts';
import {
  applyReplace, canApplyReplace, findReplaceHits, prepareReplace, previewReplace,
  type ReplacePlan, type ReplaceQuery,
} from './manuscript-replace.ts';

const query = (find = '甲', replacement = '乙', chapterId: string | null = null): ReplaceQuery =>
  ({find, replacement, chapterId});

function fixture(bodies = ['甲甲甲', '🙂甲\r\n甲', '甲']) {
  const project = createProject('合成测试');
  project.title = '  甲🙂  ';
  project.chapters = bodies.map((body, i) => ({
    id: ['left', '__proto__', 'current'][i] ?? 'chapter-' + i, title: i === 2 ? '' : '甲', body,
  }));
  project.versions = [{id: 'old', label: '甲', date: '2026-01-01', chapters: [{id: 'left', title: '旧章', body: '甲旧稿'}]}];
  project.messages = [{role: 'assistant', text: '甲消息', turnStatus: 'completed'}];
  project.pendingEdits = [{id: 'handled', chapterId: 'left', before: '甲', after: '乙', reason: '合成', status: 'accepted'}];
  project.docMode = 'edit';
  project.editorBaseline = structuredClone(project.chapters);
  project.editorVersionId = 'old';
  project.editorVersionCompare = true;
  const plan = prepareReplace(project);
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

function rejected(project: Project, plan: ReplacePlan, input: ReplaceQuery, indices: readonly number[]) {
  const before = structuredClone(project);
  assert.equal(applyReplace(project, plan, input, indices), false);
  assert.deepEqual(project, before);
}

test('body-only literal hits retain original chapter indices and end-exclusive UTF-16 offsets', () => {
  const {plan} = fixture(['🙂甲甲甲', '甲\r\n🙂甲', '']);
  assert.deepEqual(findReplaceHits(plan, query()), {ok: true, hits: [
    {chapterId: 'left', chapterIndex: 0, start: 2, end: 3},
    {chapterId: 'left', chapterIndex: 0, start: 3, end: 4},
    {chapterId: 'left', chapterIndex: 0, start: 4, end: 5},
    {chapterId: '__proto__', chapterIndex: 1, start: 0, end: 1},
    {chapterId: '__proto__', chapterIndex: 1, start: 5, end: 6},
  ]});
  assert.deepEqual(findReplaceHits(plan, query('🙂', '', '__proto__')), {ok: true, hits: [
    {chapterId: '__proto__', chapterIndex: 1, start: 3, end: 5},
  ]});
  assert.deepEqual(findReplaceHits(plan, query('甲', '', 'current')), {ok: true, hits: []});
  assert.deepEqual(findReplaceHits(plan, query('甲甲甲甲')), {ok: true, hits: []});
  assert.deepEqual(findReplaceHits(plan, query('甲甲')), {ok: true, hits: [
    {chapterId: 'left', chapterIndex: 0, start: 2, end: 4},
  ]});
});

test('case, spaces, tabs and decomposed Unicode are exact, with no cross-field or cross-chapter matching', () => {
  const {plan} = fixture(['a A a\té e\u0301 ', 'b', '']);
  assert.deepEqual(previewReplace(plan, query(' a\t', '  '), [0])?.[0].body, 'a A  é e\u0301 ');
  assert.equal(previewReplace(plan, query('A', 'x'), [0])?.[0].body, 'a x a\té e\u0301 ');
  assert.equal(previewReplace(plan, query(' ', ''), [3, 0])?.[0].body, 'aA a\té e\u0301');
  assert.equal(previewReplace(plan, query('é', 'É'), [0])?.[0].body, 'a A a\tÉ e\u0301 ');
  for (const find of ['甲a', ' b', '甲']) assert.deepEqual(findReplaceHits(plan, query(find)), {ok: true, hits: []});
});

test('literal metacharacters, dollar replacements and markup are never interpreted or searched again', () => {
  const find = '[.*](a)?\\^$';
  const replacement = '$&$1$$' + String.fromCharCode(96) + "$' <b>" + find;
  const {plan} = fixture([find + '\r\n' + find + '\t' + find]);
  const preview = previewReplace(plan, query(find, replacement), [2, 0]);
  assert.equal(preview?.[0].body, replacement + '\r\n' + find + '\t' + replacement);
  const adjacent = fixture(['aaaaa']).plan;
  assert.equal(previewReplace(adjacent, query('aa', 'aaaa'), [1, 0])?.[0].body, 'a'.repeat(9));
  assert.equal(previewReplace(adjacent, query('aa', ''), [0, 1])?.[0].body, 'a');
});

test('scoped hit indices start at zero and deletion can leave empty bodies without deleting chapters', () => {
  const {project, plan} = fixture();
  const input = query('甲', '', 'current');
  const preview = previewReplace(plan, input, [0]);
  assert.deepEqual(preview, [plan.chapters[0], plan.chapters[1], {id: 'current', title: '', body: ''}]);
  assert.ok(applyReplace(project, plan, input, [0]));
  assert.equal(project.selectedChapter, 2);
  assert.deepEqual(project.chapters, preview);
});

test('empty search, bad scope, non-strings, line separators and unpaired surrogates fail without edits', () => {
  const {project, plan} = fixture();
  const invalid: unknown[] = [null, undefined, {}, query(''), query('甲', '', 'missing'), query('甲', '', ''),
    {...query(), chapterId: undefined}, {...query(), find: 1}, {...query(), replacement: null}];
  for (const bad of ['\r', '\n', '\r\n', '\u0085', '\u2028', '\u2029', '\ud800', '\udc00', '\ud800x\udc00']) {
    invalid.push(query('甲' + bad), query('甲', bad + 'x'));
  }
  for (const input of invalid) {
    const result = findReplaceHits(plan, input as ReplaceQuery);
    assert.equal(result.ok, false);
    if (!result.ok) assert.match(result.error, /[\u4e00-\u9fff]/);
    assert.equal(previewReplace(plan, input as ReplaceQuery, [0]), null);
    rejected(project, plan, input as ReplaceQuery, [0]);
  }
});

test('200 UTF-16 units in each field are accepted, 201 are refused without truncation', () => {
  const full = '𠮷'.repeat(100), replacement = '🙂'.repeat(100);
  const {project, plan} = fixture([full + 'x']);
  assert.equal(previewReplace(plan, query(full, replacement), [0])?.[0].body, replacement + 'x');
  for (const input of [query(full + 'x'), query(full, replacement + 'x')]) {
    const found = findReplaceHits(plan, input);
    assert.ok(!found.ok);
    assert.match(found.error, /200/);
    rejected(project, plan, input, [0]);
  }
});

test('500 matches are selectable, the 501st rejects the complete query and narrowing scope works', () => {
  const {project, plan} = fixture(['甲'.repeat(500), '甲']);
  const all = findReplaceHits(plan, query());
  assert.ok(!all.ok);
  assert.match(all.error, /500.*缩小/);
  assert.equal('hits' in all, false);
  assert.equal(previewReplace(plan, query(), [0]), null);
  rejected(project, plan, query(), [0]);
  const scoped = query('甲', '甲乙', 'left');
  const found = findReplaceHits(plan, scoped);
  assert.ok(found.ok);
  assert.equal(found.hits.length, 500);
  const indices = found.hits.map((_, index) => index).reverse();
  assert.ok(applyReplace(project, plan, scoped, indices));
  assert.deepEqual(project.chapters.map(c => c.body), ['甲乙'.repeat(500), '甲']);
});

test('invalid selections, empty result and identical strings do not produce a preview or a save', () => {
  const {project, plan} = fixture();
  for (const raw of [[], [0, 0], [0, 6], [-1], [1.5], [NaN], [Infinity], ['0'], [null], [true], new Array(1), null, '0']) {
    const indices = raw as readonly number[];
    assert.equal(previewReplace(plan, query(), indices), null);
    rejected(project, plan, query(), indices);
  }
  const unchanged = query('甲', '甲');
  assert.deepEqual(findReplaceHits(plan, unchanged), findReplaceHits(plan, query()));
  for (const input of [unchanged, query('无此字串')]) {
    assert.equal(previewReplace(plan, input, [0]), null);
    rejected(project, plan, input, [0]);
  }
});

test('unsorted cross-chapter selection saves exactly the preview and two independent complete versions', () => {
  const {project, plan} = fixture();
  const indices = Object.freeze([5, 4, 3]);
  const input = Object.freeze(query('甲', '重写🙂甲'));
  project.updatedAt = '2026-01-01T00:00:00.000Z';
  project.runtime = {task: {status: 'completed', report: {text: '合成报告'}}} as unknown as Project['runtime'];
  const original = structuredClone(project), revision = manuscriptRevision(project);
  const oldVersions = freeze(project.versions);
  const messages = freeze(project.messages), pending = freeze(project.pendingEdits), runtime = freeze(project.runtime);
  const savedPlan = structuredClone(plan);
  freeze(plan);
  const expected = structuredClone(project.chapters);
  expected[1].body = '🙂重写🙂甲\r\n重写🙂甲';
  expected[2].body = '重写🙂甲';
  const preview = previewReplace(plan, input, indices);
  assert.deepEqual(preview, expected);
  assert.ok(preview);
  preview[0].body = '篡改未选章副本';
  preview[1].body = '篡改预览';
  assert.ok(applyReplace(project, plan, input, indices));
  assert.deepEqual(project.chapters, expected);
  assert.equal(project.title, original.title);
  assert.equal(project.selectedChapter, 1);
  assert.equal(project.docMode, 'read');
  assert.equal(project.editorBaseline, null);
  assert.equal(project.editorVersionId, null);
  assert.equal(project.editorVersionCompare, false);
  assert.deepEqual(plan, savedPlan);
  assert.equal(project.versions.length, oldVersions.length + 2);
  assert.equal(project.versions[0], oldVersions[0]);
  assert.equal(project.pendingEdits, pending);
  assert.equal(project.runtime, runtime);
  assert.equal(project.messages, messages);
  const [before, after] = project.versions.slice(-2);
  assert.deepEqual(before, {id: plan.beforeVersionId, label: '替换正文前的稿件', title: original.title,
    date: project.updatedAt, chapters: original.chapters});
  assert.deepEqual(after, {id: plan.afterVersionId, label: '替换正文后的稿件', title: original.title,
    date: project.updatedAt, chapters: expected});
  assert.notEqual(project.updatedAt, original.updatedAt);
  assert.ok(Number.isFinite(Date.parse(project.updatedAt)));
  assert.equal(manuscriptRevision({title: before.title!, chapters: before.chapters}), revision);
  assert.notEqual(manuscriptRevision(project), revision);
  assert.equal(canApplyReplace(project, plan), false);
  rejected(project, plan, input, indices);
  project.chapters[1].body = '后续编辑';
  before.chapters[0].title = '存稿副本';
  assert.deepEqual(after.chapters, expected);
  assert.deepEqual(plan, savedPlan);
});

test('running tasks, conversation and pending review block both opening and confirmation', () => {
  const blockers: Array<(project: Project) => void> = [
    p => {p.runtime = {submitting: true} as Project['runtime'];},
    p => {p.runtime = {task: {status: 'queued'}} as Project['runtime'];},
    p => {p.runtime = {task: {status: 'running'}} as Project['runtime'];},
    p => {p.messages.unshift({role: 'user', text: '合成', turnStatus: 'running'});},
    p => {p.pendingEdits[0].status = 'pending';},
  ];
  for (const block of blockers) {
    const {project, plan} = fixture();
    block(project);
    assert.equal(prepareReplace(project), null);
    assert.equal(canApplyReplace(project, plan), false);
    rejected(project, plan, query(), [0]);
  }
});

test('project identity, scoped-out chapter changes, order, tampering and checkpoint collisions invalidate confirmation', () => {
  const changes: Array<(project: Project, plan: ReplacePlan) => void> = [
    p => {p.id += 'different';}, p => {p.title += '改';}, p => {p.chapters.reverse();}, p => {p.chapters.pop();},
    p => {p.chapters[0].id += '改';}, p => {p.chapters[0].body += '改';}, p => {p.chapters[2].title += '改';},
    p => {p.chapters[1].body += '范围外变化';},
    (p, plan) => {p.versions.push({...p.versions[0], id: plan.beforeVersionId});},
    (p, plan) => {p.versions.push({...p.versions[0], id: plan.afterVersionId});},
    (_, plan) => {plan.afterVersionId = plan.beforeVersionId;},
    (_, plan) => {plan.chapters[0].body = '甲篡改快照';},
  ];
  for (const change of changes) {
    const {project, plan} = fixture();
    change(project, plan);
    assert.equal(canApplyReplace(project, plan), false);
    rejected(project, plan, query('甲', '', 'left'), [0]);
  }
});

test('malformed standalone snapshots fail even when the offending chapter is outside the requested scope', () => {
  for (const mutate of [
    (p: ReplacePlan) => {p.chapters = [];},
    (p: ReplacePlan) => {p.chapters[1].id = ' ';},
    (p: ReplacePlan) => {p.chapters[1].id = 'left';},
    (p: ReplacePlan) => {Object.assign(p.chapters[1], {body: null});},
    (p: ReplacePlan) => {p.beforeVersionId = '';},
    (p: ReplacePlan) => {p.chapters = Array.from({length: 301}, (_, i) => ({id: String(i), title: '', body: '甲'}));},
  ]) {
    const {plan} = fixture();
    mutate(plan);
    const input = query('甲', '乙', 'left');
    assert.equal(findReplaceHits(plan, input).ok, false);
    assert.equal(previewReplace(plan, input, [0]), null);
  }
});

test('only manuscript fields and blocking flags are accessed, including on deeply frozen originals', () => {
  const {project} = fixture();
  const original = structuredClone(project);
  const frozen = freeze(structuredClone(project));
  const snapshot = prepareReplace(frozen);
  assert.ok(snapshot);
  assert.ok(canApplyReplace(frozen, snapshot));
  assert.ok(previewReplace(freeze(snapshot), query(), [0]));
  assert.deepEqual(frozen, original);
  function deny(target: object, field: string) {
    Object.defineProperty(target, field, {enumerable: true, get() {throw new Error('unexpected field: ' + field);}});
  }
  for (const target of [project, ...project.chapters]) {
    deny(target, 'secret');
    deny(target, 'toJSON');
  }
  deny(project.messages[0], 'text');
  deny(project.pendingEdits[0], 'reason');
  deny(project.versions[0].chapters[0], 'body');
  project.runtime = {task: {status: 'completed'}} as Project['runtime'];
  deny(project.runtime!, 'request');
  deny(project.runtime!.task!, 'report');
  const plan = prepareReplace(project);
  assert.ok(plan);
  assert.deepEqual(Object.keys(plan).sort(), ['afterVersionId', 'beforeVersionId', 'chapters', 'projectId', 'title']);
  assert.notEqual(plan.chapters[0], project.chapters[0]);
  const input = query();
  for (const target of [plan, ...plan.chapters, input]) deny(target, 'privateNote');
  const result = findReplaceHits(plan, input);
  assert.ok(result.ok);
  result.hits[0].start = 999;
  assert.ok(applyReplace(project, plan, input, [0]));
  assert.equal(project.chapters[0].body, '乙甲甲');
  for (const chapter of [...project.chapters, ...project.versions.slice(-2).flatMap(v => v.chapters)]) {
    assert.deepEqual(Object.keys(chapter).sort(), ['body', 'id', 'title']);
  }
});
