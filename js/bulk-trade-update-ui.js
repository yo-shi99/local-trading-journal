const bulkUpdateUi = { preview: null, busy: false };
const bulkUpdateElement = id => document.getElementById('bulk-update-' + id);

function openBulkTradeUpdate(restore = false) {
  bulkUpdateUi.restore = restore;
  bulkUpdateElement('title').textContent = restore ? '旧Tradeの約定履歴復元' : '既存Trade一括更新';
  bulkUpdateElement('label').textContent = restore ? LEGACY_RESTORE_HEADER + ' テキスト' : 'Bulk Trade Update テキスト';
  bulkUpdateElement('save').textContent = restore ? '全件を復元' : '選択分を保存';
  bulkUpdateElement('dialog').showModal();
}

function clearBulkUpdatePreview() {
  bulkUpdateUi.preview = null;
  bulkUpdateElement('form').hidden = false;
  bulkUpdateElement('preview').replaceChildren();
  bulkUpdateElement('status').textContent = '';
  bulkUpdateElement('save').disabled = true;
}

function closeBulkTradeUpdate() {
  if (bulkUpdateUi.busy) return;
  if (bulkUpdateElement('text').value.trim() && !confirm('未保存の一括更新を破棄しますか？')) return;
  bulkUpdateElement('text').value = '';
  clearBulkUpdatePreview();
  bulkUpdateElement('dialog').close();
}

function setBulkUpdateBusy(busy) {
  bulkUpdateUi.busy = busy;
  for (const id of ['text', 'analyse', 'close']) bulkUpdateElement(id).disabled = busy;
  bulkUpdateElement('preview').inert = busy;
  bulkUpdateElement('save').disabled = true;
}

async function analyseBulkTradeUpdate() {
  if (bulkUpdateUi.busy) return;
  clearBulkUpdatePreview();
  setBulkUpdateBusy(true);
  try {
    const text = bulkUpdateElement('text').value;
    if (bulkUpdateUi.restore) { await previewLegacyTradeHistory(text); return; }
    const patches = parseBulkTradeUpdate(text);
    const [originals, receipt] = await Promise.all([readBulkUpdateTrades(patches.keys()), bulkImportReceiptForText(text)]);
    const selected = new Set(), inspections = new Map();
    for (const [id, events] of patches) {
      for (const event of events.values()) {
        const inspection = inspectBulkUpdateEvent(originals.get(id), event, receipt);
        inspections.set(event, inspection);
        if (inspection.status === 'pending' && [...event.fields.values()].every(change => change.expected === null)) selected.add(event);
      }
    }
    bulkUpdateUi.preview = { patches, originals, selected, inspections, receipt };
    renderBulkUpdatePreview();
  } catch (error) {
    bulkUpdateElement('status').textContent = error.message;
  } finally {
    setBulkUpdateBusy(false);
    if (bulkUpdateUi.preview?.restoration) bulkUpdateElement('save').disabled = false;
    else if (bulkUpdateUi.preview) reviewBulkUpdateSelection();
  }
}

function renderBulkUpdatePreview() {
  const preview = bulkUpdateUi.preview;
  const escape = value => escHtml(String(value));
  const rows = [...preview.patches].map(([id, group], index) => {
    const trade = preview.originals.get(id);
    const events = [...group.values()].map(event => {
      const inspection = preview.inspections.get(event);
      const target = inspection.target;
      const fields = [...event.fields].map(([field, change]) =>
        `<li><b>${escape(field)}</b> <span>${escape(change.expected)} → ${escape(change.value)}</span></li>`).join('');
      return `<section class="bulk-update-event">
        <label><input type="checkbox" data-bulk-update-event="${event.line}" ${preview.selected.has(event) ? 'checked' : ''} ${inspection.status !== 'pending' ? 'disabled' : ''}>
          <b>${escape(event.id === null ? 'Legacy Entry' : target?.type ?? 'Event')}</b> ${escape(journalDateTime(target?.datetime))}
        </label>
        <small>${escape(event.id ?? '旧Entry')} · ${event.line}行目</small>
        ${inspection.reason ? `<p>${inspection.status === 'conflict' ? '競合・対象エラー · ' : ''}${escape(inspection.reason)}</p>` : ''}
        <ul>${fields}</ul></section>`;
    }).join('');
    return `<details class="bulk-update-trade" ${index === 0 || !trade || [...group.values()].some(event => preview.inspections.get(event).status === 'conflict') ? 'open' : ''}>
      <summary>${escape(trade?.symbol ?? 'Trade不明')} · ${escape(trade?.cryptoJournal?.direction || trade?.side || '—')} · ${group.size} Event</summary>
      <small>${escape(id)}</small>
      <label><input type="checkbox" data-bulk-update-trade="${index}"> このTradeを選択</label>
      <div data-bulk-update-totals="${index}"></div>
      ${events}</details>`;
  }).join('');
  bulkUpdateElement('preview').innerHTML = `<label><input type="checkbox" data-bulk-update-all> 全件を選択</label>${rows}`;
}

