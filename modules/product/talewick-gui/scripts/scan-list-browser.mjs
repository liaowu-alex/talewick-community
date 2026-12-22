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
    const failures=Array.from({length:12},(_,i)=>'internal-private-'+String(i+1).padStart(2,'0'));
    const ids=[...failures.slice(0,2),'internal-good-one',...failures.slice(2,7),'internal-good-two',...failures.slice(7)];
    const title=id=>id.startsWith('internal-private-') ? (Number(id.slice(-2))<=2?'重复章名':'合成章'+id.slice(-2)) : '已完成章';
    const current=ids.map(id=>({id,title:title(id),body:'PRIVATE_BODY_SENTINEL：PRIVATE_QUERY_SENTINEL'}));
    const previous={id:'internal-private-version',label:'合成来源',date:'2026-12-22',title:'合成书名',
      chapters:ids.map(id=>({id,title:title(id),body:'PRIVATE_BODY_SENTINEL：旧文字'}))};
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
        const result=entry.id.startsWith('internal-private-') && (!['09','10','11','12'].includes(entry.id.slice(-2)) || attempt===1 || (entry.id.endsWith('10') && attempt===2))
          ? {status:'error',reason:'合成失败原因'+entry.id.slice(-2)} : actual;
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
  const rows=page.locator('.tw-manuscript-history-change');
  const ids=await page.evaluate(()=>JSON.parse(window.__scanFixture).current.map(ch=>ch.id));
  const failed=Array.from({length:12},(_,i)=>'internal-private-'+String(i+1).padStart(2,'0'));
  const row=id=>rows.nth(ids.indexOf(id));
  const result=id=>row(id).getByRole('region',{name:'本章核对结果',exact:true});
  const listButton=name=>checklist.getByRole('button',{name,exact:true});
  const action=(id,name)=>result(id).getByRole('button',{name,exact:true});
  const counts=()=>page.evaluate(()=>({...window.__scanCounts}));
  const calls=()=>page.evaluate(()=>structuredClone(window.__scanCalls||[]));
  const focusIn=async locator=>{
    for(let i=0;i<25&&!await locator.evaluate(el=>el===document.activeElement||el.contains(document.activeElement));i++)await page.waitForTimeout(50);
    assert.equal(await locator.evaluate(el=>el===document.activeElement||el.contains(document.activeElement)),true);
  };
  const assertPage=async(number,items)=>{
    assert.equal(await checklist.getByRole('button',{name:'定位本章',exact:true}).count(),items);
    assert.match(await checklist.textContent(),new RegExp(`第\\s*${number}\\s*/\\s*2\\s*页`));
  };
  const download=async()=>{
    const pending=page.waitForEvent('download');await listButton('下载待处理清单').click();
    const file=await pending;assert.equal(path.extname(file.suggestedFilename()),'.txt');
    assert.equal(await file.failure(),null);const text=await readText(await file.createReadStream());
    for(const privateText of ['PRIVATE_BODY_SENTINEL','PRIVATE_QUERY_SENTINEL','internal-private-','internal-good-'])assert.ok(!text.includes(privateText),privateText);
    return text;
  };
  try{
    await page.getByRole('textbox',{name:'按正文筛选差异',exact:true}).fill('PRIVATE_QUERY_SENTINEL');
    await page.getByRole('button',{name:/查找正文范围$/}).click();
    const list=page.getByRole('listbox');await list.getByRole('option',{name:'目标正文',exact:true}).click();await list.waitFor({state:'hidden'});
    await scan.getByRole('button',{name:'核对各章改动',exact:true}).click();
    await scan.getByRole('status').filter({hasText:'核对结束'}).waitFor();
    assert.match(await scan.textContent(),/失败 12 章/);
    assert.equal((await calls()).length,14);const baselineCounts=await counts();
    await checklist.waitFor();await assertPage(1,8);
    for(const n of [1,2]){
      const item=checklist.getByRole('listitem',{name:`第 ${n} 项待处理章节`,exact:true});
      assert.match(await item.textContent(),/已尝试 1 次/);
      assert.ok((await item.textContent()).includes(`来源：第 ${n} 章「重复章名」`));
      assert.ok((await item.textContent()).includes(`目标：第 ${n} 章「重复章名」`));
    }
    assert.equal(await listButton('上一页').isDisabled(),true);
    assert.equal(await listButton('下一页').isDisabled(),false);
    // Two identically named chapters remain separate rows and locate distinct original positions.
    await checklist.getByRole('button',{name:'定位本章',exact:true}).nth(0).click();await focusIn(result(failed[0]));
    assert.equal(await action(failed[0],'上一处待处理').isDisabled(),true);
    await action(failed[0],'下一处待处理').click();await focusIn(result(failed[1]));
    await action(failed[1],'下一处待处理').click();await focusIn(result(failed[2])); // skips completed good-one
    await action(failed[2],'返回待处理清单').click();await focusIn(checklist.getByRole('heading').first());await assertPage(1,8);
    await listButton('下一页').click();await assertPage(2,4);
    assert.equal(await listButton('下一页').isDisabled(),true);
    // Download from page 2 must include page 1, in original matched order.
    const firstExport=await download();
    let cursor=-1;
    for(let n=1;n<=12;n++){
      const reason='合成失败原因'+String(n).padStart(2,'0');
      const next=firstExport.indexOf(reason);assert.ok(next>cursor,reason+' appears in source order across all pages');cursor=next;
    }
    assert.ok(firstExport.includes('重复章名'));
    // Block one browser save and check that the user can retry without a new scan.
    await page.evaluate(()=>{window.__createURL=URL.createObjectURL;URL.createObjectURL=()=>{throw new Error('synthetic');};});
    await listButton('下载待处理清单').click();
    await page.getByRole('alert').filter({hasText:'未能下载清单'}).waitFor();
    await page.evaluate(()=>{URL.createObjectURL=window.__createURL;});
    assert.equal(await download(),firstExport);
    assert.equal(await page.getByRole('alert').count(),0);
    assert.deepEqual(await counts(),baselineCounts,'navigation and download never scan');
    await checklist.getByRole('button',{name:'定位本章',exact:true}).nth(0).click();await focusIn(result(failed[8]));
    await action(failed[8],'重试本章').click();
    await page.waitForFunction(()=>window.__scanCounts['internal-private-09']===2);
    await result(failed[8]).getByText('本章重试成功。',{exact:true}).waitFor();
    await focusIn(result(failed[8]));
    assert.deepEqual(await counts(),{...baselineCounts,[failed[8]]:2});
    assert.match(await result(failed[8]).textContent(),/本章已核对 2 次/);
    assert.match(await scan.textContent(),/失败 11 章/);
    // A completed chapter keeps nearest pending neighbors instead of jumping to an end.
    await action(failed[8],'上一处待处理').click();await focusIn(result(failed[7]));
    await action(failed[7],'下一处待处理').click();await focusIn(result(failed[9]));
    await action(failed[9],'下一处待处理').click();await focusIn(result(failed[10]));
    await action(failed[10],'下一处待处理').click();await focusIn(result(failed[11]));
    assert.equal(await action(failed[11],'下一处待处理').isDisabled(),true);
    await action(failed[11],'返回待处理清单').click();await focusIn(checklist.getByRole('heading').first());await assertPage(2,3);
    await checklist.getByRole('button',{name:'定位本章',exact:true}).nth(0).click();await focusIn(result(failed[9]));
    await action(failed[9],'重试本章').click();
    await result(failed[9]).getByText('本章重试后仍失败。',{exact:true}).waitFor();
    await action(failed[9],'返回待处理清单').click();await focusIn(checklist.getByRole('heading').first());await assertPage(2,3);
    assert.match(await checklist.getByRole('listitem').first().textContent(),/已尝试 2 次/);
    assert.deepEqual(await counts(),{...baselineCounts,[failed[8]]:2,[failed[9]]:2});
    await listButton('仅列未核对').click();
    assert.equal(await checklist.getByRole('button',{name:'定位本章',exact:true}).count(),0);
    assert.match(await checklist.textContent(),/没有|暂无|无需|0 项|0 章/);
    await listButton('仅列失败').click();await assertPage(1,8);
    const secondExport=await download();
    assert.ok(!secondExport.includes('合成失败原因09'));
    for(const n of [1,2,3,4,5,6,7,8,10,11,12])assert.ok(secondExport.includes('合成失败原因'+String(n).padStart(2,'0')));
    assert.deepEqual(await counts(),{...baselineCounts,[failed[8]]:2,[failed[9]]:2});
    // Resolve just the three entries on the last page. A stale page would now look empty.
    await listButton('下一页').click();
    for (const index of [9,10,11]) {
      await listButton('定位本章').first().click();
      await focusIn(result(failed[index]));
      await action(failed[index],'重试本章').click();
      await result(failed[index]).getByText('本章重试成功。',{exact:true}).waitFor();
      await action(failed[index],'返回待处理清单').click();
      await focusIn(checklist.getByRole('heading').first());
    }
    assert.equal(await listButton('仅列失败').getAttribute('aria-pressed'),'true');
    assert.match(await checklist.getByRole('status').textContent(),/显示 1–8 \/ 8 项 · 第 1 \/ 1 页/);
    assert.ok(await listButton('下一页').isDisabled());
    assert.equal(await listButton('定位本章').count(),8);
    assert.equal(await page.getByLabel('合成恢复调用',{exact:true}).textContent(),'[]');
    assert.equal(await page.evaluate(()=>window.__readScanFixture()),await page.evaluate(()=>window.__scanFixture));
    if(process.env.TALEWICK_SCREENSHOT)await page.screenshot({path:process.env.TALEWICK_SCREENSHOT,fullPage:true});
    await scan.getByRole('button',{name:'清除核对',exact:true}).click();
    assert.equal(await page.getByRole('button',{name:'下载待处理清单',exact:true}).count(),0);
    assert.equal(await page.getByRole('button',{name:'定位本章',exact:true}).count(),0);
    await page.waitForTimeout(200);assert.equal((await calls()).length,19,'clearing never schedules a retry');
    assert.deepEqual(requests,[]);assert.deepEqual(errors,[]);
    console.log(`PASS scan list (${width}x${height}): 12 failures, pages, neighbors, retry return, complete private-free TXT, clear`);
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
