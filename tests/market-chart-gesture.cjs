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
 await context.setOffline(true);await page.reload();await page.waitForFunction(()=>load().length===1&&!marketSyncController);
 await page.evaluate(()=>openTradeDetail('touch-fixture'));await page.getByRole('button',{name:'BTC 市場チャート'}).click();
 const dialog=page.locator('#market-chart-dialog'),plot=page.locator('#market-chart-plot svg');
 await plot.waitFor();
 await page.evaluate(()=>{window.c3ReadCalls=0;window.c3DayReads=0;window.c3Writes=0;const original=marketReadRange,read=marketRead,tx=marketTransaction;marketReadRange=async function*(...args){window.c3ReadCalls++;yield* original(...args);};marketRead=(...args)=>{if(args[0]==='days')window.c3DayReads++;return read(...args);};marketTransaction=(stores,mode,...args)=>{if(mode==='readwrite')window.c3Writes++;return tx(stores,mode,...args);};});
 page.on('request',r=>network.push(r.url()));
 const state=()=>page.evaluate(()=>({range:marketChartView.result?.range,count:marketChartView.count,request:marketChartView.request,selected:marketChartView.selectedTime,reads:c3ReadCalls,dayReads:c3DayReads,writes:c3Writes}));
 const cdp=await context.newCDPSession(page);
 const dispatch=(type,touchPoints=[])=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints});
 const touch=(x,y,id)=>({x:Math.round(x),y:Math.round(y),id});
 const bounds=async(target=plot)=>{await target.scrollIntoViewIfNeeded();const b=await target.boundingBox();return {x:b.x+35,y:b.y+b.height*.5};};
 await page.waitForFunction(()=>document.querySelectorAll('[data-chart-preview]').length===4);
 await plot.tap({position:{x:110,y:80}});
 const selected=(await state()).selected;assert.notEqual(selected,null);
 for(const width of [360,393,480]){
   await page.setViewportSize({width,height:740});
   await page.waitForFunction(()=>document.querySelector('#market-chart-plot svg')?.viewBox.baseVal.width===document.querySelector('#market-chart-plot').clientWidth);
   const boxes=await dialog.evaluate(el=>({overflow:el.scrollWidth>el.clientWidth+1,axis:el.querySelector('#market-chart-time-axis').getBoundingClientRect().bottom,viewport:innerHeight,details:el.querySelector('#market-chart-details').hidden,controls:[...el.querySelectorAll('.market-chart-primary select,.market-chart-primary button,#market-chart-close')].map(x=>({id:x.id,height:x.getBoundingClientRect().height})),cursors:[...el.querySelectorAll('[data-chart-cursor]')].map(x=>x.getAttribute('x1'))}));
   if(process.env.JOURNAL_CHART_SCREENSHOTS){fs.mkdirSync(process.env.JOURNAL_CHART_SCREENSHOTS,{recursive:true});await page.screenshot({path:process.env.JOURNAL_CHART_SCREENSHOTS+'/'+width+'.png'});}
   assert.equal(boxes.overflow,false);assert.equal(boxes.details,true);assert.ok(boxes.axis<=boxes.viewport,JSON.stringify(boxes));assert.equal(new Set(boxes.cursors).size,1);assert.ok(boxes.controls.every(c=>c.height>=44),JSON.stringify(boxes.controls));
 }
 await page.setViewportSize({width:360,height:740});await page.waitForTimeout(100);
 console.log('PASS compact initial viewport 360/393/480, synchronized time axis and cursor, no overflow, 44px controls');
 // Inject extreme values into the in-memory render result only, then restore.
 const axisGeometry=await page.evaluate(()=>{
   const v=marketChartView,flow=v.result.flow;
   const original=Object.fromEntries(MARKET_FLOW_IDS.map(id=>[id,flow[id].bars.map(b=>b.value)]));
   try{
     flow['binance-futures'].bars.forEach((b,i)=>b.value=99999999999.999-i*.001);
     flow['binance-spot'].bars.forEach((b,i)=>b.value=-1e100+i*1e86);
     flow['binance-oi'].bars.forEach((b,i)=>b.value=1e-100+i*1e-112);
     renderMarketChart(v);
     const svgs=[...document.querySelectorAll('#market-chart-plot svg,.market-flow-plot svg')];
     return {rights:svgs.map(s=>s.dataset.chartRight),labels:svgs.flatMap(s=>[...s.querySelectorAll('[data-chart-axis-label]')].map(t=>{const b=t.getBBox();return {label:t.firstChild.textContent,exact:t.querySelector('title').textContent,right:b.x+b.width,width:s.viewBox.baseVal.width};}))};
   }finally{
     for(const id of MARKET_FLOW_IDS)flow[id].bars.forEach((b,i)=>b.value=original[id][i]);
     renderMarketChart(v);
   }
 });
 assert.equal(new Set(axisGeometry.rights).size,1);
 assert.equal(axisGeometry.labels.length,11);assert.ok(axisGeometry.labels.every(l=>l.right<=l.width+0.1),JSON.stringify(axisGeometry.labels));
 for(let i=5;i<11;i+=2)assert.notEqual(axisGeometry.labels[i].label,axisGeometry.labels[i+1].label);
 console.log('PASS long / narrow axis labels remain distinguishable, aligned and inside SVG');

 let p=await bounds(),before=await state();
 await dispatch('touchStart',[touch(p.x,p.y,1)]);await dispatch('touchMove',[touch(p.x+40,p.y,1)]);await dispatch('touchMove',[touch(p.x+70,p.y,1)]);
 await page.waitForFunction(()=>document.querySelectorAll('[data-chart-preview][transform]').length===4);
 assert.deepEqual(await state(),before);
 await dispatch('touchEnd');await page.waitForFunction(n=>marketChartView.result&&marketChartView.request===n,before.request+1);
 let after=await state();assert.ok(after.range.from<before.range.from);assert.equal(after.selected,selected);assert.equal(after.reads-before.reads,4);assert.ok(after.dayReads>before.dayReads);assert.equal(after.writes,0);
 console.log('MEASURE pan reads',after.dayReads-before.dayReads,'range readers',after.reads-before.reads);
 console.log('PASS native horizontal pan preview no reads; final one refresh / four series; selection preserved');
 p=await bounds();before=await state();
 await dispatch('touchStart',[touch(p.x+40,p.y,1),touch(p.x+120,p.y,2)]);
 await dispatch('touchMove',[touch(p.x+10,p.y,1),touch(p.x+150,p.y,2)]);
 await page.waitForFunction(()=>document.querySelectorAll('[data-chart-preview][transform]').length===4);
 assert.deepEqual(await state(),before);
 await dispatch('touchEnd');await page.waitForFunction(n=>marketChartView.result&&marketChartView.request===n,before.request+1);
 after=await state();assert.ok(after.count<before.count);assert.equal(after.selected,selected);assert.equal(after.reads-before.reads,4);
 console.log('PASS native two-finger time-axis pinch, one refresh');
 p=await bounds();before=await state();await dispatch('touchStart',[touch(p.x,p.y,1)]);
 await dispatch('touchMove',[touch(p.x+40,p.y,1)]);await dispatch('touchCancel');
 await page.waitForTimeout(100);assert.deepEqual(await state(),before);assert.equal(await page.locator('[data-chart-preview][transform]').count(),0);
 // All indicator panels support the same native horizontal pan; limit is tested via actual pinch.
 for(const id of ['binance-futures','binance-spot','binance-oi']){
   const panel=dialog.locator('#market-chart-'+id+' svg');p=await bounds(panel);before=await state();
   await dispatch('touchStart',[touch(p.x,p.y,1)]);await dispatch('touchMove',[touch(p.x+40,p.y,1)]);await dispatch('touchEnd');
   await page.waitForFunction(n=>marketChartView.result&&marketChartView.request===n,before.request+1);
   assert.equal((await state()).reads-before.reads,4);
 }
 p=await bounds();before=await state();
 await dispatch('touchStart',[touch(p.x+70,p.y,1),touch(p.x+90,p.y,2)]);
 await dispatch('touchMove',[touch(p.x-10,p.y,1),touch(p.x+200,p.y,2)]);await dispatch('touchEnd');
 await page.waitForFunction(n=>marketChartView.result&&marketChartView.request===n,before.request+1);
 assert.equal((await state()).count,12);
 p=await bounds();before=await state();
 await dispatch('touchStart',[touch(p.x-10,p.y,1),touch(p.x+200,p.y,2)]);
 await dispatch('touchMove',[touch(p.x+90,p.y,1),touch(p.x+96,p.y,2)]);await dispatch('touchEnd');
 await page.waitForFunction(n=>marketChartView.result&&marketChartView.request===n,before.request+1);
 assert.equal((await state()).count,160);
 // Dense points: tap adjacent x bins, even while the selected highlight overlaps.
 const flowPlot=dialog.locator('#market-chart-binance-futures svg');
 await flowPlot.scrollIntoViewIfNeeded();
 const closePoints=await flowPlot.evaluate(el=>{
   const r=el.getBoundingClientRect(),scale=r.width/el.viewBox.baseVal.width;
   const points=[...el.querySelectorAll('[data-flow-point]')];
   const pair=points.map((a,i)=>[a,points[i+1]]).find(([a,b])=>b&&Number(b.dataset.flowPoint)===Number(a.dataset.flowPoint)+1);
   return pair?.map(p=>({index:Number(p.dataset.flowPoint),x:r.left+Number(p.getAttribute('cx'))*scale,y:r.top+Number(p.getAttribute('cy'))*scale}));
 });
 assert.equal(closePoints?.length,2);
 for(const point of closePoints){await page.touchscreen.tap(point.x,point.y);assert.equal(await page.evaluate(()=>marketChartView.selectedTime),await page.evaluate(i=>marketChartView.result.range.from+i*marketChartView.result.range.step,point.index));}

 console.log('PASS actual touch from all indicator panels, pinch both count limits');
 // Three touches cancel. A partially released synthetic sequence tests the pointer
 // state machine separately from the real multi-touch CDP path above.
 p=await bounds();before=await state();
 await dispatch('touchStart',[touch(p.x,p.y,1),touch(p.x+65,p.y,2),touch(p.x+120,p.y,3)]);
 await dispatch('touchMove',[touch(p.x+10,p.y,1),touch(p.x+70,p.y,2),touch(p.x+130,p.y,3)]);
 await dispatch('touchEnd');await page.waitForTimeout(100);assert.deepEqual(await state(),before);
 await page.evaluate(()=>{const s=document.querySelector('#market-chart-plot svg'),r=s.getBoundingClientRect(),y=r.top+50;window.c3Pointer=(type,id,x)=>s.dispatchEvent(new PointerEvent(type,{pointerId:id,pointerType:'touch',button:0,bubbles:true,clientX:r.left+x,clientY:y}));c3Pointer('pointerdown',11,50);c3Pointer('pointerdown',12,100);c3Pointer('pointermove',12,150);c3Pointer('pointerup',12,150);});
 assert.deepEqual(await state(),before);
 await page.evaluate(()=>{c3Pointer('pointermove',11,90);c3Pointer('pointerup',11,90);});
 await page.waitForFunction(n=>marketChartView.result&&marketChartView.request===n,before.request+1);
 assert.equal((await state()).reads-before.reads,4);
 console.log('PASS three-touch cancellation and partial-release freeze');
 // Vertical native scrolling on a short viewport; no pan or selection change.
 await page.setViewportSize({width:360,height:530});await dialog.evaluate(el=>el.scrollTop=0);
 p=await bounds();before=await state();const scrollBefore=await dialog.evaluate(el=>el.scrollTop);
 await dispatch('touchStart',[touch(p.x,p.y+30,1)]);
 await dispatch('touchMove',[touch(p.x,p.y-20,1)]);await dispatch('touchMove',[touch(p.x,p.y-90,1)]);await dispatch('touchEnd');
 await page.waitForFunction(n=>document.querySelector('#market-chart-dialog').scrollTop>n,scrollBefore);
 assert.deepEqual(await state(),before);
 await page.setViewportSize({width:360,height:740});await dialog.evaluate(el=>el.scrollTop=0);
 // Resize during preview cancels previous geometry.
 p=await bounds();before=await state();await dispatch('touchStart',[touch(p.x,p.y,1)]);await dispatch('touchMove',[touch(p.x+40,p.y,1)]);
 await page.waitForFunction(()=>document.querySelector('[data-chart-preview][transform]'));
 await page.setViewportSize({width:393,height:740});await page.waitForFunction(()=>!marketChartView.gesture);
 await dispatch('touchEnd');assert.deepEqual(await state(),before);
 // Keyboard focus survives a redraw so successive arrows work without refocusing.
 await plot.focus();await page.keyboard.press('ArrowLeft');await page.waitForFunction(n=>marketChartView.result&&marketChartView.request===n,before.request+1);
 assert.equal(await plot.evaluate(el=>document.activeElement===el),true);
 before=await state();await page.keyboard.press('ArrowRight');await page.waitForFunction(n=>marketChartView.result&&marketChartView.request===n,before.request+1);
 console.log('PASS native vertical scroll, resize cancellation and consecutive keyboard navigation');
 before=await state();
 await dialog.locator('#market-chart-detail-toggle').click();
 assert.equal(await dialog.locator('#market-chart-details').isVisible(),true);
 await dialog.locator('#market-chart-density').selectOption('standard');assert.equal((await state()).request,before.request);
 await dialog.locator('#market-chart-density').selectOption('compact');await dialog.locator('#market-chart-detail-close').click();
 assert.equal(await dialog.locator('#market-chart-details').isVisible(),false);assert.equal(await dialog.evaluate(el=>el.scrollTop),0);
 assert.deepEqual(await page.evaluate(async()=>({trades:JSON.stringify(await dbSnapshot()),market:await Promise.all(Object.keys(MARKET_SERIES).map(async id=>JSON.stringify(await marketRead('days',[id,Date.UTC(2026,10,11)]))))})),snapshot);
 assert.equal(await page.evaluate(()=>c3Writes),0);assert.deepEqual(network,[]);assert.deepEqual(errors,[]);
 console.log('PASS cancellation, details and density toggle without new reads, offline unchanged data and no requests');
 // Long read window: 160 x 4h bars, first-loaded CVD prefix within 90 days.
 await page.evaluate(async()=>{
   const v=marketChartView;v.minutes=240;v.count=160;v.center=Date.UTC(2026,10,11,12);v.anchor='first';
   v.firstLoaded=marketChartWindow(v.center,v.minutes,v.count,v.now).from-50*MARKET_DAY;
   marketChartElement('interval').value='240';marketChartElement('anchor').value='first';
   await refreshMarketChart();
 });
 p=await bounds();before=await state();
 await dispatch('touchStart',[touch(p.x,p.y,1)]);await dispatch('touchMove',[touch(p.x+35,p.y,1)]);
 await page.waitForFunction(()=>document.querySelector('[data-chart-preview][transform]'));
 assert.deepEqual(await state(),before);const commitStarted=Date.now();await dispatch('touchEnd');
 await page.waitForFunction(n=>marketChartView.result&&marketChartView.request===n,before.request+1);
 after=await state();assert.equal(after.reads-before.reads,4);assert.ok(after.dayReads-before.dayReads>100);
 assert.equal(after.writes,0);assert.deepEqual(network,[]);
 console.log('MEASURE long-window commit',Date.now()-commitStarted,'ms; day reads',after.dayReads-before.dayReads,'range readers',after.reads-before.reads);
 console.log('PASS 160 x 4h / first-loaded prefix: no reads during drag, single local refresh and no network/write');
 // Close while a gesture preview is active; reopening starts fresh without a stray commit.
 p=await bounds();before=await state();await dispatch('touchStart',[touch(p.x,p.y,1)]);await dispatch('touchMove',[touch(p.x+40,p.y,1)]);await page.waitForFunction(()=>document.querySelector('[data-chart-preview][transform]'));
 await page.evaluate(()=>closeMarketChart());await dispatch('touchEnd');assert.equal(await dialog.isVisible(),false);assert.equal(await page.evaluate(()=>c3ReadCalls),before.reads);
 await page.getByRole('button',{name:'BTC 市場チャート'}).click();await plot.waitFor();
 assert.equal(await page.evaluate(()=>marketChartView.selectedTime===null&&marketChartView.compact&&marketChartView.gesture===null),true);
 assert.equal(await page.evaluate(()=>c3ReadCalls),before.reads+4);
 console.log('PASS close during active gesture cancels without reads; reopening starts fresh');
 console.log('10 tests passed');
}finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
