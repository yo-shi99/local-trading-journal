function journalEventClass(type) {
  return ({ Entry: 'en', 'New Entry': 'en', 'Add Entry': 'ad', 'Partial TP': 'tp', 'Partial SL': 'sl', 'Final Exit': 'ex' })[type] ?? 'review';
}
function journalExecutionCard(event, position, trade, baseline = false) {
  const editing = typeof activeTradeDetailId !== 'undefined' && activeTradeDetailId === trade.id;
  const entry = event.type === 'Entry', isExit = !entry && event.type !== 'Add Entry';
  const key = baseline ? '@New Entry' : event.id;
  const count = (trade.screenshots ?? []).filter(image => image.importImageRefs?.some(ref =>
    key && (ref.eventId ?? '@' + ref.type) === key)).length;
  const id = baseline ? (isCryptoTrade(trade) ? 'legacy-entry' : null) : event.id;
  const financials = getEventFinancials(event);
  const exact = [['価格',event.price],['数量',event.quantity],['Fees',event.fee],['Gross P&L',financials.grossRealizedPnl],
    ['Net P&L',financials.netRealizedPnl],['残数量',position?.remainingQuantity]];
  const field = (label,value) => `<div><dt>${label}</dt><dd>${escHtml(String(value ?? '—'))}</dd></div>`;
  return `<li class="trade-event-card ${baseline ? 'journal-entry-baseline ' : ''}event-${journalEventClass(event.type)}" ${baseline ? 'data-baseline-entry' : `data-fill-id="${escHtml(event.id)}"`}>
    <div class="journal-fill-heading"><strong>${entry ? 'New Entry' : escHtml(event.type)}</strong><time>${escHtml(journalDateTime(event.datetime))}</time></div>
    <p class="journal-fill-price"><b>${journalNumber(event.price,'price')}</b> × ${journalNumber(event.quantity)}</p>
    ${isExit ? `<p class="journal-fill-gross">Gross P&L <strong>${journalNumber(financials.grossRealizedPnl,'pnl')}</strong></p>` : ''}
    <dl class="journal-fill-facts">${field('Fees / 手数料',journalNumber(event.fee,'fee'))}${field('約定後残数量',journalNumber(position?.remainingQuantity))}</dl>
    <div class="journal-fill-footer">
      ${count && editing ? `<button type="button" data-event-images="${escHtml(key)}">画像 ${count}枚</button>` : `<span>画像 ${count}枚</span>`}
      <details><summary>補足詳細</summary>
        <dl>${field('約定後平均建値',journalNumber(position?.averageEntryPrice,'price'))}
          ${isExit ? field('Event Net P&L',journalNumber(financials.netRealizedPnl,'pnl')) + field('手数料率',financials.feeRate==null ? '—' : journalNumber(financials.feeRate,'ratio')+'%') : ''}
          ${field('理由',event.reason)}${field('メモ',event.memo)}</dl>
        ${event.rawText !== undefined ? `<pre class="analysis-original">${escHtml(event.rawText)}</pre>` : ''}
        <details class="journal-fill-exact"><summary>保存精度</summary><dl>${exact.filter(([,value])=>Number.isFinite(value)).map(([label,value])=>field(label,String(value))).join('')}</dl></details>
        ${editing && id ? `<div class="event-actions"><button type="button" data-event-edit="${escHtml(id)}">編集</button>${entry ? '' : `<button type="button" data-event-delete="${escHtml(id)}">削除</button>`}</div>` : ''}
      </details>
    </div></li>`;
}

