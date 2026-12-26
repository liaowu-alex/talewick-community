/** Isolated real-component lifecycle checks. Layout acceptance lives in comparison-navigation-browser.mjs. */
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {fileURLToPath, pathToFileURL} from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const bundled = await build({
  stdin: {resolveDir: root, loader: 'tsx', contents: `
    import {useState} from 'react';
    import {createRoot} from 'react-dom/client';
    import {VersionComparison} from './src/features/VersionComparison.tsx';
    const longText = '甲甲甲甲' + '合成原文内容。'.repeat(220);
    const initial = [
      {id:'a',title:'同名章',body:'旧开头' + longText},
      {id:'b',title:'同名章',body:'旧短句'},
      {id:'c',title:'原章名',body:'未修改正文'},
    ];
    const changed = [
      {...initial[0],body:'新开头' + longText},
      {...initial[1],body:'新短句'},
      {...initial[2],title:'新章名'},
    ];
    function Harness() {
      const [after,setAfter] = useState(changed);
      const [label,setLabel] = useState('合成来源');
      const [restorable,setRestorable] = useState(true);
      const [calls,setCalls] = useState<string[]>([]);
      const [many,setMany] = useState(false);
      const extra = many ? Array.from({length:24},(_,i)=>({id:'multi-'+i,title:'合成测试',body:'旧位置'+i})) : [];
      const [renders,setRenders] = useState(0);
      return <>
        <button onClick={() => setMany(true)}>加入多章</button>
        <button onClick={() => setRenders(x=>x+1)}>无内容变化重渲染</button>
        <button onClick={() => setAfter(items=>items.map((x,i)=>i===0?{...x,body:'替换后的新开头'+longText}:x))}>同身份替换正文</button>
        <button onClick={() => setAfter(items=>items.map((x,i)=>i===0?{...x,title:x.title==="同身份新章名"?"再次更名":"同身份新章名"}:x))}>同身份替换章名</button>
        <button onClick={() => setLabel('替换来源标签')}>替换来源标签</button>
        <button onClick={() => setAfter(items=>items.map((x,i)=>i===0?{...x,body:'大'.repeat(500001)}:x))}>超限正文</button>
        <button onClick={() => setRestorable(true)}>恢复权限</button>
        <button onClick={() => setRestorable(false)}>撤去恢复权限</button>
        <output aria-label="合成恢复调用">{JSON.stringify(calls)}</output>
        <output aria-label="重渲染次数">{renders}</output>
        <VersionComparison previous={{id:'unchanged-version',label:'合成存稿',date:'2026-12-04',title:'书名',chapters:initial.concat(extra).map(x=>({...x}))}}
          current={after.concat(extra.map(x=>({...x,body:'新'+x.body.slice(1)}))).map(x=>({...x}))} currentTitle="书名" beforeLabel={label} afterLabel="合成目标"
          onRestoreFragments={restorable ? id=>setCalls(items=>[...items,id]) : undefined}
          onRestoreChapter={restorable ? id=>setCalls(items=>[...items,id]) : undefined}/>
      </>;
    }
    createRoot(document.getElementById('root')!).render(<Harness/>);
  `},
  alias: {'@': path.join(root, 'src')}, loader: {'.css': 'empty'}, jsx: 'automatic',
  bundle: true, platform: 'browser', format: 'iife', write: false,
});
const playwright = process.env.TALEWICK_PLAYWRIGHT_MODULE
  ? await import(pathToFileURL(path.resolve(process.env.TALEWICK_PLAYWRIGHT_MODULE))) : await import('playwright');
