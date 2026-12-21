const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const base = process.env.JOURNAL_TEST_URL || 'http://127.0.0.1:8088';

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
    args: ['--no-sandbox'] });
  try {
    const context = await browser.newContext({ viewport:{width:360,height:780},isMobile:true,hasTouch:true });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(base);
    await page.waitForFunction(() => marketTracking && !marketSyncController);
    await page.evaluate(() => {
      openMarketData();
      const input = document.getElementById('market-file');
      // Simulate the native picker separately from delivery of its events.
      input.click = () => {};
      let visibility = 'visible';
      Object.defineProperty(document, 'visibilityState', { get: () => visibility });
      window.setTestVisibility = value => {
        visibility = value;
        document.dispatchEvent(new Event('visibilitychange'));
      };
      const currentDay = marketFloor(Date.now(), MARKET_DAY);
      window.testRestoreDay = offset => currentDay - offset * MARKET_DAY;
      window.testRestoreFile = (offset, name) => {
        const series = MARKET_SERIES['binance-oi'];
        const first = testRestoreDay(offset);
        const blocks = [first, first+MARKET_DAY, first+2*MARKET_DAY].map(day => marketDayRecord(series, day));
        for (const block of blocks) {
          block.status[0] = MARKET_STATUS.valid;
          block.columns[0][0] = 123.456789;
          block.columns[1][0] = 200;
        }
        blocks[0].status[1] = MARKET_STATUS.valid;
        blocks[0].columns[0][1] = 4;
        blocks[0].columns[1][1] = 8;
        blocks[0].status[2] = MARKET_STATUS.missing;
        blocks[0].retries = [[2,3,3,first+4*MARKET_DAY]];
        const manifest = {version:2,utc:true,series:marketBackupSeries(),
          period:[first,blocks[2].day],days:blocks.map(block=>[series.id,block.day,marketRetryRuns(block).length]),
          requested:MARKET_SYNC_ORDER.map(id=>[id,[]]),oiExpired:[]};
        return new File([marketBackupHeader(manifest), ...blocks.map(block=>marketEncodeDay(series,block))], name);
      };
      window.deliverRestoreFile = file => {
        const transfer = new DataTransfer();
        transfer.items.add(file);
        input.files = transfer.files;
        input.dispatchEvent(new Event('change'));
      };
    });
    const start = () => page.locator('#market-restore').click();
    const close = () => page.locator('#market-restore-close').click();
    const result = (id) => page.locator('#market-restore-'+id).innerText();
    const completed = () => page.waitForFunction(()=>document.getElementById('market-restore-dialog').open &&
      !document.getElementById('market-restore-close').disabled);
    // Cancel after visibility changes and verify the controls are released.
    await start();
    const picking = await page.evaluate(() => {
      setTestVisibility('hidden');
      setTestVisibility('visible');
      return marketRestorePicking && marketUtilityBusy && !marketSyncController;
    });
    assert.equal(picking,true);
    await page.evaluate(() => document.getElementById('market-file').dispatchEvent(new Event('cancel')));
    await page.waitForFunction(() => !marketUtilityBusy && !document.getElementById('market-restore').disabled);
    assert.equal(await page.locator('#market-restore-dialog').isVisible(),false);
    console.log('PASS background return during picker and picker cancellation');

    const name = '市場データ-'+'long_unbroken_name'.repeat(9)+'.ltjmd';
    await page.evaluate(async () => {
      const day = testRestoreDay(8);
      await marketWriteDay(MARKET_SERIES['binance-oi'],day,block=>{
        block.status.set([MARKET_STATUS.valid, MARKET_STATUS.missing]);
        block.columns[0][0]=456;
        block.columns[1][0]=789;
        block.retries=[[1,2,4,day+MARKET_DAY]];
      });
      const original = marketBackupManifest;
      marketBackupManifest = async (...args) => {
        await new Promise(done=>{window.releaseValidation=done;});
        return original(...args);
      };
      const write = marketWriteDay;
      marketWriteDay = async (...args) => {
        marketWriteDay=write;
        await new Promise(done=>{window.releaseWrite=done;});
        return write(...args);
      };
      window.resetValidation=()=>{ marketBackupManifest=original; };
    });
    await start();
    await page.evaluate(name=>{
      setTestVisibility('hidden');
      setTestVisibility('visible'); // visibilitychange before native change
      deliverRestoreFile(testRestoreFile(8,name));
    },name);
    await page.waitForFunction(()=>typeof window.releaseValidation==='function');
    assert.match(await result('status'),/検証中/);
    assert.equal(await page.locator('#market-restore-close').isDisabled(),true);
    await page.evaluate(()=>{resetValidation();releaseValidation();});
    await page.waitForFunction(()=>typeof window.releaseWrite==='function');
    assert.match(await result('status'),/復元中/);
    assert.equal(await page.evaluate(async ()=>{
      setTestVisibility('hidden');
      setTestVisibility('visible'); // change before visibilitychange
      return marketUtilityBusy && !marketSyncController;
    }),true);
    await page.evaluate(()=>releaseWrite());
    await completed();
    assert.deepEqual(await Promise.all(['read','added','skipped','repaired','saved','failed','remaining'].map(result)),
      ['5件','3件','1件','1件','4件','0件','0件']);
    assert.equal(await result('filename'),name);
    assert.equal(await page.evaluate(()=>{
      const dialog=document.getElementById('market-restore-dialog');
      return dialog.scrollWidth<=dialog.clientWidth+1;
    }),true);
    const stored = await page.evaluate(async () => {
      const block=await marketRead('days',['binance-oi',testRestoreDay(8)]);
      return {price:block.columns[0][0],status:Array.from(block.status.slice(0,3)),retries:block.retries.map(r=>r.slice(0,3))};
    });
    assert.deepEqual(stored,{price:456,status:[1,1,3],retries:[[2,3,3]]});
    await page.evaluate(() => { setTestVisibility('hidden'); setTestVisibility('visible'); });
    await page.waitForFunction(() => !marketSyncController);
    assert.match(await result('status'),/完了/);
    await close();
    await start();
    await page.evaluate(name => {
      deliverRestoreFile(testRestoreFile(8,name));
      setTestVisibility('visible');
    },name);
    await completed();
    assert.deepEqual(await Promise.all(['added','skipped','repaired'].map(result)),['0件','5件','0件']);
    assert.match(await result('status'),/完了/);
    await close();
    console.log('PASS event orders, visible progress, duplicate accounting, retry preservation and 360px result retention');

    const other = await context.newPage();
    await other.goto(base);
    await other.waitForFunction(()=>marketTracking&&!marketSyncController);
    await other.evaluate(() => {
      void navigator.locks.request(MARKET_LOCK, async () => {
        await new Promise(done=>{window.releaseOtherTab=done;});
      });
    });
    await other.waitForFunction(()=>typeof window.releaseOtherTab==='function');
    await start();
    await page.evaluate(()=>deliverRestoreFile(testRestoreFile(10,'lock.ltjmd')));
    await completed();
    assert.match(await result('reason'),/別タブ/);
    await close();
    await other.evaluate(()=>releaseOtherTab());
    await other.close();
    console.log('PASS another tab holding the write lock returns an explicit result');

    await start();
    await page.evaluate(()=>deliverRestoreFile(new File(['invalid'],'broken.ltjmd')));
    await completed();
    assert.match(await result('status'),/失敗/);
    assert.match(await result('reason'),/バックアップ/);
    assert.equal(await result('saved'),'0件');
    await close();
    await page.evaluate(()=>{
      const estimate = navigator.storage.estimate;
      window.resetRestoreEstimate=()=>{navigator.storage.estimate=estimate;};
      navigator.storage.estimate=async()=>({usage:99_999_999,quota:100_000_000});
    });
    await start();
    await page.evaluate(()=>deliverRestoreFile(testRestoreFile(12,'quota.ltjmd')));
    await completed();
    assert.match(await result('reason'),/容量が不足/);
    assert.deepEqual(await Promise.all(['read','saved','remaining'].map(result)),['5件','0件','5件']);
    await page.evaluate(()=>resetRestoreEstimate());
    await close();
    await page.evaluate(()=>{
      const write=marketWriteDay;
      let calls=0;
      marketWriteDay=(...args)=>{
        if(++calls===2) {
          marketWriteDay=write;
          return Promise.reject(new DOMException('test quota','QuotaExceededError'));
        }
        return write(...args);
      };
    });
    await start();
    await page.evaluate(()=>deliverRestoreFile(testRestoreFile(16,'partial.ltjmd')));
    await completed();
    assert.match(await result('status'),/一部保存/);
    assert.match(await result('reason'),/同じファイルを再実行/);
    assert.deepEqual(await Promise.all(['read','saved','failed','remaining'].map(result)),['5件','3件','1件','1件']);
    await close();
    await start();
    await page.evaluate(()=>deliverRestoreFile(testRestoreFile(16,'partial.ltjmd')));
    await completed();
    assert.deepEqual(await Promise.all(['added','skipped','remaining'].map(result)),['2件','3件','0件']);
    assert.match(await result('status'),/完了/);
    assert.deepEqual(errors,[]);
    console.log('PASS malformed file, insufficient space, committed and unprocessed counts, and safe retry');
    console.log('4 tests passed');
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
