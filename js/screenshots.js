/* Persist compressed Blobs atomically with the trade. Base64 is a legacy/JSON transport format only. */
let screenshotDraft = [];
let screenshotsBusy = false;
let screenshotGeneration = 0;
const SCREENSHOT_CATEGORIES = ['Entry', 'Update', 'Exit', 'Other'];
function screenshotCategoryForTradeAction(type) {
  switch (type) {
    case 'New Entry': return 'Entry';
    case 'Add Entry':
    case 'Partial TP':
    case 'Partial SL': return 'Update';
    case 'Final Exit':
    case 'Final Summary':
    case 'Exit Review': return 'Exit';
    default: return undefined;
  }
}

function screenshotBytes(bytes) {
  return bytes >= 1048576 ? `${(bytes / 1048576).toFixed(2)} MB` : `${(bytes / 1024).toFixed(1)} KB`;
}
function validateScreenshots(images) {
  if (images === undefined) return;
  if (!Array.isArray(images)) throw new Error('添付画像の形式が正しくありません。');
  const ids = new Set();
  for (const image of images) {
    if (!image || typeof image.id !== 'string' || !image.id || ids.has(image.id) ||
        typeof image.name !== 'string' || !['image/webp', 'image/jpeg'].includes(image.type) ||
        !Number.isInteger(image.width) || !Number.isInteger(image.height) || image.width < 1 || image.height < 1 ||
        Math.max(image.width, image.height) > 1600 || !Number.isSafeInteger(image.size) || image.size < 1 ||
        (!(image.blob instanceof Blob) && typeof image.dataUrl !== 'string')) throw new Error('添付画像の情報が正しくありません。');
    if (image.category !== undefined && !SCREENSHOT_CATEGORIES.includes(image.category)) throw new Error('添付画像の分類が正しくありません。');
    if (image.blob instanceof Blob) {
      if (image.blob.type !== image.type || image.blob.size !== image.size || image.dataUrl !== undefined) throw new Error('添付Blobの形式・容量が正しくありません。');
      ids.add(image.id);
      continue;
    }
    const prefix = `data:${image.type};base64,`;
    const base64 = image.dataUrl.slice(prefix.length);
    const size = base64.length / 4 * 3 - (base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0);
    if (!image.dataUrl.startsWith(prefix) || base64.length % 4 !== 0 ||
        !/^[A-Za-z0-9+/]+={0,2}$/.test(base64) || size !== image.size) throw new Error('添付画像の容量または内容が正しくありません。');
    ids.add(image.id);
  }
}
// Decode legacy compressed data only. This never reads or persists a source photo.
function screenshotBlob(image) {
  if (image.blob instanceof Blob) return image.blob;
  validateScreenshots([image]);
  const binary = atob(image.dataUrl.split(',')[1]);
  const parts = [];
  for (let offset = 0; offset < binary.length; offset += 65536) {
    const chunk = binary.slice(offset, offset + 65536);
    parts.push(Uint8Array.from(chunk, char => char.charCodeAt(0)));
  }
  return new Blob(parts, { type: image.type });
}
function screenshotsAsBlobs(images) {
  if (images === undefined) return undefined;
  validateScreenshots(images);
  return images.map(image => {
    const { dataUrl, ...metadata } = image;
    return { ...metadata, blob: screenshotBlob(image) };
  });
}
// Keep the established v10 JSON wire format; never JSON.stringify a Blob as {}.
async function screenshotsForBackup(stores) {
  const trades = [];
  for (const trade of stores.trades || []) {
    if (trade.screenshots === undefined) { trades.push(trade); continue; }
    validateScreenshots(trade.screenshots);
    const screenshots = [];
    for (const image of trade.screenshots) {
      const { blob, ...metadata } = image;
      screenshots.push({ ...metadata, dataUrl: blob instanceof Blob ? await readScreenshotBlob(blob) : image.dataUrl });
    }
    trades.push({ ...trade, screenshots });
  }
  return { ...stores, trades };
}
function screenshotStoresAsBlobs(stores) {
  return { ...stores, trades: (stores.trades || []).map(trade => trade.screenshots === undefined ? trade :
    { ...trade, screenshots: screenshotsAsBlobs(trade.screenshots) }) };
}

