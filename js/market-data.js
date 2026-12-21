// Public market data. All stored keys and range boundaries are UTC milliseconds.
const MARKET_MINUTE = 60_000;
const MARKET_DAY = 86_400_000;
const MARKET_SCHEMA = 1;
const MARKET_STATUS = Object.freeze({ pending: 0, valid: 1, zero: 2, missing: 3, expired: 4, invalid: 5 });
const MARKET_FIELDS = Object.freeze({
  open: 'USDT', high: 'USDT', low: 'USDT', close: 'USDT',
  volumeBase: 'BTC', volumeQuote: 'USDT', buyBase: 'BTC', buyQuote: 'USDT',
  trades: 'count', openInterest: 'BTC', openInterestValue: 'USDT',
});
const MARKET_PRICE = ['open', 'high', 'low', 'close'];
const MARKET_VOLUME = ['volumeBase', 'volumeQuote'];
const MARKET_BINANCE_FIELDS = [...MARKET_PRICE, ...MARKET_VOLUME, 'buyBase', 'buyQuote', 'trades'];
const MARKET_SERIES = Object.freeze(Object.fromEntries([
  ['grvt-trade', 'GRVT 約定価格', 'GRVT', 'BTC_USDT_Perp', 'https://market-data.grvt.io/full/v1/kline', 1, 480, 500, [...MARKET_PRICE, ...MARKET_VOLUME, 'trades']],
  ['grvt-mark', 'GRVT マーク価格', 'GRVT', 'BTC_USDT_Perp', 'https://market-data.grvt.io/full/v1/kline', 1, 480, 500, MARKET_PRICE],
  ['binance-spot', 'Binance 現物', 'Binance Spot', 'BTCUSDT', 'https://api.binance.com/api/v3/klines', 1, 1000, 1000, MARKET_BINANCE_FIELDS],
  ['binance-futures', 'Binance USD-M 無期限先物', 'Binance USD-M', 'BTCUSDT', 'https://fapi.binance.com/fapi/v1/klines', 1, 1500, 1500, MARKET_BINANCE_FIELDS],
  ['binance-oi', 'Binance 先物OI', 'Binance USD-M', 'BTCUSDT', 'https://fapi.binance.com/futures/data/openInterestHist', 5, 500, 500, ['openInterest', 'openInterestValue']],
].map(([id, label, source, symbol, url, minutes, chunk, limit, fields]) => [id, Object.freeze({
  id, label, source, symbol, url, step: minutes * MARKET_MINUTE, chunk, limit, fields: Object.freeze(fields),
})])));

class MarketDataError extends Error {
  constructor(code, message, retryAt = 0) {
    super(message);
    this.code = code;
    this.retryAt = retryAt;
  }
}

function marketFloor(time, interval) {
  return Math.floor(time / interval) * interval;
}

// The journal stores wall-clock times. Accept a configured fixed UTC offset,
// avoiding device timezone, DST ambiguity and silent date rollover.
function marketWallTime(value, offsetMinutes) {
  if (typeof value !== 'string' || !Number.isInteger(offsetMinutes) || Math.abs(offsetMinutes) > 840) return null;
  const match = /^(\d{4}-\d\d-\d\d)(?:[T ](\d\d:\d\d)(?::(\d\d))?)?$/.exec(value.trim());
  if (!match) return null;
  const iso = `${match[1]}T${match[2] || '00:00'}:${match[3] || '00'}.000Z`;
  const time = Date.parse(iso);
  if (!Number.isFinite(time) || new Date(time).toISOString() !== iso) return null;
  return time - offsetMinutes * MARKET_MINUTE;
}

function marketTradeStart(trades, offsetMinutes) {
  let earliest = Infinity;
  for (const trade of trades) {
    if (tradeSymbolKey(trade) !== 'crypto:BTC') continue;
    const time = marketWallTime(getTradeEntryDatetime(trade), offsetMinutes);
    if (time !== null) earliest = Math.min(earliest, time);
  }
  return earliest === Infinity ? null : Math.max(0, marketFloor(earliest - MARKET_DAY, MARKET_MINUTE));
}

