// Derived state only: this module never writes to trades, IndexedDB or caches.
function hasTradeEventHistory(trade) {
  return trade.events !== undefined && !(Array.isArray(trade.events) && trade.events.length === 0);
}

function eventStateSum(values) {
  let sum = 0, correction = 0;
  for (const value of values) {
    const next = sum + value;
    correction += Math.abs(sum) >= Math.abs(value) ? (sum - next) + value : (value - next) + sum;
    sum = next;
  }
  return sum + correction;
}

function calculateEventTradeState(events, includeTimeline = false) {
  const state = { source: 'events', isValid: true, issues: [],
    totalEntryQuantity: 0, averageEntryPrice: null, averageEntryFillPrice: null, closedQuantity: 0,
    rawRemainingQuantity: 0, remainingQuantity: 0, realizedPnl: 0,
    status: 'Closed', lastExitDatetime: null, lastExitPrice: null,
    addEntryCount: 0, partialTpCount: 0, partialSlCount: 0,
    realizedPnlEventCount: 0, missingRealizedPnlCount: 0, epsilon: 0 };
  if (includeTimeline) state.positionTimeline = [];
  try {
    if (!Array.isArray(events)) throw new Error('売買イベント履歴は配列で指定してください。');
    validateTradeEvents(events);
  } catch (error) {
    return { ...state, isValid: false, status: 'Invalid', totalEntryQuantity: null,
      closedQuantity: null, rawRemainingQuantity: null, remainingQuantity: null,
      realizedPnl: null, issues: [{ code: 'INVALID_EVENTS', message: error.message }] };
  }
  // Explicit input-index tie break: same-time events retain their stored order.
  const ordered = events.map((event, index) => ({ event, index }))
    .sort((a, b) => tradeEventTimeKey(a.event.datetime).localeCompare(tradeEventTimeKey(b.event.datetime)) || a.index - b.index);
  const entries = [], exits = [], profits = [], quantities = [];
  let remainingQuantity = 0;
  for (const { event, index } of ordered) {
    const entry = event.type === 'Entry' || event.type === 'Add Entry';
    const before = eventStateSum(quantities);
    quantities.push(entry ? event.quantity : -event.quantity);
    const scale = eventStateSum([...entries, ...exits, event].map(e => e.quantity));
    const epsilon = Number.EPSILON * 32 * scale;
    if (entry) {
      const carried = Math.max(0, remainingQuantity);
      const size = eventStateSum([carried, event.quantity]);
      state.averageEntryPrice = carried === 0 ? event.price : eventStateSum([
        state.averageEntryPrice * (carried / size), event.price * (event.quantity / size),
      ]);
      entries.push(event);
      if (event.type === 'Add Entry') state.addEntryCount++;
    } else {
      exits.push(event);
      if (event.type === 'Partial TP') state.partialTpCount++;
      if (event.type === 'Partial SL') state.partialSlCount++;
      if (event.realizedPnl == null) state.missingRealizedPnlCount++;
      else { profits.push(event.realizedPnl); state.realizedPnlEventCount++; }
      state.lastExitDatetime = event.datetime;
      state.lastExitPrice = event.price;
      if (event.type === 'Final Exit' && Math.abs(before - event.quantity) > epsilon) {
        state.issues.push({ code: 'FINAL_EXIT_QUANTITY_MISMATCH', eventId: event.id, index,
          expectedQuantity: before, actualQuantity: event.quantity });
      }
    }
    const remaining = eventStateSum(quantities);
    remainingQuantity = Math.abs(remaining) <= epsilon ? 0 : remaining;
    if (includeTimeline) state.positionTimeline.push({ datetime: event.datetime,
      averageEntryPrice: state.averageEntryPrice, remainingQuantity });
    if (remaining < -epsilon) state.issues.push({ code: 'EXIT_EXCEEDS_ENTRY',
      eventId: event.id, index, remainingQuantity: remaining });
  }
  state.totalEntryQuantity = eventStateSum(entries.map(e => e.quantity));
  state.closedQuantity = eventStateSum(exits.map(e => e.quantity));
  // The price of all entry fills remains the basis of historical investment and planned risk.
  state.averageEntryFillPrice = state.totalEntryQuantity > 0
    ? eventStateSum(entries.map(e => e.price * (e.quantity / state.totalEntryQuantity))) : null;
  state.realizedPnl = eventStateSum(profits);
  state.rawRemainingQuantity = eventStateSum(quantities);
  state.epsilon = Number.EPSILON * 32 * eventStateSum([...entries, ...exits].map(e => e.quantity));
  const numeric = [state.totalEntryQuantity, state.closedQuantity, state.realizedPnl,
    state.rawRemainingQuantity, state.epsilon];
  if (state.averageEntryPrice !== null) numeric.push(state.averageEntryPrice);
  if (state.averageEntryFillPrice !== null) numeric.push(state.averageEntryFillPrice);
  if (!numeric.every(Number.isFinite)) {
    state.issues.push({ code: 'NUMERIC_OVERFLOW' });
  }
  state.isValid = state.issues.length === 0;
  // A real deficit is preserved. Only floating-point residuals become zero.
  state.remainingQuantity = Number.isFinite(state.epsilon) && Math.abs(state.rawRemainingQuantity) <= state.epsilon
    ? 0 : state.rawRemainingQuantity;
  state.status = !state.isValid ? 'Invalid' : state.remainingQuantity > 0 ? 'Open' : 'Closed';
  return state;
}

