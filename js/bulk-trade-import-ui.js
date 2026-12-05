let bulkTradePreview;
let bulkTradeFiles = [];
let bulkTradeBusy = false;

function bulkTradeElement(id) { return document.getElementById('bulk-trade-' + id); }

function openBulkTradeImport() {
  bulkTradeElement('dialog').showModal();
}

function resetBulkTradeImport() {
  for (const file of bulkTradeFiles) if (file.thumbnail) URL.revokeObjectURL(file.thumbnail);
  bulkTradeFiles = [];
  bulkTradePreview = null;
  bulkTradeElement('text').value = '';
  bulkTradeElement('omit-images').checked = false;
  bulkTradeElement('status').textContent = '';
  renderBulkTradeImport();
}

function bulkTradeTargetKey(draft, event) {
  const fill = event?.event;
  const identity = fill ? [fill.type, fill.datetime, fill.price, fill.quantity] : [event?.type ?? null];
  return JSON.stringify([draft.key, bulkTradeEntryKey(draft.trade, false), event?.key ?? null, identity]);
}

function getBulkTradeImagePlan(drafts, files) {
  const targets = new Map(), expected = new Map(), namedFiles = new Map();
  for (const draft of drafts) {
    const tradeKey = bulkTradeTargetKey(draft);
    targets.set(tradeKey, { draft, category: 'Other', label: 'Trade ' + draft.key + ' / 共通' });
    for (const event of draft.events) {
      const key = bulkTradeTargetKey(draft, event);
      targets.set(key, { draft, event, category: screenshotCategoryForTradeAction(event.type),
        label: 'Trade ' + draft.key + ' / ' + event.key + ' · ' + event.type });
      for (const name of event.filenames) {
        if (!expected.has(name)) expected.set(name, []);
        expected.get(name).push(key);
      }
    }
  }
  for (const file of files) {
    if (!namedFiles.has(file.name)) namedFiles.set(file.name, []);
    namedFiles.get(file.name).push(file);
  }
  const missing = [...expected.keys()].filter(name => !namedFiles.has(name));
  const images = files.map(file => {
    const ambiguous = namedFiles.get(file.name).length !== 1;
    const automatic = file.image && !ambiguous ? expected.get(file.name) || [] : [];
    const overrides = file.overrides ?? new Map();
    const keys = new Set([...automatic, ...[...overrides].filter(([, edit]) => edit.added).map(([key]) => key)]);
    const links = file.excluded || !file.image ? [] : [...keys].filter(key => targets.has(key) && !overrides.get(key)?.removed)
      .map(key => {
        const edit = overrides.get(key);
        return { key, category: edit?.category ?? targets.get(key).category, manualTarget: Boolean(edit?.added),
          manualCategory: edit?.category !== undefined };
      });
    const stale = [...overrides].some(([key, edit]) => !edit.removed && (!targets.has(key) || !keys.has(key)));
    return { file, ambiguous, stale, links };
  });
  return { targets, missing, images };
}

function bulkTradeImageRecords(plan, drafts) {
  const records = new Map(drafts.map(draft => [draft.key, []]));
  for (const { file, links } of plan.images) {
    // A single compressed payload per file; reuse its Blob across references.
    const groups = new Map();
    for (const link of links) {
      const { draft, event } = plan.targets.get(link.key);
      const groupKey = JSON.stringify([draft.key, link.category]);
      if (!groups.has(groupKey)) {
        const record = { ...file.image, id: uid(), category: link.category, importImageRefs: [] };
        records.get(draft.key).push(record);
        groups.set(groupKey, record);
      }
      groups.get(groupKey).importImageRefs.push(event
        ? { type: event.type, ...(event.persistedId ? { eventId: event.persistedId } : {}) }
        : { type: 'Trade' });
    }
  }
  return drafts.map(({ key, trade }) => ({ ...trade, screenshots: records.get(key) }));
}

