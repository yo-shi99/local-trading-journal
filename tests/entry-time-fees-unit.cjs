const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const ctx=vm.createContext({structuredClone,document:{getElementById:()=>({addEventListener(){}})}});
for(const file of ['crypto-journal','trade-events','trade-state','calc','trade-import-format','analysis-import','update-import-parser','exit-update','trade-mutations'])vm.runInContext(fs.readFileSync(__dirname+'/../js/'+file+'.js','utf8'),ctx);
const run=(code,data={})=>{Object.assign(ctx,data);return JSON.parse(JSON.stringify(vm.runInContext(code,ctx)));};let count=0;const test=(name,fn)=>{fn();count++;console.log('PASS',name);};
const close=(type,quantity,pnl,fee,datetime,id)=>({id,type,quantity,price:type==='Final Exit'?73190.6:73154.9,realizedPnl:pnl,...(fee===undefined?{}:{fee}),datetime,reason:'理由',memo:'メモ'});
const base={id:'trade',symbol:'BTC',type:'stock',date:'2026-11-11',cryptoJournal:{version:1,direction:'Short',entryAt:'2026-11-11T00:38:58',entryPrice:73400,positionSize:.045,entryFee:0,exitAt:'',realizedPnl:null,result:''}};
const sample={...base,events:[close('Partial TP',.023,5.6373,.757153,'2026-11-11T00:40:39','tp'),close('Final Exit',.022,4.6068,.724586,'2026-11-11T00:46:35','exit')]};
const text=(type='Partial TP',fee='0.757153 USDT')=>`更新種別: ${type}\n決済日時: 2026-11-11 00:40:39\n決済価格: 73154.9\n決済数量: 0.023 BTC\n実現損益: 5.6373 USDT${fee===undefined?'':'\n手数料: '+fee}\n未知: 保持`;
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-12,`${a} != ${b}`);
for(const raw of ['2026-11-09 21:05:18','2026/11/9 21:05:18','2026年11月9日 21時05分18秒','2026-11-09T21:05:00','2026-11-09 21:05'])test('Entry parser preserves '+raw,()=>{const s=run('analysisDate(raw)',{raw});assert.ok(s.startsWith('2026-11-09T21:05'));assert.equal(s.length,raw.endsWith('21:05')?16:19);});
for(const value of ['2026-02-30 21:05:18','2026-11-09 25:05:18','2026-11-09 21:05:60','2026-11-09 21:05:18Z'])test('invalid/local timezone-ambiguous Entry rejected '+value,()=>assert.equal(run('analysisDate(raw)??null',{raw:value}),null));
for(const type of ['Partial TP','Partial SL','Final Exit'])for(const fee of ['0.757153 USDT','-0.1 USDT','0',''])test(type+' fee '+JSON.stringify(fee),()=>{const p=run('parseUpdateImportText(raw)',{raw:text(type,fee)});assert.equal(p.errors.length,fee===''?1:0);assert.equal(p.event.fee,fee===''?null:Number.parseFloat(fee));assert.equal(p.event.rawText,text(type,fee));assert.equal(p.unknown[0].label,'未知');});
for(const bad of ['Infinity','NaN','2%','不明'])test('fee invalid '+bad,()=>assert.ok(run('parseUpdateImportText(raw).errors',{raw:text('Final Exit',bad)}).length));
test('old no-fee event stays absent, not zero',()=>{const p=run('parseUpdateImportText(raw)',{raw:text().replace('\n手数料: 0.757153 USDT','')});assert.ok(p.errors.some(x=>x.includes('手数料')));assert.equal(Object.hasOwn(p.event,'fee'),false);});
for(const type of ['Final Summary'])test(type+' fee kept as unknown/raw only',()=>{const p=run('parseUpdateImportText(raw)',{raw:text(type)+'\n結果: Win'});assert.equal(Object.hasOwn(p.event,'fee'),false);assert.ok(p.unknown.some(x=>x.label==='手数料'));});
test('provided real sample totals, quantities, net result, and fee rates',()=>{
  const before=structuredClone(sample),s=run('getResolvedTradeState(t)',{t:sample});near(s.grossRealizedPnl,10.2441);near(s.totalFees,1.481739);near(s.netRealizedPnl,8.762361);near(s.realizedPnl,8.762361);assert.equal(s.status,'Closed');assert.equal(s.remainingQuantity,0);assert.equal(s.result,'Win');assert.equal(s.accountingBasis,'net');assert.equal(s.feeCoverage,'complete');assert.equal(sample.events[1].price,73190.6);assert.equal(sample.events[1].datetime,'2026-11-11T00:46:35');
  const f=run('t.events.map(getEventFinancials)',{t:sample});near(f[0].netRealizedPnl,4.880147);near(f[1].netRealizedPnl,3.882214);assert.equal(f[0].feeRate.toFixed(2),'13.43');assert.equal(f[1].feeRate.toFixed(2),'15.73');assert.deepEqual(sample,before);
});
for(const direction of ['Long','Short'])test('Gross positive / Net negative resolves Loss '+direction,()=>{const t={...base,cryptoJournal:{...base.cryptoJournal,direction},events:[close('Final Exit',.045,.3,.5,'2026-11-11T01:00','e')]};const s=run('getResolvedTradeState(t)',{t});near(s.realizedPnl,-.2);assert.equal(s.result,'Loss');});
test('loss plus fee is a larger loss',()=>near(run('getEventFinancials(e).netRealizedPnl',{e:close('Final Exit',1,-5,.5,'2026-11-11T01:00','e')}),-5.5));
for(const fee of [0,.5])test('zero gross fee rate is null, finite net '+fee,()=>{const e=close('Final Exit',.045,0,fee,'2026-11-11T01:00','e');const f=run('getEventFinancials(e)',{e});assert.equal(f.feeRate,null);near(f.netRealizedPnl,-fee);const s=run('getResolvedTradeState(t)',{t:{...base,events:[e]}});assert.equal(s.result,fee?'Loss':'BE');});
test('unregistered versus registered zero fee remain distinct',()=>{
  for(const fee of [undefined,0]){
    const t={...base,cryptoJournal:{...base.cryptoJournal,entryFee:fee},events:[close('Final Exit',.045,2,fee,'2026-11-11T01:00','e')]};
    const s=run('getResolvedTradeState(t)',{t});
    assert.equal(s.feeCoverage,fee===undefined?'none':'complete');
    assert.equal(s.totalFees,fee===undefined?null:0);
    assert.equal(s.netRealizedPnl,fee===undefined?null:2);
    assert.equal(s.realizedPnl,2);
  }
});
test('partial fee coverage never invents missing zero fees or changes legacy gross accounting',()=>{const t=structuredClone(sample);delete t.events[1].fee;const s=run('getResolvedTradeState(t)',{t});assert.equal(s.feeCoverage,'partial');assert.equal(s.netRealizedPnl,null);near(s.realizedPnl,10.2441);near(s.totalFees,.757153);near(run('getRealizationsByDate(t)["2026-11-11"]',{t}),10.2441);});
test('null gross makes net unconfirmed even when fee known',()=>{const t=structuredClone(sample);t.events[1].realizedPnl=null;const s=run('getResolvedTradeState(t)',{t});assert.equal(s.netRealizedPnl,null);assert.equal(s.feeCoverage,'complete');near(s.realizedPnl,5.6373);});
test('Net is booked per event day/week, no close-date rebilling',()=>{const t=structuredClone(sample);t.events[1].datetime='2026-11-16T00:46:35';const dates=run('getRealizationsByDate(t)',{t});near(dates['2026-11-11'],4.880147);near(dates['2026-11-16'],3.882214);const a=run('getPeriodTradeStats([t],"2026-11-09","2026-11-15")',{t}),b=run('getPeriodTradeStats([t],"2026-11-16","2026-11-22")',{t});near(a.realizedPnl,4.880147);near(a.grossRealizedPnl,5.6373);near(a.totalFees,.757153);assert.equal(a.closedTrades,0);near(b.realizedPnl,3.882214);assert.equal(b.closedTrades,1);});
test('Summary preserves its result and reports registered fees separately',()=>{const t={...sample,historyMode:'summary',finalSummary:{datetime:'2026-11-12T00:00',price:null,realizedPnl:2,result:'Win',rawText:''}};const s=run('getResolvedTradeState(t)',{t});assert.equal(s.realizedPnl,2);near(s.totalFees,1.481739);assert.equal(s.feeCoverage,'partial');assert.equal(s.netRealizedPnl,null);assert.deepEqual(run('getRealizationsByDate(t)',{t}),{'2026-11-12':2});});
test('Legacy saved PnL is unchanged; no fee guessing',()=>{const t={...base,fee:100,cryptoJournal:{...base.cryptoJournal,entryFee:undefined,exitAt:'2026-11-11T02:00:18',realizedPnl:2,fee:100}};const s=run('getResolvedTradeState(t)',{t});assert.equal(s.realizedPnl,2);assert.equal(s.totalFees,null);});
test('editing fee updates same ID, clearing removes property, raw omitted fee preserves prior value',()=>{const t=structuredClone(sample);const n=run('tradeMutationCandidate(t,"exit",{event:{...t.events[1],fee:1}})',{t});assert.equal(n.events[1].id,'exit');assert.equal(n.events.length,2);near(run('getResolvedTradeState(t).realizedPnl',{t:n}),8.486947);assert.throws(()=>run('tradeMutationCandidate(t,"exit",{event:{...t.events[1],fee:null}})',{t:n}),/登録済みの手数料/);});
test('stored derived fee/net fields are never trusted',()=>{const t=structuredClone(sample);t.events[0].netRealizedPnl=999;t.events[0].feeRate=999;near(run('getResolvedTradeState(t).realizedPnl',{t}),8.762361);});
test('fee overflow is Invalid, not Infinity',()=>{const t={...base,events:[close('Partial TP',.02,1,Number.MAX_VALUE,'2026-11-11T01:00','p'),close('Final Exit',.025,1,Number.MAX_VALUE,'2026-11-11T02:00','e')]};assert.equal(run('getResolvedTradeState(t).status',{t}),'Invalid');});
test('correct Entry seconds precede Exit seconds; genuinely earlier Exit remains Invalid',()=>{for(const time of ['2026-11-09T21:05:18','2026-11-09T21:40']){const t={...base,cryptoJournal:{...base.cryptoJournal,entryAt:time},events:[close('Final Exit',.045,1,0,'2026-11-09T21:38:52','e')]};assert.equal(run('getResolvedTradeState(t).status',{t}),time.endsWith('18')?'Closed':'Invalid');}});
test('different explicit fee currency is rejected instead of guessing conversion',()=>{assert.ok(run('parseUpdateImportText(raw).errors',{raw:text('Final Exit','0.01 BTC')}).some(x=>x.includes('手数料')));assert.deepEqual(run('parseUpdateImportText(raw).errors',{raw:text('Final Exit','0.1 usdt')}),[]);});
test('fee rate overflow for tiny gross remains null, never Infinity',()=>assert.equal(run('getEventFinancials(e).feeRate',{e:close('Final Exit',1,1e-320,1,'2026-11-11T01:00','e')}),null));
test('Summary/Legacy and mixed periods never relabel unknown old PnL as Gross or Net',()=>{const t={...base,cryptoJournal:{...base.cryptoJournal,exitAt:'2026-11-11T02:00',realizedPnl:2}};assert.equal(run('getResolvedTradeState(t).grossRealizedPnl',{t}),null);const s=run('getPeriodFinancials([t,u],\"2026-11-11\",\"2026-11-11\")',{t,u:sample});near(s.grossRealizedPnl,10.2441);near(s.netRealizedPnl,8.762361);assert.equal(s.registeredPnl,2);assert.equal(s.coverage.net.missing,1);near(s.totalFees,1.481739);});
test('New Entry fee parsing rejects invalid input and preserves zero or blank',()=>{
  const prefix='更新種別: New Entry\n手数料: ';
  for(const [value,expected] of [['0',0],['1.25 USDT',1.25],['-1 USDC',-1],['',null]]){
    const p=run('parseAnalysisText(raw)',{raw:prefix+value});
    assert.equal(p.fields.entryFee,expected);assert.deepEqual(p.errors,[]);
  }
  for(const value of ['-1 BTC','NaN','Infinity','1e999','2%']){
    const p=run('parseAnalysisText(raw)',{raw:prefix+value});
    assert.equal(Object.hasOwn(p.fields,'entryFee'),false);assert.equal(p.errors.length,1);
  }
});
test('Add Entry imports a fee without realized P&L',()=>{
  const p=run('parseUpdateImportText(raw)',{raw:text('Add Entry','0')});
  assert.deepEqual(p.errors,[]);assert.equal(p.event.fee,0);assert.equal(p.event.realizedPnl,null);
});
test('all fills count toward fee coverage and costs are booked on their own dates',()=>{
  const t={...base,cryptoJournal:{...base.cryptoJournal,entryFee:.5},events:[
    close('Add Entry',.005,99,.25,'2026-11-12T01:00','add'),
    close('Partial TP',.01,1,.125,'2026-11-13T01:00','tp'),
    close('Partial SL',.01,-.25,.125,'2026-11-14T01:00','sl'),
    close('Final Exit',.03,.125,0,'2026-11-15T01:00','exit'),
  ]};
  const s=run('getResolvedTradeState(t)',{t});
  assert.equal(s.totalFees,1);assert.equal(s.grossRealizedPnl,.875);assert.equal(s.netRealizedPnl,-.125);assert.equal(s.result,'Loss');
  assert.deepEqual(run('getFeeRealizationsByDate(t)',{t}),{'2026-11-11':.5,'2026-11-12':.25,'2026-11-13':.125,'2026-11-14':.125,'2026-11-15':0});
  assert.deepEqual(run('getRealizationsByDate(t)',{t}),{'2026-11-11':-.5,'2026-11-12':-.25,'2026-11-13':.875,'2026-11-14':-.375,'2026-11-15':.125});
  const p=run('getPeriodFinancials([t],"2026-11-11","2026-11-12")',{t});
  assert.equal(p.totalFees,.75);assert.equal(p.grossRealizedPnl,0);assert.equal(p.netRealizedPnl,-.75);
  delete t.events[0].fee;
  const partial=run('getResolvedTradeState(t)',{t});
  assert.equal(partial.totalFees,.75);assert.equal(partial.feeCoverage,'partial');assert.equal(partial.result,'Win');
});
test('explicit Entry event always takes precedence, including an unregistered event fee',()=>{
  const t={...sample,cryptoJournal:{...base.cryptoJournal,entryFee:100},events:[
    close('Entry',.045,500,.25,'2026-11-10T00:00','entry'),...sample.events,
  ]};
  near(run('getResolvedTradeState(t).totalFees',{t}),1.731739);
  assert.equal(run('getFeeRealizationsByDate(t)["2026-11-10"]',{t}),.25);
  delete t.events[0].fee;
  const s=run('getResolvedTradeState(t)',{t});
  near(s.totalFees,1.481739);assert.equal(s.feeCoverage,'partial');assert.equal(s.accountingBasis,'gross');
});
test('open initial Entry fee contributes before any event is saved',()=>{
  const t={...base,cryptoJournal:{...base.cryptoJournal,entryFee:.25}};
  const s=run('getResolvedTradeState(t)',{t});
  assert.equal(s.status,'Open');assert.equal(s.totalFees,.25);assert.equal(s.netRealizedPnl,-.25);
  assert.equal(run('getPnl(t)',{t}),-.25);
  assert.deepEqual(run('getRealizationsByDate(t)',{t}),{'2026-11-11':-.25});
  assert.equal(Object.hasOwn(t,'events'),false);
});
test('validation accepts signed finite fees and rejects nonfinite fees for all fills',()=>{
  for(const type of ['Entry','Add Entry','Partial TP','Partial SL','Final Exit']){
    const rebate=close(type,1,null,-1,'2026-11-11T01:00','e');
    assert.doesNotThrow(()=>run('validateTradeEvents([e]) ?? true',{e:rebate}));
    for(const fee of [NaN,Infinity,-Infinity]){
      const e=close(type,1,null,fee,'2026-11-11T01:00','e');
      assert.throws(()=>run('validateTradeEvents([e])',{e}),/手数料/);
    }
  }
});
test('maker rebates contribute to dated totals and can change a closed Loss to Win',()=>{
  const t={...base,cryptoJournal:{...base.cryptoJournal,entryFee:-.25},events:[
    close('Add Entry',.005,null,-.125,'2026-11-12T01:00','add'),
    close('Final Exit',.05,-.125,-.25,'2026-11-15T01:00','exit'),
  ]};
  const s=run('getResolvedTradeState(t)',{t});
  assert.deepEqual([s.grossRealizedPnl,s.totalFees,s.netRealizedPnl,s.result,s.feeCoverage],[-.125,-.625,.5,'Win','complete']);
  assert.deepEqual(run('getFeeRealizationsByDate(t)',{t}),{'2026-11-11':-.25,'2026-11-12':-.125,'2026-11-15':-.25});
  assert.deepEqual(run('getRealizationsByDate(t)',{t}),{'2026-11-11':.25,'2026-11-12':.125,'2026-11-15':.125});
  assert.equal(run('getPeriodFinancials([t],"2026-11-11","2026-11-15").netRealizedPnl',{t}),.5);
  const raw='更新種別: Add Entry\n日時: 2026-11-12 01:00\n価格: 100\n数量: .005\n手数料: -.125 USDC';
  assert.equal(run('parseUpdateImportText(raw).event.fee',{raw}),-.125);
});
test('mixed positive, zero and rebate fees cancel without losing complete coverage',()=>{
  const t={...base,cryptoJournal:{...base.cryptoJournal,entryFee:.25},events:[
    close('Add Entry',.005,null,0,'2026-11-12T01:00','add'),
    close('Final Exit',.05,.125,-.25,'2026-11-15T01:00','exit'),
  ]};
  const s=run('getResolvedTradeState(t)',{t});
  assert.deepEqual([s.totalFees,s.feeCoverage,s.grossRealizedPnl,s.netRealizedPnl,s.accountingBasis],[0,'complete',.125,.125,'net']);
});
test('periods attribute cross-boundary costs and exits and keep mixed coverage Net separate',()=>{
  const t={...base,cryptoJournal:{...base.cryptoJournal,entryFee:2},events:[
    close('Add Entry',.005,null,1,'2026-11-12T01:00','add'),
    close('Final Exit',.05,10,3,'2026-11-15T01:00','exit'),
  ]};
  const u={...base,cryptoJournal:{...base.cryptoJournal,entryFee:undefined},events:[
    close('Final Exit',.045,5,undefined,'2026-11-15T02:00','other-exit'),
  ]};
  for(const [day,fees,gross,net] of [['11',2,0,-2],['12',1,0,-1],['15',3,10,7]]){
    const date='2026-11-'+day;
    const p=run('getPeriodTradeStats([t],date,date)',{t,date});
    assert.equal(p.totalFees,fees);assert.equal(p.grossRealizedPnl,gross);assert.equal(p.netRealizedPnl,net);
    assert.equal(p.realizedPnl,net);assert.equal(p.closedTrades,day==='15'?1:0);
  }
  const mixedEntry=run('getPeriodTradeStats([t,u],"2026-11-11","2026-11-12")',{t,u});
  assert.equal(mixedEntry.totalFees,3);assert.equal(mixedEntry.grossRealizedPnl,0);
  assert.equal(mixedEntry.netRealizedPnl,-3);assert.equal(mixedEntry.realizedPnl,-3);
  const mixedExit=run('getPeriodTradeStats([t,u],"2026-11-15","2026-11-15")',{t,u});
  assert.equal(mixedExit.totalFees,3);assert.equal(mixedExit.grossRealizedPnl,15);
  assert.equal(mixedExit.netRealizedPnl,7);assert.equal(mixedExit.realizedPnl,7);
});
test('all required import amounts reject missing, blank and null together',()=>{
  for(const type of ['New Entry','Add Entry','Partial TP','Partial SL','Final Exit']){
    const parser=type==='New Entry'?'parseAnalysisText(raw,{registration:true})':'parseUpdateImportText(raw)';
    const raw=run('tradeImportTemplate(type)',{type});
    const labels=type==='New Entry'?['銘柄','方向','エントリー日時','エントリー価格','ポジションサイズ','手数料']
      : type==='Add Entry'?['日時','価格','数量','手数料']
      : ['決済日時',type==='Final Exit'?'Exit価格':'決済価格','決済数量','手数料','Gross P&L'];
    for(const mode of ['blank','missing','null']){
      const candidate=mode==='blank'?raw:mode==='missing'?raw.split('\n')[0]:raw.replace(/^手数料:$/m,'手数料: null').replace(/^Gross P&L:$/m,'Gross P&L: null');
      const p=run(parser,{raw:candidate});
      for(const label of labels)assert.ok(p.errors.some(error=>error.includes(label)),type+' '+mode+' '+label);
    }
  }
});
test('only USD-family money is accepted without changing price and quantity units',()=>{
  for(const amount of ['0','0 USD','0 USDC','0 usdt','$0']){
    const p=run('parseUpdateImportText(raw)',{raw:text('Final Exit',amount).replace('5.6373 USDT','-1.25 USDC')});
    assert.deepEqual(p.errors,[]);assert.equal(p.event.fee,0);assert.equal(p.event.realizedPnl,-1.25);assert.equal(p.event.quantity,.023);
    assert.equal(run('parseAnalysisText(raw).fields.entryFee',{raw:'手数料: '+amount}),0);
  }
  for(const amount of ['1 BTC','1 ETH','1 SOL','1 JPY','¥100','1 EUR','NaN','Infinity','1e999']){
    const p=run('parseUpdateImportText(raw)',{raw:text('Final Exit',amount).replace('5.6373 USDT',amount)});
    assert.ok(p.errors.some(error=>error.includes('手数料')));assert.ok(p.errors.some(error=>error.includes('実現損益')));
    assert.ok(run('parseAnalysisText(raw).errors',{raw:'手数料: '+amount}).length);
  }
});
test('legacy incomplete closes retain quantities and booked P&L but leave results and performance unconfirmed',()=>{
  const t={...sample,events:[sample.events[0],{...sample.events[1],datetime:'2026-11-12T00:00',realizedPnl:null}]};
  const none={...sample,events:t.events.map(e=>({...e,realizedPnl:null}))};
  const closed=run('getResolvedTradeState(t)',{t});
  assert.equal(closed.status,'Closed');assert.equal(closed.pnlCoverage,'partial');assert.equal(closed.result,'');
  assert.equal(closed.grossRealizedPnl,5.6373);assert.equal(closed.netRealizedPnl,null);
  const empty=run('getResolvedTradeState(t)',{t:none});
  assert.equal(empty.status,'Closed');assert.equal(empty.pnlCoverage,'none');assert.equal(empty.result,'');
  assert.equal(empty.realizedPnl,null);assert.equal(empty.grossRealizedPnl,null);
  const stats=run('computeStats([t,none,sample])',{t,none,sample});
  assert.equal(stats.classifiedCount,1);assert.equal(stats.wins,1);assert.equal(stats.losses,0);
  assert.equal(stats.winRate,'100.0');near(stats.avgWinValue,8.762361);assert.equal(stats.avgLossValue,null);assert.equal(stats.pf,'∞');
  const p=run('getPeriodTradeStats([t,none],"2026-11-12","2026-11-12")',{t,none});
  assert.equal(p.closedTrades,2);assert.equal(p.be,0);assert.equal(p.pnlIncomplete,true);assert.equal(p.hasRecordedPnl,false);
  assert.equal(run('getResolvedTradeState(t).pnlCoverage',{t:base}),'not-applicable');
  const legacy={...base,cryptoJournal:{...base.cryptoJournal,exitAt:'2026-11-12T00:00'}};
  assert.equal(run('getResolvedTradeState(t).result',{t:legacy}),'');
  assert.deepEqual(run('getIncompleteTradePnlDates(t)',{t:legacy}),['2026-11-12']);
});
test('editing older events preserves absent amounts and rejects deletion of registered amounts',()=>{
  const t={...sample,events:[sample.events[0],{...sample.events[1],realizedPnl:undefined,fee:undefined}]};
  const edited=run('tradeMutationCandidate(t,"exit",{event:{type:"Final Exit",reason:"corrected"}})',{t});
  assert.equal(edited.events[1].reason,'corrected');
  assert.equal(Object.hasOwn(edited.events[1],'realizedPnl'),false);
  assert.equal(Object.hasOwn(edited.events[1],'fee'),false);
  assert.throws(()=>run('tradeMutationCandidate(t,"exit",{event:{type:"Final Exit",realizedPnl:null}})',{t:sample}),/登録済みのGross P&L/);
  assert.throws(()=>run('tradeMutationCandidate(t,"exit",{event:{type:"Final Exit",fee:null}})',{t:sample}),/登録済みの手数料/);
});
console.log(count+' tests passed');
