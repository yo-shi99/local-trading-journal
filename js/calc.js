// FIFO match buy legs against sell legs.
// Returns P&L by settlement day, including execution-day fees for Net accounting.
function getRealizationsByDate(t) {
  if (hasResolvedTradeState(t)) return getResolvedRealizations(t);
  if (isCryptoTrade(t)) {
    const date = cryptoRealizationDate(t);
    if (date) return { [date]: t.cryptoJournal.realizedPnl };
    return t.cryptoJournal.entryFee == null ? {} : getResolvedRealizations(t);
  }
  if (!t.legs || !t.legs.length) {
    // Legacy format — attribute to trade date
    return { [t.date]: _getPnlLegacy(t) };
  }

  const mult = t.type === 'option' ? 100 : 1;

  // Build FIFO queue from buy legs (in order)
  const buyQueue = t.legs
    .filter(l => l.action === 'buy')
    .map(l => ({
      price:     parseFloat(l.price)      || 0,
      comm:      parseFloat(l.commission) || 0,
      fees:      parseFloat(l.fees)       || 0,
      totalQty:  parseFloat(l.quantity)   || 0,
      remaining: parseFloat(l.quantity)   || 0,
    }));

  const result = {};

  for (const leg of t.legs) {
    if (leg.action !== 'sell') continue;

    const sellDate  = leg.date ? leg.date.split('T')[0] : t.date;
    const sellPrice = parseFloat(leg.price)      || 0;
    const sellComm  = parseFloat(leg.commission) || 0;
    const sellFees  = parseFloat(leg.fees)       || 0;
    const sellQty   = parseFloat(leg.quantity)   || 0;
    let   sellLeft  = sellQty;

    let revenue  = 0;
    let buyCost  = 0;
    let buyComm  = 0;
    let buyFees  = 0;
    let matched  = 0;

    for (const buy of buyQueue) {
      if (buy.remaining <= 0 || sellLeft <= 0) continue;
      const qty   = Math.min(buy.remaining, sellLeft);
      const ratio = buy.totalQty > 0 ? qty / buy.totalQty : 0;

      revenue  += sellPrice * qty * mult;
      buyCost  += buy.price * qty * mult;
      buyComm  += buy.comm * ratio;
      buyFees  += buy.fees * ratio;
      matched  += qty;

      buy.remaining -= qty;
      sellLeft      -= qty;
    }

    if (matched > 0) {
      const sellRatio = sellQty > 0 ? matched / sellQty : 1;
      const pnl = revenue - buyCost
                  - sellComm * sellRatio - sellFees * sellRatio
                  - buyComm - buyFees;
      result[sellDate] = (result[sellDate] || 0) + Math.round(pnl * 100) / 100;
    }
  }

  return result;
}

function getOpenQty(t) {
  if (hasResolvedTradeState(t)) return getResolvedTradeState(t).remainingQuantity;
  if (isCryptoTrade(t)) return t.cryptoJournal.exitAt ? 0 : t.cryptoJournal.positionSize;
  if (!t.legs || !t.legs.length) return 0;
  const buyQueue = t.legs
    .filter(l => l.action === 'buy')
    .map(l => ({ remaining: parseFloat(l.quantity) || 0 }));
  for (const leg of t.legs) {
    if (leg.action !== 'sell') continue;
    let left = parseFloat(leg.quantity) || 0;
    for (const buy of buyQueue) {
      if (buy.remaining <= 0 || left <= 0) continue;
      const qty = Math.min(buy.remaining, left);
      buy.remaining -= qty;
      left          -= qty;
    }
  }
  return buyQueue.reduce((s, b) => s + b.remaining, 0);
}

function getPnl(t) {
  if (hasResolvedTradeState(t) || isCryptoTrade(t)) {
    const state = getResolvedTradeState(t);
    return state.isValid ? state.realizedPnl : 0;
  }
  if (t.legs && t.legs.length) {
    const total = Object.values(getRealizationsByDate(t)).reduce((s, p) => s + p, 0);
    return Math.round(total * 100) / 100;
  }
  return _getPnlLegacy(t);
}

function _getPnlLegacy(t) {
  const qty   = parseFloat(t.quantity)   || 0;
  const entry = parseFloat(t.entryPrice) || 0;
  const exit  = parseFloat(t.exitPrice)  || 0;
  const comm  = parseFloat(t.commission) || 0;
  const fees  = parseFloat(t.fees)       || 0;
  const mult  = t.type === 'option' ? 100 : 1;
  const dir   = t.side === 'long' ? 1 : -1;
  return Math.round((dir * (exit - entry) * qty * mult - comm - fees) * 100) / 100;
}