const bulkUpdateFinancialRows = [
  ['Gross P&L', 'grossRealizedPnl', 'pnl'], ['Total Fees', 'totalFees', 'fee'], ['Net P&L', 'netRealizedPnl', 'pnl'],
];

function bulkUpdateTotalsHtml(before, after) {
  const display = (state, key, kind, exact) => {
    const value = state[key];
    if (!Number.isFinite(value)) return '未確定';
    const partial = (key === 'grossRealizedPnl' && state.pnlCoverage === 'partial') ||
      (key === 'totalFees' && state.feeCoverage === 'partial');
    return (exact ? String(value) : journalNumber(value, kind)) + (partial ? '（登録済み分）' : '');
  };
  const rows = exact => bulkUpdateFinancialRows.map(([label, key, kind]) =>
    `<div><dt>${label}</dt><dd>${before ? display(before, key, kind, exact) + ' → ' : ''}${display(after, key, kind, exact)}</dd></div>`).join('');
  return `<dl class="bulk-update-totals">${rows(false)}</dl>
    <details class="bulk-update-precision"><summary>計算精度で表示</summary><dl class="bulk-update-totals">${rows(true)}</dl></details>`;
}

function renderBulkUpdateResult(result) {
  const escape = value => escHtml(String(value));
  const counts = [
    ['更新Trade', result.trades.length], ['更新Event', result.events], ['更新フィールド', result.fields],
    ['手数料補完', result.feeFilled], ['既存値修正', result.corrected],
    ['手数料既存値修正', (result.byField.get('Fee') || 0) - result.feeFilled],
    ...[['日時','Datetime'],['価格','Price'],['数量','Quantity'],['Gross P&L','Gross P&L']]
      .map(([label, field]) => [label + '補正', result.byField.get(field) || 0]),
  ];
  const skipped = result.skipped.map(({ id, event, reason }) =>
    `<li>${escape(id)} / ${escape(event.id ?? 'Legacy Entry')}（${event.line}行目）· ${escape(reason)}</li>`).join('');
  const perTrade = result.trades.map(({ trade, state }) =>
    `<details><summary>${escape(trade.symbol)} · ${escape(trade.id)}</summary>${bulkUpdateTotalsHtml(null, state)}</details>`).join('');
  bulkUpdateElement('form').hidden = true;
  bulkUpdateElement('preview').innerHTML = `<section id="bulk-update-result" class="bulk-update-trade" tabindex="-1">
    <h3>更新結果</h3>
    <dl class="bulk-update-totals">${counts.map(([label, count]) => `<div><dt>${label}</dt><dd>${count}件</dd></div>`).join('')}</dl>
    <h4>更新したTrade全体の損益</h4>${bulkUpdateTotalsHtml(null, result.totals)}
    <details><summary>Trade別の損益</summary>${perTrade}</details>
    <h4>未更新 ${result.skipped.length} Event</h4>${skipped ? `<ul>${skipped}</ul>` : 'なし'}
    <button type="button" onclick="startAnotherBulkUpdate()">続けて解析</button></section>`;
}

function startAnotherBulkUpdate() {
  clearBulkUpdatePreview();
  bulkUpdateElement('text').focus();
}

