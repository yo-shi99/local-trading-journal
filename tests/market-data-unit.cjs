const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const context = vm.createContext({ URLSearchParams, URL, TextEncoder, TextDecoder, Blob });
for (const source of ['crypto-journal', 'trade-events', 'trade-state', 'market-data', 'market-storage', 'market-sync', 'market-backup']) {
  vm.runInContext(fs.readFileSync('js/' + source + '.js', 'utf8'), context);
}
const run = expression => vm.runInContext(expression, context);
const test = (name, body) => { body(); console.log('PASS', name); };
const json = value => JSON.parse(JSON.stringify(value));
test('JST and configurable offset, minute boundary, new and legacy BTC only', () => {
  const earliest = run(`marketTradeStart([
    {symbol:'ETHUSDT', cryptoJournal:{version:1,entryAt:'2025-01-01T09:00:00'}},
    {symbol:'WBTCUSDT', cryptoJournal:{version:1,entryAt:'2025-01-01T09:00:00'}},
    {symbol:'BTCUSDT', cryptoJournal:{version:1,entryAt:'2026-01-03T09:00:00'}},
    {symbol:'BTC/USDT', cryptoJournal:{version:1}, events:[{type:'Entry',datetime:'2026-01-02T09:25:41'}]},
  ], 540)`);
  assert.equal(earliest, Date.parse('2026-01-01T00:25Z'));
  assert.equal(run("marketWallTime('2026-01-02T09:25:41', 0)"), Date.parse('2026-01-02T09:25:41Z'));
  assert.equal(run("marketWallTime('2026-02-31T09:00', 540)"), null);
  assert.equal(run("marketTradeStart([], 540)"), null);
});
test('confirmed boundary, OI retention, GRVT nanoseconds and chunk size', () => {
  const [latest, retention, payload, chunks] = json(run(`(() => {
    const now=Date.parse('2026-06-12T00:03Z'), day=marketFloor(now,MARKET_DAY);
    const grvt=MARKET_SERIES['grvt-trade'], oi=MARKET_SERIES['binance-oi'];
    return [marketEnd(oi,now),marketOiRetentionStart(now),
      JSON.parse(marketRequest(grvt,day,day+60_000)[1].body),
      marketWindows(grvt,null,day,day+MARKET_DAY,{now}).map(w=>w.end-w.start)];
  })()`));
  assert.equal(latest, Date.parse('2026-06-12T00:00Z'));
  assert.equal(retention, Date.parse('2026-05-13T00:05Z'));
  assert.equal(payload.start_time, String(BigInt(latest) * 1000000n));
  assert.equal(payload.end_time, String(BigInt(latest + 59999) * 1000000n));
  assert.equal(payload.limit, 500);
  assert.equal('cursor' in payload, false);
  assert.deepEqual(chunks, Array(3).fill(8 * 3600000));
});
test('strict half-open normalization, duplicate collision, bad OHLC and GRVT zero', () => {
  const results = run(`(() => {
    const day=Date.parse('2026-06-12T00:00Z'), grvt=MARKET_SERIES['grvt-trade'];
    const row = { instrument:'BTC_USDT_Perp', open_time:String(BigInt(day)*1000000n),
      close_time:String(BigInt(day+60000)*1000000n-1n), open:'0',high:'0',low:'0',close:'0',
      volume_b:'0',volume_q:'0',trades:0 };
    const zero=marketParse(grvt,{result:[row,row]},day,day+60000).get(day).status;
    const bad=marketParse(grvt,{result:[row,{...row,close:'100'}]},day,day+60000).get(day).status;
    const spot=MARKET_SERIES['binance-spot'], sample=[day,'10','11','9','10','2', day+59999,'20',3,'1','10','0'];
    const b=marketParse(spot,[sample,[day+60000,...sample.slice(1)]],day,day+60000);
    const invalid=marketParse(spot,[[...sample.slice(0,6),day+50000,...sample.slice(7)]],day,day+60000);
    const oi=marketParse(MARKET_SERIES['binance-oi'],[{symbol:'BTCUSDT',timestamp:day,
        sumOpenInterest:'123.00000001',sumOpenInterestValue:'789.1'}],day,day+300000);
    const mixed = marketParse(spot,[sample,['bad-timestamp']],day,day+120000);
    return [zero,bad,b.size,b.get(day).values[6],invalid.get(day).status,oi.get(day).values[0],
      mixed.get(day).status,mixed.get(day+60000).status];
  })()`);
  assert.deepEqual(json(results), [2, 5, 1, 1, 5, 123.00000001, 1, 5]);
});
test('binary round trip and rejected non-finite values', () => {
  assert.equal(run(`(() => {
    const s=MARKET_SERIES['binance-spot'], day=0, b=marketDayRecord(s,day);
    b.status[0]=1;
    [100.000000001,100.1,100,100.05,3,300,2,200,1000000].forEach((value,i)=>b.columns[i][0]=value);
    const decoded=marketDecodeDay(s,day,marketEncodeDay(s,b).buffer,MARKET_DAY);
    return decoded.columns[0][0]===100.000000001 && decoded.columns[8][0]===1000000;
  })()`), true);
  assert.throws(() => run(`(() => {
    const s=MARKET_SERIES['binance-oi'], b=marketDayRecord(s,0);
    b.status[0]=1; b.columns[0][0]=Infinity;
    marketDecodeDay(s,0,marketEncodeDay(s,b).buffer,MARKET_DAY);
  })()`), /不正/);
});
console.log('4 tests passed');