function computeStats(trades) {
  const states = trades.map(trade=>({trade,state:getResolvedTradeState(trade)}));
  const valid = states.filter(({state})=>state.isValid);
  const closed = valid.filter(({state})=>state.status==='Closed');
  const confirmed = closed.filter(({state})=>state.netRealizedPnl !== null);
  const results = confirmed.map(({state})=>state.netRealizedPnl);
  const positive = results.filter(value=>value>0), negative = results.filter(value=>value<0);
  const wins=positive.length, losses=negative.length;
  const grossWin=eventStateSum(positive), grossLoss=-eventStateSum(negative);
  const avgWinValue=wins?grossWin/wins:null, avgLossValue=losses?grossLoss/losses:null;
  const days = {};
  for(const {trade,state} of valid) for(const [day,value] of Object.entries(getNetPnlByDate(trade,state))) {
    (days[day] ||= []).push(value);
  }
  const daily = Object.values(days).map(eventStateSum);
  const totalPnl = eventStateSum(valid.map(({state})=>state.netRealizedPnl).filter(Number.isFinite));
  return {totalPnl,wins,losses,grossWin,grossLoss,
    winRate: confirmed.length ? (100*wins/confirmed.length).toFixed(1) : null,
    avgWin:avgWinValue?.toLocaleString('en-US',{maximumFractionDigits:8})??null,
    avgLoss:avgLossValue?.toLocaleString('en-US',{maximumFractionDigits:8})??null,
    pf: grossLoss>0?(grossWin/grossLoss).toFixed(2):grossWin>0?'∞':'—',
    bestDay:daily.length?Math.max(...daily):null,worstDay:daily.length?Math.min(...daily):null,
    total:valid.length,invalid:states.length-valid.length,classifiedCount:confirmed.length,
    unconfirmedClosed:closed.length-confirmed.length,
    positivePnlCount:wins,negativePnlCount:losses,avgWinValue,avgLossValue};
}

// Dollar risk for a trade. Uses the stop-loss rows when they are defined,
// otherwise the whole entry cost is treated as the amount at risk.
function getTradeRisk(t) {
  if (hasResolvedTradeState(t)) { const s = getResolvedTradeState(t), sl = t.cryptoJournal?.stopLossPrice; return s.isValid && s.source === 'events' && Number.isFinite(sl) && s.averageEntryFillPrice !== null ? Math.abs(s.averageEntryFillPrice - sl) * s.totalEntryQuantity : null; }
  if (isCryptoTrade(t)) { const c = t.cryptoJournal; return c.stopLossPrice === null ? null : Math.abs(c.entryPrice - c.stopLossPrice) * c.positionSize; }
  const mult = t.type === 'option' ? 100 : 1;

  if (!t.legs || !t.legs.length) {
    const risk = Math.abs((parseFloat(t.entryPrice) || 0) * (parseFloat(t.quantity) || 0) * mult);
    return risk > 0 ? risk : null;
  }

  const buyLegs     = t.legs.filter(l => l.action === 'buy');
  const totalBuyQty = buyLegs.reduce((s, l) => s + (parseFloat(l.quantity) || 0), 0);
  if (!totalBuyQty) return null;

  const avgEntry = buyLegs.reduce((s, l) => s + (parseFloat(l.price) || 0) * (parseFloat(l.quantity) || 0), 0) / totalBuyQty;

  const sls = (t.stopLoss || []).filter(sl =>
    sl.price !== '' && sl.price !== null && !isNaN(parseFloat(sl.price)) && parseFloat(sl.qty) > 0);
  if (sls.length) {
    const stopRisk = Math.abs(sls.reduce((s, sl) =>
      s + ((parseFloat(sl.price) || 0) - avgEntry) * (parseFloat(sl.qty) || 0) * mult, 0));
    if (stopRisk > 0) return stopRisk;
  }

  const cost = Math.abs(avgEntry * totalBuyQty * mult);
  return cost > 0 ? cost : null;
}

function getEntryQty(t) {
  if (hasResolvedTradeState(t)) return getResolvedTradeState(t).totalEntryQuantity;
  if (isCryptoTrade(t)) return t.cryptoJournal.positionSize;
  if (!t.legs || !t.legs.length) return parseFloat(t.quantity) || 0;
  return t.legs.filter(l => l.action === 'buy').reduce((s, l) => s + (parseFloat(l.quantity) || 0), 0);
}