// Read-only baseline. It is never added to the persisted events array.
function getLegacyEntryBaseline(trade) {
  let price, quantity, datetime, source;
  if (isCryptoTrade(trade)) {
    const c = trade.cryptoJournal;
    price = c.entryPrice; quantity = c.positionSize; datetime = c.entryAt; source = 'cryptoJournal';
  } else if (trade.entryPrice !== undefined && trade.quantity !== undefined) {
    price = Number(trade.entryPrice); quantity = Number(trade.quantity);
    datetime = trade.entryAt || (trade.date ? trade.date + 'T00:00' : null); source = 'legacy';
  } else {
    if (!Array.isArray(trade.legs) || trade.legs.some(leg => !leg || !validCryptoDateTime(leg.date))) return null;
    const legs = trade.legs
      .map((leg, index) => ({ leg, index })).sort((a, b) => a.leg.date.localeCompare(b.leg.date) || a.index - b.index);
    if (!legs.length) return null;
    const action = legs[0].leg.action;
    if (!['buy', 'sell'].includes(action)) return null;
    const opening = [];
    for (const { leg } of legs) {
      if (leg.action !== action) break;
      if (!(Number.isFinite(Number(leg.price)) && Number(leg.price) > 0 && Number.isFinite(Number(leg.quantity)) && Number(leg.quantity) > 0)) return null;
      opening.push(leg);
    }
    quantity = eventStateSum(opening.map(leg => Number(leg.quantity)));
    price = eventStateSum(opening.map(leg => Number(leg.price) * (Number(leg.quantity) / quantity)));
    datetime = legs[0].leg.date; source = 'openingLegs';
  }
  if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(quantity) || quantity <= 0 || !validCryptoDateTime(datetime)) return null;
  return { price, quantity, datetime, source };
}

