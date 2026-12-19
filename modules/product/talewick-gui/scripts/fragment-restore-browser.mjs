/** Root runs after build: synthetic offline runtime and real clocks; no model calls.
 * TALEWICK_PLAYWRIGHT_MODULE / TALEWICK_BROWSER_EXECUTABLE / TALEWICK_VIEWPORT_WIDTH
 * TALEWICK_VIEWPORT_HEIGHT / TALEWICK_SCREENSHOT. */
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createRuntime} from '../server/index.mjs';
const storageKey = 'talewick.boardui.gui.v1', date = '2026-12-15T01:02:03.456Z';
const chapter = (id, title, body) => ({id, title, body});
const savedC = '<script>window.__fragmentExecuted=1</script>\r\n  e\u0301 🌙  ';
const chapters = [
  chapter('b', '同名章', '共同B首\n乙\n共同B尾\nB续写保留\n'),
  chapter('a', '同名章', '共同A首\r\n甲\r\n共同A尾\r\nA续写保留  e\u0301 🌙'),
  chapter('c', '   ', ''),
  chapter('new', '当前新增章', 'CURRENT_ONLY_MUST_SURVIVE'),
];
const source = {id: 'source', label: '恢复片段合成来源', title: '历史书名不覆盖', date, chapters: [
  chapter('a', '历史A章名', '共同A首\r\n丁\r\n共同A尾\r\n'),
  chapter('b', '历史B章名', '共同B首\n己\n共同B尾\n'),
  chapter('c', '历史空白章旧名', savedC),
  chapter('missing', '已移出当前的章', 'HISTORICAL_MISSING_MUST_NOT_RETURN'),
]};
const noDifference = {id: 'same-body', label: '无正文差异来源', date,
  chapters: [chapters[2], {...chapters[1], title: '不同旧名'}, chapters[0], source.chapters[3]]};
// Independent literal oracle: retain both continuations and the current structure.
const expected = [
  {...chapters[0], body: '共同B首\n己\n共同B尾\nB续写保留\n'},
  {...chapters[1], body: '共同A首\r\n丁\r\n共同A尾\r\nA续写保留  e\u0301 🌙'},
  {...chapters[2], body: savedC}, chapters[3],
];
const task = {id: 'old-task', projectId: 'synthetic-fragments', requestId: 'old-request', baseRevision: 'old-revision', kind: 'create', status: 'completed', engine: 'fixed', createdAt: date, updatedAt: date,
  result: {title: source.title, chapters: source.chapters, review: {summary: 'PRIVATE_REVIEW_SENTINEL', issues: [], limitations: []}}};
const local = {id: task.projectId, title: '当前作品自己的书名', updatedAt: date, phase: 'done', status: 'ready', docOpen: true, docMode: 'read', selectedChapter: 3,
  chapters, versions: [source, noDifference],
  messages: [{role: 'assistant', text: '原会话', turnId: 'synthetic-missing-turn', turnStatus: 'running'}],
  pendingEdits: [{id: 'handled', chapterId: 'b', start: 0, before: '乙', after: '已处理旧意见', reason: '合成', status: 'rejected'}],
  runtime: {request: {projectId: task.projectId, requestId: task.requestId, baseRevision: task.baseRevision, kind: 'create', idea: '合成', chapters}, baseManuscript: {title: '旧基线', chapters}, task, handledTaskId: task.id}, runtimeHistory: [task]};
