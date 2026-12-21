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
const storageKey = 'talewick.boardui.gui.v1', date = '2026-12-18T01:02:03.456Z';
const chapter = (id, title, body) => ({id, title, body});
const chapters = [
  chapter('b', '同名章', '起乙末\n未变己中间\n次甲末\nB续写保留\n'),
  chapter('a', '同名章', '首甲尾\r\nA续写保留  e\u0301 🌙'),
  chapter('c', '仅改名当前', 'ONLY_RENAMED_UNCHANGED_BODY'),
  chapter('new', '当前新增章', 'CURRENT_ONLY_MUST_SURVIVE'),
];
const source = {id: 'source', label: '恢复片段合成来源', title: '历史书名不覆盖', date, chapters: [
  chapter('a', '历史A章名', '首丁尾\r\n'),
  chapter('b', '历史B章名', '起己末\n未变己中间\n次己末\n'),
  chapter('c', '仅改名历史', 'ONLY_RENAMED_UNCHANGED_BODY'),
  chapter('missing', '已移出当前的章', 'HISTORICAL_MISSING_MUST_NOT_RETURN'),
]};
const otherHistory = {id: 'other-history', label: '另一历史来源', date,
  chapters: [chapters[2], {...chapters[1], title: '不同旧名', body: '另一历史A正文'}, chapters[0], source.chapters[3]]};
