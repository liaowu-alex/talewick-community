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
const storageKey = 'talewick.boardui.gui.v1', date = '2026-12-19T01:02:03.456Z';
const chapter = (id, title, body) => ({id, title, body});
const chapters = [
  chapter('b', '同名章', '起乙末\n次甲末\nB续写保留\n'),
  chapter('a', '同名章', '未改甲位置。\r\n待改甲位置。\r\n另改甲位置。\r\n续写保留  e\u0301 🌙'),
  chapter('c', '仅改名当前', 'ONLY_RENAMED_UNCHANGED_BODY'),
  chapter('new', '当前新增章', 'CURRENT_ONLY_MUST_SURVIVE'),
];
const source = {id: 'source', label: '恢复片段合成来源', title: '历史书名不覆盖', date, chapters: [
  chapter('a', '历史A章名', '未改甲位置。\r\n待改丁位置。\r\n另改乙位置。\r\n续写保留  e\u0301 🌙'),
  chapter('b', '历史B章名', '起己末\n次己末\n'),
  chapter('c', '仅改名历史', 'ONLY_RENAMED_UNCHANGED_BODY'),
  chapter('missing', '已移出当前的章', 'HISTORICAL_MISSING_MUST_NOT_RETURN'),
]};
const otherHistory = {id: 'other-history', label: '另一历史来源', date,
  chapters: [chapters[2], {...chapters[1], title: '不同旧名', body: '另一历史A正文'}, chapters[0], source.chapters[3]]};
