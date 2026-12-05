/* New trades only. Parsing and preview never write to IndexedDB. */
function parseBulkTradeEnvelope(text) {
  const format = BULK_TRADE_IMPORT_FORMAT;
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  if (lines[0] !== format.header) throw new Error('1行目は「' + format.header + '」です。');
  const trades = [], tradeIds = new Set();
  let trade, event;
  const tradeStart = new RegExp('^' + format.trade + '(' + format.idPattern + ')$');
  const eventStart = new RegExp('^' + format.event + '(' + format.idPattern + ')$');
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line) {
      if (event?.lines.length) event.lines.push(line);
      continue;
    }
    const tradeMatch = tradeStart.exec(line), eventMatch = eventStart.exec(line);
    if (!trade && tradeMatch && !tradeIds.has(tradeMatch[1])) {
      trade = { key: tradeMatch[1], events: [], eventIds: new Set() };
      tradeIds.add(trade.key);
    } else if (trade && !event && eventMatch && !trade.eventIds.has(eventMatch[1])) {
      event = { key: eventMatch[1], line: i + 1, lines: [] };
      trade.eventIds.add(event.key);
    } else if (event && line === format.endEvent) {
      trade.events.push(event);
      event = null;
    } else if (trade && !event && trade.events.length && line === format.endTrade) {
      trades.push(trade);
      trade = null;
    } else if (event && !tradeMatch && !eventMatch && line !== format.endTrade) {
      if (/^(?:\t|　|\u00a0| (?! ))/.test(line)) {
        throw new Error((i + 1) + '行目: 継続行には半角空白2個を使用してください（' +
          [...line.slice(0, 2)].map(char => 'U+' + char.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')).join(' ') + '）。');
      }
      event.lines.push(line);
    } else {
      throw new Error(i + 1 + '行目: Trade / Eventの区切り、または識別子の重複を確認してください。');
    }
  }
  if (trade || !trades.length) throw new Error('Trade・Eventの終了行と登録内容を確認してください。');
  return trades;
}

const BULK_CURSOR_SPANS = { '1m': 60, '5m': 300, '15m': 900, '30m': 1800, '1h': 3600, '4h': 14400 };
function validCursorOffset(offset) {
  return typeof offset === 'string' && new RegExp(TRADE_IMAGE_INFO_SCHEMA.properties.offset.pattern).test(offset);
}

function parseBulkImageMetadata(text) {
  const metadata = new Map(), warnings = [], conflicts = new Set();
  const prefix = BULK_TRADE_IMPORT_FORMAT.imageMetadataPrefix;
  let inside = false;
  const body = text.split(/\r?\n/).map((line, index) => {
    if (line.startsWith(BULK_TRADE_IMPORT_FORMAT.trade)) inside = true;
    if (line === BULK_TRADE_IMPORT_FORMAT.endTrade) inside = false;
    if (inside || !line.startsWith(prefix)) return line;
    let name;
    try {
      const item = JSON.parse(line.slice(prefix.length));
      ({ name } = item);
      if (typeof name !== 'string' || !name.trim() || /[\/\\\r\n]/.test(name)) throw new Error();
      const { source, kind, raw, datetime, timeframe, offset, meaning, readable, crop } = item;
      const strings = [source, kind, raw, datetime, timeframe, offset, meaning];
      if (strings.some(value => value != null && typeof value !== 'string') ||
          (datetime && !validTradeEventDateTime(datetime)) || (offset && !validCursorOffset(offset)) ||
          (kind && !TRADE_IMAGE_INFO_SCHEMA.properties.kind.enum.includes(kind)) ||
          (meaning && !TRADE_IMAGE_INFO_SCHEMA.properties.meaning.enum.includes(meaning)) ||
          (readable != null && typeof readable !== 'boolean') ||
          (crop != null && (!Array.isArray(crop) || crop.length !== 4 || !crop.every(n => Number.isFinite(n) && n >= 0 && n <= 1)
            || crop[2] <= 0 || crop[3] <= 0 || crop[0] + crop[2] > 1 || crop[1] + crop[3] > 1))) throw new Error();
      const value = { source, kind, raw, datetime, timeframe, offset, meaning, readable, crop };
      if (conflicts.has(name) || metadata.has(name) && JSON.stringify(metadata.get(name)) !== JSON.stringify(value)) throw new Error();
      metadata.set(name, value);
    } catch {
      if (typeof name === 'string') { conflicts.add(name); metadata.delete(name); }
      warnings.push((index + 1) + '行目: 画像情報が不正、または競合しています。' + (typeof name === 'string' ? ' ' + name : ''));
    }
    return '';
  }).join('\n');
  return { body, metadata, warnings, conflicts };
}