async function selectBulkTradeFiles(input) {
  if (bulkTradeBusy) return;
  const selected = Array.from(input.files);
  input.value = '';
  bulkTradeBusy = true;
  bulkTradeElement('status').textContent = 'ファイル名を取得し、画像を圧縮しています。';
  renderBulkTradeImport();
  let repeated = 0;
  try {
    for (const file of selected) {
      const record = { name: file.name };
      try {
        if (!file.name) throw new Error('ファイル名を取得できません。');
        const digest = await bulkImportDigest(await file.arrayBuffer());
        if (bulkTradeFiles.some(old => old.name === file.name && old.digest === digest)) { repeated++; continue; }
        record.image = await compressScreenshot(file);
        record.digest = digest;
        record.thumbnail = URL.createObjectURL(record.image.blob);
      } catch (error) { record.error = error.message; }
      bulkTradeFiles.push(record);
    }
    bulkTradeElement('status').textContent = repeated ? '同じ名前・内容の重複選択を ' + repeated + ' 件省略しました。' : '';
  } finally {
    bulkTradeBusy = false;
    renderBulkTradeImport();
  }
}

async function analyseBulkTradeImport() {
  if (bulkTradeBusy) return;
  const text = bulkTradeElement('text').value;
  bulkTradeBusy = true;
  bulkTradeElement('status').textContent = '解析・登録履歴を確認しています。';
  renderBulkTradeImport();
  try {
    const preview = { text, ...previewBulkTradeImport(text) };
    const existing = preview.drafts.length ? await dbGetAll('trades') : [];
    const receipt = preview.drafts.length ? await bulkImportReceiptForText(text) : null;
    preview.duplicates = bulkTradeDuplicateCandidates(preview.drafts, existing);
    preview.alreadyRegistered = Boolean(receipt && existing.some(trade => trade.bulkImportReceipt === receipt));
    bulkTradePreview = preview;
    bulkTradeElement('status').textContent = preview.alreadyRegistered
      ? '同じ一括Importテキストは登録済みです。' : 'プレビューを確認してください。';
  } catch (error) {
    bulkTradePreview = null;
    bulkTradeElement('status').textContent = '登録履歴の確認に失敗しました。再解析してください。';
  } finally {
    bulkTradeBusy = false;
    renderBulkTradeImport();
  }
}

function bulkTradeDraftHtml(draft, plan, duplicateMatches) {
  const { trade, state } = draft;
  const c = trade.cryptoJournal;
  return `<details><summary>Trade ${escHtml(draft.key)} · ${escHtml(trade.symbol)} ${c.direction} · ${state.status}</summary>
    <p>Entry ${c.entryAt} / 最終決済 ${trade.events?.find(event => event.type === 'Final Exit')?.datetime ?? '—'}</p>
    <p>残数量 ${state.remainingQuantity} / 平均建値 ${state.averageEntryPrice}</p>
    <p>Gross ${state.grossRealizedPnl ?? '—'} / 手数料 ${state.totalFees ?? '—'} / Net ${state.netRealizedPnl ?? '—'}${state.result ? ' / ' + state.result : ''}</p>
    ${duplicateMatches?.length ? '<p>重複候補: ' + duplicateMatches.map(m => escHtml(m.label) + (m.exact ? '（約定構成一致）' : '（初回約定一致）')).join('、') + '</p>' : ''}
    <ul>${draft.events.map(event => {
      const fill = event.event ?? (event.type === 'New Entry' ? { datetime: c.entryAt, price: c.entryPrice, quantity: c.positionSize, fee: c.entryFee } : null);
      const key = bulkTradeTargetKey(draft, event);
      const files = plan.images.filter(image => image.links.some(link => link.key === key));
      return `<li>${escHtml(event.key)} · ${event.type}${fill ? ` · ${fill.datetime} · 価格 ${fill.price} · 数量 ${fill.quantity} · 手数料 ${fill.fee} · 実現損益 ${fill.realizedPnl ?? '—'}` : ''}
        <br>画像: ${files.map(({ file }) => escHtml(file.name)).join('、') || 'なし'}</li>`;
    }).join('')}</ul></details>`;
}

