const MARKET_DB_NAME = 'trading-journal-market-data';
const MARKET_LOCK = 'trading-journal-market-data-writer';
let marketDatabasePromise;

function marketOpen() {
  if (!marketDatabasePromise) marketDatabasePromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(MARKET_DB_NAME, MARKET_SCHEMA);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('days', { keyPath: ['series', 'day'] });
      request.result.createObjectStore('index', { keyPath: ['series', 'day'] });
      request.result.createObjectStore('settings');
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => { db.close(); marketDatabasePromise = null; };
      resolve(db);
    };
    request.onerror = () => reject(request.error);
  }).catch(error => { marketDatabasePromise = null; throw error; });
  return marketDatabasePromise;
}

async function marketTransaction(stores, mode, perform) {
  const db = await marketOpen();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode);
    let result;
    let failure;
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(failure || tx.error || new Error('市場データの保存が中断されました'));
    const guard = fn => event => {
      try { fn(event); }
      catch (error) { failure = error; tx.abort(); }
    };
    guard(() => perform(tx, value => { result = value; }, guard))();
  });
}

function marketRead(store, key) {
  return marketTransaction([store], 'readonly', (tx, done) => {
    const req = tx.objectStore(store).get(key);
    req.onsuccess = () => done(req.result);
  });
}

function marketSetting(key, value) {
  if (arguments.length === 1) return marketRead('settings', key);
  return marketTransaction(['settings'], 'readwrite', tx => tx.objectStore('settings').put(value, key));
}

function marketDayRecord(series, day) {
  const slots = MARKET_DAY / series.step;
  return { schema: MARKET_SCHEMA, series: series.id, day, status: new Uint8Array(slots),
    columns: series.fields.map(field => field === 'trades' ? new Uint32Array(slots) : new Float64Array(slots)) };
}

function marketHasValue(status) {
  return status === MARKET_STATUS.valid || status === MARKET_STATUS.zero;
}

function marketDayIndex(block, series) {
  const spans = [];
  const attempted = [];
  let count = 0, first = null, last = null;
  for (let i = 0; i < block.status.length; i++) {
    const status = block.status[i];
    const time = block.day + i * series.step;
    if (status !== MARKET_STATUS.pending) {
      const previous = attempted.at(-1);
      if (previous && previous[1] === time) previous[1] += series.step;
      else attempted.push([time, time + series.step]);
    }
    if (marketHasValue(status)) {
      count++;
      first ??= time;
      last = time;
    } else if (status !== MARKET_STATUS.pending) {
      const previous = spans.at(-1);
      if (previous && previous[1] === time && previous[2] === status) previous[1] += series.step;
      else spans.push([time, time + series.step, status]);
    }
  }
  return { series: block.series, day: block.day, count, first, last, spans, attempted, retries: marketRetryRuns(block),
    bytes: marketRetryRuns(block).length * 13 + block.status.byteLength + block.columns.reduce((bytes, column) => bytes + column.byteLength, 0) };
}

function marketWriteDay(series, day, update) {
  return marketTransaction(['days', 'index'], 'readwrite', (tx, done, guard) => {
    const store = tx.objectStore('days');
    const req = store.get([series.id, day]);
    req.onsuccess = guard(() => {
      const block = req.result ?? marketDayRecord(series, day);
      const result = update(block);
      store.put(block);
      tx.objectStore('index').put(marketDayIndex(block, series));
      done(result);
    });
  });
}

function marketApplyWindow(series, day, start, end, observations, defaultStatus, checkedAt = Date.now(), manual = false) {
  return marketWriteDay(series, day, block => {
    const runs = marketRetryRuns(block);
    const slots = Array(block.status.length);
    for (const [from, to, count, next] of runs) slots.fill([count, next], from, to);
    for (let time = start; time < end; time += series.step) {
      const i = (time - day) / series.step;
      const observation = observations.get(time);
      const status = observation?.status ?? defaultStatus;
      if (marketHasValue(status)) {
        block.status[i] = status;
        observation.values.forEach((value, column) => { block.columns[column][i] = value; });
        slots[i] = undefined;
      } else if (!marketHasValue(block.status[i])) {
        block.status[i] = status;
        const previous = slots[i] && [i, i + 1, ...slots[i]];
        slots[i] = marketIsGap(status) ? marketRetryAfter(previous, checkedAt, manual) : undefined;
      }
    }
    block.retries = marketCompactRetries(slots);
    delete block.gapAttempts;
    delete block.retryAt;
  });
}

async function* marketReadRange(id, from, to) {
  const series = MARKET_SERIES[id];
  if (!series || !Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to <= from) {
    throw new RangeError('市場データの系列または期間が不正です');
  }
  const expired = id === 'binance-oi' ? (await marketSetting(id))?.expiredRanges || [] : [];
  for (let day = marketFloor(from, MARKET_DAY); day < to; day += MARKET_DAY) {
    const block = await marketRead('days', [id, day]) ?? marketDayRecord(series, day);
    const first = Math.max(0, Math.ceil((from - day) / series.step));
    const end = Math.min(block.status.length, Math.ceil((to - day) / series.step));
    const status = block.status.slice(first, end);
    for (const [left, right] of expired) {
      for (let time = Math.max(day + first * series.step, left); time < Math.min(day + end * series.step, right); time += series.step) {
        const slot = (time - day) / series.step - first;
        if (!marketHasValue(status[slot])) status[slot] = MARKET_STATUS.expired;
      }
    }
    yield { series: id, schema: block.schema, start: day + first * series.step, interval: series.step, availableAfterMs: series.step,
      fields: series.fields, units: series.fields.map(field => MARKET_FIELDS[field]),
      status, columns: block.columns.map(column => column.slice(first, end)) };
  }
}

// Use only the compact index for the management screen and backup inventory.
function marketIndex(range) {
  return marketTransaction(['index'], 'readonly', (tx, done) => {
    const request = tx.objectStore('index').getAll(range);
    request.onsuccess = () => done(request.result);
  });
}

async function marketCheckSpace() {
  const estimate = await navigator.storage?.estimate?.().catch(() => null);
  if (estimate?.quota && Number.isFinite(estimate.usage) &&
      estimate.quota - estimate.usage < Math.min(8 * 1024 * 1024, estimate.quota * .03)) {
    throw new MarketDataError('quota', 'ブラウザの保存容量が不足しています');
  }
}

function marketExclusive(work, onBusy) {
  if (!navigator.locks?.request) {
    throw new MarketDataError('lock', 'このブラウザではタブ間の排他制御を使用できません');
  }
  return navigator.locks.request(MARKET_LOCK, { ifAvailable: true }, lock => lock ? work() : onBusy());
}
