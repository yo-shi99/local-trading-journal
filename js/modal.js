let activeDate      = null;
let activeWeekStart = null;
let activeWeekEnd   = null;
let editingId       = null;
let tradeEntryDraftRevision = null;

// ─── WEEK MODAL ───

function openWeek(startIso, endIso) {
  activeWeekStart = startIso;
  activeWeekEnd   = endIso;
  activeDate      = todayStr();
  editingId       = null;

  const fmtDate = iso => {
    const [y, m, d] = iso.split('-');
    return new Date(+y, +m - 1, +d).toLocaleDateString('en-US', { month: 'long', day: 'numeric' });
  };
  const [ey, em, ed] = endIso.split('-');
  const endYear = new Date(+ey, +em - 1, +ed).toLocaleDateString('en-US', { year: 'numeric' });

  document.getElementById('modal-title').textContent = 'Weekly Trades';
  document.getElementById('modal-sub').textContent   = `${fmtDate(startIso)} – ${fmtDate(endIso)}, ${endYear}`;
  hideForm();
  refreshWeekModal();
  document.getElementById('day-overlay').classList.add('open');
}

function refreshWeekModal() { refreshPeriodModal(activeWeekStart, activeWeekEnd, true); }

// ─── SHARED TRADE ITEM RENDERER ───

function tradeItemHtml(t, opts) {
  opts = opts || {};
  const resolved = getResolvedTradeState(t);
  const p = resolved.netRealizedPnl ?? registeredUnknownPnl(resolved);
  const pCls = p == null ? 'neu' : p >= 0 ? 'pos' : 'neg';
  const pStr = (registeredUnknownPnl(resolved) === null ? 'Net P&L' : UNKNOWN_BASIS_PNL_LABEL) + ' ' + journalNumber(p,'pnl');
  const pPct = getPnlPct(t);
  const openQty = getOpenQty(t);
  const unit    = isCryptoTrade(t) ? escHtml(t.symbol) : t.type === 'option' ? 'contract' : 'share';
  const openHtml = openQty > 0
    ? `<div class="ti-open">${journalNumber(openQty)} ${unit}${!isCryptoTrade(t) && openQty !== 1 ? 's' : ''} open</div>`
    : '';

  const typeBadge = isCryptoTrade(t) ? `<span class="badge b-stock">Crypto</span>` : t.type === 'option'
    ? `<span class="badge b-option">OPT</span>
       <span class="badge b-${t.optionType||'call'}">${(t.optionType||'?').toUpperCase()}</span>
       <span style="font-size:11px;color:var(--text-muted)">$${t.strikePrice||'?'}</span>
       ${t.expiryDate ? `<span style="font-size:11px;color:var(--text-muted)">exp ${fmtExpiry(t.expiryDate)}</span>` : ''}`
    : `<span class="badge b-stock">Stock</span>`;

  let legsHtml = '';
  if (t.legs && t.legs.length) {
    // New format: show each leg
    legsHtml = `<div class="ti-legs">${t.legs.map(leg => {
      const cls  = leg.action === 'buy' ? 'leg-buy' : 'leg-sell';
      const lbl  = leg.action === 'buy' ? 'Buy' : 'Sell';
      const unit = isCryptoTrade(t) ? ' ' + escHtml(t.symbol) : t.type === 'option' ? 'c' : 'sh';
      const commFees = (parseFloat(leg.commission)||0) + (parseFloat(leg.fees)||0);
      return `<div class="ti-leg-row ${cls}">
        <span class="ti-leg-action">${lbl}</span>
        <span>${journalNumber(Number(leg.quantity))}${unit} @ $${journalNumber(Number(leg.price),'price')}</span>
        ${commFees !== 0 ? `<span style="color:var(--text-muted)">C+F ${journalNumber(commFees,'fee')}</span>` : ''}
        <span style="color:var(--text-muted);font-size:11px">${journalDateTime(leg.date)}</span>
      </div>`;
    }).join('')}</div>`;
  } else {
    // Legacy format
    const unit = t.type === 'option' ? ' contract' : ' share';
    legsHtml = `<div class="ti-detail">
      <span class="badge b-${t.side}" style="margin-right:6px">${t.side.toUpperCase()}</span>
      $${journalNumber(Number.parseFloat(t.entryPrice),'price')} &rarr; $${journalNumber(Number.parseFloat(t.exitPrice),'price')}
      &nbsp;&bull;&nbsp;${journalNumber(Number.parseFloat(t.quantity))}${unit}${t.quantity!=1?'s':''}
      ${Number(t.commission) ? `&nbsp;&bull;&nbsp;Comm ${journalNumber(Number(t.commission),'fee')}` : ''}
      ${Number(t.fees) ? `&nbsp;&bull;&nbsp;Fees ${journalNumber(Number(t.fees),'fee')}` : ''}
    </div>`;
  }

  if (resolved && !isCryptoTrade(t)) legsHtml = resolvedTradeSummaryHtml(t);
  const badgesLine = (() => {
    const allTags     = loadTags();
    const allMistakes = loadMistakes();
    const allRules    = loadRules();
    const strat       = (!opts.hideStrategyChip && typeof getStrategyForTrade === 'function')
      ? getStrategyForTrade(t.id)
      : null;
    const stratBadge  = strat
      ? `<span class="trade-strategy-badge" title="Part of strategy: ${escHtml(strat.strategyType)}${strat.label ? ' — ' + escHtml(strat.label) : ''}">&#128279; ${escHtml(strat.strategyType)}</span>`
      : null;
    const badges = [
      stratBadge,
      ...(t.tags     || []).map(id => { const tg = allTags.find(x => x.id === id);     return tg ? `<span class="trade-tag-badge">${escHtml(tg.text)}</span>`         : null; }),
      ...(t.mistakes || []).map(id => { const m  = allMistakes.find(x => x.id === id); return m  ? `<span class="trade-mistake-badge">${escHtml(m.text)}</span>`       : null; }),
      ...(t.rules    || []).map(id => { const r  = allRules.find(x => x.id === id);    return r  ? `<span class="trade-rule-badge">${escHtml(r.text)}</span>`           : null; }),
    ].filter(Boolean);
    return badges.length ? `<div style="display:flex;flex-wrap:wrap;gap:4px;margin-top:4px">${badges.join('')}</div>` : '';
  })();

  const summaryHtml = tradeItemSummaryHtml(t);

  return `<div class="trade-item" data-trade-id="${t.id}">
    <div style="flex:1;min-width:0">
      <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px">
        <div class="ti-sym">${escHtml(t.symbol)}</div>
        ${typeBadge}
      </div>
      ${legsHtml}
      ${cryptoTradeDetails(t)}
      ${tradeStateAndEventsHtml(t)}
      ${exitUpdateDetailsHtml(t)}
      ${screenshotsHtml(t)}
      ${t.notes ? `<div style="font-size:12px;color:var(--text-muted);margin-top:4px;font-style:italic">${escHtml(t.notes)}</div>` : ''}
      ${badgesLine}
    </div>
    ${summaryHtml}
    <div class="ti-pnl-wrap">
      <div class="ti-pnl ${pCls}">${pStr}</div>${resolved ? `<div class="ti-status">${escHtml(resolved.status)}</div>` : ''}
      ${pPct !== null ? `<div class="ti-pnl-pct ${pCls}" title="${RISK_BASIS_HINT}">${fmtPnlPct(pPct)}</div>` : ''}
      ${openHtml}
    </div>
    <div class="ti-actions">
      <button class="icon-btn" onclick="openTradeDetail('${t.id}')" title="Edit">&#9998;</button>
      <button class="icon-btn del" onclick="deleteTrade('${t.id}')" title="Delete">&#128465;</button>
    </div>
  </div>`;
}

function refreshCurrentModal() {
  if (activeWeekStart) refreshWeekModal();
  else refreshDayModal();
}

// ─── EXPORT CSV (TradeByFire import format) ───
// Header expected by vibecode/tradebyfire's CSV importer. Each leg is one row;
// legs sharing a trade_id are grouped back into a single trade on import.
const TRADEBYFIRE_CSV_HEADER = 'symbol,type,option_type,strike,expiry,action,datetime,price,quantity,commission,fees,trade_id';

function csvExecutionLegs(trade) {
  const state = getResolvedTradeState(trade);
  if (!state.isValid) return trade.legs || [];
  const entryAction = (trade.cryptoJournal?.direction || trade.side)?.toLowerCase() === 'short' ? 'sell' : 'buy';
  if (state.source !== 'events') {
    const legs = trade.legs || [];
    if (state.source !== 'legacy' || !isCryptoTrade(trade)) return legs;
    const opening = legs.filter(leg => leg.action === entryAction);
    if (opening.length > 1 || (legs.length && opening.length !== 1)) return legs;
    const journal = trade.cryptoJournal;
    const entry = { ...opening[0], action:entryAction, date:journal.entryAt, price:journal.entryPrice,
      quantity:journal.positionSize, fees:journal.entryFee, preserveMissingFee:true };
    return legs.length ? legs.map(leg => leg === opening[0] ? entry : leg) : [entry];
  }
  const baseline = state.baselineUsed ? { ...state.baseline, type: 'Entry',
    fee: isCryptoTrade(trade) ? trade.cryptoJournal.entryFee : trade.legacyEntryFee } : null;
  return (baseline ? [baseline, ...trade.events] : [...trade.events])
    .sort((a,b) => tradeEventTimeKey(a.datetime).localeCompare(tradeEventTimeKey(b.datetime)))
    .map(event => ({
      action: ['Entry','Add Entry'].includes(event.type) ? entryAction : entryAction === 'buy' ? 'sell' : 'buy',
      date: event.datetime, price: event.price, quantity: event.quantity,
      commission: 0, fees: event.fee, preserveMissingFee: true,
    }));
}

