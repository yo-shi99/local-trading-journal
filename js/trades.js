let sortField = 'date', sortDir = 'desc';
let tradePage     = 1;
let tradePageSize = 100;

function sortBy(field) {
  sortDir = sortField === field ? (sortDir === 'asc' ? 'desc' : 'asc') : 'desc';
  sortField = field;
  tradePage = 1;
  renderTrades();
}

function setTradePage(p) {
  tradePage = p;
  renderTrades();
  document.getElementById('view-trades')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function setTradePageSize(n) {
  tradePageSize = n;
  tradePage = 1;
  dbPutSetting('tradePageSize', n).catch(console.error);
  renderTrades();
}

function _buildPaginationHTML(total, totalPages) {
  if (total === 0) return '';
  const start = (tradePage - 1) * tradePageSize + 1;
  const end   = Math.min(tradePage * tradePageSize, total);

  // Page number buttons — show up to 7: first, last, current ±2, ellipsis
  const pages = [];
  for (let i = 1; i <= totalPages; i++) {
    if (i === 1 || i === totalPages || (i >= tradePage - 2 && i <= tradePage + 2)) {
      pages.push(i);
    } else if (pages[pages.length - 1] !== '…') {
      pages.push('…');
    }
  }

  const pageButtons = pages.map(p =>
    p === '…'
      ? `<span class="tpg-ellipsis">…</span>`
      : `<button class="tpg-page${p === tradePage ? ' active' : ''}" onclick="setTradePage(${p})">${p}</button>`
  ).join('');

  return `<div class="trades-pagination">
    <div class="tpg-left" ${totalPages === 1 ? 'hidden' : ''}>
      <button class="tpg-nav" onclick="setTradePage(${tradePage - 1})" ${tradePage === 1 ? 'disabled' : ''}>&#8592; Prev</button>
      <div class="tpg-pages">${pageButtons}</div>
      <button class="tpg-nav" onclick="setTradePage(${tradePage + 1})" ${tradePage === totalPages ? 'disabled' : ''}>Next &#8594;</button>
    </div>
    <div class="tpg-right">
      <span class="tpg-info">Showing <strong>${start}–${end}</strong> of <strong>${total}</strong> trade${total !== 1 ? 's' : ''}</span>
      <label>表示件数 <select aria-label="1ページあたりの表示件数" onchange="setTradePageSize(Number(this.value))">
        ${[50,100,200,250].map(n=>`<option ${n===tradePageSize?'selected':''}>${n}</option>`).join('')}</select></label>
    </div>
  </div>`;
}

function legsSummary(t) {
  if (hasResolvedTradeState(t)) { const s = getResolvedTradeState(t); return `${escHtml(s.status)} · ${s.remainingQuantity ?? '—'} remaining`; }
  if (!t.legs || !t.legs.length) {
    // Legacy
    return `<span class="badge b-${t.side}">${t.side === 'long' ? 'Long' : 'Short'}</span>
            <span style="margin-left:6px;color:var(--text-muted);font-size:12px">${t.quantity} ${t.type === 'option' ? 'c' : 'sh'}</span>`;
  }
  const buys  = t.legs.filter(l => l.action === 'buy').length;
  const sells = t.legs.filter(l => l.action === 'sell').length;
  const parts = [];
  if (buys)  parts.push(`<span class="badge b-buy-sm">${buys}B</span>`);
  if (sells) parts.push(`<span class="badge b-sell-sm">${sells}S</span>`);
  return parts.join(' ');
}

function setJournalDensity(value) {
  const density = value === 'compact' ? 'compact' : 'standard';
  document.getElementById('view-trades').dataset.density = density;
  document.getElementById('journal-density').value = density;
  try { localStorage.setItem('ltj-journal-density', density); } catch { /* Preference is optional. */ }
}

function renderTrades() {
  try { setJournalDensity(localStorage.getItem('ltj-journal-density')); } catch { setJournalDensity('standard'); }
  let trades = applyGlobalFilter(load());

  trades.sort((a, b) => {
    let va = sortField === 'pnl' ? (confirmedNetPnl(a) ?? -Infinity) : sortField === 'date' ? getTradeEntryDatetime(a) : (a[sortField] ?? '');
    let vb = sortField === 'pnl' ? (confirmedNetPnl(b) ?? -Infinity) : sortField === 'date' ? getTradeEntryDatetime(b) : (b[sortField] ?? '');
    if (va < vb) return sortDir === 'asc' ? -1 : 1;
    if (va > vb) return sortDir === 'asc' ?  1 : -1;
    return 0;
  });

  const total      = trades.length;
  const totalPages = Math.max(1, Math.ceil(total / tradePageSize));
  if (tradePage > totalPages) tradePage = totalPages;

  const pgHTML = _buildPaginationHTML(total, totalPages);
  const pgTop  = document.getElementById('trades-pg-top');
  const pgBot  = document.getElementById('trades-pg-bot');
  if (pgTop) pgTop.innerHTML = pgHTML;
  if (pgBot) pgBot.innerHTML = totalPages > 1 ? pgHTML : '';

  document.getElementById("journal-trade-count").textContent = total + "件";
  const tbody = document.getElementById('trades-body');
  if (!total) {
    tbody.innerHTML = `<tr class="empty-row"><td colspan="1">No trades found. Click a calendar day or use "+ Add Trade" to get started.</td></tr>`;
    return;
  }

  // Slice to current page
  const start = (tradePage - 1) * tradePageSize;
  trades = trades.slice(start, start + tradePageSize);

  const allMistakes = loadMistakes();
  const allRules    = loadRules();
  const allTags     = loadTags();

  tbody.innerHTML = trades.map(t => {
    const resolved = getResolvedTradeState(t);
    const pnlPct = getPnlPct(t);
    const typeLbl = t.type === 'option'
      ? `<span class="badge b-option">${(t.optionType||'OPT').toUpperCase()} $${t.strikePrice||'?'}</span>
         ${t.expiryDate ? `<span style="font-size:11px;color:var(--text-muted);margin-left:4px">exp ${fmtExpiry(t.expiryDate)}</span>` : ''}`
      : `<span class="badge b-stock">Stock</span>`;

    const sideLabel = (() => {
      if (t.legs && t.legs.length) {
        const first = t.legs[0].action;
        return first === 'buy'
          ? `<span class="badge b-long">Long</span>`
          : `<span class="badge b-short">Short</span>`;
      }
      return t.side === 'long'
        ? `<span class="badge b-long">Long</span>`
        : `<span class="badge b-short">Short</span>`;
    })();

    const mistakePills = (t.mistakes || [])
      .map(id => { const m = allMistakes.find(x => x.id === id); return m ? `<span class="trade-mistake-badge">${escHtml(m.text)}</span>` : null; })
      .filter(Boolean).join(' ');

    const rulePills = (t.rules || [])
      .map(id => { const r = allRules.find(x => x.id === id); return r ? `<span class="trade-rule-badge">${escHtml(r.text)}</span>` : null; })
      .filter(Boolean).join(' ');

    const tagPills = (t.tags || [])
      .map(id => { const tg = allTags.find(x => x.id === id); return tg ? `<span class="trade-tag-badge">${escHtml(tg.text)}</span>` : null; })
      .filter(Boolean).join(' ');

    const strat = (typeof getStrategyForTrade === 'function') ? getStrategyForTrade(t.id) : null;
    const stratPill = strat
      ? `<div class="trade-strategy-badge" style="display:inline-flex;margin-top:3px;font-size:10px" title="Part of strategy: ${escHtml(strat.strategyType)}${strat.label ? ' — ' + escHtml(strat.label) : ''}">&#128279; ${escHtml(strat.strategyType)}</div>`
      : '';

    const status = journalTradeStatus(resolved);
    const open = resolved.status === 'Open';
    const [startDate,exitDate] = journalTradeDates(getTradeEntryDatetime(t),resolved.lastExitDatetime);
    const net = resolved.netRealizedPnl;
    const amount = net ?? registeredUnknownPnl(resolved);
    const metrics = [['Avg Entry',resolved.averageEntryPrice,'price'],['Final Exit',open ? null : resolved.lastExitPrice,'price'],
      [open ? '残数量' : '総数量',open ? resolved.remainingQuantity : resolved.totalEntryQuantity,'quantity']];
    const facts = metrics.map(([label,n,kind]) => `<div><dt>${label}</dt><dd>${journalNumber(n,kind)}</dd></div>`).join('');
    const count = (t.events?.length ?? 0) + (getLegacyEntryBaseline(t) && !t.events?.some(e=>e.type==='Entry') ? 1 : 0);
    return `<tr class="journal-trade-row status-${status.key}"><td class="journal-card-cell">
      <div class="journal-trade-name"><div><button type="button" data-journal-trade="${escHtml(t.id)}"><strong>${escHtml(t.symbol)}</strong></button> ${sideLabel}</div>${journalStatusHtml(resolved)}</div>
      <div class="journal-card-mid"><div>${escHtml(startDate)}<br>〜 ${escHtml(open ? '保有中' : exitDate)}</div>
      <div class="journal-card-net ${amount == null ? 'neu' : amount >= 0 ? 'pos' : 'neg'}"><small>${net == null && amount != null ? UNKNOWN_BASIS_PNL_LABEL : 'Net P&L'}</small><strong>${!resolved.isValid ? '—' : amount == null ? '未確定' : journalNumber(amount,'pnl')}</strong></div></div>
      <div class="journal-card-supplement"><dl class="journal-card-values">${facts}</dl>
      <details><summary><span>${count}約定 · ${t.screenshots?.length ?? 0}画像</span>補足詳細</summary>
      <dl class="journal-card-values"><div><dt>Gross P&L</dt><dd>${journalTradeFinancialValue(resolved,'grossRealizedPnl')}</dd></div>
      <div><dt>Total Fees</dt><dd>${journalTradeFinancialValue(resolved,'totalFees')}</dd></div><div><dt>残数量</dt><dd>${journalNumber(resolved.remainingQuantity)}</dd></div></dl>
      <p>${tradeModeLabel(t)} · ${resolved.status} ${typeLbl} ${stratPill} ${escHtml(t.cryptoJournal?.strategy==='その他' ? t.cryptoJournal.strategyOther : t.cryptoJournal?.strategy ?? '')} ${pnlPct !== null ? fmtPnlPct(pnlPct) : ''}</p>
      ${mistakePills}${rulePills}${tagPills}${t.notes ? '<p>' + escHtml(t.notes) + '</p>' : ''}
      <div><button class="icon-btn" data-card-edit title="Edit">編集</button> <button class="icon-btn del" data-card-delete title="Delete">削除</button></div></details></div></td></tr>`;
  }).join('');
  tbody.querySelectorAll('[data-journal-trade]').forEach(button => {
    const id = button.dataset.journalTrade;
    const row = button.closest('tr');
    button.onclick = () => openTradeDetail(id);
    row.querySelector('[data-card-edit]').onclick = () => editFromTable(id);
    row.querySelector('[data-card-delete]').onclick = () => deleteTrade(id);
    row.addEventListener('click', event => {
      if (!event.target.closest('button,a,summary,details,input,select,textarea')) openTradeDetail(id);
    });
  });
}