let ownedBrowser, browser, context;
try {
  ownedBrowser = await playwright.chromium.launchServer({headless:true, executablePath:process.env.TALEWICK_BROWSER_EXECUTABLE || undefined});
  browser = await playwright.chromium.connect(ownedBrowser.wsEndpoint());
  context = await browser.newContext();
  const requests = [], errors = [];
  await context.route('**/*', route => {requests.push(route.request().url()); return route.abort();});
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror', error => errors.push(error.message));
  await page.setContent('<!doctype html><html><head><meta charset="utf-8"></head><body><div id="root"></div></body></html>');
  await page.addScriptTag({content: bundled.outputFiles[0].text});
  const query = page.getByRole('textbox', {name:'按章名筛选差异', exact:true});
  const changes = page.locator('.tw-manuscript-history-change');
  const calls = page.getByLabel('合成恢复调用', {exact:true});
  const body = page.getByRole('textbox', {name:'按正文筛选差异', exact:true});
  await query.waitFor();
  assert.equal(await changes.count(), 3);
  await body.fill('甲甲');
  assert.equal(await changes.count(), 1);
  const before = changes.getByRole('region', {name:'合成来源正文命中', exact:true});
  const after = changes.getByRole('region', {name:'合成目标正文命中', exact:true});
  const next = before.getByRole('button', {name:'下一处命中'});
  const back = before.getByRole('button', {name:'上一处命中'});
  const prefix = side => side.locator('mark').evaluate(el => el.previousSibling.textContent);
  assert.ok(await back.isDisabled());
  assert.equal(await prefix(before), '旧开头');
  await next.click(); await next.click();
  assert.ok(await next.isDisabled());
  assert.equal(await prefix(before), '旧开头甲甲');
  assert.equal(await prefix(after), '新开头', 'opposite side has its own cursor');
  const filter = before.getByRole('button',{name:'只看有改动的命中',exact:true});
  await filter.click();
  assert.match(await before.textContent(), /没有涉及改动的命中/);
  assert.equal(await prefix(before), '旧开头甲甲');
  await back.click();
  assert.equal(await prefix(before), '旧开头甲');
  assert.equal(await page.locator('details[open]').count(), 0);
  const pasteMultiline = () => body.evaluate(input => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', '首\n尾');
    if (input.dispatchEvent(new ClipboardEvent('paste', {clipboardData, bubbles:true, cancelable:true}))) {
      throw new Error('multiline paste must be rejected');
    }
  });
  await pasteMultiline();
  await page.getByRole('alert').filter({hasText:'此次粘贴'}).waitFor();
  assert.equal(await body.inputValue(), '甲甲');
  assert.equal(await prefix(before), '旧开头甲');
  await body.fill('甲'.repeat(201));
  await page.getByRole('alert').filter({hasText:'200'}).waitFor();
  assert.equal(await changes.count(), 0);
  assert.ok(await page.getByRole('button', {name:'定位此项'}).isDisabled());
  await page.getByRole('button', {name:'清除差异筛选'}).click();
  assert.equal(await body.inputValue(), '');
  assert.equal(await changes.count(), 3);
  await pasteMultiline();
  await page.getByRole('alert').filter({hasText:'此次粘贴'}).waitFor();
  await page.getByRole('button', {name:'清除差异筛选'}).click();
  assert.equal(await page.getByRole('alert').count(), 0, 'reset also clears a paste error on an already empty query');
  const disclosure = page.getByText('查看整章正文差异', {exact:true});
  await disclosure.click();
  await changes.first().getByRole('region', {name:'合成来源正文',exact:true}).waitFor();
  await query.fill('同名章');
  await page.waitForFunction(() => document.querySelectorAll('.tw-manuscript-history-change').length === 2);
  await body.fill('合成原文');
  await next.click();
  assert.match(await before.textContent(), /第 2 \/ 220 处命中/);
  await disclosure.click();
  await changes.first().getByRole('region', {name:'合成来源正文',exact:true}).waitFor();
  await page.getByRole('button', {name:'无内容变化重渲染',exact:true}).click();
  assert.equal(await query.inputValue(), '同名章', 'equivalent source content must preserve a reading session');
  assert.equal(await page.locator('details[open]').count(), 1);
  assert.match(await before.textContent(), /第 2 \/ 220 处命中/, 'same content keeps the excerpt cursor');
  await page.getByRole('button', {name:'同身份替换正文',exact:true}).click();
  await page.waitForFunction(() => document.querySelectorAll('.tw-manuscript-history-change').length === 3);
  assert.equal(await query.inputValue(), '', 'same IDs with changed source content must reset filters');
  assert.equal(await body.inputValue(), '');
  assert.equal(await page.locator('[data-comparison-hit]').count(), 0);
  assert.equal(await page.locator('details[open]').count(), 0, 'same-ID change cannot retain old expanded text');
  await page.getByText('查看整章正文差异', {exact:true}).click();
  const target = changes.first().getByRole('region', {name:'合成目标正文',exact:true});
  await target.waitFor();
  assert.ok((await target.textContent()).includes('替换后的新开头'));
  await query.fill('原章名');
  await page.waitForFunction(() => document.querySelectorAll('.tw-manuscript-history-change').length === 1);
  await page.getByRole('button', {name:'替换来源标签',exact:true}).click();
  await page.waitForFunction(() => document.querySelectorAll('.tw-manuscript-history-change').length === 3);
  assert.equal(await query.inputValue(), '');
  assert.equal(await page.locator('details[open]').count(), 0);
  assert.equal(await calls.textContent(), '[]', 'navigation and source updates never restore any chapter');
  await query.fill('原章名');
  await page.waitForFunction(() => document.querySelectorAll('.tw-manuscript-history-change').length === 1);
  await changes.getByRole('button', {name:'恢复本章',exact:true}).click();
  assert.equal(await calls.textContent(), '["c"]', 'filtered restore retains exact underlying chapter ID');
  await query.fill('');
  const renamed = changes.getByRole('region',{name:'替换来源标签正文命中',exact:true});
  const renamedFilter = renamed.getByRole('button',{name:'只看有改动的命中',exact:true});
  await body.fill('旧开头');
  const scan = page.getByRole('region',{name:'跨章核对',exact:true});
  const row = changes.getByRole('region',{name:'本章核对结果',exact:true});
  const btn = name => page.getByRole('button',{name,exact:true});
  const todo = page.getByRole('region',{name:'待处理章节清单',exact:true});
  const start = btn('核对各章改动');
  const only = btn('只看命中改动的章节');
  await start.click();
  await only.click();
  assert.equal(await row.count(),1);
  await renamedFilter.click();
  const reset = renamed.getByRole('button',{name:'显示全部命中',exact:true});
  await reset.waitFor();
  await page.getByRole('button', {name:'撤去恢复权限',exact:true}).click();
  assert.equal(await reset.count(),0);
  assert.equal(await renamedFilter.count(),0);
  assert.equal(await scan.count(),0);
  assert.equal(await todo.count(),0);
  assert.equal(await row.count(),0);
  await page.getByRole('button',{name:'恢复权限',exact:true}).click();
  await renamedFilter.waitFor();
  assert.equal(await row.count(),0);
  await start.waitFor();
  assert.equal(await reset.count(),0);
  await page.getByRole('button', {name:'撤去恢复权限',exact:true}).click();
  await body.fill('');
  assert.equal(await page.getByRole('button', {name:'恢复本章',exact:true}).count(), 0);
  let downloads = 0;
  page.on('download', () => downloads++);
  const exportButton = page.getByRole('button', {name:'导出对比报告',exact:true});
  const report = page.getByRole('region', {name:'对比报告导出预览',exact:true});
  await exportButton.click();
  await report.waitFor();
  assert.equal(downloads, 0, 'preparation cannot download');
  await page.evaluate(() => {
    window.originalObjectURL = URL.createObjectURL;
    URL.createObjectURL = () => {throw new Error('synthetic download failure');};
  });
  await report.getByRole('button', {name:'下载 HTML报告',exact:true}).click();
  await report.getByRole('alert').waitFor();
  assert.match(await report.getByRole('alert').textContent(), /未能/);
  assert.equal(downloads, 0);
  await page.evaluate(() => {URL.createObjectURL = window.originalObjectURL;delete window.originalObjectURL;});
  await report.getByRole('button', {name:'取消报告导出',exact:true}).click();
  await report.waitFor({state:'hidden'});
  await exportButton.click();
  await report.waitFor();
  await page.getByRole('button', {name:'同身份替换章名',exact:true}).click();
  await report.waitFor({state:'hidden'});
  assert.equal(downloads, 0, 'cancellation and source replacement never download stale reports');
  await page.getByRole('button',{name:'恢复权限',exact:true}).click();
  await page.getByRole('button',{name:'超限正文',exact:true}).click();
  await body.fill('甲甲');
  const renamedNext = renamed.getByRole('button',{name:'下一处命中',exact:true});
  await renamedNext.click();
  await renamedFilter.click();
  assert.match(await renamed.getByRole('alert').textContent(),/500000/);
  assert.equal(await prefix(renamed),'旧开头甲');
  await renamedNext.click();
  assert.equal(await prefix(renamed),'旧开头甲甲');
  assert.equal(await calls.textContent(), '["c"]');
  await start.click();
  await row.getByText(/核对失败.*500000/).waitFor();
  assert.match(await scan.textContent(),/失败 1 章/);
  assert.equal(await only.isDisabled(),true);
  await body.fill('未修改正文');
  assert.equal(await row.count(),0);
  await start.click();
  await row.getByText(/不适用/).waitFor();
  assert.equal(await only.isDisabled(),true);
  await btn('加入多章').click();
  await body.fill('旧');
  assert.equal(await changes.count(),26);
  // Stop time between batches so even a fast browser exercises the paused state.
  await page.clock.install({time:new Date('2026-01-01T00:00:00Z')});
  await page.clock.pauseAt(new Date('2026-01-01T00:00:01Z'));
  const press = locator => locator.evaluate(el => el.click());
  await press(start);
  await btn('暂停核对').waitFor();
  await page.clock.runFor(20);
  await press(btn('暂停核对'));
  // A preview never authorizes a later selection. Check state changes while
  // the browser clock is paused so no batch can race the assertions.
  const batchPreview = todo.getByRole('region',{name:'已选核对预览'});
  await press(btn('全选本页'));
  await press(btn('预览已选核对'));
  assert.equal(await batchPreview.count(),1);
  await press(btn('仅列未核对'));
  assert.equal(await batchPreview.count(),0);
  await press(btn('全部待处理'));
  await press(btn('预览已选核对'));
  await press(btn('取消本页'));
  assert.equal(await batchPreview.count(),0);
  assert.ok(await btn('预览已选核对').isDisabled());
  const progress = await scan.textContent();
  assert.match(progress,/核对已暂停/);
  await page.clock.runFor(400);
  assert.equal(await scan.textContent(),progress);
  assert.ok(await row.filter({hasText:'本章未核对'}).count()>0);
  if (await only.isEnabled()) {
    await press(only);
    assert.ok(await btn('继续核对').isDisabled());
    assert.equal(await row.filter({hasText:'本章未核对'}).count(),0);
    await press(btn('显示全部匹配章节'));
    assert.equal(await scan.textContent(),progress);
  }
  // Only one chapter is over the limit. A retry must not consume a pending slot
  // or turn the permanent error into a zero-match result.
  const failures = btn('只看失败章节');
  await press(btn('定位首个失败章节'));
  await page.clock.runFor(30);
  assert.equal(await changes.count(),1);
  assert.equal(await changes.locator('h4').evaluate(el=>el===document.activeElement),true);
  // A pending item outside the failed-only chapter view can be opened without changing the query.
  await press(btn('仅列未核对'));
  const pendingRow = row.filter({hasText:'本章未核对'});
  await press(todo.getByRole('button',{name:'定位本章',exact:true}).first());
  await page.clock.runFor(35);
  assert.equal(await changes.count(),26);
  assert.ok(await pendingRow.first().evaluate(el=>el===document.activeElement));
  assert.ok(await pendingRow.first().getByRole('button',{name:'上一处待处理'}).isDisabled());
  await press(btn('全部待处理'));
  await press(pendingRow.first().getByRole('button',{name:'上一处待处理'}));
  await page.clock.runFor(35);
  assert.ok(await row.first().evaluate(el=>el===document.activeElement));
  assert.equal(await body.inputValue(),'旧');
  assert.equal(await scan.textContent(),progress);
  await press(btn('定位首个失败章节'));
  await page.clock.runFor(35);
  const retry = btn('重试本章');
  await press(retry);
  await page.clock.runFor(40);
  assert.equal(await changes.count(),26);
  assert.match(await row.first().textContent(),/500000.*重试后仍失败.*已核对 2 次/);
  assert.equal(await row.filter({hasText:'含重试'}).count(),1);
  const counts = text => text.match(/已核对 \d+ \/ 26 章.*未核对 \d+ 章/)[0];
  assert.equal(counts(await scan.textContent()),counts(progress));
  const bulk = btn('重试全部失败章节');
  await press(bulk);
  await press(btn('停止重试'));
  await page.clock.runFor(100);
  assert.match(await scan.textContent(),/重试已停止/);
  assert.match(await row.first().textContent(),/已核对 2 次/);
  await press(btn('继续核对'));
  await page.clock.resume();
  await scan.getByText(/核对结束/).waitFor();
  assert.match(await scan.textContent(),/涉及改动 25 章.*失败 1 章/);
  assert.match(await row.first().textContent(),/已核对 2 次/);
  await failures.click();
  assert.equal(await changes.count(),1);
  await only.click();
  assert.equal(await changes.count(),25);
  assert.equal(await row.filter({hasText:'核对失败'}).count(),0);
  await btn('无内容变化重渲染').click();
  assert.equal(await changes.count(),25);
  await failures.click();
  await page.clock.pauseAt(new Date('2026-01-01T00:00:30Z'));
  await press(retry);
  await press(btn('清除核对'));
  await page.clock.runFor(100);
  assert.equal(await changes.count(),26);
  assert.equal(await row.count(),0);
  const prepareBatch = async()=>{
    await press(start);await press(btn('暂停核对'));
    assert.equal(await todo.getByRole('checkbox',{checked:true}).count(),0);
    await press(btn('全选筛选结果'));await press(btn('预览已选核对'));
    assert.equal(await batchPreview.count(),1);
  };
  const details=page.getByRole('region',{name:'最近批次明细',exact:true});
  const follow=page.getByRole('region',{name:'继续核对预览',exact:true});
  const pair=page.getByRole('region',{name:'两次批次对比',exact:true});
  const stopSecondBatch=async()=>{
    assert.equal(await pair.count(),0);
    await press(btn('预览继续核对'));await press(btn('确认继续核对'));
    await press(btn('停止已选核对'));
    assert.match(await pair.textContent(),/本次未执行 26 章/);
    await press(btn('展开批次对比'));await press(btn('本次未执行'));
    assert.equal(await pair.getByRole('listitem').count(),8);
  };
  for (const interrupt of ['清除核对','撤去恢复权限']) {
    await prepareBatch();
    await press(btn('确认核对已选'));
    await press(btn('停止已选核对'));
    assert.match(await details.textContent(),/已停止.*未执行 26 章/);
    await stopSecondBatch();
    await press(btn('预览继续核对'));
    assert.match(await follow.textContent(),/首次核对 26、重试 0/);
    if(interrupt==='撤去恢复权限'){
      await press(btn('确认继续核对'));
      assert.equal(await pair.count(),0);
    }
    await press(btn(interrupt));
    await page.clock.runFor(80);
    assert.equal(await details.count(),0);
    assert.equal(await follow.count(),0);
    assert.equal(await pair.count(),0);
    assert.equal(await row.count(),0);
    if(interrupt==='撤去恢复权限')await press(btn('恢复权限'));
    await prepareBatch();
    await press(btn('确认核对已选'));
    await press(btn(interrupt));
    await page.clock.runFor(400);
    assert.equal(await todo.count(),0);
    assert.equal(await row.count(),0);
    if(interrupt==='撤去恢复权限')await press(btn('恢复权限'));
  }
  await prepareBatch();
  await press(btn('确认核对已选'));
  await press(btn('停止已选核对'));
  await stopSecondBatch();
  await press(btn('预览已选核对'));
  assert.equal(await details.count(),1);
  await press(btn('预览继续核对'));
  assert.equal(await batchPreview.count(),0);
  assert.equal(await follow.count(),1);
  await press(btn('同身份替换章名'));
  assert.equal(await pair.count(),0);
  assert.equal(await follow.count(),0);
  assert.equal(await details.count(),0);
  await page.clock.runFor(400);
  assert.equal(await batchPreview.count(),0);
  assert.equal(await row.count(),0);
  await page.clock.resume();
  await body.fill('旧');
  await start.click();
  await query.fill('合成测试');
  await page.waitForTimeout(200);
  assert.equal(await row.count(),0);
  assert.match(await scan.textContent(),/已核对 0 \/ 24 章/);
  await start.click();
  await scan.getByText(/核对结束/).waitFor();
  await btn('同身份替换正文').click();
  assert.equal(await scan.count(),0);
  assert.equal(await todo.count(),0);
  assert.equal(await row.count(),0);
  assert.equal(await calls.textContent(), '["c"]');
  assert.deepEqual(requests, [], 'isolated lifecycle fixture makes no network requests');
  assert.deepEqual(errors, []);
  console.log('PASS chapter scan lifecycle: pause, resume, invalidation, permissions, limits and failure isolation');
  console.log('PASS comparison session: equivalent rerender preserves filters; same-ID text and label changes reset filters/expanded bodies; filtered restore passes exact ID; read-only removes restore; report preparation/cancel are inert, download failure explicit, same-ID source change discards prepared report');
} finally {
  await context?.close();
  await browser?.close();
  if (ownedBrowser) {
    const child = ownedBrowser.process();
    const releaseLogs = () => {child.stdout?.destroy(); child.stderr?.destroy();};
    child.once('exit', releaseLogs);
    if (child.exitCode !== null || child.signalCode !== null) releaseLogs();
    try {await ownedBrowser.close();} finally {child.removeListener('exit', releaseLogs);}
  }
}