const screenshotUrls = new Set();
let screenshotCleanupPending = false;
function cleanupScreenshotUrls() {
  screenshotCleanupPending = false;
  const needed = new Set(Array.from(document.querySelectorAll('img[src^="blob:"]'))
    .filter(image => image.getClientRects().length || image.closest('#trade-detail-overlay.open [data-detail-panel=images]')).map(image => image.src));
  for (const url of screenshotUrls) {
    if (!needed.has(url)) { URL.revokeObjectURL(url); screenshotUrls.delete(url); }
  }
}
function scheduleScreenshotCleanup() {
  if (screenshotCleanupPending) return;
  screenshotCleanupPending = true;
  queueMicrotask(cleanupScreenshotUrls);
}
function screenshotSource(image) {
  const url = URL.createObjectURL(screenshotBlob(image));
  screenshotUrls.add(url);
  scheduleScreenshotCleanup();
  return url;
}
function resetScreenshotDraft(trade) {
  screenshotGeneration++;
  screenshotDraft = [...(trade?.screenshots || [])];
  screenshotsBusy = false;
  const input = document.getElementById('screenshot-input');
  if (input) { input.value = ''; input.disabled = false; }
  const status = document.getElementById('screenshot-status');
  if (status) status.textContent = '';
  const save = document.querySelector('#trade-form button[onclick="saveTrade()"]');
  if (save && !cryptoSaving) save.disabled = false;
  renderScreenshotDraft();
}
function savedScreenshotCategoryOptions(category) {
  return (category === undefined ? '<option value="" disabled selected>未分類</option>' : '') +
    SCREENSHOT_CATEGORIES.map(value => `<option value="${value}" ${value === category ? 'selected' : ''}>${value}</option>`).join('');
}

