// Entry cohorts and realized performance are intentionally separate.
function periodTradeCard(t){
  const s=getResolvedTradeState(t),v=x=>escHtml(String(x??'—'));
  const dates=Object.keys(getNetPnlByDate(t)).sort();
  return `<article class="trade-item period-trade" data-trade-id="${v(t.id)}"><button class="period-trade-link" data-open-trade="${v(t.id)}"><strong>${v(t.symbol)} / ${v(t.cryptoJournal?.direction||t.side)}</strong>
    <span>Entry ${v(journalDateTime(getTradeEntryDatetime(t)))} @ ${journalNumber(t.cryptoJournal?.entryPrice??t.entryPrice,'price')}</span>
    <span>Exit ${v(journalDateTime(s.lastExitDatetime))} @ ${journalNumber(s.lastExitPrice,'price')}</span>
    <span>${v(s.status)} · ${tradeModeLabel(t)} · ${v(s.status === 'Closed' ? (s.netRealizedPnl===null ? '判定保留' : s.result) : '')}</span>
    <span class="ti-pnl">${registeredUnknownPnl(s)===null?'Net P&L':UNKNOWN_BASIS_PNL_LABEL} ${journalNumber(s.netRealizedPnl ?? registeredUnknownPnl(s),'pnl')}</span>
    <small>P&amp;L booked on ${dates.length?dates.map(v).join(', '):'未確定'}</small></button></article>`;
}
function refreshPeriodModal(start,end,weekly=false){
  const trades=applyGlobalFilter(load()),p=getPeriodTradeStats(trades,start,end);
  const c=p.coverage;
  const cards=[
    ['Net P&L',periodPnlLabel(p.netRealizedPnl,c.net)],['Gross P&L',periodPnlLabel(p.grossRealizedPnl,c.gross)],
    ['Total Fees',periodPnlLabel(p.totalFees,c.fees,'fee')],['Closed Trades',p.closedTrades],
    ['Net確定Closed',p.classifiedCount],['Net未確定Closed',p.unconfirmedClosed],['Wins',p.wins],['Losses',p.losses],['BE',p.be],
    ['Avg Win',journalNumber(p.avgWinValue,'pnl')],['Avg Loss',journalNumber(p.avgLossValue == null ? null : -p.avgLossValue,'pnl')],
    ['Profit Factor',p.pf],['Win Rate',p.winRate===null?'—':p.winRate+'%'],
  ];
  if(p.registeredCount) cards.push([UNKNOWN_BASIS_PNL_LABEL,journalNumber(p.registeredPnl,'pnl')+' · '+p.registeredCount+'件']);
  document.getElementById('day-summary').innerHTML=`<h3 class="period-heading">${weekly?'Weekly':'Daily'} Summary</h3>`+
    cards.map(([label,value])=>`<div class="ds-card"><div class="ds-label">${escHtml(label)}</div><div class="ds-value">${escHtml(String(value))}</div></div>`).join('')+
    pnlPendingDetails(p.pending);
  document.getElementById('trade-list').innerHTML=`<section aria-label="Closed Trades"><h3>Closed Trades ${p.closedTrades}</h3>${p.closed.map(periodTradeCard).join('')}</section><section aria-label="Entries"><h3>Entries ${p.entries.length}</h3>${p.entries.map(periodTradeCard).join('')||'<p>この期間のEntryはありません。</p>'}</section>`;
  document.getElementById('trade-list').onclick=e=>{const link=e.target.closest('[data-open-trade]');if(link)openTradeDetail(link.dataset.openTrade);};
}
