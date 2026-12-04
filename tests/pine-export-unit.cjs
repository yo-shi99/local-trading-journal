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
  assert.match(result, /if showConnection or showAverage\n\s+readLines/);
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

test('published Pine and tables match the OHLC-constrained acceptance fixtures', () => {
  const fixture = require('./pine-export-example-fixtures.cjs');
  const plan = call('buildPineExport', fixture.trades, fixture.settings);
  assert.deepEqual([plan.closed, plan.open, plan.markers.length, plan.connections.length], [3, 1, 12, 3]);
  assert.deepEqual(plan.backgrounds.map(segment => segment[2]), [1, 2, 4, 8]);
  assert.equal(plan.backgrounds.at(-1)[1], fixture.settings.asOf);
  const amounts = new Intl.NumberFormat('en-US', { maximumFractionDigits: 6 });
  const display = value => value == null ? '—' : amounts.format(value);
  const events = [], totals = [];
  for (const [i, trade] of fixture.trades.entries()) {
    const scenario = fixture.scenarios[i];
    const state = call('getResolvedTradeState', trade, true);
    assert.deepEqual([state.status, state.result, state.accountingBasis], [scenario.status, scenario.result, 'net']);
    if (i > 0) assert.ok(trade.events[0].datetime > fixture.trades[i - 1].events.at(-1).datetime);
    for (const [j, fill] of trade.events.entries()) {
      const [, , , , low, high] = scenario.fills[j];
      const point = state.positionTimeline[j];
      assert.ok(fill.price >= low && fill.price <= high);
      if (j > 0) {
        const elapsed = Date.parse(fill.datetime + '+09:00') - Date.parse(trade.events[j - 1].datetime + '+09:00');
        assert.ok(elapsed >= 30 * 60000 && elapsed <= 3 * 3600000);
      }
      if (fill.realizedPnl !== null) {
        const direction = scenario.direction === 'Long' ? 1 : -1;
        assert.equal(fill.realizedPnl, (fill.price - state.positionTimeline[j - 1].averageEntryPrice) * fill.quantity * direction);
      }
      const label = { Entry: 'En', 'Add Entry': 'Ad', 'Partial TP': 'Tp', 'Partial SL': 'Sl', 'Final Exit': 'Ex' }[fill.type];
      events.push([i + 1, scenario.direction, label, fill.datetime.replace('T', ' '), fill.price,
        fill.quantity, point.remainingQuantity, point.averageEntryPrice, fill.realizedPnl, fill.fee,
        display(low) + '–' + display(high)]);
    }
    totals.push([i + 1, scenario.direction, state.status, state.grossRealizedPnl, state.netRealizedPnl,
      state.totalFees, state.result || '—']);
  }
  assert.deepEqual(totals.map(row => row.slice(3, 6)), [[62.5, 52.5, 10], [-12.5, -16.5, 4], [4, 0, 4], [25, 19, 6]]);
  const table = (head, rows) => [head, head.map(() => '---'), ...rows]
    .map(row => '| ' + row.map(value => typeof value === 'number' || value === null ? display(value) : value).join(' | ') + ' |').join('\n');
  const report = [
    '# BTCUSDT受入テストデータ',
    '2026年12月1日〜2日（JST）の合成約定です。価格・損益・手数料はUSDT、数量はBTCです。手数料は検証用に全約定2 USDTとし、BEはGross 4から手数料4を引いてNet 0としています。',
    'Binance公式API・アーカイブは接続プロキシで拒否されました。dboqoが掲載するBinance現物BTCUSDTの1時間足の高値・安値を参照し、掲載時刻（UTC+08:00）に1時間を足してJSTに換算しました。全約定価格は対応する1時間足の値域内です。より短い時間足の値域や、秒単位の実約定価格は未確認です。 [参照した1時間足](' + fixture.source + ')',
    '## 約定一覧',
    table(['Trade', '方向', 'Event', '約定日時（JST）', '約定価格', '約定数量', '残数量', '平均建値', '実現損益', '手数料', '1h 安値–高値'], events),
    'EnとAdの実現損益は未登録です。平均建値と残数量は各約定直後の値で、Closedの平均建値は全決済直前の値です。',
    '## Trade別集計',
    table(['Trade', '方向', '状態', 'Gross P&L', 'Net P&L', 'Total Fees', '勝敗'], totals),
    'OpenのGross／Netは現時点の実現分です。含み損益は含まず、勝敗は未確定です。Openの平均建値ラインは2026-12-03 00:00:00 JSTで終了します。',
  ].join('\n\n') + '\n';
  for (const [name, content] of [['tradingview-btc.pine', call('renderPineExport', plan)], ['tradingview-btc.md', report]]) {
    const filename = path.join(__dirname, '..', 'docs/examples', name);
    if (process.argv.includes('--write-example')) writeFileSync(filename, content);
    assert.equal(readFileSync(filename, 'utf8'), content);
  }
});

