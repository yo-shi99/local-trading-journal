const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const ctx=vm.createContext({document:{addEventListener(){}},TextEncoder,structuredClone,URLSearchParams});
for(const file of ['crypto-journal','trade-events','trade-state','calc','reports','market-data','market-storage','trade-excursion'])vm.runInContext(fs.readFileSync('js/'+file+'.js','utf8'),ctx);
const run=s=>vm.runInContext(s,ctx),json=x=>JSON.parse(JSON.stringify(x));
const day=Date.UTC(2026,10,11),minute=60000,now=day+10*minute;
const e=(type,time,price,quantity,realizedPnl=null,fee=1,id=type+time)=>({id,type,datetime:'2026-11-11T'+time,price,quantity,realizedPnl,fee,reason:'synthetic',memo:''});
const entry=e('Entry','09:00:23',100,2),exit=e('Final Exit','09:05:20',105,2,10);
const t=(events=[entry,exit],overrides={})=>({id:'synth',symbol:'BTCUSDT',type:'stock',date:'2026-11-11',side:'long',legs:[],cryptoJournal:{version:1,direction:'Long',entryAt:entry.datetime,entryPrice:100,positionSize:2,entryFee:1,realizedPnl:null,result:''},events,...overrides});
const plan=(trade=t(),confirmed=false,clock=now,offset=540)=>{Object.assign(ctx,{trade,clock,offset,confirmed});return json(run('excursionPlan(trade,offset,clock,confirmed)'));};
const row=(o,h,l,c,status=1)=>({status,values:[o,h,l,c,0,0,0]});
const rows=Array.from({length:6},()=>row(100,110,90,102));
async function calc(p,rs=rows,opts={}){Object.assign(ctx,{p,rs,from:opts.from??day,split:opts.split??rs.length,cancel:!!opts.cancel,reads:0});return json(await run(`excursionAnalyze(p,{current:()=>!cancel,read:async function*(id,fromMs,toMs){if(id!=='grvt-trade')throw Error('wrong source');reads++;for(let i=0;i<rs.length;i+=Math.max(1,split)){const sel=rs.slice(i,i+split);yield {series:id,start:from+i*60000,interval:60000,availableAfterMs:60000,fields:MARKET_SERIES[id].fields,status:sel.map(r=>r.status),columns:MARKET_SERIES[id].fields.map((_,j)=>sel.map(r=>r.values?.[j]??0))};}}})`));}
let passed=0;async function test(name,fn){await fn();passed++;console.log('PASS',name);}
(async()=>{
await test('actual gross vs Net, complete observed 1m extrema, entry/exit boundaries excluded, no mutation',async()=>{
 const tr=t(),before=structuredClone(tr),p=plan(tr);assert.equal(p.gross,10);assert.equal(p.net,8);assert.equal(p.start,day+23000);assert.equal(p.end,day+5*minute+20000);
 const rs=rows.map((r,i)=>i===0||i===5?row(100,99999,.001,100):r),r=await calc(p,rs);assert.equal(r.counts.price,4);assert.equal(r.counts.execution,1);assert.equal(r.counts.partial,1);assert.equal(r.mfe.value,20);assert.equal(r.mae.value,-20);assert.equal(r.ratio,50);assert.deepEqual(tr,before);
});
await test('Short sign with distinct extremes',async()=>{
 const tr=t([entry,e('Final Exit','09:05:20',95,2,10)],{cryptoJournal:{...t().cryptoJournal,direction:'Short'},side:'short'}),p=plan(tr),r=await calc(p,rows.map(()=>row(100,103,91,100)));assert.equal(r.mfe.value,18);assert.equal(r.mae.value,-6);assert.equal(r.ratio,10/18*100);
});
await test('partial/add/partial and stored Gross, remaining quantity and same-time event order',async()=>{
 const ev=[entry,e('Partial TP','09:01:00',110,1,10),e('Add Entry','09:01:00',130,1,null),e('Final Exit','09:05:20',120,2,10)];
 const p=plan(t(ev));assert.equal(p.events[1].after.quantity,1);assert.equal(p.events[2].after.average,115);assert.equal(p.events[2].after.gross,10);
 const r=await calc(p,rows.map(()=>row(120,125,110,120)));assert.equal(r.counts.price,3);assert.equal(r.counts.execution,2);assert.equal(r.mfe.value,40);assert.equal(r.mae.value,0);assert.equal(r.ratio,50);
});
await test('missing exit Gross makes future estimate unknown, prior observation remains available',async()=>{
 const p=plan(t([entry,e('Partial TP','09:02:25',110,1,null),e('Final Exit','09:05:20',120,1,20)])),r=await calc(p);
 assert.equal(p.gross,null);assert.equal(p.net,null);assert.equal(r.counts.unknownGross,2);assert.equal(r.counts.price,1);assert.equal(r.ratio,null);assert.equal(p.events[2].after.gross,null);
});
await test('missing fee not confused with gross coverage',async()=>{const p=plan(t([entry,{...exit,fee:null}])),r=await calc(p);assert.equal(p.gross,10);assert.equal(p.net,null);assert.equal(r.ratio,50);});
await test('missing, zero without price, valid zero, corrupt bar and absent chunks',async()=>{
 const rs=[rows[0],row(0,0,0,0,2),row(100,110,90,102,2),row(0,0,0,0,3),row(100,99,101,100)];const r=await calc(plan(),rs,{split:2});assert.equal(r.counts.zeroNoPrice,1);assert.equal(r.counts.zero,2);assert.equal(r.counts.missing,1);assert.equal(r.counts.invalid,1);assert.equal(r.counts.price,1);assert.equal(r.ratio,null);assert.ok(r.bins.some(b=>b.gap));
 const missing=await calc(plan(),[rows[0]],{from:day+2*minute});assert.equal(missing.counts.pending,3);assert.equal(missing.counts.price,1);
});
await test('Open, no future event, minute-only short holding, no market reading',async()=>{
 const p=plan(t([entry]),false,day+3*minute+15000),r=await calc(p);assert.equal(p.status,'Open');assert.equal(r.counts.price,2);assert.equal(r.ratio,null);assert.equal(r.counts.partial,1);
 const tiny=plan(t([entry,e('Final Exit','09:00:40',105,2,10)]));const q=await calc(tiny);assert.equal(run('reads'),0);assert.equal(q.counts.eligible,0);assert.equal(q.mfe.value,10);assert.equal(q.ratio,null);
 assert.match(plan(t([entry,e('Add Entry','09:30:00',100,1)])).reason,/時刻/);
});
await test('bare BTC, inverse risk, venue confirmation, explicit compatible pair, unsupported',async()=>{
 for(const symbol of ['BTC','BTCUSD','BINANCE:BTCUSDT.P']){assert.equal(plan(t(undefined,{symbol})).needsConfirmation,true);assert.equal(plan(t(undefined,{symbol}),true).reason,null);}
 for(const symbol of ['BTCUSDT','BTCUSDC','GRVT:BTCUSDT.P'])assert.equal(plan(t(undefined,{symbol})).reason,null);
 for(const symbol of ['ETHUSDT','BTC/JPY','WBTCUSDT'])assert.ok(plan(t(undefined,{symbol})).reason);
});
await test('Invalid, summary and legacy are explicit unsupported; baseline remains read-only',async()=>{
 assert.match(plan(t([entry,e('Final Exit','09:05:20',105,3,10)])).reason,/Invalid/);
 const summary=plan(t([],{historyMode:'summary',finalSummary:{datetime:exit.datetime,price:105,realizedPnl:8,result:'Win',rawText:''}}));assert.equal(summary.registered,8);assert.match(summary.reason,/旧形式|Summary/);
 assert.match(plan(t([])).reason,/旧形式/);
 const baseline=plan(t([exit]));assert.equal(baseline.baselineUsed,true);assert.equal(baseline.events[0].before.quantity,0);
});
await test('90 day cap, cancellation, bins bounded / terminal close tie uses event result',async()=>{
 assert.match(plan(t([entry]),false,day+91*24*60*minute).reason,/90日/);
 const p=plan(t([entry,e('Final Exit','12:00:00',105,2,10)]),false,day+200*minute);
 const rs=Array.from({length:180},()=>row(100,130,90,125));
 const r=await calc(p,rs,{split:60});assert.ok(r.bins.length<=181);assert.equal(r.bins.at(-1).last,10);assert.equal(await calc(p,rs,{cancel:true}),null);
});
await test('large numeric overflow rejected, final negative capture suppressed, flat interval excluded',async()=>{
 const p=plan(t([entry,e('Final Exit','09:05:20',95,2,-10)]));assert.equal((await calc(p)).ratio,null);
 const tr=t([entry,e('Partial TP','09:01:00',110,2,20),e('Add Entry','09:03:00',110,1,null),e('Final Exit','09:05:20',115,1,5)]);const r=await calc(plan(tr));assert.equal(r.counts.flat,1);
 const big=plan(t([e('Entry','09:00:23',1,1e250),e('Final Exit','09:05:20',1,1e250,1)]));await assert.rejects(()=>calc(big,rows.map(()=>row(1e120,1e121,1e119,1e120))),/数値表現/);
});
console.log(`${passed} cases`);
})().catch(error=>{console.error(error);process.exitCode=1;});
