import assert from 'node:assert/strict';
import test from 'node:test';
import {createProject} from './seed.ts';
import {manuscriptRevision} from './runtime.ts';
import type {Chapter, Project} from './types.ts';
import {
  applyFragmentRestore, canApplyFragmentRestore, listFragmentChanges, prepareFragmentRestore,
  previewFragmentRestore, type FragmentRestorePlan,
} from './fragment-restore.ts';

const chapter = (id: string, body: string, title = '同名'): Chapter => ({id, title, body});
function fixture(
  current = [chapter('new', '当前新增'), chapter('__proto__', '🙂新甲。新乙。续写', '现章名'), chapter('b', '今', '')],
  saved = [chapter('b', '昔', '旧章名'), chapter('gone', '历史独有'), chapter('__proto__', '🙂旧甲。旧乙。')],
) {
  const project = createProject('合成测试');
  project.title = '  现书名🙂  ';
  project.chapters = current;
  project.versions = [
    {id: 'source', label: '同名版本', date: '2026-01-01', chapters: saved},
    {id: 'other', label: '同名版本', date: '2026-01-02', chapters: [chapter('b', '另一版本')]},
  ];
  project.messages = [{role: 'assistant', text: '已有消息', turnStatus: 'completed'}];
  project.pendingEdits = [{id: 'handled', chapterId: 'b', before: '原', after: '改', reason: '合成', status: 'accepted'}];
  project.docMode = 'edit';
  project.editorBaseline = structuredClone(current);
  project.editorVersionId = 'other';
  project.editorVersionCompare = true;
  const plan = prepareFragmentRestore(project, 'source');
  assert.ok(plan);
  return {project, plan};
}
function changesFor(plan: FragmentRestorePlan) {
  const result = listFragmentChanges(plan);
  assert.ok(result.ok);
  return result.changes;
}
function freeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}
function rejectUnchanged(project: Project, plan: FragmentRestorePlan, indices: readonly number[]) {
  const original = structuredClone(project);
  assert.equal(applyFragmentRestore(project, plan, indices), false);
  assert.deepEqual(project, original);
}

test('shared IDs map to both original arrays, adjacent edits group, and repeated words restore by UTF-16 offset', () => {
  const {plan} = fixture();
  assert.deepEqual(changesFor(plan), [
    {chapterIndex: 1, sourceIndex: 2, start: 2, end: 3, current: '新', saved: '旧'},
    {chapterIndex: 1, sourceIndex: 2, start: 5, end: 6, current: '新', saved: '旧'},
    {chapterIndex: 1, sourceIndex: 2, start: 8, end: 10, current: '续写', saved: ''},
    {chapterIndex: 2, sourceIndex: 0, start: 0, end: 1, current: '今', saved: '昔'},
  ]);
  assert.deepEqual(previewFragmentRestore(plan, [1]), [
    chapter('new', '当前新增'), chapter('__proto__', '🙂新甲。旧乙。续写', '现章名'), chapter('b', '今', ''),
  ]);
  assert.deepEqual(previewFragmentRestore(plan, [3, 2, 1, 0]), [
    chapter('new', '当前新增'), chapter('__proto__', '🙂旧甲。旧乙。', '现章名'), chapter('b', '昔', ''),
  ]);
});

test('zero-width insertion, deletion to empty and unequal lengths use original positions once', () => {
  const {project, plan} = fixture(
    [chapter('a', '甲锚乙尾'), chapter('b', '删光'), chapter('c', '')],
    [chapter('a', '开头甲锚长长尾补'), chapter('b', ''), chapter('c', '补入')],
  );
  const changes = changesFor(plan);
  assert.deepEqual(changes.map(c => [c.chapterIndex, c.start, c.end, c.current, c.saved]), [
    [0, 0, 0, '', '开头'], [0, 2, 3, '乙', '长长'], [0, 4, 4, '', '补'],
    [1, 0, 2, '删光', ''], [2, 0, 0, '', '补入'],
  ]);
  const indices = Object.freeze([4, 1, 3, 0]);
  assert.ok(applyFragmentRestore(project, plan, indices));
  assert.deepEqual(project.chapters.map(c => c.body), ['开头甲锚长长尾', '', '补入']);
  assert.equal(project.selectedChapter, 0);
});