function exportDayTradesCSV() {
  const start = activeWeekStart || activeDate, end = activeWeekStart ? activeWeekEnd : activeDate;
  const inRange = date => date && date >= start && date <= end;
  const fileTag = activeWeekStart ? `${start}_${end}` : activeDate;
  let trades = load().filter(trade => {
    const legs = csvExecutionLegs(trade);
    return legs.length ? legs.some(leg => inRange(leg.date?.split('T')[0])) : inRange(trade.date);
  });

  // Export what the dialog is showing, not the unfiltered day
  trades = applyGlobalFilter(trades);

  if (!trades.length) {
    alert('No trades to export.');
    return;
  }

  const esc = v => {
    const s = (v === undefined || v === null) ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };

  const rows = [TRADEBYFIRE_CSV_HEADER];
  for (const t of trades) {
    const otype  = t.type === 'option' ? (t.optionType || 'call') : '';
    const strike = t.type === 'option' ? (t.strikePrice ?? '')   : '';
    const expiry = t.type === 'option' ? (t.expiryDate || '')    : '';
    // Legacy trades have no legs — synthesize entry/exit legs from side.
    const existing = csvExecutionLegs(t);
    const legs = existing.length ? existing : [
      { action: t.side === 'short' ? 'sell' : 'buy', date: t.entryAt || (t.date || '') + 'T09:30', price: t.entryPrice, quantity: t.quantity, commission: t.commission, fees: t.fees },
      { action: t.side === 'short' ? 'buy'  : 'sell', date: (t.date || '') + 'T16:00', price: t.exitPrice,  quantity: t.quantity, commission: 0, fees: 0 },
    ];
    for (const leg of legs) {
      rows.push([
        esc(t.symbol), esc(t.type || 'stock'), esc(otype), esc(strike), esc(expiry),
        esc(leg.action), esc(leg.date), esc(leg.price), esc(leg.quantity),
        esc(leg.commission), esc(leg.fees), esc(t.id),
      ].join(','));
    }
  }

  const blob = new Blob([rows.join('\n')], { type: 'text/csv' });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  a.href     = url;
  a.download = `tradebyfire-import-${fileTag}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

function financialCsvRows(trades) {
  const rows = [['Trade ID','Symbol','Execution date','Trade status','Gross P&L','Gross P&L coverage',
    'Total Fees','Total Fees coverage','Net P&L','Net P&L coverage',UNKNOWN_BASIS_PNL_LABEL,'Net P&L pending reason']];
  const coverageText = value => value.known ? 'confirmed' : value.partial ? 'partial' : 'unconfirmed';
  for (const trade of trades) {
    const state = getResolvedTradeState(trade);
    for (const day of [...new Set(getTradeActivityDates(trade))].sort()) {
      const p = getPeriodFinancials([trade],day,day);
      rows.push([trade.id,trade.symbol,day,state.status,p.grossRealizedPnl,coverageText(p.coverage.gross),
        p.totalFees,coverageText(p.coverage.fees),p.netRealizedPnl,coverageText(p.coverage.net),p.registeredPnl,p.pending[0]?.reason]);
    }
  }
  return rows;
}

function exportFinancialCSV() {
  const esc = value => {
    const raw = String(value ?? '');
    const text = typeof value === 'string' && /^[=+\-@\t\r]/.test(raw) ? "'" + raw : raw;
    return /[",\n\r]/.test(text) ? '"' + text.replace(/"/g,'""') + '"' : text;
  };
  const rows = financialCsvRows(applyGlobalFilter(load()));
  const url = URL.createObjectURL(new Blob([rows.map(row=>row.map(esc).join(',')).join('\n')],{type:'text/csv'}));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'trading-journal-pnl.csv';
  link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}

// ─── DAY MODAL ───

function openDay(dateStr) {
  activeDate      = dateStr;
  activeWeekStart = null;
  activeWeekEnd   = null;
  editingId       = null;
  const [y, m, d] = dateStr.split('-');
  const dt = new Date(+y, +m - 1, +d);
  document.getElementById('modal-title').textContent = 'Daily Trades';
  document.getElementById('modal-sub').textContent   = dt.toLocaleDateString('en-US', { weekday:'long', year:'numeric', month:'long', day:'numeric' });
  hideForm();
  refreshDayModal();
  document.getElementById('day-overlay').classList.add('open');
}

function refreshDayModal() { refreshPeriodModal(activeDate, activeDate); }

// Render a strategy wrapper around its sibling trades for the daily dialog.
function strategyGroupHtml(strategy, trades) {
  const confirmed = trades.map(trade => ({ trade, net: confirmedNetPnl(trade) }))
    .filter(({ net }) => Number.isFinite(net));
  const pnl = confirmed.length ? eventStateSum(confirmed.map(({ net }) => net)) : null;
  const pCls = pnl > 0 ? 'pos' : pnl < 0 ? 'neg' : 'neu';
  const pStr = periodPnlLabel(pnl, { known: confirmed.length, missing: trades.length - confirmed.length, partial: 0 });
  const risks = confirmed.map(({ trade }) => eventStateSum(Object.values(getRiskByDate(trade))));
  const risk = risks.every(value => Number.isFinite(value) && value > 0) ? eventStateSum(risks) : null;
  const pctStr = risk > 0 ? ` (${fmtPnlPct((pnl / risk) * 100)})` : '';
  const sym  = trades[0]?.symbol || '';
  const labelHtml = strategy.label ? `<span class="strategy-label">${escHtml(strategy.label)}</span>` : '';
  const innerHtml = trades.map(t => tradeItemHtml(t, { hideStrategyChip: true })).join('');
  return `<div class="strategy-group" data-strategy-id="${strategy.id}">
    <div class="strategy-group-hdr">
      <span class="strategy-icon">&#128279;</span>
      <span class="strategy-type">${escHtml(strategy.strategyType)}</span>
      <span class="strategy-meta">${escHtml(sym)} &middot; ${trades.length} leg${trades.length !== 1 ? 's' : ''}</span>
      ${labelHtml}
      <span class="strategy-spacer"></span>
      <span class="strategy-pnl ${pCls}" title="${RISK_BASIS_HINT}">Combined ${pStr}${pctStr}</span>
      <button class="icon-btn" onclick="openStrategyEditModal('${strategy.id}')" title="Rename strategy">&#9998;</button>
      <button class="icon-btn del" onclick="ungroupStrategyConfirm('${strategy.id}')" title="Ungroup">&#10005;</button>
    </div>
    <div class="strategy-group-body">${innerHtml}</div>
  </div>`;
}

// Toolbar action — run the detector on today's ungrouped trades and
// persist newly-found strategies. Skips trades already in a strategy.
function dailyAutoDetectStrategies() {
  if (!activeDate || typeof detectStrategyGroups !== 'function') return;
  const dayTrades = load().filter(t => {
    if (t.legs && t.legs.length) return t.legs.some(l => l.date && l.date.split('T')[0] === activeDate);
    return t.date === activeDate;
  });
  const lookup = buildStrategyLookup();
  const ungrouped = dayTrades.filter(t => !lookup.has(t.id));
  if (ungrouped.length < 2) {
    alert('No ungrouped trades to detect.');
    return;
  }
  const groups = detectStrategyGroups(ungrouped);
  if (!groups.length) {
    alert('No strategies detected.');
    return;
  }
  for (const g of groups) {
    saveOptionStrategy(createOptionStrategy(g.strategyType, g.tradeIds));
  }
  refreshDayModal();
}

function ungroupStrategyConfirm(strategyId) {
  if (!confirm('Ungroup this strategy? The individual trades will remain.')) return;
  deleteOptionStrategy(strategyId);
  refreshCurrentModal();
}

function renameStrategyPrompt(strategyId) {
  // Legacy entry point — now redirects to the full edit modal.
  openStrategyEditModal(strategyId);
}

// ─── STRATEGY EDIT MODAL ──────────────────────────────────────────────
//
// Opened from the daily-dialog pencil. Lets the user change the strategy
// type, edit the label, and toggle which trades are members. Candidate
// trades are pulled from the same symbol+date(s) as the strategy's
// existing members, so the user has a meaningful pool to add from.

let _seEditingStrategyId = null;
let _seCreateMode        = false;

// Open the strategy-edit modal in "create" mode for the daily dialog.
// All of today's trades are listed as candidates; none are pre-checked.
function openDailyCreateStrategyModal() {
  if (!activeDate) return;
  _seCreateMode        = true;
  _seEditingStrategyId = null;

  const typeSel = document.getElementById('se-type');
  if (typeSel) {
    const types = (typeof OPTION_STRATEGY_TYPES !== 'undefined') ? OPTION_STRATEGY_TYPES : [];
    typeSel.innerHTML = types.map(t =>
      `<option value="${escHtml(t)}"${t === 'Custom' ? ' selected' : ''}>${escHtml(t)}</option>`
    ).join('');
  }
  document.getElementById('se-label').value = '';

  const todayTrades = load().filter(t => {
    if (t.legs && t.legs.length) return t.legs.some(l => l.date && l.date.split('T')[0] === activeDate);
    return t.date === activeDate;
  });

  const list = document.getElementById('se-trades-list');
  list.innerHTML = todayTrades.map(t => {
    const p     = confirmedNetPnl(t);
    const pCls  = p > 0 ? 'pos' : p < 0 ? 'neg' : 'neu';
    const pStr  = Number.isFinite(p) ? journalNumber(p, 'pnl') : '未確定';
    const otherStrat = (typeof getStrategyForTrade === 'function') ? getStrategyForTrade(t.id) : null;
    const otherNote  = otherStrat
      ? `<div class="se-trade-note">Already in: ${escHtml(otherStrat.strategyType)}${otherStrat.label ? ' — ' + escHtml(otherStrat.label) : ''}</div>` : '';
    const typeBadge = t.type === 'option'
      ? `<span class="badge b-option">OPT</span> <span class="badge b-${t.optionType||'call'}">${(t.optionType||'?').toUpperCase()}</span> <span style="color:var(--text-muted);font-size:11px">$${t.strikePrice||'?'} &middot; exp ${fmtExpiry(t.expiryDate||'')}</span>`
      : `<span class="badge b-stock">Stock</span>`;
    return `<label class="se-trade-row">
      <input type="checkbox" class="se-trade-check" data-trade-id="${escHtml(t.id)}">
      <div class="se-trade-info">
        <div class="se-trade-hdr"><strong>${escHtml(t.symbol)}</strong> ${typeBadge} <span style="color:var(--text-muted);font-size:11px">${escHtml(t.date)}</span></div>
        ${otherNote}
      </div>
      <div class="se-trade-pnl ${pCls}">${pStr}</div>
    </label>`;
  }).join('');

  document.getElementById('strategy-edit-sub').textContent = `Group today's trades into a new strategy`;
  const delBtn = document.getElementById('se-delete-btn');
  if (delBtn) delBtn.style.display = 'none';
  document.getElementById('strategy-edit-overlay').classList.add('open');
}

