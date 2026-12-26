import assert from 'node:assert/strict';
import {text as readText} from 'node:stream/consumers';
import {runBatchScenario} from './scan-results-fixture.mjs';

// Shared real-component fixture only; no production comparison helper supplies expected values.
await runBatchScenario(async ({page,query,width,height,checklist,preview,ids,result,calls,press,
  scanButton,listButton,focused,finishSlices,requests,errors})=>{
  const comparison=page.getByRole('region',{name:'两次批次对比',exact:true});
  const button=name=>comparison.getByRole('button',{name,exact:true});
  const labels=['全部变化','失败已解决','仍失败','本次失败','首次核对成功','重新核对成功','本次不适用','本次未执行','本次未纳入'];
  const rowId=text=>{const match=text.match(/合成章(\d+)/);assert.ok(match,text);return 'batch-'+match[1];};
  const entries=async()=>{
    while(await button('上一页对比').count() && await button('上一页对比').isEnabled())await press(button('上一页对比'));
    const texts=[];
    for(;;){
      texts.push(...await comparison.getByRole('listitem').allTextContents());
      if(!await button('下一页对比').count() || await button('下一页对比').isDisabled())break;
      await press(button('下一页对比'));
    }
    return texts.map(text=>text.replaceAll('此后已再核对，以上仍为两次批次当时结果。','')); // live badge is not frozen row data
  };
  const download=async()=>{
    const event=page.waitForEvent('download');await press(button('下载对比明细'));const file=await event;
    assert.equal(file.suggestedFilename(),'两次批次对比.txt');assert.equal(await file.failure(),null);
    const text=await readText(await file.createReadStream());
    for(const secret of ['PRIVATE_QUERY','PRIVATE_BODY','batch-','synthetic-source'])assert.ok(!text.includes(secret),secret);
    return text;
  };
  const assertOrder=(text,expected)=>{
    let previous=-1;for(const id of expected){const offset=text.indexOf('合成章'+id.slice(-2));assert.ok(offset>previous,id);previous=offset;}
  };
  const chooseAll=async(excludeLast=false)=>{
    if(await listButton('清空勾选').isEnabled())await press(listButton('清空勾选'));
    await press(listButton('全部待处理'));await press(listButton('全选筛选结果'));
    if(excludeLast){
      while(await listButton('下一页').isEnabled())await press(listButton('下一页'));
      const box=checklist.getByRole('listitem').filter({hasText:'合成章24'}).getByRole('checkbox');
      assert.equal(await box.isChecked(),true);
      await box.locator('xpath=ancestor::label[1]').click();await page.clock.runFor(1);
      assert.equal(await box.isChecked(),false);
    }
    await press(listButton('预览已选核对'));
    return (await preview.getByRole('listitem').allTextContents()).map(rowId);
  };
  const confirm=()=>press(preview.getByRole('button',{name:'确认核对已选',exact:true}));
  const cancel=()=>press(preview.getByRole('button',{name:'取消预览',exact:true}));
  const verifyFilters=async expected=>{
    for(const label of labels){
      await press(button(label));
      const rows=await entries(),want=label==='全部变化'?[...expected.keys()]:[...expected].filter(([,kind])=>kind===label).map(([id])=>id);
      assert.deepEqual(rows.map(rowId),want,label);
      for(const row of rows)assert.ok(row.includes(expected.get(rowId(row))),row);
      if(!want.length)assert.equal(await button('下载对比明细').isDisabled(),true);
    }
    await press(button('全部变化'));
  };

  // A paused ordinary run creates failures plus genuinely unprocessed chapters.
  await press(scanButton('核对各章改动'));await page.clock.runFor(16);await press(scanButton('暂停核对'));
  const initial=await calls();assert.ok(initial.length>=3&&initial.length<=8);
  assert.deepEqual(initial.map(call=>call.id),ids.slice(0,initial.length));
  assert.equal(await comparison.count(),0);
  const first=await chooseAll();assert.deepEqual(first,ids);
  await confirm();await finishSlices();
  assert.equal(await comparison.count(),0,'one completed confirmed batch is not two batches');
  const afterFirst=await calls();
  const errorsFirst=ids.filter(id=>afterFirst.filter(call=>call.id===id).at(-1).result.status==='error');
  // Second batch omits successful rows and chapter24; stop after one slice.
  const second=await chooseAll(true);assert.deepEqual(second,errorsFirst.filter(id=>id!==ids[23]));
  await cancel();assert.equal(await comparison.count(),0);assert.deepEqual(await calls(),afterFirst);
  assert.deepEqual(await chooseAll(true),second);await confirm();await page.clock.runFor(16);
  await press(scanButton('停止已选核对'));
  const afterSecond=await calls(),processed=afterSecond.length-afterFirst.length;
  assert.ok(processed>0&&processed<second.length);
  assert.deepEqual(afterSecond.slice(afterFirst.length).map(call=>call.id),second.slice(0,processed));
  await comparison.waitFor();
  assert.equal(await button('展开批次对比').isVisible(),true);
  assert.equal(await comparison.getByRole('button',{name:'定位对比章',exact:true}).count(),0,'new comparison starts collapsed');
  await press(button('展开批次对比'));
  const expected=new Map(ids.map(id=>[id,!second.includes(id)?'本次未纳入':second.indexOf(id)>=processed?'本次未执行':id===ids[0]?'仍失败':'失败已解决']));
  await verifyFilters(expected);
  const snapshot=await entries();assert.equal(snapshot.length,24);
  // Download on page 2 still includes all filtered pages, in stable union order.
  await press(button('查看上页对比'));await focused(comparison.getByRole('status'));
  const exported=await download();assertOrder(exported,ids);
  assert.ok(exported.includes('旧章03'));
  const beforeNavigation=await calls();
  await press(comparison.getByRole('button',{name:'定位对比章',exact:true}).first());await focused(result(ids[8]));
  await press(result(ids[8]).getByRole('button',{name:'返回批次对比',exact:true}));
  await focused(comparison.getByRole('listitem').first());assert.match(await comparison.textContent(),/第\s*2\s*\/\s*3\s*页/);
  await press(comparison.getByRole('button',{name:'定位对比章',exact:true}).first());
  await press(result(ids[8]).getByRole('button',{name:'上一项对比',exact:true}));await focused(result(ids[7]));
  await press(result(ids[7]).getByRole('button',{name:'下一项对比',exact:true}));await focused(result(ids[8]));
  await press(result(ids[8]).getByRole('button',{name:'返回批次对比',exact:true}));
  assert.deepEqual(await calls(),beforeNavigation);
  await press(button('仍失败'));assert.equal((await entries()).length,1);
  await page.evaluate(()=>{window.__originalURL=URL.createObjectURL;URL.createObjectURL=()=>{throw new Error('synthetic download failure');};});
  await press(button('下载对比明细'));await comparison.getByRole('alert').waitFor();
  await page.evaluate(()=>{URL.createObjectURL=window.__originalURL;delete window.__originalURL;});
  const failedExport=await download();
  assert.equal(await comparison.getByRole('alert').count(),0);
  assert.ok(failedExport.includes('合成章01'));assert.ok(!failedExport.includes('合成章09'));
  await press(button('定位对比章'));await focused(result(ids[0]));
  for(const name of ['上一项对比','下一项对比'])assert.equal(await result(ids[0]).getByRole('button',{name,exact:true}).isDisabled(),true);
  await press(result(ids[0]).getByRole('button',{name:'重试本章',exact:true}));await finishSlices();
  await press(result(ids[0]).getByRole('button',{name:'返回批次对比',exact:true}));
  assert.equal(await download(),failedExport,'single retry cannot rewrite comparison snapshots');
  assert.match(await comparison.textContent(),/此后已再核对/);
  await press(button('全部变化'));assert.deepEqual(await entries(),snapshot);
  // Resolve an unprocessed chapter outside the batch. Only its live hint should change.
  await press(button('本次未执行'));
  const pendingId=second[processed];
  const pendingRow=comparison.getByRole('listitem').first();
  assert.equal(rowId(await pendingRow.textContent()),pendingId);
  assert.match(await pendingRow.textContent(),/当前失败，可单独重试/);
  const unprocessedExport=await download();
  await press(pendingRow.getByRole('button',{name:'定位对比章'}));
  await press(result(pendingId).getByRole('button',{name:'重试本章',exact:true}));await finishSlices();
  await press(result(pendingId).getByRole('button',{name:'返回批次对比'}));
  assert.match(await pendingRow.textContent(),/本次未执行.*此后已再核对.*当前涉及改动/);
  assert.equal(await download(),unprocessedExport);
  await press(button('全部变化'));
  const afterLiveCheck=await entries();
  assert.deepEqual(afterLiveCheck.map(rowId),ids);
  // Cancellation preserves both snapshots and their exported bytes.
  const beforeCancel=await calls();await chooseAll();await cancel();assert.deepEqual(await calls(),beforeCancel);
  assert.deepEqual(await entries(),afterLiveCheck);assert.equal(await download(),exported);
  await press(button('收起批次对比'));assert.equal(await comparison.getByRole('button',{name:'定位对比章',exact:true}).count(),0);
  await press(button('展开批次对比'));assert.deepEqual(await entries(),afterLiveCheck);

  // Third batch rolls the pair: first-only chapters disappear, chapter24 appends after second-order rows.
  const third=await chooseAll();const beforeThird=await calls();await confirm();await finishSlices();
  assert.deepEqual((await calls()).slice(beforeThird.length).map(call=>call.id),third);
  assert.equal(await button('展开批次对比').isVisible(),true,'new completed batch resets collapse');
  await press(button('展开批次对比'));
  const union=[...second,...third.filter(id=>!second.includes(id))];
  const expectedThird=new Map(union.map(id=>[id,!third.includes(id)?'本次未纳入':id===ids[0]?'仍失败':'重新核对成功']));
  await verifyFilters(expectedThird);
  const thirdRows=await entries();assert.deepEqual(thirdRows.map(rowId),union);
  assert.ok(!union.includes(ids[1]));assert.equal(union.at(-1),ids[23]);
  assertOrder(await download(),union);
  if(process.env.TALEWICK_SCREENSHOT)await page.screenshot({path:process.env.TALEWICK_SCREENSHOT,fullPage:true});
  const finalCalls=await calls();await query.fill('changed-query');await page.clock.runFor(100);
  assert.equal(await comparison.count(),0);assert.equal(await page.getByRole('button',{name:'下载对比明细',exact:true}).count(),0);
  assert.deepEqual(await calls(),finalCalls);
  assert.equal(await page.evaluate(()=>window.__readScanFixture()),await page.evaluate(()=>window.__scanFixture));
  assert.equal(await page.getByLabel('合成恢复调用',{exact:true}).textContent(),'[]');
  assert.deepEqual(requests,[]);assert.deepEqual(errors,[]);
  console.log(`PASS batch comparison (${width}x${height}): pair lifecycle, filters, stop, pages, navigation, TXT, frozen retry, third-batch roll, invalidation`);
});
