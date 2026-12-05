function renderStats() {
  const trades = applyGlobalFilter(load());
  const s = computeStats(trades);
  const financials = getPeriodFinancials(trades, '0000-01-01', '9999-12-31');
  const f = (n) => {
    if (n === null) return '—';
    const abs = journalAmount(n, load());
    return (n < 0 ? '-$' : '$') + abs;
  };
  const booked = n => financials.pnlIncomplete ? financials.hasRecordedPnl ? f(n) + '（登録済み分）' : '未確定' : f(n);
  const pnlCls = s.totalPnl > 0 ? 'pos' : s.totalPnl < 0 ? 'neg' : 'neu';
  const known = financials.netRealizedPnl !== null;
  const cards = [
    ['Net P&L', `<strong class="${known ? pnlCls : 'neu'}">${known ? f(financials.netRealizedPnl) : '未確定'}</strong>
      <small>Gross P&L ${booked(financials.grossRealizedPnl)} · Fees ${f(financials.totalFees)}</small>`],
    ['Win Rate', `<span class="neu">${s.winRate}%</span><meter min="0" max="100" value="${parseFloat(s.winRate) || 0}"></meter>`],
    ['Profit Factor', `<span class="neu">${s.pf}</span>`],
    ['Avg Win', `<span class="pos">${s.avgWin ? '$'+s.avgWin : '—'}</span>`],
    ['Avg Loss', `<span class="neg">${s.avgLoss ? '-$'+s.avgLoss : '—'}</span>`],
    ['Total Trades', `<span class="neu">${s.total}</span>`],
    ['Closed / Open', trades.filter(t => getResolvedTradeState(t).status === 'Closed').length + ' / ' +
      trades.filter(t => getResolvedTradeState(t).status === 'Open').length],
    ['Wins', `<span class="pos">${s.wins}</span>`],
    ['Losses', `<span class="neg">${s.losses}</span>`],
    ['Realized P&L', `<span title="Net確定時はNet、未登録・未確定時は従来値" class="${pnlCls}">${booked(s.totalPnl)}</span>`],
  ];
  if(financials.totalFees!==null)cards.push(['Gross P&L',booked(financials.grossRealizedPnl)],['Fees',f(financials.totalFees)],['Confirmed Net P&L',financials.netRealizedPnl===null?'未確定':f(financials.netRealizedPnl)]);
  if (s.invalid) cards.push(['Invalid（集計対象外）', `<span>${s.invalid}</span>`]);
  const render = ([label,value], index) => `<div class="stat-card ${index === 0 ? 'stat-primary' : ''}">
    <div class="stat-label">${label}</div><div class="stat-value">${value}</div></div>`;
  const bar = document.getElementById('stats-bar');
  const expanded = bar.querySelector('details')?.open;
  bar.innerHTML = cards.slice(0,7).map(render).join('') +
    `<details class="journal-stat-extra" ${expanded ? 'open' : ''}><summary>成績の詳細</summary>
    <div>${cards.slice(7).map((card,index) => render(card,index+1)).join('')}</div></details>`;
}
