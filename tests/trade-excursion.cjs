const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs');
const base=process.env.JOURNAL_TEST_URL||'http://127.0.0.1:8088';
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
 try{
 const context=await browser.newContext({viewport:{width:360,height:740},isMobile:true,hasTouch:true,deviceScaleFactor:1});
 const page=await context.newPage(),errors=[],requests=[];
 page.on('pageerror',e=>errors.push(e.message));await context.route(/^https?:/,r=>r.request().url().startsWith(base)?r.continue():r.abort());
 await page.goto(base);await page.waitForFunction(()=>navigator.serviceWorker.controller&&marketTracking&&!marketSyncController);
 const snapshot=await page.evaluate(async()=>{
  await marketSetting('offset',540);
  const day=Date.UTC(2026,10,11),id='grvt-trade',series=MARKET_SERIES[id];
  await marketWriteDay(series,day,b=>{
   for(let i=0;i<420;i++){
    if(i>=310&&i<335){b.status[i]=MARKET_STATUS.missing;continue;}
    b.status[i]=MARKET_STATUS.valid;const p=46800+Math.sin(i/30)*80+Math.sin(i/14)*45+i*.35;
    series.fields.forEach((f,j)=>b.columns[j][i]=({open:p,high:p+20,low:p-20,close:p+10*Math.sin(i/3),volumeBase:1,volumeQuote:p,trades:1})[f]);
   }
  });
  const ev=(type,time,price,quantity,realizedPnl,i)=>({id:'e'+i,type,datetime:time,price,quantity,realizedPnl,fee:1,reason:'synthetic',memo:''});
  const tr=(id,symbol,events,other={})=>({id,symbol,type:'stock',date:'2026-11-11',side:'long',legs:[],cryptoJournal:{version:1,direction:'Long',entryAt:events[0]?.datetime??'2026-11-11T09:00:23',entryPrice:46800,positionSize:2,entryFee:1,realizedPnl:null,result:''},events,...other});
  const normal=[ev('Entry','2026-11-11T09:00:23',46800,2,null,0),ev('Partial TP','2026-11-11T11:00:30',46860,1,60,1),ev('Add Entry','2026-11-11T11:30:20',46870,1,null,2),ev('Final Exit','2026-11-11T13:00:10',46900,2,130,3)];
  const gap=[ev('Entry','2026-11-11T13:00:23',46800,2,null,0),ev('Final Exit','2026-11-11T15:00:10',46900,2,200,1)];
  for(const trade of [tr('normal','BTCUSDT',normal),tr('gap','BTCUSDT',gap),tr('bare','BTC',normal),tr('summary','BTCUSDT',[normal[0]],{historyMode:'summary',finalSummary:{datetime:'2026-11-11T13:00:10',realizedPnl:75,result:'Win',price:null,rawText:'synthetic'}}),tr('long','BTCUSDT',[ev('Entry','2026-08-14T09:00:23',46800,2,null,0),ev('Final Exit','2026-11-11T13:00:10',46900,2,200,1)]),tr('tiny','BTCUSDT',[ev('Entry','2026-11-11T09:00:23',46800,2,null,0),ev('Final Exit','2026-11-11T09:00:50',46900,2,1234567890123,1)]),tr('overlimit','BTCUSDT',[ev('Entry','2026-08-01T09:00:23',46800,2,null,0),ev('Final Exit','2026-11-11T13:00:10',46900,2,200,1)])])await dbPut('trades',trade);
  await _initStorageCore();return {trades:JSON.stringify(await dbSnapshot()),day:JSON.stringify(await marketRead('days',[id,day]))};
 });
 // Trace normal post-reload startup writes before measuring feature-only activity.
 await page.addInitScript(()=>{window.d1StartupWrites=[];const tx=IDBDatabase.prototype.transaction;IDBDatabase.prototype.transaction=function(stores,mode,...rest){if(mode==='readwrite')d1StartupWrites.push({database:this.name,stores,stack:String(new Error().stack)});return tx.call(this,stores,mode,...rest);};});
 await context.setOffline(true);await page.reload();await page.waitForFunction(()=>load().length===7&&marketTracking&&!marketSyncController);
 const startupWrites=await page.evaluate(()=>d1StartupWrites);
 console.log('STARTUP write traces (before measurement; existing initialization)',JSON.stringify(startupWrites));
 assert.deepEqual(await page.evaluate(async()=>({trades:JSON.stringify(await dbSnapshot()),day:JSON.stringify(await marketRead('days',['grvt-trade',Date.UTC(2026,10,11)]))})),snapshot);
 await page.evaluate(()=>{window.d1Reads=0;window.d1Writes=0;window.d1WriteSources=[];window.d1Runs=0;window.d1SyncCalls=[];const sync=marketSync;marketSync=(...args)=>{d1SyncCalls.push(args);return sync(...args);};const read=marketRead,tx=marketTransaction,rr=marketReadRange;window.d1OrigReadRange=rr;marketRead=(...args)=>{if(args[0]==='days')d1Reads++;return read(...args);};marketTransaction=(stores,mode,...args)=>{if(mode==='readwrite'){d1Writes++;d1WriteSources.push([stores,String(new Error().stack)]);}return tx(stores,mode,...args);};marketReadRange=async function*(...args){d1Runs++;yield*rr(...args);};});
 page.on('request',r=>requests.push(r.url()));
 const dialog=page.getByRole('dialog',{name:'BTC 損益推移'});
 const open=async(id)=>{await page.evaluate(id=>openTradeDetail(id),id);await page.getByRole('button',{name:'保有中の損益分析'}).click();await dialog.waitFor();};
 const waitResult=()=>page.waitForFunction(()=>excursionView?.result&&!document.querySelector('#excursion-reload').hidden);
 const close=async()=>{await dialog.getByRole('button',{name:'閉じる'}).click();await dialog.waitFor({state:'hidden'});};
 const shot=async(name)=>{if(process.env.JOURNAL_EXCURSION_SCREENSHOTS){fs.mkdirSync(process.env.JOURNAL_EXCURSION_SCREENSHOTS,{recursive:true});await page.screenshot({path:process.env.JOURNAL_EXCURSION_SCREENSHOTS+'/'+name+'.png'});}};
 await open('normal');await waitResult();
 assert.match(await dialog.locator('#excursion-status').innerText(),/対象確定足を読取/);
 assert.match(await dialog.locator('#excursion-metrics').innerText(),/\+\$190/);
 assert.match(await dialog.locator('#excursion-net').innerText(),/\+\$186/);
 assert.notEqual(await page.evaluate(()=>excursionView.result.ratio),null);
 for(const width of [360,393,480]){await page.setViewportSize({width,height:740});const g=await dialog.evaluate(el=>({overflow:el.scrollWidth>el.clientWidth+1,viewport:innerHeight,controls:[...el.querySelectorAll('button:not([hidden])')].filter(b=>b.getClientRects().length).map(b=>({height:b.getBoundingClientRect().height,bottom:b.getBoundingClientRect().bottom})),values:[...el.querySelectorAll('.excursion-metrics strong')].map(x=>({height:x.offsetHeight,lineHeight:parseFloat(getComputedStyle(x).lineHeight),overflow:x.scrollWidth>x.clientWidth+1}))}));assert.equal(g.overflow,false);assert.ok(g.controls.every(x=>x.height>=44&&x.bottom<=g.viewport),JSON.stringify(g));assert.ok(g.values.every(x=>x.height<=x.lineHeight+1&&!x.overflow),JSON.stringify(g));await shot('normal-'+width);}
 await page.setViewportSize({width:360,height:740});
 await dialog.getByRole('button',{name:'詳細・計算条件'}).click();assert.match(await dialog.locator('#excursion-details').innerText(),/約定分除外/);await dialog.getByRole('button',{name:'詳細・計算条件'}).click();
 await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});assert.ok(await page.locator('#trade-detail-overlay').isVisible());
 console.log('PASS 360/393/480, 44px controls, valid Gross & Net distinct, details and Escape keep Trade Detail');
 await open('gap');await waitResult();assert.match(await dialog.locator('#excursion-status').innerText(),/欠損・不明あり/);assert.equal(await page.evaluate(()=>excursionView.result.ratio),null);assert.ok(await dialog.locator('.excursion-gap').count()>0);assert.match(await dialog.locator('#excursion-net').innerText(),/\+\$198/);await shot('gap-360');await close();
 console.log('PASS missing price coverage disconnects line and suppresses capture ratio without losing actual Gross/Net');
 const before=await page.evaluate(()=>d1Reads);await open('bare');await dialog.getByRole('button',{name:'参考値で分析する'}).waitFor();assert.equal(await page.evaluate(()=>d1Reads),before);await shot('bare-360');await dialog.getByRole('button',{name:'参考値で分析する'}).click();await waitResult();await close();
 await open('bare');await dialog.getByRole('button',{name:'参考値で分析する'}).waitFor();await close();
 await open('summary');await page.waitForFunction(()=>excursionView?.plan?.reason);assert.match(await dialog.locator('#excursion-net').innerText(),/登録損益/);assert.equal(await dialog.locator('#excursion-result').isVisible(),false);await shot('summary-360');await close();
 await open('overlimit');await page.waitForFunction(()=>excursionView?.plan?.reason);assert.match(await dialog.locator('#excursion-status').innerText(),/90日/);await shot('overlimit-360');await close();
 await open('tiny');await waitResult();assert.match(await dialog.locator('#excursion-status').innerText(),/約定時点のみ/);assert.match(await dialog.locator('#excursion-metrics').innerText(),/約定のみ/);assert.equal(await page.evaluate(()=>excursionView.result.ratio),null);assert.equal(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);await shot('tiny-360');await close();
 console.log('PASS unknown currency temporary confirmation, legacy Summary and long-period no-analysis reasons');
 await page.evaluate(()=>{marketReadRange=async function*(...args){await new Promise(resolve=>{window.d1Release=resolve;});yield*d1OrigReadRange(...args);};});
 await open('normal');await page.waitForFunction(()=>typeof d1Release==='function');await dialog.getByRole('button',{name:'読込中止'}).click();await page.evaluate(()=>{d1Release();});await page.waitForTimeout(50);assert.match(await dialog.locator('#excursion-status').innerText(),/中止/);assert.equal(await dialog.locator('#excursion-result').isVisible(),false);
 await page.evaluate(()=>{marketReadRange=async function*(){throw Error('synthetic failure');};});await dialog.getByRole('button',{name:'保存済みデータ再読込'}).click();await page.waitForFunction(()=>document.querySelector('#excursion-status').textContent.includes('synthetic failure'));await page.evaluate(()=>{marketReadRange=async function*(...args){d1Runs++;yield*d1OrigReadRange(...args);};});await dialog.getByRole('button',{name:'保存済みデータ再読込'}).click();await waitResult();await close();
 console.log('PASS read cancellation, error and retry, stale result not shown');
 const dayReads=await page.evaluate(()=>d1Reads),start=Date.now();await open('long');await waitResult();const perf=await page.evaluate(()=>({bins:excursionView.result.bins.length,reads:d1Reads,prices:excursionView.result.counts.price,writes:d1Writes}));assert.ok(perf.bins<=181);assert.ok(perf.reads-dayReads<=91);console.log(JSON.stringify(await page.evaluate(()=>d1WriteSources),null,2));assert.equal(perf.writes,0);await shot('long-360');await close();
 console.log('MEASURE long duration ms',Date.now()-start,'day reads',perf.reads-dayReads,'display bins',perf.bins);
 assert.equal(await page.evaluate(()=>d1Writes),0);assert.deepEqual(await page.evaluate(()=>d1StartupWrites),startupWrites);assert.deepEqual(await page.evaluate(()=>d1SyncCalls),[]);assert.deepEqual(requests,[]);assert.deepEqual(await page.evaluate(async()=>({trades:JSON.stringify(await dbSnapshot()),day:JSON.stringify(await marketRead('days',['grvt-trade',Date.UTC(2026,10,11)]))})),snapshot);assert.deepEqual(errors,[]);
 console.log('PASS 89 day bounded local reads, offline no requests or writes, data unchanged');
 }finally{await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