const savedScreenshotBusy = new Set();
function screenshotTiles(images, tradeId, manage = false) {
  const disabled = savedScreenshotBusy.has(tradeId) ? 'disabled' : '';
  const trade = manage ? load().find(item=>item.id===tradeId) : null;
  const dates = trade ? new Map((trade.events ?? []).map(event=>[event.id,event.datetime])) : new Map();
  const matches = image => trade ? (image.importImageRefs ?? []).map(ref => {
    const time = ref.eventId ? dates.get(ref.eventId) : ref.type === 'New Entry' ? trade.cryptoJournal?.entryAt : ref.type === 'Final Summary' ? trade.finalSummary?.datetime : null;
    return time ? '<br>' + escHtml(ref.type + ' ' + journalDateTime(time,true) + (image.cursorMetadata ? ' · ' + cursorMatch(image.cursorMetadata,time,image.cursorMetadata.tradeOffset) : '')) : '';
  }).join('') : '';
  return images.map(image => `<figure class="screenshot-tile">
    <button type="button" class="screenshot-open" data-shot-id="${escHtml(image.id)}" ${tradeId ? `data-shot-trade="${escHtml(tradeId)}"` : ''} aria-label="${escHtml(image.name)}を拡大">
      <img src="${screenshotSource(image)}" alt="${escHtml(image.name)}" loading="lazy"></button>
    <figcaption>${escHtml(image.name)}${image.description ? '<br>' + escHtml(String(image.description)) : ''}${image.category ? ' · ' + escHtml(image.category) : manage ? ' · 未分類' : ''}<br>${screenshotBytes(image.size)}${image.cursorMetadata?.raw ? '<br>画像内カーソル ' + escHtml(String(image.cursorMetadata.raw)) : ''}${image.importImageRefs?.length > 1 ? '<br>共有 ' + image.importImageRefs.length + '件' : ''}${matches(image)}</figcaption>
    ${manage ? `<button type="button" class="saved-shot-edit-icon" data-saved-shot-edit="${escHtml(image.id)}" aria-label="${escHtml(image.name)}を編集" ${disabled}>✎</button>` : tradeId ? '' : `<button type="button" class="screenshot-remove" data-shot-remove="${escHtml(image.id)}">この画像を削除</button>`}
  </figure>`).join('');
}
function renderScreenshotDraft() {
  const list = document.getElementById('screenshot-draft');
  if (!list) return;
  list.innerHTML = screenshotTiles(screenshotDraft);
  const total = screenshotDraft.reduce((sum, image) => sum + image.size, 0);
  document.getElementById('screenshot-total').textContent = `${screenshotDraft.length}枚・画像本体合計 ${screenshotBytes(total)}`;
}
const savedScreenshotSort = new Map();
function sortedScreenshotGroups(trade, mode) {
  const images = trade.screenshots ?? [];
  if (mode === 'category') return [['',[...images].sort((a,b)=>SCREENSHOT_CATEGORIES.indexOf(a.category)-SCREENSHOT_CATEGORIES.indexOf(b.category))]];
  const events = new Map((trade.events ?? []).map(event => [event.id,event.datetime]));
  const time = image => (image.importImageRefs ?? []).map(ref => events.get(ref.eventId)).filter(Boolean).sort()[0] ?? '';
  const ordered = [...images].reverse();
  if (mode === 'name') ordered.sort((a,b)=>a.name.localeCompare(b.name,'ja',{numeric:true}));
  if (mode === 'event') ordered.sort((a,b)=>(time(a)||'9999').localeCompare(time(b)||'9999'));
  return [['',ordered]];
}
function screenshotsHtml(trade, manage = false, category = 'Other', status = '') {
  const images = trade.screenshots || [];
  if (!manage && !images.length) return '';
  const total = images.reduce((sum, image) => sum + image.size, 0);
  const sort = manage ? savedScreenshotSort.get(trade.id) ?? 'category' : 'category';
  const groups = sortedScreenshotGroups(trade,sort);
  const busy = savedScreenshotBusy.has(trade.id);
  const disabled = busy ? 'disabled' : '';
  return `<section class="trade-screenshots" aria-label="添付画像" ${manage ? `data-saved-shots="${escHtml(trade.id)}"` : ''}>
    <div class="saved-gallery-heading"><strong>スクリーンショット ${images.length}枚</strong>${manage ? `<button type="button" data-saved-shot-add ${disabled}>＋ 画像を追加</button>` : ''}</div>
    ${manage ? `<div class="journal-segments saved-category-segments">${['','Entry','Update','Exit','Other'].map(value=>`<button type="button" data-gallery-category="${value}" aria-pressed="${!value}">${value||'All'}</button>`).join('')}</div>
      <div class="saved-shot-picker">
        <select data-saved-filter hidden aria-label="カテゴリ絞り込み"><option value="">All</option>${SCREENSHOT_CATEGORIES.map(category => '<option>' + category + '</option>').join('')}</select>
        <span data-gallery-count>${images.length}枚表示</span>
        <label>列数<select data-saved-columns><option>1</option><option selected>2</option><option>3</option></select></label>
        <details><summary>詳細設定</summary>
          <label>約定<select data-saved-event-filter><option value="">すべて</option>${(trade.events ?? []).map(e => `<option value="${escHtml(e.id)}">${escHtml(e.type + ' · ' + journalDateTime(e.datetime,true))}</option>`).join('')}${['New Entry','Final Summary','Exit Review'].filter(type=>images.some(image=>image.importImageRefs?.some(ref=>!ref.eventId&&ref.type===type))).map(type=>`<option value="@${type}">${type}</option>`).join('')}</select></label>
          <label>並び順<select data-saved-sort>${Object.entries({category:'カテゴリ',newest:'最後に登録した順',name:'ファイル名',event:'約定日時'}).map(([value,label])=>`<option value="${value}" ${value===sort?'selected':''}>${label}</option>`).join('')}</select></label>
          <label>追加する画像のカテゴリ<select data-saved-shot-add-category ${disabled}>${savedScreenshotCategoryOptions(category)}</select></label>
        </details>
        <input type="file" data-saved-shot-input accept="image/*" multiple hidden ${disabled}>
      </div><p data-saved-shot-status role="status">${escHtml(status || (busy ? '画像を処理しています…' : ''))}</p>` : ''}
    ${groups.filter(([, items]) => items.length).map(([label, items]) => `${label ? '<h4>' + label + '</h4>' : ''}<div class="screenshot-grid" ${manage ? 'data-columns="2"' : ''}>${screenshotTiles(items, trade.id, manage)}</div>`).join('')}
    ${!manage ? '<p class="crypto-hint">タップで拡大。画像はTrade詳細で管理できます。</p>' : ''}</section>`;
}

