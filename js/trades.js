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

  const perPageBtns = [50, 100, 200, 250].map(n =>
    `<button class="tpg-size${n === tradePageSize ? ' active' : ''}" onclick="setTradePageSize(${n})">${n}</button>`
  ).join('');

  return `<div class="trades-pagination">
    <div class="tpg-left">
      <button class="tpg-nav" onclick="setTradePage(${tradePage - 1})" ${tradePage === 1 ? 'disabled' : ''}>&#8592; Prev</button>
      <div class="tpg-pages">${pageButtons}</div>
      <button class="tpg-nav" onclick="setTradePage(${tradePage + 1})" ${tradePage === totalPages ? 'disabled' : ''}>Next &#8594;</button>
    </div>
    <div class="tpg-right">
      <span class="tpg-info">Showing <strong>${start}–${end}</strong> of <strong>${total}</strong> trade${total !== 1 ? 's' : ''}</span>
      <div class="tpg-sizes">
        <span class="tpg-size-label">Per page:</span>
        ${perPageBtns}
      </div>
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
    let va = sortField === 'pnl' ? getPnl(a) : sortField === 'date' ? getTradeEntryDatetime(a) : (a[sortField] ?? '');
    let vb = sortField === 'pnl' ? getPnl(b) : sortField === 'date' ? getTradeEntryDatetime(b) : (b[sortField] ?? '');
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
  if (pgBot) pgBot.innerHTML = pgHTML;

  const tbody = document.getElementById('trades-body');
  if (!total) {
    tbody.innerHTML = `<tr class="empty-row"><td colspan="12">No trades found. Click a calendar day or use "+ Add Trade" to get started.</td></tr>`;
    return;
  }

  // Slice to current page
  const start = (tradePage - 1) * tradePageSize;
  trades = trades.slice(start, start + tradePageSize);

  const allMistakes = loadMistakes();
  const allRules    = loadRules();
  const allTags     = loadTags();

  const pageOffset = (tradePage - 1) * tradePageSize;
  tbody.innerHTML = trades.map((t, i) => {
    const pnl    = getPnl(t);
    const pnlCls = pnl == null ? 'neu' : pnl >= 0 ? 'pos' : 'neg';
    const resolved = getResolvedTradeState(t);
    const pnlStr = resolved && !resolved.isValid ? '—' : tradePnlDisplay(resolved, pnl, n => (n >= 0 ? '+$' : '-$') + (isCryptoTrade(t) || hasResolvedTradeState(t) ? journalAmount(n, [t]) : Math.abs(n).toFixed(2)));
    const pnlPct = getPnlPct(t);
    const [y, m, d] = getTradeEntryDatetime(t).split('T')[0].split('-');
    const dateStr = `${m}/${d}/${y}`;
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
    const value = formatJournalDisplayNumber;
    const exit = resolved.status === 'Open' ? '保有中' : resolved.lastExitDatetime?.replace('T',' ') ?? '—';
    const summary = [
      ['Avg Entry',resolved.averageEntryPrice], ['Final Exit',resolved.status === 'Open' ? null : resolved.lastExitPrice],
      [resolved.status === 'Open' ? '残数量' : '総Entry数量',resolved.status === 'Open' ? resolved.remainingQuantity : resolved.totalEntryQuantity],
    ].filter(([,n]) => Number.isFinite(n));
    const net = Number.isFinite(resolved.netRealizedPnl) ? value(resolved.netRealizedPnl) : '未確定';
    return `<tr class="journal-trade-row status-${status.key}">
      <td class="col-rownum-cell">${pageOffset + i + 1}</td>
      <td><span class="journal-table-date">${dateStr}</span><span class="journal-card-dates">Entry ${escHtml(getTradeEntryDatetime(t).replace('T',' '))}<br>Exit ${escHtml(exit)}</span></td>
      <td><div class="journal-trade-name"><button type="button" data-journal-trade="${escHtml(t.id)}"><strong>${escHtml(t.symbol)}</strong></button>${journalStatusHtml(resolved)}</div>${stratPill}${cryptoTradeSummary(t)}${!isCryptoTrade(t) && resolved ? resolvedTradeSummaryHtml(t) : ''}</td>
      <td>${sideLabel}</td>
      <td>${typeLbl}</td>
      <td>${legsSummary(t)}</td>
      <td class="${pnlCls}" style="font-weight:700"><div class="journal-card-net"><small>Net P&L</small><strong>${net}</strong></div><span class="journal-legacy-pnl">${pnlStr}</span>${pnlPct !== null ? `<div class="trade-pnl-pct" title="${RISK_BASIS_HINT}">${fmtPnlPct(pnlPct)}</div>` : ''}</td>
      <td>${mistakePills ? `<div class="trade-pills-wrap">${mistakePills}</div>` : '<span class="trade-pills-empty">—</span>'}</td>
      <td>${rulePills   ? `<div class="trade-pills-wrap">${rulePills}</div>`   : '<span class="trade-pills-empty">—</span>'}</td>
      <td>${tagPills    ? `<div class="trade-pills-wrap">${tagPills}</div>`    : '<span class="trade-pills-empty">—</span>'}</td>
      <td style="max-width:180px;overflow:hidden;text-overflow:ellipsis;color:var(--text-muted)">${t.notes ? escHtml(t.notes) : '—'}</td>
      <td>
        <div style="display:flex;gap:5px">
          <button class="icon-btn" onclick="editFromTable('${t.id}')" title="Edit">&#9998;</button>
          <button class="icon-btn del" onclick="deleteTrade('${t.id}')" title="Delete">&#128465;</button>
        </div>
      </td>
      <td class="journal-card-supplement">
        ${summary.length ? '<dl class="journal-card-values">' + summary.map(([label,n]) => '<div><dt>' + label + '</dt><dd>' + value(n) + '</dd></div>').join('') + '</dl>' : ''}
        <span>${(t.events?.length ?? 0) + (getLegacyEntryBaseline(t) && !t.events?.some(e=>e.type==='Entry') ? 1 : 0)} 約定 · ${t.screenshots?.length ?? 0} 画像</span>
        <details><summary>補足詳細</summary><dl class="journal-card-values"><div><dt>Gross</dt><dd>${value(resolved.grossRealizedPnl)}</dd></div><div><dt>Fees</dt><dd>${value(resolved.totalFees)}</dd></div></dl>
        ${mistakePills}${rulePills}${tagPills}${t.notes ? '<p>' + escHtml(t.notes) + '</p>' : ''}</details></td>
    </tr>`;
  }).join('');
  tbody.querySelectorAll('[data-journal-trade]').forEach(button => {
    button.onclick = () => openTradeDetail(button.dataset.journalTrade);
    button.closest('tr').addEventListener('click', event => {
      if (!event.target.closest('button,a,summary,details,input,select,textarea') && isSimpleJournal()) openTradeDetail(button.dataset.journalTrade);
    });
  });
  // Labels for the same table when presented as stacked cards on a phone.
  const labels = ['番号', '日付', '銘柄', '方向', '種類', '売買回数', '損益', 'ミス', 'ルール', 'タグ', 'メモ', '操作'];
  tbody.querySelectorAll('tr').forEach(row => {
    Array.from(row.cells).forEach((cell, index) => { cell.dataset.label = labels[index]; });
  });
}
