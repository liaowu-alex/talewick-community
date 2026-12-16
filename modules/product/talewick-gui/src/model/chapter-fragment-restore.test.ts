import assert from 'node:assert/strict';
import test from 'node:test';
import {createProject} from './seed.ts';
import {
  applyFragmentRestore, canApplyFragmentRestore, listFragmentChanges, prepareChapterFragmentRestore,
  prepareFragmentRestore, previewFragmentRestore, type FragmentRestorePlan,
} from './fragment-restore.ts';
import type {Chapter, Project} from './types.ts';

const chapter = (id: string, body: string, title = '同名'): Chapter => ({id, title, body});
const target = '__proto__';

function fixture() {
  const p = createProject('合成单章恢复');
  p.title = '当前书名';
  p.chapters = [
    chapter('other', '当前其他正文'), chapter('current-only', '新增章'),
    chapter(target, '🙂新甲。新乙。\r\n续写'), chapter('same', '未变'),
  ];
  p.versions = [
    {id: 'old', label: '存稿', date: '2026-01-01', chapters: [
      chapter('saved-only', '仅历史有'), chapter(target, '🙂旧甲。旧乙。\r\n', '旧章名'),
      chapter('same', '未变', '仅章名变化'), chapter('other', '旧稿其他正文'),
    ]},
    {id: 'another', label: '存稿', title: '其他书名', date: '2026-01-02', chapters: [chapter(target, '其他版本')]},
  ];
  return p;
}

function scoped(project: Project, id = target) {
  const plan = prepareChapterFragmentRestore(project, 'old', id);
  assert.ok(plan);
  return plan;
}
function changes(plan: FragmentRestorePlan) {
  const result = listFragmentChanges(plan);
  assert.ok(result.ok);
  return result.changes;
}
function rejectUnchanged(project: Project, plan: FragmentRestorePlan, ids: readonly number[] = [0]) {
  const original = structuredClone(project);
  assert.equal(applyFragmentRestore(project, plan, ids), false);
  assert.deepEqual(project, original);
}

test('scoped differences use shared IDs despite duplicate names, preserve full indices and do not alter the global entry', () => {
  const p = fixture();
  const global = prepareFragmentRestore(p, 'old');
  assert.ok(global);
  assert.equal(global.scopeChapterId, undefined);
  const all = changes(global);
  assert.ok(all.some(change => change.chapterIndex === 0));
  const plan = scoped(p);
  assert.equal(plan.scopeChapterId, target);
  assert.equal(Reflect.set(plan, 'scopeChapterId', 'other'), false);
  assert.equal(Reflect.deleteProperty(plan, 'scopeChapterId'), false);
  assert.deepEqual(plan.chapters, p.chapters);
  assert.deepEqual(plan.source, p.versions[0]);
  assert.deepEqual(changes(plan), [
    {chapterIndex: 2, sourceIndex: 1, start: 2, end: 3, current: '新', saved: '旧'},
    {chapterIndex: 2, sourceIndex: 1, start: 5, end: 6, current: '新', saved: '旧'},
    {chapterIndex: 2, sourceIndex: 1, start: 10, end: 12, current: '续写', saved: ''},
  ]);
  assert.deepEqual(changes(plan), all.filter(change => change.chapterIndex === 2));
  assert.deepEqual(changes(global), all);
  assert.deepEqual(changes(structuredClone(plan)), changes(plan));
});

test('scoped selection restores only that body, previews the whole document and saves detached full versions', () => {
  const p = fixture(), plan = scoped(p);
  const original = structuredClone(p), snapshot = structuredClone(plan);
  const expected = structuredClone(p.chapters);
  expected[2].body = '🙂新甲。旧乙。\r\n续写';
  const preview = previewFragmentRestore(plan, [1]);
  assert.deepEqual(preview, expected);
  assert.ok(preview);
  preview[0].body = '伪造范围外预览';
  preview[2].title = '伪造章名';
  assert.ok(applyFragmentRestore(p, plan, Object.freeze([1])));
  assert.deepEqual(p.chapters, expected);
  assert.equal(p.selectedChapter, 2);
  assert.equal(p.title, original.title);
  assert.deepEqual(p.versions.slice(0, -2), original.versions);
  const [before, after] = p.versions.slice(-2);
  assert.deepEqual(before, {id: plan.beforeVersionId, title: original.title, label: '恢复片段前的稿件',
    date: p.updatedAt, chapters: original.chapters});
  assert.deepEqual(after, {id: plan.afterVersionId, title: original.title, label: '恢复片段后的稿件',
    date: p.updatedAt, chapters: expected});
  assert.equal(canApplyFragmentRestore(p, plan), false);
  rejectUnchanged(p, plan);
  p.chapters[0].body = '改当前稿';
  before.chapters[2].body = '改前稿副本';
  assert.deepEqual(after.chapters, expected);
  assert.deepEqual(plan, snapshot);
});

