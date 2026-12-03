// Synthetic fills inside published Binance spot 1h ranges. The source displays UTC+08:00.
const source = 'https://dboqo.com/data/kline/?interval=1h&market=spot';
const settings = { symbol: 'BTCUSDT', start: '2026-12-01', end: '2026-12-02',
  zone: 'Asia/Tokyo', asOf: Date.parse('2026-12-03T00:00:00+09:00') };

// Each row holds the JST fill time, exact fixture price, BTC quantity, and the 1h candle low/high.
const scenarios = [
  { direction: 'Long', status: 'Closed', result: 'Win', fills: [
    ['Entry', '2026-12-01T17:15:23', 60700, .25, 60573.24, 61008.68],
    ['Partial TP', '2026-12-01T19:15:02', 61300, .125, 60923.53, 61365.37],
    ['Add Entry', '2026-12-01T21:15:41', 61200, .125, 61152.23, 61402.57],
    ['Partial SL', '2026-12-01T22:15:58', 60700, .125, 60622.22, 61215.09],
    ['Final Exit', '2026-12-01T23:15:20', 61100, .125, 60136.82, 61317.56],
  ] },
  { direction: 'Short', status: 'Closed', result: 'Loss', fills: [
    ['Entry', '2026-12-02T02:15:09', 60600, .125, 60492.76, 60888.01],
    ['Final Exit', '2026-12-02T04:15:49', 60700, .125, 60638, 60894.86],
  ] },
  { direction: 'Short', status: 'Closed', result: 'BE', fills: [
    ['Entry', '2026-12-02T08:15:18', 59850, .125, 59550, 59980.01],
    ['Final Exit', '2026-12-02T10:15:29', 59818, .125, 59628.10, 59874.18],
  ] },
  { direction: 'Long', status: 'Open', result: '', fills: [
    ['Entry', '2026-12-02T12:15:17', 59900, .25, 59501.23, 59974.41],
    ['Partial TP', '2026-12-02T13:15:56', 60100, .125, 59824, 60301.43],
    ['Add Entry', '2026-12-02T15:15:36', 59800, .125, 59767.22, 59984.08],
  ] },
];

// Stored realized amounts explicitly model the synthetic fills. Fees are 2 USDT per fill.
const realizedByScenario = [[null, 75, null, -31.25, 18.75], [null, -12.5], [null, 4], [null, 25, null]];
const trades = scenarios.map(({ direction, fills }, index) => {
  const [, entryAt, entryPrice, positionSize] = fills[0];
  return { id: 'sample-' + (index + 1), symbol: settings.symbol, side: direction.toLowerCase(),
    date: entryAt.slice(0, 10), cryptoJournal: { version: 1, direction, entryAt, entryPrice, positionSize, entryFee: 2 },
    events: fills.map(([type, datetime, price, quantity], i) => ({
      id: 'fill-' + (i + 1), type, datetime, price, quantity, realizedPnl: realizedByScenario[index][i],
      fee: 2, reason: '', memo: '',
    })),
  };
});
module.exports = { source, settings, scenarios, trades };