// Patch the latest trade atomically. Stored image bytes and all non-image fields stay intact.
async function mutateSavedScreenshots(tradeId, update, refs = null) {
  const db = await _openTjDb();
  const saved = await new Promise((resolve, reject) => {
    const tx = db.transaction('trades', 'readwrite');
    let result;
    _tjWriteComplete(tx, () => resolve(result), reject);
    const store = tx.objectStore('trades');
    const request = store.get(tradeId);
    request.onsuccess = () => {
      try {
        if (!request.result) throw new Error('トレードが見つかりません。');
        if (refs && (refs.eventIds.some(id => !request.result.events?.some(event => event.id === id))
          || !request.result.screenshots?.some(image => image.id === refs.imageId))) throw new Error('画像または約定が変更されました。開き直してください。');
        result = { ...request.result, screenshots: update(request.result.screenshots || []) };
      } catch (error) { reject(error); return; }
      try { store.put(result); } catch (error) { tx.abort(); reject(error); }
    };
  });
  _trades = load().map(trade => trade.id === tradeId ? saved : trade);
  return saved;
}

function savedScreenshotManagerIsActive(section) {
  return section && section.dataset.savedShots === activeTradeDetailId &&
    !eventEditBusy && !eventEditDraft && !hasTradeEditorNavigation();
}

async function runSavedScreenshotOperation(section, update, message) {
  const id = section.dataset.savedShots;
  if (!savedScreenshotManagerIsActive(section) || savedScreenshotBusy.has(id)) return;
  const category = section.querySelector('[data-saved-shot-add-category]').value;
  const controls = 'select, [data-saved-shot-add], [data-saved-shot-delete], [data-saved-shot-input]';
  savedScreenshotBusy.add(id);
  for (const control of section.querySelectorAll(controls)) control.disabled = true;
  section.querySelector('[data-saved-shot-status]').textContent = '画像を処理しています…';
  let saved, status;
  try {
    saved = await update(id, category);
    status = message;
  } catch (error) {
    status = '画像を更新できませんでした。' + (error.message || '');
  } finally {
    savedScreenshotBusy.delete(id);
    const current = document.querySelector('[data-saved-shots]');
    if (current?.dataset.savedShots === id) {
      if (saved) current.outerHTML = screenshotsHtml(saved, true, category, status);
      else {
        for (const control of current.querySelectorAll(controls)) control.disabled = false;
        current.querySelector('[data-saved-shot-status]').textContent = status;
      }
    }
  }
}

function updateSavedScreenshot(section, id, category) {
  const images = load().find(trade => trade.id === section.dataset.savedShots)?.screenshots;
  const image = images?.find(image => image.id === id);
  if (!image) return;
  if (category === undefined && !confirm(`「${image.name}」を削除しますか？`)) return;
  return runSavedScreenshotOperation(section, tradeId => mutateSavedScreenshots(tradeId, current => {
    const index = current.findIndex(image => image.id === id);
    if (index === -1) throw new Error('対象の画像が見つかりません。');
    const next = [...current];
    if (category === undefined) next.splice(index, 1);
    else next[index] = { ...current[index], category };
    return next;
  }), category === undefined ? '画像を削除しました。' : 'カテゴリを変更しました。');
}

