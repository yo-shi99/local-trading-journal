function renderStats() {
  const trades = applyGlobalFilter(load());
  const s = computeStats(trades);
  const financials = getPeriodFinancials(trades, '0000-01-01', '9999-12-31');
  const f = n => journalNumber(n,'pnl');
  const booked = n => financials.pnlIncomplete ? financials.hasRecordedPnl ? f(n) + '（登録済み分）' : '未確定' : f(n);
  const pnlCls = s.totalPnl > 0 ? 'pos' : s.totalPnl < 0 ? 'neg' : 'neu';
  const known = financials.netRealizedPnl !== null;
  const cards = [
    ['Net P&L', `<strong class="${known ? pnlCls : 'neu'}">${known ? f(financials.netRealizedPnl) : '未確定'}</strong>
      <div class="journal-stat-twins"><small>Gross P&L<br>${booked(financials.grossRealizedPnl)}</small><small>Fees<br>${journalNumber(financials.totalFees,'fee')}</small></div>`],
    ['Win Rate', `<span class="neu">${s.winRate}%</span><meter min="0" max="100" value="${parseFloat(s.winRate) || 0}"></meter>`],
    ['Profit Factor', `<span class="neu">${s.pf}</span>`],
    ['Avg Win', `<span class="pos">${journalNumber(s.avgWinValue,'pnl')}</span>`],
    ['Avg Loss', `<span class="neg">${journalNumber(s.avgLossValue == null ? null : -s.avgLossValue,'pnl')}</span>`],
    ['取引件数', `<div class="journal-stat-counts">
      <small>Total Trades<br>${s.total}</small>
      <small>Closed<br>${trades.filter(t => getResolvedTradeState(t).status === 'Closed').length}</small>
      <small>Open<br>${trades.filter(t => getResolvedTradeState(t).status === 'Open').length}</small></div>`],
    ['Wins', `<span class="pos">${s.wins}</span>`],
    ['Losses', `<span class="neg">${s.losses}</span>`],
    ['Realized P&L', `<span title="Net確定時はNet、未登録・未確定時は従来値" class="${pnlCls}">${booked(s.totalPnl)}</span>`],
  ];
  if (!known) cards.push(['Net P&Lが未確定', financials.pnlIncomplete ? '実現損益に未登録の約定があります。' : '手数料または対象となる実現損益が揃っていません。']);
  if (s.invalid) cards.push(['Invalid（集計対象外）', `<span>${s.invalid}</span>`]);
  const render = ([label,value], index) => `<div class="stat-card ${index === 0 ? 'stat-primary' : index === 5 ? 'stat-count-card' : ''}">
    <div class="stat-label">${label}</div><div class="stat-value">${value}</div></div>`;
  const bar = document.getElementById('stats-bar');
  const expanded = bar.querySelector('details')?.open;
  bar.innerHTML = cards.slice(0,6).map(render).join('') +
    `<details class="journal-stat-extra" ${expanded ? 'open' : ''}><summary>成績の詳細</summary>
    <div>${cards.slice(6).map((card,index) => render(card,index+6)).join('')}</div></details>`;
}