// Read-only position calculation; no values are copied back to legacy fields.
function getTradeState(trade, includeTimeline = false) {
  if (trade.historyMode === 'summary') return resolveSummaryTradeState(trade);
  if (hasTradeEventHistory(trade)) {
    const state = calculateEventTradeState(trade.events, includeTimeline);
    if (state.issues.some(issue => issue.code === 'INVALID_EVENTS') || trade.events.some(event => event.type === 'Entry')) return state;
    const baseline = getLegacyEntryBaseline(trade);
    if (!baseline) return state;
    let id = '__legacy_entry_baseline__';
    while (trade.events.some(event => event.id === id)) id += '_';
    const synthetic = { id, type: 'Entry', ...baseline, realizedPnl: null, reason: '', memo: '' };
    const derived = calculateEventTradeState([synthetic, ...trade.events], includeTimeline);
    // Issue indices refer to persisted history, excluding the virtual baseline.
    for (const issue of derived.issues) if (typeof issue.index === 'number') issue.index--;
    return { ...derived, baselineUsed: true, baseline };
  }
  const crypto = isCryptoTrade(trade) ? trade.cryptoJournal : null;
  const summary = crypto ? null : getTradeSummary(trade);
  const totalEntryQuantity = getEntryQty(trade), remainingQuantity = getOpenQty(trade);
  const sells = (trade.legs || []).filter(leg => leg.action === 'sell');
  const legacyEntryPrice = Number.parseFloat(trade.entryPrice);
  const legacyExitPrice = Number.parseFloat(trade.exitPrice);
  return { source: 'legacy', isValid: true, issues: [],
    totalEntryQuantity, averageEntryPrice: crypto ? crypto.entryPrice : summary.avgEntry ??
      (Number.isFinite(legacyEntryPrice) ? legacyEntryPrice : null),
    closedQuantity: totalEntryQuantity - remainingQuantity, remainingQuantity,
    rawRemainingQuantity: remainingQuantity, realizedPnl: crypto ? (cryptoRealizationDate(trade) ? crypto.realizedPnl : 0) : getPnl(trade),
    status: remainingQuantity > 0 ? 'Open' : 'Closed',
    lastExitDatetime: crypto ? crypto.exitAt || null : summary.exitTime ?? trade.exitAt ?? trade.date ?? null,
    lastExitPrice: crypto ? null : sells.length ? Number(sells[sells.length - 1].price) :
      Number.isFinite(legacyExitPrice) ? legacyExitPrice : null,
    addEntryCount: null, partialTpCount: null, partialSlCount: null,
    realizedPnlEventCount: null, missingRealizedPnlCount: null, epsilon: 0 };
}

// Summary and event states never fall back to stale Entry/Exit fields, even when invalid.
function hasResolvedTradeState(trade) {
  return (trade.historyMode !== undefined && trade.historyMode !== 'full') || trade.finalSummary !== undefined || hasTradeEventHistory(trade);
}
function validateTradeSummary(trade) {
  if (trade.historyMode === undefined && trade.finalSummary === undefined) return;
  if (trade.historyMode === 'full' && trade.finalSummary === undefined) return;
  const s = trade.finalSummary;
  if (trade.historyMode !== 'summary' || !s || typeof s !== 'object' || Array.isArray(s) ||
      !validTradeEventDateTime(s.datetime) || !Number.isFinite(s.realizedPnl) ||
      !['Win', 'Loss', 'BE'].includes(s.result) ||
      !(s.price === null || (Number.isFinite(s.price) && s.price > 0)) || typeof s.rawText !== 'string') {
    throw new Error('Final Summaryの日時・登録損益・結果・原文を確認してください。');
  }
}
function resolveSummaryTradeState(trade) {
  const state = { source: 'summary', historyMode: 'summary', isValid: true, issues: [],
    status: 'Closed', totalEntryQuantity: null, averageEntryPrice: null, closedQuantity: null,
    remainingQuantity: 0, rawRemainingQuantity: 0, realizedPnl: null, result: '',
    lastExitDatetime: null, lastExitPrice: null, addEntryCount: null, partialTpCount: null,
    partialSlCount: null, realizedPnlEventCount: null, missingRealizedPnlCount: null, epsilon: 0 };
  try { validateTradeSummary(trade); }
  catch (error) { return { ...state, isValid: false, status: 'Invalid', remainingQuantity: null,
    issues: [{ code: 'INVALID_SUMMARY', message: error.message }] }; }
  const s = trade.finalSummary;
  return { ...state, realizedPnl: s.realizedPnl, result: s.result,
    lastExitDatetime: s.datetime, lastExitPrice: s.price };
}
function getResolvedTradeState(trade, includeTimeline = false) {
  try { validateTradeSummary(trade); }
  catch (error) { return { source: 'invalid', isValid: false, status: 'Invalid', issues: [{ code: 'INVALID_SUMMARY', message: error.message }],
    totalEntryQuantity: null, averageEntryPrice: null, closedQuantity: null, remainingQuantity: null,
    realizedPnl: null, lastExitDatetime: null, lastExitPrice: null, result: '', epsilon: 0 }; }
  const s = resolveTradeFinancials(trade,getTradeState(trade, includeTimeline));
  const result = s.isValid && s.status === 'Closed' && !hasIncompleteTradePnl(s) && Number.isFinite(s.realizedPnl)
    ? s.realizedPnl > 0 ? 'Win' : s.realizedPnl < 0 ? 'Loss' : 'BE' : '';
  return { ...s, historyMode: s.source === 'summary' ? 'summary' : s.source === 'events' ? 'full' : 'legacy', result };
}
function hasIncompleteTradePnl(state) {
  return state.pnlCoverage === 'partial' || state.pnlCoverage === 'none';
}

