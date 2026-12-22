// Shared by the PWA and the private monitor. Input and output contain only metadata.
const MONITOR_DAY = 86_400_000;
const MONITOR_OI_STEP = 300_000;
const MONITOR_RETENTION = 30 * MONITOR_DAY;
const MONITOR_STALE = 7 * MONITOR_DAY;
const MONITOR_SERIES = ['grvt-trade', 'grvt-mark', 'binance-spot', 'binance-futures', 'binance-oi'];
const MONITOR_STATUS = ['idle', 'range', 'tracking', 'partial', 'failed'];
const MONITOR_LEVEL = { 0: '通常', 14: '注意', 25: '警告', 28: '最終警告', 30: '取得可能期間超過' };
const MONITOR_FIELDS = ['version', 'at', 'latest', 'oldest', 'expired', 'status', 'enabled'];
const MONITOR_NORMAL = ['tracking', 'partial', 'failed'];
const MONITOR_WINDOW_SLOTS = MONITOR_RETENTION / MONITOR_OI_STEP;
const MONITOR_BITMAP_LENGTH = MONITOR_WINDOW_SLOTS / 4;

function monitorMode(status) {
  return MONITOR_NORMAL.includes(status) ? 'normal' : status;
}

function monitorWindow(at) {
  return [Math.max(0, Math.ceil((at - MONITOR_RETENTION) / MONITOR_OI_STEP) * MONITOR_OI_STEP),
    Math.floor(at / MONITOR_OI_STEP) * MONITOR_OI_STEP];
}

// A bit per missing five-minute OI slot, covering at most 30 days. The
// bounded hex encoding preserves disjoint gaps without sending price data.
function monitorEncodeGaps(spans, at) {
  const [start, end] = monitorWindow(at);
  const digits = new Uint8Array(MONITOR_BITMAP_LENGTH);
  for (const [from, to] of spans) {
    for (let time = Math.max(from, start); time < Math.min(to, end); time += MONITOR_OI_STEP) {
      const slot = (time - start) / MONITOR_OI_STEP;
      digits[Math.floor(slot / 4)] |= 1 << (slot % 4);
    }
  }
  return Array.from(digits, digit => digit.toString(16)).join('').replace(/0+$/, '');
}

function monitorDecodeGaps(bits, at) {
  const [start, end] = monitorWindow(at);
  const spans = [];
  for (let index = 0; index < bits.length; index++) {
    const digit = parseInt(bits[index], 16);
    for (let bit = 0; bit < 4; bit++) {
      const time = start + (index * 4 + bit) * MONITOR_OI_STEP;
      if (!(digit & (1 << bit))) continue;
      if (time >= end) throw new Error('監視データの未取得区間が不正です');
      const last = spans.at(-1);
      if (last?.[1] === time) last[1] += MONITOR_OI_STEP;
      else spans.push([time, time + MONITOR_OI_STEP]);
    }
  }
  return spans;
}

function validateMonitorSnapshot(value, now) {
  const legacy = value?.version === 1;
  const fields = legacy ? MONITOR_FIELDS : MONITOR_FIELDS.map(key => key === 'oldest' ? 'missing' : key);
  const validTime = (time, boundary) => time === null || (Number.isSafeInteger(time) &&
    time >= 0 && time <= value.at && time % boundary === 0);
  if (!value || ![1, 2].includes(value.version) || Object.keys(value).length !== fields.length ||
      !fields.every(key => Object.hasOwn(value, key)) ||
      !Number.isSafeInteger(value.at) || value.at <= 0 || value.at > now + MONITOR_OI_STEP ||
      !Array.isArray(value.latest) || value.latest.length !== MONITOR_SERIES.length ||
      !Array.from(value.latest).every((time, i) => validTime(time, i === 4 ? MONITOR_OI_STEP : 60_000)) ||
      !MONITOR_STATUS.includes(value.status) || typeof value.enabled !== 'boolean') {
    throw new Error('監視データの形式が不正です');
  }
  if (legacy) {
    if (!validTime(value.oldest, MONITOR_OI_STEP) ||
        (value.oldest !== null && value.oldest < value.at - MONITOR_RETENTION - MONITOR_OI_STEP) ||
        typeof value.expired !== 'boolean') throw new Error('旧監視データが不正です');
  } else {
    const [windowStart] = monitorWindow(value.at);
    if (typeof value.missing !== 'string' || value.missing.length > MONITOR_BITMAP_LENGTH || /[^0-9a-f]/.test(value.missing) ||
        (value.expired !== null && (!Array.isArray(value.expired) || value.expired.length !== 2 ||
          !value.expired.every(time => time !== null && validTime(time, MONITOR_OI_STEP)) ||
          value.expired[0] >= value.expired[1] || value.expired[1] > windowStart))) {
      throw new Error('監視データの未取得区間が不正です');
    }
    monitorDecodeGaps(value.missing, value.at);
  }
  return value;
}