test('invalid, missing, unshared and unchanged body scopes fail closed, including malformed explicit fields', () => {
  const p = fixture();
  const global = prepareFragmentRestore(p, 'old');
  assert.ok(global);
  for (const id of [undefined, null, false, 2, [], {}, '', ' ', 'missing', 'same', 'current-only', 'saved-only']) {
    assert.equal(prepareChapterFragmentRestore(p, 'old', id as string), null);
    const bad = {...global, scopeChapterId: id} as FragmentRestorePlan;
    assert.equal(canApplyFragmentRestore(p, bad), false);
    assert.equal(listFragmentChanges(bad).ok, false);
    assert.equal(previewFragmentRestore(bad, [0]), null);
    rejectUnchanged(p, bad);
  }
  assert.equal(prepareChapterFragmentRestore(p, 'missing', target), null);
  const plan = scoped(p);
  const count = changes(plan).length;
  assert.ok(changes(global).length > count);
  for (const indices of [[], [-1], [0, 0], [count], [0, count], [0.5], [NaN]]) {
    assert.equal(previewFragmentRestore(plan, indices), null);
    rejectUnchanged(p, plan, indices);
  }
});

test('an oversized unrelated body blocks the global list but not scoped preview, apply or whole checkpoints', () => {
  const p = fixture();
  p.chapters[0].body = '🙂'.repeat(250001);
  const global = prepareFragmentRestore(p, 'old');
  assert.ok(global);
  const failure = listFragmentChanges(global);
  assert.ok(!failure.ok);
  assert.match(failure.error, /500000/);
  const plan = scoped(p);
  const indices = changes(plan).map((_, i) => i).reverse();
  const preview = previewFragmentRestore(plan, indices);
  assert.ok(preview);
  assert.equal(preview[2].body, p.versions[0].chapters[1].body);
  assert.equal(preview[0].body, p.chapters[0].body);
  assert.ok(applyFragmentRestore(p, plan, indices));
  assert.deepEqual(p.chapters, preview);
  for (const version of p.versions.slice(-2)) assert.equal(version.chapters[0].body, preview[0].body);
});

test('exact 500000 UTF-16 units are allowed within one pair, 500001 blocks even a tiny visible change', () => {
  const p = fixture();
  const big = '🙂'.repeat(250000);
  p.chapters[2].body = big;
  p.versions[0].chapters[1].body = '';
  const exact = scoped(p);
  assert.equal(changes(exact).length, 1);
  assert.equal(previewFragmentRestore(exact, [0])?.[2].body, '');
  p.chapters[2].body = big.slice(0, 250000);
  p.versions[0].chapters[1].body = p.chapters[2].body + '末';
  const over = scoped(p);
  const result = listFragmentChanges(over);
  assert.ok(!result.ok);
  assert.match(result.error, /500000/);
  assert.equal(previewFragmentRestore(over, [0]), null);
  rejectUnchanged(p, over);
});

// Separate changed lines with equal anchors so each bounded character diff is small.
function manyChanges(token: string) {
  return Array.from({length: 10}, (_, i) => (token + '锚').repeat(50) + '\n相同段落' + i + '\n').join('');
}

test('500 scoped changes survive global overflow; a 501st scoped change rejects the entire selection', () => {
  const p = fixture();
  p.chapters[2].body = manyChanges('今');
  p.versions[0].chapters[1].body = manyChanges('昔');
  const global = prepareFragmentRestore(p, 'old');
  assert.ok(global);
  const failed = listFragmentChanges(global);
  assert.ok(!failed.ok);
  assert.match(failed.error, /500/);
  const plan = scoped(p);
  const found = changes(plan);
  assert.equal(found.length, 500);
  assert.ok(found.every(change => change.chapterIndex === 2 && change.sourceIndex === 1));
  const all = found.map((_, i) => i).reverse();
  assert.equal(previewFragmentRestore(plan, all)?.[2].body, p.versions[0].chapters[1].body);
  const picks = [499, 0, 10];
  const preview = previewFragmentRestore(plan, picks);
  assert.ok(preview);
  assert.equal(preview[2].body.split('昔').length - 1, 3);
  assert.equal(preview[0].body, p.chapters[0].body);
  p.chapters[2].body += '多';
  const overflow = scoped(p);
  const result = listFragmentChanges(overflow);
  assert.ok(!result.ok);
  assert.match(result.error, /500/);
  assert.equal('changes' in result, false);
  assert.equal(previewFragmentRestore(overflow, [0]), null);
  rejectUnchanged(p, overflow);
});

