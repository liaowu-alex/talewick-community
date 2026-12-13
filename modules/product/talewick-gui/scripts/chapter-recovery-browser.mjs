/** Root runs after build. Real clocks, synthetic local runtime, no production model calls.
 * TALEWICK_PLAYWRIGHT_MODULE / TALEWICK_BROWSER_EXECUTABLE / TALEWICK_VIEWPORT_WIDTH / TALEWICK_SCREENSHOT. */
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createRuntime} from '../server/index.mjs';
const storageKey = 'talewick.boardui.gui.v1', date = '2026-12-13T01:02:03.456Z';
const chapter = (id, title, body) => ({id, title, body});
const lostX = chapter('lost-x', '同名章', '取回X完整正文。\r\n  e\u0301 🌙\n尾空格  ');
const lostY = chapter('lost-y', '   ', '<script>window.__recoveryExecuted=1</script>\n取回Y完整正文。');
const lostZ = chapter('lost-z', '暂不取回', 'UNSELECTED_Z_BODY');
const chapters = [chapter('a', '当前改名章', 'CURRENT_A_CHANGED_MUST_SURVIVE'), chapter('b', '同名章', 'CURRENT_B_BODY')];
const source = {id: 'source', label: '合成缺章来源', title: '历史书名不覆盖当前', date,
  chapters: [chapter('a', '历史A旧名', 'HISTORICAL_A_MUST_NOT_OVERWRITE'), lostX, chapters[1], lostY, lostZ]};
const noMissing = {id: 'no-missing', label: '同ID无缺章稿', title: '另一个旧书名', date,
  chapters: [chapter('a', '不同旧章名', 'DIFFERENT_SAME_ID_BODY')]};
const task = {id: 'old-task', projectId: 'synthetic-recovery', requestId: 'old-request', baseRevision: 'old-revision', kind: 'create', status: 'completed', engine: 'fixed', createdAt: date, updatedAt: date,
  result: {title: source.title, chapters: source.chapters, review: {summary: 'PRIVATE_REVIEW_SENTINEL', issues: [], limitations: []}}};
const local = {id: task.projectId, title: '当前作品自己的书名', updatedAt: date, phase: 'done', status: 'ready', docOpen: true, docMode: 'read', selectedChapter: 0,
  chapters, versions: [source, noMissing],
  messages: [{role: 'assistant', text: '原会话', turnId: 'synthetic-missing-turn', turnStatus: 'running'}],
  pendingEdits: [{id: 'handled', chapterId: 'b', start: 0, before: 'CURRENT', after: '历史已处理意见', reason: '合成', status: 'rejected'}],
  runtime: {request: {projectId: task.projectId, requestId: task.requestId, baseRevision: task.baseRevision, kind: 'create', idea: '合成', chapters}, baseManuscript: {title: '当前作品自己的书名', chapters}, task, handledTaskId: task.id}, runtimeHistory: [task]};
