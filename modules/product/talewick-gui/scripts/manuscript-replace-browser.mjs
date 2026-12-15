/** Root runs after build. Real clocks and synthetic offline runtime.
 * TALEWICK_PLAYWRIGHT_MODULE / TALEWICK_BROWSER_EXECUTABLE / TALEWICK_VIEWPORT_WIDTH / TALEWICK_VIEWPORT_HEIGHT / TALEWICK_SCREENSHOT. */
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createRuntime} from '../server/index.mjs';
const storageKey = 'talewick.boardui.gui.v1', date = '2026-12-14T01:02:03.456Z';
const replacement = '纸船$&<script>window.__replaceExecuted=1</script>🌙';
const chapters = [
  {id: 'a', title: '纸船同名章', body: '纸船 A余 纸船\r\n  e\u0301 🌙  '},
  {id: 'b', title: '纸船同名章', body: 'B首纸船\n\nB尾纸船  '},
  {id: 'c', title: '标题专有', body: '字面.*符号 aaAaAA aa aa'},
];
// Literal oracle: replace hit 0 (A first) and hit 3 (B second), selected in reverse order.
const expected = [{...chapters[0], body: replacement + ' A余 纸船\r\n  e\u0301 🌙  '},
  {...chapters[1], body: 'B首纸船\n\nB尾' + replacement + '  '}, chapters[2]];
const task = {id: 'old-task', projectId: 'synthetic-replace', requestId: 'old-request', baseRevision: 'old-revision', kind: 'create', status: 'completed', engine: 'fixed', createdAt: date, updatedAt: date,
  result: {title: '旧报告书名', chapters, review: {summary: 'PRIVATE_REVIEW_SENTINEL', issues: [], limitations: []}}};
const local = {id: task.projectId, title: '合成查找替换', updatedAt: date, phase: 'done', status: 'ready', docOpen: true, docMode: 'read', selectedChapter: 2,
  chapters, versions: [{id: 'old', title: '旧稿书名', label: '旧报告对应稿', date, chapters}],
  messages: [{role: 'assistant', text: '原会话', turnId: 'synthetic-missing-turn', turnStatus: 'running'}],
  pendingEdits: [{id: 'handled', chapterId: 'b', start: 0, before: 'B首', after: '历史已处理意见', reason: '合成', status: 'rejected'}],
  runtime: {request: {projectId: task.projectId, requestId: task.requestId, baseRevision: task.baseRevision, kind: 'create', idea: '合成', chapters}, baseManuscript: {title: '旧报告书名', chapters}, task, handledTaskId: task.id}, runtimeHistory: [task]};
