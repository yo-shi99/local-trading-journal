const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const context = vm.createContext({ structuredClone, Blob });
for (const file of ['crypto-journal.js','trade-events.js','trade-state.js','trade-import-format.js','trade-mutations.js','calc.js','bulk-trade-update.js']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname,'..','js',file),'utf8'),context);
}
const api = vm.runInContext('({parseBulkTradeUpdate,buildBulkUpdatedTrade,getResolvedTradeState,getRealizationsByDate,inspectBulkUpdateEvent,summarizeBulkUpdate})',context);
let passed = 0;
function test(name, fn) { fn(); console.log('PASS',name); passed++; }
const event = (id,type,time,quantity,fee=0,realizedPnl=null) =>
  ({id,type,datetime:'2026-12-03T'+time,quantity,price:53000,fee,realizedPnl,reason:'r',memo:'m',rawText:'original'});
const entry = event('en','Entry','09:00:01',1);
const close = event('ex','Final Exit','10:00:02',1,null,4.880147);
const trade = {id:'t',date:'2026-12-03',type:'stock',side:'long',notes:'note',events:[entry,close],screenshots:[]};
const block = (id,fields) => (id===null?'Event: Legacy Entry':'Event ID: '+id)+'\n'+fields+'\nEnd Event';
const text = (...blocks) => 'Bulk Trade Update: 1\nTrade ID: t\n'+blocks.join('\n')+'\nEnd Trade';
const apply = (record,...blocks) => api.buildBulkUpdatedTrade(record,api.parseBulkTradeUpdate(text(...blocks)).get('t').values());
const correction = block('ex','Expected Gross P&L: 4.880147\nGross P&L: 5.637300\nExpected Fee: null\nFee: 0.757153 USDT');
test('required Gross / Fee correction yields exact Event values and Net 4.880147',()=>{
  const {next,before,after}=apply(trade,correction);
  assert.equal(before.netRealizedPnl,null);
  assert.equal(next.events[1].realizedPnl,5.637300);
  assert.equal(next.events[1].fee,.757153);
  assert.equal(after.netRealizedPnl,4.880147);
  assert.deepEqual({...api.getRealizationsByDate(next)},{'2026-12-03':4.880147});
  assert.deepEqual(trade.events,[entry,close]);
  assert.deepEqual(next.events[1],{...close,realizedPnl:5.637300,fee:.757153});
  assert.throws(()=>apply(next,correction),/Expected が不一致/);
});
test('strict syntax, duplicate field/ID, unsupported unit and prohibited null',()=>{
  for(const input of [
    text(correction,correction),text(correction)+'\n'+text(correction).split('\n').slice(1).join('\n'),
    text(block('ex','Fee: 0')),text(block('ex','Expected Fee: null\nFee: null')),
    text(block('ex','Expected Fee: null\nFee: 1 JPY')),text(block('ex','Expected Fee: null\nFee: 1e-999')),text(block('ex','Expected Net P&L: 0\nNet P&L: 1')),
    text(block('ex','Expected Fee: null\nFee: 0\nFee: 1')),text(correction).replace('End Trade',''),
    text(block('en','Expected Price: 53000\nPrice: 0')),text(block('en','Expected Datetime: null\nDatetime: 2026-02-30T10:00:00')),
  ]) assert.throws(()=>api.parseBulkTradeUpdate(input));
  assert.throws(()=>apply(trade,block('en','Expected Fee: null\nFee: -0.01')),/Expected が不一致/);
  assert.throws(()=>apply(trade,block('missing','Expected Fee: null\nFee: 0')),/存在しません/);
  assert.throws(()=>apply(trade,block('en','Expected Gross P&L: null\nGross P&L: 0')),/決済Event/);
  assert.throws(()=>apply(trade,block('en','Expected Datetime: 2026-12-03 09:00\nDatetime: 2026-12-03T09:00:02')),/Expected が不一致/);
});
test('paired quantity corrections succeed together; partial selection, reverse dates, post-final fills and duplicate fills reject',()=>{
  const a=block('en','Expected Quantity: 1\nQuantity: 2');
  const b=block('ex','Expected Quantity: 1\nQuantity: 2');
  assert.equal(apply(trade,a,b).after.remainingQuantity,0);
  assert.throws(()=>apply(trade,a),/FINAL_EXIT_QUANTITY_MISMATCH/);
  assert.throws(()=>apply(trade,b),/EXIT_EXCEEDS_ENTRY|FINAL_EXIT_QUANTITY_MISMATCH/);
  assert.throws(()=>apply(trade,block('ex','Expected Datetime: 2026-12-03 10:00:02\nDatetime: 2026-12-03 08:00:00')));
  const add=event('ad','Add Entry','09:15:00',1);
  const larger={...trade,events:[entry,add,{...close,quantity:2}]};
  assert.throws(()=>apply(larger,block('ad','Expected Datetime: 2026-12-03T09:15:00\nDatetime: 2026-12-03T11:00:00')));
  const another={...add,id:'ad2',datetime:'2026-12-03T09:30:00'};
  assert.throws(()=>apply({...larger,events:[entry,add,another,{...close,quantity:3}]},
    block('ad2','Expected Datetime: 2026-12-03T09:30:00\nDatetime: 2026-12-03T09:15:00')),/重複Event/);
});
test('invalid history can be repaired and cannot be worsened',()=>{
  const invalid={...trade,events:[entry,{...close,quantity:2}]};
  assert.throws(()=>apply(invalid,block('ex','Expected Quantity: 2\nQuantity: 3')),/不整合/);
  assert.equal(apply(invalid,block('ex','Expected Quantity: 2\nQuantity: 1')).after.isValid,true);
  const open={...trade,events:[entry,{...close,type:'Partial TP',quantity:.5}]};
  assert.throws(()=>apply(open,block('ex','Expected Quantity: 0.5\nQuantity: 1')),/状態が変化/);
});
test('legacy stock and crypto fields use existing baselines without adding a persisted event',()=>{
  const legacy={...trade,events:[close],entryPrice:53000,quantity:1,entryAt:entry.datetime};
  const {next,after}=apply(legacy,block(null,'Expected Fee: null\nFee: -0.0001\nExpected Price: 53000\nPrice: 53900'),correction);
  assert.equal(next.legacyEntryFee,-.0001);
  assert.equal(next.events.length,1);
  assert.equal(after.averageEntryPrice,53900);
  assert.equal(after.netRealizedPnl,5.6373-(.757153-.0001));
  const journal=vm.runInContext(`({version:1,direction:'Long',entryAt:'2026-12-03T09:00:01',exitAt:'',entryPrice:53000,positionSize:1,
    stopLossPrice:null,takeProfitPrice:null,realizedPnl:null,result:'',strategy:'',strategyOther:'',entryReason:'',review:'',
    orderFlow:Object.fromEntries(CRYPTO_FLOW_FIELDS.map(([key])=>[key,'']))})`,context);
  const crypto={...trade,events:[close],cryptoJournal:journal,legs:[{id:'leg',action:'buy',date:entry.datetime,price:53000,quantity:1}]};
  const changed=apply(crypto,block(null,'Expected Datetime: 2026-12-03T09:00:01\nDatetime: 2026-12-02T23:55:22\nExpected Fee: null\nFee: -0.01'),correction).next;
  assert.equal(changed.cryptoJournal.entryAt,'2026-12-02T23:55:22');
  assert.equal(changed.legs[0].date,changed.cryptoJournal.entryAt);
  assert.equal(changed.date,'2026-12-02');
  assert.equal(changed.events.length,1);
  assert.throws(()=>apply(trade,block(null,'Expected Fee: null\nFee: 0')),/明示 Entry/);
});
test('standalone stock Entry preserves closing legs and existing commission',()=>{
  const opening={id:'buy',action:'buy',date:entry.datetime,price:53000,quantity:1,commission:1.3,fees:0};
  const closing={id:'sell',action:'sell',date:close.datetime,price:53500,quantity:1,commission:0,fees:0};
  const stock={...trade,events:undefined,legs:[opening,closing]};
  const {next}=apply(stock,block(null,'Expected Fee: 0\nFee: -0.25\nExpected Price: 53000\nPrice: 52999'));
  assert.deepEqual(next.legs,[{...opening,price:52999,fees:-.25},closing]);
  assert.throws(()=>apply({...stock,legs:[opening,{...opening,id:'buy2'},closing]},block(null,'Expected Fee: 0\nFee: 1')),/一意/);
});
test('receipt distinguishes applied, reverted, independent conflicts and legacy pending Events',()=>{
  const parsed=api.parseBulkTradeUpdate(text(correction)).get('t').get('ex');
  const {next}=apply(trade,correction);
  const inspect=record=>api.inspectBulkUpdateEvent(record,parsed,'hash').status;
  const receipt={receipt:'hash',eventIds:['ex']};
  assert.equal(inspect({...next,bulkUpdateEventReceipts:[receipt]}),'applied');
  assert.equal(inspect({...trade,bulkUpdateEventReceipts:[receipt]}),'conflict');
  assert.equal(inspect(next),'conflict');
  assert.equal(inspect({...next,bulkUpdateReceipts:['hash']}),'applied');
  assert.equal(inspect({...trade,bulkUpdateReceipts:['hash']}),'pending');
  assert.equal(inspect(null),'conflict');
});
test('result distinguishes known Gross and fees from incomplete Net across updated Trades',()=>{
  const partial={...trade,events:[entry,event('tp','Partial TP','09:10:00',.5,0,null),{...close,quantity:.5}]};
  const complete=apply(trade,correction).next;
  const result=api.summarizeBulkUpdate({patches:new Map(),selected:new Set()},[partial,complete]);
  assert.equal(result.totals.grossRealizedPnl,4.880147+5.6373);
  assert.equal(result.totals.pnlCoverage,'partial');
  assert.equal(result.totals.totalFees,.757153);
  assert.equal(result.totals.feeCoverage,'partial');
  assert.equal(result.totals.netRealizedPnl,null);
  assert.equal(result.trades[0].state.netRealizedPnl,null);
});
console.log(passed+' tests passed');