function readScreenshotBlob(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('圧縮画像を読み込めませんでした。'));
    reader.readAsDataURL(blob);
  });
}
async function compressScreenshot(file) {
  if (file.type && !file.type.startsWith('image/')) throw new Error('画像ファイルを選択してください。');
  let bitmap, objectUrl, canvas;
  try {
    try { bitmap = await createImageBitmap(file); }
    catch {
      objectUrl = URL.createObjectURL(file);
      bitmap = new Image(); bitmap.src = objectUrl;
      await bitmap.decode();
    }
    const width = bitmap.width || bitmap.naturalWidth, height = bitmap.height || bitmap.naturalHeight;
    if (!width || !height) throw new Error('画像のサイズを取得できませんでした。');
    const scale = Math.min(1, 1600 / Math.max(width, height));
    canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale)); canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('画像の圧縮に対応していません。');
    context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const encode = type => new Promise((resolve, reject) => {
      try { canvas.toBlob(resolve, type, 0.8); } catch (error) { reject(error); }
    });
    let blob;
    try { blob = await encode('image/webp'); } catch { /* Try verified JPEG fallback. */ }
    if (!blob || blob.type !== 'image/webp') blob = await encode('image/jpeg');
    if (!blob || !['image/webp', 'image/jpeg'].includes(blob.type) || !blob.size) throw new Error('画像を圧縮できませんでした。');
    return { id: uid(), name: file.name, type: blob.type, width: canvas.width, height: canvas.height,
      size: blob.size, blob };
  } finally {
    if (bitmap?.close) bitmap.close();
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    if (canvas) { canvas.width = 1; canvas.height = 1; }
  }
}
async function addScreenshotFiles(files) {
  if (!files.length || screenshotsBusy) return;
  const generation = screenshotGeneration;
  screenshotsBusy = true;
  const input = document.getElementById('screenshot-input');
  const save = document.querySelector('#trade-form button[onclick="saveTrade()"]');
  const status = document.getElementById('screenshot-status');
  save.disabled = true; input.disabled = true;
  status.textContent = '画像を端末内で圧縮しています…';
  try {
    // Sequential decoding limits peak memory. Apply the selection only after every file succeeds.
    const compressed = [];
    for (let i = 0; i < files.length; i++) {
      if (generation !== screenshotGeneration) return;
      status.textContent = `画像を圧縮中… ${i + 1}/${files.length}`;
      compressed.push({ ...await compressScreenshot(files[i]), category: screenshotCategoryForTradeAction('New Entry') });
    }
    if (generation !== screenshotGeneration) return;
    validateScreenshots(compressed);
    screenshotDraft = [...screenshotDraft, ...compressed];
    renderScreenshotDraft(); status.textContent = '圧縮が完了しました。「Save Trade」でトレードと一緒に保存します。';
  } catch (error) {
    if (generation !== screenshotGeneration) return;
    console.error('[TJ] Screenshot compression failed:', error);
    status.textContent = '画像を追加できませんでした。今回選んだ画像は追加せず、既存の添付は保持しています。別の画像で再試行してください。';
  } finally {
    if (generation === screenshotGeneration) {
      screenshotsBusy = false; save.disabled = false; input.disabled = false; input.value = '';
    }
  }
}
async function drawJournalCursorCrop(source, crop, canvas) {
  if (!Array.isArray(crop) || crop.length !== 4 ||
      !crop.every(n => Number.isFinite(n) && n >= 0 && n <= 1)) throw new Error('画像座標が無効です。');
  const [x,y,w,h] = crop;
  if (!w || !h || x+w > 1 || y+h > 1) throw new Error('画像範囲が無効です。');
  const bitmap = await createImageBitmap(source);
  try {
    const ratio = Math.min(2, 640 / Math.max(w * bitmap.width, h * bitmap.height));
    canvas.width = Math.max(1, Math.round(w * bitmap.width * ratio));
    canvas.height = Math.max(1, Math.round(h * bitmap.height * ratio));
    canvas.getContext('2d').drawImage(bitmap, x*bitmap.width, y*bitmap.height, w*bitmap.width, h*bitmap.height,
      0, 0, canvas.width, canvas.height);
    canvas.hidden = false;
  } finally { bitmap.close(); }
}

function bindJournalImageViewport(image, reset, move) {
  const stage = image.parentElement;
  const pointers = new Map();
  let scale = 1, x = 0, y = 0, swipe = null;
  const paint = () => { image.style.transform = `translate(${x}px,${y}px) scale(${scale})`; };
  const clear = () => { x = y = 0; scale = 1; swipe = null; pointers.clear(); paint(); };
  if (reset) reset.onclick = clear;
  stage.onpointerdown = event => {
    stage.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, [event.clientX,event.clientY]);
    swipe = pointers.size === 1 && scale === 1 ? event.clientX : null;
  };
  stage.onpointermove = event => {
    const prior = pointers.get(event.pointerId);
    if (!prior) return;
    const next = [event.clientX,event.clientY], other = [...pointers].find(([id]) => id !== event.pointerId)?.[1];
    if (other) {
      swipe = null;
      const oldDistance = Math.hypot(other[0]-prior[0],other[1]-prior[1]);
      if (oldDistance) scale = Math.max(1, Math.min(6, scale * Math.hypot(other[0]-next[0],other[1]-next[1]) / oldDistance));
      if (scale === 1) x = y = 0;
    } else if (scale > 1) {
      x += next[0] - prior[0]; y += next[1] - prior[1];
    }
    pointers.set(event.pointerId,next);
    paint();
  };
  stage.onpointerup = event => {
    pointers.delete(event.pointerId);
    const distance = typeof swipe === 'number' ? event.clientX - swipe : 0;
    swipe = null;
    if (scale === 1 && Math.abs(distance) >= 65) move?.(distance < 0 ? 1 : -1);
  };
  stage.onpointercancel = event => { pointers.delete(event.pointerId); swipe = null; };
  return clear;
}