function marketEnd(series, now) {
  // Price bars are indexed by open time. OI is a snapshot at its timestamp.
  // Wait for the boundary to pass before including the latest OI observation.
  return marketFloor(now, series.step);
}

function marketOiRetentionStart(now) {
  return Math.ceil((now - 30 * MARKET_DAY) / MARKET_SERIES['binance-oi'].step) * MARKET_SERIES['binance-oi'].step;
}

function marketRequest(series, start, end) {
  if (series.source === 'GRVT') {
    const nanoseconds = time => String(BigInt(time) * 1_000_000n);
    return [series.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ instrument: series.symbol, interval: 'CI_1_M',
        type: series.id === 'grvt-trade' ? 'TRADE' : 'MARK', limit: series.limit,
        start_time: nanoseconds(start), end_time: nanoseconds(end - 1) }),
    }];
  }
  const interval = series.id === 'binance-oi' ? { period: '5m' } : { interval: '1m' };
  const query = new URLSearchParams({ symbol: series.symbol, ...interval, limit: series.limit,
    startTime: start, endTime: end - 1 });
  return [`${series.url}?${query}`, {}];
}

function marketNumber(value) {
  if (typeof value === 'number') return value;
  return typeof value === 'string' && /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value)
    ? Number(value) : NaN;
}

function marketNanos(value) {
  if (typeof value !== 'string' || !/^\d{1,22}$/.test(value)) return null;
  return BigInt(value);
}

function marketValues(series, row) {
  if (!row || typeof row !== 'object') return null;
  if (series.source === 'GRVT') {
    const ns = marketNanos(row.open_time);
    const close = marketNanos(row.close_time);
    if (ns === null || ns % 1_000_000n) return null;
    const time = Number(ns / 1_000_000n);
    const boundary = ns + BigInt(series.step) * 1_000_000n;
    const fields = [row.open, row.high, row.low, row.close];
    if (series.id === 'grvt-trade') fields.push(row.volume_b, row.volume_q, row.trades);
    return { time, fields, complete: row.instrument === series.symbol && close !== null &&
      close >= boundary - 1_000_000n && close <= boundary };
  }
  if (series.id === 'binance-oi') {
    return { time: marketNumber(row.timestamp), fields: [row.sumOpenInterest, row.sumOpenInterestValue],
      complete: row.symbol === series.symbol };
  }
  if (!Array.isArray(row)) return null;
  return { time: marketNumber(row[0]), fields: [row[1], row[2], row[3], row[4], row[5], row[7], row[9], row[10], row[8]],
    complete: marketNumber(row[6]) === marketNumber(row[0]) + series.step - 1 };
}

function marketValidValues(series, values) {
  if (values.length !== series.fields.length || values.some(value => !Number.isFinite(value) || value < 0)) return false;
  if (series.id === 'binance-oi') return true;
  const [open, high, low, close, base, quote, buyBase, buyQuote] = values;
  const trades = series.fields.includes('trades') ? values.at(-1) : null;
  if (trades !== null && (!Number.isInteger(trades) || trades > 0xffffffff ||
      (trades === 0 && (base !== 0 || quote !== 0)))) return false;
  // GRVT may explicitly report zero trades and zero prices. Preserve the row.
  if (!(series.id === 'grvt-trade' && trades === 0 && open === 0 && high === 0 && low === 0 && close === 0) &&
      (low <= 0 || open < low || close < low || high < open || high < close)) return false;
  return !series.fields.includes('buyBase') || (buyBase <= base && buyQuote <= quote);
}

