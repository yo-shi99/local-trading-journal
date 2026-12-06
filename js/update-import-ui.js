let updateImportSaving = false;
let updateImportImagesBusy = false;
let updateImportTargetId = null;
let updateImportGeneration = 0;
let updateImportPending = null;
let updateImportImages = [];
let updateImportCategoryState;
let updateImportEntryAppliedText = null;

function setJournalEntryMode(mode) {
  const form = document.getElementById('trade-form');
  const manual = mode === 'manual';
  form.dataset.entryMode = manual ? 'manual' : 'import';
  for (const button of form.querySelectorAll('[data-entry-mode]')) button.setAttribute('aria-pressed', String(button.dataset.entryMode === form.dataset.entryMode));
  document.getElementById('journal-manual-fields').hidden = !manual;
  document.getElementById('update-import').hidden = manual;
}
function invalidateReviewedManualFields(event) {
  if (updateImportPending?.kind !== 'new' || !event.target.closest('#journal-manual-fields')) return;
  invalidateUpdateImport('手動編集の内容が変わりました。再解析して確認してください。');
  document.getElementById('journal-manual-status').textContent = 'Importのプレビューは再検証が必要です。';
}
document.getElementById('trade-form').addEventListener('input',invalidateReviewedManualFields);
document.getElementById('trade-form').addEventListener('change',invalidateReviewedManualFields);

function renderUpdateImportTarget(trade) {
  if (!trade) { document.getElementById('update-import-target').textContent = '新規Trade · New Entry（更新種別なしの旧Entry形式も利用可）'; return; }
  const c = trade.cryptoJournal, baseline = getLegacyEntryBaseline(trade), s = getResolvedTradeState(trade);
  document.getElementById('update-import-target').textContent = `対象取引: ${trade.symbol} / ${c?.direction || trade.side || '—'}\nEntry ${journalDateTime(c?.entryAt || baseline?.datetime || trade.date)}\n平均Entry ${journalNumber(s.averageEntryPrice ?? c?.entryPrice ?? baseline?.price,'price')}\n現在残数量 ${journalNumber(s.remainingQuantity)} ${trade.symbol} / ${s.status}`;
}
function invalidateUpdateImport(message = '') {
  updateImportPending = null;
  document.getElementById('update-import-confirm').disabled = true;
  document.getElementById('update-import-preview').textContent = '';
  document.getElementById('update-import-duplicates').replaceChildren();
  document.getElementById('update-import-card').replaceChildren();
  document.getElementById('update-import-status').textContent = message;
}
function showUpdateImportErrors(messages) {
  const input = document.getElementById('update-import-text');
  const container = document.getElementById('update-import-status');
  const list = document.createElement('ul');
  for (const message of messages) {
    const item = document.createElement('li');
    item.textContent = message;
    list.append(item);
  }
  const link = document.createElement('button');
  link.type = 'button';
  link.className = 'btn btn-ghost';
  link.textContent = '原文を修正';
  link.onclick = () => { document.getElementById('update-import-source').open = true; input.focus(); };
  const count = document.createElement('strong');
  count.textContent = messages.length + '件の入力エラー';
  container.replaceChildren(count, list, link);
}
function individualImportImages(info) {
  const offset = document.getElementById('update-import-offset').value.trim();
  return updateImportImages.map(({categoryManual, ...image}) => {
    const unique = updateImportImages.filter(other => other.name === image.name).length === 1;
    const metadata = unique && info?.metadata.get(image.name);
    return metadata ? { ...image, cursorMetadata: journalCursorMetadata(metadata, offset) } : image;
  });
}
document.getElementById('update-import-offset').addEventListener('input', () => invalidateUpdateImport('約定のUTCオフセットを変更しました。再解析してください。'));

