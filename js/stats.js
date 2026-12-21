function renderStats() {
  if (typeof marketObserveTrades === 'function') marketObserveTrades();
  const trades = applyGlobalFilter(load());
  const s = computeStats(trades);
  const financials = getPeriodFinancials(trades, '0000-01-01', '9999-12-31');
  const f = n => journalNumber(n,'pnl');
  const c = financials.coverage;
  const known = financials.netRealizedPnl !== null;
  const pnlCls = financials.netRealizedPnl > 0 ? 'pos' : financials.netRealizedPnl < 0 ? 'neg' : 'neu';
  const cards = [
    ['Net P&L', `<strong class="${known ? pnlCls : 'neu'}">${known ? f(financials.netRealizedPnl) + (c.net.missing ? '（部分集計）' : '') : '未確定'}</strong>
      <p class="pnl-count">確定 ${c.net.known} / 未確定 ${c.net.missing}件</p>
      <div class="journal-stat-twins"><small>Gross P&L<br>${periodPnlLabel(financials.grossRealizedPnl,c.gross)}</small><small>Total Fees<br>${periodPnlLabel(financials.totalFees,c.fees,'fee')}</small></div>
      ${pnlPendingDetails(financials.pending)}`],
    ['Win Rate', `<span class="neu">${s.winRate===null?'—':s.winRate+'%'}</span><meter min="0" max="100" value="${Number(s.winRate)}"></meter><small class="pnl-count">Net確定Closed ${s.classifiedCount}件 / 未確定Closed ${s.unconfirmedClosed}件</small>`],
    ['Profit Factor', `<span class="neu">${s.pf}</span>`],
    ['Avg Win', `<span class="pos">${journalNumber(s.avgWinValue,'pnl')}</span>`],
    ['Avg Loss', `<span class="neg">${journalNumber(s.avgLossValue == null ? null : -s.avgLossValue,'pnl')}</span>`],
    ['取引件数', `<div class="journal-stat-counts">
      <small>Total Trades<br>${s.total}</small>
      <small>Closed<br>${trades.filter(t => getResolvedTradeState(t).status === 'Closed').length}</small>
      <small>Open<br>${trades.filter(t => getResolvedTradeState(t).status === 'Open').length}</small></div>`],
    ['Wins', `<span class="pos">${s.wins}</span>`],
    ['Losses', `<span class="neg">${s.losses}</span>`],
  ];
  if (financials.registeredCount) cards.push([UNKNOWN_BASIS_PNL_LABEL, f(financials.registeredPnl) + ' · ' + financials.registeredCount + '件']);
  if (s.invalid) cards.push(['Invalid（集計対象外）', `<span>${s.invalid}</span>`]);
  const render = ([label,value], index) => `<div class="stat-card ${index === 0 ? 'stat-primary' : index === 5 ? 'stat-count-card' : ''}">
    <div class="stat-label">${label}</div><div class="stat-value">${value}</div></div>`;
  const bar = document.getElementById('stats-bar');
  const expanded = bar.querySelector('.journal-stat-extra')?.open;
  bar.innerHTML = cards.slice(0,6).map(render).join('') +
    `<details class="journal-stat-extra" ${expanded ? 'open' : ''}><summary>成績の詳細</summary>
    <div>${cards.slice(6).map((card,index) => render(card,index+6)).join('')}</div></details>`;
}
