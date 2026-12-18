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
const storageKey = 'talewick.boardui.gui.v1', date = '2026-12-16T01:02:03.456Z';
const chapter = (id, title, body) => ({id, title, body});
const chapters = [
  chapter('b', '同名章', '共同B首\n乙\n共同B尾\nB续写保留\n'),
  chapter('a', '同名章', '共同A首\r\n甲\r\n共同A尾\r\nA续写保留  e\u0301 🌙'),
  chapter('c', '仅改名当前', 'ONLY_RENAMED_UNCHANGED_BODY'),
  chapter('new', '当前新增章', 'CURRENT_ONLY_MUST_SURVIVE'),
];
const source = {id: 'source', label: '恢复片段合成来源', title: '历史书名不覆盖', date, chapters: [
  chapter('a', '历史A章名', '共同A首\r\n丁\r\n共同A尾\r\n'),
  chapter('b', '历史B章名', '共同B首\n己\n共同B尾\n'),
  chapter('c', '仅改名历史', 'ONLY_RENAMED_UNCHANGED_BODY'),
  chapter('missing', '已移出当前的章', 'HISTORICAL_MISSING_MUST_NOT_RETURN'),
]};
const otherHistory = {id: 'other-history', label: '另一历史来源', date,
  chapters: [chapters[2], {...chapters[1], title: '不同旧名', body: '另一历史A正文'}, chapters[0], source.chapters[3]]};
// Handwritten oracle: only A first change is restored; B and both continuations survive.
const expected = [chapters[0],
  {...chapters[1], body: '共同A首\r\n丁\r\n共同A尾\r\nA续写保留  e\u0301 🌙'},
  chapters[2], chapters[3]];
const task = {id: 'old-task', projectId: 'synthetic-fragments', requestId: 'old-request', baseRevision: 'old-revision', kind: 'create', status: 'completed', engine: 'fixed', createdAt: date, updatedAt: date,
  result: {title: source.title, chapters: source.chapters, review: {summary: 'PRIVATE_REVIEW_SENTINEL', issues: [], limitations: []}}};