function journalCursorMetadata(metadata, tradeOffset) {
  return { ...metadata, ...(validCursorOffset(tradeOffset) ? { tradeOffset } : {}) };
}

function cursorMatch(metadata, datetime, tradeOffset) {
  if (!metadata) return 'カーソル情報なし';
  if (metadata.kind === 'execution' || !datetime) return '対象外';
  if (metadata.readable === false) return 'カーソル判読不可';
  if (!metadata.datetime || !validTradeEventDateTime(metadata.datetime) || !validTradeEventDateTime(datetime)
      || !validCursorOffset(metadata.offset) || !validCursorOffset(tradeOffset)) return '判定不能';
  const seconds = metadata.meaning === 'bar-start' ? BULK_CURSOR_SPANS[metadata.timeframe]
    : metadata.meaning === 'instant' ? (metadata.datetime.length === 16 ? 60 : 1) : null;
  if (!Number.isFinite(seconds)) return '判定不能';
  const start = Date.parse(metadata.datetime + metadata.offset), fill = Date.parse(datetime + tradeOffset);
  if (!Number.isFinite(start) || !Number.isFinite(fill)) return '判定不能';
  return start <= fill && fill < start + seconds * 1000 ? '時間範囲内' : '時間範囲外';
}

function parseBulkTradeEvent(block) {
  const format = BULK_TRADE_IMPORT_FORMAT;
  const type = /^更新種別: (.+)$/.exec(block.lines[0])?.[1];
  const isReview = type === format.reviewType;
  const fields = isReview ? format.reviewFields : TRADE_IMPORT_FORMAT_SPEC[type];
  if (!Array.isArray(fields) || type === 'Final Summary') throw new Error('対応する更新種別を先頭行に記載してください。');
  const keys = new Map(fields.map(([label, key]) => [label, key])), values = new Map();
  const body = [], errors = [];
  let filenames = [], last;
  for (const line of block.lines) {
    if (!line) { body.push(line); continue; }
    if (line.startsWith(format.continuation) && last && last !== format.imageLabel && last !== '更新種別') {
      body.push(line);
      values.set(last, values.get(last) + '\n' + line.slice(format.continuation.length));
      continue;
    }
    const match = /^([^:]+):[ \t]*(.*)$/.exec(line);
    if (!match || (!keys.has(match[1]) && match[1] !== format.imageLabel)) {
      errors.push('不明な項目または継続行: ' + line); last = null; continue;
    }
    const [, label, value] = match;
    if (values.has(label)) errors.push('重複項目: ' + label);
    values.set(label, value);
    last = label;
    if (label !== format.imageLabel) { body.push(line); continue; }
    try {
      const names = value === '' ? [] : JSON.parse(value);
      if (!Array.isArray(names) || names.some(name => typeof name !== 'string' || !name.trim() || /[\/\\\r\n\0]/.test(name))) throw new Error();
      filenames = [...new Set(names)];
    } catch { errors.push(format.imageLabel + ': 元ファイル名をJSON配列で指定してください。'); }
  }
  const rawText = body.join('\n');
  if (isReview) {
    if (errors.length) throw new Error(errors.join('\n'));
    const parsed = Object.fromEntries([...values].filter(([label]) => keys.has(label)).map(([label, value]) => [keys.get(label), value.trim()]));
    return { type, filenames, rawText, exitUpdate: {
      ...Object.fromEntries(['reason', 'review', 'memo'].filter(key => Object.hasOwn(parsed, key)).map(key => [key, parsed[key]])),
      analysis: Object.fromEntries(EXIT_ANALYSIS_FIELDS.filter(([key]) => Object.hasOwn(parsed, key)).map(([key]) => [key, parsed[key]])),
      rawText,
    } };
  }
  const parsed = type === 'New Entry'
    ? parseAnalysisText(rawText, { registration: true, indentedContinuation: true })
    : parseUpdateImportText(rawText, { indentedContinuation: true });
  if (errors.length || parsed.errors.length) throw new Error([...errors, ...parsed.errors].join('\n'));
  return { ...parsed, type, filenames, rawText };
}