const reports = [{id: 'a'.repeat(64), title: '合成旧稿报告', createdAt: date, synthetic: true, manuscriptRevision: 'old-revision'}];
const storage = page => page.evaluate(() => Object.fromEntries(Object.keys(localStorage).sort().map(key => [key, localStorage.getItem(key)])));
const state = async page => JSON.parse((await storage(page))[storageKey]);
const settle = page => page.waitForTimeout(400);
const expected = [chapters[0], lostX, lostY, chapters[1]]; // independent source-order oracle
async function openHistory(page, version = source) {
  await page.getByRole('button', {name: '版本记录', exact: true}).click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('[aria-label="选择历史版本"] button[aria-pressed]').filter({has: page.getByText(version.label, {exact: true})}).click();
}
async function exercise(page) {
  await page.getByTestId('manuscript-prose').filter({visible: true}).waitFor();
  await page.waitForFunction(key => JSON.parse(localStorage.getItem(key)).projects[0].messages[0]?.turnStatus === 'interrupted', storageKey);
  await settle(page);
  const baseline = await storage(page), original = (await state(page)).projects[0];
  assert.equal(original.runtime.task.result.review.summary, 'PRIVATE_REVIEW_SENTINEL');
  const unchanged = async () => { await settle(page); assert.deepEqual(await storage(page), baseline); };
  const dialog = page.getByRole('dialog', {name: '取回缺失章节', exact: true});
  const entry = page.getByRole('dialog').getByRole('button', {name: '取回缺失章节', exact: true});
  const action = name => dialog.getByRole('button', {name, exact: true});
  const rows = () => page.getByRole('dialog').locator('[aria-label="选择历史版本"] button[aria-pressed]');
  const pick = async version => rows().filter({has: page.getByText(version.label, {exact: true})}).click();
  const confirm = action('确认取回并保存');
  const chooseIndex = async (scope, label, index) => {
    await scope.getByRole('button', {name: new RegExp(label + '$')}).click();
    const list = page.getByRole('listbox'); await list.getByRole('option').nth(index).click(); await list.waitFor({state: 'hidden'});
  };
  const checked = async expectedStates => {
    const boxes = dialog.getByRole('checkbox'); assert.equal(await boxes.count(), 3);
    for (let i = 0; i < 3; i++) assert.equal(await boxes.nth(i).isChecked(), expectedStates[i]);
  };
  const selectPair = async () => {
    // Visible React Aria labels are clicked, never the hidden input or force:true.
    const boxes = dialog.getByRole('checkbox');
    await boxes.nth(1).locator('xpath=ancestor::label[1]').click();
    await boxes.nth(0).locator('xpath=ancestor::label[1]').click();
    await checked([true, true, false]);
    await chooseIndex(dialog, '插入位置', 1); // 0 is beginning, 1 is after current A.
  };
  const preview = async (expectedChapters = expected) => {
    await action('预览取回后全文').click(); await action('返回选择').waitFor();
    assert.deepEqual(await dialog.locator('h4.font-story').allTextContents(), expectedChapters.map(ch => ch.title));
    assert.deepEqual(await dialog.locator('p.font-story').allTextContents(), expectedChapters.map(ch => ch.body));
    assert.equal(await dialog.locator('script,img').count(), 0);
    assert.equal(await page.evaluate(() => window.__recoveryExecuted), undefined);
    assert.equal(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth + 1), true);
    await unchanged();
  };
  const cancel = async () => {
    await action('取消取回').click(); await dialog.waitFor({state: 'hidden'});
    assert.equal(await rows().filter({has: page.getByText(source.label, {exact: true})}).getAttribute('aria-pressed'), 'true');
    await unchanged();
  };
  await openHistory(page, noMissing); assert.equal(await entry.isDisabled(), true, 'same-ID differing text is not a missing chapter');
  await pick(source);
  for (const close of [() => page.keyboard.press('Escape'), () => action('关闭窗口').click()]) {
    await entry.click(); await dialog.waitFor();
    await action('全选缺失章节').click();
    await close();
    await dialog.waitFor({state: 'hidden'});
    assert.equal(await rows().filter({has: page.getByText(source.label, {exact: true})}).getAttribute('aria-pressed'), 'true');
    await unchanged();
  }
  await entry.click(); await dialog.waitFor();
  await checked([false, false, false]);
  assert.ok((await dialog.getByRole('button', {name: /插入位置$/}).textContent()).includes('第 2 章「同名章」之后'));
  for (const text of ['第 2 章 · 同名章', '第 4 章 · 未命名章节（章名为空白）', '第 5 章 · 暂不取回']) assert.equal(await dialog.getByRole('checkbox', {name: text, exact: true}).count(), 1);
  assert.equal(await action('预览取回后全文').isDisabled(), true);
  if (await confirm.count()) assert.equal(await confirm.isDisabled(), true);
  await action('全选缺失章节').click(); await checked([true, true, true]);
  await action('清空选择').click(); await checked([false, false, false]);
  await selectPair(); await preview();
  await action('返回选择').click();
  await chooseIndex(dialog, '插入位置', 0); await preview([lostX, lostY, ...chapters]);
  await cancel();
  await entry.click(); await checked([false, false, false]);
  await selectPair(); await preview();
  const navigation = dialog.getByRole('region', {name: '存稿章节导航', exact: true});
  await navigation.getByRole('button', {name: '下一章', exact: true}).click();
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
  }), true, 'preview navigation reaches visible recovered chapter');
  await page.evaluate(key => {
    const setItem = Storage.prototype.setItem;
    window.__recoveryQuota = {blocked: true, attempts: 0};
    Storage.prototype.setItem = function (name, value) {
      if (this === localStorage && name === key && window.__recoveryQuota.blocked) {
        window.__recoveryQuota.attempts++; throw new DOMException('Synthetic quota', 'QuotaExceededError');
      }
      return setItem.call(this, name, value);
    };
  }, storageKey);
  await confirm.click(); await dialog.getByRole('alert').waitFor();
  assert.ok(await page.evaluate(() => window.__recoveryQuota.attempts > 0));
  assert.deepEqual(await dialog.locator('p.font-story').allTextContents(), expected.map(ch => ch.body));
  await unchanged(); await cancel();
  await page.getByRole('dialog').getByRole('button', {name: '关闭窗口', exact: true}).click();
  assert.equal(await page.getByTestId('manuscript-prose').filter({visible: true}).textContent(), chapters[0].body, 'failed commit leaves live current manuscript intact');
  await page.getByRole('button', {name: /选择章节$/}).click();
  assert.equal(await page.getByRole('listbox').getByRole('option').count(), 2);
  await page.keyboard.press('Escape'); await page.getByRole('listbox').waitFor({state: 'hidden'});
  await openHistory(page); await entry.click(); await selectPair(); await preview();
  await confirm.click(); await dialog.getByRole('alert').waitFor(); await unchanged();
  await page.evaluate(() => { window.__recoveryQuota.blocked = false; });
  if (process.env.TALEWICK_SCREENSHOT) await page.screenshot({path: process.env.TALEWICK_SCREENSHOT, fullPage: true});
  await confirm.dblclick(); await page.getByRole('dialog').waitFor({state: 'hidden'});
  await page.waitForFunction(key => JSON.parse(localStorage.getItem(key)).projects[0].versions.length === 4, storageKey);
  await settle(page);
  const saved = (await state(page)).projects[0], before = saved.versions[2], after = saved.versions[3];
  assert.deepEqual(saved.chapters, expected); assert.equal(saved.title, original.title);
  assert.equal(before.label, '取回章节前的稿件'); assert.equal(after.label, '取回章节后的稿件');
  assert.deepEqual(before.chapters, chapters); assert.deepEqual(after.chapters, expected);
  assert.equal(before.title, original.title); assert.equal(after.title, original.title);
  assert.equal(before.date, after.date); assert.equal(after.date, saved.updatedAt);
  assert.equal(new Set(saved.versions.map(v => v.id)).size, 4);
  assert.deepEqual(saved.versions.slice(0, 2), original.versions);
  assert.equal(saved.selectedChapter, 1); assert.equal(saved.docMode, 'read');
  for (const field of ['runtime', 'runtimeHistory', 'messages', 'pendingEdits']) assert.deepEqual(saved[field], original[field]);
  assert.deepEqual(saved, {...original, chapters: expected, versions: [...original.versions, before, after], selectedChapter: 1, docMode: 'read', editorBaseline: null, editorVersionId: null, editorVersionCompare: false, updatedAt: after.date}, 'only specified recovery fields change');
  const persisted = await storage(page);
  for (const key of new Set([...Object.keys(baseline), ...Object.keys(persisted)])) if (key !== storageKey) assert.equal(persisted[key], baseline[key]);
  await page.reload(); await page.getByTestId('manuscript-prose').filter({visible: true}).waitFor(); await settle(page);
  assert.deepEqual((await state(page)).projects[0], saved);
  assert.equal(await page.getByTestId('manuscript-prose').filter({visible: true}).textContent(), lostX.body);
  await openHistory(page); assert.equal(await entry.isEnabled(), true, 'unselected missing Z remains available');
  await pick(noMissing); assert.equal(await entry.isDisabled(), true);
  await page.getByRole('dialog').getByRole('button', {name: '关闭窗口', exact: true}).click();
  await page.getByRole('tab', {name: '编辑', exact: true}).click();
  const editor = page.getByRole('textbox', {name: '章节正文', exact: true});
  assert.equal(await editor.inputValue(), lostX.body.replace(/\r\n?/g, '\n'), 'textarea displays browser-normalized line endings');
  const editedBody = '取回后继续编辑。\n只改变当前取回章。'; await editor.fill(editedBody);
  await page.getByRole('button', {name: '保存版本', exact: true}).click();
  await page.waitForFunction(({key, body}) => JSON.parse(localStorage.getItem(key)).projects[0].chapters.find(ch => ch.id === 'lost-x')?.body === body, {key: storageKey, body: editedBody});
  await page.reload(); await editor.waitFor(); await settle(page);
  assert.equal(await editor.inputValue(), editedBody);
  const final = (await state(page)).projects[0];
  assert.deepEqual(final.chapters, [chapters[0], {...lostX, body: editedBody}, lostY, chapters[1]]);
  assert.deepEqual(final.versions.slice(0, 4), saved.versions);
  for (const field of ['runtime', 'runtimeHistory', 'messages', 'pendingEdits']) assert.deepEqual(final[field], original[field]);
}