// Show the Delete button again when opening the modal for an existing
// strategy. Keep this in sync with openDailyCreateStrategyModal.
function _seShowDeleteBtn() {
  const delBtn = document.getElementById('se-delete-btn');
  if (delBtn) delBtn.style.display = '';
}

function openStrategyEditModal(strategyId) {
  const s = loadOptionStrategies().find(x => x.id === strategyId);
  if (!s) { alert('Strategy not found.'); return; }
  _seEditingStrategyId = strategyId;

  // Type dropdown
  const typeSel = document.getElementById('se-type');
  if (typeSel) {
    const types = (typeof OPTION_STRATEGY_TYPES !== 'undefined') ? OPTION_STRATEGY_TYPES : [];
    typeSel.innerHTML = types.map(t =>
      `<option value="${escHtml(t)}"${t === s.strategyType ? ' selected' : ''}>${escHtml(t)}</option>`
    ).join('');
  }
  document.getElementById('se-label').value = s.label || '';

  // Candidate trades = current members + all trades on the same symbol(s)
  // and date(s) as those members. This gives the user a clear pool to
  // add or remove from.
  const all = load();
  const memberIds = new Set(s.tradeIds || []);
  const members = all.filter(t => memberIds.has(t.id));
  const symDateKeys = new Set();
  for (const m of members) {
    const datesForTrade = (m.legs && m.legs.length)
      ? new Set(m.legs.map(l => (l.date || '').split('T')[0]).filter(Boolean))
      : new Set([m.date]);
    for (const d of datesForTrade) symDateKeys.add(`${m.symbol}|${d}`);
  }
  const candidatesSet = new Set(members.map(m => m.id));
  for (const t of all) {
    const dates = (t.legs && t.legs.length)
      ? t.legs.map(l => (l.date || '').split('T')[0]).filter(Boolean)
      : [t.date];
    if (dates.some(d => symDateKeys.has(`${t.symbol}|${d}`))) candidatesSet.add(t.id);
  }
  const candidates = all.filter(t => candidatesSet.has(t.id))
    .sort((a, b) => (a.date || '').localeCompare(b.date || ''));

  // Build the trades list
  const list = document.getElementById('se-trades-list');
  list.innerHTML = candidates.map(t => {
    const p     = confirmedNetPnl(t);
    const pCls  = p > 0 ? 'pos' : p < 0 ? 'neg' : 'neu';
    const pStr  = Number.isFinite(p) ? journalNumber(p, 'pnl') : '未確定';
    const checked = memberIds.has(t.id) ? 'checked' : '';
    const otherStrat = (typeof getStrategyForTrade === 'function') ? getStrategyForTrade(t.id) : null;
    const otherNote = (otherStrat && otherStrat.id !== strategyId)
      ? `<div class="se-trade-note">Already in: ${escHtml(otherStrat.strategyType)}${otherStrat.label ? ' — ' + escHtml(otherStrat.label) : ''}</div>` : '';
    const typeBadge = t.type === 'option'
      ? `<span class="badge b-option">OPT</span> <span class="badge b-${t.optionType||'call'}">${(t.optionType||'?').toUpperCase()}</span> <span style="color:var(--text-muted);font-size:11px">$${t.strikePrice||'?'} &middot; exp ${fmtExpiry(t.expiryDate||'')}</span>`
      : `<span class="badge b-stock">Stock</span>`;
    return `<label class="se-trade-row">
      <input type="checkbox" class="se-trade-check" data-trade-id="${escHtml(t.id)}" ${checked}>
      <div class="se-trade-info">
        <div class="se-trade-hdr"><strong>${escHtml(t.symbol)}</strong> ${typeBadge} <span style="color:var(--text-muted);font-size:11px">${escHtml(t.date)}</span></div>
        ${otherNote}
      </div>
      <div class="se-trade-pnl ${pCls}">${pStr}</div>
    </label>`;
  }).join('');

  document.getElementById('strategy-edit-sub').textContent =
    `${candidates.length} candidate trade${candidates.length !== 1 ? 's' : ''} on ${symDateKeys.size} symbol·date pair${symDateKeys.size !== 1 ? 's' : ''}`;

  _seShowDeleteBtn();
  document.getElementById('strategy-edit-overlay').classList.add('open');
}

// Internal: close the overlay without touching mode flags.
function _closeStrategyEditOverlay() {
  document.getElementById('strategy-edit-overlay').classList.remove('open');
}

function closeStrategyEditModal() {
  _closeStrategyEditOverlay();
  _seEditingStrategyId = null;
  _seCreateMode        = false;
  if (typeof _bulkEditStratKey !== 'undefined') _bulkEditStratKey = null;
}

function saveStrategyFromEditModal() {
  // Bulk-grid mode — pre-save draft strategies live in bulkRows.
  if (typeof _bulkEditStratKey !== 'undefined' && _bulkEditStratKey) {
    if (typeof _bulkSaveStrategyFromEditModal === 'function') _bulkSaveStrategyFromEditModal();
    return;
  }

  // Daily-create mode — build a brand-new strategy from checked trades.
  if (_seCreateMode) {
    const checked = Array.from(document.querySelectorAll('.se-trade-check:checked'))
      .map(el => el.getAttribute('data-trade-id'))
      .filter(Boolean);
    if (checked.length < 2) {
      alert('A strategy needs at least 2 trades. Check more boxes, or click Cancel.');
      return;
    }
    // Detach each checked trade from any existing strategy (single-owner).
    for (const id of checked) {
      const other = (typeof getStrategyForTrade === 'function') ? getStrategyForTrade(id) : null;
      if (other) detachTradeFromStrategy(id);
    }
    const type  = document.getElementById('se-type').value || 'Custom';
    const label = (document.getElementById('se-label').value || '').trim();
    saveOptionStrategy(createOptionStrategy(type, checked, label));
    closeStrategyEditModal();
    refreshCurrentModal();
    return;
  }

  if (!_seEditingStrategyId) return;
  const s = loadOptionStrategies().find(x => x.id === _seEditingStrategyId);
  if (!s) { closeStrategyEditModal(); return; }

  const checked = Array.from(document.querySelectorAll('.se-trade-check:checked'))
    .map(el => el.getAttribute('data-trade-id'))
    .filter(Boolean);

  if (checked.length < 2) {
    alert('A strategy needs at least 2 trades. Either add more, or click Delete Strategy.');
    return;
  }

  // If any newly-checked trade is currently in a DIFFERENT strategy, detach
  // it from that strategy first (it's a single-owner relationship).
  const memberSet = new Set(s.tradeIds || []);
  for (const id of checked) {
    if (memberSet.has(id)) continue;
    const other = (typeof getStrategyForTrade === 'function') ? getStrategyForTrade(id) : null;
    if (other && other.id !== s.id) {
      detachTradeFromStrategy(id);
    }
  }

  s.tradeIds    = checked;
  s.strategyType = document.getElementById('se-type').value || s.strategyType;
  s.label       = (document.getElementById('se-label').value || '').trim();
  saveOptionStrategy(s);
  closeStrategyEditModal();
  refreshCurrentModal();
}