function marketParse(series, payload, start, end) {
  const rows = series.source === 'GRVT' ? payload?.result : payload;
  if (!Array.isArray(rows) || rows.length > series.limit || (series.source === 'GRVT' && payload.next)) {
    throw new MarketDataError('api', 'API応答の形式または件数が不正、あるいは指定区間の結果が未完了です');
  }
  const observations = new Map();
  let unlocated = false;
  for (const row of rows) {
    const record = marketValues(series, row);
    if (!record || !Number.isSafeInteger(record.time) || record.time % series.step) {
      unlocated = true;
      continue;
    }
    if (record.time < start || record.time >= end) continue;
    const values = record.fields.map(marketNumber);
    const valid = record.complete && marketValidValues(series, values);
    const status = !valid ? MARKET_STATUS.invalid : series.fields.includes('trades') && values.at(-1) === 0
      ? MARKET_STATUS.zero : MARKET_STATUS.valid;
    const previous = observations.get(record.time);
    if (previous && (previous.status !== status || values.some((value, index) => value !== previous.values[index]))) {
      observations.set(record.time, { status: MARKET_STATUS.invalid, values: [] });
    } else observations.set(record.time, { status, values });
  }
  // Keep identifiable rows. An unidentifiable row could belong to any
  // otherwise absent slot in this successful response.
  if (unlocated) for (let time = start; time < end; time += series.step) {
    if (!observations.has(time)) observations.set(time, { status: MARKET_STATUS.invalid, values: [] });
  }
  return observations;
}

async function marketFetch(series, start, end, signal) {
  const [url, options] = marketRequest(series, start, end);
  let response;
  try {
    response = await fetch(url, { ...options, signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
      credentials: 'omit', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer' });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new MarketDataError(navigator.onLine === false ? 'offline' : 'network',
      navigator.onLine === false ? 'オフライン' : '通信失敗（CORS・接続制限・タイムアウトを含む）');
  }
  if (!response.ok) {
    const retry = response.headers.get('Retry-After');
    const retryAt = retry && /^\d+$/.test(retry) ? Date.now() + Number(retry) * 1000 : Date.parse(retry);
    const code = response.status === 429 || response.status === 418 ? 'rate-limit'
      : [401, 403, 451].includes(response.status) ? 'denied' : 'http';
    throw new MarketDataError(code, `HTTP ${response.status}`, Number.isFinite(retryAt) ? retryAt : 0);
  }
  try {
    return marketParse(series, await response.json(), start, end);
  } catch (error) {
    if (error instanceof MarketDataError || signal.aborted) throw error;
    throw new MarketDataError('api', 'API応答を読み取れませんでした');
  }
}

function marketMergeRanges(ranges) {
  const merged = [];
  for (const [from, to] of ranges.filter(([start, end]) => start < end).sort((a, b) => a[0] - b[0])) {
    const last = merged.at(-1);
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else merged.push([from, to]);
  }
  return merged;
}

// Sparse runs within a UTC day: [first slot, exclusive last slot, retries, next UTC ms].
// A null next time means the five automatic retries are exhausted.
const MARKET_MAX_RETRIES = 5;

function marketRetryRuns(block) {
  return block?.retries || [];
}

function marketRetryAtSlot(runs, slot) {
  let left = 0, right = runs.length;
  while (left < right) {
    const middle = (left + right) >>> 1;
    const run = runs[middle];
    if (slot < run[0]) right = middle;
    else if (slot >= run[1]) left = middle + 1;
    else return run;
  }
  return undefined;
}

function marketRetryAfter(previous, now, manual) {
  if (previous && manual) return [previous[2], previous[3]];
  const count = previous ? Math.min(previous[2] + 1, MARKET_MAX_RETRIES) : 0;
  return [count, count === MARKET_MAX_RETRIES ? null : now + MARKET_DAY * 2 ** count];
}

function marketIsGap(status) {
  return status === MARKET_STATUS.missing || status === MARKET_STATUS.invalid;
}

function marketRetryEligible(run, now) {
  return !run || (run[3] !== null && now >= run[3]);
}

function marketCompactRetries(slots) {
  const runs = [];
  slots.forEach((value, slot) => {
    if (!value) return;
    const last = runs.at(-1);
    if (last && last[1] === slot && last[2] === value[0] && last[3] === value[1]) last[1]++;
    else runs.push([slot, slot + 1, ...value]);
  });
  return runs;
}