function resetUpdateImport(trade) {
  document.getElementById('update-import-offset').value = '';
  updateImportGeneration++;
  updateImportTargetId = trade?.id || null;
  updateImportImagesBusy = false;
  updateImportImages = [];
  updateImportEntryAppliedText = null;
  setJournalEntryMode(trade ? 'manual' : 'import');
  document.getElementById('journal-manual-status').textContent = '';
  document.getElementById('update-import-text').value = '';
  document.getElementById('update-import-source').open = true;
  document.getElementById('update-import-input').value = '';
  document.getElementById('update-import-images').innerHTML = '';
  syncUpdateImportCategory();
  invalidateUpdateImport();
  renderUpdateImportTarget(trade);
}
function syncUpdateImportCategory(analysisFailed = false) {
  const text = document.getElementById('update-import-text').value;
  const { kind, type, explicit, reason } = isExitReviewImport(text)
    ? { kind: 'update', type: 'Exit Review', explicit: true } : classifyChatgptText(text);
  const fallback = updateImportTargetId ? 'Update' : 'Entry';
  let category = fallback, status;
  if (!text.trim()) status = 'テキスト未入力';
  else if (reason === 'duplicate-type') status = '更新種別が複数あります';
  else if (kind === 'invalid') status = '更新種別が不正です';
  else if (!explicit) status = '更新種別が未指定です';
  else if (updateImportTargetId ? kind !== 'update' : kind !== 'entry') status = '対象Tradeと更新種別が不整合です';
  else if (analysisFailed) status = 'テキスト解析に失敗しました';
  else category = screenshotCategoryForTradeAction(type ?? 'New Entry');
  const message = status ? `未判定（${status}）・初期値: ${category}` : `自動分類: ${category}`;
  const changed = updateImportCategoryState?.message !== message;
  updateImportCategoryState = { category, automatic: !status, message };
  document.getElementById('update-import-category-status').textContent = message;
  document.getElementById('update-import-category').value = category;
  for (const image of updateImportImages) if (!image.categoryManual) image.category = category;
  return changed;
}

function renderUpdateImportImages() {
  document.getElementById('update-import-images').innerHTML = updateImportImages.map(image =>
    `<figure class="screenshot-tile"><button type="button" class="screenshot-open" data-shot-id="${escHtml(image.id)}" data-shot-import aria-label="${escHtml(image.name)}を拡大"><img class="exit-draft-image" src="${screenshotSource(image)}" alt="${escHtml(image.name)}" loading="lazy"></button>
      <figcaption>${escHtml(image.name)} · ${image.categoryManual ? '手動指定' : updateImportCategoryState.automatic ? '自動分類' : '未判定・初期値'}</figcaption>
      <label>種別<select data-update-import-category="${escHtml(image.id)}" aria-label="${escHtml(image.name)}の種別">${savedScreenshotCategoryOptions(image.category)}</select></label>
      <button type="button" class="screenshot-remove" data-update-import-remove="${escHtml(image.id)}">追加を取り消す</button></figure>`).join('');
  scheduleScreenshotCleanup();
}
function newEntryImportProof() {
  return JSON.stringify({ cryptoJournal: readCryptoJournalDraft(null), symbol: selectedCryptoChoice('crypto-asset'), otherSymbol: document.getElementById('crypto-symbol-other').value,
    screenshots: screenshotDraft.map(({ blob, dataUrl, ...metadata }) => metadata), tags: getCheckedTagIds(), mistakes: getCheckedMistakeIds(), rules: getCheckedRuleIds() });
}
function isExitReviewImport(text) {
  return /^更新種別: Exit Review(?:\r?\n|$)/.test(text.trimStart());
}

