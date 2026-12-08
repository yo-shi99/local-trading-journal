const vm = require('node:vm');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const ctx = vm.createContext({ structuredClone, Blob, uid: () => 'fixture-id' });
for (const file of ['crypto-journal', 'trade-events', 'trade-state', 'trade-import-format', 'calc', 'bulk-trade-import', 'bulk-trade-update', 'legacy-trade-history']) {
  vm.runInContext(fs.readFileSync('js/' + file + '.js','utf8'), ctx);
}
const api = vm.runInContext('({newBulkCryptoTrade,parseLegacyTradeHistory,buildLegacyRestoredTrade,getRealizationsByDate})',ctx);
const source=fs.readFileSync('docs/chatgpt-format.md','utf8').match(/```text\n(Legacy Trade History Restore: 1[\s\S]*?)\n```/)[1];
function fixture(direction = 'Long') {
  const t=api.newBulkCryptoTrade({fields:{symbol:'BTCUSDT',direction,entryAt:'2026-12-05T09:00:00',entryPrice:100,positionSize:2,
    stopLossPrice:95,takeProfitPrice:110,entryReason:'keep',review:'review'},rawText:'original'});
  Object.assign(t,{id:'legacy-long-example',notes:'keep note',screenshots:[{id:'image',blob:new Blob(['test'])}]});
  Object.assign(t.cryptoJournal,{exitAt:'2026-12-05T11:00:00',realizedPnl:5,result:'Win'});
  return t;
}
const patch = text => api.parseLegacyTradeHistory(text).get('legacy-long-example');
const build = (trade,text=source) => api.buildLegacyRestoredTrade(trade,patch(text),'receipt');
let passed=0;
function test(name,fn){fn();passed++;console.log('PASS',name);}
test('documented Long example restores two exits and books only official Gross minus signed fees',()=>{
  const original=fixture();
  const {next,before,after}=build(original);
  assert.equal(before.status,'Closed');
  assert.equal(before.source,'legacy');
  assert.equal(before.netRealizedPnl,null);
  assert.equal(after.status,'Closed');
  assert.equal(after.source,'events');
  assert.equal(after.remainingQuantity,0);
  assert.equal(after.grossRealizedPnl,5);
  assert.equal(after.totalFees,.2);
  assert.equal(after.netRealizedPnl,4.8);
  assert.equal(api.getRealizationsByDate(next)['2026-12-05'],4.8);
  assert.equal(next.id,original.id);
  assert.equal(next.cryptoJournal.entryFee,-.05);
  assert.equal(next.cryptoJournal.realizedPnl,null);
  assert.equal(next.legacyHistoryRestoration.realizedPnl,5);
  assert.equal(original.cryptoJournal.realizedPnl,5);
  assert.deepEqual(next.screenshots,original.screenshots);
  for (const key of ['entryReason','stopLossPrice','takeProfitPrice','analysisText','review']) {
    assert.equal(next.cryptoJournal[key],original.cryptoJournal[key]);
  }
  assert.equal(next.notes,original.notes);
});
test('Short final-only restoration and corrected entry quantity',()=>{
  const sourceShort=source.replace(/Event: Partial SL[\s\S]*?End Event\n/,'').replace('\nEntry Quantity: 2','\nEntry Quantity: 1');
  const {next,after}=build(fixture('Short'),sourceShort);
  assert.equal(next.cryptoJournal.direction,'Short');
  assert.equal(next.events.length,1);
  assert.equal(after.remainingQuantity,0);
  assert.equal(after.netRealizedPnl,7.9);
});
test('Expected conflicts, replay, invalid quantities, wrong history and missing or extra fields reject',()=>{
  const original=fixture();
  const {next}=build(original);
  assert.throws(()=>build(next),/復元済み/);
  assert.throws(()=>build(original,source.replace('Expected 登録損益（Gross・Net不明）: 5','Expected 登録損益（Gross・Net不明）: 0')),/旧登録損益/);
  assert.throws(()=>build(original,source.replace('Expected Exit Datetime: 2026-12-05T11:00:00','Expected Exit Datetime: 2026-12-05T11:00:01')),/旧決済日時/);
  assert.throws(()=>build(original,source.replace('Expected Entry Fee: null','Expected Entry Fee: 0')),/Entry Fee/);
  assert.throws(()=>build(original,source.replace('Quantity: 1\nFee: 0.15','Quantity: 0.5\nFee: 0.15')),/決済数量/);
  assert.throws(()=>build(original,source.replace('Datetime: 2026-12-05T10:00:00','Datetime: 2026-12-05T08:00:00')),/時系列/);
  assert.throws(()=>build({...original,events:next.events}),/対象外/);
  assert.throws(()=>build(original,source.replace('Fee: 0.15 USDT\n','')),/必要/);
  assert.throws(()=>build(original,source.replace('Gross P&L: -3 USDT','Gross P&L: -3 USDT\nPrice: 99')),/重複/);
  assert.throws(()=>build(original,source.replace('Final Exit','Partial TP')),/末尾/);
});
test('parser accepts multiple Trade blocks without allowing repeated Trade IDs',()=>{
  const duplicate=source.slice(source.indexOf('Trade ID:'));
  assert.throws(()=>api.parseLegacyTradeHistory(source+'\n'+duplicate),/重複/);
  assert.equal(api.parseLegacyTradeHistory(source+'\n'+duplicate.replace('legacy-long-example','legacy-short-example')).size,2);
});
console.log(passed+' tests passed');