function bulkTradeImageHtml(image, index, plan) {
  const { file, links, stale, ambiguous } = image;
  const categories = category => SCREENSHOT_CATEGORIES.map(value => `<option${value === category ? ' selected' : ''}>${value}</option>`).join('');
  const diagnostics = [
    file.error, ambiguous && '同名の異なる画像。手動で指定してください。', stale && '変更された紐付け先があります。再指定してください。',
    !file.excluded && !links.length && '未紐付け',
  ].filter(Boolean);
  return `<details><summary>${escHtml(file.name || 'ファイル名なし')} · ${file.excluded ? '除外' : links.length + '件の紐付け'}</summary>
    ${file.thumbnail ? `<img src="${file.thumbnail}" alt="" loading="lazy" width="80" height="80">` : ''}
    ${diagnostics.length ? '<p>' + diagnostics.map(escHtml).join(' ') + '</p>' : ''}
    ${links.map((link, i) => `<div class="bulk-trade-link"><span>${escHtml(plan.targets.get(link.key).label)} · ${link.manualTarget ? '紐付け: 手動' : '紐付け: 自動'}${link.manualCategory ? ' · 種別: 手動' : ''}</span>
      <select aria-label="画像種別" data-category="${i}">${categories(link.category)}</select>
      <button type="button" data-remove="${i}">解除</button></div>`).join('')}
    ${file.image && !file.excluded && plan.targets.size ? `<div class="bulk-trade-link">
      <select aria-label="紐付け先" data-target><option value="">紐付け先を選択</option>${[...plan.targets].filter(([key]) => !links.some(link => link.key === key))
        .map(([key, target]) => `<option value="${escHtml(key)}">${escHtml(target.label)}</option>`).join('')}</select>
      <button type="button" data-add>紐付け追加</button></div>` : ''}
    <button type="button" data-exclude>${file.excluded ? '除外を取り消す' : '登録から除外'}</button>
    ${file.overrides?.size ? '<button type="button" data-auto>自動紐付けに戻す</button>' : ''}
    </details>`;
}

function renderBulkTradeImport() {
  const preview = bulkTradePreview, drafts = preview?.drafts ?? [];
  const plan = getBulkTradeImagePlan(drafts, bulkTradeFiles);
  const active = preview && preview.text === bulkTradeElement('text').value;
  const errors = preview?.errors ?? [];
  const display = bulkTradeElement('preview');
  const sum = key => {
    const values = drafts.map(d => d.state[key]).filter(Number.isFinite);
    return values.length ? eventStateSum(values) : '—';
  };
  const linked = plan.images.filter(image => image.links.length).length;
  const unlinked = plan.images.filter(image => !image.file.excluded && !image.links.length).length;
  const links = plan.images.reduce((total, image) => total + image.links.length, 0);
  const expanded = [...display.querySelectorAll('details')].map(detail => detail.open);
  display.innerHTML = `${preview ? `<p>Trade ${drafts.length}件 / 約定 ${drafts.reduce((n, draft) => n + draft.events.filter(e => e.type !== 'Exit Review').length, 0)}件
    / Open ${drafts.filter(d => d.state.status === 'Open').length}件 / Closed ${drafts.filter(d => d.state.status === 'Closed').length}件</p>
    <p>Gross ${sum('grossRealizedPnl')} / 手数料 ${sum('totalFees')} / Net ${sum('netRealizedPnl')}</p>
    <p>エラー ${errors.length}件 / 重複候補Trade ${preview.duplicates.size}件</p>
    ${errors.length ? '<ul>' + errors.map(error => '<li>' + escHtml(error) + '</li>').join('') + '</ul>' : ''}
    ${!active ? '<p>テキスト変更後は再解析してください。</p>' : ''}
    ${drafts.map(draft => bulkTradeDraftHtml(draft, plan, preview.duplicates.get(draft.key))).join('')}` : ''}
    <h3>画像</h3>
    <p>選択 ${bulkTradeFiles.length}枚 / 紐付け済み ${linked}枚（${links}件の紐付け） / 未紐付け ${unlinked}枚 / 未選択 ${plan.missing.length}枚</p>
    ${plan.missing.length ? '<p>未選択: ' + plan.missing.map(escHtml).join('、') + '</p>' : ''}
    <fieldset ${bulkTradeBusy || !active && preview ? 'disabled' : ''}>${plan.images.map((image, index) =>
      `<section data-file="${index}">${bulkTradeImageHtml(image, index, plan)}</section>`).join('')}</fieldset>`;
  display.querySelectorAll('details').forEach((detail, i) => { detail.open = Boolean(expanded[i]); });
  for (const section of display.querySelectorAll('[data-file]')) {
    const image = plan.images[Number(section.dataset.file)], { file } = image;
    const overrides = () => file.overrides ??= new Map();
    for (const select of section.querySelectorAll('[data-category]')) select.onchange = () => {
      const link = image.links[Number(select.dataset.category)];
      overrides().set(link.key, { ...overrides().get(link.key), category: select.value });
      renderBulkTradeImport();
    };
    for (const button of section.querySelectorAll('[data-remove]')) button.onclick = () => {
      const link = image.links[Number(button.dataset.remove)];
      overrides().set(link.key, { removed: true });
      renderBulkTradeImport();
    };
    const add = section.querySelector('[data-add]');
    if (add) add.onclick = () => {
      const key = section.querySelector('[data-target]').value;
      if (key) overrides().set(key, { category: overrides().get(key)?.category, added: true });
      renderBulkTradeImport();
    };
    section.querySelector('[data-exclude]').onclick = () => { file.excluded = !file.excluded; renderBulkTradeImport(); };
    const auto = section.querySelector('[data-auto]');
    if (auto) auto.onclick = () => { delete file.overrides; renderBulkTradeImport(); };
  }
  bulkTradeElement('save').disabled = bulkTradeBusy || !active || !drafts.length || Boolean(errors.length) || Boolean(preview?.alreadyRegistered);
  for (const key of ['text', 'files', 'analyse', 'close', 'omit-images']) bulkTradeElement(key).disabled = bulkTradeBusy;
}

