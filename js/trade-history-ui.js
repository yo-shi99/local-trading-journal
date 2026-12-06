function journalEventClass(type) {
  return ({ Entry: 'en', 'New Entry': 'en', 'Add Entry': 'ad', 'Partial TP': 'tp', 'Partial SL': 'sl', 'Final Exit': 'ex' })[type] ?? 'review';
}
function tradeStateAndEventsHtml(trade, compact = false) {

  const s = getResolvedTradeState(trade, true), value = v => v === null || v === undefined ? '—' : escHtml(typeof v === 'number' ? formatFinancialNumber(v) : String(v));
  const metrics = [ ['結果', s.result || (s.status === 'Closed' && hasIncompleteTradePnl(s) ? '判定保留' : '')], ['平均建値', s.averageEntryPrice], ['総Entry数量', s.totalEntryQuantity],
    ['決済済み数量', s.closedQuantity], ['残数量', s.remainingQuantity], ['累計実現損益', tradePnlDisplay(s, s.realizedPnl, formatFinancialNumber)], ['Gross P&L', tradePnlDisplay(s, s.grossRealizedPnl, formatFinancialNumber)],['Total Fees',s.totalFees],['Net P&L', hasIncompleteTradePnl(s) ? '未確定' : formatFinancialNumber(s.netRealizedPnl)],['手数料登録',s.feeCoverage==='partial'?'一部未登録・Net未確定':s.feeCoverage==='complete'?'全約定登録済':'未登録／対象外'],
    ['最終Exit日時', s.lastExitDatetime], ['最終Exit価格', s.lastExitPrice], ['Add Entry回数', s.addEntryCount],
    ['Partial TP回数', s.partialTpCount], ['Partial SL回数', s.partialSlCount] ];
  const history = Array.isArray(trade.events) ? trade.events.map((event, index) => ({ event, index }))
    .sort((a, b) => tradeEventTimeKey(String(a.event?.datetime)).localeCompare(tradeEventTimeKey(String(b.event?.datetime))) || a.index - b.index) : [];
  const technical = `<section class="trade-state-panel" aria-label="Trade State"><h3>Trade State · ${value(s.status)}</h3><p>${s.source === 'summary' ? 'Summary · 途中イベント未記録（数量・平均建値の履歴は不明）' : s.source === 'legacy' ? 'Legacy' : 'Full History'}</p>
    ${s.baselineUsed ? '<p class="crypto-hint">旧Entry情報を計算上の基準に使用しています。Entry eventの書込みは行っていません。</p>' : ''}
    ${trade.finalSummary?.rawText ? `<details><summary>簡易クローズ原文</summary><pre class="analysis-original">${value(trade.finalSummary.rawText)}</pre></details>` : ''}
    ${s.issues.length ? `<ul class="trade-state-warnings" role="status">${s.issues.map(issue => `<li>${value(issue.code)}${issue.message ? ': ' + value(issue.message) : ''}</li>`).join('')}</ul>` : ''}
    <dl class="trade-state-grid">${metrics.map(([label, v]) => `<div><dt>${label}</dt><dd>${label === 'Total Fees'?escHtml(formatFinancialNumber(v)):value(v)}</dd></div>`).join('')}</dl>
    <p class="crypto-hint">表示・カレンダー・統計は同じ決済結果を参照します。Entryの保存値は変更しません。</p></section>`;
  return `${compact ? '' : technical}<section class="trade-events-panel" aria-label="売買履歴">${compact ? '' : '<h3>売買履歴 / Trade Events</h3>'}
      <ol class="trade-event-list">${['New Entry','Final Summary','Exit Review'].map(type => {
        const count = (trade.screenshots ?? []).filter(image => image.importImageRefs?.some(ref => !ref.eventId && ref.type === type)).length;
        return count && typeof activeTradeDetailId !== 'undefined' && activeTradeDetailId === trade.id
          ? `<li><strong>${type}</strong> <button data-event-images="@${type}">画像 ${count}枚</button></li>` : '';
      }).join('')}${history.map(({ event: e }, index) => {
        const count = (trade.screenshots ?? []).filter(image => image.importImageRefs?.some(ref => ref.eventId === e.id)).length;
        const position = s.positionTimeline?.[index + (s.baselineUsed ? 1 : 0)];
        return `<li class="trade-event-card event-${journalEventClass(e.type)}"><strong>${value(e?.type)}</strong>
        <p>${value(journalDateTime(e?.datetime))}</p><p class="journal-fill-price"><b>${journalNumber(e?.price,'price')}</b> × ${journalNumber(e?.quantity)}</p><p>残数量 ${journalNumber(position?.remainingQuantity)}</p>${count && typeof activeTradeDetailId !== 'undefined' && activeTradeDetailId === trade.id ? `<button data-event-images="${value(e.id)}">画像 ${count}枚</button>` : ''}${typeof activeTradeDetailId !== 'undefined' && activeTradeDetailId === trade.id ? `<div class="event-actions"><button data-event-edit="${value(e.id)}">編集</button>${e.type !== 'Entry' ? `<button data-event-delete="${value(e.id)}">削除</button>` : ''}</div>` : ''}<dl>
        ${['Entry','Add Entry'].includes(e.type) ? '' : `<dt>実現損益（Gross）</dt><dd>${journalNumber(getEventFinancials(e).grossRealizedPnl,'pnl')}</dd>`}${eventFinancialsHtml(e)}</dl>
        <details><summary>理由・メモ・更新原文</summary><dl><dt>約定後平均建値</dt><dd>${journalNumber(position?.averageEntryPrice,'price')}</dd>
        <dt>理由</dt><dd>${value(e?.reason)}</dd><dt>メモ</dt><dd>${value(e?.memo)}</dd></dl>${e?.rawText !== undefined ? `<pre class="analysis-original">${value(e.rawText)}</pre>` : ''}</details></li>`; }).join('')}</ol></section>${compact ? `<details class="journal-detail-card"><summary>状態の補足</summary>${technical}</details>` : ''}`;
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
    <span>${v(s.result)} / 実現損益 ${v(tradePnlDisplay(s, s.realizedPnl, String))}${s.accountingBasis==='net'?'（Net）':''}</span>${s.totalFees!==null?`<span>Gross ${v(tradePnlDisplay(s, s.grossRealizedPnl, String))} / Fees ${v(s.totalFees)} / Net ${v(s.netRealizedPnl)}${s.feeCoverage==='partial'?'（手数料の一部が未登録）':''}</span>`:''}
    <span>平均Entry ${v(s.averageEntryPrice)} / 総Entry数量 ${v(s.totalEntryQuantity)} / 残数量 ${v(s.remainingQuantity)}</span>
    <span>最終Exit ${v(s.lastExitDatetime)} / ${v(s.lastExitPrice)}</span></div>`;
}

function eventFinancialsHtml(event){
  const f=getEventFinancials(event);
  const fee = `<dt>手数料</dt><dd>${journalNumber(f.fee,'fee')}</dd>`;
  if (['Entry', 'Add Entry'].includes(event?.type)) return fee;
  return fee + `<dt>手数料控除後損益（Net）</dt><dd>${journalNumber(f.netRealizedPnl,'pnl')}</dd><dt>手数料率</dt><dd>${f.feeRate===null?'—':f.feeRate.toFixed(2)+'%'}</dd>`;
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


function journalBaselineCard(trade) {
  const entry=getLegacyEntryBaseline(trade);
  if (!entry) return '';
  const count=(trade.screenshots??[]).filter(image=>image.importImageRefs?.some(ref=>!ref.eventId&&ref.type==='New Entry')).length;
  return `<li class="trade-event-card journal-entry-baseline event-en"><strong>New Entry</strong><p>${journalDateTime(entry.datetime)}</p>
    <p class="journal-fill-price"><b>${journalNumber(entry.price,'price')}</b> × ${journalNumber(entry.quantity)}</p>
    ${trade.cryptoJournal ? `<p>手数料 ${journalNumber(trade.cryptoJournal.entryFee,'fee')}</p>` : ''}
    ${count ? `<button data-event-images="@New Entry">画像 ${count}枚</button>` : ''}</li>`;
}
