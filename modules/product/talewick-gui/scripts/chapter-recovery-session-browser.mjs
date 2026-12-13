/** Actual embedded recovery preview + DialogShell + model, synthetic sources only. */
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {fileURLToPath,pathToFileURL} from 'node:url';
import path from 'node:path';
const root=fileURLToPath(new URL('../',import.meta.url));
const bundle=await build({stdin:{resolveDir:root,loader:'tsx',contents:`
import {StrictMode,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {ChapterRecoveryPreview} from './src/features/ChapterRecoveryPreview.tsx';
import {DialogShell} from './src/features/shared.tsx';
import {prepareChapterRecovery,previewChapterRecovery} from './src/model/chapter-recovery.ts';
import {createProject} from './src/model/seed.ts';
function initial(){return prepareChapterRecovery({...createProject('','auto'),id:'recovery-project',title:'当前书名',messages:[],pendingEdits:[],chapters:[{id:'b',title:'当前乙章',body:'当前乙正文保持不变'},{id:'start',title:'当前末章',body:'当前末章正文'}],versions:[{id:'source',label:'合成来源存稿',date:'2026-12-13',chapters:[{id:'a',title:'来源甲章',body:'甲正文\\r\\n原样'},{id:'b',title:'旧乙章',body:'旧乙正文不应取回'},{id:'c',title:'来源丙章',body:'丙正文'}]}]},'source');}
function Harness(){
 const [plan,setPlan]=useState(initial),[blocked,setBlocked]=useState(false),[failure,setFailure]=useState('false'),[calls,setCalls]=useState([]),[open,setOpen]=useState(true),[tick,setTick]=useState(0);
 return <><button data-testid="block" onClick={()=>setBlocked(x=>!x)}>切换阻断</button>
 <button data-testid="rerender" onClick={()=>setTick(x=>x+1)}>等值重渲染</button><output>{tick}</output>
 <button data-testid="source" onClick={()=>setPlan(p=>({...p,source:{...p.source,chapters:p.source.chapters.map((c,i)=>i===0?{...c,body:'同ID来源已变化'}:c)}}))}>修改来源</button>
 <button data-testid="current" onClick={()=>setPlan(p=>({...p,chapters:p.chapters.map((c,i)=>i===0?{...c,body:'当前同ID已变化'}:c)}))}>修改当前</button>
 <button data-testid="full" onClick={()=>setPlan(p=>({...p,chapters:Array.from({length:300},(_,i)=>({id:'full-'+i,title:'当前章'+i,body:''}))}))}>300章当前稿</button>
 <button data-testid="reset" onClick={()=>{setPlan(initial());setBlocked(false);}}>重置来源</button>
 <button data-testid="throw" onClick={()=>setFailure('throw')}>抛出错误</button><button data-testid="ok" onClick={()=>setFailure('ok')}>保存成功</button>
 <output data-testid="calls">{JSON.stringify(calls)}</output>
 <DialogShell title="取回缺失章节" open={open} onClose={()=>setOpen(false)}>
 {plan&&<ChapterRecoveryPreview plan={plan} blocked={blocked} onCancel={()=>setOpen(false)} onConfirm={(ids,afterId)=>{
 const chapters=previewChapterRecovery(plan,ids,afterId);if(!chapters)throw new Error('invalid selection');
 setCalls(x=>[...x,{ids:[...ids],afterId,chapters}]);if(failure==='throw')throw new Error('synthetic failure');
 return failure==='ok'?{ok:true}:{ok:false,error:'合成保存失败，请重试。'};
 }}/>}</DialogShell></>;
}
createRoot(document.getElementById('root')).render(<StrictMode><Harness/></StrictMode>);
`},alias:{'@':path.join(root,'src')},loader:{'.css':'empty'},define:{'import.meta.env.BASE_URL':'"/"'},jsx:'automatic',bundle:true,platform:'browser',format:'iife',write:false});
const pw=process.env.TALEWICK_PLAYWRIGHT_MODULE?await import(pathToFileURL(path.resolve(process.env.TALEWICK_PLAYWRIGHT_MODULE))):await import('playwright');
let server,browser,context,page;const errors=[],requests=[],consoleErrors=[];
try{
 server=await pw.chromium.launchServer({headless:true,executablePath:process.env.TALEWICK_BROWSER_EXECUTABLE||undefined});browser=await pw.chromium.connect(server.wsEndpoint());context=await browser.newContext({viewport:{width:390,height:844}});
 await context.route('**/*',r=>{if(r.request().url()==='http://127.0.0.1:41799/'&&r.request().method()==='GET')return r.fulfill({status:200,contentType:'text/html',body:'<!doctype html><html><head><meta charset="utf-8"><link rel="icon" href="data:,"><style>.tw-manuscript-version-body{max-height:320px;overflow:auto}p{white-space:pre-wrap}</style></head><body><div id="root"></div></body></html>'});requests.push(r.request().url());return r.abort();});
 page=await context.newPage();page.setDefaultTimeout(10000);page.on('pageerror',e=>errors.push(e.stack||e.message));page.on('console',m=>{if(m.type()==='error')consoleErrors.push(m.text());});
 await page.goto('http://127.0.0.1:41799/',{waitUntil:'load'});await page.addScriptTag({content:bundle.outputFiles[0].text});
 const click=name=>page.getByRole('button',{name,exact:true}).click();const external=id=>page.getByTestId(id).evaluate(b=>b.click());
 const boxes=page.getByRole('checkbox');const position=page.getByRole('button',{name:/插入位置/});
 const previewButton=page.getByRole('button',{name:'预览取回后全文',exact:true});const reading=page.getByRole('region',{name:'取回后全文预览',exact:true});
 const calls=async()=>JSON.parse(await page.getByTestId('calls').textContent());
 await previewButton.waitFor();assert.equal(await previewButton.isDisabled(),true);assert.equal(await boxes.count(),2);
 for(let i=0;i<2;i++)assert.equal(await boxes.nth(i).isChecked(),false);
 assert.ok((await position.textContent()).includes('当前末章'));
 await page.getByText('第 3 章 · 来源丙章',{exact:true}).click();await page.getByText('第 1 章 · 来源甲章',{exact:true}).click();
 await external('rerender');assert.equal(await boxes.nth(0).isChecked(),true);
 await click('预览取回后全文');await reading.waitFor();
 assert.deepEqual(await reading.locator('h4').allTextContents(),['当前乙章','当前末章','来源甲章','来源丙章']);
 assert.ok(!(await reading.textContent()).includes('旧乙正文不应取回'));
 await reading.getByRole('button',{name:'下一章',exact:true}).click();
 await page.waitForFunction(()=>document.activeElement?.tagName==='H4'&&document.activeElement.textContent==='当前末章');
 await reading.getByRole('button',{name:'查找本稿',exact:true}).click();
 await reading.getByRole('textbox',{name:'查找章名或正文',exact:true}).fill('甲正文');await reading.getByRole('button',{name:'查找',exact:true}).click();
 await page.waitForFunction(()=>document.activeElement?.tagName==='MARK');
 await click('确认取回并保存');await page.getByRole('alert').waitFor();const first=(await calls())[0];
 assert.deepEqual(first.ids,['a','c']);assert.equal(first.afterId,'start');assert.equal(first.chapters[2].body,'甲正文\r\n原样');assert.equal(first.chapters[0].body,'当前乙正文保持不变');
 await external('throw');await click('确认取回并保存');assert.match(await page.getByRole('alert').textContent(),/未能/);assert.deepEqual((await calls())[1],first);assert.equal(await reading.count(),1);
 await click('返回选择');await position.click();await page.getByRole('option',{name:'篇首',exact:true}).click();await click('预览取回后全文');
 assert.deepEqual(await reading.locator('h4').allTextContents(),['来源甲章','来源丙章','当前乙章','当前末章']);
 await external('block');await reading.waitFor({state:'hidden'});await page.getByRole('alert').waitFor();
 assert.equal(await position.isDisabled(),true);assert.equal(await previewButton.isDisabled(),true);for(let i=0;i<2;i++)assert.equal(await boxes.nth(i).isDisabled(),true);
 assert.equal(await page.getByRole('button',{name:'取消取回',exact:true}).isDisabled(),false);
 await external('block');await click('预览取回后全文');await external('source');await reading.waitFor({state:'hidden'});
 assert.equal(await previewButton.isDisabled(),true);for(let i=0;i<2;i++)assert.equal(await boxes.nth(i).isChecked(),false);assert.ok((await position.textContent()).includes('当前末章'));
 await click('全选缺失章节');await click('清空选择');assert.equal(await previewButton.isDisabled(),true);
 await click('全选缺失章节');await click('预览取回后全文');assert.ok((await reading.textContent()).includes('同ID来源已变化'));
 await external('current');await reading.waitFor({state:'hidden'});assert.equal(await previewButton.isDisabled(),true);
 await external('full');await click('全选缺失章节');assert.equal(await previewButton.isDisabled(),true);assert.match(await page.getByRole('alert').textContent(),/300/);
 await external('reset');await click('全选缺失章节');await position.click();await page.getByRole('option',{name:'篇首',exact:true}).click();
 await click('预览取回后全文');await external('ok');const before=(await calls()).length;
 await page.getByRole('button',{name:'确认取回并保存',exact:true}).evaluate(b=>{b.click();b.click();});
 await page.getByRole('status').filter({hasText:'章节已取回并保存'}).waitFor();assert.equal((await calls()).length,before+1);assert.equal((await calls()).at(-1).afterId,null);
 assert.equal(await page.getByRole('button',{name:'确认取回并保存',exact:true}).isDisabled(),true);
 await click('取消取回');await page.getByRole('dialog').waitFor({state:'hidden'});
 assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);
 console.log('PASS chapter recovery: empty default; original numbering/source order; end/start insertion; unchanged current text; actual chapter/search focus; false/throw retry; blocked removes text; source/current reset; 300 limit; success double-click lock; cancel');
}catch(error){const diagnostics={errors,consoleErrors,requests};if(page&&!page.isClosed())try{diagnostics.dom=(await page.content()).slice(0,100000);}catch{}console.error('CHAPTER_RECOVERY_SESSION_DIAGNOSTICS '+JSON.stringify(diagnostics,null,2));throw error;
}finally{await context?.close();await browser?.close();if(server){const child=server.process();const release=()=>{child.stdout?.destroy();child.stderr?.destroy();};child.once('exit',release);if(child.exitCode!==null||child.signalCode!==null)release();try{await server.close();}finally{child.removeListener('exit',release);}}}
