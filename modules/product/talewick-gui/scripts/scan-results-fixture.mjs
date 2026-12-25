/** Isolated real VersionComparison; only the scan boundary injects synthetic failures.
 * TALEWICK_PLAYWRIGHT_MODULE / TALEWICK_BROWSER_EXECUTABLE /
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
  define:{'import.meta.env.BASE_URL':'"/"'},
  alias:{'@':path.join(root,'src')},loader:{'.css':'empty'},jsx:'automatic',
  bundle:true,platform:'browser',format:'iife',write:false,
});
const width=Number(process.env.TALEWICK_VIEWPORT_WIDTH||1512),height=Number(process.env.TALEWICK_VIEWPORT_HEIGHT||982);
assert.ok(Number.isInteger(width)&&width>=320);assert.ok(Number.isInteger(height)&&height>=480);
const playwright=process.env.TALEWICK_PLAYWRIGHT_MODULE
  ?await import(pathToFileURL(path.resolve(process.env.TALEWICK_PLAYWRIGHT_MODULE))):await import('playwright');
export async function runBatchScenario(check) {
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
      await check({page, query, width, height, scan, checklist, preview, panel, ids, result, calls, press,
        scanButton, listButton, batchButton, focused, finishSlices, allItems, download, assertChapterOrder, requests, errors});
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
}