const reports = [{id: 'a'.repeat(64), title: '合成旧稿报告', createdAt: date, synthetic: true, manuscriptRevision: 'old-revision'}];
const storage = page => page.evaluate(() => Object.fromEntries(Object.keys(localStorage).sort().map(key => [key, localStorage.getItem(key)])));
const state = async page => JSON.parse((await storage(page))[storageKey]);
const settle = page => page.waitForTimeout(400);
const historyRows = page => page.getByRole('dialog').locator('[aria-label="选择历史版本"] button[aria-pressed]');
const pick = (page, version) => historyRows(page).filter({has: page.getByText(version.label, {exact: true})}).click();
async function openHistory(page, version = source) {
  await page.getByRole('button', {name: '版本记录', exact: true}).click(); await pick(page, version);
}
async function exercise(page) {
  const prose = page.getByTestId('manuscript-prose').filter({visible: true});
  await prose.waitFor();
  await page.waitForFunction(key => JSON.parse(localStorage.getItem(key)).projects[0].messages[0]?.turnStatus === 'interrupted', storageKey);
  await settle(page);
  const baseline = await storage(page), original = (await state(page)).projects[0];
  const unchanged = async () => {await settle(page); assert.deepEqual(await storage(page), baseline);};
  const checkReport = async () => {
    const review = page.getByRole('region', {name: '独立全文评阅', exact: true});
    const summary = review.locator('summary').filter({hasText: '评阅历史'});
    if (!await summary.evaluate(el => el.parentElement.open)) await summary.click();
    await review.getByRole('heading', {name: reports[0].title, exact: true}).waitFor();
  };
  await checkReport();
  const dialog = page.getByRole('dialog', {name: '恢复正文片段', exact: true});
  const entry = page.getByRole('dialog').getByRole('button', {name: '恢复正文片段', exact: true});
  const action = name => dialog.getByRole('button', {name, exact: true});
  const boxes = dialog.getByRole('checkbox');
  const confirm = action('确认恢复并保存');
  const checkSelection = async indices => {
    assert.equal(await boxes.count(), 5, 'only shared-ID bodies participate, in current chapter order');
    for (let i = 0; i < 5; i++) assert.equal(await boxes.nth(i).isChecked(), indices.includes(i));
  };
  const select = i => boxes.nth(i).locator('xpath=ancestor::label[1]').click();
  const preview = async candidates => {
    await action('预览恢复后全文').click(); await action('返回选择').waitFor();
    assert.deepEqual(await dialog.locator('h4.font-story').allTextContents(), candidates.map(ch => ch.title));
    assert.deepEqual(await dialog.locator('p.font-story').allTextContents(), candidates.map(ch => ch.body));
    assert.equal(await dialog.locator('script,img').count(), 0);
    assert.equal(await page.evaluate(() => window.__fragmentExecuted), undefined);
    assert.equal(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth + 1), true);
    await unchanged();
  };
  const locateChange = async (index, text) => {
    await action('下一处改动').click();
    const mark = dialog.locator('[data-change-index]').nth(index);
    await mark.evaluate(el => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await mark.textContent(), text);
    assert.ok(await mark.evaluate(el => {
      const r = el.getClientRects()[0];
      return el === document.activeElement && r?.width > 0 &&
        document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === el;
    }), 'focused restored text or deletion position must be visible');
  };
  const selectPartial = async () => {
    await checkSelection([]);
    await select(4); await select(2); await select(0); // reverse clicks cannot reverse manuscript order
    await checkSelection([0, 2, 4]); await preview(expected);
  };
  const cancel = async (version = source) => {
    await action('取消恢复').click(); await dialog.waitFor({state: 'hidden'});
    assert.equal(await historyRows(page).filter({has: page.getByText(version.label, {exact: true})}).getAttribute('aria-pressed'), 'true');
    await unchanged();
  };
  await openHistory(page, noDifference); assert.equal(await entry.isEnabled(), true);
  await entry.click(); await dialog.waitFor();
  assert.equal(await boxes.count(), 0);
  assert.equal(await action('预览恢复后全文').isDisabled(), true);
  assert.match(await dialog.textContent(), /没有.*差异|无.*差异|未发现.*差异/);
  await cancel(noDifference); await pick(page, source);
  await entry.click(); await checkSelection([]);
  assert.equal(await action('预览恢复后全文').isDisabled(), true);
  assert.equal(await confirm.count(), 0, 'confirmation belongs to full preview only');
  assert.deepEqual(await dialog.locator('[data-fragment-text]').allTextContents(),
    ['乙', '己', 'B续写保留\n', '甲', '丁', 'A续写保留  e\u0301 🌙', savedC]);
  const firstDifference = dialog.getByRole('article', {name: '第 1 处正文差异', exact: true});
  assert.match(await firstDifference.textContent(), /当前第 1 章/);
  assert.match(await firstDifference.textContent(), /对应存稿第 2 章/);
  assert.match(await dialog.getByRole('article', {name: '第 2 处正文差异', exact: true}).textContent(), /仅移除，不插入/);
  assert.match(await dialog.getByRole('article', {name: '第 5 处正文差异', exact: true}).textContent(), /仅插入，不移除/);
  const whitespace = dialog.getByRole('article', {name: '第 5 处正文差异', exact: true});
  await whitespace.locator('summary').filter({hasText: '查看空白标记'}).click();
  assert.match(await whitespace.textContent(), /␍␊/);
  assert.equal(await whitespace.locator('[data-fragment-text]').textContent(), savedC, 'whitespace markers do not rewrite original text');
  await select(2);
  await dialog.getByRole('button', {name: /按当前章筛选$/}).click();
  await page.getByRole('listbox').getByRole('option').nth(1).click();
  assert.equal(await boxes.count(), 2);
  await action('全选本章差异').click();
  assert.match(await dialog.textContent(), /全部已选 3 处.*其他章节 1 处/);
  await action('清空本章选择').click();
  assert.match(await dialog.textContent(), /全部已选 1 处.*其他章节 1 处/);
  await preview([chapters[0], expected[1], ...chapters.slice(2)]);
  await action('返回选择').click();
  await action('查看全部章节').click(); await checkSelection([2]);
  await action('全选差异').click(); await checkSelection([0, 1, 2, 3, 4]);
  await preview([{...chapters[0], body: source.chapters[1].body}, {...chapters[1], body: source.chapters[0].body}, {...chapters[2], body: savedC}, chapters[3]]);
  await action('返回选择').click(); await checkSelection([0, 1, 2, 3, 4]);
  await action('清空选择').click(); await checkSelection([]);
  // Empty saved side restores a deletion; do not commit removal of the continuation.
  await select(1); await preview([{...chapters[0], body: '共同B首\n乙\n共同B尾\n'}, ...chapters.slice(1)]);
  await locateChange(0, '');
  await action('回到这处差异').click(); await checkSelection([1]);
  assert.ok(await boxes.nth(1).evaluate(el => document.activeElement === el), 'empty removal mark returns to the original checkbox');
  await action('清空选择').click(); await selectPartial(); await cancel();
  for (const close of [() => page.keyboard.press('Escape'), () => action('关闭窗口').click()]) {
    await entry.click(); await checkSelection([]); await select(0); await close();
    await dialog.waitFor({state: 'hidden'});
    assert.equal(await historyRows(page).filter({has: page.getByText(source.label, {exact: true})}).getAttribute('aria-pressed'), 'true');
    await unchanged();
  }
  await entry.click(); await selectPartial();
  await dialog.getByRole('region', {name: '存稿章节导航', exact: true}).getByRole('button', {name: '下一章', exact: true}).click();
  const heading = dialog.locator('h4.font-story').nth(1);
  for (let i = 0; i < 25 && !await heading.evaluate(el => el === document.activeElement); i++) await page.waitForTimeout(50);
  assert.equal(await heading.evaluate(el => {
    const r = el.getBoundingClientRect();
    if (document.activeElement !== el || r.top < 0 || r.bottom > innerHeight) return false;
    for (let parent = el.parentElement; parent; parent = parent.parentElement) {
      const style = getComputedStyle(parent), clip = parent.getBoundingClientRect();
      if (/(auto|scroll|hidden|clip)/.test(style.overflowY) && (r.top < clip.top - 1 || r.bottom > clip.bottom + 1)) return false;
    }
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return hit === el || el.contains(hit);
  }), true, 'same-name second chapter receives visible, unobscured focus');
  await page.evaluate(key => {
    const setItem = Storage.prototype.setItem;
    window.__fragmentQuota = {blocked: true, attempts: 0};
    Storage.prototype.setItem = function (name, value) {
      if (this === localStorage && name === key && window.__fragmentQuota.blocked) {
        window.__fragmentQuota.attempts++; throw new DOMException('Synthetic quota', 'QuotaExceededError');
      }
      return setItem.call(this, name, value);
    };
  }, storageKey);
  await confirm.click(); await dialog.getByRole('alert').waitFor();
  assert.ok(await page.evaluate(() => window.__fragmentQuota.attempts > 0));
  assert.deepEqual(await dialog.locator('p.font-story').allTextContents(), expected.map(ch => ch.body));
  await unchanged(); await cancel();
  await page.getByRole('dialog').getByRole('button', {name: '关闭窗口', exact: true}).click();
  assert.equal(await prose.textContent(), chapters[3].body, 'failed persistence cannot publish changed live manuscript');
  await openHistory(page); await entry.click(); await selectPartial();
  await confirm.click(); await dialog.getByRole('alert').waitFor(); await unchanged();
  await locateChange(0, '己'); await locateChange(1, '丁'); await locateChange(2, savedC);
  await unchanged();
  await page.evaluate(() => {window.__fragmentQuota.blocked = false;});
  if (process.env.TALEWICK_SCREENSHOT) await page.screenshot({path: process.env.TALEWICK_SCREENSHOT, fullPage: true});
  await confirm.dblclick(); await page.getByRole('dialog').waitFor({state: 'hidden'});
  await page.waitForFunction(key => JSON.parse(localStorage.getItem(key)).projects[0].versions.length === 4, storageKey);
  await settle(page);
  const saved = (await state(page)).projects[0], before = saved.versions[2], after = saved.versions[3];
  assert.equal(before.label, '恢复片段前的稿件'); assert.equal(after.label, '恢复片段后的稿件');
  assert.deepEqual(before.chapters, chapters); assert.deepEqual(after.chapters, expected);
  assert.equal(before.title, original.title); assert.equal(after.title, original.title);
  assert.equal(before.date, after.date); assert.equal(after.date, saved.updatedAt);
  assert.equal(new Set(saved.versions.map(v => v.id)).size, 4);
  assert.deepEqual(saved, {...original, chapters: expected, versions: [...original.versions, before, after], selectedChapter: 0, docMode: 'read', editorBaseline: null, editorVersionId: null, editorVersionCompare: false, updatedAt: after.date});
  const persisted = await storage(page);
  assert.deepEqual(JSON.parse(persisted[storageKey]), {...JSON.parse(baseline[storageKey]), projects: [saved]}, 'active project, settings and workspace metadata stay unchanged');
  for (const key of new Set([...Object.keys(baseline), ...Object.keys(persisted)])) if (key !== storageKey) assert.equal(persisted[key], baseline[key]);
  await page.reload(); await prose.waitFor(); await settle(page);
  assert.deepEqual((await state(page)).projects[0], saved); assert.equal(await prose.textContent(), expected[0].body);
  await openHistory(page, before);
  assert.deepEqual(await page.getByRole('dialog').locator('p.font-story').allTextContents(), chapters.map(ch => ch.body));
  await pick(page, source);
  assert.deepEqual(await page.getByRole('dialog').locator('p.font-story').allTextContents(), source.chapters.map(ch => ch.body));
  await page.getByRole('dialog').getByRole('button', {name: '关闭窗口', exact: true}).click();
  await page.getByRole('tab', {name: '编辑', exact: true}).click();
  const editor = page.getByRole('textbox', {name: '章节正文', exact: true});
  assert.equal(await editor.inputValue(), expected[0].body);
  const editedBody = expected[0].body + '恢复片段后继续写。'; await editor.fill(editedBody);
  await page.getByRole('button', {name: '版本记录', exact: true}).click();
  const guard = page.getByRole('dialog', {name: '这一章还有未保存的修改', exact: true});
  await guard.waitFor();
  assert.equal(await entry.count(), 0, 'unsaved draft blocks access before history opens');
  await guard.getByRole('button', {name: '继续编辑', exact: true}).click();
  assert.deepEqual((await state(page)).projects[0].versions, saved.versions);
  assert.equal(await editor.inputValue(), editedBody);
  await page.getByRole('button', {name: '保存版本', exact: true}).click();
  await page.waitForFunction(({key, body}) => JSON.parse(localStorage.getItem(key)).projects[0].chapters[0]?.body === body, {key: storageKey, body: editedBody});
  await page.reload(); await editor.waitFor(); await settle(page);
  assert.equal(await editor.inputValue(), editedBody);
  const final = (await state(page)).projects[0];
  assert.deepEqual(final.chapters, [{...expected[0], body: editedBody}, ...expected.slice(1)]);
  assert.deepEqual(final.versions.slice(0, 4), saved.versions);
  for (const field of ['runtime', 'runtimeHistory', 'messages', 'pendingEdits']) assert.deepEqual(final[field], original[field]);
  await checkReport();
}