function openSavedImageSheet(section,id) {
  const trade = load().find(item=>item.id===section.dataset.savedShots);
  const image = trade?.screenshots?.find(item=>item.id===id);
  if (!image) return;
  const events = trade.events ?? [];
  const meta = image.cursorMetadata;
  const sheet = document.createElement('dialog');
  sheet.className='journal-bottom-sheet';
  sheet.setAttribute('aria-label','画像を編集');
  sheet.innerHTML=`<header><h3>画像を編集</h3><button type="button" data-image-cancel>閉じる</button></header>
    <p>${escHtml(image.name)}</p>
    <label>種別<select name="category">${savedScreenshotCategoryOptions(image.category)}</select></label>
    <label>説明<textarea name="description">${escHtml(image.description ?? '')}</textarea></label>
    <fieldset><legend>約定への紐付け</legend>${events.map(e=>`<label><input type="checkbox" name="event" value="${escHtml(e.id)}" ${image.importImageRefs?.some(ref=>ref.eventId===e.id)?'checked':''}> ${escHtml(e.type+' · '+journalDateTime(e.datetime)+' · '+journalNumber(e.price,'price')+' × '+journalNumber(e.quantity))}</label>`).join('') || '登録済みの約定なし'}</fieldset>
    <details><summary>カーソル情報</summary><label>表示原文<input name="raw" value="${escHtml(meta?.raw ?? '')}"></label>
    <label>日時<input name="datetime" type="datetime-local" step="1" value="${escHtml(meta?.datetime ?? '')}"></label>
    <label>画像UTCオフセット<input name="offset" value="${escHtml(meta?.offset ?? '')}"></label>
    <label>約定UTCオフセット<input name="tradeOffset" value="${escHtml(meta?.tradeOffset ?? '')}"></label>
    <label>時間足<input name="timeframe" value="${escHtml(meta?.timeframe ?? '')}" placeholder="15m"></label>
    <label>日時の意味<select name="meaning">${[['','—'],['bar-start','足の開始'],['instant','時刻'],['unknown','不明']].map(([value,label])=>`<option value="${value}" ${meta?.meaning===value?'selected':''}>${label}</option>`).join('')}</select></label>
    <label>読み取り<select name="readable"><option value="">—</option><option value="yes" ${meta?.readable===true?'selected':''}>読取済み</option><option value="no" ${meta?.readable===false?'selected':''}>判読不可</option></select></label></details>
    <p role="status"></p><footer><button type="button" data-image-delete>画像そのものを削除</button> <button type="button" data-image-save>保存</button></footer>`;
  sheet.querySelector('[data-image-cancel]').onclick=()=>sheet.close();
  sheet.querySelector('[data-image-delete]').onclick=()=>{sheet.close();updateSavedScreenshot(section,id);};
  sheet.querySelector('[data-image-save]').onclick=async()=>{
    const value = name=>sheet.querySelector('[name='+name+']').value.trim();
    const eventIds=[...sheet.querySelectorAll('[name=event]:checked')].map(input=>input.value);
    const cursor = Object.fromEntries(['raw','datetime','offset','tradeOffset','timeframe','meaning'].map(name=>[name,value(name)||undefined]));
    const readable=value('readable');
    cursor.readable=readable ? readable==='yes' : undefined;
    if ((cursor.datetime && !validTradeEventDateTime(cursor.datetime)) ||
        [cursor.offset,cursor.tradeOffset].some(offset=>offset && !validCursorOffset(offset))) {
      sheet.querySelector('[role=status]').textContent='カーソル日時とUTCオフセットを確認してください。'; return;
    }
    const category=value('category'), description=sheet.querySelector('[name=description]').value;
    sheet.close();
    await runSavedScreenshotOperation(section,tradeId=>mutateSavedScreenshots(tradeId,images=>images.map(item=>item.id!==id ? item :
      {...item,...(category ? {category} : {}),...(description || Object.hasOwn(item,'description') ? {description} : {}),
        ...(item.importImageRefs || eventIds.length ? {importImageRefs:[...(item.importImageRefs??[]).filter(ref=>!ref.eventId),...events.filter(e=>eventIds.includes(e.id)).map(e=>({type:e.type,eventId:e.id}))]} : {}),
        ...(item.cursorMetadata || Object.values(cursor).some(value=>value!==undefined) ? {cursorMetadata:{...item.cursorMetadata,...cursor}} : {})}
    ),{imageId:id,eventIds}),'画像情報を保存しました。');
  };
  sheet.onclose=()=>sheet.remove();
  document.body.append(sheet);sheet.showModal();
}