function newBulkCryptoTrade({ fields: f, rawText }) {
  const known = CRYPTO_STRATEGIES.includes(f.strategy) && f.strategy !== 'その他';
  const c = {
    version: 1, direction: f.direction, entryAt: f.entryAt, exitAt: '', result: '', resultMode: 'auto',
    entryPrice: f.entryPrice, positionSize: f.positionSize, entryFee: f.entryFee,
    stopLossPrice: f.stopLossPrice ?? null, takeProfitPrice: f.takeProfitPrice ?? null, realizedPnl: null,
    strategy: known ? f.strategy : f.strategy ? 'その他' : '', strategyOther: known ? '' : f.strategy ?? '',
    entryReason: f.entryReason ?? '', review: f.review ?? '', analysisText: rawText, analysisTextFormat: 'bulk-v1',
    orderFlow: Object.fromEntries(CRYPTO_FLOW_FIELDS.map(([key]) => [key, f[key] ?? ''])),
    entryAnalysis: Object.fromEntries(ENTRY_ANALYSIS_FIELDS.filter(([key]) => Object.hasOwn(f, key)).map(([key]) => [key, f[key]])),
  };
  validateCryptoJournal(c);
  return { id: uid(), symbol: f.symbol, type: 'stock', date: c.entryAt.slice(0, 10), side: c.direction.toLowerCase(),
    cryptoJournal: c, notes: '', tags: [], mistakes: [], rules: [], screenshots: [],
    legs: [{ id: uid(), action: c.direction === 'Long' ? 'buy' : 'sell', date: c.entryAt, price: c.entryPrice,
      quantity: c.positionSize, commission: 0, fees: 0 }] };
}

function previewBulkTradeImport(text) {
  const errors = [], drafts = [];
  const { body, metadata, warnings, conflicts } = parseBulkImageMetadata(text);
  let blocks;
  try { blocks = parseBulkTradeEnvelope(body); }
  catch (error) { return { drafts, errors: [error.message], metadata, warnings, conflicts }; }
  for (const block of blocks) {
    const events = block.events.map(item => {
      try { return { ...parseBulkTradeEvent(item), key: item.key }; }
      catch (error) { errors.push('Trade ' + block.key + ' / Event ' + item.key + '（' + item.line + '行）: ' + error.message); return null; }
    });
    if (events.includes(null)) continue;
    try {
      if (events[0].type !== 'New Entry' || events.slice(1).some(e => e.type === 'New Entry')) {
        throw new Error('最初のEventはNew Entryとし、1回だけ記載してください。');
      }
      let trade = newBulkCryptoTrade(events[0]);
      let latest = tradeEventTimeKey(trade.cryptoJournal.entryAt), exited = false, reviewed = false;
      for (const entry of events.slice(1)) {
        if (reviewed) throw new Error('Exit Reviewは最後に1回だけ記載してください。');
        if (entry.type === BULK_TRADE_IMPORT_FORMAT.reviewType) reviewed = true;
        else {
          if (exited) throw new Error('Final Exitの後に約定を登録できません。');
          const time = tradeEventTimeKey(entry.event.datetime);
          if (time < latest) throw new Error('Event ' + entry.key + ': 約定日時が逆順です。');
          latest = time;
          trade = withTradeEvent(trade, { ...entry.event, rawTextFormat: 'bulk-v1' });
          entry.persistedId = trade.events.at(-1).id;
          const state = getResolvedTradeState(trade);
          if (!state.isValid) throw new Error('Event ' + entry.key + ': ' + state.issues.map(issue => issue.code).join('、'));
          if (entry.type !== 'Final Exit' && state.remainingQuantity === 0) throw new Error('全決済にはFinal Exitを使ってください。');
          exited = entry.type === 'Final Exit';
        }
        if (Object.keys(entry.exitUpdate).length) {
          const previous = trade.exitUpdate;
          trade.exitUpdate = { review: '', reason: '', memo: '', ...previous, ...entry.exitUpdate };
          if (entry.exitUpdate.analysis) trade.exitUpdate.analysis = { ...previous?.analysis, ...entry.exitUpdate.analysis };
          validateExitUpdate(trade.exitUpdate);
        }
      }
      drafts.push({ key: block.key, trade, events, state: getResolvedTradeState(trade) });
    } catch (error) { errors.push('Trade ' + block.key + ': ' + error.message); }
  }
  return { drafts, errors, metadata, warnings, conflicts };
}

