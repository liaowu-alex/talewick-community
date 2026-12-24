/** Isolated real VersionComparison; only the scan boundary injects synthetic failures.
 * Root executes. TALEWICK_PLAYWRIGHT_MODULE / TALEWICK_BROWSER_EXECUTABLE /
 * TALEWICK_VIEWPORT_WIDTH / TALEWICK_VIEWPORT_HEIGHT / TALEWICK_SCREENSHOT. */
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {fileURLToPath, pathToFileURL} from 'node:url';
import path from 'node:path';
import {text as readText} from 'node:stream/consumers';

const root=fileURLToPath(new URL('../',import.meta.url));
const realScan=path.join(root,'src/model/chapter-hit-scan.ts');
const bundled=await build({
  stdin:{resolveDir:root,loader:'tsx',contents:`
    import {useState} from 'react';
    import {createRoot} from 'react-dom/client';
    import {VersionComparison} from './src/features/VersionComparison.tsx';
    const ids=Array.from({length:24},(_,i)=>'batch-'+String(i+1).padStart(2,'0'));
    const current=ids.map((id,i)=>({id,title:'合成章'+String(i+1).padStart(2,'0'),body:i===1?'PRIVATE_QUERY 未改。PRIVATE_BODY 新句。':'PRIVATE_BODY PRIVATE_QUERY'}));
    const previous={id:'synthetic-source',label:'合成来源',date:'2026-12-24',title:'合成书名',
      chapters:current.map((ch,i)=>({...ch,title:i===2?'旧章03':ch.title,body:i===2?ch.body:i===1?'PRIVATE_QUERY 未改。PRIVATE_BODY 旧句。':'PRIVATE_BODY 旧句'}))};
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
        const result=entry.id==='batch-01' || attempt===1
          ? {status:'error',reason:'合成失败原因'+entry.id.slice(-2)+'第'+attempt+'次'} : actual;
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
  context=await browser.newContext({viewport:{width,height},reducedMotion:'reduce',acceptDownloads:true});
  const requests=[],errors=[];
  await context.route('**/*',route=>{requests.push(`${route.request().method()} ${route.request().url()}`);return route.abort();});
  const page=await context.newPage();page.setDefaultTimeout(10000);
  page.on('pageerror',error=>errors.push(error.message));
  await page.setContent('<!doctype html><html><head><meta charset="utf-8"></head><body><div id="root"></div></body></html>');
  await page.addScriptTag({content:bundled.outputFiles[0].text});
  const scan=page.getByRole('region',{name:'跨章核对',exact:true});
  const checklist=page.getByRole('region',{name:'待处理章节清单',exact:true});
  const preview=page.getByRole('region',{name:'已选核对预览',exact:true});
  const panel=page.getByRole('region',{name:'最近批次明细',exact:true});
  const ids=Array.from({length:24},(_,i)=>'batch-'+String(i+1).padStart(2,'0'));
  const rows=page.locator('.tw-manuscript-history-change');
  const result=id=>rows.nth(ids.indexOf(id)).getByRole('region',{name:'本章核对结果',exact:true});
  const calls=()=>page.evaluate(()=>structuredClone(window.__scanCalls||[]));
  const press=async locator=>{
    assert.equal(await locator.isVisible(),true);assert.equal(await locator.isEnabled(),true);
    await locator.evaluate(el=>el.click());await page.clock.runFor(1);
  };
  const scanButton=name=>scan.getByRole('button',{name,exact:true});
  const listButton=name=>checklist.getByRole('button',{name,exact:true});
  const batchButton=name=>panel.getByRole('button',{name,exact:true});
  const item=id=>panel.getByRole('listitem').filter({hasText:'合成章'+id.slice(-2)});
  const focused=async locator=>{
    await page.clock.runFor(50);
    assert.equal(await locator.evaluate(el=>el===document.activeElement||el.contains(document.activeElement)),true);
  };
  const finishSlices=async()=>{
    for(let i=0;i<60 && !await checklist.count();i++)await page.clock.runFor(25);
    await checklist.waitFor();
  };
  const allItems=async()=>{
    while(await batchButton('上一页结果').isEnabled())await press(batchButton('上一页结果'));
    const items=[];
    for(;;){
      items.push(...await panel.getByRole('listitem').allTextContents());
      if(await batchButton('下一页结果').isDisabled())break;await press(batchButton('下一页结果'));
    }
    return items;
  };
  const download=async()=>{
    const pending=page.waitForEvent('download');await press(batchButton('下载批次明细'));const file=await pending;
    assert.equal(path.extname(file.suggestedFilename()),'.txt');assert.equal(await file.failure(),null);
    const text=await readText(await file.createReadStream());
    for(const privateText of ['PRIVATE_BODY','PRIVATE_QUERY','batch-','synthetic-source'])assert.ok(!text.includes(privateText),privateText);
    return text;
  };
  const assertChapterOrder=(text,expected)=>{
    let prior=-1;for(const id of expected){const next=text.indexOf('合成章'+id.slice(-2));assert.ok(next>prior,id);prior=next;}
  };
  try{
    const query=page.getByRole('textbox',{name:'按正文筛选差异',exact:true});await query.fill('PRIVATE_QUERY');
    await page.getByRole('button',{name:/查找正文范围$/}).click();
    const options=page.getByRole('listbox');await options.getByRole('option',{name:'目标正文',exact:true}).click();await options.waitFor({state:'hidden'});
    await page.clock.install({time:new Date('2026-01-01T00:00:00Z')});await page.clock.pauseAt(new Date('2026-01-01T00:00:01Z'));
    await press(scanButton('核对各章改动'));await finishSlices();
    assert.equal((await calls()).length,24);assert.equal(await panel.count(),0,'ordinary scans are not confirmed batch snapshots');
    await press(listButton('全选筛选结果'));await press(listButton('预览已选核对'));await preview.waitFor();
    await press(preview.getByRole('button',{name:'确认核对已选',exact:true}));await page.clock.runFor(16);
    await press(scanButton('停止已选核对'));await panel.waitFor();
    const stopped=await calls(),processed=stopped.length-24;
    assert.ok(processed>=3&&processed<=8,'one slice covers all four processed result categories');
    assert.deepEqual(stopped.slice(24).map(call=>call.id),ids.slice(0,processed));
    assert.deepEqual(stopped.slice(24,27).map(call=>call.result.status),['error','context','ineligible']);
    const snapshot=await allItems();assert.equal(snapshot.length,24);
    const labels={matched:'涉及改动',context:'仅上下文',ineligible:'不适用',error:'失败'};
    for(let i=0;i<24;i++){
      assert.ok(snapshot[i].includes('合成章'+ids[i].slice(-2)));
      assert.ok(snapshot[i].includes(i<processed?labels[stopped[24+i].result.status]:'未执行'));
      assert.ok(snapshot[i].includes(`当时累计尝试 ${i<processed?2:1} 次`));
    }
    await press(batchButton('上一页结果')); // allItems ends on page 3; return to page 2
    assert.equal(await panel.getByRole('button',{name:'定位结果章',exact:true}).count(),8);
    const initialExport=await download();assertChapterOrder(initialExport,ids);assert.ok(initialExport.includes('旧章03'));
    // Last old failures are unprocessed in this snapshot, never reported as this batch's errors.
    await press(batchButton('失败'));assert.equal((await allItems()).length,1);
    assert.ok((await download()).includes('合成失败原因01第2次'));
    await press(batchButton('定位结果章'));
    await focused(result(ids[0]));
    for(const name of ['上一项结果','下一项结果'])assert.ok(await result(ids[0]).getByRole('button',{name}).isDisabled());
    await press(result(ids[0]).getByRole('button',{name:'返回批次明细'}));
    await press(batchButton('未执行'));assert.equal((await allItems()).length,24-processed);
    await press(batchButton('全部结果'));await press(batchButton('下一页结果'));
    await panel.getByRole('button',{name:'定位结果章',exact:true}).nth(0).evaluate(el=>el.click());await page.clock.runFor(50);
    await focused(result(ids[8]));
    const move=async(from,name,to)=>{
      await press(result(ids[from]).getByRole('button',{name,exact:true}));
      await focused(result(ids[to]));
    };
    // Cross page 2 -> 1 and return directly to page 1. Navigation is read-only.
    await move(8,'上一项结果',7);
    await press(result(ids[7]).getByRole('button',{name:'返回批次明细'}));
    await focused(panel.getByRole('heading').first());
    assert.match(await panel.textContent(),/第 1 \/ 3 页/);
    await press(item(ids[7]).getByRole('button',{name:'定位结果章'}));
    await move(7,'下一项结果',8);
    assert.deepEqual(await calls(),stopped);
    await press(result(ids[8]).getByRole('button',{name:'重试本章',exact:true}));await page.clock.runFor(200);
    assert.equal((await calls()).at(-1).id,ids[8]);assert.equal((await calls()).at(-1).result.status,'matched');
    await press(result(ids[8]).getByRole('button',{name:'返回批次明细',exact:true}));await focused(panel.getByRole('heading').first());
    assert.match(await panel.textContent(),/第\s*2\s*\/\s*3\s*页/);
    assert.match(await item(ids[8]).textContent(),/未执行/);
    assert.match(await item(ids[8]).textContent(),/此后已再核对/);
    assert.match(await item(ids[8]).textContent(),/当时累计尝试 1 次/);
    // Snapshot row data stay frozen; only the subsequent-check badge can change.
    const later=await allItems();
    for(let i=0;i<24;i++)if(i!==8)assert.equal(later[i],snapshot[i]);
    assert.ok(later[8].includes('未执行'));
    await press(batchButton('失败'));const oldError=await download();assert.ok(oldError.includes('合成失败原因01第2次'));
    await press(batchButton('全部结果'));
    // A cancelled replacement preview keeps the old 24-row snapshot intact.
    await press(listButton('清空勾选'));await press(listButton('全选筛选结果'));
    const queue=[];
    while(await listButton('上一页').isEnabled())await press(listButton('上一页'));
    for(;;){
      queue.push(...await checklist.getByRole('checkbox').evaluateAll(boxes=>boxes.filter(box=>box.checked).map(box=>'batch-'+box.closest('li').textContent.match(/合成章(\d+)/)[1])));
      if(await listButton('下一页').isDisabled())break;await press(listButton('下一页'));
    }
    await press(listButton('预览已选核对'));await press(preview.getByRole('button',{name:'取消预览',exact:true}));
    assert.deepEqual(await allItems(),later);
    const beforeNew=(await calls()).length;
    await press(listButton('预览已选核对'));await press(preview.getByRole('button',{name:'确认核对已选',exact:true}));await finishSlices();
    assert.deepEqual((await calls()).slice(beforeNew).map(call=>call.id),queue);
    await press(batchButton('全部结果'));assert.equal((await allItems()).length,queue.length);
    await press(batchButton('未执行'));assert.equal(await panel.getByRole('button',{name:'定位结果章',exact:true}).count(),0);
    assert.equal(await batchButton('下载批次明细').isDisabled(),true);
    await press(batchButton('失败'));assert.equal((await allItems()).length,1);
    // Real download failure is explicit and retryable without replacing the frozen results.
    await page.evaluate(()=>{window.__originalURL=URL.createObjectURL;URL.createObjectURL=()=>{throw new Error('synthetic download failure');};});
    await press(batchButton('下载批次明细'));await panel.getByRole('alert').waitFor();
    await page.evaluate(()=>{URL.createObjectURL=window.__originalURL;delete window.__originalURL;});
    const retryExport=await download();assert.ok(retryExport.includes('合成失败原因01第3次'));
    assert.ok(!retryExport.includes('合成章09'));assert.ok(!retryExport.includes('合成章02'));
    assert.equal(await page.getByLabel('合成恢复调用',{exact:true}).textContent(),'[]');
    assert.equal(await page.evaluate(()=>window.__readScanFixture()),await page.evaluate(()=>window.__scanFixture));
    if(process.env.TALEWICK_SCREENSHOT)await page.screenshot({path:process.env.TALEWICK_SCREENSHOT,fullPage:true});
    // Ordinary full retries update live attempts only.
    await press(scanButton('重试全部失败章节'));
    await finishSlices();
    assert.equal(await download(),retryExport);
    assert.match(await panel.textContent(),/此后已再核对/);
    const endCalls=await calls();await query.fill('changed-query');await page.clock.runFor(100);
    assert.equal(await panel.count(),0);assert.equal(await page.getByRole('button',{name:'下载批次明细',exact:true}).count(),0);
    assert.deepEqual(await calls(),endCalls);assert.deepEqual(requests,[]);assert.deepEqual(errors,[]);
    console.log(`PASS scan results (${width}x${height}): frozen stopped prefix, pages, later retry badge, replacement, TXT retry, invalidation`);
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
