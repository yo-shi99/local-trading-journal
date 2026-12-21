const MARKET_RESUME_DELAY = 6 * 60 * MARKET_MINUTE;
const MARKET_RECHECK = 30 * MARKET_MINUTE;
const MARKET_SYNC_ORDER = ['binance-oi', 'grvt-trade', 'grvt-mark', 'binance-spot', 'binance-futures'];
let marketSyncController = null;
let marketTracking = false;
let marketObservedStart = null;
let marketOffset = 540;
let marketQueuedStart = null;
let marketSyncResult = '';
let marketProgress = '';
let marketUtilityBusy = false;

function marketChanged() {
  document.dispatchEvent(new Event('market-data-change'));
}

function marketPause() {
  marketSyncController?.abort();
}

function marketWait(ms, signal) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const cancel = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', cancel); resolve(); }, ms);
    signal.addEventListener('abort', cancel, { once: true });
  });
}

function marketWindows(series, block, start, end, { now, force, checkRecent }) {
  const ranges = [];
  const max = series.chunk * series.step;
  const recent = marketFloor(now - MARKET_RECHECK, series.step);
  const day = marketFloor(start, MARKET_DAY);
  const expired = series.id === 'binance-oi' ? marketOiRetentionStart(now) : 0;
  for (let time = start; time < end; time += series.step) {
    const status = block?.status[(time - day) / series.step] ?? MARKET_STATUS.pending;
    let kind;
    if (time < expired) {
      if (!marketHasValue(status) && status !== MARKET_STATUS.expired) kind = 'expired';
    } else if (status === MARKET_STATUS.pending || force || (checkRecent && time >= recent) ||
        (!marketHasValue(status) && status !== MARKET_STATUS.expired && now >= (block?.retryAt || 0))) {
      kind = 'fetch';
    }
    if (!kind) continue;
    const last = ranges.at(-1);
    if (last?.kind === kind && last.end === time && time - last.start < max) last.end += series.step;
    else ranges.push({ kind, start: time, end: time + series.step });
  }
  return ranges;
}

async function marketSyncSeries(series, from, to, options, signal, previous) {
  const newestFirst = series.id === 'binance-oi';
  const expiredThrough = newestFirst ? marketOiRetentionStart(options.now) : 0;
  const start = Math.max(0, expiredThrough, Math.ceil(from / series.step) * series.step);
  const end = Math.min(marketFloor(to, series.step), marketEnd(series, options.now));
  const firstDay = marketFloor(start, MARKET_DAY);
  const lastDay = marketFloor(end - 1, MARKET_DAY);
  let gaps = false;
  let windows = 0;
  const recentCheck = options.now - (previous.lastSuccess || 0) >= MARKET_RESUME_DELAY;
  const count = Math.max(0, (lastDay - firstDay) / MARKET_DAY + 1);
  const coverage = count && start < end ? new Map((await marketIndex(
    IDBKeyRange.bound([series.id, firstDay], [series.id, lastDay]))).map(row => [row.day, row])) : new Map();
  // OI history outside the provider window is represented by a persisted
  // boundary, so years of unavailable snapshots occupy no empty day blocks.
  for (let step = 0; step < count && start < end; step++) {
    signal.throwIfAborted();
    const day = newestFirst ? lastDay - step * MARKET_DAY : firstDay + step * MARKET_DAY;
    const left = Math.max(start, day, expiredThrough);
    const right = Math.min(end, day + MARKET_DAY);
    if (left >= right) break;
    const summary = coverage.get(day);
    if (summary?.attempted.some(([from, to]) => from <= left && to >= right) &&
        !options.force && !(recentCheck && right > options.now - MARKET_RECHECK)) {
      const hasGap = summary.spans.some(([from, to, status]) => from < right && to > left &&
        (status === MARKET_STATUS.missing || status === MARKET_STATUS.invalid));
      if (!hasGap || summary.retryAt > options.now) {
        gaps ||= hasGap;
        continue;
      }
    }
    const block = summary ? await marketRead('days', [series.id, day]) : null;
    const plan = marketWindows(series, block, left, right, { ...options, checkRecent: recentCheck });
    if (!plan.length) {
      gaps ||= block?.status.subarray((left - day) / series.step, (right - day) / series.step)
        .some(status => status === MARKET_STATUS.missing || status === MARKET_STATUS.invalid) || false;
      continue;
    }
    marketProgress = `${series.label} · UTC ${new Date(day).toISOString().slice(0, 10)} · ${step + 1}/${count}日`;
    marketChanged();
    for (const window of plan) {
      signal.throwIfAborted();
      await marketCheckSpace();
      const observations = await marketFetch(series, window.start, window.end, signal);
      signal.throwIfAborted();
      await marketApplyWindow(series, day, window.start, window.end, observations, MARKET_STATUS.missing);
      windows++;
      // One request at a time, with margin below the sources' request limits.
      await marketWait(300, signal);
    }
    const updated = await marketRead('days', [series.id, day]);
    gaps ||= updated.status.subarray((left - day) / series.step, (right - day) / series.step)
      .some(status => status === MARKET_STATUS.missing || status === MARKET_STATUS.invalid);
  }
  return { gaps, windows };
}

