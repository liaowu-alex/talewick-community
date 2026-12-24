/** Isolated real VersionComparison; only the scan boundary injects synthetic failures.
 * Root executes. TALEWICK_PLAYWRIGHT_MODULE / TALEWICK_BROWSER_EXECUTABLE /
 * TALEWICK_VIEWPORT_WIDTH / TALEWICK_VIEWPORT_HEIGHT / TALEWICK_SCREENSHOT. */
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {fileURLToPath, pathToFileURL} from 'node:url';
import path from 'node:path';

const root=fileURLToPath(new URL('../',import.meta.url));
const realScan=path.join(root,'src/model/chapter-hit-scan.ts');
const bundled=await build({
  stdin:{resolveDir:root,loader:'tsx',contents:`
    import {useState} from 'react';
    import {createRoot} from 'react-dom/client';
    import {VersionComparison} from './src/features/VersionComparison.tsx';
    const ids=Array.from({length:24},(_,i)=>'batch-'+String(i+1).padStart(2,'0'));
    const current=ids.map((id,i)=>({id,title:'合成章'+String(i+1).padStart(2,'0'),body:'甲未改。甲待改。'}));
    const previous={id:'synthetic-source',label:'合成来源',date:'2026-12-23',title:'合成书名',
      chapters:current.map((ch,i)=>({...ch,title:i===23?'改名前':ch.title,body:i===23?ch.body:'甲未改。丁待改。'}))};
    window.__scanFixture=JSON.stringify({previous,current});
    window.__readScanFixture=()=>JSON.stringify({previous,current});
    function Harness(){
      const [calls,setCalls]=useState([]);
      return <><output aria-label="合成恢复调用">{JSON.stringify(calls)}</output>
        <VersionComparison previous={previous} current={current} currentTitle="合成书名"
          beforeLabel="合成来源" afterLabel="当前稿件"
          onRestoreFragments={(id,trigger,query,occurrence)=>setCalls(old=>[...old,{id,query,occurrence,
            trigger:trigger.textContent,connected:trigger.isConnected}])}/>
      </>;
    }
    createRoot(document.getElementById('root')).render(<Harness/>);
  `},
  plugins:[{name:'synthetic-scan-failures',setup(builder){
    builder.onResolve({filter:/chapter-hit-scan(?:\.ts)?$/},args=>
      args.namespace==='synthetic-scan'?{path:realScan}:{path:'chapter-hit-scan',namespace:'synthetic-scan'});
    builder.onLoad({filter:/.*/,namespace:'synthetic-scan'},()=>({loader:'js',resolveDir:root,contents:`
      import {scanChapterHits as real} from ${JSON.stringify(realScan)};
      export function scanChapterHits(entry,query){
        const actual=real(entry,query);
        const counts=window.__scanCounts ||= {};
        const attempt=counts[entry.id]=(counts[entry.id]||0)+1;
        const result=entry.id==='batch-02' || (Number(entry.id.slice(-2))<=8 && attempt===1)
          ? {status:'error',reason:'合成核对失败 '+entry.id+' #'+attempt} : actual;
        (window.__scanCalls ||= []).push({id:entry.id,attempt,actual:structuredClone(actual),result:structuredClone(result),query:{...query}});
        return result;
      }
    `}));
  }}],
  alias:{'@':path.join(root,'src')},loader:{'.css':'empty'},jsx:'automatic',
  bundle:true,platform:'browser',format:'iife',write:false,
});
const width=Number(process.env.TALEWICK_VIEWPORT_WIDTH||1512),height=Number(process.env.TALEWICK_VIEWPORT_HEIGHT||982);
assert.ok(Number.isInteger(width)&&width>=320);assert.ok(Number.isInteger(height)&&height>=480);
const playwright=process.env.TALEWICK_PLAYWRIGHT_MODULE
  ?await import(pathToFileURL(path.resolve(process.env.TALEWICK_PLAYWRIGHT_MODULE))):await import('playwright');