function reviewBulkUpdateSelection() {
  const preview = bulkUpdateUi.preview;
  if (!preview) return;
  const root = bulkUpdateElement('preview');
  const setCheckbox = (checkbox, events) => {
    events = events.filter(event => preview.inspections.get(event).status === 'pending');
    checkbox.disabled = events.length === 0;
    const count = events.filter(event => preview.selected.has(event)).length;
    checkbox.checked = events.length > 0 && count === events.length;
    checkbox.indeterminate = count > 0 && count < events.length;
  };
  const groups = [...preview.patches];
  setCheckbox(root.querySelector('[data-bulk-update-all]'), groups.flatMap(([,group]) => [...group.values()]));
  const chosen = new Map();
  const errors = [];
  for (const [index, [id, group]] of groups.entries()) {
    const events = [...group.values()];
    const trade = preview.originals.get(id);
    setCheckbox(root.querySelector(`[data-bulk-update-trade="${index}"]`), events);
    for (const event of events) root.querySelector(`[data-bulk-update-event="${event.line}"]`).checked = preview.selected.has(event);
    const selected = events.filter(event => preview.selected.has(event));
    const node = root.querySelector(`[data-bulk-update-totals="${index}"]`);
    try {
      if (!trade) { node.textContent = '対象Tradeが見つかりません。'; continue; }
      const before = getResolvedTradeState(trade);
      if (!selected.length) { node.innerHTML = bulkUpdateTotalsHtml(before, before); continue; }
      const result = buildBulkUpdatedTrade(trade, selected);
      node.innerHTML = bulkUpdateTotalsHtml(result.before, result.after);
      chosen.set(id, selected);
    } catch (error) {
      node.textContent = `選択中のEvent（${selected.map(event => event.line + '行').join('、')}）: ${error.message}`;
      errors.push(id);
    }
  }
  preview.chosen = chosen;
  const count = preview.selected.size;
  const inspections = [...preview.inspections.values()];
  const applied = inspections.filter(item => item.status === 'applied').length;
  const conflicts = inspections.filter(item => item.status === 'conflict').length;
  bulkUpdateElement('status').textContent = errors.length
    ? `更新できないTradeが ${errors.length}件あります。比較欄を確認し、選択を調整してください。\n${errors.join('\n')}`
    : `選択中: ${chosen.size} Trade / ${count} Event · 適用済み ${applied} · 競合・対象エラー ${conflicts}`;
  bulkUpdateElement('save').disabled = bulkUpdateUi.busy || !count || errors.length > 0;
}

function changeBulkUpdateSelection(event) {
  const input = event.target;
  const preview = bulkUpdateUi.preview;
  if (!preview || bulkUpdateUi.busy || input.type !== 'checkbox') return;
  const groups = [...preview.patches.values()];
  const all = groups.flatMap(group => [...group.values()]);
  const events = input.hasAttribute('data-bulk-update-all') ? all :
    input.hasAttribute('data-bulk-update-trade') ? [...groups[Number(input.dataset.bulkUpdateTrade)].values()] :
      all.filter(fill => fill.line === Number(input.dataset.bulkUpdateEvent));
  for (const fill of events) {
    if (preview.inspections.get(fill).status !== 'pending') continue;
    if (input.checked) preview.selected.add(fill);
    else preview.selected.delete(fill);
  }
  reviewBulkUpdateSelection();
}

async function saveSelectedBulkUpdates() {
  const preview = bulkUpdateUi.preview;
  if (!preview || bulkUpdateUi.busy || bulkUpdateElement('save').disabled) return;
  const restoration = preview.restoration;
  const count = restoration ? [...preview.chosen.values()].reduce((sum, patch) => sum + patch.exits.length, 0) : preview.selected.size;
  const verb = restoration ? '復元' : '更新';
  if (!confirm(`${preview.chosen.size} Trade / ${count} Event を${verb}します。保存しますか？`)) return;
  setBulkUpdateBusy(true);
  let updated;
  try {
    const commit = restoration ? commitLegacyTradeHistory : commitBulkTradeUpdate;
    updated = await commit({ patches: preview.chosen, originals: preview.originals, receipt: preview.receipt });
  } catch (error) {
    clearBulkUpdatePreview();
    bulkUpdateElement('status').textContent = `保存できませんでした。再解析してください。\n${error.message}`;
    return;
  } finally {
    setBulkUpdateBusy(false);
  }
  bulkUpdateElement('text').value = '';
  clearBulkUpdatePreview();
  bulkUpdateElement('status').textContent = `保存しました。 ${updated.length} Trade / ${count} Event を${verb}しました。`;
  const byId = new Map(updated.map(trade => [trade.id, trade]));
  _trades = load().map(trade => byId.get(trade.id) || trade);
  bulkUpdateChannel?.postMessage([...byId.keys()]);
  if (restoration) {
    bulkUpdateElement('form').hidden = true;
    bulkUpdateElement('preview').innerHTML = `<section id="bulk-update-result" class="bulk-update-trade" tabindex="-1">
      <h3>復元結果</h3>${bulkUpdateTotalsHtml(null, bulkUpdateFinancialSummary(updated).totals)}
      <button type="button" onclick="startAnotherBulkUpdate()">続けて解析</button></section>`;
  } else renderBulkUpdateResult(summarizeBulkUpdate(preview, updated));
  bulkUpdateElement('result').focus();
  try { refreshBulkUpdatedViews(); } catch (error) { console.error('Could not refresh committed changes', error); }
}