const reports = [{id: 'a'.repeat(64), title: '合成旧稿报告', createdAt: date, synthetic: true, manuscriptRevision: 'old-revision'}];
const storage = page => page.evaluate(() => Object.fromEntries(Object.keys(localStorage).sort().map(key => [key, localStorage.getItem(key)])));
const state = async page => JSON.parse((await storage(page))[storageKey]);
const settle = page => page.waitForTimeout(400);
async function exercise(page) {
  await page.getByTestId('manuscript-prose').filter({visible: true}).waitFor();
  await page.waitForFunction(key => JSON.parse(localStorage.getItem(key)).projects[0].messages[0]?.turnStatus === 'interrupted', storageKey);
  await settle(page);
  const baseline = await storage(page), original = (await state(page)).projects[0];
  assert.equal(original.runtime.task.result.review.summary, 'PRIVATE_REVIEW_SENTINEL');
  const checkReport = async () => {
    const review = page.getByRole('region', {name: '独立全文评阅', exact: true});
    const summary = review.locator('summary').filter({hasText: '评阅历史'});
    if (!await summary.evaluate(el => el.parentElement.open)) await summary.click();
    await review.getByRole('heading', {name: reports[0].title, exact: true}).waitFor();
  };
  await checkReport();
  const unchanged = async () => { await settle(page); assert.deepEqual(await storage(page), baseline); };
  const entry = page.getByRole('button', {name: '查找替换', exact: true});
  const dialog = page.getByRole('dialog', {name: '查找替换', exact: true});
  const action = name => dialog.getByRole('button', {name, exact: true});
  const find = dialog.getByRole('textbox', {name: '查找文字', exact: true});
  const replace = dialog.getByRole('textbox', {name: '替换为', exact: true});
  const boxes = dialog.getByRole('checkbox');
  const confirm = action('确认替换并保存');
  const chooseRange = async index => {
    await dialog.getByRole('button', {name: /查找范围$/}).click();
    const list = page.getByRole('listbox'); await list.getByRole('option').nth(index).click(); await list.waitFor({state: 'hidden'});
  };
  const search = async (needle, value) => { await find.fill(needle); await replace.fill(value); await action('查找匹配').click(); };
  const selectHit = index => boxes.nth(index).locator('xpath=ancestor::label[1]').click();
  const preview = async candidates => {
    await action('预览替换后全文').click(); await action('返回选择').waitFor();
    assert.deepEqual(await dialog.locator('h4.font-story').allTextContents(), candidates.map(ch => ch.title));
    assert.deepEqual(await dialog.locator('p.font-story').allTextContents(), candidates.map(ch => ch.body));
    assert.equal(await dialog.locator('script,img').count(), 0);
    assert.equal(await page.evaluate(() => window.__replaceExecuted), undefined);
    assert.equal(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth + 1), true);
    await unchanged();
  };
  const marks = dialog.locator('[data-change-index]');
  const locateChange = async (direction, index) => {
    await action(direction).click();
    const mark = marks.nth(index);
    await mark.evaluate(el => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await mark.evaluate(el => {
      const rect = el.getClientRects()[0];
      if (!rect || rect.width === 0 || document.activeElement !== el) return false;
      const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      return hit === el || el.contains(hit);
    }), true, 'focused change is visible above other controls');
  };
  const selectPartial = async () => {
    await search('纸船', replacement); assert.equal(await boxes.count(), 4, 'body-only hits exclude matching chapter titles');
    for (let i = 0; i < 4; i++) assert.equal(await boxes.nth(i).isChecked(), false);
    await selectHit(3); await selectHit(0); await preview(expected);
  };
  const cancel = async () => { await action('取消替换').click(); await dialog.waitFor({state: 'hidden'}); await unchanged(); };
  await entry.click(); await dialog.waitFor();
  assert.equal(await action('查找匹配').isDisabled(), true);
  await search('纸船', replacement);
  assert.equal(await boxes.count(), 4);
  assert.equal(await action('预览替换后全文').isDisabled(), true);
  await action('全选匹配').click();
  for (let i = 0; i < 4; i++) assert.equal(await boxes.nth(i).isChecked(), true);
  await action('清空选择').click();
  for (let i = 0; i < 4; i++) assert.equal(await boxes.nth(i).isChecked(), false);
  await chooseRange(2); assert.equal(await boxes.count(), 0, 'range changes clear matches');
  await action('查找匹配').click(); assert.equal(await boxes.count(), 2, 'second same-name chapter is selected by original position');
  await replace.fill('新替换'); assert.equal(await boxes.count(), 0);
  await find.fill('标题专有'); assert.equal(await boxes.count(), 0);
  await chooseRange(0); await action('查找匹配').click(); assert.equal(await boxes.count(), 0, 'chapter names are not searched');
  await search('纸船', replacement);
  for (const input of [find, replace]) {
    const previous = await input.inputValue();
    const prevented = await input.evaluate(element => {
      const data = new DataTransfer(); data.setData('text/plain', '纸\n船');
      const event = new ClipboardEvent('paste', {bubbles: true, cancelable: true, clipboardData: data});
      element.dispatchEvent(event); return event.defaultPrevented;
    });
    assert.equal(prevented, true); assert.equal(await input.inputValue(), previous);
    assert.equal(await boxes.count(), 0);
    assert.match(await dialog.getByRole('alert').textContent(), /跨行/);
    await action('查找匹配').click();
  }
  await find.fill('纸船'); await replace.fill('IME验证');
  await find.dispatchEvent('compositionstart'); await find.press('Enter');
  assert.equal(await boxes.count(), 0, 'composing Enter cannot run search');
  await find.dispatchEvent('compositionend'); await find.press('Enter');
  assert.equal(await boxes.count(), 4, 'ordinary Enter runs search');
  await search('x'.repeat(201), 'x'); await dialog.getByRole('alert').waitFor();
  assert.equal(await boxes.count(), 0);
  await search(' A余 ', '|'); assert.equal(await boxes.count(), 1);
  await selectHit(0); await preview([{...chapters[0], body: '纸船|纸船\r\n  e\u0301 🌙  '}, chapters[1], chapters[2]]);
  await action('返回选择').click();
  await search('AA', 'x'); assert.equal(await boxes.count(), 1, 'matching is case-sensitive');
  await search('纸船', '纸船'); assert.equal(await boxes.count(), 4);
  await action('全选匹配').click(); assert.equal(await action('预览替换后全文').isDisabled(), true, 'no-op replacements cannot be submitted');
  await search('.*', '$&'); assert.equal(await boxes.count(), 1);
  await selectHit(0); await preview([chapters[0], chapters[1], {...chapters[2], body: '字面$&符号 aaAaAA aa aa'}]);
  await action('返回选择').click();
  await search('.*', ''); assert.match(await dialog.textContent(), /删除/);
  await selectHit(0); await preview([chapters[0], chapters[1], {...chapters[2], body: '字面符号 aaAaAA aa aa'}]);
  assert.deepEqual(await marks.allTextContents(), ['']);
  await locateChange('下一处改动', 0);
  assert.equal(await action('下一处改动').isDisabled(), true);
  await action('返回选择').click();
  await search('纸船', '长长的纸船');
  await action('全选匹配').click();
  await preview(chapters.map(ch => ({...ch, body: ch.body.split('纸船').join('长长的纸船')})));
  assert.deepEqual(await marks.allTextContents(), Array(4).fill('长长的纸船'));
  await locateChange('下一处改动', 0);
  await locateChange('下一处改动', 1);
  await locateChange('下一处改动', 2);
  await locateChange('上一处改动', 1);
  await action('查找本稿').click();
  assert.equal(await marks.count(), 0);
  await action('收起查找').click();
  assert.equal(await marks.count(), 4);
  await cancel();
  await entry.click(); await selectPartial();
  assert.deepEqual(await marks.allTextContents(), [replacement, replacement]);
  await cancel();
  await entry.click(); await selectPartial();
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
  }), true);
  await page.evaluate(key => {
    const setItem = Storage.prototype.setItem;
    window.__replaceQuota = {blocked: true, attempts: 0};
    Storage.prototype.setItem = function (name, value) {
      if (this === localStorage && name === key && window.__replaceQuota.blocked) {
        window.__replaceQuota.attempts++; throw new DOMException('Synthetic quota', 'QuotaExceededError');
      }
      return setItem.call(this, name, value);
    };
  }, storageKey);
  await confirm.click(); await dialog.getByRole('alert').waitFor();
  assert.ok(await page.evaluate(() => window.__replaceQuota.attempts > 0));
  assert.deepEqual(await dialog.locator('p.font-story').allTextContents(), expected.map(ch => ch.body));
  await unchanged(); await cancel();
  assert.equal(await page.getByTestId('manuscript-prose').filter({visible: true}).textContent(), chapters[2].body, 'failed commit does not publish a changed live manuscript');
  await entry.click(); await selectPartial();
  await confirm.click(); await dialog.getByRole('alert').waitFor(); await unchanged();
  await locateChange('下一处改动', 0);
  await locateChange('下一处改动', 1);
  await unchanged();
  await page.evaluate(() => { window.__replaceQuota.blocked = false; });
  if (process.env.TALEWICK_SCREENSHOT) await page.screenshot({path: process.env.TALEWICK_SCREENSHOT, fullPage: true});
  await confirm.dblclick(); await dialog.waitFor({state: 'hidden'});
  await page.waitForFunction(key => JSON.parse(localStorage.getItem(key)).projects[0].versions.length === 3, storageKey);
  await settle(page);
  const saved = (await state(page)).projects[0], before = saved.versions[1], after = saved.versions[2];
  assert.deepEqual(saved.chapters, expected);
  assert.equal(before.label, '替换正文前的稿件'); assert.equal(after.label, '替换正文后的稿件');
  assert.deepEqual(before.chapters, chapters); assert.deepEqual(after.chapters, expected);
  assert.equal(before.title, original.title); assert.equal(after.title, original.title);
  assert.equal(before.date, after.date); assert.equal(after.date, saved.updatedAt);
  assert.equal(new Set(saved.versions.map(v => v.id)).size, 3);
  assert.deepEqual(saved, {...original, chapters: expected, versions: [...original.versions, before, after], selectedChapter: 0, docMode: 'read', editorBaseline: null, editorVersionId: null, editorVersionCompare: false, updatedAt: after.date});
  const persisted = await storage(page);
  for (const key of new Set([...Object.keys(baseline), ...Object.keys(persisted)])) if (key !== storageKey) assert.equal(persisted[key], baseline[key]);
  await page.reload(); await page.getByTestId('manuscript-prose').filter({visible: true}).waitFor(); await settle(page);
  assert.deepEqual((await state(page)).projects[0], saved);
  assert.equal(await page.getByTestId('manuscript-prose').filter({visible: true}).textContent(), expected[0].body);
  await page.getByRole('button', {name: '版本记录', exact: true}).click();
  const history = page.getByRole('dialog');
  await history.locator('[aria-label="选择历史版本"] button[aria-pressed]').filter({has: page.getByText(before.label, {exact: true})}).click();
  assert.deepEqual(await history.locator('p.font-story').allTextContents(), chapters.map(ch => ch.body));
  await history.getByRole('button', {name: '关闭窗口', exact: true}).click();
  await page.getByRole('tab', {name: '编辑', exact: true}).click();
  const editor = page.getByRole('textbox', {name: '章节正文', exact: true});
  const continuation = '\n替换后继续写。\n不改写初始替换快照。';
  const editedBody = expected[0].body.replaceAll('\r\n', '\n') + continuation;
  await editor.fill(editedBody);
  assert.equal(await entry.isDisabled(), true, 'unsaved session edits block replacement');
  await page.getByRole('button', {name: '保存版本', exact: true}).click();
  await page.waitForFunction(({key, body}) => JSON.parse(localStorage.getItem(key)).projects[0].chapters[0]?.body === body, {key: storageKey, body: editedBody});
  await page.reload(); await editor.waitFor(); await settle(page);
  assert.equal(await editor.inputValue(), editedBody);
  const final = (await state(page)).projects[0];
  assert.deepEqual(final.chapters, [{...expected[0], body: editedBody}, expected[1], expected[2]]);
  assert.deepEqual(final.versions.slice(0, 3), saved.versions);
  for (const field of ['runtime', 'runtimeHistory', 'messages', 'pendingEdits']) assert.deepEqual(final[field], original[field]);
  await checkReport();

  // Undo only the first replacement from the real before snapshot. Keep the
  // new paragraph, the editor's LF line endings and the second chapter edit.
  await page.getByRole('button', {name: '版本记录', exact: true}).click();
  await history.locator('[aria-label="选择历史版本"] button[aria-pressed]')
    .filter({has: page.getByText(before.label, {exact: true})}).click();
  const restore = name => history.getByRole('button', {name, exact: true});
  await restore('恢复正文片段').click();
  await history.getByRole('checkbox').first().locator('xpath=ancestor::label[1]').click();
  await restore('预览恢复后全文').click();
  const recovered = [{...chapters[0], body: chapters[0].body.replaceAll('\r\n', '\n') + continuation}, expected[1], expected[2]];
  assert.deepEqual(await history.locator('p.font-story').allTextContents(), recovered.map(ch => ch.body));
  await restore('确认恢复并保存').click();
  await history.waitFor({state: 'hidden'});
  await page.reload();
  await page.getByTestId('manuscript-prose').filter({visible: true}).waitFor();
  const restored = (await state(page)).projects[0];
  assert.deepEqual(restored.chapters, recovered);
  assert.equal(restored.versions.length, final.versions.length + 2);
  assert.deepEqual(restored.versions.slice(0, -2), final.versions);
  assert.deepEqual(restored.versions.at(-2).chapters, final.chapters);
  assert.deepEqual(restored.versions.at(-1).chapters, recovered);
  await checkReport();
}

