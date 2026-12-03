const { readFileSync, writeFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const ctx = vm.createContext({ TextEncoder, structuredClone, document: { addEventListener() {} } });
for (const file of ['crypto-journal', 'trade-events', 'trade-state', 'calc', 'reports', 'pine-export']) {
  vm.runInContext(readFileSync(path.join(__dirname, '..', 'js', file + '.js'), 'utf8'), ctx);
}
const call = (fn, ...args) => {
  ctx.args = args;
  return JSON.parse(JSON.stringify(vm.runInContext(fn + '(...args)', ctx)));
};
const settings = { symbol: 'BTC', start: '2026-11-11', end: '2026-11-11', zone: 'Asia/Tokyo', asOf: Date.UTC(2026, 10, 20) };
const en = '2026-11-10T09:00:23', ex = '2026-11-12T08:01:59';
const event = (type, datetime, price, quantity, realizedPnl = null, fee = 0) => ({
  id: type, type, datetime, price, quantity, realizedPnl, fee, reason: 'private-note', memo: 'private-memo',
});
const trade = (events, diff = {}) => ({
  id: 'private-id', symbol: 'BTC', side: 'long', date: '2026-11-10',
  cryptoJournal: { version: 1, entryAt: en, entryPrice: 89000, positionSize: 2, entryFee: 0, exitAt: '', realizedPnl: null, analysisText: 'private-analysis' },
  events, ...diff,
});
const setup = [
  event('Entry', en, 90000, 2),
  event('Add Entry', '2026-11-10T10:00:00', 90300, 1),
  event('Partial TP', '2026-11-10T10:01:00', 999999.12345678, 1, 100),
  event('Partial SL', '2026-11-10T10:01', 88000, 1, -10),
  event('Final Exit', ex, 91400, 1, 30),
];
let passed = 0;
function test(label, run) { run(); passed++; console.log('PASS', label); }

const times = ['09:00:23', '09:01:02', '09:02:41', '09:03:58', '09:04:20', '09:04:49']
  .map(time => '2026-11-11T' + time);
const sequence = [
  ['Entry', 100, 2, null], ['Partial TP', 120, 1, 20], ['Add Entry', 130, 1, null],
  ['Partial SL', 98, .5, -5], ['Add Entry', 145, .5, null], ['Final Exit', 150, 2, 15],
].map(([type, price, quantity, pnl], i) => ({ ...event(type, times[i], price, quantity, pnl, 1), id: 'fill-' + i }));
const pricedTrade = (events, direction) => {
  const t = trade(events, { side: direction.toLowerCase() });
  Object.assign(t.cryptoJournal, { direction, entryAt: times[0], entryPrice: 100, entryFee: 1,
    stopLossPrice: 80, takeProfitPrice: 160 });
  return t;
};
const timestamp = date => call('pineExportTimestamp', date, settings.zone);

test('remaining basis across partials and additions, in either direction and after closure', () => {
  for (const direction of ['Long', 'Short']) {
    const prefixes = [100, 100, 115, 115, 122.5, 122.5];
    const quantities = [2, 1, 2, 1.5, 2, 0];
    for (let i = 0; i < prefixes.length; i++) {
      const t = pricedTrade(sequence.slice(0, i + 1), direction);
      const s = call('getResolvedTradeState', t, true);
      assert.equal(s.averageEntryPrice, prefixes[i]);
      assert.equal(s.remainingQuantity, quantities[i]);
      assert.equal(s.status, i === 5 ? 'Closed' : 'Open');
      assert.deepEqual(s.positionTimeline.map(point => point.averageEntryPrice), prefixes.slice(0, i + 1));
    }
    const t = pricedTrade(sequence, direction);
    const before = structuredClone(t);
    const s = call('getResolvedTradeState', t);
    assert.deepEqual([s.totalEntryQuantity, s.closedQuantity, s.grossRealizedPnl, s.totalFees, s.netRealizedPnl, s.result], [3.5, 3.5, 30, 6, 24, 'Win']);
    assert.equal(call('getTradeSummary', t).avgEntry, 122.5);
    assert.ok(Math.abs(call('rptGetPositionSize', t) - 402.5) < 1e-9);
    assert.ok(Math.abs(call('getTradeRisk', t) - 122.5) < 1e-9);
    assert.ok(Math.abs(call('getPnlPct', t) - 24 / 122.5 * 100) < 1e-9);
    assert.ok(Math.abs(call('rptGetPlannedR', t) - (direction === 'Long' ? 45 : -45) / 35) < 1e-9);
    assert.deepEqual(t, before);
  }
});

test('Pine shares the timeline for explicit and legacy baselines and stops at exit or export', () => {
  const [en, , add, , add2, exit] = times.map(timestamp);
  const expected = [
    [en, 100, add, 100], [add, 100, add, 115],
    [add, 115, add2, 115], [add2, 115, add2, 122.5],
    [add2, 122.5, exit, 122.5],
  ];
  for (const events of [sequence, sequence.slice(1)]) {
    const t = pricedTrade(events, 'Long');
    const p = call('buildPineExport', [t], settings);
    assert.deepEqual(p.averages, expected);
    assert.deepEqual(call('getResolvedTradeState', t, true).positionTimeline.map(p => p.averageEntryPrice), [100, 100, 115, 115, 122.5, 122.5]);
    const open = call('buildPineExport', [pricedTrade(events.slice(0, -1), 'Long')], settings);
    assert.deepEqual(open.averages.at(-1), [add2, 122.5, settings.asOf, 122.5]);
    assert.equal(open.connections.length, 0);
  }
  const result = call('renderPineExport', call('buildPineExport', [pricedTrade(sequence, 'Long')], settings));
  assert.match(result, /showAverage = input.bool\(false/);
  assert.match(result, /if showAverage\n\s+drawLines/);
});

test('multiple additions without exits weight each fill and line limits include both features', () => {
  const open = pricedTrade([sequence[0], sequence[2], sequence[4]], 'Short');
  const s = call('getResolvedTradeState', open, true);
  assert.equal(s.remainingQuantity, 3.5);
  assert.ok(Math.abs(s.averageEntryPrice - 402.5 / 3.5) < 1e-9);
  const p = call('buildPineExport', [pricedTrade(sequence, 'Short')], settings);
  p.averages = Array(499).fill(p.averages[0]);
  assert.doesNotThrow(() => call('renderPineExport', p));
  p.averages.push(p.averages[0]);
  assert.throws(() => call('renderPineExport', p), /上限/);
});

test('committed Pine example is generated by the export planner', () => {
  const sample = sequence.map(fill => ({ ...fill, price: fill.price * 900 }));
  const source = call('renderPineExport', call('buildPineExport', [pricedTrade(sample, 'Long')], settings));
  const filename = path.join(__dirname, '..', 'docs/examples/tradingview-btc.pine');
  if (process.argv.includes('--write-example')) writeFileSync(filename, source);
  assert.equal(readFileSync(filename, 'utf8'), source);
});

test('exact symbol, open and closed positions spanning the selected period', () => {
  const p = call('buildPineExport', [trade(setup), trade([setup[0]]), trade(setup, { symbol: 'BTCUSDT' })], settings);
  assert.equal(p.open, 1); assert.equal(p.closed, 1);
  assert.equal(p.outside, 6); assert.equal(p.excluded['別銘柄'], 1);
  assert.deepEqual(p.markers.map(m => m[2]), ['En', 'En', 'Ad', 'Tp', 'Sl', 'Ex']);
});
test('inclusive start/end days include both boundary trades and all their fills', () => {
  const dates = [['2026-11-10', '2026-11-10'], ['2026-11-12', '2026-11-12'], ['2026-11-10', '2026-11-12']];
  for (const [start, end] of dates) assert.equal(call('buildPineExport', [trade(setup)], { ...settings, start, end }).markers.length, 5);
});
test('invalid and out-of-period trades excluded; reversed and missing timezones rejected', () => {
  const invalid = trade([setup[0], { ...setup[4], quantity: 3 }]);
  const plan = call('buildPineExport', [invalid], settings);
  assert.equal(plan.excluded['Invalid Trade'], 1);
  assert.throws(() => call('renderPineExport', plan), /出力対象/);
  assert.equal(call('buildPineExport', [trade(setup)], { ...settings, start: '2026-11-13', end: '2026-11-13' }).excluded['期間外'], 1);
  assert.throws(() => call('buildPineExport', [], { ...settings, end: '2026-10-01' }), /開始日/);
  assert.throws(() => call('buildPineExport', [], { ...settings, zone: '' }), /タイムゾーン/);
});
test('JST and UTC timestamps preserve clock seconds; invalid leap and rollover values rejected', () => {
  assert.equal(call('pineExportTimestamp', en, settings.zone), Date.UTC(2026, 10, 10, 0, 0, 23));
  assert.equal(call('pineExportTimestamp', en, 'UTC'), Date.UTC(2026, 10, 10, 9, 0, 23));
  assert.equal(call('pineExportTimestamp', '2026-02-29T10:00', 'UTC'), null);
  assert.equal(call('pineExportTimestamp', '2026-11-10T24:00', 'UTC'), null);
});
test('explicit initial fill wins and missing explicit Entry uses the saved journal price only once', () => {
  for (const [input, price] of [[trade(setup), 90000], [trade(setup.slice(1)), 89000]]) {
    const p = call('buildPineExport', [input], settings);
    assert.equal(p.markers.filter(m => m[2] === 'En').length, 1);
    assert.equal(p.connections[0][1], price);
    assert.equal(p.connections[0][3], 91400);
    assert.equal(p.markers.find(m => m[2] === 'Tp')[1], 999999.12345678);
  }
});
test('summary lacks any invented exit price; wins can be shaded using a recorded close time', () => {
  const input = trade(undefined, { historyMode: 'summary',
    finalSummary: { datetime: ex, price: null, realizedPnl: 10, result: 'Win', rawText: 'private' } });
  const p = call('buildPineExport', [input], settings);
  assert.deepEqual(p.markers.map(m => m[2]), ['En']);
  assert.equal(p.missingMarkers, 1);
  assert.equal(p.connections.length, 0);
  assert.equal(p.backgrounds[0][2], 1);
});
test('resolved Net, Gross, BE and undecided states drive the background without recalculating in Pine', () => {
  const inputs = [
    trade([setup[0], event('Final Exit', ex, 91000, 2, 1, 2)]),
    trade([setup[0], { ...event('Final Exit', ex, 91000, 2, 1), fee: undefined }]),
    trade([setup[0], event('Final Exit', ex, 91000, 2, 0)]),
    trade([setup[0], event('Final Exit', ex, 91000, 2)]),
  ];
  assert.deepEqual(inputs.map(t => call('buildPineExport', [t], settings).backgrounds.map(i => i[2])), [[2], [1], [3], []]);
});
test('single instant and different outcomes remain visible without giving one priority', () => {
  assert.deepEqual(call('pineBackgroundSegments', [{ start: 1, end: 5, result: 1 },
    { start: 3, end: 3, result: 2 }]), [[1, 3, 1], [3, 4, 4], [4, 6, 1]]);
});
test('Pine output uses time/price coordinates, chart currency gate, and no personal data', () => {
  const input = trade(setup), before = structuredClone(input);
  const p = call('buildPineExport', [input], settings);
  const source = call('renderPineExport', p);
  assert.deepEqual(input, before);
  assert.match(source, /xloc = xloc.bar_time, yloc = yloc.price/);
  assert.match(source, /str.upper\(syminfo.basecurrency\) == "BTC"/);
  assert.match(source, /showBackground = input.bool\(true/);
  assert.match(source, /showConnection = input.bool\(false/);
  assert.match(source, /999999\.12345678/);
  assert.doesNotMatch(source, /private-|strategy\(|request\.|bar_index/);
  assert.equal(call('pineNumberText', 1.25e-9), '0.00000000125');
});
test('all rows retained below limit and source generation refuses 501 objects', () => {
  const p = call('buildPineExport', [trade(setup)], settings);
  p.markers = Array(500).fill(p.markers[0]);
  const pairs = call('renderPineExport', p).match(/,90000,En/g);
  assert.equal(pairs.length, 500);
  p.markers.push(p.markers[0]);
  assert.throws(() => call('renderPineExport', p), /上限/);
  p.markers.pop();
  p.connections = Array(501).fill(p.connections[0]);
  assert.throws(() => call('renderPineExport', p), /上限/);
});
console.log(passed + ' tests passed');