function initScreenshotUI() {
  // Rendering and visibility changes retire URLs once their image is no longer displayed.
  const observer = new MutationObserver(scheduleScreenshotCleanup);
  observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'style', 'class', 'hidden', 'open'] });
  window.addEventListener('pagehide', event => {
    if (event.persisted) return; // A page in the back/forward cache still needs its images.
    for (const url of screenshotUrls) URL.revokeObjectURL(url);
    screenshotUrls.clear();
  });
  const input = document.getElementById('screenshot-input');
  input.addEventListener('change', () => { const files = Array.from(input.files); input.value = ''; addScreenshotFiles(files); });
  document.addEventListener('change', event => {
    const control = event.target;
    const section = control.closest('[data-saved-shots]');
    if (!section) return;
    if (control.matches('[data-saved-sort]')) {
      const trade = load().find(item => item.id === section.dataset.savedShots);
      if (!trade) return;
      const values = ['data-saved-filter','data-saved-event-filter','data-saved-columns'].map(attr=>[attr,section.querySelector('['+attr+']').value]);
      savedScreenshotSort.set(trade.id,control.value);
      const container = document.createElement('div');
      container.innerHTML = screenshotsHtml(trade,true,section.querySelector('[data-saved-shot-add-category]').value);
      const replacement = container.firstElementChild;
      section.replaceWith(replacement);
      for (const [attr,value] of values) replacement.querySelector('['+attr+']').value = value;
      replacement.querySelector('[data-saved-filter]').dispatchEvent(new Event('change',{bubbles:true}));
    } else if (control.matches('[data-saved-filter], [data-saved-event-filter], [data-saved-columns]')) {
      const trade = load().find(item => item.id === section.dataset.savedShots);
      const category = section.querySelector('[data-saved-filter]').value;
      const ref = section.querySelector('[data-saved-event-filter]').value;
      section.querySelectorAll('.screenshot-grid').forEach(grid => grid.dataset.columns = section.querySelector('[data-saved-columns]').value);
      section.querySelectorAll('[data-shot-id]').forEach(button => {
        const image = trade.screenshots.find(item => item.id === button.dataset.shotId);
        button.closest('figure').hidden = (category && image.category !== category) ||
          (ref && !image.importImageRefs?.some(item => (item.eventId ?? '@' + item.type) === ref));
      });
      section.querySelectorAll('[data-gallery-category]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.galleryCategory===category)));
      section.querySelector('[data-gallery-count]').textContent = section.querySelectorAll('figure:not([hidden])').length + '枚表示';
    } else if (control.matches('[data-saved-shot-input]')) {
      const files = Array.from(control.files);
      control.value = '';
      if (!files.length) return;
      runSavedScreenshotOperation(section, async (id, category) => {
        const additions = [];
        for (const file of files) additions.push({ ...await compressScreenshot(file), category });
        validateScreenshots(additions);
        return mutateSavedScreenshots(id, images => {
          const existingIds = new Set(images.map(image => image.id));
          if (additions.some(image => existingIds.has(image.id))) throw new Error('添付画像のIDが重複しています。');
          return [...images, ...additions];
        });
      }, '画像を追加しました。');
    } else if (control.matches('[data-saved-shot-category]')) {
      const category = control.value, id = control.dataset.savedShotCategory;
      const saved = load().find(trade => trade.id === section.dataset.savedShots)?.screenshots?.find(image => image.id === id);
      if (!saved) return;
      control.value = saved.category ?? '';
      if (SCREENSHOT_CATEGORIES.includes(category) && category !== saved.category) updateSavedScreenshot(section, id, category);
    }
  });
  document.addEventListener('click', event => {
    const section = event.target.closest('[data-saved-shots]');
    if (savedScreenshotManagerIsActive(section) && !savedScreenshotBusy.has(section.dataset.savedShots)) {
      if (event.target.closest('[data-saved-shot-add]')) section.querySelector('[data-saved-shot-input]').click();
      const categoryButton = event.target.closest('[data-gallery-category]');
      if (categoryButton) {
        const filter = section.querySelector('[data-saved-filter]');
        filter.value = categoryButton.dataset.galleryCategory;
        filter.dispatchEvent(new Event('change',{bubbles:true}));
      }
      const edit = event.target.closest('[data-saved-shot-edit]');
      if (edit) openSavedImageSheet(section,edit.dataset.savedShotEdit);

    }
    const remove = event.target.closest('[data-shot-remove]');
    if (remove) {
      if (screenshotsBusy) return;
      if (!confirm('この画像を添付から削除しますか？「Save Trade」で確定するまで保存済みの画像は残ります。')) return;
      screenshotDraft = screenshotDraft.filter(image => image.id !== remove.dataset.shotRemove);
      renderScreenshotDraft(); return;
    }
    const open = event.target.closest('[data-shot-id]');
    if (!open) return;
    const images = open.hasAttribute('data-shot-import') ? updateImportImages
      : open.dataset.shotTrade ? load().find(t => t.id === open.dataset.shotTrade)?.screenshots : screenshotDraft;
    const buttons = [...(open.closest('[data-saved-shots],#update-import-images,#screenshot-draft') ?? open.parentElement).querySelectorAll('[data-shot-id]')];
    const shown = images?.filter(image => buttons.some(button => button.dataset.shotId === image.id && !button.closest('figure').hidden)) ?? [];
    let index = shown.findIndex(image => image.id === open.dataset.shotId);
    if (index < 0) return;
    const viewer = document.getElementById('screenshot-viewer');
    const preview = document.getElementById('screenshot-full');
    const reset = bindJournalImageViewport(preview, document.getElementById('screenshot-reset-zoom'), increment => move(increment));
    const render = () => {
      const image = shown[index];
      reset();
      preview.src = screenshotSource(image); preview.alt = image.name;
      const metadata = image.cursorMetadata;
      document.getElementById('screenshot-viewer-caption').textContent =
        `${image.name}・${image.width}×${image.height}・${screenshotBytes(image.size)} · ${index + 1}/${shown.length}` +
        (metadata?.raw ? ' · 画像内カーソル ' + metadata.raw : '');
      const crop = document.getElementById('screenshot-crop-button'), canvas = document.getElementById('screenshot-crop-canvas');
      canvas.hidden = true;
      crop.hidden = !metadata?.crop;
      crop.onclick = async () => {
        try { await drawJournalCursorCrop(screenshotBlob(image), metadata.crop, canvas); }
        catch { document.getElementById('screenshot-viewer-caption').textContent += ' · 部分拡大できませんでした'; }
      };
    };
    const move = increment => { index = Math.max(0, Math.min(shown.length - 1, index + increment)); render(); };
    document.getElementById('screenshot-prev').onclick = () => move(-1);
    document.getElementById('screenshot-next').onclick = () => move(1);
    render();
    viewer.showModal();
  });
  const viewer = document.getElementById('screenshot-viewer');
  document.getElementById('screenshot-viewer-close').addEventListener('click', () => viewer.close());
  viewer.addEventListener('keydown', event => { if (event.key === 'Escape') event.stopPropagation(); });
  viewer.addEventListener('close', () => { document.getElementById('screenshot-full').removeAttribute('src'); });
  viewer.addEventListener('click', event => { if (event.target === viewer) viewer.close(); });
}