test('unchanged, title-only, moved or wholly disjoint chapters open with zero changes and never create checkpoints', () => {
  for (const saved of [[chapter('b', '乙', '异名'), chapter('a', '甲')], [chapter('unrelated', '甲')]]) {
    const {project, plan} = fixture([chapter('a', '甲'), chapter('b', '乙')], saved);
    assert.ok(canApplyFragmentRestore(project, plan));
    assert.deepEqual(changesFor(plan), []);
    assert.equal(previewFragmentRestore(plan, [0]), null);
    rejectUnchanged(project, plan, [0]);
  }
});

test('Unicode graphemes, CRLF, original spaces, blank lines and literal markup survive exact restoration', () => {
  const current = '  👩🏽‍🚀左e\u0301右𠮷\r\n\t🙂\r\n\r\n尾  ';
  const saved = '  👩🏻‍🚀左é右𠀀\n\t🙂\r\n\r尾  <b>$&</b>';
  const {plan} = fixture([chapter('a', current)], [chapter('a', saved)]);
  const changes = changesFor(plan);
  assert.ok(changes.some(c => c.current === '👩🏽‍🚀' && c.saved === '👩🏻‍🚀'));
  assert.ok(changes.some(c => c.current === 'e\u0301' && c.saved === 'é'));
  let end = 0;
  for (const change of changes) {
    assert.ok(change.start >= end);
    assert.equal(current.slice(change.start, change.end), change.current);
    end = change.end;
  }
  assert.equal(previewFragmentRestore(plan, changes.map((_, index) => index))?.[0].body, saved);
});

test('ambiguous repeated lines yield ordered non-overlapping changes and all selections reassemble the saved text', () => {
  let seed = 47;
  const tokens = ['甲', '甲', '乙', ' ', '\t', '🌙', '\r\n', '\n', 'e\u0301'];
  const next = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0);
  const text = () => Array.from({length: next() % 45}, () => tokens[next() % tokens.length]).join('');
  for (let round = 0; round < 60; round++) {
    const current = text(), saved = text();
    const {plan} = fixture([chapter('a', current)], [chapter('a', saved)]);
    const changes = changesFor(plan);
    let cursor = 0;
    for (const c of changes) {
      assert.ok(c.start >= cursor && c.end >= c.start && c.end <= current.length);
      assert.equal(current.slice(c.start, c.end), c.current);
      assert.notEqual(c.current, c.saved);
      cursor = c.end;
    }
    if (current === saved) assert.equal(changes.length, 0);
    else assert.equal(previewFragmentRestore(plan, changes.map((_, i) => i).reverse())?.[0].body, saved);
  }
});

test('empty, duplicate, invalid or out-of-bounds selections fail atomically and fabricated ranges cannot override originals', () => {
  const {project, plan} = fixture();
  for (const raw of [[], [0, 0], [2, 1, 2], [-1], [0, 4], [null], [1.5], [NaN], [Infinity], ['1'], new Array(1), '0', null]) {
    const indices = raw as readonly number[];
    assert.equal(previewFragmentRestore(plan, indices), null);
    rejectUnchanged(project, plan, indices);
  }
  const changes = changesFor(plan);
  Object.assign(changes[1], {start: 0, end: 10, saved: '伪造覆盖'});
  changes.reverse();
  const preview = previewFragmentRestore(plan, [1]);
  assert.ok(preview);
  preview[1].body = '改写预览副本';
  assert.ok(applyFragmentRestore(project, plan, [1]));
  assert.equal(project.chapters[1].body, '🙂新甲。旧乙。续写');
});

test('both sides allow exactly 300 chapters and reject 301, bad IDs, malformed metadata and ambiguous sources', () => {
  const current = Array.from({length: 300}, (_, i) => chapter(String(i), '今'));
  const saved = current.map(c => ({...c, body: '昔'}));
  const {project, plan} = fixture(current, saved);
  assert.equal(changesFor(plan).length, 300);
  assert.ok(previewFragmentRestore(plan, [299]));
  const mutate: Array<(p: Project) => void> = [
    p => {p.chapters.push(chapter('extra', ''));},
    p => {p.versions[0].chapters.push(chapter('extra', ''));},
    p => {p.chapters[1].id = '0';}, p => {p.versions[0].chapters[1].id = '0';},
    p => {p.chapters[0].id = ' ';}, p => {p.versions[0].chapters[0].id = '';},
    p => {p.chapters = [];}, p => {p.versions[0].chapters = [];},
    p => {Object.assign(p.versions[0], {date: 1});},
    p => {Object.assign(p.chapters[0], {body: null});},
    p => {p.versions.push(structuredClone(p.versions[0]));},
  ];
  for (const change of mutate) {
    const copy = structuredClone(project);
    change(copy);
    assert.equal(prepareFragmentRestore(copy, 'source'), null);
  }
  assert.equal(prepareFragmentRestore(project, 'missing'), null);
  assert.equal(prepareFragmentRestore(project, ''), null);
  const invalid = structuredClone(plan);
  invalid.source.chapters[1].id = '0';
  assert.equal(listFragmentChanges(invalid).ok, false);
  assert.equal(previewFragmentRestore(invalid, [0]), null);
});

