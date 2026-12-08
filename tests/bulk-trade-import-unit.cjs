const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const guide = fs.readFileSync(path.join(root, 'docs/bulk-trade-import.md'), 'utf8');
const contract = fs.readFileSync(path.join(root, 'docs/chatgpt-format.md'), 'utf8');
const contractSample = contract.match(/```text\n(Bulk Trade Import: 1[\s\S]*?)\n```/)[1];
const samples = [...guide.matchAll(/```text\n(Bulk Trade Import: 1[\s\S]*?)\n```/g)].map(match => match[1]);
const contractExamples = [...fs.readFileSync(path.join(root,'docs/journal-import-samples.md'),'utf8')
  .matchAll(/```text\n([\s\S]*?)\n```/g)].map(match=>match[1]);
const context = vm.createContext({ structuredClone, assert, samples, contractSample, contractExamples, console, performance, document: { getElementById: () => ({ addEventListener() {} }) } });
for (const script of ['storage', 'calc', 'crypto-journal', 'trade-events', 'trade-state', 'trade-import-format',
  'analysis-import', 'update-import-parser', 'exit-update', 'screenshots', 'bulk-trade-import', 'bulk-trade-import-ui']) {
  vm.runInContext(fs.readFileSync(path.join(root, 'js', script + '.js'), 'utf8'), context, { filename: script });
}
vm.runInContext(`
let passed = 0;
function test(name, run) { run(); passed++; console.log('PASS', name); }
test('all eleven guide samples parse against the shared contract', () => {
  assert.equal(samples.length, 11);
  assert.equal(contractSample, samples[6]);
  for (const sample of samples) assert.deepEqual(Array.from(previewBulkTradeImport(sample).errors), []);
});
test('all execution types and same-second order, signed fees and remaining basis', () => {
  const [{ trade, state }] = previewBulkTradeImport(samples[1]).drafts;
  assert.equal(trade.events.map(e => e.type).join(), 'Partial SL,Add Entry,Partial TP,Final Exit');
  assert.equal(trade.events[0].datetime, trade.events[1].datetime);
  assert.equal(state.averageEntryPrice, 115);
  assert.equal(state.remainingQuantity, 0);
  assert.equal(state.totalFees, -.02);
  assert.equal(state.grossRealizedPnl, 12.5);
  assert.equal(state.netRealizedPnl, 12.52);
  assert.equal(state.result, 'Win');
});
test('bulk and sequential individual update candidates share the same state', () => {
  for (const sample of samples) for (const draft of previewBulkTradeImport(sample).drafts) {
    let other = newBulkCryptoTrade(draft.events[0]);
    for (const block of draft.events.slice(1)) {
      if (block.type === 'Exit Review') continue;
      const preview = previewUpdateImport(other, block.rawText);
      assert.equal(preview.errors.length, 0);
      other = withTradeEvent(other, preview.event);
    }
    for (const field of ['status','result','averageEntryPrice','remainingQuantity','totalFees','grossRealizedPnl','netRealizedPnl','accountingBasis']) {
      assert.equal(draft.state[field], getResolvedTradeState(other)[field]);
    }
  }
});
test('invalid values, currency, missing fee and realized P&L do not pass', () => {
  for (const text of [
    samples[0].replace('手数料: 0', '手数料:'),
    samples[0].replace('手数料: 0', '手数料: -1 BTC'),
    samples[0].replace('Gross P&L: 10', 'Gross P&L: null'),
    samples[0].replace('エントリー価格: 100', 'エントリー価格: Infinity'),
  ]) assert.ok(previewBulkTradeImport(text).errors.length);
});
test('temporal regressions, overfills and final exit mismatches are detected', () => {
  for (const text of [
    samples[1].replace('日時: 2026-12-03 09:30:02\\n価格:', '日時: 2026-12-03 09:30:01\\n価格:'),
    samples[1].replace('決済数量: 1\\n', '決済数量: 3\\n'),
    samples[1].replace('決済数量: 1.5', '決済数量: 1'),
    samples[0].replace('End Trade', samples[1].split('Event: ad')[1].split('Event: tp')[0].replace(/^/, 'Event: ad') + 'End Trade'),
  ]) assert.ok(previewBulkTradeImport(text).errors.length);
});
test('Exit Review is metadata and indented delimiter-like lines remain analysis', () => {
  const [{ trade }] = previewBulkTradeImport(samples[9]).drafts;
  assert.equal(trade.events.length, 1);
  assert.ok(trade.exitUpdate.review.includes('Event:'));
  assert.equal(trade.exitUpdate.analysis.exitPriceStructure, '高値更新');
  const ambiguous = samples[9].replace('  Event: ここ', 'Event: ここ');
  assert.ok(previewBulkTradeImport(ambiguous).errors.length);
});
test('ten trades and fifty fills preview without cross-linked events', () => {
  const text = samples[1].split('\\n').slice(1).join('\\n');
  const start = performance.now();
  const preview = previewBulkTradeImport(['Bulk Trade Import: 1',
    ...Array.from({ length: 10 }, (_, i) => text.replace('Trade: 1', 'Trade: ' + i))].join('\\n'));
  assert.equal(preview.errors.length, 0);
  assert.equal(preview.drafts.reduce((total,draft) => total + draft.events.length, 0), 50);
  console.log('50-fill preview ms:', Math.round(performance.now() - start));
});
test('duplicate candidates require matching initial fill beyond symbol and time', () => {
  const p = previewBulkTradeImport(samples[0]);
  const trade = p.drafts[0].trade;
  const other = { ...trade, cryptoJournal: { ...trade.cryptoJournal, direction: 'Short' } };
  const matches = bulkTradeDuplicateCandidates(p.drafts, [trade, other]);
  assert.equal(matches.get('1').length, 1);
  assert.equal(matches.get('1')[0].exact, true);
});
test('exact filename, missing photos and multi-trade/category sharing', () => {
  const { drafts } = previewBulkTradeImport(samples[6]);
  const file = { name: '1000005550.png', image: { name: '1000005550.png' } };
  const ignored = { name: '1000005550.PNG', image: {} };
  const plan = getBulkTradeImagePlan(drafts, [ignored, file]);
  assert.equal(plan.images[0].links.length, 0);
  assert.equal(plan.images[1].links.map(link => link.category).join(), 'Exit,Entry');
  const records = bulkTradeImageRecords(plan, drafts);
  assert.equal(records[0].screenshots[0].importImageRefs[0].eventId, drafts[0].trade.events[0].id);
  assert.equal(records[1].screenshots[0].category, 'Entry');
  assert.equal(getBulkTradeImagePlan(drafts, []).missing.length, 1);
  assert.equal(getBulkTradeImagePlan(drafts, [file, { ...file }]).images.every(x => x.ambiguous && !x.links.length), true);
});
test('same trade same-category references share one attachment', () => {
  const text = samples[1].replace('手数料: -0.02 USDT', '手数料: -0.02 USDT\\n画像ファイル名: ["share.png","share.png"]')
    .replace('Gross P&L: -5\\n手数料: 0', 'Gross P&L: -5\\n手数料: 0\\n画像ファイル名: ["share.png"]');
  const { drafts } = previewBulkTradeImport(text);
  const plan = getBulkTradeImagePlan(drafts, [{ name: 'share.png', image: { name: 'share.png' } }]);
  const [trade] = bulkTradeImageRecords(plan, drafts);
  assert.equal(trade.screenshots.length, 1);
  assert.equal(trade.screenshots[0].importImageRefs.length, 2);
});
test('overrides affect only their target and missing manual targets stay unresolved', () => {
  const first = previewBulkTradeImport(samples[6]).drafts;
  const file = { name: '1000005550.png', image: {} };
  const firstPlan = getBulkTradeImagePlan(first, [file]);
  const [exit, entry] = firstPlan.images[0].links;
  file.overrides = new Map([[exit.key, { category: 'Other' }]]);
  const linked = getBulkTradeImagePlan(first, [file]).images[0].links;
  assert.equal(linked[0].category, 'Other');
  assert.equal(linked[0].manualCategory, true);
  assert.equal(linked[1].manualCategory, false);
  const oldLine = '画像ファイル名: ["1000005550.png"]';
  const last = samples[6].lastIndexOf(oldLine);
  const updated = previewBulkTradeImport((samples[6].slice(0, last) + samples[6].slice(last + oldLine.length)).replace('ポジションサイズ: 2', '画像ファイル名: ["1000005550.png"]\\nポジションサイズ: 2')).drafts;
  const changed = getBulkTradeImagePlan(updated, [file]).images[0];
  assert.equal(changed.links.map(link => link.category).join(), 'Entry,Other');
  file.overrides.set(entry.key, { removed: true });
  assert.equal(getBulkTradeImagePlan(first, [file]).images[0].links.length, 1);
  assert.equal(getBulkTradeImagePlan(first.slice(1), [file]).images[0].stale, true);
  delete file.overrides;
  assert.equal(getBulkTradeImagePlan(first, [file]).images[0].links.length, 2);
});
test('duplicate warnings share crypto normalization but retain direction, fills and explicit candidate status', () => {
  const { drafts } = previewBulkTradeImport(samples[0]);
  const trade = drafts[0].trade;
  const variants = ['BTC', 'BTCUSDT', 'BTC/USDT', 'BTCUSD', 'BTCUSDC', 'BINANCE:BTCUSDT.P'];
  const existing = variants.map((symbol, i) => ({ ...trade, id: String(i), symbol }));
  existing.push({ ...trade, id: 'wrapped', symbol: 'WBTC' }, { ...trade, id: 'unknown', symbol: 'ZZBTCUSDT' },
    { ...trade, id: 'short', cryptoJournal: { ...trade.cryptoJournal, direction: 'Short' } },
    { ...trade, id: 'stock', cryptoJournal: undefined },
    { ...trade, id: 'different-price', cryptoJournal: { ...trade.cryptoJournal, entryPrice: 101 } },
    { ...trade, id: 'different-history', events: [] });
  const matches = bulkTradeDuplicateCandidates(drafts, existing).get('1');
  assert.equal(matches.length, variants.length + 1);
  assert.equal(matches.find(x => x.id === 'different-history').exact, false);
  assert.equal(matches.some(x => x.id === 'wrapped' || x.id === 'unknown' || x.id === 'stock'), false);
});
test('cursor windows are half-open with confirmed offsets and preserve minute precision', () => {
  const cursor = { kind: 'chart', datetime: '2026-12-03T23:55', offset: '+09:00', timeframe: '15m', meaning: 'bar-start' };
  assert.equal(cursorMatch(cursor, '2026-12-03T14:55:00', 'Z'), '時間範囲内');
  assert.equal(cursorMatch(cursor, '2026-12-04T00:09:59', '+09:00'), '時間範囲内');
  assert.equal(cursorMatch(cursor, '2026-12-04T00:10:00', '+09:00'), '時間範囲外');
  assert.equal(cursorMatch(cursor, '2026-12-03T14:55:00', ''), '判定不能');
  assert.equal(cursorMatch({...cursor,timeframe:'1d'}, '2026-12-03T14:55:00', 'Z'), '判定不能');
  assert.equal(cursorMatch({...cursor,readable:false}, '2026-12-03T14:55:00', 'Z'), 'カーソル判読不可');
  assert.equal(cursorMatch({...cursor,kind:'execution'}, '2026-12-03T14:55:00', 'Z'), '対象外');
  for (const [timeframe, seconds] of Object.entries(BULK_CURSOR_SPANS)) {
    const from = '2026-12-03T09:00';
    const end = new Date(Date.parse(from + 'Z')+seconds*1000).toISOString().slice(0,19);
    assert.equal(cursorMatch({...cursor,datetime:from,offset:'Z',timeframe},end,'Z'),'時間範囲外');
  }
});
test('optional image metadata conflicts or invalid crop do not block valid fills', () => {
  const row = { name:'1000005550.png', kind:'chart', raw:'12/03 09:00', crop:[0,.8,.2,.1] };
  const suffix = item => String.fromCharCode(10) + '画像情報: ' + JSON.stringify(item);
  let result = previewBulkTradeImport(samples[6] + suffix(row));
  assert.equal(result.errors.length, 0);
  assert.equal(result.metadata.get(row.name).raw, row.raw);
  result = previewBulkTradeImport(samples[6] + suffix(row) + suffix({...row,raw:'other'}));
  assert.equal(result.errors.length, 0);
  assert.equal(result.metadata.has(row.name), false);
  assert.equal(result.conflicts.has(row.name), true);
  result = previewBulkTradeImport(samples[6] + suffix({...row,crop:[0,.95,.2,.2]}));
  assert.equal(result.errors.length, 0);
  assert.equal(result.warnings.length, 1);
});
test('bulk parser reports source line and noncanonical whitespace', () => {
  const result = previewBulkTradeImport(samples[6].replace('ポジションサイズ: 2','　継続行'));
  assert.ok(result.errors[0].includes('U+3000'));
});
test('journal display suppresses floating-point noise while retaining rebates', () => {
  assert.equal(formatJournalDisplayNumber(37.243700000000004), '37.2437');
  assert.equal(formatJournalDisplayNumber(65066.66666666667), '65066.666667');
  assert.notEqual(formatJournalDisplayNumber(-0.000000000001), '0');
});
test('all sixteen contract examples parse via the registration parsers', () => {
  assert.equal(contractExamples.length, 16);
  contractExamples.forEach((text,index)=>{
    if (index < 10) assert.equal(previewBulkTradeImport(text).errors.length,0,text);
    else if (index===10) assert.equal(parseAnalysisText(text,{registration:true}).errors.length,0,text);
    else if (index<15) assert.equal(parseUpdateImportText(text).errors.length,0,text);
    else assert.equal(parseBulkTradeEvent({lines:text.split(String.fromCharCode(10))}).type,'Exit Review');
  });
  const shared = previewBulkTradeImport(contractExamples[3]);
  const metadata = shared.metadata.get('1000005550.png');
  assert.equal(cursorMatch(metadata,'2026-12-03T12:00:05','+09:00'),'時間範囲内');
  assert.equal(cursorMatch(metadata,'2026-12-03T12:32:05','+09:00'),'時間範囲外');
});
console.log(passed + ' tests passed');
`, context);
