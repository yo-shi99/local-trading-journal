const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const base = process.env.JOURNAL_TEST_URL || 'http://127.0.0.1:8088';
const long=fs.readFileSync('docs/chatgpt-format.md','utf8').match(/```text\n(Legacy Trade History Restore: 1[\s\S]*?)\n```/)[1];
const short=long.slice(long.indexOf('Trade ID:')).replace('legacy-long-example','legacy-short-example')
  .replace(/Event: Partial SL[\s\S]*?End Event\n/,'').replace('\nEntry Quantity: 2','\nEntry Quantity: 1').replace('Price: 109','Price: 92');
const text=long+'\n'+short;
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH || '/usr/bin/chromium',args:['--no-sandbox']});
  try {
    const page=await browser.newPage({viewport:{width:393,height:850},isMobile:true,hasTouch:true});
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    page.on('dialog',dialog=>dialog.accept());
    await page.goto(base);
    await page.waitForFunction(()=>document.querySelector('.day-cell'));
    await page.evaluate(async()=>{
      for(const direction of ['Long','Short']){
        const t=newBulkCryptoTrade({fields:{symbol:'BTCUSDT',direction,entryAt:'2026-12-05T09:00:00',entryPrice:100,positionSize:2,
          stopLossPrice:95,takeProfitPrice:110,entryReason:'keep',review:'review'},rawText:'original'});
        Object.assign(t,{id:'legacy-'+direction.toLowerCase()+'-example',notes:'keep note',screenshots:[
          {id:'photo',name:'photo.webp',type:'image/webp',size:1,width:1,height:1,category:'Exit',
            blob:new Blob(['x'],{type:'image/webp'}),importImageRefs:[{type:'Exit Review'}]}]});
        Object.assign(t.cryptoJournal,{exitAt:'2026-12-05T11:00:00',realizedPnl:5,result:'Win'});
        t.exitUpdate={reason:'saved exit reason',memo:'saved exit memo',review:'saved exit review',rawText:'saved exit raw'};
        await dbPut('trades',t);
      }
      await _initStorageCore();renderStats();renderTrades();
    });
    const stats=page.locator('#stats-bar .stat-primary');
    assert.match(await stats.innerText(),/Net P&L\n未確定/i);
    await page.getByRole('button',{name:'データ管理'}).click();
    await page.getByRole('button',{name:'旧Tradeの約定履歴復元'}).click();
    async function preview(input=text){
      await page.locator('#bulk-update-text').fill(input);
      await page.locator('#bulk-update-analyse').click();
      await page.waitForFunction(()=>!document.getElementById('bulk-update-text').disabled);
    }
    const status=page.locator('#bulk-update-status'),save=page.locator('#bulk-update-save');
    await preview(text.replace('Expected 登録損益（Gross・Net不明）: 5','Expected 登録損益（Gross・Net不明）: 6'));
    assert.match(await status.innerText(),/旧登録損益/);
    assert.equal(await save.isDisabled(),true);
    await preview();
    assert.match(await status.innerText(),/2 Trade/);
    assert.match(await page.locator('#bulk-update-preview').innerText(),/Closed · 旧形式 → Closed · Full History/);
    assert.match(await page.locator('#bulk-update-preview').innerText(),/未確定 → \+\$4\.80/);
    assert.equal(await page.locator('#bulk-update-dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
    if(process.env.LEGACY_RESTORE_CAPTURE) await page.screenshot({path:process.env.LEGACY_RESTORE_CAPTURE});
    await page.evaluate(async()=>{
      const t=await dbGet('trades','legacy-short-example');
      t.notes='changed after preview';
      await dbPut('trades',t);
    });
    await save.click();
    await page.waitForFunction(()=>document.getElementById('bulk-update-status').textContent.includes('プレビュー後に変更'));
    assert.equal(await page.evaluate(async()=> (await dbGet('trades','legacy-long-example')).events),undefined);
    console.log('PASS conflicting Trade aborts the entire restoration without writing the other Trade');

    await preview();
    const snapshot=await page.evaluate(async()=>await screenshotsForBackup(await dbSnapshot()));
    await page.evaluate(()=>{
      window.restoreTestPut=IDBObjectStore.prototype.put;
      let count=0;
      IDBObjectStore.prototype.put=function(...args){
        if(this.name==='trades' && ++count===2) throw new Error('injected put failure');
        return window.restoreTestPut.apply(this,args);
      };
    });
    await save.click();
    await page.waitForFunction(()=>document.getElementById('bulk-update-status').textContent.includes('injected put failure'));
    await page.evaluate(()=>{IDBObjectStore.prototype.put=window.restoreTestPut;});
    assert.deepEqual(await page.evaluate(async()=>await screenshotsForBackup(await dbSnapshot())),snapshot);
    console.log('PASS second write failure rolls back all Trades');

    await preview();
    await save.click();
    await page.getByRole('heading',{name:'復元結果'}).waitFor();
    assert.match(await status.innerText(),/2 Trade \/ 3 Event/);
    assert.match(await stats.innerText(),/Net P&L\n\+\$12\.70/i);
    const stored=await page.evaluate(async()=>{
      const all=await screenshotsForBackup(await dbSnapshot());
      const parsed=parseJournalBackup({format:'local-trading-journal',version:10,databaseVersion:5,exportedAt:new Date().toISOString(),stores:all});
      return parsed.trades.map(t=>({id:t.id, events:t.events.map(e=>e.type), audit:t.legacyHistoryRestoration.realizedPnl,
        gross:getResolvedTradeState(t).grossRealizedPnl,net:getResolvedTradeState(t).netRealizedPnl,
        journal:t.cryptoJournal,screenshots:t.screenshots,notes:t.notes,exitUpdate:t.exitUpdate}));
    });
    assert.deepEqual(stored.map(t=>[t.id,t.events,t.audit,t.gross,t.net]),[
      ['legacy-long-example',['Partial SL','Final Exit'],5,5,4.8],
      ['legacy-short-example',['Final Exit'],5,8,7.9],
    ]);
    for(const t of stored){
      const prior=snapshot.trades.find(row=>row.id===t.id);
      assert.deepEqual(t.screenshots,prior.screenshots);
      assert.equal(t.notes,prior.notes);
      assert.deepEqual(t.exitUpdate,prior.exitUpdate);
      for(const key of ['entryReason','review','analysisText','stopLossPrice','takeProfitPrice']){
        assert.equal(t.journal[key],prior.cryptoJournal[key]);
      }
    }
    await page.getByRole('button',{name:'続けて解析'}).click();
    await preview();
    assert.match(await status.innerText(),/復元済み/);
    assert.equal(await save.isDisabled(),true);
    assert.deepEqual(errors,[]);
    console.log('PASS multi-Trade restore, confirmed top-page Net, Backup v10 and preservation, replay rejected');
    console.log('3 tests passed');
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