const width = Number(process.env.TALEWICK_VIEWPORT_WIDTH || 1512);
assert.ok(Number.isInteger(width) && width >= 320, 'TALEWICK_VIEWPORT_WIDTH must be an integer >= 320');
const runsDir = await mkdtemp(path.join(tmpdir(), 'talewick-manuscript-replace-'));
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
  for (const scenario of ['main', 'pending', 'running', 'turn', 'limit']) {
  const seed = structuredClone(local);
  if (scenario !== 'main') seed.messages = [];
  if (scenario === 'turn') seed.messages = [{role: 'assistant', text: '合成运行中的会话', turnStatus: 'running'}];
  if (scenario === 'limit') {seed.chapters[0].body = '纸船'.repeat(501); seed.chapters[1].body = '无匹配';}
  if (scenario === 'pending') seed.pendingEdits[0].status = 'pending';
  if (scenario === 'running') {
    seed.runtime.task.status = 'running'; seed.runtime.task.stage = 'writing';
    delete seed.runtime.task.result;
    seed.status = 'writing';
  }
  context = await browser.newContext({viewport: {width, height: Number(process.env.TALEWICK_VIEWPORT_HEIGHT || 982)}, reducedMotion: 'reduce', acceptDownloads: true});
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
    else if (scenario === 'limit') {
      await page.getByTestId('manuscript-prose').filter({visible: true}).waitFor(); await settle(page);
      const baseline = await storage(page);
      await page.getByRole('button', {name: '查找替换', exact: true}).click();
      const dialog = page.getByRole('dialog', {name: '查找替换', exact: true});
      await dialog.getByRole('textbox', {name: '查找文字', exact: true}).fill('纸船');
      await dialog.getByRole('textbox', {name: '替换为', exact: true}).fill('船');
      await dialog.getByRole('button', {name: '查找匹配', exact: true}).click();
      await dialog.getByRole('alert').filter({hasText: '500'}).waitFor();
      assert.equal(await dialog.getByRole('checkbox').count(), 0, 'over limit rejects the whole match set');
      assert.equal(await dialog.getByRole('button', {name: '预览替换后全文', exact: true}).isDisabled(), true);
      await dialog.getByRole('button', {name: '取消替换', exact: true}).click(); await settle(page);
      assert.deepEqual(await storage(page), baseline);
    } else {
      await page.getByTestId('manuscript-prose').filter({visible: true}).waitFor();
      await settle(page);
      assert.equal(await page.getByRole('button', {name: '查找替换', exact: true}).isDisabled(), true, `${scenario} blocks the real entry`);
      assert.equal(await page.getByRole('dialog', {name: '查找替换', exact: true}).count(), 0);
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
  assert.deepEqual(mutations, [], 'manuscript replace never calls external or mutation/model APIs');
  console.log(`PASS manuscript replace (${width}px; ${scenario})`);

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