async function confirmBulkTradeImport() {
  if (bulkTradeBusy || bulkTradeElement('save').disabled) return;
  const { text, drafts, duplicates } = bulkTradePreview;
  const plan = getBulkTradeImagePlan(drafts, bulkTradeFiles);
  if (duplicates.size && !confirm('重複候補があります。既存Tradeとは別に新規登録しますか？')) return;
  const omitImages = bulkTradeElement('omit-images').checked;
  if (!omitImages && (plan.missing.length || plan.images.some(image => !image.file.excluded && (!image.links.length || image.stale)))
    && !confirm('未選択または未紐付けの画像があります。未解決の画像を省略して保存しますか？')) return;
  bulkTradeBusy = true;
  bulkTradeElement('status').textContent = '一括保存しています。';
  renderBulkTradeImport();
  let saved = false;
  try {
    const receipt = await bulkImportReceiptForText(text);
    if ((await dbGetAll('trades')).some(trade => trade.bulkImportReceipt === receipt)) {
      bulkTradePreview.alreadyRegistered = true;
      throw new Error('同じ一括Importテキストは登録済みです。');
    }
    const trades = omitImages ? drafts.map(draft => draft.trade) : bulkTradeImageRecords(plan, drafts);
    const bytes = trades.reduce((total, trade) => total + trade.screenshots.reduce((size, image) => size + image.size, 0), 0);
    const storage = await navigator.storage?.estimate?.().catch(() => null);
    if (storage?.quota && bytes > storage.quota - (storage.usage ?? 0)) {
      throw new Error('空き容量の見積もりを超えています。画像を除外して再度お試しください。');
    }
    await saveBulkTradeImport({ drafts, trades, text, duplicates });
    saved = true;
  } catch (error) {
    bulkTradeElement('status').textContent = error.message;
  } finally {
    bulkTradeBusy = false;
    renderBulkTradeImport();
  }
  if (saved) {
    resetBulkTradeImport();
    bulkTradeElement('status').textContent = drafts.length + '件のTradeを登録しました。';
    refreshTradeManagementViews();
  }
}