function deleteStrategyFromEditModal() {
  // Bulk-grid mode — clear stratKey from rows, no IDB write.
  if (typeof _bulkEditStratKey !== 'undefined' && _bulkEditStratKey) {
    if (typeof _bulkDeleteStrategyFromEditModal === 'function') _bulkDeleteStrategyFromEditModal();
    return;
  }
  if (!_seEditingStrategyId) return;
  if (!confirm('Delete this strategy? The trades themselves will be kept.')) return;
  deleteOptionStrategy(_seEditingStrategyId);
  closeStrategyEditModal();
  refreshCurrentModal();
}

// Close the edit-strategy overlay on background click + Escape.
(function _wireStrategyEditOverlay() {
  const ov = document.getElementById('strategy-edit-overlay');
  if (ov) ov.addEventListener('click', function (e) { if (e.target === ov) closeStrategyEditModal(); });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && document.getElementById('strategy-edit-overlay')?.classList.contains('open')) {
      closeStrategyEditModal();
    }
  });
})();

// ─── EDIT FORM — STRATEGY ROW ─────────────────────────────────────────

function _strategyOptionLabel(s) {
  const trades = load();
  const firstId = (s.tradeIds || [])[0];
  const firstTrade = firstId ? trades.find(t => t.id === firstId) : null;
  const ctx = firstTrade ? ` (${firstTrade.symbol} ${firstTrade.date})` : '';
  const labelPart = s.label ? ` — ${s.label}` : '';
  return `${s.strategyType}${labelPart}${ctx}`;
}

function renderStrategyRowForForm(tradeId) {
  const wrap = document.getElementById('f-strategy-wrap');
  const row  = document.getElementById('f-strategy-row');
  if (!wrap || !row) return;
  if (!tradeId || typeof getStrategyForTrade !== 'function') {
    wrap.style.display = 'none';
    return;
  }
  wrap.style.display = '';

  const current = getStrategyForTrade(tradeId);
  if (current) {
    const labelHtml = current.label ? ` — ${escHtml(current.label)}` : '';
    row.innerHTML =
      `<span class="f-strat-label">Strategy:</span>
       <span class="f-strat-chip">&#128279; ${escHtml(current.strategyType)}${labelHtml}</span>
       <span class="f-strat-spacer"></span>
       <button type="button" onclick="renameStrategyPrompt('${escHtml(current.id)}')" title="Rename strategy">Rename</button>
       <button type="button" class="danger" onclick="detachTradeStrategyFromForm('${escHtml(tradeId)}')" title="Remove this trade from the strategy">Detach</button>`;
    return;
  }

  const all = (typeof loadOptionStrategies === 'function' ? loadOptionStrategies() : [])
    .slice()
    .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  if (!all.length) {
    row.innerHTML =
      `<span class="f-strat-label">Strategy:</span>
       <span style="color:var(--text-muted);font-size:11.5px">No strategies yet — group trades from the Daily dialog or CSV import.</span>`;
    return;
  }
  const opts = all.slice(0, 50).map(s =>
    `<option value="${escHtml(s.id)}">${escHtml(_strategyOptionLabel(s))}</option>`
  ).join('');
  row.innerHTML =
    `<span class="f-strat-label">Strategy:</span>
     <select id="f-strat-attach-sel">
       <option value="">— Attach to existing strategy… —</option>
       ${opts}
     </select>
     <button type="button" onclick="attachTradeStrategyFromForm('${escHtml(tradeId)}')">Attach</button>`;
}

function attachTradeStrategyFromForm(tradeId) {
  const sel = document.getElementById('f-strat-attach-sel');
  if (!sel || !sel.value) return;
  if (typeof attachTradeToStrategy === 'function') attachTradeToStrategy(tradeId, sel.value);
  renderStrategyRowForForm(tradeId);
  refreshCurrentModal();
}

function detachTradeStrategyFromForm(tradeId) {
  if (typeof detachTradeFromStrategy === 'function') detachTradeFromStrategy(tradeId);
  renderStrategyRowForForm(tradeId);
  refreshCurrentModal();
}

function closeModal() {
  if (!hasTradeEditorNavigation() && activeTradeDetailId) { closeTradeDetail(); return; }
  if (hasTradeEditorNavigation()) { cancelForm(); return; }
  hideForm(); clearForm();
  resetScreenshotDraft(null);
  document.getElementById('day-overlay').classList.remove('open');
  editingId = null;
}

// ─── TRADE FORM — LEGS ───

let currentLegs          = [];
let currentProfitTargets = [];
let currentStopLoss      = [];

function addLeg(action = 'buy') {
  // Default datetime: activeDate at current time, or now
  const base = activeDate
    ? activeDate + 'T' + nowDatetime().split('T')[1]
    : nowDatetime();
  currentLegs.push({
    id:         uid(),
    action,
    date:       base,
    price:      '',
    quantity:   '',
    commission: '',
    fees:       '',
  });
  renderLegsGrid();
}

function removeLeg(id) {
  currentLegs = currentLegs.filter(l => l.id !== id);
  renderLegsGrid();
}

function updateLeg(id, field, value) {
  const leg = currentLegs.find(l => l.id === id);
  if (leg) leg[field] = value;
  refreshCalcCells();
  calcPreview();
}

function refreshCalcCells() {
  const type = document.getElementById('f-type').value;
  const mult = type === 'option' ? 100 : 1;
  const fmt  = n => Math.round(n).toLocaleString('en-US');

  const buyQueue = [];
  let runningPnl = 0;

  for (const leg of currentLegs) {
    const price   = parseFloat(leg.price)    || 0;
    const qty     = parseFloat(leg.quantity) || 0;
    const costEl  = document.getElementById(`lc-cost-${leg.id}`);
    const procEl  = document.getElementById(`lc-proc-${leg.id}`);
    const pnlEl   = document.getElementById(`lc-pnl-${leg.id}`);
    if (!costEl || !procEl || !pnlEl) continue;

    if (leg.action === 'buy') {
      buyQueue.push({ price, totalQty: qty, remaining: qty });
      costEl.textContent = qty && price ? `$${fmt(qty * price * mult)}` : '—';
      procEl.textContent = '—';
      pnlEl.textContent  = '—';
    } else {
      let sellLeft = qty, buyCost = 0, matched = 0;
      for (const buy of buyQueue) {
        if (buy.remaining <= 0 || sellLeft <= 0) continue;
        const q = Math.min(buy.remaining, sellLeft);
        buyCost       += buy.price * q * mult;
        matched       += q;
        buy.remaining -= q;
        sellLeft      -= q;
      }
      costEl.textContent = '—';
      procEl.textContent = qty && price ? `$${fmt(qty * price * mult)}` : '—';
      if (matched > 0) {
        runningPnl    += (price * matched * mult) - buyCost;
        const rounded  = Math.round(runningPnl);
        const color    = rounded >= 0 ? 'var(--green)' : 'var(--red)';
        pnlEl.innerHTML = `<span style="color:${color}">${rounded < 0 ? '-$' : '$'}${fmt(Math.abs(rounded))}</span>`;
      } else {
        pnlEl.textContent = '—';
      }
    }
  }
}