function monitorIntervals(snapshot) {
  const legacy = snapshot.version === 1;
  const normal = monitorMode(snapshot.status) === 'normal';
  const spans = legacy ? (snapshot.oldest === null ? [] : [[snapshot.oldest, snapshot.oldest + MONITOR_OI_STEP]])
    : monitorDecodeGaps(snapshot.missing, snapshot.at);
  if (!legacy && snapshot.expired) spans.unshift(snapshot.expired);
  const latest = snapshot.latest[4];
  let projected = null;
  if (normal && !legacy) projected = monitorWindow(snapshot.at)[1];
  if (normal && legacy && latest !== null && (snapshot.oldest === null || latest + MONITOR_OI_STEP > snapshot.oldest)) {
    projected = latest + MONITOR_OI_STEP;
  }
  if (projected !== null) spans.push([projected, Infinity]);
  const intervals = [];
  for (const [start, end] of spans.sort((a, b) => a[0] - b[0])) {
    const last = intervals.at(-1);
    if (last && start <= last.end) last.end = Math.max(last.end, end);
    else intervals.push({ start, end });
  }
  return { intervals, projected };
}

function monitorRisk(snapshot, now) {
  const { intervals, projected } = monitorIntervals(snapshot);
  const end = Math.floor(now / MONITOR_OI_STEP) * MONITOR_OI_STEP;
  const afterExpiry = (Math.floor((now - MONITOR_RETENTION) / MONITOR_OI_STEP) + 1) * MONITOR_OI_STEP;
  const oldest = intervals.map(item => ({ start: Math.max(item.start, afterExpiry),
    end:item.end })).find(item => item.start < Math.min(item.end, end));
  const expired = intervals.filter(item => item.start < Math.min(afterExpiry, end));
  const age = oldest ? Math.floor((now - oldest.start) / MONITOR_DAY) : 0;
  const level = age >= 28 ? 28 : age >= 25 ? 25 : age >= 14 ? 14 : 0;
  return { oldest, expired, level, projected,
    insufficient: snapshot.status !== 'idle' && projected === null && !oldest &&
      (snapshot.latest[4] === null || (snapshot.version === 1 && monitorMode(snapshot.status) === 'normal')),
    remaining: oldest ? Math.ceil((oldest.start + MONITOR_RETENTION - now) / MONITOR_DAY) : null,
    stale: now - snapshot.at >= MONITOR_STALE };
}

function monitorTokyoDay(now) {
  return new Date(now + 9 * 3_600_000).toISOString().slice(0, 10);
}

