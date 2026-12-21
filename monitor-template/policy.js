// Shared by the PWA and the private monitor. Input and output contain only metadata.
const MONITOR_DAY = 86_400_000;
const MONITOR_OI_STEP = 300_000;
const MONITOR_RETENTION = 30 * MONITOR_DAY;
const MONITOR_STALE = 7 * MONITOR_DAY;
const MONITOR_SERIES = ['grvt-trade', 'grvt-mark', 'binance-spot', 'binance-futures', 'binance-oi'];
const MONITOR_STATUS = ['idle', 'range', 'tracking', 'partial', 'failed'];
const MONITOR_LEVEL = { 0: '通常', 14: '注意', 25: '警告', 28: '最終警告', 30: '取得可能期間超過' };
const MONITOR_FIELDS = ['version', 'at', 'latest', 'oldest', 'expired', 'status', 'enabled'];

function validateMonitorSnapshot(value, now) {
  const validTime = (time, boundary) => time === null || (Number.isSafeInteger(time) &&
    time >= 0 && time <= value.at && time % boundary === 0);
  if (!value || Object.keys(value).length !== MONITOR_FIELDS.length ||
      !MONITOR_FIELDS.every(key => Object.hasOwn(value, key)) || value.version !== 1 ||
      !Number.isSafeInteger(value.at) || value.at <= 0 || value.at > now + MONITOR_OI_STEP ||
      !Array.isArray(value.latest) || value.latest.length !== MONITOR_SERIES.length ||
      !Array.from(value.latest).every((time, i) => validTime(time, i === 4 ? MONITOR_OI_STEP : 60_000)) ||
      !validTime(value.oldest, MONITOR_OI_STEP) ||
      (value.oldest !== null && value.oldest < value.at - MONITOR_RETENTION - MONITOR_OI_STEP) ||
      !MONITOR_STATUS.includes(value.status) || typeof value.expired !== 'boolean' || typeof value.enabled !== 'boolean') {
    throw new Error('監視データの形式が不正です');
  }
  return value;
}

function monitorRisk(snapshot, now) {
  const candidates = [];
  if (snapshot.oldest !== null) candidates.push({ start: snapshot.oldest, projected: false });
  const latest = snapshot.latest[4];
  if (latest !== null && ['tracking', 'partial', 'failed'].includes(snapshot.status) &&
      latest + MONITOR_OI_STEP < Math.floor(now / MONITOR_OI_STEP) * MONITOR_OI_STEP &&
      (snapshot.oldest === null || latest + MONITOR_OI_STEP > snapshot.oldest)) {
    candidates.push({ start: latest + MONITOR_OI_STEP, projected: true });
  }
  candidates.sort((a, b) => a.start - b.start);
  const oldest = candidates.find(item => now - item.start < MONITOR_RETENTION);
  const expired = candidates.filter(item => now - item.start >= MONITOR_RETENTION);
  const age = oldest ? Math.floor((now - oldest.start) / MONITOR_DAY) : 0;
  const level = age >= 28 ? 28 : age >= 25 ? 25 : age >= 14 ? 14 : 0;
  return { oldest, expired, level, remaining: oldest ? Math.ceil((oldest.start + MONITOR_RETENTION - now) / MONITOR_DAY) : null,
    stale: now - snapshot.at >= MONITOR_STALE };
}

function monitorTokyoDay(now) {
  return new Date(now + 9 * 3_600_000).toISOString().slice(0, 10);
}

function monitorDecide(snapshot, previous, now) {
  const state = { ...previous };
  const messages = [];
  if (!snapshot.enabled) return { state, messages };
  const risk = monitorRisk(snapshot, now);
  const today = monitorTokyoDay(now);
  const time = value => new Date(value).toISOString();
  const expired = risk.expired.filter(item => item.start > (state.expiredThrough ?? -1));
  if (expired.length) {
    for (const item of expired) {
      messages.push(`Binance先物OI · 取得可能期間超過 · 未取得開始 ${time(item.start)} · 残り0日 · 提供期限 ${time(item.start + MONITOR_RETENTION)}${item.projected ? '（最終報告からの推定）' : ''}`);
      state.expiredThrough = item.start;
    }
    state.expiredFlag = true;
  } else if (snapshot.expired && !state.expiredFlag) {
    messages.push('Binance先物OI · 取得可能期間超過 · 残り0日 · 最新の端末報告に提供範囲外の欠損あり');
    state.expiredFlag = true;
  } else if (!snapshot.expired && !risk.expired.length) state.expiredFlag = false;
  if (!risk.level || risk.level < (state.level || 0)) state.level = 0;
  if (risk.level && (risk.level > (state.level || 0) || (risk.level === 28 && state.day !== today))) {
    messages.push(`Binance先物OI · ${MONITOR_LEVEL[risk.level]} · 未取得開始 ${time(risk.oldest.start)} · 残り ${risk.remaining}日 · 提供期限 ${time(risk.oldest.start + MONITOR_RETENTION)}${risk.oldest.projected ? '（最終報告からの推定）' : ''}`);
    state.level = risk.level;
    state.day = today;
  }
  if (risk.stale && state.staleFor !== snapshot.at) {
    messages.push(`監視情報が7日以上更新されていません · 最終報告 ${time(snapshot.at)} · アプリを開き反映状態を確認してください`);
    state.staleFor = snapshot.at;
  }
  return { state, messages };
}

function monitorAccept(current, incoming, now) {
  validateMonitorSnapshot(incoming, now);
  if (current.snapshot && current.snapshot.at >= incoming.at) return current;
  const alerted = { ...current.alerted };
  const risk = monitorRisk(incoming, incoming.at);
  if (!incoming.enabled || !risk.level || risk.level < (alerted.level || 0)) alerted.level = 0;
  if (!incoming.expired && !risk.expired.length) alerted.expiredFlag = false;
  return { snapshot: incoming, alerted };
}

if (typeof module !== 'undefined') module.exports = {
  MONITOR_DAY, MONITOR_SERIES, validateMonitorSnapshot, monitorRisk, monitorDecide, monitorAccept,
};