// Independent synthetic oracle. Difference numbers are globally stable even on filtered pages.
function seedLongReview(seed, overflow) {
  const body = character => Array.from({length: 23}, (_, i) => character + String(i + 1) + '。').join('');
  seed.chapters = [chapter('lead', '主章', body('甲')), chapter('add', '插入章', '首尾'), chapter('cut', '删减章', '首中尾')];
  const old = [chapter('lead', '旧主章', body('乙')), chapter('add', '插入章', '首中尾'), chapter('cut', '删减章', '首尾')];
  if (overflow) {
    for (let i = 0; i < 21; i++) {
      seed.chapters.push(chapter('extra-' + i, '其他章', body('甲')));
      old.push(chapter('extra-' + i, '其他章', body('乙')));
    }
  }
  seed.versions = [{...source, chapters: old}];
  seed.selectedChapter = 0;
}

async function reviewLongDraft(page, overflow) {
  await page.getByTestId('manuscript-prose').filter({visible:true}).waitFor();
  await settle(page);
  const original = (await state(page)).projects[0];
  const expected = structuredClone(original.chapters);
  const dialog = page.getByRole('dialog');
  const button = name => dialog.getByRole('button', {name, exact:true});
  const click = name => button(name).click();
  const boxes = dialog.getByRole('checkbox');
  const toggle = n => boxes.nth(n).locator('xpath=ancestor::label[1]').click();
  const filter = async name => {
    await dialog.getByRole('button', {name:/差异类型$/}).click();
    const list = page.getByRole('listbox');
    await list.getByRole('option', {name, exact:true}).click();
    await list.waitFor({state:'hidden'});
  };
  await openHistory(page);
  await click('恢复正文片段');
  if (overflow) {
    await dialog.getByRole('alert').filter({hasText:'500'}).waitFor();
    assert.equal(await boxes.count(), 0);
    await click('转到版本对比');
    const query = dialog.getByRole('textbox', {name:'按章名筛选差异'});
    await query.fill('主章');
    // The twelfth match is on page two of the phrase filter. Numbering must
    // survive a round trip through the one-item scope and the full preview.
    const originalText = dialog.getByRole('textbox', {name:'按正文筛选差异', exact:true});
    await originalText.fill('甲');
    for (let i = 1; i < 12; i++) await click('下一处命中');
    await click('定位这次命中');
    const twelfth = dialog.getByRole('article', {name:'第 12 处正文差异', exact:true});
    assert.equal(await boxes.count(), 1);
    assert.equal(await twelfth.getByRole('checkbox').isChecked(), false);
    await toggle(0);
    await click('查看本章同词差异');
    assert.equal(await boxes.count(), 10);
    await click('下一页');
    assert.ok(await twelfth.getByRole('checkbox').isChecked());
    await click('只看这次命中');
    await click('预览恢复后全文');
    assert.equal(await dialog.locator('p.font-story').first().textContent(),
      original.chapters[0].body.replace('甲12。', '乙12。'));
    await click('下一处改动');
    await click('回到这处差异');
    assert.ok(await twelfth.getByRole('checkbox').evaluate(el => el === document.activeElement));
    await click('取消恢复');
    await page.waitForFunction(() => document.activeElement?.textContent.trim() === '定位这次命中');
    await dialog.getByText('第 12 / 23 处命中', {exact:true}).waitFor();
    await click('清空正文查找');
    const trigger = button('恢复本章片段');
    await trigger.click();
    await click('下一页');
    await toggle(1);
    await click('取消恢复');
    assert.equal(await query.inputValue(), '主章');
    await page.waitForFunction(() => document.activeElement?.textContent.trim() === '恢复本章片段');
    assert.deepEqual((await state(page)).projects[0], original);
    await trigger.click();
    assert.ok(await button('预览恢复后全文').isDisabled());
  }
  assert.equal(await boxes.count(), 10);
  assert.ok(await button('上一页').isDisabled());
  const find = dialog.getByRole('textbox', {name:'查找差异文字', exact:true});
  await find.fill('甲22。');
  assert.equal(await boxes.count(), 1);
  assert.deepEqual(await dialog.locator('mark[data-fragment-hit]').allTextContents(), ['甲22。']);
  await click('全选筛选结果');
  await find.evaluate(input => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', '甲2。\n甲3。');
    const accepted = input.dispatchEvent(new ClipboardEvent('paste', {clipboardData, bubbles:true, cancelable:true}));
    if (accepted) throw new Error('multiline paste must be cancelled');
  });
  assert.equal(await find.inputValue(), '甲22。');
  await dialog.getByRole('alert').filter({hasText:'此次粘贴'}).waitFor();
  await find.fill('甲'.repeat(201));
  await dialog.getByRole('alert').filter({hasText:'200'}).waitFor();
  assert.equal(await boxes.count(), 0);
  for (const label of ['全选筛选结果', '清空筛选结果', '预览恢复后全文']) assert.ok(await button(label).isDisabled());
  await find.fill('甲');
  await filter('仅替换');
  const counts = page.getByRole('status').filter({hasText:'当前列表'});
  assert.match(await counts.textContent(), /当前列表 23 处 · 本页 10 处/);
  assert.match(await counts.textContent(), /全部已选 1 处/);
  await click('全选筛选结果');
  await click('下一页'); await click('下一页');
  assert.equal(await boxes.count(), 3);
  assert.match(await counts.textContent(), /当前列表 23 处 · 本页 3 处/);
  assert.ok(await button('下一页').isDisabled());
  assert.ok(await boxes.last().isChecked());
  await click('只看已选');
  await click('下一页'); await click('下一页');
  for (const i of [2,1,0]) await toggle(i);
  assert.equal(await boxes.count(), 10, 'removing the last item on page three returns to a valid page');
  await click('返回筛选');
  assert.equal(await boxes.count(), 3, 'the page prior to reviewing selected items is restored');
  await click('清空筛选结果');
  assert.ok(await button('预览恢复后全文').isDisabled());
  await click('清空查找');
  // Select one replacement on the last page, and review a deletion before rejecting it.
  await filter('全部类型'); await filter('仅替换');
  await dialog.getByRole('button', {name:/跳转到差异页$/}).click();
  await page.getByRole('option', {name:'第 3 / 3 页', exact:true}).click();
  await page.getByRole('listbox').waitFor({state:'hidden'});
  await toggle(1);
  if (overflow && process.env.TALEWICK_SCREENSHOT) {
    await page.screenshot({path: process.env.TALEWICK_SCREENSHOT.replace(/\.png$/, '-page.png')});
  }
  if (!overflow) {
    await filter('仅删除');
    assert.equal(await boxes.count(), 1);
    await toggle(0);
    await filter('仅插入');
    assert.equal(await boxes.count(), 1);
    await click('全选筛选结果');
    await click('只看已选');
    assert.equal(await boxes.count(), 3);
    await toggle(2);
    assert.equal(await boxes.count(), 2);
    await click('返回筛选');
    assert.equal(await boxes.count(), 1);
    assert.ok(await boxes.first().isChecked());
    expected[1].body = '首中尾';
  }
  if (overflow) {
    // Enter the preview from page one. The single selected change is still on page three.
    await click('上一页'); await click('上一页');
  }
  expected[0].body = expected[0].body.replace('甲22。', '乙22。');
  await click('预览恢复后全文');
  const reading = dialog.getByRole('region', {name:'恢复后全文预览'});
  assert.deepEqual(await reading.locator('p.font-story').allTextContents(), expected.map(ch => ch.body));
  assert.deepEqual(await reading.locator('[data-change-index]').allTextContents(), overflow ? ['乙'] : ['乙', '中']);
  assert.equal(await button('回到这处差异').count(), 0);
  await click('下一处改动');
  if (!overflow) {
    await click('下一处改动');
    await click('上一处改动');
  }
  await click('回到这处差异');
  const target = dialog.getByRole('article', {name:'第 22 处正文差异', exact:true}).getByRole('checkbox');
  assert.ok(await target.isChecked());
  assert.ok(await target.evaluate(input => {
    const label = input.closest('label'), r = label.getBoundingClientRect();
    return document.activeElement === input && label.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
  }), 'return to the original card with unobscured keyboard focus');
  if (!overflow) await click('返回筛选');
  await click('预览恢复后全文');
  assert.deepEqual(await reading.locator('p.font-story').allTextContents(), expected.map(ch => ch.body));
  assert.deepEqual((await state(page)).projects[0], original);
  await click('确认恢复并保存');
  await dialog.waitFor({state:'hidden'});
  await page.reload(); await page.getByTestId('manuscript-prose').filter({visible:true}).waitFor();
  const saved = (await state(page)).projects[0];
  assert.deepEqual(saved.chapters, expected);
  assert.equal(saved.versions.length, 3);
  assert.deepEqual(saved.versions[0], original.versions[0]);
  assert.deepEqual(saved.versions[1].chapters, original.chapters);
  assert.deepEqual(saved.versions[2].chapters, expected);
}

