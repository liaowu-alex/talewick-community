import assert from 'node:assert/strict';
import {runBatchScenario} from './scan-results-fixture.mjs';

await runBatchScenario(async ({
  page, query, width, height, checklist, preview, panel, ids, result, calls, press,
  scanButton, listButton, batchButton, focused, finishSlices, allItems, download, assertChapterOrder, requests, errors,
}) => {
  const item=id=>panel.getByRole('listitem').filter({hasText:'合成章'+id.slice(-2)});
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
});
