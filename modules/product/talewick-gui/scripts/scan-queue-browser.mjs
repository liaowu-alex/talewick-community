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
    const ids=['steady','recover','stuck','context'];
    if(window.__largeBatch)ids.push(...Array.from({length:12},(_,i)=>'retry-'+i));
    const current=ids.map(id=>({id,title:'章节 '+id,body:id==='context'?'甲上下文。新正文。':'甲未改。甲待改。'}));
    const previous={id:'synthetic-source',label:'合成来源',date:'2026-12-21',title:'合成书名',
      chapters:ids.map(id=>({id,title:'章节 '+id,body:id==='context'?'甲上下文。旧正文。':'甲未改。丁待改。'}))};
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
        const result=entry.id==='stuck' || ((entry.id==='recover'||entry.id.startsWith('retry-')) && attempt===1)
          ? {status:'error',reason:'合成临时核对失败 '+entry.id+' #'+attempt} : actual;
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
  const btn=name=>scan.getByRole('button',{name,exact:true});
  const rows=page.locator('.tw-manuscript-history-change');
  const row=id=>rows.filter({has:page.locator('h4.font-story').filter({hasText:new RegExp('^章节 '+id+'$')})});
  const result=id=>row(id).getByRole('region',{name:'本章核对结果',exact:true});
  const calls=()=>page.evaluate(()=>structuredClone(window.__scanCalls||[]));
  const counts=()=>page.evaluate(()=>({...window.__scanCounts}));
  const restored=()=>page.getByLabel('合成恢复调用',{exact:true}).textContent().then(JSON.parse);
  const waitCalls=async total=>{
    await page.waitForFunction(n=>(window.__scanCalls||[]).length===n,total);
    await scan.getByRole('status').filter({hasText:'核对结束'}).waitFor();
    await page.waitForTimeout(200);
    assert.equal((await calls()).length,total,'no automatic extra retries');
  };
  const summary=async(matched,contextCount,errorCount)=>{
    const text=await scan.getByRole('status').textContent();
    for(const item of [`涉及改动 ${matched} 章`,`仅上下文 ${contextCount} 章`,`失败 ${errorCount} 章`,'已核对 4 / 4 章','未核对 0 章'])assert.ok(text.includes(item),item);
  };
  try{
    await page.getByRole('textbox',{name:'按正文筛选差异',exact:true}).fill('甲');
    await page.getByRole('button',{name:/查找正文范围$/}).click();
    const list=page.getByRole('listbox');await list.getByRole('option',{name:'目标正文',exact:true}).click();await list.waitFor({state:'hidden'});
    assert.deepEqual(await calls(),[],'scan remains lazy');
    await btn('核对各章改动').click();await waitCalls(4);
    assert.deepEqual(await counts(),{steady:1,recover:1,stuck:1,context:1});await summary(1,1,2);
    const initial=await calls();
    assert.equal(initial.find(call=>call.id==='recover').actual.status,'matched','temporary failure wraps the real scanner');
    assert.equal(initial.find(call=>call.id==='context').actual.status,'context');
    const steadyText=await result('steady').textContent(),contextText=await result('context').textContent();
    // The shared navigation count changes on recovery, even on unaffected chapters.
    const checkUnchangedChapters=async()=>{
      for(const [id,initialText] of [['steady',steadyText],['context',contextText]]){
        assert.match(initialText,/全部待处理 · 2 章/);
        assert.equal(await result(id).textContent(),initialText.replace('全部待处理 · 2 章','全部待处理 · 1 章'));
      }
    };
    await btn('只看失败章节').click();
    assert.deepEqual((await rows.locator('h4.font-story').allTextContents()).sort(),['章节 recover','章节 stuck']);
    await result('recover').getByRole('button',{name:'重试本章',exact:true}).click();await waitCalls(5);
    assert.equal(await rows.count(),4,'single retry returns to all matched chapters');
    assert.deepEqual(await counts(),{steady:1,recover:2,stuck:1,context:1});await summary(2,1,1);
    assert.match(await result('recover').textContent(),/本章重试成功/);
    assert.match(await result('recover').textContent(),/本章已核对 2 次/);
    await checkUnchangedChapters();
    // Focus belongs to the original chapter's result, never an adjacent same-status row.
    const focusIn=id=>result(id).evaluate(el=>el===document.activeElement||el.contains(document.activeElement));
    for(let i=0;i<25&&!await focusIn('recover');i++)await page.waitForTimeout(50);
    assert.equal(await focusIn('recover'),true);
    const locate=result('recover').getByRole('button',{name:'定位当前稿首处改动',exact:true});
    await locate.click();
    assert.deepEqual(await restored(),[{id:'recover',query:{text:'甲',side:'current'},
      occurrence:{chapterId:'recover',side:'current',text:'甲',start:4,number:2},
      trigger:'定位当前稿首处改动',connected:true}]);
    // A failed single retry touches only its exact chapter and stays explicitly failed.
    await result('stuck').getByRole('button',{name:'重试本章',exact:true}).click();await waitCalls(6);
    assert.deepEqual(await counts(),{steady:1,recover:2,stuck:2,context:1});await summary(2,1,1);
    assert.match(await result('stuck').textContent(),/本章重试后仍失败/);
    assert.match(await result('stuck').textContent(),/本章已核对 2 次/);
    await btn('只看失败章节').click();assert.equal(await rows.count(),1);
    assert.equal(await row('stuck').count(),1);
    await btn('显示全部匹配章节').click();
    const prior=await calls();
    await btn('重试全部失败章节').click();await waitCalls(7);
    assert.deepEqual((await calls()).slice(prior.length).map(call=>call.id),['stuck'],'one pass over the click-time failure snapshot');
    assert.deepEqual(await counts(),{steady:1,recover:2,stuck:3,context:1});await summary(2,1,1);
    assert.match(await result('stuck').textContent(),/本章已核对 3 次/);
    assert.match(await scan.getByRole('status').textContent(),/已处理 1 \/ 1 章，核对成功 0 章，仍失败 1 章/);
    await checkUnchangedChapters();
    assert.equal((await restored()).length,1,'retry never invokes restoration');
    assert.equal(await page.evaluate(()=>window.__readScanFixture()),await page.evaluate(()=>window.__scanFixture),'real component never mutates the supplied manuscript');
    const fixture=await page.evaluate(()=>JSON.parse(window.__readScanFixture()));
    assert.equal(fixture.current.find(ch=>ch.id==='recover').body,'甲未改。甲待改。');
    if(process.env.TALEWICK_SCREENSHOT)await page.screenshot({path:process.env.TALEWICK_SCREENSHOT,fullPage:true});
    // Stop a real multi-batch retry between ticks. A fresh click may retry a
    // persistent failure again, but recovered IDs must drop out of the queue.
    const large=await context.newPage();
    large.on('pageerror',error=>errors.push(error.message));
    await large.setContent('<!doctype html><div id="root"></div>');
    await large.evaluate(()=>{window.__largeBatch=true;});
    await large.addScriptTag({content:bundled.outputFiles[0].text});
    const control=name=>large.getByRole('button',{name,exact:true});
    await large.getByRole('textbox',{name:'按正文筛选差异'}).fill('甲');
    await control('核对各章改动').click();
    const state=large.getByRole('region',{name:'跨章核对'}).getByRole('status');
    await state.filter({hasText:'核对结束'}).waitFor();
    assert.match(await state.textContent(),/失败 14 章/);
    await large.clock.install({time:new Date('2026-01-01T00:00:00Z')});
    await large.clock.pauseAt(new Date('2026-01-01T00:00:01Z'));
    const press=name=>control(name).evaluate(el=>el.click());
    await press('重试全部失败章节');
    await large.clock.runFor(20);
    await press('停止重试');
    const batchCalls=()=>large.evaluate(()=>window.__scanCalls.map(c=>c.id));
    const stopped=await batchCalls();
    const partial=stopped.slice(16);
    assert.ok(partial.length>0&&partial.length<14);
    assert.equal(new Set(partial).size,partial.length);
    assert.match(await state.textContent(),/重试已停止/);
    await large.clock.runFor(400);
    assert.deepEqual(await batchCalls(),stopped);
    await press('重试全部失败章节');
    await large.clock.resume();
    await state.filter({hasText:'重试结束'}).waitFor();
    const expected=stopped.slice(0,16).filter(id=>id==='stuck'||
      (id!=='steady'&&id!=='context'&&!partial.includes(id)));
    assert.deepEqual((await batchCalls()).slice(stopped.length),expected);
    assert.match(await state.textContent(),/涉及改动 14 章.*失败 1 章/);
    await large.close();
    assert.deepEqual(requests,[]);assert.deepEqual(errors,[]);
    console.log(`PASS scan queue (${width}x${height}): exact single retry, recovered occurrence callback, failure-only batch`);
  }catch(error){
    if(process.env.TALEWICK_SCREENSHOT)await page.screenshot({path:process.env.TALEWICK_SCREENSHOT,fullPage:true});
    throw error;
  }
}finally{
  await context?.close();await browser?.close();
  if(ownedBrowser){
    const child=ownedBrowser.process();const releaseLogs=()=>{child.stdout?.destroy();child.stderr?.destroy();};
    child.once('exit',releaseLogs);if(child.exitCode!==null||child.signalCode!==null)releaseLogs();
    try{await ownedBrowser.close();}finally{child.removeListener('exit',releaseLogs);}
  }
}
