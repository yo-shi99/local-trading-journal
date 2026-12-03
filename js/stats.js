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
  const cards = [
    ['Realized P&L',       `<span title="Net確定時はNet、未登録・未確定時は従来値" class="${pnlCls}">${booked(s.totalPnl)}</span>`],
    ['Win Rate',      `<span class="neu">${s.winRate}%</span>`],
    ['Total Trades',  `<span class="neu">${s.total}</span>`],
    ['Wins',          `<span class="pos">${s.wins}</span>`],
    ['Losses',        `<span class="neg">${s.losses}</span>`],
    ['Avg Win',       `<span class="pos">${s.avgWin ? '$'+s.avgWin : '—'}</span>`],
    ['Avg Loss',      `<span class="neg">${s.avgLoss ? '-$'+s.avgLoss : '—'}</span>`],
    ['Profit Factor', `<span class="neu">${s.pf}</span>`],
  ];
  if(financials.totalFees!==null)cards.push(['Gross P&L',booked(financials.grossRealizedPnl)],['Fees',f(financials.totalFees)],['Confirmed Net P&L',financials.netRealizedPnl===null?'未確定':f(financials.netRealizedPnl)]);
  if (s.invalid) cards.push(['Invalid（集計対象外）', `<span>${s.invalid}</span>`]);
  document.getElementById('stats-bar').innerHTML = cards.map(([lbl, val]) =>
    `<div class="stat-card"><div class="stat-label">${lbl}</div><div class="stat-value">${val}</div></div>`
  ).join('');
}
