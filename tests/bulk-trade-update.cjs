const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const base = process.env.JOURNAL_TEST_URL || 'http://127.0.0.1:8088';
const fixture = `Bulk Trade Update: 1
Trade ID: example-trade-id
Event ID: example-event-id
Expected Gross P&L: 4.880147
Gross P&L: 5.637300
Expected Fee: null
Fee: 0.757153 USDT
Expected Datetime: 2026-12-03T10:00:02
Datetime: 2026-12-03T10:00:04
Expected Price: 53500
Price: 53550.125
End Event
Event ID: entry
Expected Fee: null
Fee: 0
End Event
End Trade`;
(async()=>{
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH || '/usr/bin/chromium',args:['--no-sandbox']});
  try {
    const context = await browser.newContext({viewport:{width:393,height:850},isMobile:true,hasTouch:true,acceptDownloads:true});
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror',error=>pageErrors.push(error.message));
    page.on('dialog',dialog=>dialog.accept());
    await page.goto(base);
    await page.waitForFunction(()=>document.querySelector('.day-cell'));
    const initial = await page.evaluate(async()=>{
      const date='2026-12-03';
      const t=newBulkCryptoTrade({fields:{symbol:'BTCUSDT',direction:'Long',entryAt:date+'T09:00:01',entryPrice:53000,positionSize:1},rawText:'entry text'});
      Object.assign(t,{id:'example-trade-id',notes:'keep',bulkImportReceipt:'prior-receipt',events:[
        {id:'entry',type:'Entry',datetime:date+'T09:00:01',price:53000,quantity:1,realizedPnl:null,fee:null,reason:'',memo:'',rawText:'original entry'},
        {id:'example-event-id',type:'Final Exit',datetime:date+'T10:00:02',price:53500,quantity:1,realizedPnl:4.880147,fee:null,reason:'keep',memo:'keep',rawText:'original exit'},
      ],screenshots:[{id:'img',name:'fixture.webp',type:'image/webp',size:1,width:1,height:1,category:'Entry',
        blob:new Blob(['a'],{type:'image/webp'}),importImageRefs:[{eventId:'example-event-id',type:'Final Exit'}]}]});
      await dbPut('trades',t); await _initStorageCore();
      return bulkUpdateRevision(t);
    });
    await page.getByRole('button',{name:'データ管理'}).click();
    await page.getByRole('button',{name:'既存Trade一括更新'}).click();
    async function preview(text=fixture) {
      const again=page.getByRole('button',{name:'続けて解析'});
      if (await again.isVisible()) await again.click();
      await page.locator('#bulk-update-text').fill(text);
      await page.locator('#bulk-update-analyse').click();
      await page.waitForFunction(()=>!document.getElementById('bulk-update-text').disabled);
    }
    await preview();
    const checkboxes=page.locator('[data-bulk-update-event]');
    assert.equal(await checkboxes.nth(0).isChecked(),false);
    assert.equal(await checkboxes.nth(1).isChecked(),true);
    assert.equal(await page.locator('[data-bulk-update-all]').evaluate(el=>el.indeterminate),true);
    assert.equal(await page.evaluate(async()=>bulkUpdateRevision(await dbGet('trades','example-trade-id'))),initial);
    await page.locator('[data-bulk-update-all]').check();
    assert.equal(await checkboxes.nth(0).isChecked(),true);
    assert.match(await page.locator('#bulk-update-preview').innerText(),/未確定 → \+\$4\.88/);
    assert.equal(await page.locator('#bulk-update-dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
    if (process.env.BULK_UPDATE_CAPTURE) await page.screenshot({path:process.env.BULK_UPDATE_CAPTURE});
    await page.setViewportSize({width:320,height:780});
    assert.equal(await page.locator('#bulk-update-dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
    await page.locator('#bulk-update-text').fill(fixture+'\n');
    assert.equal(await page.locator('#bulk-update-save').isDisabled(),true);
    await preview();
    await page.locator('#bulk-update-save').click();
    await page.locator('#bulk-update-result').waitFor();
    assert.match(await page.locator('#bulk-update-result').innerText(),/未更新 1 Event[\s\S]*未選択/);
    assert.deepEqual(await page.evaluate(async()=>{
      const {events} = await dbGet('trades','example-trade-id');
      return [events[0].fee,events[1].fee];
    }),[0,null]);
    await preview();
    assert.equal(await checkboxes.nth(1).isDisabled(),true);
    assert.equal(await checkboxes.nth(0).isEnabled(),true);
    assert.match(await page.locator('#bulk-update-status').innerText(),/適用済み 1 · 競合・対象エラー 0/);
    await page.locator('[data-bulk-update-trade]').check();
    await page.locator('#bulk-update-save').click();
    await page.waitForFunction(()=>document.getElementById('bulk-update-status').textContent.includes('保存しました'));
    const result=page.locator('#bulk-update-result');
    const report=await result.innerText();
    for (const [label,count] of [['更新Trade',1],['更新Event',1],['更新フィールド',4],
      ['手数料補完',1],['既存値修正',3],['日時補正',1],['価格補正',1],['数量補正',0],['Gross P&L補正',1]]) {
      assert.ok(report.includes(label+'\n'+count+'件'),report);
    }
    assert.match(report,/未更新 1 Event[\s\S]*適用済み/);
    assert.match(report,/Net P&L\n\+\$4\.88/);
    if (process.env.BULK_UPDATE_RESULT_CAPTURE) {
      await page.setViewportSize({width:393,height:850});
      await page.screenshot({path:process.env.BULK_UPDATE_RESULT_CAPTURE});
    }
    console.log('PASS partial replay and result counts distinguish pending and applied Events');
    const outputs=await page.evaluate(async()=>{
      const t=await dbGet('trades','example-trade-id');
      const backup=await screenshotsForBackup(await dbSnapshot());
      const parsed=parseJournalBackup({format:'local-trading-journal',version:10,databaseVersion:5,exportedAt:new Date().toISOString(),stores:backup});
      const restore=screenshotStoresAsBlobs(parsed).trades.find(row=>row.id===t.id);
      await dbMergeMissing({trades:[{...restore,id:'restore-test'}]});
      const restored=await dbGet('trades','restore-test');
      const pine=buildPineExport([t],{symbol:'BTC',start:'2026-12-03',end:'2026-12-03',zone:'Asia/Tokyo'});
      const stats=computeStats([t]);
      return { net:getResolvedTradeState(t).netRealizedPnl, calendar:getRealizationsByDate(t)['2026-12-03'],
        reports:rptBuildPerfStats([t]).totalPnl, stats:stats.totalPnl,
        price:pine.markers.at(-1)[1], csv:csvExecutionLegs(t).at(-1), receipt:t.bulkImportReceipt, notes:t.notes,
        refs:t.screenshots[0].importImageRefs, image:await t.screenshots[0].blob.text(), raws:t.events.map(e=>e.rawText),
        restoredFields:[restored.events,restored.bulkUpdateEventReceipts,restored.screenshots[0].importImageRefs],
        expectedFields:[t.events,t.bulkUpdateEventReceipts,t.screenshots[0].importImageRefs], restoredImage:await restored.screenshots[0].blob.text() };
    });
    assert.equal(outputs.net,4.880147);
    assert.equal(outputs.calendar,4.880147);
    assert.equal(outputs.stats,4.880147);
    assert.equal(outputs.reports,4.88); // Existing reports round only their own aggregate.
    assert.equal(outputs.price,53550.125);
    assert.equal(outputs.csv.price,53550.125);
    assert.equal(outputs.csv.fees,.757153);
    assert.equal(outputs.receipt,'prior-receipt');
    assert.equal(outputs.notes,'keep');
    assert.deepEqual(outputs.refs,[{eventId:'example-event-id',type:'Final Exit'}]);
    assert.deepEqual(outputs.raws,['original entry','original exit']);
    assert.equal(outputs.image,'a');
    assert.deepEqual(outputs.restoredFields,outputs.expectedFields);
    assert.equal(outputs.restoredImage,'a');
    const download = page.waitForEvent('download');
    await page.evaluate(()=>{activeDate='2026-12-03';exportDayTradesCSV();});
    const csv=fs.readFileSync(await (await download).path(),'utf8');
    assert.match(csv,/sell,2026-12-03T10:00:04,53550\.125,1,0,0\.757153,example-trade-id/);
    await preview();
    assert.match(await page.locator('#bulk-update-status').innerText(),/適用済み/);
    assert.equal(await page.locator('#bulk-update-save').isDisabled(),true);
    console.log('PASS mobile selection, exact amounts, preview read-only, replay, calendar, reports, Pine, CSV and Backup');

    const secondTab=await context.newPage();
    await secondTab.goto(base);
    await secondTab.waitForFunction(()=>document.querySelector('.day-cell'));
    const secondPatch=`Bulk Trade Update: 1
Trade ID: example-trade-id
Event ID: example-event-id
Expected Fee: 0.757153
Fee: 0.75 USDT
End Event
End Trade`;
    await preview(secondPatch);
    await page.locator('[data-bulk-update-all]').check();
    await secondTab.evaluate(async()=>{
      const row=await dbGet('trades','example-trade-id');
      row.screenshots[0].blob=new Blob(['b'],{type:'image/webp'});
      await dbPut('trades',row);
    });
    await page.locator('#bulk-update-save').click();
    await page.waitForFunction(()=>document.getElementById('bulk-update-status').textContent.includes('保存できませんでした'));
    assert.match(await page.locator('#bulk-update-status').innerText(),/プレビュー後に変更/);
    assert.deepEqual(await page.evaluate(async()=>{
      const row=await dbGet('trades','example-trade-id');
      return [row.events[1].fee,await row.screenshots[0].blob.text()];
    }),[.757153,'b']);
    await preview(secondPatch.replace('Expected Fee: 0.757153','Expected Fee: 0'));
    assert.match(await page.locator('#bulk-update-preview').innerText(),/競合・対象エラー.*Expected が不一致/);
    assert.equal(await page.locator('#bulk-update-save').isDisabled(),true);
    await secondTab.close();
    console.log('PASS exact image bytes and concurrent tab writes are detected');

    await page.evaluate(async()=>{
      const source=await dbGet('trades','example-trade-id');
      const [entry,exit]=source.events;
      const missing={...exit,id:'partial',type:'Partial TP',datetime:'2026-12-03T09:30:00',quantity:.5,realizedPnl:null,fee:0};
      await dbPut('trades',{...source,id:'missing-gross',screenshots:[],bulkUpdateEventReceipts:[],
        events:[entry,missing,{...exit,quantity:.5}]});
    });
    await preview(`Bulk Trade Update: 1
Trade ID: missing-gross
Event ID: partial
Expected Price: 53550.125
Price: 53560
End Event
End Trade`);
    await page.locator('[data-bulk-update-all]').check();
    assert.match(await page.locator('[data-bulk-update-totals]').innerText(),/Gross P&L\n\+\$5\.64（登録済み分）[\s\S]*Net P&L\n未確定 → 未確定/);
    await page.locator('#bulk-update-save').click();
    await page.locator('#bulk-update-result').waitFor();
    assert.match(await page.locator('#bulk-update-result').innerText(),/Gross P&L\n\+\$5\.64（登録済み分）[\s\S]*Net P&L\n未確定/);
    console.log('PASS partial Gross is labeled in preview and results; Net stays unknown');

    const scale=await page.evaluate(async()=>{
      const date='2026-12-03';
      const trades=[], lines=['Bulk Trade Update: 1'];
      let fills=0, corrections=0;
      for (let i=0;i<25;i++) {
        const id='scale-'+i, count=i<13?4:3;
        const events=[];
        lines.push('Trade ID: '+id);
        for (let j=0;j<count;j++) {
          const end=j===count-1, open=j===0, eid='fill-'+j;
          events.push({id:eid,type:open?'Entry':end?'Final Exit':'Add Entry',datetime:date+'T09:0'+j+':01',
            price:100+i,quantity:end?count-1:1,realizedPnl:end?4.880147:null,fee:null,reason:'',memo:''});
          lines.push('Event ID: '+eid,'Expected Fee: null','Fee: -0.01 USD');
          if (end) lines.push('Expected Gross P&L: 4.880147','Gross P&L: 5.637300');
          lines.push('End Event'); fills++; corrections+=end?2:1;
        }
        lines.push('End Trade');
        trades.push({id,symbol:'BTCUSDT',type:'stock',side:'long',date,legs:[],events});
      }
      await appendNewTrades(trades);
      const text=lines.join('\n');
      const parsed=parseBulkTradeUpdate(text);
      const patches=new Map([...parsed].map(([id,map])=>[id,[...map.values()]]));
      const originals=await readBulkUpdateTrades(patches.keys());
      const receipt=await bulkImportReceiptForText(text);
      const input={patches,originals,receipt};
      const put=IDBObjectStore.prototype.put;
      let writes=0, failed=false;
      IDBObjectStore.prototype.put=function(...args){
        if (this.name==='trades' && ++writes===2) throw new Error('injected put failure');
        return put.apply(this,args);
      };
      try { await commitBulkTradeUpdate(input); } catch(error) { failed=error.message.includes('injected put failure'); }
      finally { IDBObjectStore.prototype.put=put; }
      const rolledBack=(await dbGet('trades',trades[0].id)).events.every(event=>event.fee===null);
      const concurrent=await Promise.allSettled([commitBulkTradeUpdate(input),commitBulkTradeUpdate(input)]);
      const rejected=concurrent.filter(item=>item.status==='rejected').length;
      const saved=concurrent.find(item=>item.status==='fulfilled').value;
      return {fills,corrections,failed,rolledBack,rejected,count:saved.length,
        allFees:saved.every(t=>t.events.every(e=>e.fee===-.01)),
        sameIds:saved.every(t=>t.events.every((e,i)=>e.id==='fill-'+i))};
    });
    assert.deepEqual(scale,{fills:88,corrections:113,failed:true,rolledBack:true,rejected:1,count:25,allFees:true,sameIds:true});
    assert.deepEqual(pageErrors,[]);
    console.log('PASS atomic rollback, concurrent save, 25 Trades / 88 Events / 113 corrections');
    console.log('5 tests passed');
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
