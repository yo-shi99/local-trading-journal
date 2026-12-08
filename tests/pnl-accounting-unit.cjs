const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ctx=vm.createContext({structuredClone,document:{addEventListener(){}}});
for(const name of ['crypto-journal','trade-events','trade-state','calc','trade-import-format','update-import-parser','bulk-trade-update','legacy-trade-history','reports']){
  vm.runInContext(fs.readFileSync('js/'+name+'.js','utf8'),ctx);
}
const day1='2026-11-30', day2='2026-12-01';
const event=(type,date,fee,realizedPnl)=>({id:type,type,datetime:date+'T09:00',quantity:1,price:100,fee,realizedPnl,reason:'',memo:''});
const complete={id:'known',symbol:'BTC',date:day1,events:[event('Entry',day1,-.1,null),event('Final Exit',day2,.2,2)]};
const missing={...complete,id:'missing',events:[event('Entry',day1,0,null),event('Final Exit',day2,undefined,99)]};
const open={...complete,id:'open',events:[event('Entry',day1,.3,null)]};
const legacy={id:'old',symbol:'BTC',date:day1,cryptoJournal:{version:1,entryAt:day1+'T09:00',exitAt:day2+'T10:00',direction:'Long',entryPrice:100,positionSize:1,realizedPnl:15}};
const summary={...legacy,id:'summary',historyMode:'summary',finalSummary:{datetime:day2+'T10:00',price:null,realizedPnl:9,result:'Win',rawText:''}};
const run=(expr,trades)=>{Object.assign(ctx,{trades,day1,day2});return JSON.parse(JSON.stringify(vm.runInContext(expr,ctx)));};
let count=0;
const test=(name,fn)=>{fn();console.log('PASS',name);count++;};
const period=trades=>run('getPeriodFinancials(trades,day1,day2)',trades);
test('confirmed Closed and Open use booked signed fees exactly once; performance excludes Open',()=>{
  const all=period([complete,open]);
  assert.equal(all.grossRealizedPnl,2);
  assert.ok(Math.abs(all.totalFees-.4)<1e-12);
  assert.ok(Math.abs(all.netRealizedPnl-1.6)<1e-12);
  const stats=run('computeStats(trades)',[complete,open]);
  assert.equal(run('buildRptGroupStats(trades).avgPnl',[complete,open]),1.9);
  assert.equal(stats.classifiedCount,1);assert.equal(stats.wins,1);assert.equal(stats.avgWinValue,1.9);
  assert.deepEqual(run('getNetPnlByDate(trades[0])',[complete]),{[day1]:.1,[day2]:1.8});
});
test('mixed and all-unknown totals keep the populations separate',()=>{
  const mixed=period([complete,missing,legacy,summary]);
  assert.equal(mixed.netRealizedPnl,1.9000000000000001);
  assert.equal(mixed.grossRealizedPnl,101);
  assert.equal(mixed.registeredPnl,24);
  assert.deepEqual(mixed.coverage.net,{known:1,missing:3,partial:0});
  assert.deepEqual(mixed.coverage.gross,{known:2,missing:2,partial:0});
  assert.equal(period([missing,legacy,summary]).netRealizedPnl,null);
  assert.equal(run('computeStats(trades)',[missing,legacy,summary]).classifiedCount,0);
});
test('partial gross, signed fees, invalid records and missing reasons are independent',()=>{
  const incomplete={...complete,events:[
    {...complete.events[0],quantity:2},{...event('Partial TP',day2,0,null)},...complete.events.slice(1)]};
  const invalid={...complete,id:'bad',events:[null]};
  const p=period([incomplete,invalid]);
  assert.equal(p.grossRealizedPnl,2);assert.deepEqual(p.coverage.gross,{known:0,missing:1,partial:1});
  assert.equal(p.netRealizedPnl,null);assert.deepEqual(p.pending.map(x=>x.reason),['Gross P&Lの未登録','無効な取引履歴']);
});
test('canonical Gross, old aliases and Final Summary classification are enforced',()=>{
  const fill='更新種別: Final Exit\n決済日時: 2026-12-01 09:00\nExit価格: 100\n決済数量: 1\n手数料: -0.1\n';
  const summarize='更新種別: Final Summary\n決済日時: 2026-12-01 09:00\n結果: Win\n';
  for(const name of ['Gross P&L','実現損益','Realized P&L']){
    const out=run('parseUpdateImportText(trades[0])',[fill+name+': 0']);
    assert.deepEqual(out.errors,[]);assert.equal(out.event.realizedPnl,0);
  }
  assert.equal(run('parseUpdateImportText(trades[0]).summary.realizedPnl',[summarize+'登録損益（Gross・Net不明）: 2']),2);
  assert.equal(run('parseUpdateImportText(trades[0]).summary.realizedPnl',[summarize+'実現損益: 2']),2);
  assert.ok(run('parseUpdateImportText(trades[0]).errors',[summarize+'Gross P&L: 2']).length);
  assert.equal(run('parseBulkTradeUpdate(trades[0]).get("t").get("e").fields.get("Gross P&L").value',[
    'Bulk Trade Update: 1\nTrade ID: t\nEvent ID: e\nExpected Realized P&L: 1\n実現損益: 2\nEnd Event\nEnd Trade']),2);
});
test('execution buckets distinguish missing, partial and real zero without double-counting a Trade',()=>{
  const zero={...complete,events:[event('Entry',day1,0,null),event('Final Exit',day2,0,0)]};
  const bucket=trades=>run("getExecutionFinancials(trades, date => date.endsWith('-01'))",trades);
  assert.equal(bucket([zero,missing]).netRealizedPnl,0);
  assert.deepEqual(bucket([zero,missing]).coverage.net,{known:1,missing:1,partial:0});
  assert.equal(bucket([missing]).netRealizedPnl,null);
  assert.deepEqual(bucket([]).coverage.net,{known:0,missing:0,partial:0});
  const html=run("renderExecutionNetBuckets(trades,['November','December'],date=>Number(date.slice(5,7))-11,'月別')",[zero,missing]);
  assert.match(html,/December.*\$0\.00（部分集計） · 確定 1 \/ 未確定 1件/);
  assert.match(run("renderExecutionNetBuckets(trades,['Tuesday'],date=>date===day2?0:-1,'曜日別')",[missing]),/Tuesday.*未確定 · 確定 0 \/ 未確定 1件/);
});
test('Reports and top-level statistics agree on PF for wins, losses, BE, and empty cohorts',()=>{
  for(const [gross,pf,rate] of [[2,'∞',100],[-2,'0.00',0],[0,'—',0]]){
    const trade={...complete,events:[event('Entry',day1,0,null),event('Final Exit',day2,0,gross)]};
    const stats=run('rptBuildPerfStats(trades)',[trade]);
    assert.equal(stats.profitFactor,pf);
    assert.equal(stats.profitFactor,run('computeStats(trades).pf',[trade]));
    assert.equal(stats.winRate,rate);
    assert.equal(stats.totalPnl,gross);
    assert.equal(stats.tradeExpectancy,gross);
  }
  for(const rows of [[],[missing,legacy,open]]){
    const stats=run('rptBuildPerfStats(trades)',rows);
    for(const key of ['totalPnl','winRate','tradeExpectancy','avgDailyPnl','dailyWinRate']) assert.equal(stats[key],null,key);
    assert.equal(stats.profitFactor,'—');
    const html=run("(() => {const el={};renderReportPerfSummary(trades,el);return el.innerHTML;})()",rows);
    assert.match(html,/確定済みのClosed Trade 0件/);
    assert.match(html,/Win %<\/div><div class="perf-stat-value">—/);
    assert.doesNotMatch(html,/—%/);
    assert.match(run('rptCrossCell(undefined)',rows),/—/);
  }
});
console.log(count+' tests passed');