// Risk attributed to each date P&L was realized on, prorated by the quantity
// closed that day so partial closes carry only their share of the risk.
// Mirrors the FIFO order of getRealizationsByDate.
function getRiskByDate(t) {
  if (hasResolvedTradeState(t)) {
    const s = getResolvedTradeState(t), risk = getTradeRisk(t);
    if (!s.isValid || s.source !== 'events' || !risk || !s.totalEntryQuantity) return {};
    const result = {};
    for (const e of t.events || []) if (['Partial TP', 'Partial SL', 'Final Exit'].includes(e.type)) {
      const date = e.datetime.split('T')[0]; result[date] = (result[date] || 0) + risk * e.quantity / s.totalEntryQuantity;
    }
    return result;
  }
  if (isCryptoTrade(t)) { const date = cryptoRealizationDate(t); return date ? { [date]: getTradeRisk(t) || 0 } : {}; }
  const risk     = getTradeRisk(t);
  const entryQty = getEntryQty(t);
  if (!risk || !entryQty) return {};
  const perUnit = risk / entryQty;

  if (!t.legs || !t.legs.length) return { [t.date]: risk };

  const buyQueue = t.legs
    .filter(l => l.action === 'buy')
    .map(l => ({ remaining: parseFloat(l.quantity) || 0 }));

  const result = {};
  for (const leg of t.legs) {
    if (leg.action !== 'sell') continue;
    const sellDate = leg.date ? leg.date.split('T')[0] : t.date;
    let left    = parseFloat(leg.quantity) || 0;
    let matched = 0;
    for (const buy of buyQueue) {
      if (buy.remaining <= 0 || left <= 0) continue;
      const qty = Math.min(buy.remaining, left);
      buy.remaining -= qty;
      left          -= qty;
      matched       += qty;
    }
    if (matched > 0) result[sellDate] = (result[sellDate] || 0) + matched * perUnit;
  }
  return result;
}

// P&L as a percentage of the risk behind the closed portion of the trade.
// null while nothing is closed yet.
function getPnlPct(t) {
  const net = confirmedNetPnl(t);
  if (net === null) return null;
  const closedRisk = Object.values(getRiskByDate(t)).reduce((s, r) => s + r, 0);
  if (!closedRisk) return null;
  return (net / closedRisk) * 100;
}

function getTradeSummary(t) {
  if (hasResolvedTradeState(t)) { const s = getResolvedTradeState(t); return { avgEntry: s.averageEntryPrice, avgExit: s.lastExitPrice, entryTime: getLegacyEntryBaseline(t)?.datetime, exitTime: s.lastExitDatetime }; }
  if (!t.legs || !t.legs.length) return {};
  const mult     = t.type === 'option' ? 100 : 1;
  const buyLegs  = t.legs.filter(l => l.action === 'buy');
  const sellLegs = t.legs.filter(l => l.action === 'sell');

  const totalBuyQty  = buyLegs.reduce((s, l)  => s + (parseFloat(l.quantity) || 0), 0);
  const totalSellQty = sellLegs.reduce((s, l) => s + (parseFloat(l.quantity) || 0), 0);

  const avgEntry = totalBuyQty > 0
    ? buyLegs.reduce((s, l) => s + (parseFloat(l.price) || 0) * (parseFloat(l.quantity) || 0), 0) / totalBuyQty
    : null;
  const avgExit = totalSellQty > 0
    ? sellLegs.reduce((s, l) => s + (parseFloat(l.price) || 0) * (parseFloat(l.quantity) || 0), 0) / totalSellQty
    : null;

  const entryTime = buyLegs.length  > 0 ? buyLegs[0].date                     : null;
  const exitTime  = sellLegs.length > 0 ? sellLegs[sellLegs.length - 1].date  : null;

  let initialTarget = null;
  if (avgEntry !== null && t.profitTargets && t.profitTargets.length) {
    initialTarget = t.profitTargets.reduce((s, pt) => {
      return s + ((parseFloat(pt.price) || 0) - avgEntry) * (parseFloat(pt.qty) || 0) * mult;
    }, 0);
  }

  let tradeRisk = null;
  if (avgEntry !== null && t.stopLoss && t.stopLoss.length) {
    tradeRisk = t.stopLoss.reduce((s, sl) => {
      return s + ((parseFloat(sl.price) || 0) - avgEntry) * (parseFloat(sl.qty) || 0) * mult;
    }, 0);
  }

  const plannedR = (initialTarget !== null && tradeRisk !== null && tradeRisk !== 0)
    ? initialTarget / Math.abs(tradeRisk)
    : null;
  const realizedPnl = getPnl(t);
  const realizedR   = (tradeRisk !== null && tradeRisk !== 0)
    ? realizedPnl / Math.abs(tradeRisk)
    : null;

  return { avgEntry, avgExit, entryTime, exitTime, initialTarget, tradeRisk, plannedR, realizedR };
}