// Literal oracle: restore only the second occurrence; the third same-word change stays current.
const expected = [chapters[0],
  {...chapters[1], body: '未改甲位置。\r\n待改丁位置。\r\n另改甲位置。\r\n续写保留  e\u0301 🌙'},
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
  const prose=page.getByTestId('manuscript-prose').filter({visible:true});await prose.waitFor();
  await page.waitForFunction(key=>JSON.parse(localStorage.getItem(key)).projects[0].messages[0]?.turnStatus==='interrupted',storageKey);
  await settle(page);const baseline=await storage(page),original=(await state(page)).projects[0];
  const unchanged=async()=>{await settle(page);assert.deepEqual(await storage(page),baseline);};
  const host=page.getByRole('dialog');
  await openHistory(page);await host.getByRole('button',{name:'对比版本',exact:true}).click();
  const comparison=host.getByRole('region',{name:'存稿对比',exact:true});
  const bodyInput=comparison.getByRole('textbox',{name:'按正文筛选差异',exact:true});
  const titleInput=comparison.getByRole('textbox',{name:'按章名筛选差异',exact:true});
  await titleInput.fill('历史A章名');await bodyInput.fill('甲');
  await comparison.getByRole('button',{name:/查找正文范围$/}).click();
  const list=page.getByRole('listbox');await list.getByRole('option',{name:'目标正文',exact:true}).click();await list.waitFor({state:'hidden'});
  assert.equal(await comparison.locator('.tw-manuscript-history-change').count(),1);
  // Scope controls to the actual target-side excerpt, not another side or chapter.
  const mark=comparison.locator('mark[data-comparison-hit="after"]');
  const excerpt=mark.locator('xpath=ancestor::section[1]');
  const locate=excerpt.getByRole('button',{name:'定位这次命中',exact:true});
  const restore=page.getByRole('dialog',{name:'恢复正文片段',exact:true});
  const settings=restore.getByRole('region',{name:'正文片段恢复选择',exact:true});
  const reading=restore.getByRole('region',{name:'恢复后全文预览',exact:true});
  const action=name=>restore.getByRole('button',{name,exact:true});
  const prefixOf=locator=>locator.evaluate(el=>{const range=document.createRange();range.setStart(el.parentElement,0);range.setEndBefore(el);return range.toString();});
  const assertCursor=async(number,prefix)=>{
    assert.equal(await mark.textContent(),'甲');
    assert.match(await excerpt.getByRole('status').textContent(),new RegExp(`第 ${number} / 3 处命中`));
    assert.ok((await prefixOf(mark)).endsWith(prefix),'excerpt keeps the requested occurrence, not the first same word');
  };
  const assertIncoming=async()=>{
    assert.match(await settings.textContent(),/仅恢复当前第 2 章/);
    assert.equal(await settings.getByRole('textbox',{name:'查找差异文字',exact:true}).inputValue(),'甲');
    assert.ok((await settings.getByRole('button',{name:/查找哪一侧$/}).textContent()).includes('当前正文'));
  };
  const cancel=async(number,prefix)=>{
    await action('取消恢复').click();await settings.waitFor({state:'hidden'});await comparison.waitFor();
    await assertCursor(number,prefix);
    assert.equal(await bodyInput.inputValue(),'甲');assert.equal(await titleInput.inputValue(),'历史A章名');
    assert.ok((await comparison.getByRole('button',{name:/查找正文范围$/}).textContent()).includes('目标正文'));
    for(let i=0;i<25 && !await locate.evaluate(el=>document.activeElement===el);i++)await page.waitForTimeout(50);
    assert.equal(await locate.evaluate(el=>{
      if(document.activeElement!==el)return false;
      const r=el.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
      if(r.top<0 || r.bottom>innerHeight || !(hit===el || el.contains(hit)))return false;
      for(let parent=el.parentElement;parent;parent=parent.parentElement){
        const clip=parent.getBoundingClientRect();
        if(/(auto|scroll|hidden|clip)/.test(getComputedStyle(parent).overflowY) && (r.top<clip.top-1 || r.bottom>clip.bottom+1))return false;
      }
      return true;
    }),true,'cancel restores the original occurrence button focus without clipping');
    await unchanged();
  };
  await assertCursor(1,'未改');assert.equal(await excerpt.getByRole('button',{name:'上一处命中',exact:true}).isDisabled(),true);
  await locate.click();await settings.waitFor();await assertIncoming();
  assert.match(await settings.textContent(),/这次命中不涉及改动/);
  assert.equal(await settings.getByRole('article').count(),0);
  assert.equal(await settings.getByRole('checkbox').count(),0);
  assert.equal(await action('预览恢复后全文').isDisabled(),true);
  const type = settings.getByRole('button',{name:/差异类型$/});
  await type.click();
  await list.getByRole('option',{name:'仅删除',exact:true}).click();
  await list.waitFor({state:'hidden'});
  await action('下一处有改动的命中').click();
  assert.match(await type.textContent(), /全部类型/);
  assert.deepEqual(await settings.locator('[data-fragment-text]').allTextContents(),['甲','丁']);
  await settings.getByRole('textbox',{name:'查找差异文字',exact:true}).fill('待改');
  assert.equal(await action('下一处有改动的命中').count(),0);
  await unchanged();await cancel(1,'未改');
  await excerpt.getByRole('button',{name:'下一处命中',exact:true}).click();await assertCursor(2,'待改');
  const checkSecond=async()=>{
    await locate.click();await settings.waitFor();await assertIncoming();
    assert.deepEqual(await settings.getByRole('article').evaluateAll(nodes=>nodes.map(el=>el.getAttribute('aria-label'))),['第 1 处正文差异']);
    assert.deepEqual(await settings.locator('[data-fragment-text]').allTextContents(),['甲','丁']);
    const hit=settings.locator('mark[data-fragment-hit="current"]');assert.equal(await hit.count(),1);
    assert.equal(await hit.textContent(),'甲');assert.ok((await prefixOf(hit)).endsWith('待改'));
    assert.equal(await settings.getByRole('checkbox').isChecked(),false);
    assert.equal(await action('预览恢复后全文').isDisabled(),true);
  };
  const preview=async()=>{
    await settings.getByRole('checkbox').locator('xpath=ancestor::label[1]').click();
    await action('预览恢复后全文').click();await reading.waitFor();
    assert.deepEqual(await reading.locator('h4.font-story').allTextContents(),expected.map(ch=>ch.title));
    assert.deepEqual(await reading.locator('p.font-story').allTextContents(),expected.map(ch=>ch.body));
    assert.equal(await restore.evaluate(el=>el.scrollWidth<=el.clientWidth+1 && document.documentElement.scrollWidth<=innerWidth+1),true);
    await unchanged();
  };
  await checkSecond();await preview();await cancel(2,'待改');
  // Re-entering the same cursor starts unselected again, then explicitly commit it.
  await checkSecond();await preview();
  if(process.env.TALEWICK_SCREENSHOT)await page.screenshot({path:process.env.TALEWICK_SCREENSHOT,fullPage:true});
  await action('确认恢复并保存').click();await host.waitFor({state:'hidden'});
  await page.waitForFunction(key=>JSON.parse(localStorage.getItem(key)).projects[0].versions.length===4,storageKey);await settle(page);
  const saved=(await state(page)).projects[0],before=saved.versions[2],after=saved.versions[3];
  assert.equal(before.label,'恢复片段前的稿件');assert.equal(after.label,'恢复片段后的稿件');
  assert.deepEqual(before.chapters,chapters);assert.deepEqual(after.chapters,expected);
  assert.equal(before.title,original.title);assert.equal(after.title,original.title);
  assert.equal(before.date,after.date);assert.equal(after.date,saved.updatedAt);
  assert.equal(new Set(saved.versions.map(v=>v.id)).size,4);
  assert.deepEqual(saved,{...original,chapters:expected,versions:[...original.versions,before,after],selectedChapter:1,docMode:'read',editorBaseline:null,editorVersionId:null,editorVersionCompare:false,updatedAt:after.date});
  const persisted=await storage(page);
  assert.deepEqual(JSON.parse(persisted[storageKey]),{...JSON.parse(baseline[storageKey]),projects:[saved]});
  for(const key of new Set([...Object.keys(baseline),...Object.keys(persisted)]))if(key!==storageKey)assert.equal(persisted[key],baseline[key]);
  await page.reload();await prose.waitFor();await settle(page);
  assert.deepEqual((await state(page)).projects[0],saved);assert.equal(await prose.textContent(),expected[1].body);
  await openHistory(page,before);assert.deepEqual(await host.locator('p.font-story').allTextContents(),chapters.map(ch=>ch.body));
  await pick(page,source);assert.deepEqual(await host.locator('p.font-story').allTextContents(),source.chapters.map(ch=>ch.body));
}

const width = Number(process.env.TALEWICK_VIEWPORT_WIDTH || 1512);
assert.ok(Number.isInteger(width) && width >= 320, 'TALEWICK_VIEWPORT_WIDTH must be an integer >= 320');
const height = Number(process.env.TALEWICK_VIEWPORT_HEIGHT || 982);
assert.ok(Number.isInteger(height) && height >= 480, 'TALEWICK_VIEWPORT_HEIGHT must be an integer >= 480');
const runsDir = await mkdtemp(path.join(tmpdir(), 'talewick-occurrence-'));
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
  console.log(`PASS occurrence (${width}x${height})`);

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
