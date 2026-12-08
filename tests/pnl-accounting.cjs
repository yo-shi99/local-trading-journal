const { chromium }=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
(async()=>{
 const b=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
 try{
  const p=await b.newPage({viewport:{width:393,height:850},isMobile:true,hasTouch:true,acceptDownloads:true});
  const errors=[];p.on('pageerror',error=>errors.push(error.message));
  await p.goto(process.env.JOURNAL_TEST_URL||'http://127.0.0.1:8088');
  await p.waitForFunction(()=>document.querySelector('.day-cell'));
  await p.evaluate(async()=>{
    const rows=[];
    for(const [id,symbol,fee] of [['known','BTCUSDT',.2],['pending','ETHUSDT',null]]){
      const t=newBulkCryptoTrade({fields:{symbol,direction:'Long',entryAt:'2026-11-30T09:00:00',entryPrice:100,positionSize:1,entryFee:-.1},rawText:'original'});
      Object.assign(t,{id,events:[{id:id+'-exit',type:'Final Exit',datetime:'2026-12-01T09:00:00',price:102,quantity:1,fee,realizedPnl:2,reason:'',memo:''}]});
      rows.push(t);
    }
    const legacy=structuredClone(rows[0]);legacy.id='old';legacy.symbol='SOLUSDT';delete legacy.events;
    legacy.cryptoJournal.exitAt='2026-12-01T09:00:00';legacy.cryptoJournal.realizedPnl=45;
    await appendNewTrades([...rows,legacy]);renderStats();renderTrades();
  });
  const home=await p.locator('#stats-bar').innerText();
  assert.match(home,/\+\$1\.90（部分集計）/);
  assert.match(home,/確定 1 \/ 未確定 2件/);
  assert.match(home,/Net確定Closed 1件 \/ 未確定Closed 2件/);
  await p.locator('#stats-bar .pnl-coverage summary').click();
  assert.match(await p.locator('#stats-bar .pnl-coverage').innerText(),/ETHUSDT[\s\S]*手数料の未登録[\s\S]*旧形式/);
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  if(process.env.PNL_CAPTURE) await p.screenshot({path:process.env.PNL_CAPTURE});
  const down=p.waitForEvent('download');
  await p.evaluate(()=>exportFinancialCSV());
  const csv=fs.readFileSync(await (await down).path(),'utf8');
  assert.match(csv,/known,BTCUSDT,2026-11-30,Closed,0,confirmed,-0\.1,confirmed,0\.1,confirmed/);
  assert.match(csv,/pending,ETHUSDT,2026-12-01,Closed,2,confirmed,,unconfirmed,,unconfirmed/);
  assert.match(csv,/old,SOLUSDT,2026-12-01,Closed,,unconfirmed,,unconfirmed,,unconfirmed,45/);
  await p.evaluate(()=>{curMonth=new Date(2026,11,1);renderCalendar();switchView('calendar');});
  assert.match(await p.locator('#monthly-pnl').innerText(),/Net P&L \+\$1\.80（部分集計）/);
  await p.evaluate(()=>openDay('2026-12-01'));
  assert.match(await p.locator('#day-summary').innerText(),/登録損益（Gross・Net不明）[\s\S]*\+\$45\.00/i);
  await p.evaluate(()=>{closeModal();switchView('reports');});
  assert.match(await p.locator('#reports-content').innerText(),/約定日集計[\s\S]*\+\$1\.90（部分集計）/);
  await p.evaluate(()=>{
    const {newBulkCryptoTrade: create}=window;
    window.reviewStrategyRows=['known','pending','zero','no-risk'].map((id,index)=>{
      const t=create({fields:{symbol:'BTCUSDT',direction:'Long',entryAt:'2026-12-01T09:00:00',entryPrice:100,positionSize:1,entryFee:0},rawText:''});
      Object.assign(t,{id,date:'2026-12-01',events:[{id:id+'-exit',type:'Final Exit',datetime:'2026-12-01T10:00:00',
        price:102,quantity:1,fee:index===1?null:0,realizedPnl:index===2?0:2,reason:'',memo:''}]});
      if(index!==3) t.cryptoJournal.stopLossPrice=index===1?1:90;
      return t;
    });
    const originalLoad=load;
    load=()=>reviewStrategyRows;
    try {
      activeDate='2026-12-01';
      openDailyCreateStrategyModal();
      window.reviewCreatePnl=Array.from(document.querySelectorAll('.se-trade-pnl'),row=>row.textContent);
      closeStrategyEditModal();
      const originalStrategies=loadOptionStrategies;
      loadOptionStrategies=()=>[{id:'test',strategyType:'Custom',tradeIds:['known','pending','zero','no-risk']}];
      try {
        openStrategyEditModal('test');
        window.reviewEditPnl=Array.from(document.querySelectorAll('.se-trade-pnl'),row=>row.textContent);
        closeStrategyEditModal();
      } finally {loadOptionStrategies=originalStrategies;}
    } finally {load=originalLoad;}
  });
  const strategyDisplays=await p.evaluate(()=>{
    const [known,pending,zero,noRisk]=reviewStrategyRows;
    const strategy={id:'test',strategyType:'Custom'};
    const textFor=trades=>new DOMParser().parseFromString(strategyGroupHtml(strategy,trades),'text/html').querySelector('.strategy-pnl').textContent;
    return {create:reviewCreatePnl,edit:reviewEditPnl,pending:textFor([pending]),
      mixed:textFor([known,pending]),riskMissing:textFor([known,noRisk]),zero:textFor([zero])};
  });
  assert.deepEqual(strategyDisplays.create,['+$2.00','未確定','$0.00','+$2.00']);
  assert.deepEqual(strategyDisplays.edit,strategyDisplays.create);
  assert.match(strategyDisplays.pending,/未確定 · 確定 0 \/ 未確定 1件$/);
  assert.match(strategyDisplays.mixed,/\+\$2\.00（部分集計） · 確定 1 \/ 未確定 1件 .*20(?:\.0+)?%/);
  assert.match(strategyDisplays.zero,/\$0\.00 · 確定 1 \/ 未確定 0件/);
  assert.doesNotMatch(strategyDisplays.riskMissing,/%/);
  assert.deepEqual(errors,[]);
  console.log('PASS mobile totals, reasons, trade cohorts, execution-date calendar, reports and CSV agree');
  console.log('PASS strategy create, edit and group separate zero, missing and partial amounts; risk uses matching trades');
  console.log('2 tests passed');
 }finally{await b.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