function bulkTradeEntryKey(trade, baseAsset = true) {
  const entry = (Array.isArray(trade.events) && trade.events.find(event => event?.type === 'Entry')) || getLegacyEntryBaseline(trade);
  if (!entry || !validTradeEventDateTime(entry.datetime)) return null;
  return JSON.stringify([baseAsset ? tradeSymbolKey(trade) : normalizeEnteredSymbol(trade.symbol), trade.cryptoJournal?.direction?.toLowerCase() ?? trade.side,
    tradeEventTimeKey(entry.datetime), entry.price, entry.quantity]);
}

function bulkTradeDuplicateCandidates(drafts, existing) {
  const keys = new Map();
  for (const draft of drafts) {
    const key = bulkTradeEntryKey(draft.trade);
    if (!keys.has(key)) keys.set(key, []);
    keys.get(key).push(draft);
  }
  const matches = new Map();
  const signature = trade => JSON.stringify((Array.isArray(trade.events) ? trade.events : []).filter(e => e && e.type !== 'Entry')
    .map(e => [e.type, validTradeEventDateTime(e.datetime) ? tradeEventTimeKey(e.datetime) : null, e.price, e.quantity, e.fee, e.realizedPnl]));
  const match = (draft, trade, label) => {
    if (!matches.has(draft.key)) matches.set(draft.key, []);
    matches.get(draft.key).push({ id: trade.id, label, exact: signature(draft.trade) === signature(trade), revision: signature(trade) });
  };
  for (const trade of existing) for (const draft of keys.get(bulkTradeEntryKey(trade)) ?? []) {
    match(draft, trade, entryDuplicateDescription(trade));
  }
  for (const group of keys.values()) for (const draft of group) for (const other of group) {
    if (other !== draft) match(draft, other.trade, 'Trade ' + other.key);
  }
  return matches;
}

function entryDuplicateDescription(trade) {
  const entry = trade.events?.find(event => event.type === 'Entry') || getLegacyEntryBaseline(trade);
  const state = getResolvedTradeState(trade);
  return [trade.symbol, trade.cryptoJournal?.direction ?? trade.side, entry?.datetime,
    entry?.price !== undefined ? '価格 ' + formatFinancialNumber(entry.price) : '',
    entry?.quantity !== undefined ? '数量 ' + formatFinancialNumber(entry.quantity) : '',
    state.status, (trade.events?.length ?? 0) + ' 更新'].filter(Boolean).join(' · ');
}