test('base asset, open and closed positions spanning the selected period', () => {
  const p = call('buildPineExport', [trade(setup), trade([setup[0]]), trade(setup, { symbol: 'ETHUSDT' })], settings);
  assert.equal(p.open, 1); assert.equal(p.closed, 1);
  assert.equal(p.outside, 6); assert.equal(p.excluded['別銘柄'], 1);
  assert.deepEqual(p.markers.map(m => m[2]), ['En', 'En', 'Ad', 'Tp', 'Sl', 'Ex']);
});
test('symbol aliases are safely derived only for crypto and preserve distinct assets', () => {
  for (const base of ['BTC', 'ETH', 'SOL', 'WBTC', 'WETH', 'JITOSOL', 'BCH', 'ADA']) {
    for (const symbol of [base, base + 'USDT', base + 'USD', base + 'USDC', ' binance : ' + base.toLowerCase() + ' / usdt.p ', base + '-USD', base + '_USDC']) {
      assert.equal(call('cryptoBaseAsset', symbol), base);
    }
  }
  assert.equal(call('cryptoBaseAsset', 'FOOUSD'), null);
  assert.equal(call('cryptoBaseAsset', 'FOO/USD'), 'FOO');
  assert.equal(call('cryptoBaseAsset', 'BTCJPY'), 'BTCJPY');
  assert.equal(call('cryptoBaseAsset', 'BTC-PERP'), null);
  assert.equal(call('cryptoBaseAsset', 'FDUSD'), 'FDUSD');
  assert.equal(call('tradeSymbolKey', { symbol: 'BTCUSDT', type: 'stock' }), 'BTCUSDT');
  assert.equal(call('tradeSymbolKey', { symbol: 'BTC', type: 'stock' }), 'BTC');
  assert.equal(call('tradeSymbolKey', trade([], { symbol: 'BTCUSDT' })), 'crypto:BTC');
  assert.equal(call('tradeSymbolMatchesSearch', trade([], { symbol: 'WBTCUSDT' }), 'BTC'), true);
  assert.equal(call('tradeSymbolMatchesSearch', trade([], { symbol: 'BTCUSDC' }), 'BTCUSDT'), true);
});

test('free text matches stored symbol fragments, base fragments and exact aliases', () => {
  const symbols = ['BTC', 'BTCUSDT', 'BTCUSD', 'BTCUSDC', 'WBTC', 'BCH',
    'ETH', 'ETHUSDT', 'WETH', 'SOL', 'SOLUSDT', 'JITOSOL', 'BINANCE:BTC/USDT.P'];
  const matches = query => symbols.filter(symbol => call('tradeSymbolMatchesSearch', trade([], { symbol }), query));
  const btc = ['BTC', 'BTCUSDT', 'BTCUSD', 'BTCUSDC', 'BINANCE:BTC/USDT.P'];
  assert.deepEqual(matches('BT'), [...btc.slice(0, 4), 'WBTC', btc.at(-1)]);
  assert.deepEqual(matches('BTC'), matches('BT'));
  assert.deepEqual(matches(' btc / usdt '), btc);
  assert.deepEqual(matches('BTCUSDT'), btc);
  assert.deepEqual(matches('btc _ us'), btc.slice(1));
  assert.deepEqual(matches('eth'), ['ETH', 'ETHUSDT', 'WETH']);
  assert.deepEqual(matches('SOL'), ['SOL', 'SOLUSDT', 'JITOSOL']);
  assert.deepEqual(matches('  '), symbols);
  assert.deepEqual(matches('MISSING'), []);
  assert.equal(call('tradeSymbolMatchesSearch', { symbol: 'BRK.B' }, ' rk '), true);
  assert.equal(call('tradeSymbolMatchesSearch', { symbol: 'BTCUSDT' }, 'BTCUSD'), true);
  assert.equal(call('tradeSymbolMatchesSearch', { symbol: 'BTCUSD' }, 'BTCUSDT'), false);
});