const width = Number(process.env.TALEWICK_VIEWPORT_WIDTH || 1512);
assert.ok(Number.isInteger(width) && width >= 320, 'TALEWICK_VIEWPORT_WIDTH must be an integer >= 320');
const runsDir = await mkdtemp(path.join(tmpdir(), 'talewick-chapter-recovery-'));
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
  for (const scenario of ['main', 'pending', 'running', 'turn']) {
  const seed = structuredClone(local);
  if (scenario !== 'main') seed.messages = [];
  if (scenario === 'turn') seed.messages = [{role: 'assistant', text: '合成运行中的会话', turnStatus: 'running'}];
  if (scenario === 'pending') seed.pendingEdits[0].status = 'pending';
  if (scenario === 'running') {
    seed.runtime.task.status = 'running'; seed.runtime.task.stage = 'writing';
    delete seed.runtime.task.result;
    seed.status = 'writing';
  }
  context = await browser.newContext({viewport: {width, height: 982}, reducedMotion: 'reduce', acceptDownloads: true});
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
    else {
      await page.getByTestId('manuscript-prose').filter({visible: true}).waitFor();
      await settle(page);
      await openHistory(page);
      assert.equal(await page.getByRole('dialog').getByRole('button', {name: '取回缺失章节', exact: true}).isDisabled(), true, `${scenario} blocks the real entry`);
      assert.equal(await page.getByRole('dialog', {name: '取回缺失章节', exact: true}).count(), 0);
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
  assert.deepEqual(mutations, [], 'chapter recovery never calls external or mutation/model APIs');
  console.log(`PASS chapter recovery (${width}px; ${scenario}): reverse multi-selection, source-order insertion, same-ID protection, quota retry, full snapshots, edit/save/reload`);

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
