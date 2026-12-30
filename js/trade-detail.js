// A dedicated trade destination; period dialogs contain summaries and links only.
let journalDetailTab = 'overview';
let activeTradeDetailId = null, tradeDetailToken = null, eventEditDraft = null;
let eventEditBusy = false, detailHistoryClosing = false, tradeDetailOrigin = null, pendingDetailOpen = null, pendingDetailClose = false;
function tradeModeLabel(trade) { const s=getResolvedTradeState(trade); return s.source==='summary'?'Summary':s.source==='legacy'?'Legacy':'Full History'; }
function openTradeDetail(id) {
  const trade=load().find(t=>t.id===id); if(!trade)return;
  if(detailHistoryClosing){pendingDetailOpen=id;return;}
  if(tradeEditorHistoryClosing){savedTradeDetailPending=id;return;}
  if(eventEditDraft || hasTradeEditorNavigation())return;
  if(!activeTradeDetailId){tradeDetailOrigin=captureTradeEditorReturn();tradeDetailToken='detail-'+uid();history.pushState({...history.state,tjTradeDetail:tradeDetailToken},'',location.href);}
  if (activeTradeDetailId !== id) journalDetailTab = 'overview';
  activeTradeDetailId=id;renderTradeDetail();
}
function journalPositionChart(state, trade) {
  const points = state.positionTimeline;
  if (!state.isValid || state.source !== 'events' || !points?.length || points.some(point => !validTradeEventDateTime(point.datetime))) return '';
  const times = points.map(point => Date.parse(tradeEventTimeKey(point.datetime) + 'Z'));
  const span = times.at(-1) - times[0], max = Math.max(...points.map(point => point.remainingQuantity));
  if (!max || !times.every(Number.isFinite)) return '';
  const coords = points.map((point,index)=>[54 + (span ? (times[index]-times[0])/span : 0)*249,104-point.remainingQuantity/max*84]);
  const types = (trade.events ?? []).slice().sort((a,b)=>tradeEventTimeKey(a.datetime).localeCompare(tradeEventTimeKey(b.datetime))).map(event=>event.type);
  if (state.baselineUsed) types.unshift('Entry');
  const path = coords.map(([x,y])=>`H${x} V${y}`).join(' ');
  const unit = tradeSymbolLabel(tradeSymbolKey(trade)) || trade.symbol;
  return `<figure class="journal-chart journal-detail-card"><figcaption>残ポジション数量推移 · ${escHtml(unit)}</figcaption>
    <svg viewBox="0 0 336 131" role="img" aria-label="保存済み約定時点の残数量">
      ${[0,.5,1].map(ratio=>`<path class="chart-gridline" d="M54 ${104-ratio*84}H312"/><text x="48" y="${107-ratio*84}" text-anchor="end">${journalNumber(max*ratio)}</text>`).join('')}
      <path d="M54 104 ${path}" fill="none" stroke="currentColor" stroke-width="2"/>
      ${coords.map(([x,y],index)=>{
        const kind=journalEventClass(types[index]), last=coords[index-1], same=last?.[0]===x;
        return `<g class="event-${kind}"><circle cx="${x}" cy="${y}" r="3"><title>${journalDateTime(points[index].datetime)} · ${journalNumber(points[index].remainingQuantity)}</title></circle>
          ${same ? '' : `<text class="chart-event-name" x="${x}" y="${Math.max(10,y-5)}" text-anchor="middle">${kind[0].toUpperCase()+kind.slice(1)}</text>`}
          ${index===0 || (index===coords.length-1 && !same) ? `<text x="${x}" y="123" text-anchor="${index ? 'end' : 'start'}">${points[index].datetime.slice(11)}</text>` : ''}</g>`;
      }).join('')}
    </svg><ol>${points.map((point,index)=>`<li class="event-${journalEventClass(types[index])}">${escHtml(types[index] ?? '')} · ${journalDateTime(point.datetime,true)} · ${journalNumber(point.remainingQuantity)}</li>`).join('')}</ol></figure>`;
}

function selectJournalDetailTab(root, tab) {
  journalDetailTab = tab;
  root.querySelectorAll('[data-detail-expanded]').forEach(node=>{ node.hidden = tab !== 'overview'; });
  root.querySelectorAll('[data-detail-panel]').forEach(panel => { panel.hidden = panel.dataset.detailPanel !== tab; });
  root.querySelectorAll('[data-detail-tab]').forEach(button => {
    const selected = String(button.dataset.detailTab === tab);
    button.setAttribute('aria-pressed',selected);
    button.setAttribute('aria-selected',selected);
  });
  root.querySelector('.journal-detail')?.classList.toggle('journal-detail-compact',tab !== 'overview');
}

