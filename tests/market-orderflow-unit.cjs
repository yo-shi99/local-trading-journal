const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const ctx=vm.createContext({document:{addEventListener(){}},TextEncoder,structuredClone,URLSearchParams});
for(const file of ['market-data','market-storage','market-orderflow'])vm.runInContext(fs.readFileSync('js/'+file+'.js','utf8'),ctx);
vm.runInContext(fs.readFileSync('js/market-chart.js','utf8').split('let marketChartView=null;')[0],ctx);
const run=s=>vm.runInContext(s,ctx),json=x=>JSON.parse(JSON.stringify(x));
const min=60000,day=Date.UTC(2026,10,16),D=1440*min;
const range=(from,count,step=1)=>({from,to:from+count*step*min,step:step*min});
const fixture=(rows)=>{ctx.rows=rows;run(`marketReadRange=async function*(id,from,to){
 const series=MARKET_SERIES[id],interval=series.step,fields=series.fields;
 // Chunk by day and omit rows outside the stored timeline.
 for(const [time,status,v] of rows[id]||[])if(time>=from&&time<to)yield {series:id,start:time,interval,availableAfterMs:interval,fields,status:[status],columns:fields.map(f=>[v?.[f]??0])};
}`);};
const V=(base=3,buy=2,quote=300,bq=100)=>({volumeBase:base,buyBase:buy,volumeQuote:quote,buyQuote:bq});
let passed=0;
async function test(name,fn){await fn();passed++;console.log('PASS',name);}
async function call(fn,...args){ctx.args=args;return json(await run(fn+'(...args)'));}
const cvd=(r,a='view',u='USDT',first=null,now=r.to)=>call('marketFlowReadCvd','binance-futures',r,a,u,first,now);
const oi=(r,u='BTC',now=r.to)=>call('marketFlowReadOi',r,u,now);
(async()=>{
await test('independent quote/base values and zero',async()=>{
 fixture({'binance-futures':[[day,1,V()],[day+min,2,V(0,0,0,0)],[day+2*min,1,V(4,1,300,240)]]});
 const r=range(day,3);
 assert.deepEqual((await cvd(r)).bars.map(b=>b.value),[-100,-100,80]);
 assert.deepEqual((await cvd(r,'view','BTC')).bars.map(b=>b.value),[1,1,-1]);
});
await test('start of view recomputes on pan, daily prefix maintained',async()=>{
 fixture({'binance-futures':Array.from({length:5},(_,i)=>[day+i*min,1,V(2,2,200,200)])});
 const r=range(day+2*min,3);
 assert.deepEqual((await cvd(r)).bars.map(b=>b.value),[200,400,600]);
 assert.deepEqual((await cvd(r,'daily')).bars.map(b=>b.value),[600,800,1000]);
 assert.deepEqual((await cvd(r,'first','USDT',day)).bars.map(b=>b.value),[600,800,1000]);
});
await test('UTC daily and ISO Monday boundaries reset, weekly retains Sunday previous period',async()=>{
 const sunday=day-D, time=day-min;
 fixture({'binance-futures':[[time,1,V()],[day,1,V()],[day+min,1,V()]]});
 for(const a of ['daily','weekly']){
 const b=(await cvd(range(time,3),a)).bars;
 assert.deepEqual(b.map(x=>x.value),[-100,-100,-200]);
 assert.notEqual(b[0].segment,b[1].segment);
 }
 assert.equal(await call('marketFlowBoundary',sunday,'weekly'),day-7*D);
});
await test('distinct missing statuses, absent slots, invalid volumes, gap rebase and incomplete aggregate',async()=>{
 fixture({'binance-futures':[[day,1,V()],[day+min,3],[day+2*min,4],[day+3*min,5],[day+5*min,1,V(1,2,1,2)],[day+6*min,1,V()],[day+7*min,1,V()]]});
 const b=(await cvd(range(day,8))).bars;
 assert.deepEqual(b.map(x=>x.value),[-100,null,null,null,null,null,-100,-200]);
 assert.equal(b[1].counts[3],1);assert.equal(b[2].counts[4],1);assert.equal(b[3].counts[5],1);assert.equal(b[4].counts[0],1);assert.equal(b[5].counts[5],1);
 assert.equal(b[6].origin,day+6*min);assert.match(b[6].reason,/欠損後/);assert.notEqual(b[0].segment,b[6].segment);
 const agg=(await cvd(range(day,2,5))).bars;assert.deepEqual(agg.map(x=>x.value),[null,null]);
});
await test('first loaded 90 day limit, future minutes excluded',async()=>{
 fixture({'binance-futures':[[day,1,V()],[day+min,1,V()]]});
 assert.equal((await cvd(range(day,2),'first','BTC',day-91*D)).overLimit,true);
 assert.deepEqual((await cvd(range(day,2),'view','BTC',null,day+min)).bars.map(b=>b.value),[1,null]);
});
await test('1m OI observation only and saved quote values, availability cutoff',async()=>{
 fixture({'binance-oi':[[day,1,{openInterest:5,openInterestValue:700}],[day+5*min,1,{openInterest:7,openInterestValue:800}]]});
 const r=range(day,10);
 assert.deepEqual((await oi(r)).bars.map(b=>b.value),[5,null,null,null,null,7,null,null,null,null]);
 assert.equal((await oi(r,'USDT')).bars[5].value,800);
 assert.equal((await oi(r,'BTC',day+7*min)).bars[5].value,null);
 assert.equal((await oi(r)).bars[5].available,day+10*min);
});
await test('>=5m latest expected OI no stale fallback; partial gaps visible',async()=>{
 fixture({'binance-oi':[[day,1,{openInterest:4}],[day+5*min,3],[day+10*min,1,{openInterest:6}],[day+15*min,1,{openInterest:8}],[day+20*min,1,{openInterest:9}],[day+25*min,4]]});
 const b=(await oi(range(day,2,15))).bars;
 assert.equal(b[0].value,6);assert.equal(b[0].counts[3],1);assert.equal(b[0].sample,day+10*min);
 assert.equal(b[1].value,null);assert.equal(b[1].counts[4],1);
});
await test('shared oldest first-loaded range maintained and updated by past navigation, independent series',async()=>{
 fixture({'binance-futures':[[day,1,V()],[day+min,1,V()]],'binance-spot':[[day+min,1,V(1,1,100,100)]]});
 ctx.v={anchor:'view',cvdUnit:'USDT',oiUnit:'BTC',firstLoaded:null,now:day+5*min};ctx.r=range(day+min,2);
 let a=json(await run('marketFlowRead(v,r,()=>true)'));assert.equal(a['binance-futures'].bars[0].value,-100);assert.equal(a['binance-spot'].bars[0].value,100);
 assert.equal(run('v.firstLoaded'),day+min);
 ctx.r=range(day,2);await run('marketFlowRead(v,r,()=>true)');assert.equal(run('v.firstLoaded'),day);
 ctx.r=range(day+min,2);run("v.anchor='first'");a=json(await run('marketFlowRead(v,r,()=>true)'));assert.equal(run('v.firstLoaded'),day);assert.equal(a['binance-futures'].bars[0].value,-200);assert.equal(a['binance-spot'].bars[0].value,100);
});
console.log(passed+' tests passed');
})().catch(e=>{console.error(e);process.exitCode=1;});
