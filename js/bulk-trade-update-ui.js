const bulkUpdateUi = { preview: null, busy: false };
const bulkUpdateElement = id => document.getElementById('bulk-update-' + id);

function openBulkTradeUpdate() {
  bulkUpdateElement('dialog').showModal();
}

function clearBulkUpdatePreview() {
  bulkUpdateUi.preview = null;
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
    const patches = parseBulkTradeUpdate(text);
    const [originals, receipt] = await Promise.all([readBulkUpdateTrades(patches.keys()), bulkImportReceiptForText(text)]);
    const selected = new Set(), errors = [];
    for (const [id, events] of patches) {
      const trade = originals.get(id);
      try {
        if (!trade) throw new Error('Trade ID が存在しません。');
        if (trade.bulkUpdateReceipts?.includes(receipt)) throw new Error('このテキストは適用済みです。');
        for (const event of events.values()) {
          try {
            bulkCheckExpected(bulkUpdateTarget(trade, event.id), event);
            if ([...event.fields.values()].every(change => change.expected === null)) selected.add(event);
          } catch (error) {
            errors.push(`Trade ID ${id} / ${event.line}行目: ${error.message}`);
          }
        }
      } catch (error) { errors.push(`Trade ID ${id}: ${error.message}`); }
    }
    if (errors.length) throw new Error(errors.join('\n'));
    bulkUpdateUi.preview = { patches, originals, selected, receipt };
    renderBulkUpdatePreview();
  } catch (error) {
    bulkUpdateElement('status').textContent = error.message;
  } finally {
    setBulkUpdateBusy(false);
    if (bulkUpdateUi.preview) reviewBulkUpdateSelection();
  }
}

function renderBulkUpdatePreview() {
  const preview = bulkUpdateUi.preview;
  const escape = value => escHtml(String(value));
  const rows = [...preview.patches].map(([id, group], index) => {
    const trade = preview.originals.get(id);
    const events = [...group.values()].map(event => {
      const target = bulkUpdateTarget(trade, event.id);
      const fields = [...event.fields].map(([field, change]) =>
        `<li><b>${escape(field)}</b> <span>${escape(change.expected)} → ${escape(change.value)}</span></li>`).join('');
      return `<section class="bulk-update-event">
        <label><input type="checkbox" data-bulk-update-event="${event.line}" ${preview.selected.has(event) ? 'checked' : ''}>
          <b>${escape(event.id === null ? 'Legacy Entry' : target.type)}</b> ${escape(journalDateTime(target.datetime))}
        </label>
        <small>${escape(event.id ?? '旧Entry')} · ${event.line}行目</small>
        <ul>${fields}</ul></section>`;
    }).join('');
    return `<details class="bulk-update-trade" ${index === 0 ? 'open' : ''}>
      <summary>${escape(trade.symbol)} · ${escape(trade.cryptoJournal?.direction || trade.side || '—')} · ${group.size} Event</summary>
      <small>${escape(id)}</small>
      <label><input type="checkbox" data-bulk-update-trade="${index}"> このTradeを選択</label>
      <div data-bulk-update-totals="${index}"></div>
      ${events}</details>`;
  }).join('');
  bulkUpdateElement('preview').innerHTML = `<label><input type="checkbox" data-bulk-update-all> 全件を選択</label>${rows}`;
}

function showBulkUpdateTotals(node, before, after) {
  const format = (value, kind) => value == null ? '未確定' : journalNumber(value, kind);
  const rows = [
    ['Gross P&L', 'grossRealizedPnl', 'pnl'], ['Fees', 'totalFees', 'fee'], ['Net P&L', 'netRealizedPnl', 'pnl'],
  ];
  const display = (state, key, kind) => format(state[key], kind) +
    (key === 'totalFees' && state.feeCoverage === 'partial' ? '（登録分）' : '');
  node.innerHTML = `<dl class="bulk-update-totals">${rows.map(([label, key, kind]) =>
    `<div><dt>${label}</dt><dd>${display(before, key, kind)} → ${display(after, key, kind)}</dd></div>`).join('')}</dl>
    <details class="bulk-update-precision"><summary>計算精度で表示</summary><dl class="bulk-update-totals">${rows.map(([label, key]) =>
      `<div><dt>${label}</dt><dd>${before[key] ?? '未確定'} → ${after[key] ?? '未確定'}</dd></div>`).join('')}</dl></details>`;
}

function reviewBulkUpdateSelection() {
  const preview = bulkUpdateUi.preview;
  if (!preview) return;
  const root = bulkUpdateElement('preview');
  const setCheckbox = (checkbox, events) => {
    const count = events.filter(event => preview.selected.has(event)).length;
    checkbox.checked = count === events.length;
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
      const before = getResolvedTradeState(trade);
      if (!selected.length) { showBulkUpdateTotals(node, before, before); continue; }
      const result = buildBulkUpdatedTrade(trade, selected);
      showBulkUpdateTotals(node, result.before, result.after);
      chosen.set(id, selected);
    } catch (error) {
      node.textContent = `選択中のEvent（${selected.map(event => event.line + '行').join('、')}）: ${error.message}`;
      errors.push(id);
    }
  }
  preview.chosen = chosen;
  const count = preview.selected.size;
  bulkUpdateElement('status').textContent = errors.length
    ? `更新できないTradeが ${errors.length}件あります。比較欄を確認し、選択を調整してください。\n${errors.join('\n')}`
    : `選択中: ${chosen.size} Trade / ${count} Event`;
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
    if (input.checked) preview.selected.add(fill);
    else preview.selected.delete(fill);
  }
  reviewBulkUpdateSelection();
}

async function saveSelectedBulkUpdates() {
  const preview = bulkUpdateUi.preview;
  if (!preview || bulkUpdateUi.busy || bulkUpdateElement('save').disabled) return;
  const count = preview.selected.size;
  if (!confirm(`${preview.chosen.size} Trade / ${count} Event の約定情報を更新します。保存しますか？`)) return;
  setBulkUpdateBusy(true);
  try {
    const updated = await commitBulkTradeUpdate({ patches: preview.chosen, originals: preview.originals, receipt: preview.receipt });
    bulkUpdateElement('text').value = '';
    clearBulkUpdatePreview();
    bulkUpdateElement('status').textContent = `保存しました。 ${updated.length} Trade / ${count} Event を更新しました。`;
    const byId = new Map(updated.map(trade => [trade.id, trade]));
    _trades = load().map(trade => byId.get(trade.id) || trade);
    bulkUpdateChannel?.postMessage([...byId.keys()]);
    try { refreshBulkUpdatedViews(); } catch (error) { console.error('Could not refresh committed changes', error); }
  } catch (error) {
    clearBulkUpdatePreview();
    bulkUpdateElement('status').textContent = `保存できませんでした。再解析してください。\n${error.message}`;
  } finally { setBulkUpdateBusy(false); }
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