function renderLegsGrid() {
  const body = document.getElementById('f-legs-body');
  if (!currentLegs.length) {
    body.innerHTML = '<div class="legs-empty">No legs yet — click + Buy or + Sell to add one.</div>';
    calcPreview();
    return;
  }

  // Pre-compute calculated columns (price-only, no fees — "gross")
  const type = document.getElementById('f-type').value;
  const mult = type === 'option' ? 100 : 1;
  const buyQueue = [];
  let runningPnl = 0;

  const legCalc = currentLegs.map(leg => {
    const price = parseFloat(leg.price)    || 0;
    const qty   = parseFloat(leg.quantity) || 0;

    if (leg.action === 'buy') {
      buyQueue.push({ price, totalQty: qty, remaining: qty });
      return { adjCost: qty * price * mult, adjProceed: null, grossPnl: null };
    } else {
      // Sell — FIFO match against buy queue (price only, no fees)
      let sellLeft = qty, buyCost = 0, matched = 0;
      for (const buy of buyQueue) {
        if (buy.remaining <= 0 || sellLeft <= 0) continue;
        const q = Math.min(buy.remaining, sellLeft);
        buyCost += buy.price * q * mult;
        matched  += q;
        buy.remaining -= q;
        sellLeft      -= q;
      }
      const proceed = price * qty * mult;
      let grossPnl = null;
      if (matched > 0) {
        runningPnl += (price * matched * mult) - buyCost;
        grossPnl = runningPnl;
      }
      return { adjCost: null, adjProceed: proceed, grossPnl };
    }
  });

  body.innerHTML = currentLegs.map((leg, i) => {
    const c = legCalc[i];

    const fmt = n => Math.round(n).toLocaleString('en-US');
    const adjCostHtml    = c.adjCost    !== null ? `$${fmt(c.adjCost)}`    : '—';
    const adjProceedHtml = c.adjProceed !== null ? `$${fmt(c.adjProceed)}` : '—';

    let grossPnlHtml = '—';
    if (c.grossPnl !== null) {
      const rounded = Math.round(c.grossPnl);
      const color   = rounded >= 0 ? 'var(--green)' : 'var(--red)';
      grossPnlHtml  = `<span style="color:${color}">${rounded < 0 ? '-$' : '$'}${fmt(Math.abs(rounded))}</span>`;
    }

    return `
    <div class="leg-row">
      <select class="leg-field leg-action-sel ${leg.action}"
        onchange="updateLeg('${leg.id}','action',this.value);this.className='leg-field leg-action-sel '+this.value">
        <option value="buy"  ${leg.action === 'buy'  ? 'selected' : ''}>Buy</option>
        <option value="sell" ${leg.action === 'sell' ? 'selected' : ''}>Sell</option>
      </select>
      <input type="datetime-local" class="leg-field" value="${leg.date}"
        onchange="updateLeg('${leg.id}','date',this.value)">
      <input type="number" class="leg-field" value="${leg.price}" placeholder="0.00" min="0" step="0.01"
        oninput="updateLeg('${leg.id}','price',this.value)">
      <input type="number" class="leg-field" value="${leg.quantity}" placeholder="0" min="0.01" step="any"
        oninput="updateLeg('${leg.id}','quantity',this.value)">
      <input type="number" class="leg-field" value="${leg.commission}" placeholder="0.00" min="0" step="0.01"
        oninput="updateLeg('${leg.id}','commission',this.value)">
      <input type="number" class="leg-field" value="${leg.fees}" placeholder="0.00" min="0" step="0.01"
        oninput="updateLeg('${leg.id}','fees',this.value)">
      <div class="leg-calc-cell" id="lc-cost-${leg.id}">${adjCostHtml}</div>
      <div class="leg-calc-cell" id="lc-proc-${leg.id}">${adjProceedHtml}</div>
      <div class="leg-calc-cell" id="lc-pnl-${leg.id}">${grossPnlHtml}</div>
      <button class="leg-del-btn" type="button" onclick="removeLeg('${leg.id}')">&#10005;</button>
    </div>`;
  }).join('');

  // Keep the original fields and handlers; add visible labels for the mobile layout.
  const labels = ['売買', '日時', '価格 ($)', '数量', '手数料 ($)', '費用 ($)', '取得額', '売却額', '損益', '明細を削除'];
  body.querySelectorAll('.leg-row').forEach(row => {
    Array.from(row.children).forEach((field, index) => {
      if (field.matches('input, select')) {
        const label = document.createElement('label');
        label.className = 'leg-mobile-field';
        const caption = document.createElement('span');
        caption.className = 'leg-field-label';
        caption.textContent = labels[index];
        field.before(label);
        label.append(caption, field);
      } else {
        field.dataset.label = labels[index];
        if (field.tagName === 'BUTTON') field.setAttribute('aria-label', labels[index]);
      }
    });
  });
  calcPreview();
}

// ─── PROFIT TARGETS & STOP LOSS ───

function addProfitTarget() {
  currentProfitTargets.push({ id: uid(), price: '', qty: '' });
  renderProfitTargets();
  updateTSPreview();
}
function removeProfitTarget(id) {
  currentProfitTargets = currentProfitTargets.filter(r => r.id !== id);
  renderProfitTargets();
  updateTSPreview();
}
function updateProfitTarget(id, field, value) {
  const r = currentProfitTargets.find(r => r.id === id);
  if (r) r[field] = value;
  updateTSPreview();
}
function renderProfitTargets() {
  const body = document.getElementById('f-profit-targets-body');
  if (!body) return;
  body.innerHTML = currentProfitTargets.map(r => `
    <div class="ts-row">
      <input type="number" class="ts-input" value="${r.price}" placeholder="0.00" step="0.01"
        oninput="updateProfitTarget('${r.id}','price',this.value)">
      <input type="number" class="ts-input ts-qty" value="${r.qty}" placeholder="0" min="0.01" step="any"
        oninput="updateProfitTarget('${r.id}','qty',this.value)">
      <button type="button" class="ts-del-btn" onclick="removeProfitTarget('${r.id}')">&#128465;</button>
    </div>`).join('');
}

function addStopLoss() {
  currentStopLoss.push({ id: uid(), price: '', qty: '' });
  renderStopLoss();
  updateTSPreview();
}
function removeStopLoss(id) {
  currentStopLoss = currentStopLoss.filter(r => r.id !== id);
  renderStopLoss();
  updateTSPreview();
}
function updateStopLoss(id, field, value) {
  const r = currentStopLoss.find(r => r.id === id);
  if (r) r[field] = value;
  updateTSPreview();
}
function renderStopLoss() {
  const body = document.getElementById('f-stop-loss-body');
  if (!body) return;
  body.innerHTML = currentStopLoss.map(r => `
    <div class="ts-row">
      <input type="number" class="ts-input" value="${r.price}" placeholder="0.00" step="0.01"
        oninput="updateStopLoss('${r.id}','price',this.value)">
      <input type="number" class="ts-input ts-qty" value="${r.qty}" placeholder="0" min="0.01" step="any"
        oninput="updateStopLoss('${r.id}','qty',this.value)">
      <button type="button" class="ts-del-btn" onclick="removeStopLoss('${r.id}')">&#128465;</button>
    </div>`).join('');
}

function updateTSPreview() {
  const typeEl = document.getElementById('f-type');
  if (!typeEl) return;
  const mult = typeEl.value === 'option' ? 100 : 1;

  // Weighted average entry from buy legs
  const buyLegs     = currentLegs.filter(l => l.action === 'buy');
  const totalBuyQty = buyLegs.reduce((s, l) => s + (parseFloat(l.quantity) || 0), 0);
  const avgEntry    = totalBuyQty > 0
    ? buyLegs.reduce((s, l) => s + (parseFloat(l.price) || 0) * (parseFloat(l.quantity) || 0), 0) / totalBuyQty
    : null;

  // Realized P&L via FIFO from current legs
  let realizedPnl = 0;
  const bq = currentLegs.filter(l => l.action === 'buy').map(l => ({
    price: parseFloat(l.price) || 0, comm: parseFloat(l.commission) || 0,
    fees:  parseFloat(l.fees)  || 0, totalQty: parseFloat(l.quantity) || 0,
    remaining: parseFloat(l.quantity) || 0,
  }));
  for (const leg of currentLegs) {
    if (leg.action !== 'sell') continue;
    const sp = parseFloat(leg.price) || 0, sc = parseFloat(leg.commission) || 0,
          sf = parseFloat(leg.fees)  || 0, sq = parseFloat(leg.quantity)   || 0;
    if (!sq || sp < 0) continue;
    let left = sq, rev = 0, bc = 0, bcom = 0, bfee = 0, matched = 0;
    for (const b of bq) {
      if (b.remaining <= 0 || left <= 0) continue;
      const q = Math.min(b.remaining, left), ratio = b.totalQty > 0 ? q / b.totalQty : 0;
      rev += sp * q * mult; bc += b.price * q * mult;
      bcom += b.comm * ratio; bfee += b.fees * ratio;
      matched += q; b.remaining -= q; left -= q;
    }
    if (matched > 0) {
      const sr = sq > 0 ? matched / sq : 1;
      realizedPnl += rev - bc - sc * sr - sf * sr - bcom - bfee;
    }
  }
  realizedPnl = Math.round(realizedPnl * 100) / 100;

  // Initial Target
  let initialTarget = null;
  if (avgEntry !== null) {
    const pts = currentProfitTargets.filter(r => parseFloat(r.price) > 0 && parseFloat(r.qty) > 0);
    if (pts.length)
      initialTarget = pts.reduce((s, r) => s + ((parseFloat(r.price) || 0) - avgEntry) * (parseFloat(r.qty) || 0) * mult, 0);
  }

  // Trade Risk
  let tradeRisk = null;
  if (avgEntry !== null) {
    const sls = currentStopLoss.filter(r => r.price !== '' && !isNaN(parseFloat(r.price)) && parseFloat(r.qty) > 0);
    if (sls.length)
      tradeRisk = sls.reduce((s, r) => s + ((parseFloat(r.price) || 0) - avgEntry) * (parseFloat(r.qty) || 0) * mult, 0);
  }

  const plannedR  = (initialTarget != null && tradeRisk != null && tradeRisk !== 0) ? initialTarget / Math.abs(tradeRisk) : null;
  const realizedR = (tradeRisk != null && tradeRisk !== 0) ? realizedPnl / Math.abs(tradeRisk) : null;

  // Percent basis — the stop loss when one is set, otherwise the full entry cost
  const usingFullCost = !(tradeRisk != null && tradeRisk !== 0);
  const riskBasis = usingFullCost
    ? (avgEntry !== null && totalBuyQty > 0 ? Math.abs(avgEntry * totalBuyQty * mult) : null)
    : Math.abs(tradeRisk);
  const closedQty = totalBuyQty - bq.reduce((s, b) => s + b.remaining, 0);
  const pnlPct = (riskBasis && totalBuyQty > 0 && closedQty > 0)
    ? realizedPnl / (riskBasis * (closedQty / totalBuyQty)) * 100
    : null;

  const fmtMoney = n => n == null ? '—' : (n >= 0 ? '+$' : '-$') + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const setEl = (id, text, color) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = text;
    el.style.color = color || 'var(--text)';
  };

  const moneyColor = n => n == null ? 'var(--text-muted)' : n >= 0 ? 'var(--green)' : 'var(--red)';
  setEl('ts-prev-target',     fmtMoney(initialTarget), moneyColor(initialTarget));
  setEl('ts-prev-risk',       fmtMoney(tradeRisk),     moneyColor(tradeRisk));
  setEl('ts-prev-planned-r',  plannedR  != null ? plannedR.toFixed(2)  + 'R' : '—', plannedR  != null ? 'var(--accent)' : 'var(--text-muted)');
  setEl('ts-prev-realized-r', realizedR != null ? realizedR.toFixed(2) + 'R' : '—', realizedR != null ? moneyColor(realizedR) : 'var(--text-muted)');
  setEl('ts-prev-pnl-pct',    fmtPnlPct(pnlPct), pnlPct != null ? moneyColor(pnlPct) : 'var(--text-muted)');

  const pctItem = document.getElementById('ts-prev-pnl-pct-item');
  if (pctItem) pctItem.title = usingFullCost
    ? 'P&L against the full entry cost — no stop loss set'
    : 'P&L against the stop-loss risk';

  const preview = document.getElementById('ts-preview');
  if (preview) preview.style.display = (initialTarget != null || tradeRisk != null || pnlPct != null) ? '' : 'none';
}

