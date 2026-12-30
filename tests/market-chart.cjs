const {chromium}=require('playwright'), assert=require('node:assert/strict');
const base=process.env.JOURNAL_TEST_URL||'http://127.0.0.1:8088';
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
 try{
  const context=await browser.newContext({viewport:{width:360,height:780},isMobile:true,hasTouch:true});
  await context.route(/^https:\/\/(api|fapi)\.binance\.com|^https:\/\/market-data\.grvt\.io/,r=>r.abort());
  const page=await context.newPage(),errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  await page.goto(base);
  await page.waitForFunction(()=>navigator.serviceWorker.controller&&marketTracking&&!marketSyncController);
  const before=await page.evaluate(async()=>{
    const day=Date.UTC(2026,10,11);
    await marketSetting('offset',540);
    for(const id of ['grvt-trade','grvt-mark','binance-spot','binance-futures']){
      const series=MARKET_SERIES[id];
      await marketWriteDay(series,day,block=>{
        for(let i=0;i<(id.startsWith('binance')?30:15);i++){
          block.status[i]=MARKET_STATUS.valid;
          series.fields.forEach((field,col)=>block.columns[col][i]=({open:100+i,high:110+i,low:90+i,close:105+i,volumeBase:2,volumeQuote:200,trades:1,buyBase:1.5,buyQuote:125})[field]);
        }
        if(!id.startsWith('binance'))block.status[15]=MARKET_STATUS.missing;
        else {
          block.status[30]=MARKET_STATUS.missing;
          for(const i of [31,32]){block.status[i]=MARKET_STATUS.valid;series.fields.forEach((field,col)=>block.columns[col][i]=block.columns[col][0]);}
        }
      });
    }
    await marketWriteDay(MARKET_SERIES['binance-oi'],day,block=>{
      for(let i=0;i<6;i++){block.status[i]=MARKET_STATUS.valid;block.columns[0][i]=10+i;block.columns[1][i]=900+i;}
    });
    await dbPut('trades',{id:'chart-fixture',symbol:'BTCUSDC',type:'stock',date:'2026-11-11',side:'long',legs:[],
      cryptoJournal:{version:1,direction:'Long',entryAt:'2026-11-11T09:00:23',entryPrice:101,positionSize:2,entryFee:0,realizedPnl:null,result:''},
      events:[['Entry','09:00:23',101,2,null],['Partial TP','09:00:50',104,1,3],['Add Entry','09:02:01',110,1,null],['Final Exit','09:16:05',120,2,19]].map(([type,time,price,quantity,realizedPnl],i)=>({id:'c'+i,type,datetime:'2026-11-11T'+time,price,quantity,realizedPnl,fee:0,reason:'',memo:''}))});
    await _initStorageCore();
    return {trades:JSON.stringify(await dbSnapshot()),series:await Promise.all(Object.keys(MARKET_SERIES).map(async id=>JSON.stringify(await marketRead('days',[id,day]))))};
  });
  await context.setOffline(true);
  await page.reload();await page.waitForFunction(()=>load().length===1);
  await page.evaluate(()=>openTradeDetail('chart-fixture'));
  await page.getByRole('button',{name:'BTC 市場チャート'}).click();
  const dialog=page.getByRole('dialog',{name:'BTC 市場チャート'});
  await dialog.locator('#market-chart-plot svg').waitFor();
  assert.equal(await dialog.locator('#market-chart-details').isVisible(),false);
  assert.match(await dialog.locator('#market-chart-status').innerText(),/正常 15分/);
  assert.match(await dialog.locator('#market-chart-status').innerText(),/応答になし 1分/);
  assert.equal(await dialog.locator('[data-chart-marker]').count(),3);
  assert.equal(await dialog.locator('#market-chart-fills li').count(),4);
  assert.match(await dialog.locator('#market-chart-fills li').last().innerText(),/対応確定価格足なし/);
  assert.match(await dialog.locator('#market-chart-fills li').first().innerText(),/09:00:23/);
  assert.match(await dialog.locator('#market-chart-fills li').first().innerText(),/登録価格 101（保存銘柄 BTCUSDC）/);
  assert.doesNotMatch(await dialog.locator('#market-chart-fills li').first().innerText(),/USDT/);
  assert.equal(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
  assert.equal(await dialog.locator('.market-flow-plot svg').count(),3);
  assert.equal(await dialog.locator('#market-chart-anchor').inputValue(),'view');
  assert.equal(await dialog.locator('#market-chart-cvd-unit').inputValue(),'USDT');
  assert.equal(await dialog.locator('#market-chart-oi-unit').inputValue(),'BTC');
  assert.equal(await page.evaluate(()=>marketChartView.result.flow['binance-futures'].bars.find(b=>b.time===Date.UTC(2026,10,11)).value),750);
  assert.equal(await page.evaluate(()=>marketChartView.result.flow['binance-oi'].bars.find(b=>b.time===Date.UTC(2026,10,11)).value),12);
  // GRVT lacks the next 15m price candle, but saved futures CVD and OI remain independently valid.
  assert.deepEqual(await page.evaluate(()=>{
    const r=marketChartView.result,i=r.bars.findIndex(b=>b.time===Date.UTC(2026,10,11,0,15));
    return [r.bars[i].open,r.flow['binance-futures'].bars[i].value,r.flow['binance-oi'].bars[i].value];
  }),[null,1500,15]);
  await dialog.locator('#market-chart-binance-futures [data-flow-point]').first().tap();
  assert.equal(await dialog.locator('[data-chart-cursor]').count(),4);
  assert.match(await dialog.locator('#market-chart-selection').innerText(),/先物 CVD：750 USDT/);
  await dialog.locator('#market-chart-detail-toggle').click();
  await dialog.locator('#market-chart-show-binance-spot').uncheck();
  assert.equal(await dialog.locator('#market-chart-binance-spot').isVisible(),false);
  await dialog.locator('#market-chart-show-binance-spot').check();
  await dialog.locator('#market-chart-cvd-unit').selectOption('BTC');
  await page.waitForFunction(()=>marketChartView?.result?.flow?.['binance-futures'].bars.some(b=>b.value===15));
  await dialog.locator('#market-chart-oi-unit').selectOption('USDT');
  await page.waitForFunction(()=>marketChartView?.result?.flow?.['binance-oi'].bars.some(b=>b.value===902));
  for(const a of ['daily','weekly','first','view']){
    await dialog.locator('#market-chart-anchor').selectOption(a);
    await page.waitForFunction(a=>marketChartView?.result?.flow&&marketChartView.anchor===a,a);
  }
  assert.equal(await dialog.locator('[data-chart-cursor]').count(),4);
  console.log('PASS CVD/OI saved unit switches, four anchors, shared persistent tap cursor, panel toggles');

  console.log('PASS offline 360px, actual fill timestamps, missing bars and persisted data');
  await dialog.locator('#market-chart-zone').selectOption('UTC');
  await page.waitForFunction(()=>document.querySelector('#market-chart-fills')?.textContent.includes('00:00:23'));
  await dialog.getByLabel('価格系列').selectOption('grvt-mark');
  await page.waitForFunction(()=>document.querySelector('#market-chart-status')?.textContent.includes('出来高非対応'));
  assert.equal(await dialog.locator('#market-chart-plot svg').count(),1);
  for(const interval of ['1','5','15','30','60','240']){
    await dialog.getByLabel('時間足').selectOption(interval);
    await page.waitForFunction(()=>marketChartView?.result?.range.step===Number(document.querySelector('#market-chart-interval').value)*60000);
  }
  // Native 5m OI points are centered on their corresponding 1m observation bar,
  // not the neighboring minute. A touch leaves all four panel cursors at that bar.
  await dialog.getByLabel('時間足').selectOption('1');
  await page.waitForFunction(()=>marketChartView?.result?.range.step===60000);
  const oiPoint=dialog.locator('#market-chart-binance-oi [data-flow-point]').first();
  const picked=Number(await oiPoint.getAttribute('data-flow-point'));
  await oiPoint.tap();
  assert.equal(await page.evaluate(()=>marketChartView.selectedTime),await page.evaluate(i=>marketChartView.result.range.from+i*60000,picked));
  assert.match(await dialog.locator('#market-chart-selection').innerText(),/1分足終了時点は未利用可能/);
  assert.equal(await dialog.locator('[data-chart-cursor]').count(),4);
  const dragFrom=await page.evaluate(()=>marketChartView.result.range.from);
  const flowSvg=dialog.locator('#market-chart-binance-futures svg');
  await flowSvg.scrollIntoViewIfNeeded();
  const box=await flowSvg.boundingBox(), xx=box.x+box.width*.3, yy=box.y+box.height*.45;
  await page.mouse.move(xx,yy);await page.mouse.down();await page.mouse.move(xx+45,yy,{steps:4});await page.mouse.up();
  await page.waitForFunction(from=>marketChartView?.result?.range.from<from,dragFrom);
  assert.equal(await dialog.locator('.market-flow-plot svg').count(),3);
  assert.equal(await page.evaluate(()=>Object.values(marketChartView.result.flow).every(r=>r.bars[0].time===marketChartView.result.range.from)),true);
  // Force a narrow, fully continuous view inside the stored fixture to verify that
  // a clipped daily/weekly/first-loaded origin is not falsely marked at left.
  await page.evaluate(async()=>{marketChartView.count=12;marketChartView.center=Date.UTC(2026,10,11,0,18);await refreshMarketChart();});
  for(const a of ['daily','weekly','first']){
    await dialog.locator('#market-chart-anchor').selectOption(a);
    await page.waitForFunction(a=>marketChartView?.result?.flow&&marketChartView.anchor===a,a);
    assert.equal(await dialog.locator('#market-chart-binance-futures [data-flow-origin]').count(),0);
    assert.match(await dialog.locator('#market-chart-status-binance-futures').innerText(),/表示範囲外/);
  }
  await dialog.locator('#market-chart-anchor').selectOption('view');
  await page.waitForFunction(()=>marketChartView?.result?.flow&&marketChartView.anchor==='view');
  assert.equal(await dialog.locator('#market-chart-binance-futures [data-flow-origin]').count(),1);
  await page.evaluate(async()=>{marketChartView.center=Date.UTC(2026,10,11,0,29);await refreshMarketChart();});
  await dialog.locator('#market-chart-anchor').selectOption('daily');
  await page.waitForFunction(()=>marketChartView?.result?.flow&&marketChartView.anchor==='daily');
  const restart=dialog.locator('#market-chart-binance-futures [data-flow-origin]');
  assert.equal(await restart.count(),1);
  assert.equal(Number(await restart.getAttribute('data-flow-origin')),Date.UTC(2026,10,11,0,31));
  assert.match(await restart.locator('title').textContent(),/欠損後の再起点/);
  console.log('PASS exact 1m OI point picking, shared pan, clipped origins and genuine CVD reset, independent price gap');
  await page.evaluate(async()=>{marketChartView.count=80;await refreshMarketChart();});
  const oldCount=await page.evaluate(()=>marketChartView.count);
  await dialog.getByRole('button',{name:'拡大'}).click();
  await page.waitForFunction(count=>marketChartView?.result?.bars.length<count,oldCount);
  const oldFrom=await page.evaluate(()=>marketChartView.result.range.from);
  await dialog.getByRole('button',{name:'過去に移動'}).click();
  await page.waitForFunction(from=>marketChartView?.result?.range.from<from,oldFrom);
  await dialog.getByRole('button',{name:'Entryへ'}).click();
  await page.waitForFunction(()=>marketChartView?.result?.range.from<=marketChartView.plan.start&&marketChartView.result.range.to>marketChartView.plan.start);
  await dialog.locator('#market-chart-close').focus();
  await page.keyboard.press('Escape');
  assert.equal(await dialog.isVisible(),false);
  assert.equal(await page.getByRole('button',{name:'BTC 市場チャート'}).isVisible(),true);
  assert.deepEqual(await page.evaluate(async()=>({trades:JSON.stringify(await dbSnapshot()),series:await Promise.all(Object.keys(MARKET_SERIES).map(async id=>JSON.stringify(await marketRead('days',[id,Date.UTC(2026,10,11)]))))})),before);
  assert.deepEqual(errors,[]);
  console.log('PASS series/timeframe switching, zoom/pan, JST/UTC, Escape returns to underlying Trade Detail, unchanged data');
  console.log('4 tests passed');
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