test('500 grouped differences are usable, the 501st rejects all earlier changes too', () => {
  const current = Array.from({length: 250}, (_, i) => chapter(String(i), '甲锚甲'));
  const saved = current.map(c => ({...c, body: '乙锚乙'}));
  const {plan} = fixture(current, saved);
  assert.equal(changesFor(plan).length, 500);
  const all = Array.from({length: 500}, (_, i) => i);
  assert.deepEqual(previewFragmentRestore(plan, all), saved);
  const overflow = fixture([...current, chapter('extra', '甲')], [...saved, chapter('extra', '乙')]);
  const result = listFragmentChanges(overflow.plan);
  assert.ok(!result.ok);
  assert.match(result.error, /500/);
  assert.equal('changes' in result, false);
  assert.equal(previewFragmentRestore(overflow.plan, [0]), null);
  rejectUnchanged(overflow.project, overflow.plan, [0]);
});

test('500000 UTF-16 budget sums both sides of changed pairs and skips identical or unpaired bodies', () => {
  const big = '🙂'.repeat(125000);
  const current = [chapter('a', big), chapter('b', ''), chapter('c', big), chapter('only-now', big)];
  const saved = [chapter('a', ''), chapter('b', big), chapter('c', big), chapter('only-then', big)];
  const {plan} = fixture(current, saved);
  assert.equal(changesFor(plan).length, 2);
  assert.equal(previewFragmentRestore(plan, [1])?.[1].body, big);
  const overflow = fixture(current, saved.map(c => c.id === 'b' ? {...c, body: big + 'x'} : c));
  const result = listFragmentChanges(overflow.plan);
  assert.ok(!result.ok);
  assert.match(result.error, /500000/);
  assert.equal('changes' in result, false);
  assert.equal(previewFragmentRestore(overflow.plan, [0]), null);
  rejectUnchanged(overflow.project, overflow.plan, [0]);
  const single = fixture([chapter('x', big)], [chapter('x', big + 'x')]);
  assert.equal(listFragmentChanges(single.plan).ok, false, 'even a tiny change counts both entire participating bodies');
});

test('task, message or pending review prevents opening and also blocks already prepared plans', () => {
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
    assert.equal(prepareFragmentRestore(project, 'source'), null);
    assert.equal(canApplyFragmentRestore(project, plan), false);
    rejectUnchanged(project, plan, [1]);
  }
});

test('drift of either complete source, checkpoint collisions and tampered plans block saving', () => {
  const mutations: Array<(p: Project, plan: FragmentRestorePlan) => void> = [
    p => {p.id += '改';}, p => {p.title += '改';}, p => {p.chapters.reverse();},
    p => {p.chapters[1].title += '改';}, p => {p.chapters[1].body += '改';}, p => {p.chapters[0].body += '改';},
    p => {p.versions.shift();}, p => {p.versions.push(structuredClone(p.versions[0]));},
    p => {p.versions[0].id += '改';}, p => {p.versions[0].label += '改';},
    p => {p.versions[0].date += '改';}, p => {p.versions[0].title = '';},
    p => {p.versions[0].chapters[1].body += '改';}, p => {p.versions[0].chapters[2].body += '改';},
    p => {p.versions[0].chapters[0].title += '改';}, p => {p.versions[0].chapters.reverse();},
    (p, plan) => {p.versions.push({...p.versions[1], id: plan.beforeVersionId});},
    (p, plan) => {p.versions.push({...p.versions[1], id: plan.afterVersionId});},
    (_, plan) => {plan.afterVersionId = plan.beforeVersionId;},
    (_, plan) => {plan.source.chapters[0].body += '伪造';}, (_, plan) => {plan.chapters[0].body += '伪造';},
  ];
  for (const mutate of mutations) {
    const {project, plan} = fixture();
    mutate(project, plan);
    assert.equal(canApplyFragmentRestore(project, plan), false);
    rejectUnchanged(project, plan, [1]);
  }
});