function previewNewEntryImport(text) {
  const parsed = parseAnalysisText(text, { registration: true });
  if (parsed.errors.length) throw new Error(parsed.errors.join('\n'));
  if (parsed.classification.kind !== 'entry') throw new Error('新規TradeではNew Entryだけを受け付けます。更新は対象の既存Tradeを開いて貼り付けてください。');
  if (updateImportEntryAppliedText !== text) {
    cryptoFormActive = true;
    document.getElementById('crypto-fields').hidden = false;
    document.getElementById('legacy-trade-fields').hidden = true;
    document.getElementById('legacy-notes').hidden = true;
    document.getElementById('crypto-analysis-text').value = text;
    applyAnalysisText({ confirmOverwrite: false });
    updateImportEntryAppliedText = text;
  }
  const c = readCryptoJournalDraft(null);
  return { kind: 'new', text, proof: newEntryImportProof(), c, parsed };
}
function renderImportPreview(preview) {
  const fmt = value => value === null || value === undefined ? '未取得' : typeof value === 'number' ? journalNumber(value) : String(value);
  const lines = [];
  if (preview.kind === 'new') {
    const c = preview.c;
    lines.push('更新種別: New Entry', `銘柄: ${selectedCryptoChoice('crypto-asset') === 'その他' ? document.getElementById('crypto-symbol-other').value : selectedCryptoChoice('crypto-asset')}`,
      `方向: ${c.direction}`, `Entry日時: ${journalDateTime(c.entryAt)}`, `Entry価格: ${journalNumber(c.entryPrice,'price')}`, `数量: ${fmt(c.positionSize)}`, `SL: ${journalNumber(c.stopLossPrice,'price')}`, `TP: ${journalNumber(c.takeProfitPrice,'price')}`, `手数料: ${journalNumber(c.entryFee,'fee')}`,
      `戦略: ${c.strategy === 'その他' ? c.strategyOther : c.strategy}`, `Entry理由: ${c.entryReason}`, `Entry時メモ: ${c.review}`,
      ...ENTRY_ANALYSIS_FIELDS.map(([key,label]) => `${label}: ${c.entryAnalysis?.[key] || ''}`), ...CRYPTO_FLOW_FIELDS.map(([key,label]) => `${label}: ${c.orderFlow[key]}`));
    if (preview.parsed.unknown.length) lines.push('未認識項目（原文に保持）: '+preview.parsed.unknown.join('、'));
    if (preview.parsed.warnings.length) lines.push('注意: '+preview.parsed.warnings.join('、'));
  } else if (preview.kind === 'review') {
    lines.push('更新種別: Exit Review', ...Object.entries(preview.exitUpdate).filter(([, value]) => typeof value === 'string').map(([key,value]) => key + ': ' + value));
  } else {
    const e = preview.summary ? { type: 'Final Summary', ...preview.summary } : preview.event;
    lines.push(`更新種別: ${fmt(e.type)}`, `日時: ${journalDateTime(e.datetime)}`, `価格: ${journalNumber(e.price,'price')} ${preview.units.price || ''}`,
      `数量: ${preview.summary ? '履歴未記録・推測しません' : fmt(e.quantity)}`, `実現損益: ${journalNumber(e.realizedPnl,'pnl')}`, `結果: ${preview.after?.result || (preview.after?.status==='Invalid'?'Invalid':'未確定')}`);
    if (!preview.summary) {
      const f = getEventFinancials(e);
      lines.push(`手数料: ${journalNumber(f.fee,'fee')}`);
      if (e.type !== 'Add Entry') lines.push(`Net P&L: ${journalNumber(f.netRealizedPnl,'pnl')}`, `手数料率: ${f.feeRate === null ? '—' : f.feeRate.toFixed(2) + '%'}`);
    }
    if (!preview.summary) lines.push(`理由: ${e.reason}`, `メモ: ${e.memo}`);
    const labels = { review: 'Exitレビュー', reason: 'Exit理由', memo: 'Exit時メモ', result: '原文の結果（参考）' };
    for (const [key,value] of Object.entries(preview.exitUpdate)) {
      if (key === 'analysis') lines.push(...EXIT_ANALYSIS_FIELDS.filter(([k]) => Object.hasOwn(value,k)).map(([k,label]) => `${label}: ${value[k]}`));
      else lines.push(`${labels[key]}: ${value}`);
    }
    if (preview.after) lines.push('\n反映後:', `残数量 ${fmt(preview.before.remainingQuantity)} → ${fmt(preview.after.remainingQuantity)}`,
      `累計実現損益 ${journalNumber(preview.before.realizedPnl,'pnl')} → ${tradePnlDisplay(preview.after, preview.after.realizedPnl,n=>journalNumber(n,'pnl'))}`,`Gross ${tradePnlDisplay(preview.after, preview.after.grossRealizedPnl,n=>journalNumber(n,'pnl'))} / Fees ${journalNumber(preview.after.totalFees,'fee')} / Net ${journalNumber(preview.after.netRealizedPnl,'pnl')}${preview.after.feeCoverage==='partial'?'（一部未登録・主成績はGross）':''}`, `平均建値 ${journalNumber(preview.before.averageEntryPrice,'price')} → ${journalNumber(preview.after.averageEntryPrice,'price')}`, `累積Gross ${journalNumber(preview.before.grossRealizedPnl,'pnl')} → ${journalNumber(preview.after.grossRealizedPnl,'pnl')}`, `累積Fees ${journalNumber(preview.before.totalFees,'fee')} → ${journalNumber(preview.after.totalFees,'fee')}`, `累積Net ${journalNumber(preview.before.netRealizedPnl,'pnl')} → ${journalNumber(preview.after.netRealizedPnl,'pnl')}`, `総Entry数量 ${fmt(preview.after.totalEntryQuantity)}`, `状態 ${preview.after.status}`);
    if (preview.unknown.length) lines.push('\n未認識項目（原文に保持）:', ...preview.unknown.map(item => `${item.label}: ${item.value}`));
    if (preview.warnings.length) lines.push('\n注意:', ...preview.warnings);
  }
  if (preview.imageInfo?.warnings.length) lines.push(...preview.imageInfo.warnings);
  if (preview.duplicates?.length) lines.push('重複候補（保存時に確認）:', ...preview.duplicates.map(entryDuplicateDescription));
  lines.push(`追加画像: ${updateImportImages.length}枚`,
    ...updateImportImages.map(image => `${image.name}: ${image.category}${image.categoryManual ? '（手動）' : ''}`));
  document.getElementById('update-import-preview').textContent = lines.join('\n');
  const fill = preview.kind === 'new' ? {type:'New Entry',datetime:preview.c.entryAt,price:preview.c.entryPrice,quantity:preview.c.positionSize,fee:preview.c.entryFee}
    : preview.kind === 'review' ? {type:'Exit Review'} : preview.summary ? {type:'Final Summary',...preview.summary} : preview.event;
  const title = preview.kind === 'new' ? selectedCryptoChoice('crypto-asset') === 'その他' ? document.getElementById('crypto-symbol-other').value : selectedCryptoChoice('crypto-asset') : null;
  const fields = [['約定日時',fill.datetime,'date'],['価格',fill.price,'price'],['数量',fill.quantity,'quantity'],['手数料',fill.fee,'fee'],['実現Gross',fill.realizedPnl,'pnl']]
    .filter(([,value])=>value!==null && value!==undefined);
  document.getElementById('update-import-card').innerHTML = `<article class="journal-preview-card event-${journalEventClass(fill.type)}">
    <strong>${escHtml(fill.type || '更新')}</strong> ${title ? '<b>'+escHtml(title)+'</b> '+escHtml(preview.c.direction) : ''}
    ${(preview.after || preview.kind==='new') ? journalStatusHtml(preview.after ?? {isValid:true,status:'Open'}) : ''}
    <dl class="journal-card-values">${fields.map(([label,value,kind])=>'<div><dt>'+label+'</dt><dd>'+escHtml(kind==='date'?journalDateTime(value):journalNumber(value,kind))+'</dd></div>').join('')}</dl></article>`;
  if (preview.before && preview.after && !preview.summary) {
    const quantities = [preview.before.remainingQuantity,preview.after.remainingQuantity];
    if (quantities.every(Number.isFinite)) {
      const max = Math.max(...quantities) || 1;
      document.getElementById('update-import-card').insertAdjacentHTML('beforeend', '<div class="journal-quantity-bars">' + quantities.map((qty,index) =>
        '<label>' + (index ? '更新後' : '更新前') + ' 残数量 ' + escHtml(fmt(qty)) + '<meter min="0" max="' + max + '" value="' + qty + '"></meter></label>').join('') + '</div>');
    }
  }
  document.getElementById('update-import-duplicates').innerHTML = (preview.duplicates ?? []).map(trade => candidateLinkHtml(trade.id, '既存Tradeを確認: ' + entryDuplicateDescription(trade))).join('');
}
async function analyseUpdateImport() {
  if (editingId !== updateImportTargetId || updateImportSaving || updateImportImagesBusy) return;
  const generation = updateImportGeneration, id = updateImportTargetId, text = document.getElementById('update-import-text').value;
  invalidateUpdateImport('解析しています…');
  try {
    if (!text.trim()) throw new Error('ChatGPT取引テキストを貼り付けてください。');
    let preview;
    const imageInfo = parseBulkImageMetadata(text);
    if (!id) {
      preview = previewNewEntryImport(text);
      const symbol = selectedCryptoChoice('crypto-asset') === 'その他' ? document.getElementById('crypto-symbol-other').value : selectedCryptoChoice('crypto-asset');
      const candidate = { symbol, cryptoJournal: preview.c };
      const key = bulkTradeEntryKey(candidate);
      preview.duplicates = (await dbGetAll('trades')).filter(trade => bulkTradeEntryKey(trade) === key);
      if (generation !== updateImportGeneration || text !== document.getElementById('update-import-text').value) return;
    }
    else {
      const trade = await dbGet('trades', id);
      if (generation !== updateImportGeneration || text !== document.getElementById('update-import-text').value) return;
      if (!trade) throw new Error('対象取引が見つかりません。');
      if (isExitReviewImport(imageInfo.body)) {
        const block = parseBulkTradeEvent({ lines: imageInfo.body.trimStart().split(/\r?\n/).filter(Boolean) });
        preview = { kind: 'review', exitUpdate: block.exitUpdate, text, tradeId: id, revision: updateImportRevision(trade) };
      } else preview = { ...previewUpdateImport(trade, text), kind: 'update', text };
      renderUpdateImportTarget(trade);
    }
    const offset = document.getElementById('update-import-offset').value.trim();
    if (offset && !validCursorOffset(offset)) throw new Error('約定のUTCオフセットを +09:00 の形式で入力してください。');
    preview.imageInfo = imageInfo;
    syncUpdateImportCategory(Boolean(preview.errors?.length));
    renderUpdateImportImages();
    renderImportPreview(preview);
    const time = preview.c?.entryAt ?? preview.event?.datetime ?? preview.summary?.datetime;
    for (const image of individualImportImages(imageInfo)) {
      const warning = updateImportImages.filter(other => other.name === image.name).length > 1;
      if (!image.cursorMetadata && !warning) continue;
      const line = document.createElement('p');
      line.textContent = image.name + ' · ' + (warning ? '同名画像のためカーソル情報の関連付けを保留' : cursorMatch(image.cursorMetadata, time, offset));
      document.getElementById('update-import-card').append(line);
    }
    if (preview.errors?.length) document.getElementById('update-import-source').open = true;
    if (preview.errors?.length) showUpdateImportErrors(preview.errors);
    else {
      updateImportPending = preview;
      document.getElementById('update-import-source').open = false;
      document.getElementById('update-import-confirm').disabled = false;
      document.getElementById('update-import-status').textContent = '対象・内容を確認して「保存」で確定してください。まだ保存していません。';
    }
  } catch (error) {
    if (generation === updateImportGeneration) {
      document.getElementById('update-import-source').open = true;
      syncUpdateImportCategory(true);
      renderUpdateImportImages();
      invalidateUpdateImport();
      showUpdateImportErrors(error.message.split('\n').filter(Boolean));
    }
  }
}
async function confirmUpdateImport() {
  if (!updateImportPending || updateImportSaving || updateImportImagesBusy || exitScreenshotsBusy || screenshotsBusy || exitUpdateSaving || cryptoSaving || legacyTradeSaving) return;
  const pending = updateImportPending, generation = updateImportGeneration;
  if ((pending.kind === 'new' ? editingId !== null : pending.tradeId !== editingId || pending.tradeId !== updateImportTargetId) || pending.text !== document.getElementById('update-import-text').value) return invalidateUpdateImport('対象が変わりました。再解析してください。');
  updateImportSaving = true;
  document.getElementById('update-import-confirm').disabled = true;
  try {
    const images = individualImportImages(pending.imageInfo);
    if (pending.kind === 'review') for (const image of images) image.importImageRefs = [{type:'Exit Review'}];
    if (pending.kind === 'new') {
      if (pending.proof !== newEntryImportProof()) throw new Error('手動編集の内容が変わりました。再解析してプレビューを確認してください。');
      const saved = await saveCryptoJournalTrade({ unified: true, importImages: images });
      if (!saved && generation === updateImportGeneration) invalidateUpdateImport('保存できませんでした。入力は保持しています。内容を確認して再解析してください。');
    } else {
      if (pending.kind === 'review') await saveTradeExitUpdate(pending.tradeId, pending.exitUpdate, images, pending.revision);
      else await commitUpdateImport({ tradeId: pending.tradeId, rawText: pending.text, expectedRevision: pending.revision, images });
      if (generation === updateImportGeneration && editingId === pending.tradeId) {
        hideForm(); clearForm(); refreshCurrentModal(); renderStats(); renderCalendar();
        if (state.view === 'trades') renderTrades();
        completeTradeEditorNavigation();
      }
    }
  } catch (error) { if (generation === updateImportGeneration) invalidateUpdateImport(error.message || '保存できませんでした。原文は保持しています。'); }
  finally { updateImportSaving = false; }
}
function cancelUpdateImport() { cancelForm(); }