function tradePnlDisplay(state, amount, format) {
  if (state.pnlCoverage === 'none') return '未確定';
  if (amount == null) return '—';
  return format(amount) + (state.pnlCoverage === 'partial' ? '（登録済み分）' : '');
}

function getIncompleteTradePnlDates(trade, state = getResolvedTradeState(trade)) {
  if (!state.isValid || !hasIncompleteTradePnl(state)) return [];
  if (state.source === 'legacy') return [state.lastExitDatetime.split('T')[0]];
  return trade.events.filter(event => ['Partial TP', 'Partial SL', 'Final Exit'].includes(event.type))
    .map(event => event.datetime.split('T')[0]);
}

function getResolvedRealizations(trade) {
  const s = getResolvedTradeState(trade);
  if (!s.isValid) return {};
  if (s.source === 'summary') return { [s.lastExitDatetime.split('T')[0]]: s.realizedPnl };
  const gross = getGrossRealizationsByDate(trade, s);
  if (s.accountingBasis !== 'net') return gross;
  const fees = getFeeRealizationsByDate(trade, s);
  return Object.fromEntries([...new Set([...Object.keys(gross), ...Object.keys(fees).filter(date => fees[date] !== 0)])]
    .map(date => [date, (gross[date] ?? 0) - (fees[date] ?? 0)]));
}
function getTradeEntryDatetime(trade) {
  const explicit = Array.isArray(trade.events) ? trade.events.filter(e=>e?.type==='Entry' && validTradeEventDateTime(e.datetime)).slice().sort((a,b)=>a.datetime.localeCompare(b.datetime))[0] : null;
  return explicit?.datetime || trade.cryptoJournal?.entryAt || getLegacyEntryBaseline(trade)?.datetime || trade.date || '';
}

function getTradeActivityDates(trade) {
  if (!hasResolvedTradeState(trade)) return isCryptoTrade(trade) ? cryptoTradeDates(trade) :
    [...new Set([trade.date, trade.exitAt?.split('T')[0], ...(trade.legs || []).map(leg => leg.date?.split('T')[0])].filter(Boolean))];
  const s = getResolvedTradeState(trade);
  return [...new Set([(getTradeEntryDatetime(trade) || trade.date || '').split('T')[0], ...(Array.isArray(trade.events) ? trade.events : []).map(event => event?.datetime?.split('T')[0]),
    s.lastExitDatetime?.split('T')[0]].filter(Boolean))];
}

// Persist only the quoted gross PnL and optional cost. Derived figures never migrate records.
function getEventFinancials(event) {
  const exit = ['Partial TP','Partial SL','Final Exit'].includes(event?.type);
  const gross = exit && Number.isFinite(event.realizedPnl) ? event.realizedPnl : null;
  const fee = validOptionalTradeFee(event?.fee) ? event?.fee ?? null : null;
  const net = gross !== null && fee !== null ? gross - fee : null;
  const rate = gross !== null && gross !== 0 && fee !== null ? fee / Math.abs(gross) * 100 : null;
  return { grossRealizedPnl:gross, fee, netRealizedPnl:Number.isFinite(net)?net:null,
    feeRate:Number.isFinite(rate)?rate:null };
}
// Use the persisted execution dates. A journal baseline is included only in the absence of an explicit Entry.
function getTradeFeeFills(trade, state) {
  const fills = Array.isArray(trade.events) ? trade.events.filter(Boolean) : [];
  if (!fills.some(event => event.type === 'Entry')) {
    const journal = isCryptoTrade(trade) ? trade.cryptoJournal : null;
    if (journal) fills.push({ datetime: journal.entryAt, fee: journal.entryFee });
    else {
      const baseline = getLegacyEntryBaseline(trade);
      if (baseline) fills.push({ ...baseline, fee: trade.type === 'stock' ? trade.legacyEntryFee : undefined });
    }
  }
  // Summary and legacy closes lack an independently recorded closing fee.
  if (state.source === 'summary' || (state.source === 'legacy' && state.status === 'Closed')) {
    fills.push({ datetime: state.lastExitDatetime });
  }
  return fills;
}

