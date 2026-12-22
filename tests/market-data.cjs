const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { chromium } = require('playwright');
const base = process.env.JOURNAL_TEST_URL || 'http://127.0.0.1:8088';

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
    args: ['--no-sandbox'] });
  try {
    const context = await browser.newContext({ viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true });
    await context.route(/^https:\/\/(api|fapi)\.binance\.com|^https:\/\/market-data\.grvt\.io/, route => route.abort());
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(base);
    await page.waitForFunction(() => marketTracking && !marketSyncController);
    await page.getByRole('button', { name: 'データ管理' }).click();
    await page.getByRole('button', { name: 'BTC市場データ管理' }).click();
    await page.waitForFunction(() => document.querySelectorAll('#market-series section').length === 5);
    assert.match(await page.locator('#market-plan').innerText(), /登録待ち/);
    assert.equal(await page.evaluate(() => {
      const dialog = document.getElementById('market-dialog');
      return dialog.scrollWidth <= dialog.clientWidth + 1;
    }), true);
    await page.getByRole('button', { name: '閉じる', exact: true }).click();
    console.log('PASS mobile management screen and automatic hold without BTC');

    const sync = await page.evaluate(async () => {
      const start = marketFloor(Date.now() - 3600000, 300000);
      const calls = [];
      window.testMarketCalls = calls;
      window.marketFailure = true;
      const originalFetch = marketFetch;
      window.restoreMarketFetch = () => { marketFetch = originalFetch; };
      marketFetch = async (series, from, to) => {
        calls.push(series.id);
        if (series.id === 'grvt-trade' && window.marketFailure) throw new MarketDataError('rate-limit', 'HTTP 429', Date.now() + 900000);
        return new Map(Array.from({length:(to-from)/series.step}, (_, i) => [from+i*series.step, {
          status:MARKET_STATUS.valid, values:series.fields.map(field => field==='trades'?1:100),
        }]));
      };
      const target = {from:start,to:start+300000};
      const baseline={start,lastSuccess:100,lastAttempt:Date.now()-60_000};
      await marketSetting('sync',baseline);
      await marketSync({range:target});
      const partial = await marketSetting('range-sync');
      const failure = await marketSetting('grvt-trade');
      const blocked = await marketSetting('grvt-mark');
      const before=calls.length;
      await marketSync({reason:'resume'});
      const after=calls.length;
      const untouched=JSON.stringify(await marketSetting('sync'))===JSON.stringify(baseline);
      await marketSync();
      const normalAfterFailure=(await marketSetting('binance-spot')).requested.some(([from,to])=>from===start&&to>target.to) &&
        !!(await marketSetting('range-sync')).range;
      window.marketFailure = false;
      const beforeRangeResume=calls.length;
      for (const id of ['grvt-trade','grvt-mark']) {
        await marketSetting(id, {...await marketSetting(id), retryAt:0});
      }
      await marketSync({resumeRange:true});
      const finished = await marketSetting('range-sync');
      const reused=calls.slice(beforeRangeResume).join(',')==='grvt-trade,grvt-mark';
      await marketSync();
      const ready=await marketSetting('sync');
      const admitted=await marketSetting('grvt-trade');
      let outcomes=[];
      for(const outcome of ['success','partial','network']){
        const lastAttempt=Date.now()-5*60*MARKET_MINUTE;
        await marketSetting('sync',{...ready,lastAttempt,lastSuccess:outcome==='success'?Date.now():100});
        await marketSetting('grvt-trade',{...admitted,code:outcome});
        let count=calls.length;
        await marketSync({reason:'resume'});
        outcomes.push(calls.length===count&&(await marketSetting('sync')).lastAttempt===lastAttempt);
      }
      await marketSetting('sync', {...ready,lastAttempt:Date.now()-MARKET_RESUME_DELAY-1000});
      await marketSync({reason:'resume'});
      return {partial:!!partial.range,failure:failure.code,blocked:blocked.code,noRetry:before===after,
        untouched,normalAfterFailure,finished:finished.range===null,oiFirst:calls[0],reused,outcomes,
        normalCovered:admitted.requested.some(([from,to])=>from===start&&to>target.to),
        resumed:(await marketSetting('sync')).lastAttempt>ready.lastAttempt};
    });
    assert.deepEqual(sync,{partial:true,failure:'rate-limit',blocked:'rate-limit',noRetry:true,untouched:true,normalAfterFailure:true,
      finished:true,oiFirst:'binance-oi',reused:true,outcomes:[true,true,true],normalCovered:true,resumed:true});
    console.log('PASS distinct normal and manual range clocks, host backoff, data reuse and six-hour resume');

    const recovery = await page.evaluate(async () => {
      const original = fetch;
      const originalSync = marketSync;
      const requested = [];
      const calls = [];
      const series=MARKET_SERIES['binance-spot'];
      const start=marketFloor(Date.now()-4*MARKET_MINUTE,MARKET_MINUTE);
      const signal=new AbortController().signal;
      let code = 429;
      try {
        restoreMarketFetch();
        fetch = async (url, options) => {
          requested.push([new URL(url).pathname,options.credentials,options.cache]);
          if (code === 0) throw new TypeError('simulated network');
          return new Response(code===200?'[]':'{}',{status:code});
        };
        for (code of [429,403,0,200]) {
          try { await marketFetch(series,start,start+series.step,signal); calls.push('recovered'); }
          catch(error){calls.push(error.code);}
        }
        const old = marketObservedStart;
        marketObservedStart = null;
        marketSync=async options=>{calls.push(options.reason);};
        const row = date=>newBulkCryptoTrade({fields:{symbol:'BTCUSDT',direction:'Long',entryAt:date,
          entryPrice:100,positionSize:1,entryFee:0},rawText:''});
        await appendNewTrades([row('2026-01-02T09:00:00')]);
        marketObserveTrades();
        await new Promise(resolve=>setTimeout(resolve,0));
        await appendNewTrades([row('2026-01-01T09:00:00')]);
        marketObserveTrades();
        await new Promise(resolve=>setTimeout(resolve,0));
        const floor=marketObservedStart;
        marketObservedStart=old;
        document.dispatchEvent(new Event('visibilitychange'));
        return {calls,requested,floor,tradeCount:load().length};
      } finally { fetch=original; marketSync=originalSync; }
    });
    assert.deepEqual(recovery.calls,['rate-limit','denied','network','recovered','trade','trade','resume']);
    assert.deepEqual(recovery.requested,Array.from({length:4},()=>['/api/v3/klines','omit','no-store']));
    assert.equal(recovery.floor,Date.parse('2025-12-31T00:00Z'));
    assert.equal(recovery.tradeCount,2);
    console.log('PASS public request isolation, network recovery, startup extension and visibility dispatch');

    const tab = await context.newPage();
    await tab.goto(base);
    await tab.waitForFunction(() => marketTracking && !marketSyncController);
    await page.evaluate(() => {
      window.holdMarketLock = new Promise(resolve => { window.releaseMarketLock = resolve; });
      window.marketLocked = false;
      void navigator.locks.request(MARKET_LOCK, async () => { window.marketLocked = true; await holdMarketLock; });
    });
    await page.waitForFunction(() => marketLocked);
    assert.match(await tab.evaluate(async () => { await marketSync(); return marketSyncResult; }), /別タブ/);
    await page.evaluate(() => releaseMarketLock());
    await tab.close();
    const safety = await page.evaluate(async () => {
      const day = marketFloor(Date.now()-2*MARKET_DAY,MARKET_DAY), series=MARKET_SERIES['binance-oi'];
      const value=123.4567890123;
      await marketApplyWindow(series,day,day,day+series.step,new Map([[day,{status:1,values:[value,100]}]]),3);
      await marketApplyWindow(series,day,day,day+series.step,new Map(),3);
      let rejected = false;
      try { await marketWriteDay(series,day,block=>{block.columns[0][0]=0; throw new Error('simulated abort');}); }
      catch { rejected = true; }
      const iterator=marketReadRange(series.id,day,day+series.step);
      const valueAfter=(await iterator.next()).value.columns[0][0];
      const estimate=navigator.storage.estimate;
      navigator.storage.estimate=async()=>({usage:99_999_999,quota:100_000_000});
      let quota;
      try { await marketCheckSpace(); } catch(error){quota=error.code;}
      navigator.storage.estimate=estimate;
      const now=marketFloor(Date.now(),300000);
      for (const id of MARKET_SYNC_ORDER) await marketSetting(id,{...await marketSetting(id),retryAt:0});
      marketFetch=async () => { marketPause(); return new Map(); };
      await marketSync({range:{from:day+series.step,to:day+3*series.step}});
      const paused = await marketSetting('range-sync');
      const loaded=load;
      load=()=>[];
      await marketSetting('sync',{start:now-10*MARKET_MINUTE,lastAttempt:1});
      const previous = (await marketSetting('sync')).lastAttempt;
      marketFetch=async () => new Map();
      await marketSync();
      load=loaded;
      return {rejected,valueAfter,quota,paused:paused.paused,queued:!!paused.range,
        independent:(await marketSetting('sync')).lastAttempt>previous &&
          !!(await marketSetting('range-sync')).range};
    });
    assert.deepEqual(safety,{rejected:true,valueAfter:123.4567890123,quota:'quota',paused:true,queued:true,independent:true});
    console.log('PASS cross-tab exclusion, abort recovery, atomic writes and quota isolation');

    const retry = await page.evaluate(async () => {
      const series=MARKET_SERIES['grvt-trade'], step=series.step, day=marketFloor(Date.now()-40*MARKET_DAY,MARKET_DAY);
      const base=day+MARKET_DAY;
      const window=(from,to,at,rows=new Map(),manual=false)=>marketApplyWindow(series,day,day+from*step,day+to*step,rows,3,at,manual);
      const get=()=>marketRead('days',[series.id,day]);
      const plan=async (at,force=false)=>marketWindows(series,await get(),day,day+3*step,{now:at,force}).length;
      await window(0,1,base);
      await window(1,2,base,new Map([[day+step,{status:1,values:[100,100,100,100,1,100,1]}]]));
      await window(2,3,base+10*MARKET_MINUTE);
      const early=await plan(base+MARKET_DAY-1);
      const first=await plan(base+MARKET_DAY);
      await window(0,1,base+MARKET_DAY);
      const one=(await get()).retries;
      const beforeFailure=JSON.stringify(one);
      const fetchBefore=marketFetch;
      let failureUnchanged=false;
      try {
        marketFetch=async()=>{ throw new MarketDataError('network','synthetic outage'); };
        await marketSyncSeries(series,day,day+3*step,{now:base+4*MARKET_DAY,force:false},new AbortController().signal);
      } catch(error) {
        failureUnchanged=error.code==='network'&&JSON.stringify((await get()).retries)===beforeFailure;
      } finally { marketFetch=fetchBefore; }
      const zero={status:MARKET_STATUS.zero,values:[100,100,100,100,0,0,0]};
      await window(2,3,base+MARKET_DAY+10*MARKET_MINUTE,new Map([[day+2*step,zero]]));
      let at=base+MARKET_DAY;
      const gates=[];
      for(const wait of [2,4,8,16]){
        at+=wait*MARKET_DAY;
        gates.push(await plan(at-1),await plan(at));
        await window(0,1,at);
      }
      const last=(await get()).retries;
      const auto=await plan(at+400*MARKET_DAY);
      const manual=await plan(at,true);
      await window(0,1,at,new Map([[day,zero]]),true);
      const final=await get();
      const oi=MARKET_SERIES['binance-oi'];
      const expired=marketWindows(oi,null,day,day+MARKET_DAY,{now:Date.now(),force:true}).length;
      return {early,first,gates,failureUnchanged,one:one.map(run=>run[2]),last:last[0].slice(2),auto,manual,
        final:final.retries,zero:final.status[0],expired};
    });
    assert.deepEqual(retry,{early:0,first:1,gates:[0,1,0,1,0,1,0,1],failureUnchanged:true,one:[1,0],last:[5,null],auto:0,manual:1,final:[],zero:2,expired:0});
    console.log('PASS independent gap retries, all five delays, exhaustion, resolution, zero trades and expired OI');

    const backup = await page.evaluate(async () => {
      const id='binance-oi', series=MARKET_SERIES[id], day=marketFloor(Date.now()-4*MARKET_DAY,MARKET_DAY);
      const block=marketDayRecord(series,day);
      block.status[0]=1; block.status[1]=MARKET_STATUS.missing;
      block.columns[0][0]=101.2000000001; block.columns[1][0]=12345;
      const legacyHeader=marketBackupHeader({version:1,utc:true,series:marketBackupSeries(),
        period:[day,day],days:[[id,day]],requested:MARKET_SYNC_ORDER.map(key=>[key,[]]),oiExpired:[]});
      await marketRestoreBackup(new Blob([legacyHeader,marketEncodeDay(series,block)]));
      block.retries=[[1,2,3,day+8*MARKET_DAY]];
      const header=marketBackupHeader({version:2,utc:true,series:marketBackupSeries(),period:[day,day],
        days:[[id,day,1]],requested:MARKET_SYNC_ORDER.map(key=>[key,[]]),oiExpired:[]});
      const data=marketEncodeDay(series,block);
      const num=async()=> (await marketRead('days',[id,day])).columns[0][0];
      await marketRestoreBackup(new Blob([header,data]));
      const before=await num();
      block.columns[0][0]=9;
      await marketRestoreBackup(new Blob([header,marketEncodeDay(series,block)]));
      const preserved=await num();
      const retries=(await marketRead('days',[id,day])).retries[0].slice(0,3);
      let rejected=false;
      try { await marketRestoreBackup(new Blob([header,data.slice(1)])); } catch {rejected=true;}
      const db=await _openTjDb();
      return {before,preserved,retries,rejected,db:db.version,backup:TJ_BACKUP_VERSION,hasStore:db.objectStoreNames.contains('days')};
    });
    assert.deepEqual(backup,{before:101.2000000001,preserved:101.2000000001,retries:[1,2,3],rejected:true,db:5,backup:10,hasStore:false});
    await page.evaluate(() => openMarketData());
    const download = page.waitForEvent('download');
    await page.getByRole('button',{name:'市場データをバックアップ'}).click();
    const exportFile = await download;
    assert.match(exportFile.suggestedFilename(),/\.ltjmd$/);
    const downloaded = await fs.readFile(await exportFile.path());
    assert.equal(downloaded.subarray(0,8).toString(),'LTJMD001');
    console.log('PASS actual portable backup download, validation, restore merge and old DB versions');

    const reopened=await context.newPage();
    await reopened.goto(base);
    await reopened.waitForFunction(()=>marketTracking&&!marketSyncController);
    await reopened.evaluate(()=>openMarketData());
    const panel=reopened.locator('#market-series section').filter({hasText:'Binance 先物OI'});
    await panel.locator('summary').click();
    await panel.locator('details > ul').waitFor({state:'visible'});
    assert.match(await panel.innerText(),/自動再取得 3\/5回 · 次回可能/);
    assert.equal(await reopened.evaluate(()=>{
      const dialog=document.getElementById('market-dialog');
      return dialog.scrollWidth<=dialog.clientWidth+1;
    }),true);
    await reopened.close();
    console.log('PASS retry state and mobile gap details survive reopening');

    if (process.env.MARKET_BENCHMARK) {
      const measurement=await page.evaluate(async()=>{
        const start=marketFloor(Date.now()-400*MARKET_DAY,MARKET_DAY), watch=performance.now();
        const before=await navigator.storage.estimate();
        for(const series of Object.values(MARKET_SERIES)){
          const template=marketDayRecord(series,start);
          template.status.fill(1);
          for(let i=0;i<365;i++){
            await marketWriteDay(series,start+i*MARKET_DAY,block=>{
              block.status.set(template.status);
              for (let slot=0;slot<block.status.length;slot++) {
                const price=50000+20000*Math.random();
                const volume=100*Math.random();
                const values=series.id==='binance-oi'?[volume*1000,volume*1000*price]
                  :[price,price+Math.random(),price-Math.random(),price,volume,volume*price,
                    volume*.4,volume*price*.4,1+Math.floor(Math.random()*100000)];
                if(series.id==='grvt-trade') values[6]=values[8];
                block.columns.forEach((column,j)=>{column[slot]=values[j];});
              }
            });
          }
        }
        const writeMs=Math.round(performance.now()-watch);
        const index=(await marketIndex()).filter(row=>row.day>=start && row.day<start+365*MARKET_DAY);
        const after=await navigator.storage.estimate();
        const reading=performance.now();
        let rows=0;
        for await(const day of marketReadRange('binance-spot',start,start+365*MARKET_DAY)) rows+=day.status.length;
        return {writeMs,readMs:Math.round(performance.now()-reading),rows,blocks:index.length,
          payload:index.reduce((sum,row)=>sum+row.bytes,0),usageDelta:after.usage-before.usage};
      });
      assert.equal(measurement.rows,525600);
      assert.equal(measurement.blocks,1825);
      console.log('BENCHMARK',JSON.stringify(measurement));
    }
    assert.deepEqual(errors,[]);
    console.log('7 tests passed');
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