const local = {id: task.projectId, title: '当前作品自己的书名', updatedAt: date, phase: 'done', status: 'ready', docOpen: true, docMode: 'read', selectedChapter: 3,
  chapters, versions: [source, otherHistory],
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
  const host = page.getByRole('dialog');
  const comparison = host.getByRole('region', {name: '存稿对比', exact: true});
  const restore = page.getByRole('dialog', {name: '恢复正文片段', exact: true});
  const reading = restore.getByRole('region', {name: '恢复后全文预览', exact: true});
  const action = name => restore.getByRole('button', {name, exact: true});
  const rows = comparison.locator('.tw-manuscript-history-change');
  const buttons = comparison.getByRole('button', {name: '恢复本章片段', exact: true});
  const chapterRow = currentNumber => rows.filter({has: page.locator('h4.font-story').filter({hasText: '同名章'})})
    .filter({hasText: new RegExp(`当前稿件第 ${currentNumber} 章`)});
  const selectTarget = async name => {
    await comparison.getByRole('button', {name: /对比目标$/}).click();
    const list = page.getByRole('listbox'); await list.getByRole('option', {name, exact: true}).click(); await list.waitFor({state: 'hidden'});
  };
  const openComparison = async () => {
    await openHistory(page); await host.getByRole('button', {name: '对比版本', exact: true}).click(); await comparison.waitFor();
  };
  const assertEntries = async () => {
    assert.equal(await buttons.count(), 2, 'only shared chapters with changed bodies offer fragment restore');
    for (const title of ['仅改名当前', '当前新增章', '已移出当前的章']) {
      const row = rows.filter({has: page.getByRole('heading', {name: new RegExp(title)})});
      assert.equal(await row.count(), 1);
      assert.equal(await row.getByRole('button', {name: '恢复本章片段', exact: true}).count(), 0);
    }
  };
  const checkScope = async (number, texts) => {
    await restore.waitFor(); assert.match(await restore.textContent(), new RegExp(`仅恢复当前第 ${number} 章`));
    assert.equal(await restore.getByRole('button', {name: /按当前章筛选$/}).count(), 0, 'hard scope has no chapter switch');
    assert.equal(await restore.getByRole('checkbox').count(), 2);
    assert.deepEqual(await restore.locator('[data-fragment-text]').allTextContents(), texts);
    for (const box of await restore.getByRole('checkbox').all()) assert.equal(await box.isChecked(), false);
    assert.equal(await action('预览恢复后全文').isDisabled(), true);
  };
  const previewA = async () => {
    await chapterRow(2).getByRole('button', {name: '恢复本章片段', exact: true}).click();
    await checkScope(2, ['甲', '丁', 'A续写保留  e\u0301 🌙']);
    await restore.getByRole('checkbox').nth(0).locator('xpath=ancestor::label[1]').click();
    await action('预览恢复后全文').click(); await action('返回选择').waitFor();
    assert.deepEqual(await reading.locator('h4.font-story').allTextContents(), expected.map(ch => ch.title));
    assert.deepEqual(await reading.locator('p.font-story').allTextContents(), expected.map(ch => ch.body));
    assert.equal(await restore.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth + 1), true);
    await unchanged();
  };
  const cancel = async () => {
    await action('取消恢复').click(); await restore.waitFor({state: 'hidden'}); await comparison.waitFor();
    assert.ok((await comparison.getByRole('button', {name: /对比目标$/}).textContent()).includes('当前稿件'));
    await assertEntries(); await unchanged();
  };
  await openComparison(); await assertEntries();
  // Both historical targets and swapped-source/current comparisons must remain read-only.
  await selectTarget(otherHistory.label); assert.equal(await buttons.count(), 0);
  await comparison.getByRole('button', {name: '交换对比方向', exact: true}).click();
  assert.equal(await buttons.count(), 0);
  await selectTarget('当前稿件'); assert.equal(await buttons.count(), 0, 'swapped source differs from outer selected source');
  await host.getByRole('button', {name: '关闭窗口', exact: true}).click(); await unchanged();
  await openComparison(); await assertEntries();
  // A chapter can be found by unchanged context, while restoration only accepts intersecting edits.
  const bodyFind = comparison.getByRole('textbox', {name:'按正文筛选差异', exact:true});
  await bodyFind.fill('共同A尾');
  assert.equal(await rows.count(), 1);
  assert.deepEqual(await rows.locator('mark[data-comparison-hit]').allTextContents(), ['共同A尾', '共同A尾']);
  await buttons.click();
  await restore.getByRole('status').filter({hasText:'未改动的上下文'}).waitFor();
  assert.equal(await restore.getByRole('checkbox').count(), 0);
  assert.ok(await action('预览恢复后全文').isDisabled());
  await action('清空查找').click();
  await checkScope(2, ['甲', '丁', 'A续写保留  e\u0301 🌙']);
  await action('取消恢复').click();
  assert.equal(await bodyFind.inputValue(), '共同A尾', 'editing the restore query cannot mutate the comparison');
  await page.waitForFunction(() => document.activeElement?.textContent.trim() === '恢复本章片段');
  await comparison.getByRole('button', {name:'清除差异筛选'}).click();
  await assertEntries(); await unchanged();
  // Same names, different positions: opening B must not accidentally scope A.
  await chapterRow(1).getByRole('button', {name: '恢复本章片段', exact: true}).click();
  await checkScope(1, ['乙', '己', 'B续写保留\n']); await cancel();
  await previewA(); await cancel();
  await previewA();
  const nav = restore.getByRole('region', {name: '存稿章节导航', exact: true});
  await nav.getByRole('button', {name: '下一章', exact: true}).click();
  const heading = reading.locator('h4.font-story').nth(1);
  for (let i = 0; i < 25 && !await heading.evaluate(el => el === document.activeElement); i++) await page.waitForTimeout(50);
  assert.equal(await heading.evaluate(el => {
    const r = el.getBoundingClientRect();
    if (document.activeElement !== el || r.top < 0 || r.bottom > innerHeight) return false;
    for (let parent = el.parentElement; parent; parent = parent.parentElement) {
      const clip = parent.getBoundingClientRect();
      if (/(auto|scroll|hidden|clip)/.test(getComputedStyle(parent).overflowY) && (r.top < clip.top - 1 || r.bottom > clip.bottom + 1)) return false;
    }
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return hit === el || el.contains(hit);
  }), true);
  await page.evaluate(key => {
    const setItem = Storage.prototype.setItem; window.__chapterFragmentQuota = true;
    Storage.prototype.setItem = function(name, value) {
      if (this === localStorage && name === key && window.__chapterFragmentQuota) throw new DOMException('Synthetic quota', 'QuotaExceededError');
      return setItem.call(this, name, value);
    };
  }, storageKey);
  await action('确认恢复并保存').click(); await restore.getByRole('alert').waitFor();
  assert.deepEqual(await reading.locator('p.font-story').allTextContents(), expected.map(ch => ch.body)); await unchanged();
  await page.evaluate(() => {window.__chapterFragmentQuota = false;});
  if (process.env.TALEWICK_SCREENSHOT) await page.screenshot({path: process.env.TALEWICK_SCREENSHOT, fullPage: true});
  await action('确认恢复并保存').dblclick(); await host.waitFor({state: 'hidden'});
  await page.waitForFunction(key => JSON.parse(localStorage.getItem(key)).projects[0].versions.length === 4, storageKey); await settle(page);
  const saved = (await state(page)).projects[0], before = saved.versions[2], after = saved.versions[3];
  assert.equal(before.label, '恢复片段前的稿件'); assert.equal(after.label, '恢复片段后的稿件');
  assert.deepEqual(before.chapters, chapters); assert.deepEqual(after.chapters, expected);
  assert.equal(before.title, original.title); assert.equal(after.title, original.title);
  assert.equal(before.date, after.date); assert.equal(after.date, saved.updatedAt);
  assert.equal(new Set(saved.versions.map(v => v.id)).size, 4);
  assert.deepEqual(saved, {...original, chapters: expected, versions: [...original.versions, before, after], selectedChapter: 1, docMode: 'read', editorBaseline: null, editorVersionId: null, editorVersionCompare: false, updatedAt: after.date});
  const persisted = await storage(page);
  assert.deepEqual(JSON.parse(persisted[storageKey]), {...JSON.parse(baseline[storageKey]), projects: [saved]});
  for (const key of new Set([...Object.keys(baseline), ...Object.keys(persisted)])) if (key !== storageKey) assert.equal(persisted[key], baseline[key]);
  await page.reload(); await prose.waitFor(); await settle(page);
  assert.deepEqual((await state(page)).projects[0], saved); assert.equal(await prose.textContent(), expected[1].body);
  await openHistory(page, before);
  assert.deepEqual(await host.locator('p.font-story').allTextContents(), chapters.map(ch => ch.body));
  await host.getByRole('button', {name: '关闭窗口', exact: true}).click();
  await page.getByRole('tab', {name: '编辑', exact: true}).click();
  const editor = page.getByRole('textbox', {name: '章节正文', exact: true});
  assert.equal(await editor.inputValue(), expected[1].body.replace(/\r\n?/g, '\n'));
  const editedBody = '单章片段恢复后继续写。\n  e\u0301 🌙'; await editor.fill(editedBody);
  await page.getByRole('button', {name: '保存版本', exact: true}).click();
  await page.waitForFunction(({key, body}) => JSON.parse(localStorage.getItem(key)).projects[0].chapters[1]?.body === body, {key: storageKey, body: editedBody});
  await page.reload(); await editor.waitFor(); await settle(page);
  assert.equal(await editor.inputValue(), editedBody);
  const final = (await state(page)).projects[0];
  assert.deepEqual(final.chapters, [expected[0], {...expected[1], body: editedBody}, ...expected.slice(2)]);
  assert.deepEqual(final.versions.slice(0, 4), saved.versions);
  for (const field of ['runtime', 'runtimeHistory', 'messages', 'pendingEdits']) assert.deepEqual(final[field], original[field]);
}

