import assert from 'node:assert/strict';
import {runBatchScenario} from './scan-results-fixture.mjs';

await runBatchScenario(async ({
  page, query, width, height, scan, checklist, preview, panel, ids, result, calls, press,
  scanButton, listButton, batchButton, focused, finishSlices, allItems, download, assertChapterOrder, requests, errors,
}) => {
  const follow=page.getByRole('region',{name:'继续核对预览',exact:true});
  const followButton=name=>follow.getByRole('button',{name,exact:true});
  const toggle=async box=>{
    assert.equal(await box.isEnabled(),true);
    const wasChecked=await box.isChecked();
    await box.locator('xpath=ancestor::label[1]').click();
    await page.clock.runFor(1);
    assert.equal(await box.isChecked(),!wasChecked);
  };
  const followIds=async()=>{
    while(await followButton('上一页预览').count() && await followButton('上一页预览').isEnabled())await press(followButton('上一页预览'));
    const found=[];
    for(;;){
      for(const box of await follow.getByRole('checkbox').all()){
        const text=await box.evaluate(el=>el.closest('[role=group][aria-label$=详情]')?.textContent||'');
        const match=text.match(/合成章(\d+)/);assert.ok(match,text);found.push('batch-'+match[1]);
        assert.equal(await box.isChecked(),true,'each new preview defaults to selected');
      }
      if(!await followButton('下一页预览').count() || await followButton('下一页预览').isDisabled())break;await press(followButton('下一页预览'));
    }
    return found;
  };
  const selectedIds=async()=>{
    while(await listButton('上一页').isEnabled())await press(listButton('上一页'));
    const found=[];
    for(;;){
      found.push(...await checklist.getByRole('checkbox').evaluateAll(boxes=>boxes.filter(box=>box.checked).map(box=>'batch-'+box.closest('li').textContent.match(/合成章(\d+)/)[1])));
      if(await listButton('下一页').isDisabled())break;await press(listButton('下一页'));
    }
    return found;
  };
  // Ordinary scan pauses early: initial failures coexist with truly never-scanned chapters.
  await press(scanButton('核对各章改动'));await page.clock.runFor(16);await press(scanButton('暂停核对'));
  const initial=await calls();assert.ok(initial.length>=3&&initial.length<=8);
  assert.deepEqual(initial.map(call=>call.id),ids.slice(0,initial.length));
  await press(listButton('全选筛选结果'));assert.deepEqual(await selectedIds(),ids);
  await press(listButton('预览已选核对'));await press(preview.getByRole('button',{name:'确认核对已选',exact:true}));
  await page.clock.runFor(16);await press(scanButton('停止已选核对'));await panel.waitFor();
  const stopped=await calls(),processed=stopped.length-initial.length;
  assert.ok(processed>=3&&processed<=8);assert.deepEqual(stopped.slice(initial.length).map(call=>call.id),ids.slice(0,processed));
  const originalSnapshot=await allItems();assert.equal(originalSnapshot.length,24);
  // Resolve one snapshot-unprocessed chapter independently, without mutating its frozen row.
  await press(result(ids[8]).getByRole('button',{name:'优先核对本章',exact:true}));await finishSlices();
  // Fault injection makes first attempt fail; explicit retry resolves it.
  await press(result(ids[8]).getByRole('button',{name:'重试本章',exact:true}));await finishSlices();
  assert.equal((await calls()).at(-1).result.status,'matched');
  // Select all remaining checklist rows, then filter it to failures. Follow-up ignores both.
  await press(listButton('全选筛选结果'));
  // Leave the last pending chapter unchecked. A stopped follow-up must not add it.
  while(await listButton('下一页').isEnabled())await press(listButton('下一页'));
  await toggle(checklist.getByRole('checkbox').last());
  const selectedBefore=await selectedIds();
  assert.ok(!selectedBefore.includes(ids.at(-1)));
  assert.ok(selectedBefore.includes(ids[0]));assert.ok(selectedBefore.includes(ids[9]));
  await press(listButton('仅列失败'));
  await press(batchButton('未执行'));
  const snapshotBefore=await allItems(),beforePreview=await calls();
  await press(batchButton('预览继续核对'));await follow.waitFor();
  await focused(follow.getByRole('heading'));
  const candidates=ids.slice(processed).filter(id=>id!==ids[8]);
  assert.ok(candidates.length>8);
  assert.deepEqual(await followIds(),candidates,'result filter across all pages; excludes resolved chapter09 and ignores checklist filter');
  await press(followButton('取消继续核对'));
  assert.equal(await follow.count(),0);assert.deepEqual(await calls(),beforePreview);
  assert.deepEqual(await allItems(),snapshotBefore,'cancel preserves frozen results');
  await press(batchButton('预览继续核对'));
  await press(followButton('清空本次选择'));
  assert.equal(await followButton('确认继续核对').isDisabled(),true);
  await press(followButton('全选可处理章'));
  const excluded=[candidates[0],candidates[8]];
  await toggle(follow.getByRole('checkbox',{name:'继续核对第 1 项',exact:true}));
  await press(followButton('查看下页待选章'));
  await focused(follow.getByText(/第 2 \/ \d+ 页/));
  await toggle(follow.getByRole('checkbox',{name:'继续核对第 9 项',exact:true}));
  await press(followButton('上一页预览'));
  assert.equal(await follow.getByRole('checkbox',{name:'继续核对第 1 项',exact:true}).isChecked(),false);
  const queue=candidates.filter(id=>!excluded.includes(id));
  const beforeConfirm=await calls();assert.deepEqual(beforeConfirm,beforePreview,'selection itself does not scan');
  await followButton('确认继续核对').evaluate(el=>{el.click();el.click();});
  await page.clock.runFor(17);
  await press(scanButton('停止已选核对'));await panel.waitFor();
  const firstFollow=(await calls()).slice(beforeConfirm.length);
  assert.ok(firstFollow.length>0&&firstFollow.length<queue.length);
  assert.deepEqual(firstFollow.map(call=>call.id),queue.slice(0,firstFollow.length));
  // Truly pending chapters get attempt 1; a pre-existing failure gets its next attempt.
  for(const call of firstFollow){const old=beforeConfirm.filter(x=>x.id===call.id).length;assert.equal(call.attempt,old+1);}
  await press(batchButton('全部结果'));
  assert.match(await scan.textContent(),/剩余 \d+ 章未执行/);
  const replacement=await allItems();assert.equal(replacement.length,queue.length,'confirmation replaces snapshot with chosen candidates only');
  replacement.forEach((text,i)=>assert.ok(text.includes('合成章'+queue[i].slice(-2))));
  const output=await download();
  assertChapterOrder(output,queue);
  for(const id of excluded) assert.ok(!output.includes('合成章'+id.slice(-2)));
  await press(listButton('全部待处理'));
  const executed=new Set(firstFollow.map(call=>call.id));
  assert.deepEqual(await selectedIds(),selectedBefore.filter(id=>!executed.has(id)),'only executed chapters lose old checklist selection');
  for(const id of excluded)assert.ok((await selectedIds()).includes(id));
  assert.ok((await selectedIds()).includes(ids[0]),'filter-hidden failed chapter remains selected');
  // Stop then continue again from the new snapshot, retaining its full all-results candidate order.
  const beforeResume=await calls();
  const resumeQueue=queue.filter(id=>{const last=beforeResume.filter(call=>call.id===id).at(-1);return !last||last.result.status==='error';});
  await press(batchButton('预览继续核对'));assert.deepEqual(await followIds(),resumeQueue);
  const retryCount=resumeQueue.filter(id=>beforeResume.some(call=>call.id===id)).length;
  assert.match(await follow.getByRole('status').textContent(),new RegExp(`首次核对 ${resumeQueue.length-retryCount}、重试 ${retryCount}`));
  await press(followButton('取消继续核对'));assert.deepEqual(await calls(),beforeResume);
  assert.deepEqual(await allItems(),replacement);
  await press(batchButton('预览继续核对'));await press(followButton('确认继续核对'));await finishSlices();
  const resumed=(await calls()).slice(beforeResume.length);
  assert.deepEqual(resumed.map(call=>call.id),resumeQueue);
  for(const call of resumed)assert.equal(call.attempt,beforeResume.filter(x=>x.id===call.id).length+1);
  await press(listButton('全部待处理'));
  assert.deepEqual(await selectedIds(),selectedBefore.filter(id=>!queue.includes(id)));
  await press(batchButton('全部结果'));assert.equal((await allItems()).length,resumeQueue.length);
  // Unprocessed remainder first attempts now fail; these remain eligible for another preview.
  await press(batchButton('失败'));await press(batchButton('预览继续核对'));await follow.waitFor();
  const beforeInvalidation=await calls();await query.fill('changed-query');await page.clock.runFor(100);
  assert.equal(await follow.count(),0);assert.equal(await panel.count(),0);
  assert.equal(await page.getByRole('button',{name:'确认继续核对',exact:true}).count(),0);
  assert.deepEqual(await calls(),beforeInvalidation);
  assert.equal(await page.getByLabel('合成恢复调用',{exact:true}).textContent(),'[]');
  assert.equal(await page.evaluate(()=>window.__readScanFixture()),await page.evaluate(()=>window.__scanFixture));
  assert.deepEqual(requests,[]);assert.deepEqual(errors,[]);
  if(process.env.TALEWICK_SCREENSHOT)await page.screenshot({path:process.env.TALEWICK_SCREENSHOT,fullPage:true});
  console.log(`PASS scan follow-up (${width}x${height}): snapshot-filter pages, cancel, exclusions, ordered confirmation, stop/resume, preserved selections, invalidation`);
});