async function previewLegacyTradeHistory(text) {
  const chosen = parseLegacyTradeHistory(text);
  const [originals, receipt] = await Promise.all([readBulkUpdateTrades(chosen.keys()), bulkImportReceiptForText(text)]);
  const errors = [], rows = [];
  for (const [id, patch] of chosen) {
    try {
      const trade = originals.get(id);
      const { next, before, after } = buildLegacyRestoredTrade(trade, patch, receipt);
      const previous = trade.cryptoJournal, restored = next.cryptoJournal;
      const entry = [
        ['日時', previous.entryAt, restored.entryAt], ['価格', previous.entryPrice, restored.entryPrice],
        ['数量', previous.positionSize, restored.positionSize], ['Fee', previous.entryFee, restored.entryFee],
      ];
      rows.push(`<section class="bulk-update-trade">
        <h3>${escHtml(trade.symbol)} · ${escHtml(previous.direction)} · ${escHtml(id)}</h3>
        <p>Closed · 旧形式 → Closed · Full History</p>
        <p>旧決済日時 ${escHtml(journalDateTime(previous.exitAt))} · 旧登録損益 ${journalNumber(previous.realizedPnl,'pnl')}</p>
        <dl class="bulk-update-totals">${entry.map(([label, from, to]) =>
          `<div><dt>Entry ${label}</dt><dd>${escHtml(String(from ?? '未登録'))} → ${escHtml(String(to))}</dd></div>`).join('')}</dl>
        ${bulkUpdateTotalsHtml(before, after)}
        <details><summary>追加する決済 ${next.events.length}件</summary>
          <ul>${next.events.map(fill => `<li>${escHtml(fill.type)} · ${escHtml(journalDateTime(fill.datetime))} ·
            価格 ${fill.price} / 数量 ${fill.quantity} / Gross ${fill.realizedPnl} / Fee ${fill.fee}</li>`).join('')}</ul>
        </details></section>`);
    } catch (error) { errors.push(`Trade ID ${id}: ${error.message}`); }
  }
  bulkUpdateElement('preview').innerHTML = rows.join('');
  if (errors.length) throw new Error(errors.join('\n'));
  bulkUpdateUi.preview = { restoration: true, chosen, originals, receipt };
  bulkUpdateElement('status').textContent = `${chosen.size} Tradeを一括復元できます。`;
}

function refreshBulkUpdatedViews() {
  if (eventEditDraft || hasTradeEditorNavigation()) {
    renderStats();
    renderCalendar();
    if (state.view === 'trades') renderTrades();
  } else refreshTradeManagementViews();
  if (state.view === 'reports') renderReportContent();
  clearPineExport();
}

const bulkUpdateChannel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('ltj-bulk-updates') : null;
if (bulkUpdateChannel) bulkUpdateChannel.onmessage = async ({ data }) => {
  if (!Array.isArray(data) || !data.every(id => typeof id === 'string')) return;
  try {
    const trades = await readBulkUpdateTrades(new Set(data));
    _trades = load().map(trade => trades.get(trade.id) || trade);
    refreshBulkUpdatedViews();
  } catch (error) { console.error('Could not refresh updated trades', error); }
};
