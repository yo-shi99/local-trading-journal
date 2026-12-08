let bulkTradePreview;
let bulkTradeFiles = [];
let bulkTradeBusy = false;
let bulkReviewMode = 'gallery', bulkReviewIndex = 0, bulkReviewColumns = 2, bulkReviewFilter = 'all';
let bulkReviewOffset = '', bulkReviewSort = 'time';


function showJournalCandidate(id) {
  const trade = load().find(item => item.id === id);
  if (!trade) return;
  const panel = document.getElementById('journal-candidate-detail');
  panel.innerHTML = '<p>' + escHtml(entryDuplicateDescription(trade)) + '</p>' +
    tradeStateAndEventsHtml(trade) + cryptoTradeDetails(trade);
  document.getElementById('journal-candidate-dialog').showModal();
}

function candidateLinkHtml(id, label) {
  return `<button type="button" data-journal-candidate="${escHtml(id)}">${escHtml(label)}</button>`;
}

if (typeof document.addEventListener === 'function') document.addEventListener('click', event => {
  const button = event.target.closest('[data-journal-candidate]');
  if (button) showJournalCandidate(button.dataset.journalCandidate);
});

let bulkSheetIndex = null, bulkReviewTrade = '';

function openBulkCrop(image) {
  const dialog = document.getElementById('journal-crop-dialog');
  const picture = dialog.querySelector('img'), stage = dialog.querySelector('.journal-crop-stage');
  const box = stage.querySelector('span'), zoom = dialog.querySelector('[data-crop-zoom]');
  const source = image.file.original ?? image.file.image.blob;
  const url = URL.createObjectURL(source);
  let rectangle = image.metadata?.crop ?? null, start = null;
  const paint = () => {
    box.hidden = !rectangle;
    if (rectangle) ['left','top','width','height'].forEach((key, i) => { box.style[key] = rectangle[i] * 100 + '%'; });
    dialog.querySelector('[data-crop-apply]').disabled = !rectangle;
  };
  const point = event => {
    const bounds = picture.getBoundingClientRect();
    return [(event.clientX-bounds.left)/bounds.width,(event.clientY-bounds.top)/bounds.height].map(v => Math.min(1,Math.max(0,v)));
  };
  picture.src = url;
  zoom.value = 100;
  stage.style.width = '100%';
  zoom.oninput = () => { stage.style.width = zoom.value + '%'; };
  stage.onpointerdown = event => { start = point(event); stage.setPointerCapture(event.pointerId); };
  stage.onpointermove = event => {
    if (!start) return;
    const end = point(event);
    const size = end.map((value,i) => Math.abs(value - start[i]));
    if (size.some(value => value < .002)) return;
    rectangle = [...end.map((value,i) => Math.min(value,start[i])), ...size];
    paint();
  };
  stage.onpointerup = stage.onpointercancel = () => { start = null; };
  const apply = crop => {
    image.file.cursorOverride = { ...image.metadata, crop };
    dialog.close();
    renderBulkTradeImport();
  };
  const cancel = () => {
    if (JSON.stringify(rectangle) === JSON.stringify(image.metadata?.crop ?? null) || confirmJournalDiscard()) dialog.close();
  };
  dialog.querySelector('[data-crop-cancel]').onclick = cancel;
  dialog.oncancel = event => { event.preventDefault(); cancel(); };
  dialog.querySelector('[data-crop-apply]').onclick = () => apply(rectangle);
  dialog.querySelector('[data-crop-clear]').onclick = () => apply(undefined);
  dialog.querySelector('[data-crop-preview]').onclick = async () => {
    if (rectangle) await drawJournalCursorCrop(source,rectangle,dialog.querySelector('canvas'));
  };
  dialog.onclose = () => {
    picture.removeAttribute('src');
    URL.revokeObjectURL(url);
    dialog.querySelector('canvas').hidden = true;
  };
  paint();
  dialog.showModal();
}

