/** Root runs after build: synthetic offline runtime and real clocks; no model calls.
 * TALEWICK_PLAYWRIGHT_MODULE / TALEWICK_BROWSER_EXECUTABLE / TALEWICK_VIEWPORT_WIDTH
 * TALEWICK_VIEWPORT_HEIGHT / TALEWICK_SCREENSHOT. */
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createRuntime} from '../server/index.mjs';
const storageKey = 'talewick.boardui.gui.v1', date = '2026-12-21T01:02:03.456Z';
const chapter = (id, title, body) => ({id, title, body});
const chapters = [
  chapter('b', '同名章', '先甲不改。\n后甲待改。\nB续写保留\n'),
  chapter('a', '同名章', '一号甲位置。\r\n二号甲位置。\r\n三号甲位置。\r\n四号甲位置。\r\n五号甲位置。\r\n续写保留  e\u0301 🌙'),
  chapter('c', '上下文章', '上下文甲。\n当前丙。'),
  chapter('new', '当前新增章', 'CURRENT_ONLY_MUST_SURVIVE。'),
];
const source = {id: 'source', label: '恢复片段合成来源', title: '历史书名不覆盖', date, chapters: [
  chapter('a', '历史A章名', '一号甲位置。\r\n二号丁位置。\r\n三号甲位置。\r\n四号乙位置。\r\n五号甲位置。\r\n续写保留  e\u0301 🌙'),
  chapter('b', '历史B章名', '先甲不改。\n后己待改。\nB续写保留\n'),
  chapter('c', '上下文章', '上下文甲。\n历史丁。'),
  chapter('missing', '已移出当前的章', 'HISTORICAL_MISSING_MUST_NOT_RETURN'),
]};
// An actual over-limit chapter. No error injection in this full workbench path.
const many=token=>Array.from({length:10},(_,i)=>(token+'锚').repeat(50)+'\n分段'+i+'\n').join('');
chapters.push(chapter('too-many','超限章',many('昔')+'多。'));
source.chapters.push(chapter('too-many','超限章',many('今')));
const otherHistory = {id: 'other-history', label: '另一历史来源', date,
  chapters: [chapters[2], {...chapters[1], title: '不同旧名', body: '另一历史A正文'}, chapters[0], source.chapters[3]]};