const width = Number(process.env.TALEWICK_VIEWPORT_WIDTH || 1512);
assert.ok(Number.isInteger(width) && width >= 320, 'TALEWICK_VIEWPORT_WIDTH must be an integer >= 320');
const height = Number(process.env.TALEWICK_VIEWPORT_HEIGHT || 982);
assert.ok(Number.isInteger(height) && height >= 480, 'TALEWICK_VIEWPORT_HEIGHT must be an integer >= 480');
const runsDir = await mkdtemp(path.join(tmpdir(), 'talewick-fragment-restore-'));
let runtime, browser, context, ownedBrowser;
try {
  const socket = createServer();
  await new Promise((resolve, reject) => socket.once('error', reject).listen(0, '127.0.0.1', resolve));
  const {port} = socket.address();
  await new Promise(resolve => socket.close(resolve));
  const origin = `http://127.0.0.1:${port}`;
  runtime = await createRuntime({config: {port, runsDir, apiKey: '', model: 'offline', baseURL: 'https://example.invalid/v1', timeoutMs: 1000}});
  await new Promise((resolve, reject) => runtime.server.once('error', reject).listen(port, '127.0.0.1', resolve));
  const playwright = process.env.TALEWICK_PLAYWRIGHT_MODULE
    ? await import(pathToFileURL(path.resolve(process.env.TALEWICK_PLAYWRIGHT_MODULE))) : await import('playwright');
  ownedBrowser = await playwright.chromium.launchServer({headless: true, executablePath: process.env.TALEWICK_BROWSER_EXECUTABLE || undefined});
  browser = await playwright.chromium.connect(ownedBrowser.wsEndpoint());
  for (const scenario of ['main', 'pending', 'running', 'turn', 'pages', 'overflow']) {
  const seed = structuredClone(local);
  if (scenario !== 'main') seed.messages = [];
  const longReview = scenario === 'pages' || scenario === 'overflow';
  if (longReview) seedLongReview(seed, scenario === 'overflow');
  if (scenario === 'turn') seed.messages = [{role: 'assistant', text: '合成运行中的会话', turnStatus: 'running'}];
  if (scenario === 'pending') seed.pendingEdits[0].status = 'pending';
  if (scenario === 'running') {
    seed.runtime.task.status = 'running'; seed.runtime.task.stage = 'writing';
    delete seed.runtime.task.result;
    seed.status = 'writing';
  }
  context = await browser.newContext({viewport: {width, height}, reducedMotion: 'reduce', acceptDownloads: true});
  const external = [], mutations = [], errors = [];
  await context.route('**/*', route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== origin) { external.push(request.url()); return route.abort(); }
    if (request.method() !== 'GET') { mutations.push(`${request.method()} ${request.url()}`); return route.abort(); }
    if (scenario === 'running' && url.pathname === `/api/tasks/${task.id}`) return route.fulfill({json: {task: seed.runtime.task}});
    if (url.pathname === '/api/independent-reviews') return route.fulfill({json: {tasks: [], isolatedReports: reports}});
    return route.continue();
  });
  await context.addInitScript(({origin, storageKey, local}) => {
    if (window.top !== window || location.origin !== origin || localStorage.getItem(storageKey)) return;
    localStorage.setItem(storageKey, JSON.stringify({schemaVersion: 1, page: 'create', activeProjectId: local.id,
      projects: [local], settings: {autoSave: false, reduceMotion: true, fontSize: 18}}));
  }, {origin, storageKey, local: seed});
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin);
  try {
    if (scenario === 'main') await exercise(page);
    else if (longReview) await reviewLongDraft(page, scenario === 'overflow');
    else {
      await page.getByTestId('manuscript-prose').filter({visible: true}).waitFor();
      await settle(page);
      await openHistory(page);
      assert.equal(await page.getByRole('dialog').getByRole('button', {name: '恢复正文片段', exact: true}).isDisabled(), true, `${scenario} blocks the real entry`);
      assert.equal(await page.getByRole('dialog', {name: '恢复正文片段', exact: true}).count(), 0);
      await page.getByRole('dialog').getByRole('button', {name:'对比版本', exact:true}).click();
      assert.equal(await page.getByRole('button', {name:'恢复本章片段', exact:true}).count(), 0);
      const guarded = (await state(page)).projects[0];
      assert.deepEqual(guarded.chapters, chapters);
      assert.deepEqual(guarded.versions, local.versions);
      if (scenario === 'running') assert.equal(guarded.runtime.task.status, 'running');
      else if (scenario === 'pending') assert.equal(guarded.pendingEdits[0].status, 'pending');
      else assert.equal(guarded.messages[0].turnStatus, 'running');
    }
  } catch (error) {
    if (process.env.TALEWICK_SCREENSHOT) await page.screenshot({path: process.env.TALEWICK_SCREENSHOT, fullPage: true});
    throw error;
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  assert.deepEqual(mutations, [], 'fragment restore never calls external or mutation/model APIs');
  console.log(`PASS fragment restore (${width}x${height}; ${scenario})`);

  await context.close(); context = undefined;
  }
} finally {
  await context?.close();
  await browser?.close();
  if (ownedBrowser) {
    const child = ownedBrowser.process();
    // Chrome helpers can inherit pipes; release only this test child's logs after exit.
    const releaseLogs = () => { child.stdout?.destroy(); child.stderr?.destroy(); };
    child.once('exit', releaseLogs);
    if (child.exitCode !== null || child.signalCode !== null) releaseLogs();
    try { await ownedBrowser.close(); }
    finally { child.removeListener('exit', releaseLogs); }
  }
  if (runtime) {
    await runtime.close();
    if (runtime.server.listening) await new Promise(resolve => runtime.server.close(resolve));
  }
  await rm(runsDir, {recursive: true, force: true});
}