async function addJournalTradeWithDuplicateCheck(trade) {
  const key = bulkTradeEntryKey(trade);
  const candidates = (await dbGetAll('trades')).filter(existing => bulkTradeEntryKey(existing) === key);
  const approved = new Map(candidates.map(existing => [existing.id, updateImportRevision(existing)]));
  if (candidates.length && !confirm('初回約定が一致するTradeがあります。独立した取引として登録しますか？\n\n' +
      candidates.map(entryDuplicateDescription).join('\n'))) return false;
  const db = await _openTjDb();
  await new Promise((resolve, reject) => {
    const tx = db.transaction('trades', 'readwrite');
    const store = tx.objectStore('trades');
    let failure;
    tx.oncomplete = resolve;
    tx.onabort = () => reject(failure || tx.error || new Error('登録できませんでした。'));
    const cursor = store.openCursor();
    cursor.onsuccess = () => {
      try {
        const row = cursor.result;
        if (!row) { store.add(trade); return; }
        const existing = row.value;
        if (bulkTradeEntryKey(existing) === key && approved.get(existing.id) !== updateImportRevision(existing)) {
          throw new Error('重複候補が変更されました。現在の候補を確認してから保存してください。');
        }
        row.continue();
      } catch (error) { failure = error; tx.abort(); }
    };
  });
  bulkTradeChannel?.postMessage([trade.id]);
  return true;
}

async function bulkImportDigest(bytes) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), byte => byte.toString(16).padStart(2, '0')).join('');
}

function bulkImportReceiptForText(text) {
  return bulkImportDigest(new TextEncoder().encode(text.replace(/\r\n/g, '\n').trimEnd()));
}

// Only committed batch insertions are broadcast. Each tab reads the records from IndexedDB.
const bulkTradeChannel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('ltj-bulk-trades') : null;
if (bulkTradeChannel) bulkTradeChannel.onmessage = async ({ data }) => {
  if (!Array.isArray(data) || !data.every(id => typeof id === 'string')) return;
  try {
    const known = new Set(load().map(trade => trade.id));
    const missing = [...new Set(data)].filter(id => !known.has(id));
    const trades = await Promise.all(missing.map(id => dbGet('trades', id)));
    const current = new Set(load().map(trade => trade.id));
    const additions = trades.filter(trade => trade && !current.has(trade.id));
    if (!additions.length) return;
    _trades = [...load(), ...additions];
    if (eventEditDraft || hasTradeEditorNavigation()) {
      renderStats();
      renderCalendar();
      if (state.view === 'trades') renderTrades();
    } else refreshTradeManagementViews();
  } catch (error) { console.error('Could not refresh bulk trades', error); }
};

async function saveBulkTradeImport({ drafts, trades, text, duplicates }) {
  if (!drafts.length || trades.length !== drafts.length) throw new Error('有効なプレビューを確認してください。');
  const receipt = await bulkImportReceiptForText(text);
  for (const trade of trades) {
    validateScreenshots(trade.screenshots);
    validateTradeEvents(trade.events);
  }
  const db = await _openTjDb();
  await new Promise((resolve, reject) => {
    const tx = db.transaction('trades', 'readwrite'), store = tx.objectStore('trades');
    let problem;
    tx.oncomplete = resolve;
    tx.onabort = () => reject(problem || tx.error || new Error('一括保存に失敗しました。'));
    // Read and add in one serialized transaction, including concurrent tabs.
    const existing = [], candidateKeys = new Set(drafts.map(draft => bulkTradeEntryKey(draft.trade)));
    const cursor = store.openCursor();
    cursor.onsuccess = () => {
      try {
        const row = cursor.result;
        if (row) {
          const trade = row.value;
          if (trade.bulkImportReceipt === receipt) throw new Error('同じ一括Importテキストは登録済みです。');
          if (candidateKeys.has(bulkTradeEntryKey(trade))) existing.push(trade);
          row.continue();
          return;
        }
        const current = bulkTradeDuplicateCandidates(drafts, existing);
        for (const [key, matches] of current) {
          if (matches.some(match => !duplicates.get(key)?.some(old => old.id === match.id && old.exact === match.exact && old.revision === match.revision))) {
            throw new Error('プレビュー後に重複候補が変わりました。再解析してください。');
          }
        }
        for (const trade of trades) store.add({ ...trade, bulkImportReceipt: receipt });
      } catch (error) { problem = error; tx.abort(); }
    };
  });
  _trades = [...load(), ...trades.map(trade => ({ ...trade, bulkImportReceipt: receipt }))];
  bulkTradeChannel?.postMessage(trades.map(trade => trade.id));
}