// ─── TRADE SUMMARY CALCULATION ───

function tradeItemSummaryHtml(t) {
  if (isCryptoTrade(t)) return '';
  const s = getTradeSummary(t);

  const fmtMoney = n => journalNumber(n,'pnl');
  const clr  = n => ` style="color:${n >= 0 ? 'var(--green)' : 'var(--red)'}"`;
  const row  = (lbl, val) => `<div class="ti-summary-row"><span class="ti-summary-label">${lbl}</span><span class="ti-summary-val">${val}</span></div>`;

  // Col 2 — timing (always present when legs exist)
  const timingHtml = !t.legs || !t.legs.length ? '' : [
    s.avgEntry != null ? row('Avg Entry',   `$${journalNumber(s.avgEntry,'price')}`)  : '',
    s.avgExit  != null ? row('Avg Exit',    `$${journalNumber(s.avgExit,'price')}`)   : '',
    s.entryTime        ? row('Entry Time',  escHtml(journalDateTime(s.entryTime)))         : '',
    s.exitTime         ? row('Exit Time',   escHtml(journalDateTime(s.exitTime)))          : '',
  ].join('');

  // Col 3 — targets / risk (only when profit targets or stop loss are defined)
  const metricsHtml = [
    s.initialTarget != null ? row('Initial Target', `<span${clr(s.initialTarget)}>${fmtMoney(s.initialTarget)}</span>`) : '',
    s.tradeRisk     != null ? row('Trade Risk',     `<span${clr(s.tradeRisk)}>${fmtMoney(s.tradeRisk)}</span>`)         : '',
    s.plannedR      != null ? row('Planned R',      `<span style="color:var(--accent)">${s.plannedR.toFixed(2)}R</span>`) : '',
    confirmedNetPnl(t) !== null && s.realizedR != null ? row('Realized R',     `<span${clr(s.realizedR)}>${s.realizedR.toFixed(2)}R</span>`)       : '',
  ].join('');

  return `<div class="ti-sum-timing">${timingHtml}</div>` +
         `<div class="ti-sum-metrics${metricsHtml ? '' : ' ti-sum-empty'}">${metricsHtml}</div>`;
}

// ─── TRADE FORM ───