function tradeStateAndEventsHtml(trade, compact = false) {
  const s = getResolvedTradeState(trade,true);
  const money = value => journalNumber(value,'pnl');
  const metrics = [['結果',s.result || (s.status==='Closed' && hasIncompleteTradePnl(s) ? '判定保留' : '')],
    ['平均建値',journalNumber(s.averageEntryPrice,'price')],['総Entry数量',journalNumber(s.totalEntryQuantity)],
    ['決済済み数量',journalNumber(s.closedQuantity)],['残数量',journalNumber(s.remainingQuantity)],
    ['累計実現損益',tradePnlDisplay(s,s.realizedPnl,money)],['Gross P&L',tradePnlDisplay(s,s.grossRealizedPnl,money)],
    ['Total Fees',journalNumber(s.totalFees,'fee')],['Net P&L',hasIncompleteTradePnl(s)?'未確定':money(s.netRealizedPnl)],
    ['手数料登録',s.feeCoverage==='partial'?'一部未登録・Net未確定':s.feeCoverage==='complete'?'全約定登録済':'未登録／対象外'],
    ['最終Exit日時',journalDateTime(s.lastExitDatetime)],['最終Exit価格',journalNumber(s.lastExitPrice,'price')],
    ['Add Entry回数',s.addEntryCount],['Partial TP回数',s.partialTpCount],['Partial SL回数',s.partialSlCount]];
  const value = v => escHtml(String(v ?? '—'));
  const history = Array.isArray(trade.events) ? trade.events.filter(event=>event && typeof event==='object').map(event=>({event,baseline:false})) : [];
  if (!history.some(({event})=>event.type==='Entry')) {
    const baseline = s.baseline ?? getLegacyEntryBaseline(trade);
    if (baseline) history.unshift({baseline:true,event:{...baseline,type:'Entry',fee:isCryptoTrade(trade) ? trade.cryptoJournal.entryFee : trade.legacyEntryFee,
      reason:trade.cryptoJournal?.entryReason,memo:trade.cryptoJournal?.review,rawText:trade.cryptoJournal?.analysisText}});
  }
  const alignedTimeline = s.baselineUsed || !history.some(row=>row.baseline) ? s.positionTimeline : undefined;
  history.sort((a,b)=>tradeEventTimeKey(String(a.event.datetime)).localeCompare(tradeEventTimeKey(String(b.event.datetime))));
  const technical = `<section class="trade-state-panel" aria-label="Trade State"><h3>Trade State · ${value(s.status)}</h3><p>${s.source === 'summary' ? 'Summary · 途中イベント未記録（数量・平均建値の履歴は不明）' : s.source === 'legacy' ? 'Legacy' : 'Full History'}</p>
    ${s.baselineUsed ? '<p class="crypto-hint">旧Entry情報を計算上の基準に使用しています。Entry eventの書込みは行っていません。</p>' : ''}
    ${trade.finalSummary?.rawText ? `<details><summary>簡易クローズ原文</summary><pre class="analysis-original">${value(trade.finalSummary.rawText)}</pre></details>` : ''}
    ${s.issues.length ? `<ul class="trade-state-warnings" role="status">${s.issues.map(issue=>`<li>${value(issue.code)}${issue.message ? ': ' + value(issue.message) : ''}</li>`).join('')}</ul>` : ''}
    <dl class="trade-state-grid">${metrics.map(([label,n])=>`<div><dt>${label}</dt><dd>${value(n)}</dd></div>`).join('')}</dl>
    <details><summary>集計の計算精度</summary><dl>${[['平均建値',s.averageEntryPrice],['Gross P&L',s.grossRealizedPnl],['Total Fees',s.totalFees],['Net P&L',s.netRealizedPnl]]
      .filter(([,n])=>Number.isFinite(n)).map(([label,n])=>`<dt>${label}</dt><dd>${value(n)}</dd>`).join('')}</dl></details>
    <p class="crypto-hint">表示・カレンダー・統計は同じ決済結果を参照します。Entryの保存値は変更しません。</p></section>`;
  return `${compact ? '' : technical}<section class="trade-events-panel" aria-label="売買履歴">${compact ? '' : '<h3>売買履歴 / Trade Events</h3>'}
    <ol class="trade-event-list">${history.map(({event,baseline},index)=>journalExecutionCard(event,
      alignedTimeline?.[index]
      ?? (index===0 && event.type==='Entry' ? {remainingQuantity:event.quantity,averageEntryPrice:event.price} : null),
      trade,baseline)).join('')}
    ${['Final Summary','Exit Review'].map(type => {
      const count = (trade.screenshots ?? []).filter(image => image.importImageRefs?.some(ref => !ref.eventId && ref.type === type)).length;
      return count && typeof activeTradeDetailId !== 'undefined' && activeTradeDetailId === trade.id
        ? `<li><strong>${type}</strong> <button data-event-images="@${type}">画像 ${count}枚</button></li>` : '';
    }).join('')}</ol></section>${compact ? `<details class="journal-detail-card"><summary>状態の補足</summary>${technical}</details>` : ''}`;
}

function exitUpdateDetailsHtml(trade) {
  if (!trade.exitUpdate) return '';
  const resolved = getResolvedTradeState(trade);
  const update = trade.exitUpdate;
  const field = (label, text) => text ? `<div class="journal-analysis-copy"><strong>${label}</strong><p>${escHtml(String(text))}</p></div>` : '';
  return `<section class="exit-update-panel" aria-label="Exit / Update情報"><h3>Exit / Update情報</h3>
    ${field('Exit理由', update.reason)}
    ${update.analysis ? `<details class="crypto-details"><summary>Exit分析</summary>${field('Price Structure',update.analysis.exitPriceStructure)}<h4>Order Flow</h4>
      ${['exitFuturesCvd','exitSpotCvd','exitFundingRate','exitOi','exitVolume','exitFuturesBidAskDelta'].map(key=>field(EXIT_ANALYSIS_FIELDS.find(([k])=>k===key)[1],update.analysis[key])).join('')}
      <h4>詳細分析</h4>${field('Footprint',update.analysis.exitFootprint)}${field('Order Book / Heatmap',update.analysis.exitOrderBookHeatmap)}</details>` : ''}
    ${resolved.result ? field('結果', resolved.result) : ''}
    ${field('Exit時メモ', update.memo)}${field('Exitレビュー', update.review)}${update.rawText ? `<details><summary>ChatGPT登録原文</summary><pre class="analysis-original">${escHtml(update.rawText)}</pre></details>` : ''}</section>`;
}