function resolveTradeFinancials(trade, state) {
  const hasGross = state.source === 'events' || (isCryptoTrade(trade) && state.source === 'legacy' && state.status === 'Open');
  let pnlCoverage = 'not-applicable';
  if (state.missingRealizedPnlCount) pnlCoverage = state.realizedPnlEventCount ? 'partial' : 'none';
  else if (state.realizedPnlEventCount || (state.status === 'Closed' && state.source !== 'events')) {
    pnlCoverage = state.source === 'legacy' && isCryptoTrade(trade) && !Number.isFinite(trade.cryptoJournal.realizedPnl)
      ? 'none' : 'complete';
  }
  const gross = pnlCoverage === 'none' ? null : state.realizedPnl;
  const fallback = { ...state, pnlCoverage, grossRealizedPnl: hasGross ? gross : null,
    totalFees: null, netRealizedPnl: null, feeCoverage: 'none',
    accountingBasis: hasGross ? 'gross' : state.source };
  if (!state.isValid || (!isCryptoTrade(trade) && state.source !== 'events')) return fallback;
  const fills = getTradeFeeFills(trade, state);
  const known = fills.map(fill => getEventFinancials(fill).fee).filter(fee => fee !== null);
  const complete = fills.length > 0 && known.length === fills.length;
  const totalFees = known.length ? eventStateSum(known) : null;
  const useNet = complete && hasGross && !state.missingRealizedPnlCount;
  const netRealizedPnl = useNet ? state.realizedPnl - totalFees : null;
  if ((totalFees !== null && !Number.isFinite(totalFees)) || (useNet && !Number.isFinite(netRealizedPnl))) {
    return { ...fallback, isValid: false, status: 'Invalid', realizedPnl: null,
      issues: [...state.issues, { code: 'NUMERIC_OVERFLOW' }] };
  }
  return { ...fallback, totalFees, netRealizedPnl, feeCoverage: complete ? 'complete' : known.length ? 'partial' : 'none',
    accountingBasis: useNet ? 'net' : fallback.accountingBasis, realizedPnl: useNet ? netRealizedPnl : gross };
}

function sumTradeAmountsByDate(items, getAmount) {
  const dates = {};
  for (const item of items) {
    const amount = getAmount(item);
    if (amount !== null && validTradeEventDateTime(item.datetime)) (dates[item.datetime.split('T')[0]] ||= []).push(amount);
  }
  return Object.fromEntries(Object.entries(dates).map(([date, values]) => [date, eventStateSum(values)]));
}

function getGrossRealizationsByDate(trade, state = getResolvedTradeState(trade)) {
  if (!state.isValid || state.source !== 'events') return {};
  return sumTradeAmountsByDate(trade.events, event => getEventFinancials(event).grossRealizedPnl);
}

function getFeeRealizationsByDate(trade, state = getResolvedTradeState(trade)) {
  if (!state.isValid || (!isCryptoTrade(trade) && state.source !== 'events')) return {};
  return sumTradeAmountsByDate(getTradeFeeFills(trade, state), fill => getEventFinancials(fill).fee);
}

const UNKNOWN_BASIS_PNL_LABEL = '登録損益（Gross・Net不明）';

function registeredUnknownPnl(state) {
  return state.isValid && state.status === 'Closed' && ['legacy','summary'].includes(state.source) &&
    !hasIncompleteTradePnl(state) && Number.isFinite(state.realizedPnl) ? state.realizedPnl : null;
}

function confirmedNetPnl(trade) {
  const state = getResolvedTradeState(trade);
  return state.isValid ? state.netRealizedPnl : null;
}

function confirmedClosedTrade(trade) {
  const state = getResolvedTradeState(trade);
  return state.isValid && state.status === 'Closed' && state.netRealizedPnl !== null;
}

function getNetPnlByDate(trade, state = getResolvedTradeState(trade)) {
  if (!state.isValid || state.netRealizedPnl === null) return {};
  const gross = getGrossRealizationsByDate(trade, state), fees = getFeeRealizationsByDate(trade,state);
  return Object.fromEntries([...new Set([...Object.keys(gross),...Object.keys(fees)])]
    .map(date=>[date,(gross[date] ?? 0) - (fees[date] ?? 0)]));
}