// Handwritten oracle: only A first change is restored; B and both continuations survive.
const expected = [chapters[0],
  {...chapters[1], body: '首丁尾\r\nA续写保留  e\u0301 🌙'},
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
  const prose=page.getByTestId('manuscript-prose').filter({visible:true}); await prose.waitFor();
  await page.waitForFunction(key=>JSON.parse(localStorage.getItem(key)).projects[0].messages[0]?.turnStatus==='interrupted',storageKey);
  await settle(page); const baseline=await storage(page),original=(await state(page)).projects[0];
  const unchanged=async()=>{await settle(page);assert.deepEqual(await storage(page),baseline);};
  const host=page.getByRole('dialog');
  await openHistory(page); await host.getByRole('button',{name:'对比版本',exact:true}).click();
  const comparison=host.getByRole('region',{name:'存稿对比',exact:true});
  const bodyInput=comparison.getByRole('textbox',{name:'按正文筛选差异',exact:true});
  const titleInput=comparison.getByRole('textbox',{name:'按章名筛选差异',exact:true});
  const rows=comparison.locator('.tw-manuscript-history-change');
  const restore=page.getByRole('dialog',{name:'恢复正文片段',exact:true});
  const settings=restore.getByRole('region',{name:'正文片段恢复选择',exact:true});
  const reading=restore.getByRole('region',{name:'恢复后全文预览',exact:true});
  const choose=async(scope,label,name)=>{
    await scope.getByRole('button',{name:new RegExp(label+'$')}).click();
    const list=page.getByRole('listbox');
    await list.getByRole('option',{name,exact:typeof name==='string'}).click();await list.waitFor({state:'hidden'});
  };
  const assertA=async()=>{
    assert.equal(await rows.count(),1);
    assert.match(await rows.locator('h4.font-story').getAttribute('aria-label'),/当前稿件第 2 章/);
  };
  const mark=async(side,text)=>assert.deepEqual(await comparison.locator(`mark[data-comparison-hit="${side}"]`).allTextContents(),[text]);
  const assertDefaults=async()=>{
    assert.equal(await bodyInput.inputValue(),'');assert.equal(await titleInput.inputValue(),'');
    assert.ok((await comparison.getByRole('button',{name:/查找正文范围$/}).textContent()).includes('两侧正文'));
    assert.ok((await comparison.getByRole('button',{name:/变化类型$/}).textContent()).includes('全部变化'));
  };
  // Reordered chapters with the same title. Pick the second changed occurrence on the saved side and
  // exercise widening, hidden selections and return without changing any manuscript.
  await bodyInput.fill('己');
  const scan = comparison.getByRole('region',{name:'跨章核对',exact:true});
  const result = comparison.getByRole('region',{name:'本章核对结果',exact:true});
  const control = name => scan.getByRole('button',{name,exact:true});
  await control('核对各章改动').click();
  const firstSaved = result.getByRole('button',{name:'定位存稿首处改动',exact:true});
  await firstSaved.waitFor();
  assert.match(await result.textContent(), /存稿有 2 处/);
  assert.match(await result.textContent(), /当前稿有 0 处/);
  assert.equal(await result.getByRole('button',{name:'定位当前稿首处改动'}).count(),0);
  await firstSaved.click();
  await settings.waitFor();
  assert.match(await settings.textContent(),/存稿第 1 次命中/);
  assert.deepEqual(await settings.locator('[data-fragment-text]').allTextContents(), ['乙','己']);
  assert.equal(await settings.getByRole('checkbox').isChecked(),false);
  await restore.getByRole('button',{name:'取消恢复',exact:true}).click();
  await firstSaved.waitFor();
  await page.waitForFunction(() => document.activeElement?.textContent === '定位存稿首处改动');
  await unchanged();
  await choose(comparison,'查找正文范围','目标正文');
  assert.equal(await result.count(),0);
  await control('核对各章改动').click();
  await result.getByText('仅上下文 · 命中未涉及改动').waitFor();
  assert.equal(await control('只看命中改动的章节').isDisabled(),true);
  await choose(comparison,'查找正文范围','两侧正文');
  assert.equal(await result.count(),0);
  const savedHits = rows.locator('section').filter({has: page.locator('mark[data-comparison-hit="before"]')});
  const locate = savedHits.getByRole('button', {name:'定位这次命中', exact:true});
  const currentHits = rows.locator('section').filter({has: page.locator('mark[data-comparison-hit="after"]')});
  const changed = side => side.getByRole('button',{name:'只看有改动的命中',exact:true});
  await changed(currentHits).click();
  assert.match(await currentHits.textContent(), /没有涉及改动的命中/);
  assert.equal(await changed(currentHits).getAttribute('aria-pressed'), 'false');
  await changed(savedHits).click();
  await savedHits.getByRole('button',{name:'下一处命中', exact:true}).click();
  assert.match(await savedHits.textContent(), /第 3 \/ 3 处命中/);
  assert.match(await currentHits.textContent(), /第 1 \/ 1 处命中/);
  await locate.click();
  await settings.waitFor();
  const cards = settings.getByRole('article');
  const indices = () => cards.evaluateAll(items => items.map(el => el.dataset.fragmentIndex));
  const action = name => restore.getByRole('button', {name, exact:true}).click();
  assert.deepEqual(await indices(), ['1']);
  assert.deepEqual(await cards.locator('[data-fragment-text]').allTextContents(), ['甲','己']);
  assert.deepEqual(await cards.locator('mark[data-fragment-hit="saved"]').allTextContents(), ['己']);
  assert.equal(await restore.getByRole('button',{name:'下一处有改动的命中'}).isDisabled(), true);
  await action('上一处有改动的命中');
  assert.deepEqual(await indices(), ['0']);
  await action('下一处有改动的命中');
  assert.deepEqual(await indices(), ['1']);
  await action('查看本章同词差异');
  assert.equal(await restore.getByRole('button',{name:'上一处有改动的命中'}).count(), 0);
  assert.deepEqual(await indices(), ['0','1']);
  await action('全选筛选结果');
  await action('只看这次命中');
  await action('清空筛选结果');
  assert.deepEqual(await indices(), ['1']);
  assert.equal(await cards.getByRole('checkbox').isChecked(), false);
  await action('只看已选');
  assert.equal(await restore.getByRole('button',{name:'上一处有改动的命中'}).count(), 0);
  assert.deepEqual(await indices(), ['0']);
  await action('返回筛选');
  await action('预览恢复后全文');
  assert.equal(await reading.locator('p.font-story').first().textContent(), '起己末\n未变己中间\n次甲末\nB续写保留\n');
  await action('返回选择');
  await action('清空查找');
  assert.equal(await settings.getByRole('region',{name:'命中定位'}).count(), 0);
  await action('取消恢复');
  await savedHits.getByText('第 3 / 3 处命中').waitFor();
  await savedHits.getByRole('button',{name:'显示全部命中',exact:true}).click();
  await savedHits.getByText('第 3 / 3 处命中').waitFor();
  await savedHits.getByRole('button',{name:'上一处命中',exact:true}).click();
  await savedHits.getByText('第 2 / 3 处命中').waitFor();
  await unchanged();
  await bodyInput.fill('首甲');await assertA();await mark('after','首甲');
  if (process.env.TALEWICK_SCREENSHOT) {
    await comparison.locator('mark[data-comparison-hit]').evaluate(el => el.scrollIntoView({block:'end'}));
    await page.screenshot({path: process.env.TALEWICK_SCREENSHOT.replace(/\.png$/, '-hit.png')});
  }
  await choose(comparison,'查找正文范围','来源正文');assert.equal(await rows.count(),0);
  await choose(comparison,'查找正文范围','目标正文');await assertA();
  await titleInput.fill('历史B章名');assert.equal(await rows.count(),0);
  await titleInput.fill('历史A章名');await assertA();
  await choose(comparison,'变化类型',/^新增章节（/);assert.equal(await rows.count(),0);
  await choose(comparison,'变化类型',/^正文修改（/);await assertA();
  await bodyInput.fill('首丁');assert.equal(await rows.count(),0);
  await choose(comparison,'查找正文范围','来源正文');await assertA();await mark('before','首丁');
  await choose(comparison,'查找正文范围','两侧正文');await assertA();await mark('before','首丁');
  await comparison.getByRole('button',{name:'清空正文查找',exact:true}).click();
  assert.equal(await bodyInput.inputValue(),'');assert.equal(await titleInput.inputValue(),'历史A章名');
  assert.ok((await comparison.getByRole('button',{name:/查找正文范围$/}).textContent()).includes('两侧正文'));
  assert.ok((await comparison.getByRole('button',{name:/变化类型$/}).textContent()).includes('正文修改'));
  await assertA();
  await choose(comparison,'查找正文范围','来源正文');await bodyInput.fill('首丁');
  await comparison.getByRole('button',{name:'清除差异筛选',exact:true}).click();await assertDefaults();
  // Changing targets, then swapping historical sources, must remount query state.
  await bodyInput.fill('首甲');await titleInput.fill('同名章');
  await choose(comparison,'对比目标',otherHistory.label);await assertDefaults();
  await bodyInput.fill('另一历史A');await choose(comparison,'查找正文范围','目标正文');
  assert.equal(await comparison.getByRole('button',{name:'定位这次命中'}).count(), 0);
  assert.equal(await changed(comparison).count(), 0);
  assert.equal(await scan.count(), 0);
  await comparison.getByRole('button',{name:'交换对比方向',exact:true}).click();await assertDefaults();
  await host.getByRole('button',{name:'关闭窗口',exact:true}).click();await unchanged();
  await openHistory(page);await host.getByRole('button',{name:'对比版本',exact:true}).click();
  const trigger=comparison.getByRole('button',{name:'恢复本章片段',exact:true});
  const prepare=async(text,side)=>{
    await choose(comparison,'变化类型',/^正文修改（/);await titleInput.fill('历史A章名');
    await choose(comparison,'查找正文范围',side);await bodyInput.fill(text);await assertA();
  };
  const enter=async(text,fragmentSide)=>{
    await trigger.click();await settings.waitFor();
    assert.match(await settings.textContent(),/仅恢复当前第 2 章/);
    assert.equal(await settings.getByRole('textbox',{name:'查找差异文字',exact:true}).inputValue(),text);
    assert.ok((await settings.getByRole('button',{name:/查找哪一侧$/}).textContent()).includes(fragmentSide));
    assert.equal(await settings.getByRole('button',{name:/按当前章筛选$/}).count(),0);
    const boxes = settings.getByRole('checkbox');
    assert.equal(await boxes.count(), text ? 1 : 2);
    for (const box of await boxes.all()) assert.equal(await box.isChecked(), false, 'carried query never auto-selects a change');
    assert.equal(await restore.getByRole('button',{name:'预览恢复后全文',exact:true}).isDisabled(),true);
  };
  const preview=async()=>{
    await settings.getByRole('checkbox').locator('xpath=ancestor::label[1]').click();
    await restore.getByRole('button',{name:'预览恢复后全文',exact:true}).click();await reading.waitFor();
    assert.deepEqual(await reading.locator('h4.font-story').allTextContents(),expected.map(ch=>ch.title));
    assert.deepEqual(await reading.locator('p.font-story').allTextContents(),expected.map(ch=>ch.body));
    assert.equal(await restore.evaluate(el=>el.scrollWidth<=el.clientWidth+1 && document.documentElement.scrollWidth<=innerWidth+1),true);
    await unchanged();
  };
  const cancel=async(text,side)=>{
    await restore.getByRole('button',{name:'取消恢复',exact:true}).click();await settings.waitFor({state:'hidden'});await comparison.waitFor();
    assert.equal(await bodyInput.inputValue(),text);assert.equal(await titleInput.inputValue(),'历史A章名');
    assert.ok((await comparison.getByRole('button',{name:/查找正文范围$/}).textContent()).includes(side));
    assert.ok((await comparison.getByRole('button',{name:/变化类型$/}).textContent()).includes('正文修改'));
    for(let i=0;i<25 && !await trigger.evaluate(el=>document.activeElement===el);i++)await page.waitForTimeout(50);
    assert.equal(await trigger.evaluate(el=>{
      if(document.activeElement!==el)return false;const r=el.getBoundingClientRect();
      return [r.top + 2, r.top + r.height / 2, r.bottom - 2].every(y => {
        const hit = document.elementFromPoint(r.left + r.width / 2, y);
        return hit === el || el.contains(hit);
      });
    }),true,'cancel restores visible original trigger focus');
    await assertA();await unchanged();
  };
  for (const [side, fragmentSide] of [['来源正文','存稿正文'], ['目标正文','当前正文'], ['两侧正文','两侧正文']]) {
    await prepare(side === '来源正文' ? '首丁' : '首甲', side);
    await comparison.getByRole('button',{name:'清空正文查找',exact:true}).click();
    await enter('', fragmentSide);
    await cancel('', side);
  }
  await prepare('首丁','来源正文');await enter('首丁','存稿正文');await preview();await cancel('首丁','来源正文');
  await prepare('首甲','两侧正文');await enter('首甲','两侧正文');
  await cancel('首甲','两侧正文');
  await prepare('首甲','目标正文');await enter('首甲','当前正文');await preview();
  if(process.env.TALEWICK_SCREENSHOT)await page.screenshot({path:process.env.TALEWICK_SCREENSHOT,fullPage:true});
  await restore.getByRole('button',{name:'确认恢复并保存',exact:true}).click();await host.waitFor({state:'hidden'});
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
const runsDir = await mkdtemp(path.join(tmpdir(), 'talewick-comparison-find-'));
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
  console.log(`PASS comparison find (${width}x${height})`);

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