function renderTradeDetail() {
  if(!activeTradeDetailId)return;
  const t=load().find(t=>t.id===activeTradeDetailId);if(!t)return;
  const s=getResolvedTradeState(t,true),entry=t.events?.find(e=>e.type==='Entry'),v=n=>escHtml(String(n??'—'));
  const root=document.getElementById('trade-detail-overlay');root.classList.add('open');
  const c = t.cryptoJournal;
  const status = journalTradeStatus(s);
  const duration = typeof rptGetDurationMins === 'function' ? rptGetDurationMins(t) : null;
  const net = s.netRealizedPnl;
  const displayAmount = net ?? registeredUnknownPnl(s);
  const strategy = c?.strategy === 'その他' ? c.strategyOther : c?.strategy;
  const facts = [['平均Entry',s.averageEntryPrice,'price'],['最終Exit',s.lastExitPrice,'price'],['総Entry数量',s.totalEntryQuantity],
    ['残数量',s.remainingQuantity],['SL',c?.stopLossPrice,'price'],['TP',c?.takeProfitPrice,'price']].filter(([,value])=>value != null);
  const fills = (t.events?.length ?? 0) + (entry ? 0 : getLegacyEntryBaseline(t) ? 1 : 0);
  root.innerHTML=`<article class="modal trade-detail journal-detail status-${status.key}"><header class="modal-hdr">
    <h2>Trade Detail</h2><button class="close-btn" data-detail-action="close" aria-label="Close Trade Detail">×</button></header>
    <div class="detail-content">
    <section class="journal-detail-card journal-detail-heading">
      <div class="journal-trade-name"><div><strong class="journal-detail-symbol">${v(t.symbol)}</strong> <span class="badge b-${String(c?.direction || t.side).toLowerCase() === 'short' ? 'short' : 'long'}">${v(c?.direction || t.side)}</span></div>${journalStatusHtml(s)}</div>
      <div class="journal-detail-pnl-row"><div><small>${net == null && displayAmount != null ? UNKNOWN_BASIS_PNL_LABEL : 'Net P&L'}</small><strong class="ti-pnl ${displayAmount < 0 ? 'neg' : 'pos'}">${!s.isValid ? '—' : displayAmount == null ? '未確定' : journalNumber(displayAmount,'pnl')}</strong></div>
        <div data-detail-expanded><small>保有時間</small><strong>${journalDuration(duration)}</strong><small>${tradeModeLabel(t)}</small></div></div>
      <div class="journal-stat-twins" data-detail-expanded><div><small>Gross P&L</small><strong>${journalTradeFinancialValue(s,'grossRealizedPnl')}</strong></div><div><small>Total Fees</small><strong>${journalTradeFinancialValue(s,'totalFees')}</strong></div></div>
      <p>Entry ${v(journalDateTime(getTradeEntryDatetime(t)))}<br>Exit ${s.status === 'Open' ? '保有中' : v(journalDateTime(s.lastExitDatetime))}</p>
    </section>
    <nav class="journal-detail-tabs" role="tablist" aria-label="Trade詳細">
      <button role="tab" data-detail-tab="overview">概要</button><button role="tab" data-detail-tab="events">約定 ${fills}</button><button role="tab" data-detail-tab="images">画像 ${t.screenshots?.length ?? 0}</button><button role="tab" data-detail-tab="analysis">分析</button></nav>
    <section data-detail-panel="overview" role="tabpanel"><div class="journal-detail-card"><h3>ポジション情報</h3><dl class="trade-state-grid">${facts.map(([label,value,kind])=>`<div><dt>${label}</dt><dd>${journalNumber(value,kind)}</dd></div>`).join('')}</dl>${strategy ? '<p>戦略 · '+v(strategy)+'</p>' : ''}</div>
      ${journalPositionChart(s,t)}
      ${tradeSymbolKey(t)==='crypto:BTC' && isCryptoTrade(t) ? '<div class="journal-detail-card excursion-launch"><button type="button" data-detail-action="market-chart">BTC 市場チャート</button><button type="button" data-detail-action="excursion">保有中の損益分析</button></div>' : ''}
      ${(t.exitUpdate?.review || c?.review) ? `<div class="journal-detail-card"><h3>振り返り</h3><p class="journal-analysis-copy">${v(t.exitUpdate?.review || c.review)}</p></div>` : ''}
      ${t.screenshots?.length ? `<div class="journal-detail-card"><h3>チャート画像</h3><div class="screenshot-grid">${screenshotTiles(t.screenshots.slice(0,2),t.id)}</div><button type="button" data-detail-image-shortcut>画像を表示（${t.screenshots.length}枚）</button></div>` : ''}
    </section>
    <section data-detail-panel="events" role="tabpanel">${tradeStateAndEventsHtml(t,true)}</section>
    <section data-detail-panel="images" role="tabpanel">${screenshotsHtml(t,true)}</section>
    <section data-detail-panel="analysis" role="tabpanel"><div class="journal-segments"><button data-analysis-tab="entry" aria-pressed="true">Entry分析</button><button data-analysis-tab="exit" aria-pressed="false">Exit分析・レビュー</button></div>
      <div data-analysis-panel="entry">${journalEntryAnalysis(t)}</div>
      <div data-analysis-panel="exit" hidden>${journalExitAnalysis(t)}</div></section>
    <div class="journal-detail-actions"><button data-detail-action="edit">編集</button><button data-detail-action="append">＋ 更新を追加</button></div>
    <div id="event-editor-host"></div></div></article>`;
  selectJournalDetailTab(root, journalDetailTab);
  root.onclick=async e=>{
    const analysisTab = e.target.closest('[data-analysis-tab]');
    if (analysisTab) {
      root.querySelectorAll('[data-analysis-tab]').forEach(button=>button.setAttribute('aria-pressed',String(button===analysisTab)));
      root.querySelectorAll('[data-analysis-panel]').forEach(panel=>{panel.hidden=panel.dataset.analysisPanel!==analysisTab.dataset.analysisTab;});
      return;
    }
    if (e.target.closest('[data-detail-image-shortcut]')) { selectJournalDetailTab(root,'images'); return; }
    const tab = e.target.closest('[data-detail-tab]');
    if (tab) { selectJournalDetailTab(root, tab.dataset.detailTab); root.querySelectorAll('[data-saved-shots] figure[hidden]').forEach(figure => { figure.hidden = false; }); return; }
    const imageTarget = e.target.closest('[data-event-images]');
    if (imageTarget) {
      selectJournalDetailTab(root, 'images');
      const section = root.querySelector('[data-saved-shots]');
      const filter = section?.querySelector('[data-saved-event-filter]');
      if (filter) {
        section.querySelector('[data-saved-filter]').value = '';
        filter.value = imageTarget.dataset.eventImages;
        filter.dispatchEvent(new Event('change', {bubbles:true}));
      }
      return;
    }
    const action=e.target.closest('[data-detail-action]')?.dataset.detailAction;
    if(action==='close')closeTradeDetail();
    if(action==='market-chart')openMarketChart(t);
    if(action==='excursion')openTradeExcursion(t);
    if(action==='edit')openJournalEditTargets(t);
    if(action==='append')editTradeEntry('append');
    const edit=e.target.closest('[data-event-edit]');if(edit)openEventEditor(edit.dataset.eventEdit);
    const del=e.target.closest('[data-event-delete]');if(del)await deleteSavedEvent(del.dataset.eventDelete);
  };
  scheduleScreenshotCleanup();
}
function openJournalEditTargets(trade) {
  const dialog = document.getElementById('journal-edit-targets');
  const events = (trade.events ?? []).slice().sort((a,b)=>tradeEventTimeKey(a.datetime).localeCompare(tradeEventTimeKey(b.datetime)));
  const targets = events.map(event=>({...event,key:event.id}));
  if (trade.cryptoJournal && !events.some(event=>event.type==='Entry')) {
    const {entryAt,entryPrice,positionSize} = trade.cryptoJournal;
    targets.unshift({key:'legacy-entry',type:'Entry',datetime:entryAt,price:entryPrice,quantity:positionSize});
  }
  if (trade.finalSummary) targets.push({...trade.finalSummary,key:'summary',type:'Final Summary'});
  if (trade.exitUpdate) targets.push({key:'review',type:'Exit Review'});
  targets.push({key:'common',type:'Trade共通情報'});
  dialog.querySelector('[data-target-list]').innerHTML=targets.map(target=>{
    const ref=({ 'legacy-entry':'@New Entry',summary:'@Final Summary',review:'@Exit Review' })[target.key] ?? target.key;
    const count=trade.screenshots?.filter(image=>image.importImageRefs?.some(item=>(item.eventId ?? '@'+item.type)===ref)).length ?? 0;
    return `<button type="button" class="journal-edit-target event-${journalEventClass(target.type)}" data-journal-edit-target="${escHtml(target.key)}">
      <strong>${escHtml(target.type==='Entry'?'New Entry':target.type)}</strong>
      ${target.datetime ? `<span>${escHtml(journalDateTime(target.datetime,true))}</span>` : ''}
      ${target.price != null ? `<span>${journalNumber(target.price,'price')}${target.quantity!=null?' × '+journalNumber(target.quantity):''}</span>` : ''}
      ${count ? `<span>画像 ${count}枚</span>` : ''}</button>`;
  }).join('');
  // The dialog is outside the detail overlay so it survives rerender and native Back/Escape.
  dialog.querySelector('[data-target-list]').onclick=event=>{
    const target=event.target.closest('[data-journal-edit-target]');
    if (!target) return;
    dialog.close();
    if (target.dataset.journalEditTarget==='common' && !isCryptoTrade(trade)) editTradeEntry('fields');
    else openEventEditor(target.dataset.journalEditTarget);
  };
  dialog.showModal();
}
function closeTradeDetail(consume=true){
  if(typeof closeTradeExcursion==='function')closeTradeExcursion();
  if(typeof closeMarketChart==='function')closeMarketChart();
  if(tradeEditorHistoryClosing){pendingDetailClose=true;return;}
  if(eventEditDraft){if (!eventEditDraft.dirty || confirmJournalDiscard()) closeEventEditor(consume);return;}
  activeTradeDetailId=null;
  if(tradeDetailOrigin?.overlayOpen){document.getElementById('modal-title').textContent=tradeDetailOrigin.title;document.getElementById('modal-sub').textContent=tradeDetailOrigin.subtitle;activeDate=tradeDetailOrigin.activeDate;activeWeekStart=tradeDetailOrigin.activeWeekStart;activeWeekEnd=tradeDetailOrigin.activeWeekEnd;refreshCurrentModal();document.getElementById('day-overlay').classList.add('open');}
  tradeDetailOrigin=null;document.getElementById('trade-detail-overlay').classList.remove('open');
  document.getElementById('trade-detail-overlay').innerHTML='';scheduleScreenshotCleanup();
  if(consume&&history.state?.tjTradeDetail===tradeDetailToken){detailHistoryClosing=true;history.back();}
  tradeDetailToken=null;
}
function editTradeEntry(mode='entry'){
  if(!activeTradeDetailId)return;
  const explicit=load().find(t=>t.id===activeTradeDetailId)?.events?.find(e=>e.type==='Entry');
  if(mode==='entry'&&explicit){openEventEditor(explicit.id);return;}
  prepareTradeEditorNavigation();
  document.body.classList.add('detail-editing');
  document.getElementById('day-overlay').classList.add('open');
  showForm(activeTradeDetailId);
  setJournalEntryMode(mode === 'append' ? 'import' : 'manual');
  if(explicit)for(const key of ['crypto-entry-at','crypto-entry-price','crypto-size'])document.getElementById(key).readOnly=true;
  document.getElementById('form-title').textContent=mode==='append'?'更新を追加':'Entry / Trade編集';
  if(mode==='append')document.getElementById('update-import-text').focus();
}
const EVENT_EDIT_FIELDS=[['datetime','日時','datetime-local'],['price','価格','number'],['quantity','数量','number'],['realizedPnl','Gross P&L','text'],['fee','手数料','text'],['reason','理由','text'],['memo','メモ','text']];
function openEventEditor(target){
  if(eventEditBusy||eventEditDraft||hasTradeEditorNavigation())return;
  const trade=load().find(t=>t.id===activeTradeDetailId),summary=target==='summary';
  const event=target==='common'?{type:'Trade共通情報'}:summary?trade.finalSummary:target==='review'&&trade.exitUpdate?{type:'Exit Review',rawText:trade.exitUpdate.rawText}:target==='legacy-entry'?{type:'Entry',datetime:trade.cryptoJournal.entryAt,price:trade.cryptoJournal.entryPrice,quantity:trade.cryptoJournal.positionSize,fee:trade.cryptoJournal.entryFee,realizedPnl:null,reason:trade.cryptoJournal.entryReason||'',memo:trade.cryptoJournal.review||'',rawText:trade.cryptoJournal.analysisText||'',rawTextFormat:trade.cryptoJournal.analysisTextFormat ?? (trade.bulkImportReceipt ? 'bulk-v1' : undefined)}:trade.events?.find(e=>e.id===target);if(!event)return;
  eventEditDraft={tradeId:trade.id,target,type:summary?'Final Summary':event.type,revision:updateImportRevision(trade),
    entryFields:{},entrySymbol:null,mode:'import',event:structuredClone(event),exitUpdate:structuredClone(trade.exitUpdate||{reason:'',memo:'',review:''}),rawText:event.rawText||'',allowBulkFormatSelection:Boolean(trade.bulkImportReceipt && !event.rawTextFormat && !summary),preview:null};
  history.pushState({...history.state,tjEventEditor:true},'',location.href);renderEventEditor();
}
function eventEditorFields(type) {
  if (type === 'Exit Review') return EVENT_EDIT_FIELDS.filter(([key])=>['reason','memo'].includes(key));
  return EVENT_EDIT_FIELDS.filter(([key]) =>
    (type !== 'Final Summary' || !['quantity', 'fee'].includes(key)) &&
    (!['Entry', 'Add Entry'].includes(type) || key !== 'realizedPnl'))
    .map(row => type==='Final Summary' && row[0]==='realizedPnl' ? [row[0],UNKNOWN_BASIS_PNL_LABEL,row[2]] : row);
}
function renderEventEditor(){
  const d=eventEditDraft,summary=d.target==='summary',v=x=>escHtml(String(x??''));
  if (d.target==='common') return renderJournalCommonEditor(d);
  const fields=eventEditorFields(d.type);
  const t=load().find(trade=>trade.id===d.tradeId), c=t.cryptoJournal;
  const isReview=d.type==='Exit Review', isEntry=d.type==='Entry' && c;
  const exitFields=['Final Exit','Final Summary','Exit Review'].includes(d.type);
  const label=d.type==='Entry'?'New Entry':d.type;
  const entryValue=(key,value)=>v(d.entryFields[key] ?? value);
  const reference=({ 'legacy-entry':'@New Entry',summary:'@Final Summary',review:'@Exit Review' })[d.target] ?? d.target;
  const related=(t.screenshots??[]).filter(image=>image.importImageRefs?.some(ref=>(ref.eventId ?? '@'+ref.type)===reference));
  document.getElementById('event-editor-host').innerHTML=`<section id="event-editor" class="event-editor journal-detail-card"><h3>${v(label)}を編集</h3><p>${v(t.symbol)} · ${v(c?.direction || t.side)}
    ${d.event.datetime ? ' · '+v(journalDateTime(d.event.datetime)) : ''}${d.event.price!=null ? ' · '+journalNumber(d.event.price,'price') : ''}${d.event.quantity!=null?' × '+journalNumber(d.event.quantity):''}</p>
    <div class="journal-segments"><button type="button" data-event-mode="import">ChatGPT Import</button><button type="button" data-event-mode="manual">手動編集</button></div>
    <div data-event-pane="import"><details id="event-edit-source" ${d.parsed ? '' : 'open'}><summary>取引テキスト</summary>
    <label>ChatGPT取引テキスト<textarea id="event-edit-text" rows="8">${v(d.rawText)}</textarea></label>
    ${d.allowBulkFormatSelection ? `<label><input id="event-edit-bulk-format" type="checkbox"${d.event.rawTextFormat === 'bulk-v1' ? ' checked' : ''}> 一括Import形式の継続行を解析</label>` : ''}
    </details><button id="event-edit-analyse">解析して確認</button></div>
    <div data-event-pane="manual">
    ${isEntry ? `<label>銘柄<input id="event-entry-symbol" value="${v(d.entrySymbol ?? t.symbol)}"></label>
      <label>方向<select id="event-entry-direction">${['Long','Short'].map(value=>`<option ${value===(d.entryFields.direction??c.direction)?'selected':''}>${value}</option>`).join('')}</select></label>
      <details><summary>取引計画・分析</summary>
        ${[['stopLossPrice','SL','number'],['takeProfitPrice','TP','number']].map(([key,label,type])=>`<label>${label}<input id="event-entry-${key}" type="${type}" step="any" value="${entryValue(key,c[key])}"></label>`).join('')}
        <label>戦略<input id="event-entry-strategy" value="${v((d.entryFields.strategy ?? c.strategy)==='その他' ? d.entryFields.strategyOther ?? c.strategyOther : d.entryFields.strategy ?? c.strategy)}"></label>
        ${[['orderFlow',CRYPTO_FLOW_FIELDS],['entryAnalysis',ENTRY_ANALYSIS_FIELDS]].flatMap(([group,fields])=>fields.map(([key,label])=>`<label>${v(label)}<textarea id="event-entry-${group}-${key}">${v(d.entryFields[group]?.[key]??c[group]?.[key])}</textarea></label>`)).join('')}</details>` : ''}
    ${fields.map(([key,label,type])=>`<label>${label}${['reason','memo'].includes(key)
      ? `<textarea id="event-edit-${key}" rows="2">${v(summary || isReview ? d.exitUpdate[key] : d.event[key])}</textarea>`
      : `<input id="event-edit-${key}" type="${type}" step="any" value="${v(d.event[key])}">`}</label>`).join('')}
    ${exitFields?`<label>振り返り<textarea id="event-edit-review">${v(d.exitUpdate.review)}</textarea></label>${EXIT_ANALYSIS_FIELDS.map(([key,label])=>`<label>${label}<textarea id="event-edit-${key}">${v(d.exitUpdate.analysis?.[key])}</textarea></label>`).join('')}`:''}
    </div>
    <details><summary>関連画像 ${related.length}枚</summary>
      ${related.length ? `<div class="screenshot-grid">${screenshotTiles(related,t.id)}</div>` : ''}
      <button type="button" data-edit-open-images>関連画像を管理</button></details>
    <div id="event-edit-preview" role="status"></div><div class="journal-editor-actions"><button id="event-edit-preview-button">変更を確認</button><button id="event-edit-save" disabled>変更を保存</button><button id="event-edit-cancel">Cancel</button></div></section>`;
  for (const button of document.querySelectorAll('[data-event-mode]')) button.onclick=()=>setJournalEventEditMode(button.dataset.eventMode);
  setJournalEventEditMode(d.mode);
  document.querySelector('[data-edit-open-images]').onclick=()=>{
    if(d.dirty && !confirmJournalDiscard())return;
    journalDetailTab='images';
    closeEventEditor();
    const filter=document.querySelector('[data-saved-event-filter]');
    if(filter&&Array.from(filter.options).some(option=>option.value===reference)){
      filter.value=reference;
      filter.dispatchEvent(new Event('change',{bubbles:true}));
    }
  };
  document.getElementById('event-edit-analyse').onclick=analyseEventEdit;
  document.getElementById('event-edit-preview-button').onclick=previewEventEdit;
  document.getElementById('event-edit-save').onclick=saveEventEdit;
  for (const type of ['input','change']) document.getElementById('event-edit-preview').parentElement.addEventListener(type, () => {
    if (eventEditDraft) eventEditDraft.dirty = true;
  });
  document.getElementById('event-edit-cancel').onclick=requestJournalEventClose;
  document.getElementById('event-editor').oninput=()=>{d.preview=null;document.getElementById('event-edit-save').disabled=true;};
  document.getElementById('event-editor').scrollIntoView({block:'start'});
}
function renderJournalCommonEditor(d) {
  const trade=load().find(trade=>trade.id===d.tradeId), host=document.getElementById('event-editor-host');
  const groups=[['tags','タグ',loadTags()],['rules','ルール',loadRules()],['mistakes','ミス',loadMistakes()]];
  host.innerHTML=`<section id="event-editor" class="event-editor journal-detail-card"><h3>Trade共通情報</h3><p>${escHtml(trade.symbol)}</p>
    <label>メモ<textarea id="journal-common-notes">${escHtml(trade.notes??'')}</textarea></label>
    ${groups.map(([key,label,items])=>`<fieldset><legend>${label}</legend>${items.map(item=>`<label><input name="${key}" type="checkbox" value="${escHtml(item.id)}" ${trade[key]?.includes(item.id)?'checked':''}> ${escHtml(item.text)}</label>`).join('')||'登録なし'}</fieldset>`).join('')}
    <p id="event-edit-preview" role="status"></p><div class="journal-editor-actions"><button id="event-edit-save">変更を保存</button><button id="event-edit-cancel">Cancel</button></div></section>`;
  host.oninput=()=>{d.dirty=true;};
  host.querySelector('#event-edit-cancel').onclick=requestJournalEventClose;
  host.querySelector('#event-edit-save').onclick=async()=>{
    if(eventEditBusy)return;
    const button=host.querySelector('#event-edit-save');
    eventEditBusy=true;button.disabled=true;
    try{
      const common=Object.fromEntries(groups.map(([key])=>[key,[...host.querySelectorAll('[name='+key+']:checked')].map(input=>input.value)]));
      common.notes=host.querySelector('#journal-common-notes').value;
      await mutateTradeHistory(d.tradeId,d.target,{common},d.revision);
      if(eventEditDraft===d) closeEventEditor();
      refreshTradeManagementViews();
    }catch(error){
      if(eventEditDraft===d){host.querySelector('#event-edit-preview').textContent=error.message;button.disabled=false;}
    }finally{eventEditBusy=false;}
  };
  host.scrollIntoView({block:'start'});
}