test('Pine remains an exact base filter even when free text would match wrapped assets', () => {
  const samples = ['BTC', 'BTCUSDC', 'WBTCUSDT', 'BCH', 'ETH', 'WETH', 'SOL', 'JITOSOL']
    .map(symbol => trade([setup[0]], { symbol }));
  for (const [symbol, expected] of [['BTC', { BTC: 1, BTCUSDC: 1 }], ['ETH', { ETH: 1 }], ['SOL', { SOL: 1 }]]) {
    const plan = call('buildPineExport', samples, { ...settings, symbol });
    assert.deepEqual(plan.symbolCounts, expected);
    assert.equal(plan.excluded['別銘柄'], samples.length - Object.keys(expected).length);
  }
});

test('reproduces the 27 BTC plus one BTCUSDT export with breakdown and exact bounds', () => {
  const trades = Array.from({length: 28}, (_, i) => trade([
    { ...setup[0], datetime: `2026-11-${String(i + 1).padStart(2, '0')}T09:00:23` },
  ], { id: 'record-' + i, symbol: i === 27 ? 'BTCUSDT' : 'BTC' }));
  const before = structuredClone(trades);
  const p = call('buildPineExport', trades, { ...settings, start: '2026-10-01', end: '2026-12-04', asOf: Date.UTC(2026, 11, 4) });
  assert.equal(p.trades, 28);
  assert.equal(p.markers.length, 28);
  assert.deepEqual(p.symbolCounts, { BTC: 27, BTCUSDT: 1 });
  assert.equal(p.firstFill, Date.parse('2026-11-01T09:00:23+09:00'));
  assert.equal(p.lastFill, Date.parse('2026-11-28T09:00:23+09:00'));
  assert.deepEqual(p.excluded, {});
  assert.deepEqual(trades, before);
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
  assert.deepEqual(inputs.map(t => call('buildPineExport', [t], settings).backgrounds.map(i => i[2])), [[2], [1], [4], []]);
});
test('Pine preserves fill coordinates and uses the winner after signed rebates', () => {
  const t = trade([{ ...setup[0], fee: -.5 }, { ...setup[4], quantity: 2, realizedPnl: -.25, fee: -.5 }]);
  const plan = call('buildPineExport', [t], settings);
  assert.equal(plan.backgrounds[0][2], 1);
  assert.deepEqual(plan.markers.map(row => row.slice(0, 3)), [
    [Date.parse(en + '+09:00'), 90000, 'En'], [Date.parse(ex + '+09:00'), 91400, 'Ex'],
  ]);
});
test('single instant and different outcomes remain visible without giving one priority', () => {
  assert.deepEqual(call('pineBackgroundSegments', [{ start: 1, end: 5, result: 1 },
    { start: 3, end: 3, result: 2 }]), [[1, 3, 1], [3, 4, 3], [4, 6, 1]]);
});
test('Open background ends exclusively at export and can be hidden without losing overlapping closed categories', () => {
  const asOf = Date.parse('2026-11-11T10:00:00+09:00');
  const open = call('buildPineExport', [trade([setup[0]])], { ...settings, asOf });
  assert.deepEqual(open.backgrounds, [[Date.parse(en + '+09:00'), asOf, 8]]);
  const mixed = call('pineBackgroundSegments', [
    { start: 10, end: 10, result: 1 },
    { start: 11, end: 19, result: 2 },
    { start: 12, end: 20, result: 4 },
    { start: 20, end: 21, result: 3 },
  ]);
  assert.deepEqual(mixed, [[10, 11, 1], [11, 12, 2], [12, 20, 10], [20, 22, 4]]);
  const source = call('renderPineExport', open);
  assert.match(source, /showOpenBackground = input.bool\(true, "Show Open Trade Background"\)/);
  assert.match(source, /openBackground = input.color\(color.blue, "Open Background Color"\)/);
  assert.match(source, /int outcome = showOpenBackground \? mask : mask % 8/);
  assert.deepEqual(mixed.map(segment => segment[2] % 8), [1, 2, 2, 4]);
  assert.match(source, /array.get\(ends, cursor\) <= time/);
  assert.match(source, /array.get\(starts, scan\) < time_close and seen != 16/);
  assert.match(source, /8 => openBackground\n    16 => color.orange/);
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
test('all Long and Short event directions use the saved direction and retain execution coordinates', () => {
  for (const [direction, sides] of [
    ['Long', ['Buy', 'Buy', 'Sell', 'Sell', 'Sell']],
    ['Short', ['Sell', 'Sell', 'Buy', 'Buy', 'Buy']],
  ]) {
    const t = trade(setup);
    t.cryptoJournal.direction = direction;
    t.side = direction === 'Long' ? 'short' : 'long';
    const p = call('buildPineExport', [t], settings);
    const original = JSON.stringify(p);
    const source = call('renderPineExport', p);
    assert.equal(JSON.stringify(p), original);
    assert.deepEqual(p.markers.map(marker => marker.slice(3)), sides.map(side => [side, direction]));
    assert.equal(p.markers.find(marker => marker[2] === 'Tp')[1], 999999.12345678);
    assert.ok(source.includes('readFills("' + p.markers.map(row => row.join(',')).join(';') + '")'));
  }
  const unknown = trade(setup, { side: '' });
  assert.deepEqual(call('buildPineExport', [unknown], settings).markers[0].slice(3), ['Unknown', 'Unknown']);
});

test('generated marker loop uses half-open candle bounds and independent high/low lanes', () => {
  const source = call('renderPineExport', call('buildPineExport', [trade(setup)], settings));
  assert.match(source, /barstate.isconfirmed and not na\(time_close\)/);
  assert.match(source, /while fillCursor < array.size\(fillTimes\) and array.get\(fillTimes, fillCursor\) < time_close/);
  assert.match(source, /if not na\(barOpen\) and \(showMarkerBackground or showMarkerText\) and \(side == "Buy" or side == "Sell"\)/);
  assert.match(source, /int aboveCount = 0\n    int belowCount = 0/);
  assert.match(source, /bool above = side == "Sell"\n            int lane = above \? aboveCount : belowCount/);
  assert.match(source, /above \? high \+ gap \* \(1 \+ lane\) : low - gap \* \(1 \+ lane\)/);
  assert.match(source, /aboveCount \+= 1\n            else\n                belowCount \+= 1\n        fillCursor \+= 1/);
  assert.match(source, /drawMarker\(barOpen, markerPrice, kind, above, hint/);
  assert.doesNotMatch(source, /bar_index|timeframe\.|Marker Vertical Offset/);
});

test('generated candle boundaries include the open and exclude the close at each supported timeframe', () => {
  const source = call('renderPineExport', call('buildPineExport', [trade(setup)], settings));
  const startTest = source.match(/if (time <= stamp)\n/)[1];
  const endTest = source.match(/while anchorCursor .* and array.get\(anchorTimes, anchorCursor\) (< time_close)/)[1];
  const contains = new Function('time', 'time_close', 'stamp', `return (${startTest}) && (stamp ${endTest})`);
  const open = Date.UTC(2026, 11, 1, 4);
  for (const minutes of [5, 15, 30, 60, 240]) {
    const close = open + minutes * 60000;
    assert.equal(contains(open, close, open - 1), false);
    assert.equal(contains(open, close, open), true);
    assert.equal(contains(open, close, close - 1), true);
    assert.equal(contains(open, close, close), false);
    assert.equal(contains(close, close + minutes * 60000, close), true);
    const nextOpen = close + minutes * 60000;
    const gapFill = close + 1;
    assert.equal(contains(open, close, gapFill), false);
    assert.equal(contains(nextOpen, nextOpen + minutes * 60000, gapFill), false);
  }
});

test('execution point is independently rendered at exact coordinates and styles are preserved', () => {
  const source = call('renderPineExport', call('buildPineExport', [trade(setup)], settings));
  for (const input of ['Marker Size', 'Marker Candle Spacing', 'Show Marker Background', 'Show Marker Text',
    'Background Transparency', 'Connection Line Width', 'Connection Line Style', 'Average Entry Line Width', 'Average Entry Line Color']) {
    assert.ok(source.includes('"' + input + '"'), input);
  }
  assert.match(source, /showExecutionPoint = input.bool\(true, "Show Execution Point"\)/);
  assert.match(source, /if not na\(barOpen\) and showExecutionPoint\n            label.new\(barOpen, array.get\(fillPrices, fillCursor\), "●", xloc = xloc.bar_time, yloc = yloc.price, style = label.style_none, textcolor = executionPointColor, size = executionPointSize, tooltip = hint/);
  assert.match(source, /array.push\(fillPrices, str.tonumber\(priceText\)\)/);
  assert.match(source, /str.format_time\(fillTime, "yyyy-MM-dd HH:mm:ss", "UTC"\)/);
  assert.match(source, /if showExecutionPoint or showMarkerBackground or showMarkerText/);
  assert.match(source, /label.new\(barOpen, markerPrice, showMarkerText/);
  assert.match(source, /input.int\(7, "Execution Point Size", minval = 6, maxval = 24\)/);
  assert.match(source, /input.color\(color.white, "Execution Point Color"\)/);
  assert.match(source, /color = average \? averageColor : color.aqua, width = average \? averageWidth : connectionWidth, style = average \? line.style_solid : connectionStroke/);
  assert.match(source, /input.int\(80, "Background Transparency"/);
});

test('connection and average endpoints share the same bar map as fills without changing their prices', () => {
  const closed = pricedTrade(sequence, 'Long');
  const open = pricedTrade(sequence.slice(0, -1), 'Long');
  for (const t of [closed, open]) {
    const p = call('buildPineExport', [t], settings);
    const source = call('renderPineExport', p);
    const anchors = [...source.matchAll(/readAnchors\("([^"]+)"/g)].flatMap(match => match[1].split(';').map(Number));
    const lines = [...source.matchAll(/readLines\("([^"]+)"/g)].flatMap(match => match[1].split(';').map(row => row.split(',').map(Number)));
    const expected = [...p.connections.map(row => [...row, 0]), ...p.averages.map(row => [...row, 1])].sort((a, b) => a[2] - b[2]);
    assert.deepEqual(lines, expected);
    assert.deepEqual(anchors, [...new Set([...p.markers.map(row => row[0]), ...expected.flatMap(row => [row[0], row[2]])])].sort((a, b) => a - b));
    assert.match(source, /map.put\(barOpens, stamp, time\)/);
    assert.match(source, /int barOpen = map.get\(barOpens, fillTime\)/);
    assert.match(source, /int x1 = map.get\(barOpens, array.get\(lineStarts, lineCursor\)\)/);
    assert.match(source, /int x2 = map.get\(barOpens, array.get\(lineEnds, lineCursor\)\)/);
    assert.match(source, /if not na\(x1\) and not na\(x2\)\n.*\n\s+line.new\(x1, array.get\(lineStartPrices, lineCursor\), x2, array.get\(lineEndPrices, lineCursor\)/);
    assert.match(source, /if showConnection or showAverage\n\s+readLines/);
    if (t === closed) assert.deepEqual(lines.filter(row => row[0] === row[2]).map(row => [row[1], row[3]]), [[100, 115], [115, 122.5]]);
    else assert.equal(lines.at(-1)[2], settings.asOf);
  }
});

test('foreground rendering and final defaults keep control ranges and initial toggles', () => {
  const source = call('renderPineExport', call('buildPineExport', [trade(setup)], settings));
  assert.match(source, /^indicator\(.*overlay = true, behind_chart = false, max_labels_count = 500, max_lines_count = 500\)$/m);
  for (const declaration of [
    'input.int(80, "Background Transparency", minval = 0, maxval = 100)',
    'input.string("Normal", "Marker Size", options = ["Small", "Normal", "Large"])',
    'input.float(0.10, "Marker Candle Spacing", minval = 0.05, maxval = 2, step = 0.01,',
    'input.int(7, "Execution Point Size", minval = 6, maxval = 24)',
    'input.color(color.white, "Execution Point Color")',
    'input.int(3, "Connection Line Width", minval = 1, maxval = 5)',
    'input.string("Dashed", "Connection Line Style", options = ["Solid", "Dashed", "Dotted"])',
    'input.int(3, "Average Entry Line Width", minval = 1, maxval = 5)',
    ...['Show Trade Background', 'Show Open Trade Background', 'Show Marker Background', 'Show Marker Text', 'Show Execution Point'].map(name => `input.bool(true, "${name}")`),
    ...['Show Trade Connection', 'Show Average Entry'].map(name => `input.bool(false, "${name}")`),
  ]) assert.ok(source.includes(declaration), declaration);
});

test('all 250 fills retained at the two-label worst-case limit; 251 fills rejected', () => {
  const p = call('buildPineExport', [trade(setup)], settings);
  p.markers = Array(250).fill(p.markers[0]);
  const pairs = call('renderPineExport', p).match(/,90000,En,Buy,Long/g);
  assert.equal(pairs.length, 250);
  p.markers.push(p.markers[0]);
  assert.throws(() => call('renderPineExport', p), /上限/);
  p.markers.pop();
  p.connections = Array(501).fill(p.connections[0]);
  assert.throws(() => call('renderPineExport', p), /上限/);
});
console.log(passed + ' tests passed');