let ownedBrowser,browser,context;
try{
  ownedBrowser=await playwright.chromium.launchServer({headless:true,executablePath:process.env.TALEWICK_BROWSER_EXECUTABLE||undefined});
  browser=await playwright.chromium.connect(ownedBrowser.wsEndpoint());
  context=await browser.newContext({viewport:{width,height},reducedMotion:'reduce'});
  const requests=[],errors=[];
  await context.route('**/*',route=>{requests.push(`${route.request().method()} ${route.request().url()}`);return route.abort();});
  const page=await context.newPage();page.setDefaultTimeout(10000);
  page.on('pageerror',error=>errors.push(error.message));
  await page.setContent('<!doctype html><html><head><meta charset="utf-8"></head><body><div id="root"></div></body></html>');
  await page.addScriptTag({content:bundled.outputFiles[0].text});
  const scan=page.getByRole('region',{name:'跨章核对',exact:true});
  const checklist=page.getByRole('region',{name:'待处理章节清单',exact:true});
  const preview=page.getByRole('region',{name:'已选核对预览',exact:true});
  const ids=Array.from({length:24},(_,i)=>'batch-'+String(i+1).padStart(2,'0'));
  const calls=()=>page.evaluate(()=>structuredClone(window.__scanCalls||[]));
  const press=async locator=>{
    assert.equal(await locator.isVisible(),true);assert.equal(await locator.isEnabled(),true);
    // Timer controls use visible DOM clicks while virtual time is paused. No force clicks.
    await locator.evaluate(el=>el.click());await page.clock.runFor(1);
  };
  const listButton=name=>checklist.getByRole('button',{name,exact:true});
  const scanButton=name=>scan.getByRole('button',{name,exact:true});
  const chooseBox=async n=>{
    const box=checklist.getByRole('checkbox',{name:`勾选第 ${n} 项`,exact:true});
    await box.locator('xpath=ancestor::label[1]').click();
    assert.ok(await box.isChecked());
  };
  const assertNoCalls=async before=>{await page.clock.runFor(100);assert.deepEqual(await calls(),before);};
  const selectedIds=async()=>{
    while(await listButton('上一页').isEnabled())await press(listButton('上一页'));
    const chosen=[];
    for(;;){
      chosen.push(...await checklist.getByRole('checkbox').evaluateAll(boxes=>boxes.filter(box=>box.checked).map(box=>{
        const text=box.closest('li').textContent;const match=text.match(/合成章(\d+)/);return 'batch-'+match[1];
      })));
      if(await listButton('下一页').isDisabled())break;await press(listButton('下一页'));
    }
    return chosen;
  };
  try{
    await page.getByRole('textbox',{name:'按正文筛选差异',exact:true}).fill('甲');
    await page.getByRole('button',{name:/查找正文范围$/}).click();
    const options=page.getByRole('listbox');await options.getByRole('option',{name:'目标正文',exact:true}).click();await options.waitFor({state:'hidden'});
    await page.clock.install({time:new Date('2026-01-01T00:00:00Z')});
    await page.clock.pauseAt(new Date('2026-01-01T00:00:01Z'));
    await press(scanButton('核对各章改动'));await page.clock.runFor(16);
    await press(scanButton('暂停核对'));
    const initial=await calls();assert.ok(initial.length>=1&&initial.length<=8);
    assert.deepEqual(initial.map(call=>call.id),ids.slice(0,initial.length));
    await checklist.waitFor();assert.equal(await checklist.getByRole('checkbox').count(),8);
    await chooseBox(1);await press(listButton('下一页'));await chooseBox(9);
    assert.deepEqual(await selectedIds(),['batch-01','batch-09']);
    // Page bulk operations preserve selections on other pages.
    await press(listButton('上一页')); // page 3 -> page 2
    await press(listButton('全选本页'));
    assert.deepEqual(await selectedIds(),['batch-01',...ids.slice(8,16)]);
    await press(listButton('上一页'));await press(listButton('取消本页'));
    assert.deepEqual(await selectedIds(),['batch-01']);
    await press(listButton('上一页'));await chooseBox(9);
    await press(listButton('仅列失败'));
    await press(listButton('预览已选核对'));await preview.waitFor();
    assert.ok((await preview.textContent()).includes('将核对 1 章，其中未核对 0 章、失败 1 章。筛选外跳过 1 章'));
    await assertNoCalls(initial);
    await press(preview.getByRole('button',{name:'取消预览',exact:true}));await preview.waitFor({state:'hidden'});
    await assertNoCalls(initial);
    await press(listButton('预览已选核对'));await preview.waitFor();
    await press(listButton('仅列未核对'));await preview.waitFor({state:'hidden'});
    await press(listButton('仅列失败'));await assertNoCalls(initial);
    // Confirm only the visible failed selection; hidden pending batch-09 must not execute.
    await press(listButton('预览已选核对'));await press(preview.getByRole('button',{name:'确认核对已选',exact:true}));
    await page.clock.runFor(200);
    const afterOne=await calls();assert.deepEqual(afterOne.slice(initial.length).map(call=>call.id),['batch-01']);
    assert.equal(afterOne.at(-1).result.status,'matched');
    const details=page.getByRole('region',{name:'最近批次明细',exact:true});
    assert.match(await details.textContent(),/确认核对 1 章.*筛选外跳过 1 章/);
    assert.equal(await details.getByRole('listitem').count(),1);
    assert.doesNotMatch(await details.textContent(),/合成章09/);
    assert.equal(await listButton('仅列失败').getAttribute('aria-pressed'),'true');
    await press(listButton('全部待处理'));
    assert.deepEqual(await selectedIds(),['batch-09'],'hidden selection survives confirmation');
    await press(listButton('全选筛选结果'));
    const queue=ids.slice(1);assert.deepEqual(await selectedIds(),queue);
    await press(listButton('预览已选核对'));await preview.waitFor();
    assert.ok((await preview.textContent()).includes(`将核对 23 章，其中未核对 ${24-initial.length} 章、失败 ${initial.length-1} 章。筛选外跳过 0 章`));
    const beforeBatch=await calls();await assertNoCalls(beforeBatch);
    const confirm=preview.getByRole('button',{name:'确认核对已选',exact:true});
    // A rapid second activation must never start a second copy of the batch.
    await confirm.evaluate(el=>{el.click();el.click();});
    await page.clock.runFor(17);
    await press(scanButton('停止已选核对'));
    const stopped=await calls(),processed=stopped.slice(beforeBatch.length).map(call=>call.id);
    assert.ok(processed.length>0&&processed.length<queue.length);
    assert.deepEqual(processed,queue.slice(0,processed.length),'batch follows original matched order, never click order');
    assert.equal(new Set(processed).size,processed.length);
    await assertNoCalls(stopped);
    const remaining=queue.slice(processed.length);
    assert.deepEqual(await selectedIds(),remaining,'only unexecuted chapters remain selected');
    await press(listButton('预览已选核对'));await preview.waitFor();await assertNoCalls(stopped);
    await press(preview.getByRole('button',{name:'确认核对已选',exact:true}));
    // Allow React to publish each timer slice before advancing to the next one.
    for(let i=0;i<60 && await scanButton('停止已选核对').count();i++)await page.clock.runFor(25);
    await scan.getByText(/已选核对结束/).waitFor();
    const finished=await calls();assert.deepEqual(finished.slice(stopped.length).map(call=>call.id),remaining);
    assert.deepEqual(finished.slice(beforeBatch.length).map(call=>call.id),queue);
    assert.equal(new Set(finished.slice(beforeBatch.length).map(call=>call.id)).size,queue.length);
    assert.deepEqual(await selectedIds(),[]);
    const lastById=Object.fromEntries(finished.map(call=>[call.id,call.result.status]));
    assert.equal(lastById['batch-02'],'error');assert.equal(lastById['batch-24'],'ineligible');
    const statuses=Object.values(lastById),status=await scan.getByRole('status').textContent();
    for(const [kind,label] of [['matched','涉及改动'],['error','失败'],['ineligible','不适用']]){
      assert.ok(status.includes(`${label} ${statuses.filter(value=>value===kind).length} 章`));
    }
    assert.equal(await checklist.getByRole('checkbox').count(),statuses.filter(value=>value==='error').length);
    assert.equal(await page.getByLabel('合成恢复调用',{exact:true}).textContent(),'[]');
    assert.equal(await page.evaluate(()=>window.__readScanFixture()),await page.evaluate(()=>window.__scanFixture));
    await press(listButton('全选筛选结果'));await press(listButton('清空勾选'));assert.deepEqual(await selectedIds(),[]);
    await assertNoCalls(finished);
    if(process.env.TALEWICK_SCREENSHOT)await page.screenshot({path:process.env.TALEWICK_SCREENSHOT,fullPage:true});
    assert.deepEqual(requests,[]);assert.deepEqual(errors,[]);
    console.log(`PASS scan batch (${width}x${height}): mixed queue, hidden selection, preview/cancel, stop/reconfirm, exact calls`);
  }catch(error){
    if(process.env.TALEWICK_SCREENSHOT)await page.screenshot({path:process.env.TALEWICK_SCREENSHOT,fullPage:true});throw error;
  }
}finally{
  await context?.close();await browser?.close();
  if(ownedBrowser){
    const child=ownedBrowser.process();const releaseLogs=()=>{child.stdout?.destroy();child.stderr?.destroy();};
    child.once('exit',releaseLogs);if(child.exitCode!==null||child.signalCode!==null)releaseLogs();
    try{await ownedBrowser.close();}finally{child.removeListener('exit',releaseLogs);}
  }
}