test('every chapter on both sides stays bound, including unmatched chapters, metadata and order', () => {
  const mutations: Array<(p: Project) => void> = [
    p => {p.chapters[0].body += '变';}, p => {p.chapters[1].title += '改';},
    p => {p.chapters[3].id += '改';}, p => {p.chapters[2].body += '改';},
    p => {p.chapters.reverse();}, p => {p.title += '改';}, p => {p.id += '改';},
    p => {p.versions[0].chapters[0].body += '历史独有变化';},
    p => {p.versions[0].chapters[3].title += '其他章改名';},
    p => {p.versions[0].chapters[1].body += '改';}, p => {p.versions[0].chapters.reverse();},
    p => {p.versions[0].title = '';}, p => {p.versions[0].date += '改';},
    p => {p.versions[0].label += '改';}, p => {p.versions.shift();},
  ];
  for (const mutate of mutations) {
    const p = fixture(), plan = scoped(p);
    mutate(p);
    assert.equal(canApplyFragmentRestore(p, plan), false);
    rejectUnchanged(p, plan);
  }
  const p = fixture(), plan = scoped(p);
  p.versions[1].chapters[0].body += '未选版本修改';
  assert.ok(canApplyFragmentRestore(p, plan));
  p.versions.push({id: plan.afterVersionId, label: '冲突', date: '2026-01-01', chapters: []});
  assert.equal(canApplyFragmentRestore(p, plan), false);
  rejectUnchanged(p, plan);
});

test('full structural validation includes out-of-scope chapters on both sides and both 300 chapter bounds', () => {
  const p = fixture();
  p.chapters.push(...Array.from({length: 296}, (_, i) => chapter('new-' + i, '')));
  p.versions[0].chapters.push(...Array.from({length: 296}, (_, i) => chapter('old-' + i, '')));
  assert.equal(changes(scoped(p)).length, 3);
  for (const side of ['current', 'saved'] as const) {
    const corruptions: Array<(chapters: Chapter[]) => void> = [
      chapters => {chapters[0].id = ' ';},
      chapters => {chapters[0].id = target;},
      chapters => {chapters[0].id = chapters[3].id;},
      chapters => {Object.assign(chapters[0], {body: null});},
      chapters => {chapters.push(chapter('extra', ''));},
    ];
    for (const corrupt of corruptions) {
      const copy = structuredClone(p), plan = scoped(copy);
      corrupt(side === 'current' ? copy.chapters : copy.versions[0].chapters);
      assert.equal(prepareChapterFragmentRestore(copy, 'old', target), null);
      assert.equal(canApplyFragmentRestore(copy, plan), false);
      corrupt(side === 'current' ? plan.chapters : plan.source.chapters);
      assert.equal(listFragmentChanges(plan).ok, false);
      assert.equal(previewFragmentRestore(plan, [0]), null);
    }
  }
});

test('busy, running conversations and pending edits prevent both opening and confirmation', () => {
  const blocks: Array<(p: Project) => void> = [
    p => {p.runtime = {submitting: true} as Project['runtime'];},
    p => {p.runtime = {task: {status: 'running'}} as Project['runtime'];},
    p => {p.messages.push({role: 'user', text: '合成', turnStatus: 'running'});},
    p => {p.pendingEdits.push({id: 'edit', chapterId: 'other', before: '今', after: '昔', reason: '', status: 'pending'});},
  ];
  for (const block of blocks) {
    const p = fixture(), plan = scoped(p);
    block(p);
    assert.equal(prepareChapterFragmentRestore(p, 'old', target), null);
    assert.equal(canApplyFragmentRestore(p, plan), false);
    rejectUnchanged(p, plan);
  }
});

test('scoped insertions and deletions retain original UTF-16 offsets and surrounding text', () => {
  const p = fixture();
  p.chapters[2].body = '🙂甲锚多尾\r\n';
  p.versions[0].chapters[1].body = '🙂补甲锚尾\r\n';
  const plan = scoped(p);
  assert.deepEqual(changes(plan).map(c => [c.start, c.end, c.current, c.saved]), [
    [2, 2, '', '补'], [4, 5, '多', ''],
  ]);
  assert.equal(previewFragmentRestore(plan, [0])?.[2].body, '🙂补甲锚多尾\r\n');
  assert.equal(previewFragmentRestore(plan, [1])?.[2].body, '🙂甲锚尾\r\n');
  assert.equal(previewFragmentRestore(plan, [1, 0])?.[2].body, '🙂补甲锚尾\r\n');
});