function netPendingReason(state) {
  if (!state.isValid) return '無効な取引履歴';
  if (state.source === 'summary') return 'Final Summaryの登録損益はGross・Net不明';
  if (state.source === 'legacy' && state.status === 'Closed') return state.pnlCoverage === 'none' ? '旧形式の登録損益が未登録' : '旧形式の登録損益はGross・Net不明';
  if (hasIncompleteTradePnl(state) && state.feeCoverage !== 'complete') return 'Gross P&L・手数料の未登録';
  if (hasIncompleteTradePnl(state)) return 'Gross P&Lの未登録';
  return '手数料の未登録';
}

function getNetPendingDates(trade, state = getResolvedTradeState(trade)) {
  return state.netRealizedPnl === null ? getTradeActivityDates(trade) : [];
}

function getPeriodFinancials(trades, start, end) {
  return getExecutionFinancials(trades, date => Boolean(date && date >= start && date <= end));
}

function getExecutionFinancials(trades, inRange) {
  const sums = { gross: [], fees: [], net: [], registered: [] };
  const coverage = Object.fromEntries(['gross','fees','net'].map(key => [key,{ known:0, missing:0, partial:0 }]));
  const pending = [];
  const include = (key, values, complete) => {
    sums[key].push(...values);
    if (complete) coverage[key].known++;
    else if (values.length) coverage[key].partial++;
    else coverage[key].missing++;
  };
  for (const trade of trades) {
    const state = getResolvedTradeState(trade);
    const activity = getTradeActivityDates(trade);
    if (!activity.some(inRange)) continue;
    const knownGross = state.isValid && state.source === 'events';
    const exits = knownGross ? trade.events.filter(fill =>
      ['Partial TP','Partial SL','Final Exit'].includes(fill.type) && inRange(fill.datetime.split('T')[0])) : [];
    const fills = state.isValid && (state.source === 'events' || isCryptoTrade(trade))
      ? getTradeFeeFills(trade, state).filter(fill => inRange(fill.datetime?.split('T')[0])) : [];
    const gross = exits.map(fill => fill.realizedPnl).filter(Number.isFinite);
    const fees = fills.map(fill => fill.fee).filter(Number.isFinite);
    const net = Object.entries(getNetPnlByDate(trade,state)).filter(([date])=>inRange(date)).map(([,value])=>value);
    // An execution-only period without exits has known zero gross for a classified history.
    const grossComplete = (knownGross || (state.isValid && isCryptoTrade(trade) && state.source==='legacy' && state.status==='Open')) &&
      gross.length === exits.length;
    include('gross', grossComplete && !gross.length ? [0] : gross, grossComplete);
    include('fees', fees, fills.length > 0 && fills.length === fees.length);
    include('net', net, net.length > 0);
    const registered = registeredUnknownPnl(state);
    if (registered !== null && inRange(state.lastExitDatetime?.split('T')[0])) sums.registered.push(registered);
    if (!net.length) pending.push({ trade, reason: netPendingReason(state) });
  }
  const sum = key => {
    const value = sums[key].length ? eventStateSum(sums[key]) : null;
    return Number.isFinite(value) ? value : null;
  };
  return {
    grossRealizedPnl: sum('gross'), totalFees: sum('fees'), netRealizedPnl: sum('net'),
    registeredPnl: sum('registered'), registeredCount:sums.registered.length, coverage, pending,
    pnlIncomplete: coverage.gross.partial + coverage.gross.missing > 0,
    hasRecordedPnl: sums.gross.length > 0, hasFeeInformation: sums.fees.length > 0,
  };
}

function journalTradeFinancialValue(state, key) {
  const value = state[key];
  if (!Number.isFinite(value)) return '未確定';
  const partial = key === 'grossRealizedPnl' && state.pnlCoverage === 'partial' ||
    key === 'totalFees' && state.feeCoverage === 'partial';
  return journalNumber(value,key==='totalFees'?'fee':'pnl') + (partial ? '（登録済み分）' : '');
}