function bulkTradeElement(id) { return document.getElementById('bulk-trade-' + id); }

function openBulkTradeImport() {
  if (bulkTradeElement('dialog').open) return;
  bulkTradeElement('dialog').showModal();
  history.pushState({...history.state, tjBulkImport:true},'',location.href);
}

function requestCloseBulkTradeImport() {
  if (bulkTradeBusy) return false;
  if ((bulkTradeFiles.length || bulkTradeElement('text').value.trim()) && !confirmJournalDiscard()) return false;
  for (const id of ['journal-crop-dialog','bulk-link-sheet']) {
    const nested = document.getElementById(id);
    if (nested?.open) nested.close();
  }
  bulkTradeElement('dialog').close();
  if (history.state?.tjBulkImport) history.back();
  return true;
}

if (typeof window !== 'undefined') window.addEventListener('popstate', event => {
  if (event.state?.tjBulkImport) {
    if (!bulkTradeElement('dialog').open) {
      const {tjBulkImport, ...state} = event.state;
      history.replaceState(state,'',location.href);
    }
    return;
  }
  if (bulkTradeElement('dialog').open && !requestCloseBulkTradeImport()) {
    history.pushState({...history.state,tjBulkImport:true},'',location.href);
  }
});

function resetBulkTradeImport() {
  for (const file of bulkTradeFiles) if (file.thumbnail) URL.revokeObjectURL(file.thumbnail);
  bulkTradeFiles = [];
  bulkReviewMode = 'gallery';
  bulkReviewIndex = 0;
  bulkSheetIndex = null;
  bulkReviewTrade = '';
  bulkReviewFilter = 'all';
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

function bulkLinkDatetime(target) {
  return target.event?.event?.datetime ?? (target.event?.type === 'New Entry' ? target.draft.trade.cryptoJournal.entryAt : null);
}

function getBulkTradeImagePlan(drafts, files) {
  const targets = new Map(), expected = new Map(), namedFiles = new Map();
  for (const draft of drafts) {
    const tradeKey = bulkTradeTargetKey(draft);
    targets.set(tradeKey, { draft, category: 'Other', label: 'Trade ' + draft.key + ' · ' + draft.trade.symbol + ' ' + draft.trade.cryptoJournal.direction + ' / 共通' });
    for (const event of draft.events) {
      const key = bulkTradeTargetKey(draft, event);
      targets.set(key, { draft, event, category: screenshotCategoryForTradeAction(event.type),
        label: ['Trade ' + draft.key, draft.trade.symbol + ' ' + draft.trade.cryptoJournal.direction,
          event.key + ' · ' + event.type, journalDateTime(event.event?.datetime ?? (event.type === 'New Entry' ? draft.trade.cryptoJournal.entryAt : null)),
          Number.isFinite(event.event?.price ?? (event.type === 'New Entry' ? draft.trade.cryptoJournal.entryPrice : null)) ? '価格 ' + journalNumber(event.event?.price ?? draft.trade.cryptoJournal.entryPrice,'price') : '',
          Number.isFinite(event.event?.quantity ?? (event.type === 'New Entry' ? draft.trade.cryptoJournal.positionSize : null)) ? '数量 ' + journalNumber(event.event?.quantity ?? draft.trade.cryptoJournal.positionSize) : '',
        ].filter(Boolean).join(' / ') });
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
    const metadata = file.cursorOverride ?? bulkTradePreview?.metadata?.get(file.name);
    for (const link of links) link.cursorStatus = cursorMatch(metadata, bulkLinkDatetime(targets.get(link.key)), bulkReviewOffset);
    const issues = [file.error, ambiguous && '同名の異なる画像', stale && '手動指定先が変更されました',
      !links.length && '未紐付け', bulkTradePreview?.conflicts?.has(file.name) && '画像情報に矛盾があります',
      ...new Set(links.map(link => link.cursorStatus).filter(status => ['時間範囲外', '判定不能', 'カーソル判読不可'].includes(status)))].filter(Boolean);
    const signature = JSON.stringify([links, metadata, bulkReviewOffset, Boolean(file.excluded)]);
    return { file, ambiguous, stale, links, metadata, issues, signature,
      needsReview: !file.excluded && issues.length > 0, reviewed: file.reviewSignature === signature };

  });
  return { targets, missing, images };
}

function bulkTradeImageRecords(plan, drafts) {
  const records = new Map(drafts.map(draft => [draft.key, []]));
  for (const { file, links, metadata } of plan.images) {
    // A single compressed payload per file; reuse its Blob across references.
    const groups = new Map();
    for (const link of links) {
      const { draft, event } = plan.targets.get(link.key);
      const groupKey = JSON.stringify([draft.key, link.category]);
      if (!groups.has(groupKey)) {
        const record = { ...file.image, id: uid(), category: link.category, importImageRefs: [], ...(metadata ? { cursorMetadata: journalCursorMetadata(metadata, bulkReviewOffset) } : {}) };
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
    for (const [index,file] of selected.entries()) {
      bulkTradeElement('status').textContent = '画像を圧縮しています ' + (index + 1) + '/' + selected.length;
      const record = { name: file.name };
      try {
        if (!file.name) throw new Error('ファイル名を取得できません。');
        const digest = await bulkImportDigest(await file.arrayBuffer());
        if (bulkTradeFiles.some(old => old.name === file.name && old.digest === digest)) { repeated++; continue; }
        record.image = await compressScreenshot(file);
        record.digest = digest;
        record.thumbnail = URL.createObjectURL(record.image.blob);
        record.original = file;
      } catch (error) { record.error = error.message; }
      bulkTradeFiles.push(record);
    }
    bulkTradeElement('status').textContent = repeated ? '同じ名前・内容の重複選択を ' + repeated + ' 件省略しました。' : '';
  } finally {
    bulkTradeBusy = false;
    renderBulkTradeImport();
  }
}

function invalidateBulkTradeText() {
  bulkTradeElement('save').disabled = true;
  if (bulkTradePreview) {
    bulkTradePreview = null;
    bulkTradeElement('status').textContent = 'テキスト変更後は再解析してください。';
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
    <p>Entry ${journalDateTime(c.entryAt)} / 最終決済 ${journalDateTime(trade.events?.find(event => event.type === 'Final Exit')?.datetime)}</p>
    <p>残数量 ${journalNumber(state.remainingQuantity)} / 平均建値 ${journalNumber(state.averageEntryPrice,'price')}</p>
    <p>Gross P&L ${journalNumber(state.grossRealizedPnl,'pnl')} / Total Fees ${journalNumber(state.totalFees,'fee')} / Net P&L ${journalNumber(state.netRealizedPnl,'pnl')}${state.result ? ' / ' + state.result : ''}</p>
    ${duplicateMatches?.length ? '<p>重複候補: ' + duplicateMatches.map(m => (load().some(trade => trade.id === m.id) ? candidateLinkHtml(m.id,m.label) : escHtml(m.label)) + (m.exact ? '（約定構成一致）' : '（初回約定一致）')).join('、') + '</p>' : ''}
    <ul>${draft.events.map(event => {
      const fill = event.event ?? (event.type === 'New Entry' ? { datetime: c.entryAt, price: c.entryPrice, quantity: c.positionSize, fee: c.entryFee } : null);
      const key = bulkTradeTargetKey(draft, event);
      const files = plan.images.filter(image => image.links.some(link => link.key === key));
      return `<li>${escHtml(event.key)} · ${event.type}${fill ? ` · ${journalDateTime(fill.datetime)} · 価格 ${journalNumber(fill.price,'price')} · 数量 ${journalNumber(fill.quantity)} · 手数料 ${journalNumber(fill.fee,'fee')} · Gross P&L ${journalNumber(fill.realizedPnl,'pnl')}` : ''}
        <br>画像: ${files .map(({file, links}) => `<button type="button" data-bulk-image="${bulkTradeFiles.indexOf(file)}">${escHtml(file.name)}${links.length > 1 ? '（共有 ' + links.length + '件）' : ''}</button> <button type="button" data-bulk-sheet="${bulkTradeFiles.indexOf(file)}">紐付け編集</button>`).join(' ') || 'なし'}</li>`;
    }).join('')}</ul></details>`;
}

function bulkTradeImageHtml(image, index, plan, inSheet = false) {
  const { file, links, stale, ambiguous } = image;
  const categories = category => SCREENSHOT_CATEGORIES.map(value => `<option${value === category ? ' selected' : ''}>${value}</option>`).join('');
  const diagnostics = file.excluded ? [] : image.issues;
  const metadata = image.metadata;
  return `${file.thumbnail && bulkReviewMode === 'gallery' && !inSheet ? `<button class="bulk-image-thumb" type="button" data-bulk-image="${index}" aria-label="画像を個別確認"><img src="${file.thumbnail}" loading="lazy" alt="${escHtml(file.name)}"></button>` : ''}
    ${bulkReviewMode === 'gallery' && !inSheet ? `<label class="bulk-review-select"><input type="checkbox" data-bulk-select ${file.selectedForEdit ? 'checked' : ''}> 一括操作の対象</label>` : ''}
    ${!inSheet ? `<button type="button" data-bulk-sheet="${index}">紐付け編集</button>` : ''}
    ${!inSheet && bulkReviewMode === 'gallery' && links.length ? `<ul class="bulk-card-links">${links.slice(0,2).map(link=>'<li>'+escHtml(plan.targets.get(link.key).label)+'</li>').join('')}</ul>` : ''}
    <details><summary>${escHtml(file.name || 'ファイル名なし')} · ${file.excluded ? '除外' : links.length > 2 && !inSheet && bulkReviewMode === 'gallery' ? '他 ' + (links.length - 2) + ' 件を表示' : links.length + '件の紐付け'}</summary>
    ${file.thumbnail && bulkReviewMode === 'single' && !inSheet ? `<div class="journal-image-stage"><img class="bulk-image-large" src="${file.thumbnail}" draggable="false" alt="${escHtml(file.name)}"></div><button type="button" data-review-reset>拡大をリセット</button>` : ''}
    <p>${image.reviewed ? 'レビュー済み' : '未レビュー'}${links.length > 1 ? ' · 共有 ' + links.length + '件' : ''}</p>
    ${metadata ? '<p>画像内カーソル ' + escHtml(metadata.raw ?? metadata.datetime ?? '—') + ' · ' + escHtml(metadata.timeframe ?? '時間足不明') + '</p>' : ''}
    ${metadata?.crop && file.thumbnail ? '<button type="button" data-cursor-crop>カーソル部分を拡大</button><canvas hidden></canvas>' : ''}
    ${!inSheet && bulkReviewMode === 'single' ? '<button type="button" data-confirm-next>確認して次へ</button>' : ''}
    ${inSheet && file.image ? '<button type="button" data-crop-manual>元画像で範囲指定</button>' : ''}
    <button type="button" data-mark-reviewed>レビュー状態を切替</button>${file.image ? '<button type="button" data-cursor-edit>カーソル情報を編集</button>' : ''}
    ${diagnostics.length ? '<p>' + diagnostics.map(escHtml).join(' ') + '</p>' : ''}
    ${links.map((link, i) => `<div class="bulk-trade-link"><span>${escHtml(plan.targets.get(link.key).label)} · ${link.manualTarget ? '紐付け: 手動' : '紐付け: 自動'}${link.manualCategory ? ' · 種別: 手動' : ''}<br>${escHtml(bulkLinkDatetime(plan.targets.get(link.key)) ?? '—')} · ${link.cursorStatus}</span>
      <select aria-label="画像種別" data-category="${i}">${categories(link.category)}</select>
      <button type="button" data-remove="${i}">解除</button><button type="button" data-move="${i}">選択先へ移動</button></div>`).join('')}
    ${file.image && !file.excluded && plan.targets.size ? `<div class="bulk-trade-link">
      <select aria-label="紐付け先" data-target><option value="">紐付け先を選択</option>${[...plan.targets].filter(([key]) => !links.some(link => link.key === key))
        .map(([key, target]) => `<option value="${escHtml(key)}">${escHtml(target.label)}</option>`).join('')}</select>
      <button type="button" data-add>紐付け追加</button></div>` : ''}
    <button type="button" data-exclude>${file.excluded ? '除外を取り消す' : '登録から除外'}</button>
    ${file.overrides?.size ? '<button type="button" data-auto>自動紐付けに戻す</button>' : ''}
    </details>`;
}

function renderBulkTradeImport() {
  const oldSheet = document.querySelector('#bulk-link-sheet');
  if (oldSheet?.open) oldSheet.close();
  const preview = bulkTradePreview, drafts = preview?.drafts ?? [];
  const plan = getBulkTradeImagePlan(drafts, bulkTradeFiles);
  const active = preview && preview.text === bulkTradeElement('text').value;
  const errors = preview?.errors ?? [];
  const display = bulkTradeElement('preview');
  const sum = key => {
    const values = drafts.map(d => d.state[key]).filter(Number.isFinite);
    return values.length ? journalNumber(eventStateSum(values),key==='totalFees'?'fee':'pnl') : '—';
  };
  const linked = plan.images.filter(image => image.links.length).length;
  const unlinked = plan.images.filter(image => !image.file.excluded && !image.links.length).length;
  const links = plan.images.reduce((total, image) => total + image.links.length, 0);
  const expanded = new Set([...display.querySelectorAll('[data-file] details[open]')].map(detail => Number(detail.closest('[data-file]').dataset.file)));
  const attention = plan.images.filter(image => image.needsReview).length;
  const filters = { all: 'すべて', attention: '要確認', unlinked: '未紐付け', shared: '共有画像', pending: '未レビュー',
    reviewed: 'レビュー済み', manual: '手動変更あり', excluded: '除外済み', Entry: 'Entry', Update: 'Update', Exit: 'Exit', Other: 'Other' };
  const order = plan.images.map((image, index) => ({ image, index })).filter(({ image }) => ({
    all: true, attention: image.needsReview, unlinked: !image.file.excluded && !image.links.length, shared: image.links.length > 1,
    pending: !image.file.excluded && !image.reviewed, reviewed: image.reviewed, manual: Boolean(image.file.overrides?.size),
    excluded: Boolean(image.file.excluded),
  })[bulkReviewFilter] ?? image.links.some(link => link.category === bulkReviewFilter))
    .filter(({image}) => !bulkReviewTrade || image.links.some(link => plan.targets.get(link.key).draft.key === bulkReviewTrade));
  const datetimeKey = image => image.links.map(link => bulkLinkDatetime(plan.targets.get(link.key))).filter(Boolean).sort()[0] ?? '未設定';
  if (bulkReviewSort !== 'selection') order.sort((a,b) => {
    if (bulkReviewSort === 'name') return a.image.file.name.localeCompare(b.image.file.name);
    if (bulkReviewSort === 'trade') return (a.image.links[0]?.key ?? '未設定').localeCompare(b.image.links[0]?.key ?? '未設定','ja',{numeric:true});
    if (bulkReviewSort === 'attention' && a.image.needsReview !== b.image.needsReview) return Number(b.image.needsReview) - Number(a.image.needsReview);
    return datetimeKey(a.image).localeCompare(datetimeKey(b.image));
  });
  const position = Math.max(0, order.findIndex(item => item.index === bulkReviewIndex));
  const shared = plan.images.filter(image => image.links.length > 1).length;
  const excluded = plan.images.filter(image => image.file.excluded).length;
  const pending = plan.images.filter(image => !image.file.excluded && !image.reviewed).length;
  const selected = plan.images.filter(item => item.file.selectedForEdit);
  const shown = bulkReviewMode === 'gallery' ? order : bulkReviewMode === 'single' ? order.slice(position, position + 1) : [];

  display.innerHTML = `${preview ? `<p>Trade ${drafts.length}件 / 約定 ${drafts.reduce((n, draft) => n + draft.events.filter(e => e.type !== 'Exit Review').length, 0)}件
    / Open ${drafts.filter(d => d.state.status === 'Open').length}件 / Closed ${drafts.filter(d => d.state.status === 'Closed').length}件</p>
    <p>Gross P&L ${sum('grossRealizedPnl')} / Total Fees ${sum('totalFees')} / Net P&L ${sum('netRealizedPnl')}</p>
    <p>エラー ${errors.length}件 / 重複候補Trade ${preview.duplicates.size}件</p>
    ${errors.length ? '<ul>' + errors.map(error => '<li>' + escHtml(error) + '</li>').join('') + '</ul>' : ''}
    ${!active ? '<p>テキスト変更後は再解析してください。</p>' : ''}
    ${(bulkReviewMode === 'trades' || preview.duplicates.size) ? drafts.map(draft => bulkTradeDraftHtml(draft, plan, preview.duplicates.get(draft.key))).join('') : ''}` : ''}
    <div class="bulk-review-controls">
      <button type="button" data-review-mode="gallery">画像一覧</button><button type="button" data-review-mode="single">個別確認</button><button type="button" data-review-mode="trades">Trade別レビュー</button>
      <button type="button" data-review-attention>要確認 ${attention}枚</button>
      <label>画像絞り込み<select data-review-filter>${Object.entries(filters).map(([value, label]) => `<option value="${value}" ${value === bulkReviewFilter ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
      <label>Trade絞り込み<select data-review-trade><option value="">すべて</option>${drafts.map(draft=>`<option value="${escHtml(draft.key)}" ${draft.key===bulkReviewTrade?'selected':''}>${escHtml(draft.key+' · '+draft.trade.symbol+' '+draft.trade.cryptoJournal.direction)}</option>`).join('')}</select></label>
      <label>並び順<select data-review-sort>${Object.entries({time:'約定日時',trade:'Trade別',name:'ファイル名',attention:'要確認優先',selection:'選択順'}).map(([value,label]) => `<option value="${value}" ${value === bulkReviewSort ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
      <label>列数<select data-review-columns>${[1,2,3].map(n => `<option ${n === bulkReviewColumns ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
      <label>約定のUTCオフセット<input data-review-offset placeholder="+09:00" value="${escHtml(bulkReviewOffset)}"></label>
      <button type="button" data-review-clean>要確認なしをレビュー済みにする</button>
    </div>
    ${bulkReviewMode === 'gallery' && selected.length ? `<fieldset class="bulk-review-controls"><legend>${selected.length}枚 · 現在の紐付け ${selected.reduce((n,item) => n+item.links.length,0)}件</legend>
      <select data-batch-operation aria-label="一括操作"><option value="exclude">一括除外</option><option value="include">除外取消</option><option value="auto">自動へ戻す</option><option value="review">レビュー済み</option><option value="add">紐付け追加</option><option value="category">種別変更</option></select>
      <select data-batch-target aria-label="対象の紐付け先"><option value="">紐付け先</option>${[...plan.targets].map(([key, target]) => `<option value="${escHtml(key)}">${escHtml(target.label)}</option>`).join('')}</select>
      <select data-batch-category aria-label="変更する種別">${SCREENSHOT_CATEGORIES.map(category => '<option>' + category + '</option>').join('')}</select>
      <button type="button" data-batch-apply>一括操作を適用</button></fieldset>` : ''}
    ${bulkReviewMode === 'single' ? '<p><button type="button" data-review-step="-1">前へ</button> ' + (order.length ? position + 1 : 0) + '/' + order.length + ' <button type="button" data-review-step="1">次へ</button></p>' : ''}
    ${preview?.warnings?.length ? '<ul>' + preview.warnings.map(warning => '<li>' + escHtml(warning) + '</li>').join('') + '</ul>' : ''}

    <p>選択 ${bulkTradeFiles.length}枚 / 紐付け済み ${linked}枚（${links}件の紐付け） / 未紐付け ${unlinked}枚 / 未選択 ${plan.missing.length}枚</p>
    <p>共有 ${shared}枚 · 未レビュー ${pending}枚 · 除外 ${excluded}枚</p>
    ${plan.missing.length ? '<p>未選択: ' + plan.missing.map(escHtml).join('、') + '</p>' : ''}
    <fieldset class="bulk-review-grid" data-columns="${bulkReviewMode === 'gallery' ? bulkReviewColumns : 1}" ${bulkTradeBusy || !active && preview ? 'disabled' : ''}>${shown.map(({ image, index }) =>
      `<section data-file="${index}">${bulkTradeImageHtml(image, index, plan)}</section>`).join('')}</fieldset>
    ${bulkSheetIndex !== null && plan.images[bulkSheetIndex] ? `<dialog id="bulk-link-sheet" class="journal-bottom-sheet" aria-label="画像の紐付け編集">
      <header><h3>画像の紐付け編集</h3><button type="button" data-sheet-close>閉じる</button></header>
      <section data-sheet-file="${bulkSheetIndex}">${bulkTradeImageHtml(plan.images[bulkSheetIndex], bulkSheetIndex, plan, true)}</section>
    </dialog>` : ''}`;
  display.querySelectorAll('[data-file] details').forEach(detail => { detail.open = bulkReviewMode === 'single' || expanded.has(Number(detail.closest('[data-file]').dataset.file)); });
  const bind = (selector, action, event = 'click') => {
    for (const control of display.querySelectorAll(selector)) control.addEventListener(event, () => { action(control); renderBulkTradeImport(); });
  };
  bind('[data-bulk-sheet]', button => { bulkSheetIndex = Number(button.dataset.bulkSheet); });
  bind('[data-sheet-close]', () => { bulkSheetIndex = null; });
  const sheet = display.querySelector('#bulk-link-sheet');
  if (sheet) {
    sheet.querySelector('details').open = true;
    sheet.addEventListener('cancel', event => { event.preventDefault(); bulkSheetIndex = null; renderBulkTradeImport(); });
    sheet.showModal();
  }
  bind('[data-review-mode]', button => { bulkReviewMode = button.dataset.reviewMode; });
  bind('[data-bulk-image]', button => { bulkReviewIndex = Number(button.dataset.bulkImage); if (bulkReviewMode === 'trades') { bulkReviewFilter = 'all'; bulkReviewTrade = ''; } bulkReviewMode = 'single'; });
  bind('[data-review-attention]', () => { bulkReviewMode = 'gallery'; bulkReviewFilter = 'attention'; });
  bind('[data-review-filter]', select => { bulkReviewFilter = select.value; }, 'change');
  bind('[data-review-trade]', select => { bulkReviewTrade = select.value; }, 'change');
  bind('[data-review-sort]', select => { bulkReviewSort = select.value; }, 'change');
  bind('[data-review-columns]', select => { bulkReviewColumns = Number(select.value); }, 'change');
  bind('[data-review-offset]', input => { bulkReviewOffset = input.value.trim(); }, 'change');
  bind('[data-batch-apply]', () => {
    const op = display.querySelector('[data-batch-operation]').value;
    const key = display.querySelector('[data-batch-target]').value;
    const category = display.querySelector('[data-batch-category]').value;
    const affected = selected.filter(image => op === 'category' ? image.links.some(link => link.key === key) :
      op === 'add' ? Boolean(plan.targets.has(key) && image.file.image && !image.file.excluded && !image.links.some(link => link.key === key)) : true);
    const count = op === 'category' || op === 'add' ? affected.length : affected.reduce((n,image)=>n+image.links.length,0);
    if (!affected.length || !confirm(affected.length + '枚・紐付け ' + count + '件にこの一括操作を適用しますか？')) return;
    for (const image of affected) {
      const file = image.file;
      if (op === 'exclude' || op === 'include') file.excluded = op === 'exclude';
      if (op === 'auto') delete file.overrides;
      if (op === 'review') file.reviewSignature = image.signature;
      if (op === 'add' || op === 'category') {
        file.overrides ??= new Map();
        const current = file.overrides.get(key);
        file.overrides.set(key, op === 'add' ? { added: true } : { ...current, category });
      }
    }
  });
  bind('[data-review-clean]', () => { for (const image of plan.images) if (!image.file.excluded && !image.needsReview) image.file.reviewSignature = image.signature; });
  bind('[data-review-step]', button => { bulkReviewIndex = order[Math.min(order.length - 1, Math.max(0, position + Number(button.dataset.reviewStep)))]?.index ?? 0; });

  for (const section of display.querySelectorAll('[data-file], [data-sheet-file]')) {
    const image = plan.images[Number(section.dataset.file ?? section.dataset.sheetFile)], { file } = image;
    const overrides = () => file.overrides ??= new Map();
    const selection = section.querySelector('[data-bulk-select]');
    if (selection) selection.onchange = () => { file.selectedForEdit = selection.checked; renderBulkTradeImport(); };
    const large = section.querySelector('.bulk-image-large');
    if (large) bindJournalImageViewport(large, section.querySelector('[data-review-reset]'), increment => {
      bulkReviewIndex = order[Math.min(order.length - 1, Math.max(0, position + increment))]?.index ?? 0;
      renderBulkTradeImport();
    });
    section.querySelector('[data-confirm-next]')?.addEventListener('click', () => {
      file.reviewSignature = image.signature;
      bulkReviewIndex = order[Math.min(order.length-1,position+1)]?.index ?? 0;
      renderBulkTradeImport();
    });
    section.querySelector('[data-mark-reviewed]').onclick = () => {
      file.reviewSignature = image.reviewed ? null : image.signature;
      renderBulkTradeImport();
    };
    section.querySelector('[data-crop-manual]')?.addEventListener('click', () => openBulkCrop(image));
    const editor = section.querySelector('[data-cursor-edit]');
    if (editor) editor.onclick = () => {
      const input = prompt('画像情報 JSON', JSON.stringify({ name: file.name, kind: 'chart', ...image.metadata }));
      if (input === null) return;
      const result = parseBulkImageMetadata(BULK_TRADE_IMPORT_FORMAT.imageMetadataPrefix + input);
      const metadata = result.metadata.get(file.name);
      if (!metadata || result.warnings.length) { alert('画像ファイル名と画像情報の形式を確認してください。'); return; }
      file.cursorOverride = metadata;
      renderBulkTradeImport();
    };
    const crop = section.querySelector('[data-cursor-crop]');
    if (crop) crop.onclick = async () => {
      try { await drawJournalCursorCrop(file.original ?? file.image.blob, image.metadata.crop, section.querySelector('canvas')); }
      catch { bulkTradeElement('status').textContent = '部分拡大に失敗しました。画像全体を確認してください。'; }
    };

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
    for (const button of section.querySelectorAll('[data-move]')) button.onclick = () => {
      const target = section.querySelector('[data-target]')?.value;
      if (!target) { alert('下の紐付け先を選択してください。'); return; }
      const link = image.links[Number(button.dataset.move)];
      overrides().set(link.key, { removed: true });
      overrides().set(target, { added: true, ...(link.manualCategory ? { category: link.category } : {}) });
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
  if (!omitImages && (plan.missing.length || plan.images.some(image => !image.file.excluded && image.needsReview))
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