test('partial confirmation preserves all prior history, current structure and reports, and creates detached recoverable checkpoints', () => {
  const {project, plan} = fixture();
  project.updatedAt = '2026-01-01T00:00:00.000Z';
  project.runtime = {task: {status: 'completed', report: {text: '历史报告'}}} as unknown as Project['runtime'];
  project.versions[1].chapters[0].body += '无关历史修改';
  project.versions.reverse();
  const original = structuredClone(project);
  const revision = manuscriptRevision(project);
  const oldVersions = freeze(project.versions), messages = freeze(project.messages);
  const pending = freeze(project.pendingEdits), runtime = freeze(project.runtime);
  const originalPlan = structuredClone(plan);
  freeze(plan);
  const indices = Object.freeze([3, 1]);
  const expected = [chapter('new', '当前新增'), chapter('__proto__', '🙂新甲。旧乙。续写', '现章名'), chapter('b', '昔', '')];
  assert.deepEqual(previewFragmentRestore(plan, indices), expected);
  assert.ok(canApplyFragmentRestore(project, plan));
  assert.ok(applyFragmentRestore(project, plan, indices));
  assert.equal(project.title, original.title);
  assert.deepEqual(project.chapters, expected);
  assert.equal(project.selectedChapter, 1);
  assert.equal(project.docMode, 'read');
  assert.equal(project.editorBaseline, null);
  assert.equal(project.editorVersionId, null);
  assert.equal(project.editorVersionCompare, false);
  assert.equal(project.runtime, runtime);
  assert.equal(project.messages, messages);
  assert.equal(project.pendingEdits, pending);
  assert.equal(project.versions.length, oldVersions.length + 2);
  assert.deepEqual(project.versions.slice(0, -2), original.versions);
  assert.equal(project.versions[1], oldVersions[1]);
  assert.ok(Number.isFinite(Date.parse(project.updatedAt)));
  assert.notEqual(project.updatedAt, original.updatedAt);
  const [before, after] = project.versions.slice(-2);
  assert.deepEqual(before, {id: plan.beforeVersionId, label: '恢复片段前的稿件', date: project.updatedAt,
    title: original.title, chapters: original.chapters});
  assert.deepEqual(after, {id: plan.afterVersionId, label: '恢复片段后的稿件', date: project.updatedAt,
    title: original.title, chapters: expected});
  assert.equal(manuscriptRevision({title: before.title!, chapters: before.chapters}), revision);
  assert.notEqual(manuscriptRevision(project), revision);
  assert.equal(canApplyFragmentRestore(project, plan), false);
  rejectUnchanged(project, plan, indices);
  project.chapters[1].body += '之后编辑';
  before.chapters[0].title = '改存稿副本';
  assert.deepEqual(after.chapters, expected);
  assert.deepEqual(plan, originalPlan);
});

test('projection ignores private getters and does not leak references into previews or history', () => {
  const {project} = fixture();
  const original = structuredClone(project);
  const frozen = freeze(structuredClone(project));
  const snapshot = prepareFragmentRestore(frozen, 'source');
  assert.ok(snapshot);
  assert.equal('title' in snapshot.source, false);
  assert.notEqual(snapshot.source.chapters[0], frozen.versions[0].chapters[0]);
  assert.notEqual(snapshot.chapters[0], frozen.chapters[0]);
  assert.ok(canApplyFragmentRestore(frozen, snapshot));
  assert.ok(previewFragmentRestore(freeze(snapshot), [0]));
  assert.deepEqual(frozen, original);
  function deny(target: object, field: string) {
    Object.defineProperty(target, field, {enumerable: true, get() {throw new Error('unexpected field: ' + field);}});
  }
  for (const target of [project, ...project.chapters, project.versions[0], ...project.versions[0].chapters]) {
    deny(target, 'secret');
    deny(target, 'toJSON');
  }
  deny(project.messages[0], 'text');
  deny(project.pendingEdits[0], 'reason');
  deny(project.versions[1].chapters[0], 'body');
  project.runtime = {task: {status: 'completed'}} as Project['runtime'];
  deny(project.runtime!, 'request');
  deny(project.runtime!.task!, 'report');
  const plan = prepareFragmentRestore(project, 'source');
  assert.ok(plan);
  for (const target of [plan, plan.source, ...plan.source.chapters, ...plan.chapters]) deny(target, 'privateNote');
  assert.ok(applyFragmentRestore(project, plan, [0]));
  for (const ch of [...project.chapters, ...project.versions.slice(-2).flatMap(v => v.chapters)]) {
    assert.deepEqual(Object.keys(ch).sort(), ['body', 'id', 'title']);
  }
});