async function addUpdateImportImages(files) {
  if (!files.length || updateImportSaving || updateImportImagesBusy) return;
  const generation = updateImportGeneration;
  updateImportImagesBusy = true; invalidateUpdateImport('画像を端末内で圧縮しています…');
  try {
    const images = [];
    for (const file of files) { if (generation !== updateImportGeneration) return; images.push(await compressScreenshot(file)); }
    if (generation !== updateImportGeneration) return;
    validateScreenshots(images);
    updateImportImages = [...updateImportImages, ...images.map(image => ({ ...image, category: updateImportCategoryState.category, categoryManual: false }))];
    renderUpdateImportImages();
    invalidateUpdateImport('画像を準備しました。「解析して確認」を押してください。');
  } catch (error) { if (generation === updateImportGeneration) invalidateUpdateImport('画像を追加できませんでした。既存画像は変更していません。'); }
  finally { if (generation === updateImportGeneration) updateImportImagesBusy = false; }
}
document.getElementById('update-import-text').addEventListener('input', () => {
  if (syncUpdateImportCategory() && updateImportImages.length) renderUpdateImportImages();
  invalidateUpdateImport('変更した原文を再解析してください。');
});
function setUpdateImportImageCategories(category, id) {
  if (updateImportSaving || !SCREENSHOT_CATEGORIES.includes(category)) return;
  for (const image of updateImportImages) {
    if (id && image.id !== id) continue;
    image.category = category;
    image.categoryManual = true;
  }
  renderUpdateImportImages();
  invalidateUpdateImport('画像分類を変更しました。再解析してください。');
}
document.getElementById('update-import-category').addEventListener('change', event => {
  setUpdateImportImageCategories(event.target.value);
  event.target.value = updateImportCategoryState.category;
});
document.getElementById('update-import-images').addEventListener('change', event => {
  const select = event.target.closest('[data-update-import-category]');
  if (select) setUpdateImportImageCategories(select.value, select.dataset.updateImportCategory);
});
document.getElementById('update-import-input').addEventListener('change', event => { const files = [...event.target.files]; event.target.value = ''; addUpdateImportImages(files); });
document.getElementById('update-import-images').addEventListener('click', event => {
  const button = event.target.closest('[data-update-import-remove]');
  if (button && !updateImportImagesBusy && !updateImportSaving) { updateImportImages = updateImportImages.filter(image => image.id !== button.dataset.updateImportRemove); renderUpdateImportImages(); invalidateUpdateImport('画像を変更しました。再解析してください。'); }
});
