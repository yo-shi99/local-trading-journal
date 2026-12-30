const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs');
const base=process.env.JOURNAL_TEST_URL||'http://127.0.0.1:8088';
(async()=>{
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
try{
 const context=await browser.newContext({viewport:{width:360,height:740},isMobile:true,hasTouch:true,deviceScaleFactor:1});
 const page=await context.newPage(),errors=[],network=[];
 page.on('pageerror',e=>errors.push(e.message));
 await context.route(/^https?:/,r=>r.request().url().startsWith(base)?r.continue():r.abort());
 await page.goto(base);
 await page.waitForFunction(()=>navigator.serviceWorker.controller&&marketTracking&&!marketSyncController);
 const snapshot=await page.evaluate(async()=>{
   const day=Date.UTC(2026,10,11);await marketSetting('offset',540);
   for(const id of ['grvt-trade','binance-spot','binance-futures','binance-oi']){
     const series=MARKET_SERIES[id];
     await marketWriteDay(series,day,b=>{
       for(let i=0;i<b.status.length;i++){
         if(i===(id==='binance-oi'?145:722)){b.status[i]=MARKET_STATUS.missing;continue;}
         b.status[i]=MARKET_STATUS.valid;
         const p=46500+Math.sin(i/27)*140+Math.cos(i/83)*230+i*.2;
         const vol=8+4*Math.sin(i/17),buy=vol*(.5+.36*Math.sin(i/135+(id==='binance-spot'?1:0)));
         series.fields.forEach((f,j)=>b.columns[j][i]=({open:p,high:p+25,low:p-25,close:p+12*Math.sin(i/5),volumeBase:vol,volumeQuote:vol*p,trades:2,buyBase:buy,buyQuote:buy*p,openInterest:95000+1000*Math.sin(i/15),openInterestValue:(95000+1000*Math.sin(i/15))*p})[f]);
       }
     });
   }
   await dbPut('trades',{id:'touch-fixture',symbol:'BTCUSDC',type:'stock',date:'2026-11-11',side:'long',legs:[],cryptoJournal:{version:1,direction:'Long',entryAt:'2026-11-11T18:00:23',entryPrice:46800,positionSize:2,entryFee:0,realizedPnl:null,result:''},events:[['Entry','18:00:23',46800,2,null],['Partial TP','20:30:50',46900,1,100],['Final Exit','22:16:05',47000,1,200]].map(([type,time,price,quantity,realizedPnl],i)=>({id:'t'+i,type,datetime:'2026-11-11T'+time,price,quantity,realizedPnl,fee:0,reason:'',memo:''}))});
   await _initStorageCore();
   return {trades:JSON.stringify(await dbSnapshot()),market:await Promise.all(Object.keys(MARKET_SERIES).map(async id=>JSON.stringify(await marketRead('days',[id,day]))))};
 });
 await context.setOffline(true);await page.reload();await page.waitForFunction(()=>load().length===1);
 await page.evaluate(()=>openTradeDetail('touch-fixture'));await page.getByRole('button',{name:'BTC 市場チャート'}).click();
 const dialog=page.locator('#market-chart-dialog'),plot=page.locator('#market-chart-plot svg');
 await plot.waitFor();
 await page.evaluate(()=>{window.c3ReadCalls=0;const original=marketReadRange;marketReadRange=async function*(...args){window.c3ReadCalls++;yield* original(...args);};});
 page.on('request',r=>network.push(r.url()));
 const state=()=>page.evaluate(()=>({range:marketChartView.result?.range,count:marketChartView.count,request:marketChartView.request,selected:marketChartView.selectedTime,reads:c3ReadCalls}));
 const cdp=await context.newCDPSession(page);
 const dispatch=(type,touchPoints=[])=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints});
 const touch=(x,y,id)=>({x:Math.round(x),y:Math.round(y),id});
 const bounds=async()=>{await plot.scrollIntoViewIfNeeded();const b=await plot.boundingBox();return {x:b.x+35,y:b.y+b.height*.5};};
 await page.waitForFunction(()=>document.querySelectorAll('[data-chart-preview]').length===4);
 await plot.tap({position:{x:110,y:80}});
 const selected=(await state()).selected;assert.notEqual(selected,null);
 for(const width of [360,393,480]){
   await page.setViewportSize({width,height:740});
   await page.waitForFunction(()=>document.querySelector('#market-chart-plot svg')?.viewBox.baseVal.width===document.querySelector('#market-chart-plot').clientWidth);
   const boxes=await dialog.evaluate(el=>({overflow:el.scrollWidth>el.clientWidth+1,axis:el.querySelector('#market-chart-time-axis').getBoundingClientRect().bottom,viewport:innerHeight,details:el.querySelector('#market-chart-details').hidden,cursors:[...el.querySelectorAll('[data-chart-cursor]')].map(x=>x.getAttribute('x1'))}));
   assert.equal(boxes.overflow,false);assert.equal(boxes.details,true);assert.ok(boxes.axis<=boxes.viewport,JSON.stringify(boxes));assert.equal(new Set(boxes.cursors).size,1);
   if(process.env.JOURNAL_CHART_SCREENSHOTS){fs.mkdirSync(process.env.JOURNAL_CHART_SCREENSHOTS,{recursive:true});await page.screenshot({path:process.env.JOURNAL_CHART_SCREENSHOTS+'/'+width+'.png'});}
 }
 await page.setViewportSize({width:360,height:740});await page.waitForTimeout(100);
 console.log('PASS compact initial viewport 360/393/480, synchronized time axis and cursor, no overflow');
 let p=await bounds(),before=await state();
 await dispatch('touchStart',[touch(p.x,p.y,1)]);await dispatch('touchMove',[touch(p.x+40,p.y,1)]);await dispatch('touchMove',[touch(p.x+70,p.y,1)]);
 await page.waitForFunction(()=>document.querySelectorAll('[data-chart-preview][transform]').length===4);
 assert.deepEqual(await state(),before);
 await dispatch('touchEnd');await page.waitForFunction(n=>marketChartView.result&&marketChartView.request===n,before.request+1);
 let after=await state();assert.ok(after.range.from<before.range.from);assert.equal(after.selected,selected);assert.equal(after.reads-before.reads,4);
 console.log('PASS native horizontal pan preview no reads; final one refresh / four series; selection preserved');
 p=await bounds();before=await state();
 await dispatch('touchStart',[touch(p.x+40,p.y,1),touch(p.x+120,p.y,2)]);
 await dispatch('touchMove',[touch(p.x+10,p.y,1),touch(p.x+150,p.y,2)]);
 await page.waitForFunction(()=>document.querySelectorAll('[data-chart-preview][transform]').length===4);
 assert.deepEqual(await state(),before);
 await dispatch('touchEnd',[touch(p.x+10,p.y,1)]);
 assert.deepEqual(await state(),before);
 await dispatch('touchMove',[touch(p.x+55,p.y,1)]);
 await dispatch('touchEnd');await page.waitForFunction(n=>marketChartView.result&&marketChartView.request===n,before.request+1);
 after=await state();assert.ok(after.count<before.count);assert.equal(after.selected,selected);assert.equal(after.reads-before.reads,4);
 console.log('PASS native two-finger time-axis pinch freezes after first finger release, one refresh');
 p=await bounds();before=await state();await dispatch('touchStart',[touch(p.x,p.y,1)]);
 await dispatch('touchMove',[touch(p.x+40,p.y,1)]);await dispatch('touchCancel');
 await page.waitForTimeout(100);assert.deepEqual(await state(),before);assert.equal(await page.locator('[data-chart-preview][transform]').count(),0);
 await dialog.locator('#market-chart-detail-toggle').click();
 assert.equal(await dialog.locator('#market-chart-details').isVisible(),true);
 await dialog.locator('#market-chart-density').selectOption('standard');assert.equal((await state()).request,before.request);
 await dialog.locator('#market-chart-density').selectOption('compact');await dialog.locator('#market-chart-detail-close').click();
 assert.equal(await dialog.locator('#market-chart-details').isVisible(),false);
 assert.deepEqual(await page.evaluate(async()=>({trades:JSON.stringify(await dbSnapshot()),market:await Promise.all(Object.keys(MARKET_SERIES).map(async id=>JSON.stringify(await marketRead('days',[id,Date.UTC(2026,10,11)]))))})),snapshot);
 assert.deepEqual(network,[]);assert.deepEqual(errors,[]);
 console.log('PASS cancellation, details and density toggle without new reads, offline unchanged data and no requests');
 console.log('4 tests passed');
}finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
