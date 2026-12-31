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
await test('D2 exact preceding closed minute, seconds and all six checkpoints; no future or high/low use',async()=>{
 const finish=e('Final Exit','13:05:20',105,2,10),p=plan(t([entry,finish]),false,day+250*minute);
 const rs=Array.from({length:246},(_,i)=>row(100,1000,1,100+i/10));
 const r=await calc(p,rs,{split:17});
 assert.deepEqual(r.checkpoints.map(x=>x.minutes),[5,15,30,60,120,240]);
 for(const x of r.checkpoints){assert.equal(x.status,'estimated');assert.equal(x.time,day+x.minutes*minute+23000);assert.equal(x.referenceTime,day+x.minutes*minute);assert.equal(x.referencePrice,100+(x.minutes-1)/10);assert.ok(Math.abs(x.value-(x.minutes-1)/5)<1e-10);}
 assert.equal(run('reads'),1);
});
await test('D2 exact boundary, actual exit at checkpoint takes precedence, Open after snapshot is future',async()=>{
 const p=plan(t([e('Entry','09:00:00',100,2),e('Final Exit','09:15:00',105,2,10)]),false,day+20*minute);
 const r=await calc(p,Array.from({length:20},()=>row(100,200,1,105)));
 assert.equal(r.checkpoints[0].referenceTime,day+5*minute);assert.equal(r.checkpoints[0].value,10);
 assert.deepEqual(r.checkpoints.slice(1).map(x=>x.status),Array(5).fill('closed'));
 const open=plan(t([entry]),false,day+15*minute+23000),o=await calc(open,Array.from({length:16},()=>row(100,200,1,105)));
 assert.deepEqual(o.checkpoints.map(x=>x.status),['estimated','estimated','future','future','future','future']);
});
await test('D2 any execution in chosen candle or through target inclusive is ambiguous; post-target fill is not',async()=>{
 for(const time of ['09:04:00','09:04:59','09:05:00','09:05:22','09:05:23']){
   const p=plan(t([entry,e('Add Entry',time,100,1)]),false,day+20*minute),r=await calc(p,Array.from({length:20},()=>row(100,110,90,105)));
   assert.equal(r.checkpoints[0].status,'unavailable',time);assert.equal(r.checkpoints[0].reason,'execution',time);assert.equal(r.checkpoints[0].value,null);
 }
 const p=plan(t([entry,e('Add Entry','09:05:24',200,1)]),false,day+20*minute),r=await calc(p,Array.from({length:20},()=>row(100,110,90,105)));
 assert.equal(r.checkpoints[0].value,10);
});
await test('D2 missing, nil zero, valid zero, expired, invalid; no prior or later price substitution',async()=>{
 for(const [bar,reason] of [[row(0,0,0,0,0),'pending'],[row(0,0,0,0,3),'missing'],[row(0,0,0,0,4),'expired'],[row(0,0,0,0,5),'invalid'],[row(0,0,0,0,2),'zeroNoPrice'],[row(100,99,101,100),'invalid']]){
   const rs=Array.from({length:20},()=>row(100,110,90,104));rs[4]=bar;
   const r=await calc(plan(t([entry]),false,day+20*minute),rs);
   assert.equal(r.checkpoints[0].reason,reason);assert.equal(r.checkpoints[0].value,null);assert.equal(r.checkpoints[0].referenceTime,null);
   assert.equal(r.checkpoints[1].value,8);
 }
 const rs=Array.from({length:20},()=>row(104,104,104,104,2)),r=await calc(plan(t([entry]),false,day+20*minute),rs);
 assert.equal(r.checkpoints[0].value,8);
});
await test('D2 partial/add Long and Short, gross stored, missing Gross later affects final not past estimate',async()=>{
 const finish=e('Final Exit','09:40:01',105,2,10),rs=Array.from({length:45},()=>row(100,150,90,125));
 const ev=[entry,e('Partial TP','09:07:00',110,1,9),e('Add Entry','09:08:00',140,1),finish];
 const p=plan(t(ev),false,day+45*minute),r=await calc(p,rs);
 assert.equal(r.checkpoints[0].value,50);assert.equal(r.checkpoints[1].value,19);
 const short=plan(t(ev,{cryptoJournal:{...t().cryptoJournal,direction:'Short'},side:'short'}),false,day+45*minute),sr=await calc(short,rs);
 assert.equal(sr.checkpoints[0].value,-50);assert.equal(sr.checkpoints[1].value,-1);
 const unknown=plan(t([entry,{...ev[1],realizedPnl:null},ev[2],finish]),false,day+45*minute),ur=await calc(unknown,rs);
 assert.equal(ur.checkpoints[0].value,50);assert.equal(ur.checkpoints[1].reason,'unknownGross');assert.equal(unknown.gross,null);
 Object.assign(ctx,{unknown,cp:ur.checkpoints[0]});assert.deepEqual(json(run("excursionSimulate(unknown,cp,'all')")),{status:'triggered',actual:null,simulated:50,difference:null});
});
await test('D2 flat checkpoint is unavailable and zero loss threshold uses unrounded value',async()=>{
 const p=plan(t([entry,e('Partial TP','09:02:00',110,2,20),e('Add Entry','09:07:00',100,1)]),false,day+20*minute),r=await calc(p,Array.from({length:20},()=>row(100,110,90,100)));
 assert.equal(r.checkpoints[0].reason,'flat');assert.equal(r.checkpoints[1].value,20);
 const simulate=(plan,point,mode)=>{Object.assign(ctx,{sp:plan,cp:point,mode});return json(run('excursionSimulate(sp,cp,mode)'));};
 const c={status:'Closed',gross:-85},o={status:'Open',gross:9};
 for(const value of [-25,0,1e-8,65]){
   const point={status:'estimated',value};
   assert.deepEqual(simulate(c,point,'all'),{status:'triggered',actual:-85,simulated:value,difference:value+85});
   const l=simulate(c,point,'loss');assert.equal(l.status,value<=0?'triggered':'not-triggered');assert.equal(l.simulated,value<=0?value:-85);
   const ol=simulate(o,point,'loss');assert.equal(ol.actual,null);assert.equal(ol.difference,null);assert.equal(ol.simulated,value<=0?value:null);
 }
 assert.deepEqual(simulate(c,{status:'closed'},'all'),{status:'closed',actual:-85,simulated:-85,difference:0});
 assert.deepEqual(simulate(c,{status:'unavailable'},'loss'),{status:'unavailable',actual:-85,simulated:null,difference:null});
 assert.deepEqual(simulate(o,{status:'future'},'loss'),{status:'future',actual:null,simulated:null,difference:null});
 assert.deepEqual(simulate({status:'Closed',gross:null},{status:'closed'},'loss'),{status:'closed',actual:null,simulated:null,difference:null});
});
console.log(`${passed} cases`);
})().catch(error=>{console.error(error);process.exitCode=1;});