function periodPnlLabel(amount, coverage, kind='pnl') {
  const partial = coverage.partial || coverage.missing;
  const value = Number.isFinite(amount) ? journalNumber(amount,kind) + (partial ? '（部分集計）' : '') : '未確定';
  return `${value} · 確定 ${coverage.known} / 未確定 ${coverage.missing + coverage.partial}件${coverage.partial ? '（一部登録 '+coverage.partial+'件）' : ''}`;
}

function pnlPendingDetails(pending) {
  if (!pending.length) return '';
  return `<details class="pnl-coverage"><summary>Net P&L未確定 ${pending.length}件・理由</summary><ul>${pending.map(({trade,reason})=>
    `<li>${escHtml(trade.symbol || '')} · ${escHtml(journalDateTime(getTradeEntryDatetime(trade)))} · ${escHtml(reason)}</li>`).join('')}</ul></details>`;
}

function formatFinancialNumber(value){
  if(value===null||value===undefined||!Number.isFinite(value))return '—';
  return value!==0&&Math.abs(value)<1e-10?String(value):value.toLocaleString('en-US',{useGrouping:false,maximumFractionDigits:12});
}

function formatJournalDisplayNumber(value) {
  if (!Number.isFinite(value) || Math.abs(value) < 1) return formatFinancialNumber(value);
  return value.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: Math.abs(value) >= 10000 ? 6 : 8 });
}

// Display formatting only. Callers retain the original numeric values.
function journalNumber(value, kind = 'quantity') {
  if (!Number.isFinite(value)) return '—';
  const money = kind === 'pnl' || kind === 'fee';
  const fixed = {pnl:2, fee:4, ratio:2, percent:1}[kind];
  const maximumFractionDigits = fixed ?? (kind === 'price' && Math.abs(value) >= 1 ? 2 : 8);
  const absolute = Math.abs(value);
  const tiny = absolute !== 0 && Number(absolute.toFixed(maximumFractionDigits)) === 0;
  const magnitude = tiny ? (absolute < 1e-9 ? absolute.toExponential(2) : absolute.toLocaleString('en-US',{maximumSignificantDigits:3}))
    : absolute.toLocaleString('en-US',{minimumFractionDigits:fixed ?? 0, maximumFractionDigits});
  return (value < 0 ? '-' : kind === 'pnl' && value > 0 ? '+' : '') + (money ? '$' : '') + magnitude;
}

function journalDateTime(raw, compact = false) {
  if (typeof raw !== 'string' || !raw) return '—';
  return raw.replace(/^(\d{4})-(\d{2})-(\d{2})(?:T| |$)/,(_, year, month, day) =>
    (compact ? '' : year + '/') + month + '/' + day + (raw.length > 10 ? ' ' : ''));
}

function journalTradeDates(entry, exit) {
  const sameYear = typeof entry === 'string' && typeof exit === 'string' && entry.slice(0,4) === exit.slice(0,4);
  const sameDay = sameYear && entry.slice(0,10) === exit.slice(0,10);
  return [journalDateTime(entry,sameYear),sameDay && exit.length > 10 ? exit.slice(11) : journalDateTime(exit,sameYear)];
}

function journalDuration(minutes) {
  if (!Number.isFinite(minutes) || minutes < 0) return '—';
  const seconds = Math.round(minutes * 60);
  const parts = [[Math.floor(seconds / 86400),'日'],[Math.floor(seconds / 3600) % 24,'時間'],
    [Math.floor(seconds / 60) % 60,'分'],[seconds % 60,'秒']];
  return parts.filter(([amount])=>amount).map(([amount,unit])=>amount + unit).join('') || '0秒';
}

function journalTradeStatus(state) {
  if (!state.isValid || state.status === 'Invalid') return { key: 'invalid', label: 'INVALID' };
  if (state.status === 'Open') return { key: 'open', label: 'OPEN' };
  const result = state.netRealizedPnl !== null && ['Win', 'Loss', 'BE'].includes(state.result) ? state.result : '';
  return { key: result.toLowerCase() || 'pending', label: 'CLOSED · ' + (result.toUpperCase() || '判定保留') };
}
function journalStatusHtml(state) {
  const status = journalTradeStatus(state);
  return `<span class="journal-status status-${status.key}">${status.label}</span>`;
}
