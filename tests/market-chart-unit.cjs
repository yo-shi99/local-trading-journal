const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const ctx=vm.createContext({document:{addEventListener(){}},TextEncoder,structuredClone,URLSearchParams});
for(const file of ['crypto-journal','trade-events','trade-state','calc','reports','market-data','market-storage','pine-export'])
  vm.runInContext(fs.readFileSync('js/'+file+'.js','utf8'),ctx);
vm.runInContext(fs.readFileSync('js/market-chart.js','utf8').split('let marketChartView=null;')[0],ctx);
const run=s=>vm.runInContext(s,ctx),json=x=>JSON.parse(JSON.stringify(x));
async function call(fn,...args){ctx.args=args;return json(await run(fn+'(...args)'));}
const day=Date.UTC(2026,10,11),min=60000;
const events=[
 ['Entry','09:00:23',100,2,null],['Partial TP','09:00:41',104,1,4],
 ['Add Entry','09:01:00',130,1,null],['Partial SL','09:02:02',98,.5,-3],['Final Exit','09:04:55',120,1.5,8]
].map(([type,time,price,quantity,realizedPnl],i)=>({id:'f'+i,type,datetime:'2026-11-11T'+time,price,quantity,realizedPnl,fee:0,reason:'synthetic',memo:''}));
const t={id:'test',symbol:'BTCUSDT',type:'stock',side:'long',date:'2026-11-11',cryptoJournal:{version:1,direction:'Long',entryAt:'2026-11-11T09:00:23',entryPrice:100,positionSize:2,entryFee:0,realizedPnl:null,result:''},events};
let passed=0;
async function test(name,fn){await fn();passed++;console.log('PASS',name);}
function fixture(id,rows,start=day) {
  ctx.rows=rows;ctx.id=id;ctx.start=start;
  run(`marketReadRange=async function*(series,from,to){
    if(series!==id)throw Error('wrong series');
    const fields=MARKET_SERIES[series].fields;
    const make=(selected,offset)=>({series,start:start+offset*60000,interval:60000,fields,status:selected.map(r=>r[0]),columns:fields.map((f,j)=>selected.map(r=>r[1]?.[j]??0))});
    if(rows.length>2){yield make(rows.slice(0,2),0);yield make(rows.slice(2),2);}else yield make(rows,0);
  }`);
}
const range=(count,step=1)=>({from:day,to:day+count*min,step:step*min});
(async()=>{
await test('fixed offset and real seconds, stored order in one bar, remaining quantity average, all markers',async()=>{
 const before=structuredClone(t),p=await call('marketChartTradePlan',t,540,day+10*min);
 assert.equal(p.start,day+23000);assert.equal(p.end,day+4*min+55000);
 assert.deepEqual(p.markers.map(m=>m.label),['En','Tp','Ad','Sl','Ex']);
 assert.deepEqual(p.markers.map(m=>m.side),['Buy','Sell','Buy','Sell','Sell']);
 assert.deepEqual(p.averages,[{from:day+23000,to:day+min,price:100},{from:day+min,to:day+4*min+55000,price:115}]);
 assert.deepEqual(t,before);
 const u=await call('marketChartTradePlan',{...t,side:'short',cryptoJournal:{...t.cryptoJournal,direction:'Short'}},0,day+24*60*min);
 assert.equal(u.start,day+9*60*min+23000);
 assert.deepEqual(u.markers.map(m=>m.side),['Sell','Buy','Sell','Buy','Buy']);
});
await test('open end, legacy fallback and legacy summary price, no fabricated summary average',async()=>{
 const p=await call('marketChartTradePlan',{...t,events:events.slice(0,3)},540,day+9*min);
 assert.equal(p.status,'Open');assert.equal(p.averages.at(-1).to,day+9*min);
 const fallback=await call('marketChartTradePlan',{...t,events:events.slice(1)},540,day+10*min);
 assert.equal(fallback.markers[0].registration,'旧Entry');
 assert.equal(fallback.averages.at(-1).price,115);
 const summary=await call('marketChartTradePlan',{...t,events:[],historyMode:'summary',finalSummary:{datetime:'2026-11-11T09:04:55',realizedPnl:4,result:'Win',price:null,rawText:''}},540,day+10*min);
 assert.equal(summary.markers[1].price,null); assert.equal(summary.markers[1].registration,'Final Summary（登録価格）');assert.equal(summary.averages.length,0);
});
await test('invalid and non-BTC excluded',async()=>{
 ctx.bad={...t,events:events.slice(1).map((e,i)=>i===0?{...e,quantity:3}:e)};
 assert.throws(()=>run('marketChartTradePlan(bad,540,'+(day+10*min)+')'),/Invalid/);
 ctx.bad={...t,symbol:'ETHUSDT'};
 assert.throws(()=>run('marketChartTradePlan(bad,540,'+(day+10*min)+')'),/BTC/);
});
await test('all intervals, capped completed UTC range and no future bars',async()=>{
 for(const n of [1,5,15,30,60,240]){
  const w=await call('marketChartWindow',day+70*min,n,80,day+72*min+20000);
  assert.equal(w.from%(min*n),0);assert.equal(w.to%(min*n),0);assert.ok(w.to<=day+72*min+20000);
  assert.equal((w.to-w.from)/(min*n),80);
 }
 assert.deepEqual(await call('marketChartWindow',-100,1,80,day),{from:0,to:80*min,step:min});
});
await test('GRVT zero price is never OHLC; valid volume 0; cross-chunk aggregation',async()=>{
 fixture('grvt-trade',[[2,[0,0,0,0,0]],[1,[100,108,90,105,2]],[2,[0,0,0,0,0]],[1,[105,115,102,110,3]],[2,[0,0,0,0,0]]]);
 const out=await call('marketChartRead','grvt-trade',range(5,5)),b=out.bars[0];
 assert.deepEqual([b.open,b.high,b.low,b.close,b.volume,b.complete],[100,115,90,110,5,true]);
 assert.deepEqual(b.counts,[0,2,3,0,0,0]);
});
await test('all zero candles have no price but valid zero volume',async()=>{
 fixture('grvt-trade',Array.from({length:5},()=>[2,[0,0,0,0,0]]));
 const b=(await call('marketChartRead','grvt-trade',range(5,5))).bars[0];
 assert.deepEqual([b.open,b.high,b.low,b.close,b.volume,b.complete],[null,null,null,null,0,true]);
 assert.equal(b.counts[2],5);
});
await test('missing, pending, invalid and expired distinct; incomplete aggregate avoids misleading OHLC/volume',async()=>{
 fixture('binance-spot',[[1,[100,102,99,101,2]],[3],[0],[5],[4]]);
 const b=(await call('marketChartRead','binance-spot',range(5,5))).bars[0];
 assert.deepEqual(b.counts,[1,1,0,1,1,1]);
 assert.deepEqual([b.open,b.volume,b.complete],[null,null,false]);
});
await test('mark price volume unsupported, exact interval boundaries for markers, no alternate placement',async()=>{
 fixture('grvt-mark',[[1,[100,110,95,105]],[3]]);
 const data=await call('marketChartRead','grvt-mark',range(2));assert.equal(data.hasVolume,false);
 assert.equal(data.bars[0].volume,null);
 assert.equal((await call('marketChartBarFor',{time:day+min-1,price:111},range(2),data.bars)).time,day);
 assert.equal(await call('marketChartBarFor',{time:day+min,price:111},range(2),data.bars),null);
 assert.equal(await call('marketChartBarFor',{time:day+2*min,price:111},range(2),data.bars),null);
});
await test('corrupted prices not depicted and unreturned slots pending',async()=>{
 fixture('binance-futures',[[1,[100,80,99,101,2]],[1,[100,102,99,101,3]]]);
 const out=await call('marketChartRead','binance-futures',range(5,5));assert.deepEqual(out.bars[0].counts,[3,1,0,0,0,1]);
 assert.equal(out.bars[0].open,null);
 ctx.range=range(1);await assert.rejects(run("marketChartRead('binance-oi',range)"),/不正/);
});
await test('registration quote is never assumed to be USDT',async()=>{
 for(const symbol of ['BTC','BTCUSD','BTCUSDC','BINANCE:BTCUSDT.P']){
  const plan=await call('marketChartTradePlan',{...t,symbol},540,day+10*min);
  assert.equal(await call('marketChartRegisteredPrice',plan.markers[0].price,plan.symbol),'登録価格 100（保存銘柄 '+symbol+'）');
 }
});
await test('latest async request cancellation',async()=>{
 fixture('grvt-trade',[[1,[100,110,95,105,1]]]);ctx.range=range(1);
 assert.equal(await run("marketChartRead('grvt-trade',range,()=>false)"),null);
});
await test('gesture midpoint, pan direction and aligned odd-count bounds',async()=>{
 const original=range(80), now=day+1000*min;
 const zoom=await call('marketChartGestureWindow',original,.25,.5,2,now);
 assert.equal(zoom.count,40);assert.equal(zoom.from,day);
 const pan=await call('marketChartGestureWindow',original,.5,.75,1,now);
 assert.equal(pan.from,day-20*min);assert.equal(pan.to-pan.from,80*min);
 const odd=await call('marketChartGestureWindow',original,.25,.75,80/31,now);
 assert.equal(odd.count,31);assert.equal(odd.to-odd.from,31*min);
 assert.equal((await call('marketChartGestureWindow',original,.5,.5,100,now)).count,12);
 assert.equal((await call('marketChartGestureWindow',original,.5,.5,.01,now)).count,160);
 assert.equal((await call('marketChartGestureWindow',{from:0,to:80*min,step:min},0,1,1,now)).from,0);
 assert.equal((await call('marketChartGestureWindow',original,1,-100,1,now)).to,now);
 assert.equal(await call('marketChartShortNumber',-1234567),'-1.235M');
 assert.equal(await call('marketChartShortNumber',0),'0');
 assert.equal(await call('marketChartShortNumber',null),'—');
 assert.equal(new Set(await call('marketChartAxisLabels',[100000.1,100000.2,100000.3,100000.4,100000.5])).size,5);
});
console.log(passed+' tests passed');
})().catch(error=>{console.error(error);process.exitCode=1;});