function showForm(id) {
  // Toggle: clicking the same trade's edit button again closes the form
  if (id && id === editingId) {
    cancelForm();
    return;
  }

  editingId = id;
  tradeEntryDraftRevision = id ? tradeDraftRevision(load().find(t=>t.id===id)) : null;
  document.getElementById('form-title').textContent = id ? 'Edit Trade' : 'New Trade';

  if (id) {
    const t = load().find(x => x.id === id);
    if (!t) return;
    document.getElementById('f-sym').value     = t.symbol;
    document.getElementById('f-type').value    = t.type;
    document.getElementById('f-opttype').value = t.optionType  || 'call';
    document.getElementById('f-strike').value  = t.strikePrice || '';
    document.getElementById('f-expiry').value  = t.expiryDate  || '';
    document.getElementById('f-notes').value   = t.notes       || '';
    renderTagsInForm(t.tags         || []);
    renderMistakesInForm(t.mistakes || []);
    renderRulesInForm(t.rules       || []);
    currentProfitTargets = (t.profitTargets || []).map(pt => ({ id: uid(), price: pt.price, qty: pt.qty }));
    currentStopLoss      = (t.stopLoss      || []).map(sl => ({ id: uid(), price: sl.price, qty: sl.qty }));
    renderProfitTargets();
    renderStopLoss();

    if (t.legs && t.legs.length) {
      currentLegs = t.legs.map(l => ({
        ...l,
        date: l.date && l.date.includes('T') ? l.date : (l.date || todayStr()) + 'T09:30',
      }));
    } else {
      // Migrate legacy trade to legs
      const d = (t.date || todayStr()) + 'T09:30';
      if (t.side === 'long') {
        currentLegs = [
          { id: uid(), action: 'buy',  date: d, price: t.entryPrice, quantity: t.quantity, commission: t.commission, fees: t.fees },
          { id: uid(), action: 'sell', date: d, price: t.exitPrice,  quantity: t.quantity, commission: 0, fees: 0 },
        ];
      } else {
        currentLegs = [
          { id: uid(), action: 'sell', date: d, price: t.entryPrice, quantity: t.quantity, commission: t.commission, fees: t.fees },
          { id: uid(), action: 'buy',  date: d, price: t.exitPrice,  quantity: t.quantity, commission: 0, fees: 0 },
        ];
      }
    }
    renderLegsGrid();
  } else {
    clearForm();
  }

  setupCryptoForm(id ? load().find(t => t.id === id) : null);
  for(const key of ['crypto-entry-at','crypto-entry-price','crypto-size']) document.getElementById(key).readOnly = false;
  resetScreenshotDraft(id ? load().find(t => t.id === id) : null);
  resetExitUpdateDraft(id ? load().find(t => t.id === id) : null);
  resetUpdateImport(id ? load().find(t => t.id === id) : null);
  renderStrategyRowForForm(id);

  onTypeChange();

  document.getElementById('add-row-btn').style.display = 'none';
  const form = document.getElementById('trade-form');
  form.style.display = 'block';
  beginTradeEditorNavigation();

  document.getElementById('add-row-btn').insertAdjacentElement('afterend', form);

  form.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function hideForm() {
  document.querySelectorAll('.trade-item.is-editing').forEach(el => el.classList.remove('is-editing'));

  const form   = document.getElementById('trade-form');
  const addBtn = document.getElementById('add-row-btn');
  form.style.display   = 'none';
  addBtn.style.display = 'flex';

  // Return form to its original position (right after the Add button)
  if (form.previousElementSibling !== addBtn) {
    addBtn.insertAdjacentElement('afterend', form);
  }

  editingId = null;
  resetExitUpdateDraft(null);
  resetUpdateImport(null);
}

function cancelForm() {
  if (tradeEditorHasChanges() && !confirmJournalDiscard()) return;
  discardTradeEditorNavigation();
}

function clearForm() {
  resetScreenshotDraft(null);
  resetExitUpdateDraft(null);
  resetUpdateImport(null);
  ['f-sym', 'f-strike', 'f-expiry', 'f-notes'].forEach(id => {
    document.getElementById(id).value = '';
  });
  document.getElementById('f-type').value    = 'stock';
  document.getElementById('f-opttype').value = 'call';
  const el = document.getElementById('pnl-prev');
  el.textContent = '—';
  el.style.color = 'var(--text-muted)';
  document.getElementById('open-pos-wrap').style.display = 'none';
  currentLegs          = [];
  currentProfitTargets = [];
  currentStopLoss      = [];
  renderLegsGrid();
  renderProfitTargets();
  renderStopLoss();
  renderTagsInForm([]);
  renderMistakesInForm([]);
  renderRulesInForm([]);
}

function onTypeChange() {
  const isOpt = document.getElementById('f-type').value === 'option';
  document.getElementById('opt-fields').classList.toggle('show', isOpt);
  calcPreview();
}

function calcPreview() {
  const type = document.getElementById('f-type').value;
  const mult = type === 'option' ? 100 : 1;
  const el   = document.getElementById('pnl-prev');

  // FIFO match — same logic as getRealizationsByDate
  const buyQueue = currentLegs
    .filter(l => l.action === 'buy')
    .map(l => ({
      price:     parseFloat(l.price)      || 0,
      comm:      parseFloat(l.commission) || 0,
      fees:      parseFloat(l.fees)       || 0,
      totalQty:  parseFloat(l.quantity)   || 0,
      remaining: parseFloat(l.quantity)   || 0,
    }));

  let pnl = 0, hasData = false;
  for (const leg of currentLegs) {
    if (leg.action !== 'sell') continue;
    const sellPrice = parseFloat(leg.price)      || 0;
    const sellComm  = parseFloat(leg.commission) || 0;
    const sellFees  = parseFloat(leg.fees)       || 0;
    const sellQty   = parseFloat(leg.quantity)   || 0;
    if (sellPrice < 0 || !sellQty) continue;
    hasData = true;
    let sellLeft = sellQty, revenue = 0, buyCost = 0, buyComm = 0, buyFees = 0, matched = 0;
    for (const buy of buyQueue) {
      if (buy.remaining <= 0 || sellLeft <= 0) continue;
      const qty   = Math.min(buy.remaining, sellLeft);
      const ratio = buy.totalQty > 0 ? qty / buy.totalQty : 0;
      revenue += sellPrice * qty * mult;
      buyCost += buy.price * qty * mult;
      buyComm += buy.comm * ratio;
      buyFees += buy.fees * ratio;
      matched += qty;
      buy.remaining -= qty;
      sellLeft      -= qty;
    }
    if (matched > 0) {
      const sellRatio = sellQty > 0 ? matched / sellQty : 1;
      pnl += revenue - buyCost - sellComm * sellRatio - sellFees * sellRatio - buyComm - buyFees;
    }
  }

  if (!hasData) {
    el.textContent = '—';
    el.style.color = 'var(--text-muted)';
  } else {
    pnl = Math.round(pnl * 100) / 100;
    el.textContent = (pnl < 0 ? '-$' : '$') + Math.abs(pnl).toLocaleString('en-US', {minimumFractionDigits:2, maximumFractionDigits:2});
    el.style.color = pnl >= 0 ? 'var(--green)' : 'var(--red)';
  }

  // Show open (unmatched) position
  const openQty  = buyQueue.reduce((s, b) => s + b.remaining, 0);
  const openWrap = document.getElementById('open-pos-wrap');
  const openEl   = document.getElementById('open-pos');
  if (openQty > 0) {
    const unit = document.getElementById('f-type').value === 'option' ? 'contract' : 'share';
    openEl.textContent = `${openQty} ${unit}${openQty !== 1 ? 's' : ''} open`;
    openEl.style.color = 'var(--accent)';
    openWrap.style.display = '';
  } else {
    openWrap.style.display = 'none';
  }

  updateTSPreview();
}

let legacyTradeSaving = false;
async function saveTrade() {
  if (editingId && document.getElementById('update-import-text').value.trim()) return alert('貼付けた取引テキストは統一フォームで解析・保存してください。既存TradeへNew Entryは登録できません。');
  if (updateImportSaving || updateImportImagesBusy) return;
  if (exitUpdateSaving || exitScreenshotsBusy) return;
  if (legacyTradeSaving) return;
  if (screenshotsBusy) return alert('画像の圧縮が終わってから保存してください。');
  if (cryptoFormActive) return saveCryptoJournalTrade();
  const sym  = document.getElementById('f-sym').value.trim().toUpperCase();
  const type = document.getElementById('f-type').value;

  if (!sym)                  return alert('Please enter a symbol.');
  if (!currentLegs.length)   return alert('Please add at least one leg.');

  for (const leg of currentLegs) {
    if (!leg.date)                                                      return alert('Each leg needs a date.');
    if (leg.action !== 'sell' && !(parseFloat(leg.price) > 0))         return alert('Each leg needs a price.');
    if (leg.action === 'sell' && parseFloat(leg.price) < 0)            return alert('Price cannot be negative.');
    if (!(parseFloat(leg.quantity) > 0))                               return alert('Each leg needs a quantity greater than 0.');
  }

  const legs = currentLegs.map(l => ({
    id:         l.id,
    action:     l.action,
    date:       l.date,
    price:      parseFloat(l.price)      || 0,
    quantity:   parseFloat(l.quantity)   || 0,
    commission: parseFloat(l.commission) || 0,
    fees:       parseFloat(l.fees)       || 0,
  }));

  const tradeDate = datetimeToDateStr(legs[0].date);

  const trade = {
    ...(editingId ? load().find(t => t.id === editingId) : {}),
    ...(screenshotDraft.length || (editingId && load().find(t => t.id === editingId)?.screenshots !== undefined) ? { screenshots: screenshotsAsBlobs(screenshotDraft) } : {}),
    date:          tradeDate,
    symbol:        sym,
    type,
    legs,
    notes:         document.getElementById('f-notes').value.trim(),
    tags:          getCheckedTagIds(),
    mistakes:      getCheckedMistakeIds(),
    rules:         getCheckedRuleIds(),
    profitTargets: currentProfitTargets
      .map(r => ({ price: parseFloat(r.price) || 0, qty: parseFloat(r.qty) || 0 }))
      .filter(r => r.price > 0 && r.qty > 0),
    stopLoss:      currentStopLoss
      .filter(r => r.price !== '' && !isNaN(parseFloat(r.price)) && parseFloat(r.qty) > 0)
      .map(r => ({ price: parseFloat(r.price), qty: parseFloat(r.qty) })),
  };

  if (type === 'option') {
    trade.optionType  = document.getElementById('f-opttype').value;
    trade.strikePrice = parseFloat(document.getElementById('f-strike').value) || 0;
    trade.expiryDate  = document.getElementById('f-expiry').value;
  }

  const previousId = editingId, generation = updateImportGeneration;
  trade.id = previousId || uid();
  legacyTradeSaving = true;
  const saveButton = document.querySelector('#trade-form button[onclick="saveTrade()"]');
  saveButton.disabled = true;
  try {
    Object.assign(trade, applyExitUpdateDraft(trade));
    validateScreenshots(trade.screenshots);
    validateTradeEvents(trade.events);
    validateTradeSummary(trade);
    if(previousId) await replaceTradeDraftAtomic(trade, tradeEntryDraftRevision);
    else await dbPut('trades', trade);
  } catch (error) {
    console.error('[TJ] Trade save failed:', error);
    if (!_tjUnavailable) alert('保存できませんでした。既存のトレードは変更していません。');
    return;
  } finally { legacyTradeSaving = false; saveButton.disabled = false; }
  _trades = previousId ? load().map(t => t.id === previousId ? trade : t) : [...load(), trade];
  if (generation !== updateImportGeneration) { renderStats(); renderCalendar(); if (state.view === 'trades') renderTrades(); return; }
  hideForm();
  clearForm();

  if (!activeWeekStart) activeDate = tradeDate;
  refreshCurrentModal();
  renderStats();
  renderCalendar();
  if (state.view === 'trades') renderTrades();
  completeTradeEditorNavigation(trade.id, !previousId);
}

async function deleteTrade(id) {
  if (!confirm('Delete this trade?')) return;
  try { await dbDelete('trades', id); }
  catch (error) { console.error('[TJ] Trade delete failed:', error); return; }
  _trades = load().filter(t => t.id !== id);
  if (activeTradeDetailId === id) closeTradeDetail();
  if (typeof cleanupStrategiesForDeletedTrade === 'function') {
    cleanupStrategiesForDeletedTrade(id);
  }
  refreshCurrentModal();
  renderStats();
  renderCalendar();
  if (state.view === 'trades') renderTrades();
}

// ─── TRADING RULES ───

function renderRulesInForm(checkedIds = []) {
  const rules = loadRules();
  const list  = document.getElementById('f-rules-list');
  if (!rules.length) {
    list.innerHTML = '<div class="rules-empty">No rules yet — add one below.</div>';
    return;
  }
  list.innerHTML = rules.map(r => `
    <div class="rule-item" id="rule-row-${r.id}">
      <input type="checkbox" class="rule-check" value="${r.id}" ${checkedIds.includes(r.id) ? 'checked' : ''}>
      <span class="rule-text">${escHtml(r.text)}</span>
      <button class="rule-icon-btn" type="button" onclick="startEditRule('${r.id}',event)" title="Edit rule">&#9998;</button>
      <button class="rule-del-btn" type="button" onclick="deleteRule('${r.id}',event)" title="Remove rule">&#10005;</button>
    </div>`
  ).join('');
}

function startEditRule(id, e) {
  e.preventDefault();
  e.stopPropagation();
  const row  = document.getElementById(`rule-row-${id}`);
  const rule = loadRules().find(r => r.id === id);
  if (!row || !rule) return;
  const checked = row.querySelector('.rule-check').checked;
  row.innerHTML = `
    <input type="checkbox" class="rule-check" value="${id}" ${checked ? 'checked' : ''}>
    <input type="text" class="rule-edit-input" value="${escHtml(rule.text)}"
      onkeydown="onRuleEditKey('${id}',event)" onclick="event.stopPropagation()">
    <button class="rule-icon-btn rule-save-btn" type="button" onclick="saveRuleEdit('${id}',event)" title="Save">&#10003;</button>
    <button class="rule-del-btn" type="button" onclick="cancelRuleEdit(event)" title="Cancel">&#10005;</button>`;
  row.querySelector('.rule-edit-input').focus();
}

function onRuleEditKey(id, e) {
  if (e.key === 'Enter')  { e.preventDefault(); saveRuleEdit(id, e); }
  if (e.key === 'Escape') { e.preventDefault(); cancelRuleEdit(e); }
}

function saveRuleEdit(id, e) {
  e.preventDefault();
  e.stopPropagation();
  const row  = document.getElementById(`rule-row-${id}`);
  const text = row.querySelector('.rule-edit-input').value.trim();
  if (!text) return;
  const rules = loadRules();
  const idx   = rules.findIndex(r => r.id === id);
  if (idx !== -1) rules[idx].text = text;
  saveRules(rules);
  renderRulesInForm(getCheckedRuleIds());
}

function cancelRuleEdit(e) {
  e.preventDefault();
  e.stopPropagation();
  renderRulesInForm(getCheckedRuleIds());
}

function getCheckedRuleIds() {
  return Array.from(document.querySelectorAll('.rule-check:checked')).map(el => el.value);
}

function addRuleOnTheFly() {
  const input = document.getElementById('f-new-rule');
  const text  = input.value.trim();
  if (!text) return;
  const rules = loadRules();
  rules.push({ id: uid(), text });
  saveRules(rules);
  input.value = '';
  renderRulesInForm(getCheckedRuleIds());
}

function deleteRule(id, e) {
  e.preventDefault();
  e.stopPropagation();
  if (!confirm('Remove this rule from all future trades?')) return;
  saveRules(loadRules().filter(r => r.id !== id));
  renderRulesInForm(getCheckedRuleIds());
}

// ─── CUSTOM TAGS ───

function renderTagsInForm(checkedIds = []) {
  const tags = loadTags();
  const list = document.getElementById('f-tags-list');
  if (!tags.length) {
    list.innerHTML = '<div class="tags-empty">No tags yet — add one below.</div>';
    return;
  }
  list.innerHTML = tags.map(tg => `
    <div class="tag-item" id="tag-row-${tg.id}">
      <input type="checkbox" class="tag-check" value="${tg.id}" ${checkedIds.includes(tg.id) ? 'checked' : ''}>
      <span class="tag-text">${escHtml(tg.text)}</span>
      <button class="tag-icon-btn" type="button" onclick="startEditTag('${tg.id}',event)" title="Edit tag">&#9998;</button>
      <button class="tag-del-btn"  type="button" onclick="deleteTag('${tg.id}',event)"   title="Remove tag">&#10005;</button>
    </div>`
  ).join('');
}

function startEditTag(id, e) {
  e.preventDefault();
  e.stopPropagation();
  const row = document.getElementById(`tag-row-${id}`);
  const tag = loadTags().find(tg => tg.id === id);
  if (!row || !tag) return;
  const checked = row.querySelector('.tag-check').checked;
  row.innerHTML = `
    <input type="checkbox" class="tag-check" value="${id}" ${checked ? 'checked' : ''}>
    <input type="text" class="tag-edit-input" value="${escHtml(tag.text)}"
      onkeydown="onTagEditKey('${id}',event)" onclick="event.stopPropagation()">
    <button class="tag-icon-btn tag-save-btn" type="button" onclick="saveTagEdit('${id}',event)" title="Save">&#10003;</button>
    <button class="tag-del-btn" type="button" onclick="cancelTagEdit(event)" title="Cancel">&#10005;</button>`;
  row.querySelector('.tag-edit-input').focus();
}

function onTagEditKey(id, e) {
  if (e.key === 'Enter')  { e.preventDefault(); saveTagEdit(id, e); }
  if (e.key === 'Escape') { e.preventDefault(); cancelTagEdit(e); }
}

function saveTagEdit(id, e) {
  e.preventDefault();
  e.stopPropagation();
  const row  = document.getElementById(`tag-row-${id}`);
  const text = row.querySelector('.tag-edit-input').value.trim();
  if (!text) return;
  const tags = loadTags();
  const idx  = tags.findIndex(tg => tg.id === id);
  if (idx !== -1) tags[idx].text = text;
  saveTags(tags);
  renderTagsInForm(getCheckedTagIds());
}

function cancelTagEdit(e) {
  e.preventDefault();
  e.stopPropagation();
  renderTagsInForm(getCheckedTagIds());
}

function getCheckedTagIds() {
  return Array.from(document.querySelectorAll('.tag-check:checked')).map(el => el.value);
}

function addTagOnTheFly() {
  const input = document.getElementById('f-new-tag');
  const text  = input.value.trim();
  if (!text) return;
  const tags = loadTags();
  tags.push({ id: uid(), text });
  saveTags(tags);
  input.value = '';
  renderTagsInForm(getCheckedTagIds());
}

function deleteTag(id, e) {
  e.preventDefault();
  e.stopPropagation();
  if (!confirm('Remove this tag?')) return;
  saveTags(loadTags().filter(tg => tg.id !== id));
  renderTagsInForm(getCheckedTagIds());
}

// ─── MISTAKES ───

function renderMistakesInForm(checkedIds = []) {
  const mistakes = loadMistakes();
  const list = document.getElementById('f-mistakes-list');
  if (!mistakes.length) {
    list.innerHTML = '<div class="mistakes-empty">No mistakes yet — add one below.</div>';
    return;
  }
  list.innerHTML = mistakes.map(m => `
    <div class="mistake-item" id="mistake-row-${m.id}">
      <input type="checkbox" class="mistake-check" value="${m.id}" ${checkedIds.includes(m.id) ? 'checked' : ''}>
      <span class="mistake-text">${escHtml(m.text)}</span>
      <button class="mistake-icon-btn" type="button" onclick="startEditMistake('${m.id}',event)" title="Edit mistake">&#9998;</button>
      <button class="mistake-del-btn"  type="button" onclick="deleteMistake('${m.id}',event)"   title="Remove mistake">&#10005;</button>
    </div>`
  ).join('');
}

function startEditMistake(id, e) {
  e.preventDefault();
  e.stopPropagation();
  const row     = document.getElementById(`mistake-row-${id}`);
  const mistake = loadMistakes().find(m => m.id === id);
  if (!row || !mistake) return;
  const checked = row.querySelector('.mistake-check').checked;
  row.innerHTML = `
    <input type="checkbox" class="mistake-check" value="${id}" ${checked ? 'checked' : ''}>
    <input type="text" class="mistake-edit-input" value="${escHtml(mistake.text)}"
      onkeydown="onMistakeEditKey('${id}',event)" onclick="event.stopPropagation()">
    <button class="mistake-icon-btn mistake-save-btn" type="button" onclick="saveMistakeEdit('${id}',event)" title="Save">&#10003;</button>
    <button class="mistake-del-btn" type="button" onclick="cancelMistakeEdit(event)" title="Cancel">&#10005;</button>`;
  row.querySelector('.mistake-edit-input').focus();
}

function onMistakeEditKey(id, e) {
  if (e.key === 'Enter')  { e.preventDefault(); saveMistakeEdit(id, e); }
  if (e.key === 'Escape') { e.preventDefault(); cancelMistakeEdit(e); }
}

function saveMistakeEdit(id, e) {
  e.preventDefault();
  e.stopPropagation();
  const row  = document.getElementById(`mistake-row-${id}`);
  const text = row.querySelector('.mistake-edit-input').value.trim();
  if (!text) return;
  const mistakes = loadMistakes();
  const idx      = mistakes.findIndex(m => m.id === id);
  if (idx !== -1) mistakes[idx].text = text;
  saveMistakes(mistakes);
  renderMistakesInForm(getCheckedMistakeIds());
}

function cancelMistakeEdit(e) {
  e.preventDefault();
  e.stopPropagation();
  renderMistakesInForm(getCheckedMistakeIds());
}

function getCheckedMistakeIds() {
  return Array.from(document.querySelectorAll('.mistake-check:checked')).map(el => el.value);
}

function addMistakeOnTheFly() {
  const input = document.getElementById('f-new-mistake');
  const text  = input.value.trim();
  if (!text) return;
  const mistakes = loadMistakes();
  mistakes.push({ id: uid(), text });
  saveMistakes(mistakes);
  input.value = '';
  renderMistakesInForm(getCheckedMistakeIds());
}

function deleteMistake(id, e) {
  e.preventDefault();
  e.stopPropagation();
  if (!confirm('Remove this mistake?')) return;
  saveMistakes(loadMistakes().filter(m => m.id !== id));
  renderMistakesInForm(getCheckedMistakeIds());
}