function marketBackoff(error, failures, now) {
  const minute = error.code === 'rate-limit' ? 15 : error.code === 'denied' ? 60 : 5;
  return Math.max(now + Math.min(6 * 60, minute * 2 ** Math.min(failures - 1, 8)) * MARKET_MINUTE, error.retryAt || 0);
}

async function marketSync({ reason = 'manual', range = null } = {}) {
  if (marketSyncController || marketUtilityBusy) return;
  const controller = new AbortController();
  marketSyncController = controller;
  marketSyncResult = '';
  marketChanged();
  let handledStart = null;
  try {
    await marketExclusive(async () => {
      try {
        const now = Date.now();
        const settings = await marketSetting('sync') || {};
        marketOffset = (await marketSetting('offset')) ?? 540;
        const tradeStart = marketTradeStart(load(), marketOffset);
        const extension = tradeStart !== null && (settings.start == null || tradeStart < settings.start);
        if (settings.paused && reason !== 'manual') return;
        if (reason === 'resume' && !extension && !settings.range &&
            (now - (settings.lastSuccess || 0) < MARKET_RESUME_DELAY || now - (settings.lastAttempt || 0) < 15 * MARKET_MINUTE)) return;
        const from = tradeStart === null ? settings.start ?? null : Math.min(settings.start ?? tradeStart, tradeStart);
        handledStart = from;
        marketObservedStart = tradeStart;
        const explicit = range || settings.range || null;
        if (from === null && !explicit) {
          marketSyncResult = 'BTCトレードの登録待ち';
          return;
        }
        const target = explicit || { from, to: now };
        const updated = { ...settings, start: from, range: explicit, paused: false, lastAttempt: now };
        await marketSetting('sync', updated);
        const statuses = new Map(await Promise.all(MARKET_SYNC_ORDER.map(async id => [id, await marketSetting(id) || {}])));
        const blockedHosts = new Map();
        for (const [id, status] of statuses) {
          const host = new URL(MARKET_SERIES[id].url).host;
          if (status.retryAt > now && ['rate-limit', 'denied', 'network'].includes(status.code) &&
              status.retryAt > (blockedHosts.get(host)?.retryAt || 0)) blockedHosts.set(host, status);
        }
        let complete = true;
        let apiFailure = false;
        for (const id of MARKET_SYNC_ORDER) {
          controller.signal.throwIfAborted();
          const series = MARKET_SERIES[id];
          const host = new URL(series.url).host;
          const previous = statuses.get(id);
          const status = { ...previous, attempted: now, requested: marketMergeRanges([...(previous.requested || []), [
            Math.ceil(target.from / series.step) * series.step,
            Math.min(marketEnd(series, now), marketFloor(target.to, series.step)),
          ]]) };
          await marketSetting(id, status);
          if (id === 'binance-oi') {
            status.expiredRanges = marketMergeRanges([...(status.expiredRanges || []), [
              Math.ceil(target.from / series.step) * series.step,
              Math.min(marketFloor(target.to, series.step), marketEnd(series, now), marketOiRetentionStart(now)),
            ]]);
            await marketSetting(id, status);
          }
          const sharedBackoff = blockedHosts.get(host);
          if (sharedBackoff || previous.retryAt > now) {
            complete = false;
            apiFailure = true;
            if (sharedBackoff && !(previous.retryAt > now)) await marketSetting(id, { ...status, code: sharedBackoff.code,
              retryAt: sharedBackoff.retryAt, message: '同じ配信元の再試行待ち' });
            continue;
          }
          try {
            const result = await marketSyncSeries(series, target.from, target.to, {
              now, force: Boolean(range) && reason === 'manual',
            }, controller.signal, previous);
            complete &&= !result.gaps;
            await marketSetting(id, { ...status, code: result.gaps ? 'partial' : 'success',
              message: result.gaps ? '未提供または不正なデータがある区間を記録しました' : '',
              lastSuccess: result.gaps ? previous.lastSuccess : Date.now(), retryAt: 0, failures: 0 });
          } catch (error) {
            if (controller.signal.aborted) throw error;
            const monitored = error instanceof MarketDataError ? error : new MarketDataError(
              error.name === 'QuotaExceededError' ? 'quota' : 'storage', error.message);
            const failures = (previous.failures || 0) + 1;
            const failure = { ...status, code: monitored.code, message: monitored.message, failures,
              retryAt: ['quota', 'storage', 'offline'].includes(monitored.code) ? 0 : marketBackoff(monitored, failures, Date.now()) };
            await marketSetting(id, failure).catch(() => {});
            complete = false;
            apiFailure = true;
            if (['quota', 'storage', 'offline'].includes(monitored.code)) throw monitored;
            if (['rate-limit', 'denied', 'network'].includes(monitored.code)) blockedHosts.set(host, failure);
          }
        }
        await marketSetting('sync', { ...updated, range: apiFailure ? explicit : null,
          lastSuccess: complete ? Date.now() : updated.lastSuccess });
        marketSyncResult = complete ? '同期完了' : '一部未取得・欠損があります';
      } finally {
        if (controller.signal.aborted) {
          const current = await marketSetting('sync') || {};
          await marketSetting('sync', { ...current, paused: true });
        }
      }
    }, () => { marketSyncResult = '別タブで市場データを処理中です'; });
  } catch (error) {
    marketSyncResult = controller.signal.aborted ? '中断しました。保存済み分は保持しています' : (error.message || '同期に失敗しました');
  } finally {
    marketSyncController = null;
    marketProgress = '';
    const queued = marketQueuedStart;
    marketQueuedStart = null;
    marketChanged();
    if (queued !== null && (handledStart === null || queued < handledStart) && !controller.signal.aborted) {
      setTimeout(() => void marketSync({ reason: 'trade' }), 0);
    }
  }
}

function marketObserveTrades() {
  if (!marketTracking) return;
  const start = marketTradeStart(load(), marketOffset);
  const previous = marketObservedStart;
  marketObservedStart = start;
  if (start === null || (previous !== null && start >= previous)) return;
  if (marketSyncController) marketQueuedStart = Math.min(marketQueuedStart ?? start, start);
  else setTimeout(() => void marketSync({ reason: 'trade' }), 0);
}

function marketStartTracking() {
  marketTracking = true;
  void marketSync({ reason: 'startup' });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void marketSync({ reason: 'resume' });
  });
}