function monitorDecide(snapshot, previous, now, pendingExpiry) {
  const state = { ...previous };
  const messages = [];
  const keys = [];
  let expiry = pendingExpiry;
  if (!snapshot.enabled) return { state, messages, keys };
  const risk = monitorRisk(snapshot, now);
  const today = monitorTokyoDay(now);
  const time = value => new Date(value).toISOString();
  const baseline = state.baselineThrough ?? (snapshot.version === 2 ? snapshot.expired?.[1] ?? 0 : 0);
  state.baselineThrough = baseline;
  const undelivered = { ...state };
  const expiredThrough = Math.max(state.expiredThrough ?? -1, expiry?.last ?? -1);
  for (const item of risk.expired) {
    const start = Math.max(item.start, baseline);
    if (start >= item.end || start + MONITOR_RETENTION > now || start <= expiredThrough) continue;
    const previouslyNotified = expiredThrough >= item.start && expiredThrough < item.end;
    if (previouslyNotified) continue;
    expiry = { first:expiry?.first ?? start, last:start, count:(expiry?.count ?? 0) + 1,
      projected:expiry?.projected ?? (risk.projected !== null && start >= risk.projected) };
  }
  if (expiry) {
    const { first, last, count } = expiry;
    const range = count > 1 ? ` · ${count}区間（最新の未取得開始 ${time(last)}）` : '';
    messages.push(`Binance先物OI · 取得可能期間超過${range} · 未取得開始 ${time(first)} · 未取得 ${Math.floor((now-first)/MONITOR_DAY)}日 · 残り0日 · 提供期限 ${time(first + MONITOR_RETENTION)}${expiry.projected ? '（最終報告からの推定）' : ''}`);
    keys.push(`expired:${first}:${last}`);
    state.expiredThrough = Math.max(state.expiredThrough ?? -1, last);
  }
  if (!risk.insufficient) undelivered.insufficient = false;
  if (risk.insufficient && !state.insufficient) {
    keys.push('insufficient');
    messages.push('Binance先物OI · 監視情報不足 · 最終取得日時または未取得区間を確認できません。アプリを開いて監視情報を更新してください。');
  }
  state.insufficient = risk.insufficient;
  if (!risk.level || risk.level < (state.level || 0)) state.level = undelivered.level = 0;
  if (risk.level && (risk.level > (state.level || 0) || (risk.level === 28 && state.day !== today))) {
    messages.push(`Binance先物OI · ${MONITOR_LEVEL[risk.level]} · 未取得開始 ${time(risk.oldest.start)} · 未取得 ${Math.floor((now-risk.oldest.start)/MONITOR_DAY)}日 · 残り ${risk.remaining}日 · 提供期限 ${time(risk.oldest.start + MONITOR_RETENTION)}${risk.projected !== null && risk.oldest.start >= risk.projected ? '（最終報告からの推定）' : ''}`);
    keys.push(risk.level === 28 ? `warning:28:${today}` : `warning:${risk.level}:${risk.oldest.start}`);
    state.level = risk.level;
    state.day = today;
  }
  if (risk.stale && state.staleFor !== snapshot.at) {
    messages.push(`監視情報が7日以上更新されていません · 最終報告 ${time(snapshot.at)} · アプリを開き反映状態を確認してください`);
    keys.push(`stale:${snapshot.at}`);
    state.staleFor = snapshot.at;
  }
  return { state, messages, keys, expiry, undelivered };
}

function monitorAccept(current, incoming, now) {
  validateMonitorSnapshot(incoming, now);
  if (current.snapshot && current.snapshot.at >= incoming.at) return current;
  const alerted = { ...current.alerted };
  const risk = monitorRisk(incoming, incoming.at);
  if (!incoming.enabled || !risk.level || risk.level < (alerted.level || 0)) alerted.level = 0;
  if (incoming.enabled && (!current.snapshot?.enabled || current.snapshot.version !== incoming.version)) {
    alerted.baselineThrough = incoming.version === 2 ? incoming.expired?.[1] ?? 0 : 0;
  }
  if (!risk.insufficient) alerted.insufficient = false;
  return { snapshot: incoming, alerted };
}

if (typeof module !== 'undefined') module.exports = {
  MONITOR_DAY, MONITOR_SERIES, monitorEncodeGaps, monitorMode, validateMonitorSnapshot, monitorRisk, monitorDecide, monitorAccept,
};
