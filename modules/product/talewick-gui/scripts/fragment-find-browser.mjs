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
const storageKey = 'talewick.boardui.gui.v1', date = '2026-12-17T01:02:03.456Z';
const chapter = (id, title, body) => ({id, title, body});
const savedC = '左中右';
const chapters = [
  chapter('b', '同名章', '起乙末\nB续写保留\n'),
  chapter('a', '同名章', '首甲尾\r\nA续写保留  e\u0301 🌙'),
  chapter('c', '空侧插入', '左右'),
  chapter('new', '当前新增章', 'CURRENT_ONLY_MUST_SURVIVE'),
];
const source = {id: 'source', label: '恢复片段合成来源', title: '历史书名不覆盖', date, chapters: [
  chapter('a', '历史A章名', '首丁尾\r\n'),
  chapter('b', '历史B章名', '起己末\n'),
  chapter('c', '历史空白章旧名', savedC),
  chapter('missing', '已移出当前的章', 'HISTORICAL_MISSING_MUST_NOT_RETURN'),
]};
const noDifference = {id: 'same-body', label: '无正文差异来源', date,
  chapters: [chapters[2], {...chapters[1], title: '不同旧名'}, chapters[0], source.chapters[3]]};
// Independent oracle: cancel B after returning from preview; commit A replacement and C insertion.
const expected = [chapters[0], {...chapters[1], body: '首丁尾\r\nA续写保留  e\u0301 🌙'}, {...chapters[2], body: savedC}, chapters[3]];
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
  const host = page.getByRole('dialog');
  const dialog = page.getByRole('dialog', {name: '恢复正文片段', exact: true});
  const settings = dialog.getByRole('region', {name: '正文片段恢复选择', exact: true});
  const reading = dialog.getByRole('region', {name: '恢复后全文预览', exact: true});
  const action = name => dialog.getByRole('button', {name, exact: true});
  const input = settings.getByRole('textbox', {name: '查找差异文字', exact: true});
  const card = number => settings.getByRole('article', {name: `第 ${number} 处正文差异`, exact: true});
  const choose = async (label, option) => {
    await settings.getByRole('button', {name: new RegExp(label + '$')}).click();
    const list = page.getByRole('listbox');
    await list.getByRole('option', {name: option, exact: true}).click(); await list.waitFor({state:'hidden'});
  };
  const cards = async numbers => assert.deepEqual(await settings.getByRole('article').evaluateAll(elements => elements.map(el => el.getAttribute('aria-label'))), numbers.map(n => `第 ${n} 处正文差异`));
  const mark = async (side, text) => assert.deepEqual(await settings.locator(`mark[data-fragment-hit="${side}"]`).allTextContents(), [text]);
  const preview = async candidates => {
    await action('预览恢复后全文').click(); await reading.waitFor();
    assert.deepEqual(await reading.locator('h4.font-story').allTextContents(), candidates.map(ch => ch.title));
    assert.deepEqual(await reading.locator('p.font-story').allTextContents(), candidates.map(ch => ch.body));
    assert.equal(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth + 1), true);
    await unchanged();
  };
  // Actual comparison entry: hard scope A cannot be widened by a B phrase.
  await openHistory(page); await host.getByRole('button', {name:'对比版本',exact:true}).click();
  const comparison = host.getByRole('region', {name:'存稿对比',exact:true});
  const rowA = comparison.locator('.tw-manuscript-history-change').filter({hasText:/当前稿件第 2 章/});
  await rowA.getByRole('button',{name:'恢复本章片段',exact:true}).click();
  await input.fill('起乙'); await cards([]);
  await input.fill('首甲'); await cards([1]); await mark('current','首甲');
  assert.equal(await settings.getByRole('button',{name:/按当前章筛选$/}).count(),0);
  await action('全选筛选结果').click(); await preview([chapters[0], expected[1], chapters[2], chapters[3]]);
  await action('取消恢复').click(); await comparison.waitFor(); await unchanged();
  await host.getByRole('button',{name:'关闭窗口',exact:true}).click();
  // Whole-manuscript entry with two-sided, chapter and type intersections.
  await openHistory(page); await host.getByRole('button',{name:'恢复正文片段',exact:true}).click();
  await cards([1,2,3,4,5]);
  await input.fill('起乙'); await cards([1]); await mark('current','起乙');
  await choose('查找哪一侧','存稿正文'); await cards([]);
  await input.fill('起己'); await cards([1]); await mark('saved','起己');
  if (process.env.TALEWICK_SCREENSHOT) {
    await settings.locator('mark[data-fragment-hit="saved"]').evaluate(el => el.scrollIntoView({block:'center'}));
    await page.screenshot({path: process.env.TALEWICK_SCREENSHOT.replace(/\.png$/, '-hit.png')});
  }
  await choose('查找哪一侧','当前正文'); await cards([]);
  await choose('查找哪一侧','两侧正文'); await cards([1]);
  await input.fill('起'); await cards([]); // unchanged context alone does not intersect the change
  await choose('差异类型','仅插入');
  await choose('查找哪一侧','当前正文'); await input.fill('左右'); await cards([5]); await mark('current','左右');
  await input.fill('左'); await cards([]); // empty-side match must strictly cross the insertion position
  await input.fill('左右'); await choose('按当前章筛选','1. 同名章'); await cards([]);
  await choose('按当前章筛选','3. 空侧插入'); await cards([5]);
  await action('全选筛选结果').click(); assert.equal(await card(5).getByRole('checkbox').isChecked(),true);
  await choose('按当前章筛选','全部章节'); await choose('差异类型','仅替换');
  await input.fill('起乙'); await cards([1]); await action('全选筛选结果').click();
  await input.fill('首甲'); await cards([3]); await action('全选筛选结果').click();
  await action('清空筛选结果').click(); assert.equal(await card(3).getByRole('checkbox').isChecked(),false);
  await action('只看已选').click(); await cards([1,5]);
  for (const button of ['全选筛选结果','清空筛选结果']) assert.equal(await action(button).isDisabled(),true);
  await action('返回筛选').click(); assert.equal(await input.inputValue(),'首甲'); await cards([3]);
  await action('全选筛选结果').click();
  const allSelected = [{...chapters[0],body:'起己末\nB续写保留\n'},expected[1],expected[2],chapters[3]];
  await preview(allSelected);
  await reading.getByRole('button',{name:'下一处改动',exact:true}).click();
  await action('查找本稿').click();
  assert.equal(await action('回到这处差异').count(), 0);
  await reading.getByRole('textbox', {name:'查找章名或正文'}).fill('续写');
  await reading.getByRole('textbox', {name:'查找章名或正文'}).press('Enter');
  assert.ok(await reading.locator('[data-search-match]').count() > 0);
  await action('收起查找').click();
  assert.equal(await action('回到这处差异').count(), 0);
  await action('下一处改动').click();
  const active = reading.locator('[data-change-index]').nth(0);
  for (let i=0;i<25 && !await active.evaluate(el => document.activeElement === el);i++) await page.waitForTimeout(50);
  assert.equal(await active.evaluate(el => document.activeElement === el),true);
  await action('回到这处差异').click(); await settings.waitFor();
  await action('返回筛选').waitFor(); await cards([1,3,5]);
  const checkbox = card(1).getByRole('checkbox');
  for (let i=0;i<25 && !await checkbox.evaluate(el => document.activeElement === el);i++) await page.waitForTimeout(50);
  assert.equal(await checkbox.evaluate(el => {
    if(document.activeElement !== el) return false;
    const label=el.closest('label'), r=label.getBoundingClientRect();
    const hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
    return r.top>=0 && r.bottom<=innerHeight && (hit===label || label.contains(hit));
  }),true,'return focuses the hidden-by-filter selected difference and exposes its label');
  await checkbox.locator('xpath=ancestor::label[1]').click();
  await cards([3,5]); await action('返回筛选').click();
  assert.equal(await input.inputValue(),'首甲'); await cards([3]);
  assert.ok((await settings.getByRole('button',{name:/差异类型$/}).textContent()).includes('仅替换'));
  await action('清空查找').click(); assert.equal(await input.inputValue(),'');
  assert.ok((await settings.getByRole('button',{name:/查找哪一侧$/}).textContent()).includes('当前正文'));
  await cards([1,3]); assert.equal(await card(1).getByRole('checkbox').isChecked(),false);
  await preview(expected);
  if(process.env.TALEWICK_SCREENSHOT) await page.screenshot({path:process.env.TALEWICK_SCREENSHOT,fullPage:true});
  await action('确认恢复并保存').click(); await host.waitFor({state:'hidden'});
  await page.waitForFunction(key => JSON.parse(localStorage.getItem(key)).projects[0].versions.length===4,storageKey); await settle(page);
  const saved=(await state(page)).projects[0],before=saved.versions[2],after=saved.versions[3];
  assert.equal(before.label,'恢复片段前的稿件'); assert.equal(after.label,'恢复片段后的稿件');
  assert.deepEqual(before.chapters,chapters); assert.deepEqual(after.chapters,expected);
  assert.equal(before.title,original.title); assert.equal(after.title,original.title);
  assert.equal(before.date,after.date); assert.equal(after.date,saved.updatedAt);
  assert.equal(new Set(saved.versions.map(v=>v.id)).size,4);
  assert.deepEqual(saved,{...original,chapters:expected,versions:[...original.versions,before,after],selectedChapter:1,docMode:'read',editorBaseline:null,editorVersionId:null,editorVersionCompare:false,updatedAt:after.date});
  const persisted=await storage(page);
  assert.deepEqual(JSON.parse(persisted[storageKey]),{...JSON.parse(baseline[storageKey]),projects:[saved]});
  for(const key of new Set([...Object.keys(baseline),...Object.keys(persisted)])) if(key!==storageKey) assert.equal(persisted[key],baseline[key]);
  await page.reload(); await prose.waitFor(); await settle(page);
  assert.deepEqual((await state(page)).projects[0],saved); assert.equal(await prose.textContent(),expected[1].body);
  await openHistory(page,before); assert.deepEqual(await host.locator('p.font-story').allTextContents(),chapters.map(ch=>ch.body));
  await pick(page,source); assert.deepEqual(await host.locator('p.font-story').allTextContents(),source.chapters.map(ch=>ch.body));
}

const width = Number(process.env.TALEWICK_VIEWPORT_WIDTH || 1512);
assert.ok(Number.isInteger(width) && width >= 320, 'TALEWICK_VIEWPORT_WIDTH must be an integer >= 320');
const height = Number(process.env.TALEWICK_VIEWPORT_HEIGHT || 982);
assert.ok(Number.isInteger(height) && height >= 480, 'TALEWICK_VIEWPORT_HEIGHT must be an integer >= 480');
const runsDir = await mkdtemp(path.join(tmpdir(), 'talewick-fragment-find-'));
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
  console.log(`PASS fragment find (${width}x${height})`);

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