function setJournalEventEditMode(mode) {
  eventEditDraft.mode=mode;
  const editor=document.getElementById('event-editor');
  editor.querySelectorAll('[data-event-mode]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.eventMode===mode)));
  editor.querySelectorAll('[data-event-pane]').forEach(pane=>{pane.hidden=pane.dataset.eventPane!==mode;});
}
function analyseEventEdit(){
  const d=eventEditDraft,raw=document.getElementById('event-edit-text').value;
  try{
    let e,exit={},notices=[];
    const trade = load().find(t => t.id === d.tradeId);
    const formatChoice = document.getElementById('event-edit-bulk-format');
    const indentedContinuation = formatChoice ? formatChoice.checked : d.event.rawTextFormat === 'bulk-v1';
    if(d.type==='Entry'){
      const p=parseAnalysisText(raw, { indentedContinuation });if(p.errors.length)throw new Error(p.errors.join('\n'));if(p.classification.kind!=='entry'||!p.classification.explicit)throw new Error('Entryの編集には更新種別: New Entryが必要です。');
      d.entrySymbol=p.fields.symbol??null;d.entryFields=entryImportFields(p.fields,raw,trade,d.target);
      e={type:'Entry',datetime:p.fields.entryAt,price:p.fields.entryPrice,quantity:p.fields.positionSize,realizedPnl:d.event.realizedPnl,reason:p.fields.entryReason??d.event.reason,memo:p.fields.review??d.event.memo};
      if(Object.hasOwn(p.fields,'entryFee'))e.fee=p.fields.entryFee;
      if(!e.datetime||!e.price||!e.quantity)throw new Error('Entry日時・価格・数量が必要です。');
    } else if(d.type==='Exit Review') {
      if (!isExitReviewImport(raw)) throw new Error('編集中eventと更新種別が一致しません。');
      exit=parseBulkTradeEvent({lines:raw.trimStart().split(/\r?\n/).filter(Boolean)}).exitUpdate;
      e={};
    }else{
      const p=parseUpdateImportText(raw, { editing: true, indentedContinuation });notices=[...p.warnings,...p.unknown.map(x=>'未認識項目（原文に保持）: '+x.label)];if(p.errors.length)throw new Error(p.errors.join('\n'));
      e=d.target==='summary'?p.summary:p.event;exit=p.exitUpdate;
      if (d.target !== 'summary') {
        if (!Object.hasOwn(p.fields,'reason')) delete e.reason;
        if (!Object.hasOwn(p.fields,'memo') && !Object.hasOwn(p.fields,'review')) delete e.memo;
      } else if (!Object.hasOwn(p.fields,'price')) delete e.price;

      if (d.target !== 'summary' && !Object.hasOwn(p.fields, 'realizedPnl')) delete e.realizedPnl;
      if((p.summary?'Final Summary':p.event.type)!==d.type)throw new Error('編集中eventと更新種別が一致しません。');
    }
    d.parseNotice=notices.join('\n');d.parsed=true;d.rawText=raw;d.event={...d.event,...e,rawText:raw};if (formatChoice) d.event.rawTextFormat = indentedContinuation ? 'bulk-v1' : 'individual';d.exitUpdate={...d.exitUpdate,...exit,analysis:{...d.exitUpdate.analysis,...exit.analysis}};
    renderEventEditor();previewEventEdit();
  }catch(e){document.getElementById('event-edit-preview').textContent=e.message;document.getElementById('event-edit-save').disabled=true;d.preview=null;}
}
function readEventEditPatch(){
  const d=eventEditDraft,summary=d.target==='summary',event={...d.event};
  const formatChoice = document.getElementById('event-edit-bulk-format');
  if (formatChoice && formatChoice.checked !== (d.event.rawTextFormat === 'bulk-v1')) throw new Error('選択した形式でテキストを再解析してください。');
  if(document.getElementById('event-edit-text').value!==d.rawText)throw new Error('貼り付けテキストを先に解析してください。');
  for(const [key] of eventEditorFields(d.type)){
    if(summary&&['reason','memo'].includes(key))continue;
    const field=document.getElementById('event-edit-'+key);
    const value=field.value;
    // datetime-local can omit zero seconds from an otherwise unchanged timestamp.
    if(key==='datetime'&&value&&tradeEventTimeKey(value)===tradeEventTimeKey(event.datetime))continue;
    if (['fee', 'realizedPnl'].includes(key)) {
      const amount = readTradeMoney(value, key === 'fee' ? '手数料' : (summary ? UNKNOWN_BASIS_PNL_LABEL : 'Gross P&L'));
      if (amount !== null || event[key] !== undefined) event[key] = amount;
    } else event[key]=['price','quantity'].includes(key)?value===''?null:Number(value):value;
  }
  event.rawText=d.rawText;
  const patch=summary?{summary:event}:d.type==='Exit Review'?{}:{event};
  if(d.type==='Entry'&&isCryptoTrade(load().find(t=>t.id===d.tradeId))){patch.entryFields={...d.entryFields};if(d.entrySymbol)patch.entrySymbol=d.entrySymbol;if(d.target==='legacy-entry')Object.assign(patch.entryFields,{entryAt:event.datetime,entryPrice:event.price,positionSize:event.quantity,...(Object.hasOwn(event, 'fee') ? {entryFee:event.fee} : {}),entryReason:event.reason,review:event.memo});}
  if(d.type==='Entry'&&document.getElementById('event-entry-symbol')){
    const symbol=normalizeEnteredSymbol(document.getElementById('event-entry-symbol').value);
    if (!symbol) throw new Error('銘柄を入力してください。');
    const trade=load().find(t=>t.id===d.tradeId);
    if(symbol!==trade.symbol) patch.entrySymbol=symbol;
    const get=id=>document.getElementById('event-entry-'+id).value;
    const strategy=get('strategy').trim();
    Object.assign(patch.entryFields,{entryReason:event.reason,review:event.memo,direction:get('direction'),stopLossPrice:cryptoNumber('event-entry-stopLossPrice'),
      takeProfitPrice:cryptoNumber('event-entry-takeProfitPrice'),strategy:!strategy||CRYPTO_STRATEGIES.includes(strategy)?strategy:'その他',
      strategyOther:!strategy||CRYPTO_STRATEGIES.includes(strategy)?'':strategy,
      orderFlow:{...trade.cryptoJournal.orderFlow,...Object.fromEntries(CRYPTO_FLOW_FIELDS.map(([key])=>[key,get('orderFlow-'+key)]))},
      entryAnalysis:{...trade.cryptoJournal.entryAnalysis,...Object.fromEntries(ENTRY_ANALYSIS_FIELDS.map(([key])=>[key,get('entryAnalysis-'+key)]))}
    });
  }
  if(['Final Exit','Final Summary','Exit Review'].includes(d.type)){
    patch.exitUpdate={...d.exitUpdate,review:document.getElementById('event-edit-review').value,
      reason:document.getElementById('event-edit-reason').value,memo:document.getElementById('event-edit-memo').value,
      analysis:Object.fromEntries(EXIT_ANALYSIS_FIELDS.map(([key])=>[key,document.getElementById('event-edit-'+key).value]))};
    if(d.type==='Exit Review')patch.exitUpdate.rawText=d.rawText;
    if(summary){patch.summary.result=event.realizedPnl>0?'Win':event.realizedPnl<0?'Loss':'BE';}
  }
  return patch;
}
function showEventEditError(message) {
  const status = document.getElementById('event-edit-preview');
  status.textContent = message;
  const fields = [...eventEditorFields(eventEditDraft.type), ['text','テキスト']];
  for (const [key,label] of fields) {
    if (message.includes(label) || (key === 'realizedPnl' && message.includes('損益'))) {
      appendJournalErrorTarget(status,label,document.getElementById('event-edit-'+key));
    }
  }
}
function previewEventEdit(){
  try{
    const d=eventEditDraft,trade=load().find(t=>t.id===d.tradeId),patch=readEventEditPatch();
    const next=tradeMutationCandidate(trade,d.target,patch),s=getResolvedTradeState(next);
    assertJournalEditedEntryUnique(trade,next,load());
    const before=getResolvedTradeState(trade);
    const original=d.target==='legacy-entry'?{datetime:trade.cryptoJournal.entryAt,price:trade.cryptoJournal.entryPrice,quantity:trade.cryptoJournal.positionSize,fee:trade.cryptoJournal.entryFee}
      :d.target==='summary'?trade.finalSummary:trade.events?.find(event=>event.id===d.target);
    const revised=patch.event??patch.summary;
    const rows=eventEditorFields(d.type).filter(([key])=>original && revised && !Object.is(original[key],revised[key])).map(([key,label])=>
      [d.type==='Final Summary' && key==='realizedPnl' ? UNKNOWN_BASIS_PNL_LABEL : label,original[key],revised[key],({price:'price',realizedPnl:'pnl',fee:'fee',quantity:'quantity',datetime:'date'})[key]]);
    if (d.target !== 'review') for (const [label,key,kind] of [
      ['平均Entry','averageEntryPrice','price'],['総Entry数量','totalEntryQuantity','quantity'],['決済済み数量','closedQuantity','quantity'],
      ['残数量','remainingQuantity','quantity'],['Gross P&L','grossRealizedPnl','pnl'],['Total Fees','totalFees','fee'],['Net P&L','netRealizedPnl','pnl'],['ステータス','status']
    ]) rows.push([label,before[key],s[key],kind]);
    const show=(value,kind)=>kind==='date'?journalDateTime(value):kind?journalNumber(value,kind):String(value??'—');
    const cells=([label,oldValue,newValue,kind])=>`<tr class="${Object.is(oldValue,newValue)?'':'journal-changed'}"><th scope="row">${escHtml(label)}</th>
      ${[oldValue,newValue].map(value=>`<td title="${escHtml(String(value??'—'))}">${escHtml(show(value,kind))}</td>`).join('')}</tr>`;
    const precision=rows.filter(([,oldValue,newValue,kind])=>!Object.is(oldValue,newValue)&&show(oldValue,kind)===show(newValue,kind));
    d.preview={patch,proof:JSON.stringify(patch)};
    document.getElementById('event-edit-preview').innerHTML=`<p>${escHtml(s.status+' · '+(s.result??''))}</p>
      ${rows.length ? `<table class="journal-edit-compare"><thead><tr><th>項目</th><th>変更前</th><th>変更後</th></tr></thead><tbody>${rows.map(cells).join('')}</tbody></table>` : ''}
      ${precision.length ? `<details><summary>変更の保存精度</summary><ul>${precision.map(([label,oldValue,newValue])=>`<li>${escHtml(label+' · '+String(oldValue)+' → '+String(newValue))}</li>`).join('')}</ul></details>` : ''}
      ${s.issues.length ? `<p>警告 · ${escHtml(s.issues.map(i=>i.code).join(', '))}</p>` : ''}
      ${d.parseNotice ? '<p>'+escHtml(d.parseNotice)+'</p>' : ''}`;
    document.getElementById('event-edit-save').disabled=false;
  }catch(e){eventEditDraft.preview=null;showEventEditError(e.message);document.getElementById('event-edit-save').disabled=true;}
}
async function saveEventEdit(){
  const d=eventEditDraft;if(eventEditBusy||!d?.preview)return;
  try{
    if(JSON.stringify(readEventEditPatch())!==d.preview.proof)throw new Error('変更内容を再確認してください。');
    eventEditBusy=true;document.getElementById('event-edit-save').disabled=true;
    await mutateTradeHistory(d.tradeId,d.target,d.preview.patch,d.revision);
    if(eventEditDraft===d){eventEditBusy=false;closeEventEditor();}
    refreshTradeManagementViews();
  }catch(e){if(eventEditDraft===d){showEventEditError(e.message);document.getElementById('event-edit-save').disabled=false;}}
  finally{eventEditBusy=false;}
}
function requestJournalEventClose() {
  if (eventEditBusy) return;
  if (!eventEditDraft?.dirty) { closeEventEditor(); return; }
  const draft=eventEditDraft, dialog=document.getElementById('journal-discard-editor');
  dialog.returnValue='keep';
  dialog.onclose=()=>{if (eventEditDraft===draft && dialog.returnValue==='discard') closeEventEditor();};
  dialog.showModal();
}

function closeEventEditor(consume=true){
  eventEditDraft=null;
  const discard=document.getElementById('journal-discard-editor');
  if(discard.open)discard.close();
  if(consume&&history.state?.tjEventEditor){detailHistoryClosing=true;history.back();}
  renderTradeDetail();
}
async function deleteSavedEvent(target){
  if(eventEditBusy||eventEditDraft)return;
  const t=load().find(t=>t.id===activeTradeDetailId);if(!confirm('このeventを削除しますか？状態・損益を再計算します。'))return;
  try{eventEditBusy=true;await mutateTradeHistory(t.id,target,{},updateImportRevision(t),true);refreshTradeManagementViews();}
  catch(e){alert(e.message);}finally{eventEditBusy=false;}
}
function refreshTradeManagementViews(){renderStats();renderCalendar();if(state.view==='trades')renderTrades();refreshCurrentModal();if(activeTradeDetailId)renderTradeDetail();}
window.addEventListener('popstate',e=>{
  if(detailHistoryClosing){detailHistoryClosing=false;if(pendingDetailOpen){const id=pendingDetailOpen;pendingDetailOpen=null;setTimeout(()=>openTradeDetail(id),0);}return;}
  if(pendingDetailClose){pendingDetailClose=false;setTimeout(()=>closeTradeDetail(),0);return;}
  if(eventEditDraft&&!e.state?.tjEventEditor){
    if(eventEditDraft.dirty && !confirmJournalDiscard()){
      history.pushState({...history.state,tjTradeDetail:tradeDetailToken,tjEventEditor:true},'',location.href);
      return;
    }
    closeEventEditor(false);return;
  }
  if(activeTradeDetailId&&e.state?.tjTradeDetail!==tradeDetailToken&&!hasTradeEditorNavigation())closeTradeDetail(false);
  if(!activeTradeDetailId&&e.state?.tjTradeDetail){const{tjTradeDetail,tjEventEditor,...rest}=e.state;history.replaceState(rest,'',location.href);}
});
document.body.insertAdjacentHTML('beforeend','<div id="trade-detail-overlay" class="overlay" role="dialog" aria-label="Trade Detail"></div>');

function tradeEntryTarget(){return load().find(t=>t.id===activeTradeDetailId)?.events?.find(e=>e.type==='Entry')?.id || 'legacy-entry';}
function entryImportFields(fields,raw,trade,target){
  const c=trade.cryptoJournal;if(!c)return {};
  const patch={analysisText:raw};
  for(const key of ['direction','strategy','entryReason','review','stopLossPrice','takeProfitPrice'])if(fields[key]!==undefined)patch[key]=fields[key];
  if(fields.strategy!==undefined&&!CRYPTO_STRATEGIES.includes(fields.strategy)){patch.strategy='その他';patch.strategyOther=fields.strategy;}
  const flows=Object.fromEntries(CRYPTO_FLOW_FIELDS.filter(([key])=>fields[key]!==undefined).map(([key])=>[key,fields[key]]));
  const analysis=Object.fromEntries(ENTRY_ANALYSIS_FIELDS.filter(([key])=>fields[key]!==undefined).map(([key])=>[key,fields[key]]));
  if(Object.keys(flows).length)patch.orderFlow={...c.orderFlow,...flows};
  if(Object.keys(analysis).length)patch.entryAnalysis={...c.entryAnalysis,...analysis};
  return patch;
}
