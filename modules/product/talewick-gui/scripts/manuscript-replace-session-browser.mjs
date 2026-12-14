/** Real StrictMode dialog/model, literal synthetic text, no persistence or model requests. */
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {fileURLToPath,pathToFileURL} from 'node:url';
import path from 'node:path';
const root=fileURLToPath(new URL('../',import.meta.url));
const bundle=await build({stdin:{resolveDir:root,loader:'tsx',contents:`
import {StrictMode,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {ManuscriptReplaceDialog} from './src/features/ManuscriptReplaceDialog.tsx';
import {prepareReplace,previewReplace} from './src/model/manuscript-replace.ts';
import {createProject} from './src/model/seed.ts';
function initial(){return prepareReplace({...createProject('','auto'),id:'synthetic-replace',title:'合成作品',messages:[],pendingEdits:[],chapters:[{id:'a',title:'aa章名',body:'甲 aa AA aa\\r\\n🙂尾'},{id:'all',title:'第二章',body:'aa 第二章'}]});}
function Harness(){
 const [plan,setPlan]=useState(initial),[blocked,setBlocked]=useState(false),[failure,setFailure]=useState('false'),[calls,setCalls]=useState([]),[open,setOpen]=useState(true),[tick,setTick]=useState(0);
 return <><button data-testid="blocked" onClick={()=>setBlocked(x=>!x)}>切换阻断</button>
 <button data-testid="rerender" onClick={()=>setTick(x=>x+1)}>等值重渲染</button><output>{tick}</output>
 <button data-testid="source" onClick={()=>setPlan(p=>({...p,chapters:p.chapters.map((c,i)=>i===0?{...c,body:'新的 aa 正文'}:c)}))}>同ID来源变化</button>
 <button data-testid="many" onClick={()=>setPlan(p=>({...p,chapters:[{id:'a',title:'很多命中',body:'aa '.repeat(501)}]}))}>超过500处</button>
 <button data-testid="reset" onClick={()=>setPlan(initial())}>重置来源</button>
 <button data-testid="throw" onClick={()=>setFailure('throw')}>模拟异常</button><button data-testid="ok" onClick={()=>setFailure('ok')}>保存成功</button>
 <output data-testid="calls">{JSON.stringify(calls)}</output>
 {open&&plan&&<ManuscriptReplaceDialog plan={plan} blocked={blocked} onClose={()=>setOpen(false)} onConfirm={(query,indices)=>{
 const chapters=previewReplace(plan,query,indices);if(!chapters)throw new Error('invalid preview');
 setCalls(x=>[...x,{query:{...query},indices:[...indices],chapters}]);if(failure==='throw')throw new Error('synthetic');
 return failure==='ok'?{ok:true}:{ok:false,error:'合成保存失败，请重试。'};
 }}/>}</>;
}
createRoot(document.getElementById('root')).render(<StrictMode><Harness/></StrictMode>);
`},alias:{'@':path.join(root,'src')},loader:{'.css':'empty'},define:{'import.meta.env.BASE_URL':'"/"'},jsx:'automatic',bundle:true,platform:'browser',format:'iife',write:false});
const pw=process.env.TALEWICK_PLAYWRIGHT_MODULE?await import(pathToFileURL(path.resolve(process.env.TALEWICK_PLAYWRIGHT_MODULE))):await import('playwright');
let server,browser,context,page;const errors=[],requests=[],consoleErrors=[];
try{
 server=await pw.chromium.launchServer({headless:true,executablePath:process.env.TALEWICK_BROWSER_EXECUTABLE||undefined});browser=await pw.chromium.connect(server.wsEndpoint());context=await browser.newContext({viewport:{width:390,height:844}});
 await context.route('**/*',r=>{if(r.request().url()==='http://127.0.0.1:41799/'&&r.request().method()==='GET')return r.fulfill({status:200,contentType:'text/html',body:'<!doctype html><html><head><meta charset="utf-8"><link rel="icon" href="data:,"><style>.tw-manuscript-version-body{overflow:auto;max-height:320px}p{white-space:pre-wrap}</style></head><body><div id="root"></div></body></html>'});requests.push(r.request().url());return r.abort();});
 page=await context.newPage();page.setDefaultTimeout(10000);page.on('pageerror',e=>errors.push(e.stack||e.message));page.on('console',m=>{if(m.type()==='error')consoleErrors.push(m.text());});
 await page.goto('http://127.0.0.1:41799/',{waitUntil:'load'});await page.addScriptTag({content:bundle.outputFiles[0].text});
 const click=name=>page.getByRole('button',{name,exact:true}).click();const external=id=>page.getByTestId(id).evaluate(b=>b.click());
 const find=page.getByRole('textbox',{name:'查找文字',exact:true}),replacement=page.getByRole('textbox',{name:'替换为',exact:true});
 const previewButton=page.getByRole('button',{name:'预览替换后全文',exact:true}),reading=page.getByRole('region',{name:'替换后全文预览',exact:true});
 const results=page.getByRole('region',{name:'正文匹配结果',exact:true}),boxes=results.getByRole('checkbox');
 const calls=async()=>JSON.parse(await page.getByTestId('calls').textContent());
 async function scope(name){await page.getByRole('button',{name:/查找范围/}).click();await page.getByRole('option',{name,exact:true}).click();}
 await find.waitFor();assert.equal(await previewButton.isDisabled(),true);assert.equal(await page.getByRole('button',{name:'查找匹配',exact:true}).isDisabled(),true);
 await find.fill('aa');await click('查找匹配');assert.equal(await boxes.count(),3);for(let i=0;i<3;i++)assert.equal(await boxes.nth(i).isChecked(),false);
 assert.ok((await page.getByLabel('正文查找替换设置').textContent()).includes('删除所选匹配文字'));
 await replacement.fill('$&');assert.equal(await results.count(),0);await click('查找匹配');
 await boxes.nth(2).locator('xpath=ancestor::label').click();await boxes.nth(1).locator('xpath=ancestor::label').click();
 await external('rerender');assert.equal(await boxes.nth(1).isChecked(),true);
 await click('预览替换后全文');await reading.waitFor();assert.equal(await reading.locator('h4').count(),2);
 await reading.getByRole('button',{name:'下一章',exact:true}).click();await page.waitForFunction(()=>document.activeElement?.tagName==='H4'&&document.activeElement.textContent==='第二章');
 await click('确认替换并保存');await page.getByRole('alert').waitFor();const first=(await calls())[0];
 assert.deepEqual(first.query,{find:'aa',replacement:'$&',chapterId:null});assert.deepEqual(first.indices,[1,2]);
 assert.equal(first.chapters[0].body,'甲 aa AA $&\r\n🙂尾');assert.equal(first.chapters[1].body,'$& 第二章');
 await external('throw');await click('确认替换并保存');assert.match(await page.getByRole('alert').textContent(),/未能/);assert.deepEqual((await calls())[1],first);assert.equal(await reading.count(),1);
 await click('返回选择');await find.fill('AA');assert.equal(await results.count(),0);await click('查找匹配');assert.equal(await boxes.count(),1);
 await scope('2. 第二章');assert.equal(await results.count(),0);await click('查找匹配');assert.ok((await results.textContent()).includes('未找到'));
 await scope('全部章节');await find.fill('aa章名');await click('查找匹配');assert.ok((await results.textContent()).includes('未找到'),'title is not searched');
 await find.fill('aa');await replacement.fill('aa');await click('查找匹配');await click('全选匹配');assert.equal(await previewButton.isDisabled(),true);
 await replacement.fill('');await click('查找匹配');await click('全选匹配');await click('清空选择');assert.equal(await previewButton.isDisabled(),true);
 await click('全选匹配');await click('预览替换后全文');assert.ok((await reading.textContent()).includes('将从当前正文中删除'));
 await external('blocked');await reading.waitFor({state:'hidden'});assert.equal(await results.count(),0);assert.equal(await find.isDisabled(),true);assert.equal(await replacement.isDisabled(),true);assert.equal(await previewButton.isDisabled(),true);
 assert.equal(await page.getByRole('button',{name:'取消替换',exact:true}).isDisabled(),false);
 await external('blocked');assert.equal(await results.count(),0);assert.equal(await previewButton.isDisabled(),true);
 await external('source');assert.equal(await find.inputValue(),'');assert.equal(await replacement.inputValue(),'');assert.equal(await results.count(),0);
 await find.fill('aa');await click('查找匹配');
 for(const input of [find,replacement]){
 const previous=await input.inputValue();const prevented=await input.evaluate(el=>{const data=new DataTransfer();data.setData('text','跨\n行');return !el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));});
 assert.equal(prevented,true);assert.equal(await input.inputValue(),previous);assert.equal(await results.count(),0);assert.match(await page.getByRole('alert').textContent(),/跨行/);
 }
 const imePrevented=await find.evaluate(el=>{el.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));const prevented=!el.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true,bubbles:true,cancelable:true}));el.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}));return prevented;});assert.equal(imePrevented,true);assert.equal(await results.count(),0);
 await find.fill('a'.repeat(201));await click('查找匹配');await page.getByRole('alert').waitFor();assert.equal(await results.count(),0);
 await external('many');await find.fill('aa');await click('查找匹配');await page.getByRole('alert').waitFor();assert.match(await page.getByRole('alert').textContent(),/500|范围/);assert.equal(await results.count(),0);
 await external('reset');await find.fill('aa');await click('查找匹配');await click('全选匹配');await click('预览替换后全文');
 await external('ok');const before=(await calls()).length;await page.getByRole('button',{name:'确认替换并保存',exact:true}).evaluate(b=>{b.click();b.click();});
 await page.getByRole('status').filter({hasText:'正文替换已保存'}).waitFor();assert.equal((await calls()).length,before+1);assert.equal((await calls()).at(-1).chapters[0].body,'甲  AA \r\n🙂尾');
 assert.equal(await page.getByRole('button',{name:'确认替换并保存',exact:true}).isDisabled(),true);await click('取消替换');await page.getByRole('dialog').waitFor({state:'hidden'});
 assert.deepEqual(errors,[]);assert.deepEqual(consoleErrors,[]);assert.deepEqual(requests,[]);
 console.log('PASS literal manuscript replace: empty selection, exact case/body scope, contexts, literal replacement, deletion, conditional invalidation, IME/multiline paste, 200/500 rejection, preview navigation, blocked hides old text, source reset, retry and double-save lock');
}catch(error){const diagnostics={errors,consoleErrors,requests};if(page&&!page.isClosed())try{diagnostics.dialog=(await page.getByRole('dialog').allTextContents()).join(' ').slice(0,2000);}catch{}console.error('MANUSCRIPT_REPLACE_SESSION_DIAGNOSTICS '+JSON.stringify(diagnostics,null,2));throw error;
}finally{await context?.close();await browser?.close();if(server){const child=server.process();const release=()=>{child.stdout?.destroy();child.stderr?.destroy();};child.once('exit',release);if(child.exitCode!==null||child.signalCode!==null)release();try{await server.close();}finally{child.removeListener('exit',release);}}}