const width = Number(process.env.TALEWICK_VIEWPORT_WIDTH || 1512);
assert.ok(Number.isInteger(width) && width >= 320, 'TALEWICK_VIEWPORT_WIDTH must be an integer >= 320');
const height = Number(process.env.TALEWICK_VIEWPORT_HEIGHT || 982);
assert.ok(Number.isInteger(height) && height >= 480, 'TALEWICK_VIEWPORT_HEIGHT must be an integer >= 480');
const runsDir = await mkdtemp(path.join(tmpdir(), 'talewick-chapter-fragment-'));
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
  const seed = structuredClone(local);
  context = await browser.newContext({viewport: {width, height}, reducedMotion: 'reduce', acceptDownloads: true});
  const external = [], mutations = [], errors = [];
  await context.route('**/*', route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== origin) { external.push(request.url()); return route.abort(); }
    if (request.method() !== 'GET') { mutations.push(`${request.method()} ${request.url()}`); return route.abort(); }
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
    await exercise(page);

  } catch (error) {
    if (process.env.TALEWICK_SCREENSHOT) await page.screenshot({path: process.env.TALEWICK_SCREENSHOT, fullPage: true});
    throw error;
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  assert.deepEqual(mutations, [], 'fragment restore never calls external or mutation/model APIs');
  console.log(`PASS chapter fragment restore (${width}x${height})`);

  await context.close(); context = undefined;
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