// Literal oracle: restore only A occurrence 2; A occurrence 4 and all other chapters stay current.
const expected = [chapters[0],
  {...chapters[1], body: '一号甲位置。\r\n二号丁位置。\r\n三号甲位置。\r\n四号甲位置。\r\n五号甲位置。\r\n续写保留  e\u0301 🌙'},
  chapters[2], chapters[3], chapters[4]];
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
  const host=page.getByRole('dialog');await openHistory(page);
  await host.getByRole('button',{name:'对比版本',exact:true}).click();
  const comparison=host.getByRole('region',{name:'存稿对比',exact:true});
  const query=comparison.getByRole('textbox',{name:'按正文筛选差异',exact:true});
  await query.fill('甲');await comparison.getByRole('button',{name:/查找正文范围$/}).click();
  const list=page.getByRole('listbox');await list.getByRole('option',{name:'目标正文',exact:true}).click();await list.waitFor({state:'hidden'});
  const scan=comparison.getByRole('region',{name:'跨章核对',exact:true});
  const rows=comparison.locator('.tw-manuscript-history-change');
  assert.equal(await rows.count(),3);
  assert.match(await scan.getByRole('status').textContent(),/尚未核对.*已核对 0 \/ 3 章/);
  assert.equal(await scan.getByRole('button',{name:'只看命中改动的章节',exact:true}).isDisabled(),true);
  const runScan=async()=>{
    await scan.getByRole('button',{name:'核对各章改动',exact:true}).click();
    await scan.getByRole('status').filter({hasText:'核对结束'}).waitFor();
    const status=await scan.getByRole('status').textContent();
    for(const text of ['已核对 3 / 3 章','涉及改动 2 章','仅上下文 1 章','不适用 0 章','失败 0 章','未核对 0 章'])assert.ok(status.includes(text),text);
    await unchanged();
  };
  await runScan();
  const capture = async (locator, suffix) => {
    await locator.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
    assert.ok(await locator.evaluate(el=>el.scrollWidth<=el.clientWidth+1 && document.documentElement.scrollWidth<=innerWidth+1));
    if(process.env.TALEWICK_SCREENSHOT) await page.screenshot({path:process.env.TALEWICK_SCREENSHOT.replace(/\.png$/,'-'+suffix+'.png')});
  };
  await capture(scan.getByRole('status'),'summary');
  const contextRow=rows.filter({has:page.locator('h4.font-story').filter({hasText:'上下文章'})});
  const contextResult=contextRow.getByRole('region',{name:'本章核对结果',exact:true});
  assert.match(await contextResult.textContent(),/上下文/);
  assert.equal(await contextResult.getByRole('button',{name:/定位.*首处改动/}).count(),0);
  assert.equal(await comparison.getByRole('button',{name:'定位存稿首处改动',exact:true}).count(),0,'target-only scan exposes no saved-side action');
  await scan.getByRole('button',{name:'清除核对',exact:true}).click();
  assert.match(await scan.getByRole('status').textContent(),/尚未核对/);
  assert.equal(await comparison.getByRole('button',{name:'定位当前稿首处改动',exact:true}).count(),0);
  // Pause before the first batch. Prioritizing the second of three matches must
  // leave two gaps, then normal continuation must fill just those gaps.
  await unchanged();
  const control = name => scan.getByRole('button',{name,exact:true});
  await query.fill('昔');
  await control('核对各章改动').click();
  await control('定位首个失败章节').click();
  const failed=rows.getByRole('region',{name:'本章核对结果',exact:true});
  await failed.getByText(/核对失败.*500 处/).waitFor();
  assert.equal(await rows.count(),1);
  assert.ok(await control('重试全部失败章节').isDisabled());
  const todo = comparison.getByRole('region',{name:'待处理章节清单',exact:true});
  const todoButton = name => todo.getByRole('button',{name,exact:true});
  const repeat=failed.getByRole('button',{name:'重试本章',exact:true});
  await capture(repeat,'failed');
  await repeat.click();
  await failed.getByText(/已核对 2 次/).waitFor();
  await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='本章核对结果');
  assert.match(await failed.textContent(),/重试后仍失败/);
  await todoButton('仅列失败').click();
  assert.match(await todo.textContent(),/已尝试 2 次.*超限章.*500 处/);
  const ready=page.waitForEvent('download');
  await todoButton('下载待处理清单').click();
  const todoFile=await ready;
  assert.equal(todoFile.suggestedFilename(),'待处理章节清单.txt');
  const txt=path.join(runsDir,'todo.txt');
  await todoFile.saveAs(txt);
  const snapshot=await readFile(txt,'utf8');
  assert.match(snapshot,/仅列失败 · 共 1 章/);
  assert.match(snapshot,/核对失败 · 已核对 2 次[\s\S]*超限章[\s\S]*500 处/);
  assert.doesNotMatch(snapshot,/昔|锚|too-many|PRIVATE_REVIEW_SENTINEL/);
  assert.equal(await failed.getByRole('button',{name:/定位.*首处改动/}).count(),0);
  await unchanged();
  await query.fill('甲');
  assert.equal(await failed.count(),0);
  assert.equal(await todo.count(),0);
  const press = locator => locator.evaluate(el => el.click());
  const pending = control('只看未核对章节');
  const clockStart = Date.now();
  await page.clock.install({time:new Date(clockStart)});
  // First pause before any task runs. The real over-limit chapter is then
  // prioritized, making it the only failed task among four untouched entries.
  await query.fill('。');
  assert.equal(await rows.count(),5);
  await page.clock.pauseAt(new Date(clockStart+1000));
  await press(control('核对各章改动'));
  await press(control('暂停核对'));
  await page.clock.resume();
  await rows.last().getByRole('button',{name:'优先核对本章'}).click();
  await scan.getByText(/优先核对失败/).waitFor();
  const preview=todo.getByRole('region',{name:'已选核对预览',exact:true});
  const choose=n=>todo.getByText(`勾选第 ${n} 项`,{exact:true}).click();
  const openPreview=async()=>{
    await todoButton('预览已选核对').click();
    await page.waitForFunction(()=>document.activeElement?.textContent==='已选核对预览');
    assert.ok(await preview.getByRole('heading').evaluate(el=>{
      const r=el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
    }));
  };
  await choose(5);await choose(4);await choose(2);
  await todoButton('返回勾选操作').click();
  await page.waitForFunction(()=>document.activeElement?.textContent==='预览已选核对');
  await control('查看勾选范围').click();
  await page.waitForFunction(()=>document.activeElement?.textContent==='预览已选核对');
  await openPreview();
  assert.match(await preview.textContent(),/将核对 3 章.*未核对 2 章.*失败 1 章/);
  const planned=await preview.getByRole('listitem').allTextContents();
  assert.deepEqual(planned.map(line=>Number(line.match(/目标：第 (\d+) 章/)[1])),[2,4,5]);
  await capture(preview.getByRole('heading'),'preview');
  await todoButton('取消预览').click();
  await page.waitForFunction(()=>document.activeElement?.textContent==='预览已选核对');
  await unchanged();
  assert.match(await scan.textContent(),/已核对 1 \/ 5 章/);
  await openPreview();
  await todoButton('确认核对已选').click();
  await scan.getByText(/已选核对结束.*已处理 3 \/ 3 章.*核对成功 1 章.*失败 1 章.*不适用 1 章/).waitFor();
  assert.equal(await todo.getByRole('checkbox',{checked:true}).count(),0);
  assert.equal(await todo.getByRole('listitem').count(),3);
  assert.match(await rows.last().textContent(),/已核对 2 次/);
  assert.match(await rows.first().textContent(),/本章未核对/);
  assert.match(await rows.nth(2).textContent(),/本章未核对/);
  await capture(scan.getByRole('status'),'batch');
  const details=comparison.getByRole('region',{name:'最近批次明细',exact:true});
  const detailButton=name=>details.getByRole('button',{name,exact:true});
  const outcomes=details.getByRole('listitem');
  assert.equal(await outcomes.count(),3);
  assert.match(await outcomes.nth(1).textContent(),/不适用.*无此章.*当前新增章/);
  await detailButton('未执行').click();
  assert.equal(await outcomes.count(),0);
  assert.ok(await detailButton('下载批次明细').isDisabled());
  const pair=comparison.getByRole('region',{name:'两次批次对比',exact:true});
  assert.equal(await pair.count(),0);
  const resumeButton=detailButton('预览继续核对');
  assert.ok(await resumeButton.isDisabled());
  await detailButton('失败').click();
  assert.match(await outcomes.textContent(),/3\. 失败.*2 次.*超限章.*500 处/);
  await capture(outcomes,'result');
  const downloadResult=async suffix=>{
    const pendingFile=page.waitForEvent('download');
    await detailButton('下载批次明细').click();
    const file=await pendingFile;
    assert.equal(file.suggestedFilename(),'最近批次明细.txt');
    const dest=path.join(runsDir,suffix+'.txt');
    await file.saveAs(dest);
    return readFile(dest,'utf8');
  };
  const originalDetail=await downloadResult('first');
  assert.match(originalDetail,/导出范围 · 失败 · 共 1 章/);
  assert.match(originalDetail,/3\. 计划重试 · 失败 · 累计核对 2 次/);
  assert.doesNotMatch(originalDetail,/昔|锚|too-many|同名章|当前新增章|PRIVATE_REVIEW_SENTINEL/);
  // Even if the main list currently excludes failures, locate the original ID.
  await control('只看未核对章节').click();
  assert.equal(await rows.count(),2);
  await detailButton('定位结果章').click();
  await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='本章核对结果');
  assert.equal(await rows.count(),5);
  const located=rows.last().getByRole('region',{name:'本章核对结果'});
  assert.ok(await located.evaluate(el=>el===document.activeElement));
  await located.getByRole('button',{name:'重试本章'}).click();
  await located.getByText(/已核对 3 次/).waitFor();
  await located.getByRole('button',{name:'返回批次明细'}).click();
  await page.waitForFunction(()=>document.activeElement?.textContent==='最近批次明细');
  assert.equal(await detailButton('失败').getAttribute('aria-pressed'),'true');
  assert.match(await outcomes.textContent(),/2 次.*此后已再核对/);
  assert.equal(await downloadResult('after-retry'),originalDetail);
  await detailButton('前往待处理清单').click();
  await page.waitForFunction(()=>document.activeElement?.textContent==='待处理章节清单');
  await unchanged();
  await choose(1);await openPreview();
  const taskDownload=page.waitForEvent('download');
  await todoButton('下载待处理清单').click();
  const taskFile=await taskDownload;
  const filePath=path.join(runsDir,'all-after-selection.txt');
  await taskFile.saveAs(filePath);
  assert.match(await readFile(filePath,'utf8'),/全部待处理 · 共 3 章/);
  assert.equal(await preview.count(),1);
  assert.match(await outcomes.textContent(),/2 次.*此后已再核对/);

  // A real over-limit chapter remains retryable after an independent attempt.
  // Switching preview sources never transfers checklist choices.
  const follow=details.getByRole('region',{name:'继续核对预览',exact:true});
  await resumeButton.click();
  assert.equal(await preview.count(),0);
  await page.waitForFunction(()=>document.activeElement?.textContent==='继续核对预览');
  assert.match(await follow.textContent(),/首次核对 0、重试 1.*已尝试 3 次.*超限章.*500 处/);
  assert.equal(await detailButton('下一页预览').count(),0);
  assert.equal(await detailButton('清空本次选择').count(),0);
  await capture(follow,'followup');
  const choice=follow.getByRole('checkbox',{name:'继续核对第 1 项',exact:true});
  const confirm=detailButton('确认继续核对');
  await follow.getByText(/第 1 项 · 重试/).click();
  assert.equal(await choice.isChecked(),false);
  assert.ok(await confirm.isDisabled());
  await detailButton('取消继续核对').click();
  await page.waitForFunction(()=>document.activeElement?.textContent==='预览继续核对');
  assert.equal(await downloadResult('after-cancel'),originalDetail);
  assert.equal(await todo.getByRole('checkbox',{checked:true}).count(),1);
  await resumeButton.click();
  await detailButton('不适用').click();
  assert.equal(await follow.count(),0);
  assert.ok(await resumeButton.isDisabled());
  await detailButton('全部结果').click();
  await resumeButton.click();
  assert.match(await follow.textContent(),/本次选择 1 章.*已跳过 2 章/);
  assert.ok(await choice.isChecked());
  await confirm.click();
  await scan.getByText(/已选核对结束.*已处理 1 \/ 1 章.*失败 1 章/).waitFor();
  assert.equal(await outcomes.count(),1);
  assert.match(await outcomes.textContent(),/1\. 失败.*4 次.*超限章/);
  assert.equal(await todo.getByRole('checkbox',{checked:true}).count(),1);
  const replacement=await downloadResult('replaced');
  assert.match(replacement,/1\. 计划重试 · 失败 · 累计核对 4 次/);
  assert.doesNotMatch(replacement,/昔|锚|too-many|同名章|当前新增章|PRIVATE_REVIEW_SENTINEL/);
  // Compare the two real confirmed batches. Two chapters were outside the retry scope.
  const pairButton=name=>pair.getByRole('button',{name,exact:true});
  const pairItems=pair.getByRole('listitem');
  assert.match(await pair.textContent(),/仍失败 1 章.*本次未纳入 2 章/);
  await pairButton('展开批次对比').click();
  await page.waitForFunction(()=>document.activeElement?.textContent==='两次批次对比');
  await pairButton('失败已解决').click();
  assert.equal(await pairItems.count(),0);
  assert.ok(await pairButton('下载对比明细').isDisabled());
  await pairButton('本次未纳入').click();
  assert.equal(await pairItems.count(),2);
  assert.match(await pairItems.last().textContent(),/不适用.*当前新增章.*本次未纳入/);
  await control('只看未核对章节').click();
  await pairItems.last().getByRole('button',{name:'定位对比章'}).click();
  const omittedResult=rows.nth(3).getByRole('region',{name:'本章核对结果'});
  await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='本章核对结果');
  assert.ok(await omittedResult.evaluate(el=>el===document.activeElement));
  await omittedResult.getByRole('button',{name:'返回批次对比'}).click();
  await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='第 2 项批次对比');
  assert.ok(await pairItems.last().evaluate(el=>el===document.activeElement));
  assert.equal(await pairButton('本次未纳入').getAttribute('aria-pressed'),'true');
  await pairButton('仍失败').click();
  assert.match(await pairItems.textContent(),/上次第 3 项.*2 次.*本次第 1 项.*4 次.*当前失败/);
  await page.waitForFunction(()=>document.activeElement?.getAttribute('role')==='status' && document.activeElement.textContent.includes('仍失败'));
  assert.equal(await pairButton('下一页对比').count(),0);
  await capture(pairItems,'pair');
  await capture(pair.getByRole('status'),'pair-filter');
  const pairDownload=page.waitForEvent('download');
  await pairButton('下载对比明细').click();
  const pairFile=await pairDownload;
  assert.equal(pairFile.suggestedFilename(),'两次批次对比.txt');
  const pairPath=path.join(runsDir,'pair.txt');
  await pairFile.saveAs(pairPath);
  const pairText=await readFile(pairPath,'utf8');
  assert.match(pairText,/导出范围 · 仍失败 · 共 1 章/);
  assert.match(pairText,/上次第 3 项 · 失败 · 累计核对 2 次[\s\S]*本次第 1 项 · 失败 · 累计核对 4 次/);
  assert.doesNotMatch(pairText,/昔|锚|too-many|同名章|当前新增章|PRIVATE_REVIEW_SENTINEL|当前失败/);
  assert.equal(await downloadResult('after-comparison'),replacement);
  assert.equal(await todo.getByRole('checkbox',{checked:true}).count(),1);
  await unchanged();
  await resumeButton.click();
  await openPreview();
  assert.equal(await follow.count(),0);
  await query.fill('甲');
  assert.equal(await details.count(),0);
  assert.equal(await pair.count(),0);
  assert.equal(await preview.count(),0);
  assert.equal(await todo.count(),0);
  await page.clock.pauseAt(new Date(clockStart+60000));
  await press(control('核对各章改动'));
  await press(control('暂停核对'));
  await page.clock.resume();
  assert.equal(await todoButton('全部待处理').getAttribute('aria-pressed'),'true');
  await todoButton('仅列失败').click();
  assert.ok(await todoButton('下载待处理清单').isDisabled());
  await todoButton('仅列未核对').click();
  assert.equal(await todo.getByRole('listitem').count(),3);
  await capture(todo.getByRole('listitem').first(),'tasks');
  await todoButton('定位本章').nth(1).click();
  const secondTask=rows.nth(1).getByRole('region',{name:'本章核对结果'});
  await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='本章核对结果');
  assert.ok(await secondTask.evaluate(el=>el===document.activeElement));
  await secondTask.getByRole('button',{name:'返回待处理清单'}).click();
  await page.waitForFunction(()=>document.activeElement?.textContent==='待处理章节清单');
  assert.equal(await todo.getByRole('heading').evaluate(el=>{
    const r=el.getBoundingClientRect();
    return r.top>=0 && r.bottom<=innerHeight && document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)===el;
  }),true);
  await control('定位首个未核对章节').click();
  await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')?.includes('当前稿件第 1 章'));
  assert.equal(await rows.count(),3);
  assert.equal(await control('继续核对').isDisabled(),true);
  await comparison.getByRole('button',{name:'下一项差异',exact:true}).click();
  const second = rows.nth(1);
  const secondHeading = second.locator('h4.font-story');
  await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')?.includes('当前稿件第 2 章'));
  assert.ok(await secondHeading.evaluate(el=>el===document.activeElement));
  const selectedResult=second.getByRole('region',{name:'本章核对结果',exact:true});
  const prioritize=selectedResult.getByRole('button',{name:'优先核对本章',exact:true});
  await capture(prioritize,'pending');
  await prioritize.click();
  await selectedResult.getByText('本章已优先核对。').waitFor();
  await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='本章核对结果');
  assert.ok(await selectedResult.evaluate(el=>document.activeElement===el));
  assert.equal(await comparison.getByRole('button',{name:'优先核对本章',exact:true}).count(),2);
  assert.match(await scan.getByRole('status').textContent(),/已核对 1 \/ 3 章.*未核对 2 章/);
  assert.match(await selectedResult.textContent(),/本章已核对 1 次/);
  assert.equal(await todo.getByRole('listitem').count(),2);
  assert.doesNotMatch(await todo.textContent(),/目标：第 2 章/);
  await selectedResult.getByRole('button',{name:'返回跨章核对',exact:true}).click();
  await page.waitForFunction(()=>document.activeElement?.textContent==='跨章核对');
  assert.equal(await scan.getByRole('heading',{name:'跨章核对'}).evaluate(el=>{
    const r=el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
  }),true);
  await pending.click();
  assert.equal(await rows.count(),2);
  assert.equal(await rows.filter({hasText:'当前稿件第 2 章'}).count(),0);
  await control('显示全部匹配章节').click();
  await control('继续核对').click();
  await scan.getByText(/核对结束/).waitFor();
  assert.match(await scan.getByRole('status').textContent(),/已核对 3 \/ 3 章.*涉及改动 2 章.*仅上下文 1 章/);
  assert.doesNotMatch(await selectedResult.textContent(),/含重试/);
  await unchanged();
  await scan.getByRole('button',{name:'只看命中改动的章节',exact:true}).click();
  assert.equal(await rows.count(),2);assert.equal(await contextRow.count(),0);
  await comparison.getByRole('button',{name:/选择差异章节$/}).click();
  assert.equal(await list.getByRole('option').count(),2);await page.keyboard.press('Escape');await list.waitFor({state:'hidden'});
  assert.equal(await comparison.getByRole('button',{name:'上一项差异',exact:true}).isDisabled(),true);
  await comparison.getByRole('button',{name:'下一项差异',exact:true}).click();
  const heading=rows.nth(1).locator('h4.font-story');
  for(let i=0;i<25 && !await heading.evaluate(el=>document.activeElement===el);i++)await page.waitForTimeout(50);
  assert.equal(await heading.evaluate(el=>{
    const r=el.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
    return document.activeElement===el && r.top>=0 && r.bottom<=innerHeight && (hit===el || el.contains(hit));
  }),true,'next filtered chapter is focused and visible');
  assert.equal(await comparison.getByRole('button',{name:'下一项差异',exact:true}).isDisabled(),true);
  await scan.getByRole('button',{name:'显示全部匹配章节',exact:true}).click();assert.equal(await rows.count(),3);
  await scan.getByRole('button',{name:'只看命中改动的章节',exact:true}).click();assert.equal(await rows.count(),2);
  // A narrowed navigation list must never narrow the downloadable report.
  await comparison.getByRole('button',{name:'导出对比报告',exact:true}).click();
  const downloadReady=page.waitForEvent('download');
  await comparison.getByRole('button',{name:'下载 HTML报告',exact:true}).click();
  const download=await downloadReady;
  const reportFile=path.join(runsDir,'synthetic-scan.html');
  await download.saveAs(reportFile);
  assert.equal(await download.failure(),null);
  const html=await readFile(reportFile,'utf8');
  const bodies=await page.evaluate(markup=>{
    const doc=new DOMParser().parseFromString(markup,'text/html');
    return Array.from(doc.querySelectorAll('.chapter-body'),el=>el.textContent);
  },html);
  assert.deepEqual(bodies.sort(),[...chapters,...source.chapters].map(ch=>ch.body.replace(/\r\n/g,'\n')).sort());
  assert.doesNotMatch(html,/PRIVATE_REVIEW_SENTINEL|synthetic-missing-turn/);
  assert.equal(await rows.count(),2);
  await unchanged();
  const rowA=rows.filter({hasText:/当前稿件第 2 章/});
  const resultA=rowA.getByRole('region',{name:'本章核对结果',exact:true});
  const trigger=resultA.getByRole('button',{name:'定位当前稿首处改动',exact:true});
  const restore=page.getByRole('dialog',{name:'恢复正文片段',exact:true});
  const settings=restore.getByRole('region',{name:'正文片段恢复选择',exact:true});
  const reading=restore.getByRole('region',{name:'恢复后全文预览',exact:true});
  const action=name=>restore.getByRole('button',{name,exact:true});
  assert.match(await resultA.textContent(), /当前稿有 2 处命中涉及改动，首处为原文第 2 次命中/);
  await capture(trigger,'first');
  assert.ok(await trigger.evaluate(el=>{
    const r=el.getBoundingClientRect();
    return [r.top+2,r.bottom-2].every(y=>el.contains(document.elementFromPoint(r.left+r.width/2,y)));
  }), 'first-hit action is fully visible below the sticky navigation');
  const enter=async()=>{
    await trigger.click();await settings.waitFor();
    assert.match(await settings.textContent(),/仅恢复当前第 2 章/);
    assert.match(await settings.getByRole('region',{name:'命中定位',exact:true}).textContent(),/当前稿第 2 次命中/);
    assert.equal(await settings.getByRole('textbox',{name:'查找差异文字',exact:true}).inputValue(),'甲');
    assert.ok((await settings.getByRole('button',{name:/查找哪一侧$/}).textContent()).includes('当前正文'));
    assert.deepEqual(await settings.getByRole('article').evaluateAll(nodes=>nodes.map(el=>el.getAttribute('aria-label'))),['第 1 处正文差异']);
    assert.deepEqual(await settings.locator('[data-fragment-text]').allTextContents(),['甲','丁']);
    const mark=settings.locator('mark[data-fragment-hit="current"]');assert.equal(await mark.count(),1);
    assert.ok((await mark.evaluate(el=>{const range=document.createRange();range.setStart(el.parentElement,0);range.setEndBefore(el);return range.toString();})).endsWith('二号'));
    assert.equal(await settings.getByRole('checkbox').isChecked(),false);
    assert.equal(await action('预览恢复后全文').isDisabled(),true);
  };
  await enter();await action('取消恢复').click();await settings.waitFor({state:'hidden'});await comparison.waitFor();
  assert.equal(await rows.count(),2);assert.equal(await query.inputValue(),'甲');
  assert.equal(await scan.getByRole('button',{name:'显示全部匹配章节',exact:true}).count(),1);
  for(let i=0;i<25 && !await trigger.evaluate(el=>document.activeElement===el);i++)await page.waitForTimeout(50);
  assert.equal(await trigger.evaluate(el=>{
    const r=el.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
    return document.activeElement===el && r.top>=0 && r.bottom<=innerHeight && (hit===el || el.contains(hit));
  }),true,'cancel restores focused visible scan-card trigger');
  await unchanged();await enter();
  await settings.getByRole('checkbox').locator('xpath=ancestor::label[1]').click();
  await action('预览恢复后全文').click();await reading.waitFor();
  assert.deepEqual(await reading.locator('h4.font-story').allTextContents(),expected.map(ch=>ch.title));
  assert.deepEqual(await reading.locator('p.font-story').allTextContents(),expected.map(ch=>ch.body));
  assert.equal(await restore.evaluate(el=>el.scrollWidth<=el.clientWidth+1 && document.documentElement.scrollWidth<=innerWidth+1),true);
  await unchanged();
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
const runsDir = await mkdtemp(path.join(tmpdir(), 'talewick-chapter-hits-'));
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
  console.log(`PASS chapter hits (${width}x${height})`);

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