function resolvedTradeSummaryHtml(trade) {
  const s = getResolvedTradeState(trade), v = n => n === null || n === undefined ? '—' : escHtml(String(n));
  return `<div class="crypto-summary resolved-trade-summary"><strong>${v(s.status)} · ${s.source === 'summary' ? 'Summary（途中イベント未記録）' : s.source === 'legacy' ? 'Legacy' : 'Full History'}</strong>
    <span>${v(s.result)} / 実現損益 ${v(tradePnlDisplay(s, s.realizedPnl, n=>journalNumber(n,'pnl')))}${s.accountingBasis==='net'?'（Net）':''}</span>${s.totalFees!==null?`<span>Gross ${v(tradePnlDisplay(s, s.grossRealizedPnl, n=>journalNumber(n,'pnl')))} / Fees ${journalNumber(s.totalFees,'fee')} / Net ${journalNumber(s.netRealizedPnl,'pnl')}${s.feeCoverage==='partial'?'（手数料の一部が未登録）':''}</span>`:''}
    <span>平均Entry ${journalNumber(s.averageEntryPrice,'price')} / 総Entry数量 ${journalNumber(s.totalEntryQuantity)} / 残数量 ${journalNumber(s.remainingQuantity)}</span>
    <span>最終Exit ${v(journalDateTime(s.lastExitDatetime))} / ${journalNumber(s.lastExitPrice,'price')}</span></div>`;
}

function journalAnalysisCard(title, fields) {
  const body = fields.filter(([,value])=>value != null && value !== '').map(([label,value])=>
    `<div class="journal-analysis-copy"><strong>${escHtml(label)}</strong><p>${escHtml(String(value))}</p></div>`).join('');
  return body ? `<section class="journal-detail-card"><h3>${title}</h3>${body}</section>` : '';
}
function journalAnalysisRaw(raw) {
  return raw ? `<details class="journal-detail-card"><summary>ChatGPT登録原文</summary><pre class="analysis-original">${escHtml(raw)}</pre></details>` : '';
}
function journalEntryAnalysis(trade) {
  const c=trade.cryptoJournal;
  if (!c) return '<p>記録なし</p>';
  const fields = keys=>ENTRY_ANALYSIS_FIELDS.filter(([key])=>keys.includes(key)).map(([key,label])=>[label,c.entryAnalysis?.[key]]);
  const basic=['invalidation','priceStructure','keyLevelZone'];
  const flow=['futuresCvd','spotCvd','fundingRate','oi','volume','futuresBidAskDelta'];
  const details=['footprint','imbalance','orderBook','marketProfile'];
  return journalAnalysisCard('エントリー根拠・Invalidation条件',[['エントリー根拠',c.entryReason],...fields(['invalidation'])]) +
    journalAnalysisCard('取引計画・戦略',[['戦略',c.strategy==='その他' ? c.strategyOther : c.strategy],['SL',c.stopLossPrice==null?null:journalNumber(c.stopLossPrice,'price')],['TP',c.takeProfitPrice==null?null:journalNumber(c.takeProfitPrice,'price')]]) +
    journalAnalysisCard('Price Structure / Key Level',fields(basic.slice(1))) +
    journalAnalysisCard('Order Flow',[...flow.map(key=>[ENTRY_ANALYSIS_FIELDS.find(([k])=>k===key)?.[1] ?? key,c.entryAnalysis?.[key] ?? c.orderFlow?.[key]]),
      ...CRYPTO_FLOW_FIELDS.filter(([key])=>!flow.includes(key)&&!details.includes(key)).map(([key,label])=>[label,c.orderFlow?.[key]])]) +
    journalAnalysisCard('詳細分析',[...CRYPTO_FLOW_FIELDS.filter(([key])=>details.includes(key)).map(([key,label])=>[label,c.orderFlow?.[key]]),
      ...fields(ENTRY_ANALYSIS_FIELDS.map(([key])=>key).filter(key=>![...basic,...flow].includes(key)))]) +
    journalAnalysisCard('振り返り',[['振り返り',c.review]]) + journalAnalysisRaw(c.analysisText);
}
function journalExitAnalysis(trade) {
  const u=trade.exitUpdate;
  if (!u) return '<p>記録なし</p>';
  const fields=keys=>keys.map(key=>[EXIT_ANALYSIS_FIELDS.find(([k])=>k===key)?.[1] ?? key,u.analysis?.[key]]);
  const flow=['exitFuturesCvd','exitSpotCvd','exitFundingRate','exitOi','exitVolume','exitFuturesBidAskDelta'];
  return journalAnalysisCard('Exit理由',[['Exit理由',u.reason]]) + journalAnalysisCard('Price Structure',fields(['exitPriceStructure'])) +
    journalAnalysisCard('Order Flow',fields(flow)) +
    journalAnalysisCard('詳細分析',fields(EXIT_ANALYSIS_FIELDS.map(([key])=>key).filter(key=>key!=='exitPriceStructure'&&!flow.includes(key)))) +
    journalAnalysisCard('Exit Review・振り返り',[['振り返り',u.review],['メモ',u.memo]]) + journalAnalysisRaw(u.rawText);
}
