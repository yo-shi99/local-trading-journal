// Separate from New Entry analysis: no field guessing, writes, or network access.
function updateImportKey(value) { return value.normalize('NFKC').toLowerCase().replace(/[\s_\-/／&＆*`]/g, ''); }
const UPDATE_IMPORT_ALIASES = new Map();
for (const [key, names] of Object.entries({
  type: ['Update Type'],
  result: ['結果'],
  datetime: ['約定日時', 'Entry日時', 'Exit日時'],
  price: ['約定価格', 'エントリー価格', 'Entry価格', 'TP価格', 'SL価格'],
  quantity: ['Entry数量', 'ポジションサイズ', 'Qty', 'Size'],
  realizedPnl: FORMER_GROSS_PNL_LABELS,
  fee: ['Fee', 'Fees', 'Commission'],
  reason: ['Entry理由', '利確理由', '損切り理由'],
  memo: ['コメント'],
  exitFundingRate: ['Exit時Funding'],
  exitOrderBookHeatmap: ['Exit時Heatmap'],
})) for (const name of names) UPDATE_IMPORT_ALIASES.set(updateImportKey(name), key);

const UPDATE_IMPORT_FIELDS = Object.entries(TRADE_IMPORT_FORMAT_SPEC).filter(([type]) => type !== 'New Entry');
const UPDATE_IMPORT_KEYS = new Map(UPDATE_IMPORT_FIELDS.flatMap(([, fields]) =>
  fields.map(([label, key]) => [updateImportKey(label), key])));
function updateImportFieldKey(label) {
  const key = updateImportKey(label);
  return UPDATE_IMPORT_KEYS.get(key) ?? UPDATE_IMPORT_ALIASES.get(key);
}

function updateImportNumber(raw) {
  const text = raw.normalize('NFKC').trim().replace(/−/g, '-');
  const match = text.match(/^(?:[$¥]\s*)?([+-]?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?)(?:\s*([A-Za-z][A-Za-z0-9]{0,15}|枚|%))?$/i);
  if (!match) return undefined;
  const number = Number(match[1].replace(/,/g, ''));
  return Number.isFinite(number) ? { number, unit: match[2] || '' } : undefined;
}
function updateImportDatetime(raw) {
  const match = raw.normalize('NFKC').trim().match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})[T\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!match) return undefined;
  const [, y, m, d, h, minute, second] = match;
  const result = `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}T${h.padStart(2, '0')}:${minute}${second === undefined ? '' : ':' + second}`;
  return validTradeEventDateTime(result) ? result : undefined;
}

function parseUpdateImportText(rawText, { editing = false, indentedContinuation = false } = {}) {
  const fields = {}, units = {}, errors = [], warnings = [], unknown = [], blocks = [];
  let current = null;
  for (const line of rawText.split(/\r?\n/)) {
    if (indentedContinuation && line.startsWith('  ') && current) { current.value += '\n' + line.slice(2); continue; }
    const clean = line.trim().replace(/^[-*•]\s+/, '').replace(/^\d+[.)]\s+/, '');
    if (/^```/.test(clean)) continue;
    const match = clean.match(/^([^:：]{1,80})[:：]\s*(.*)$/);
    if (match) {
      const label = match[1].replace(/[*`]/g, '').trim(), key = updateImportFieldKey(label);
      current = { key, label, value: match[2].replace(/^\*\*\s*/, '') };
      blocks.push(current);
    } else if (current) current.value += '\n' + line;
  }
  const typeBlocks = blocks.filter(block => block.key === 'type');
  const type = typeBlocks.length === 1 ? tradeImportType(typeBlocks[0].value) : undefined;
  const format = TRADE_IMPORT_FORMAT_SPEC[type !== 'New Entry' && type ? type : 'Add Entry'];
  const summaryInput = type === 'Final Summary';
  const feeAllowed = Boolean(type) && type !== 'New Entry' && format.some(([, key]) => key === 'fee');
  const seen = new Set();
  for (const block of blocks) {
    const { key, label } = block, value = block.value.trim();
    if (!key || (key==='fee'&&!feeAllowed)) { unknown.push({ label, value }); continue; }
    if (key === 'realizedPnl') {
      const name = updateImportKey(label);
      if (type === 'Add Entry' && name === updateImportKey('Gross P&L')) {
        errors.push('Gross P&Lは決済Eventで指定してください。');
        continue;
      }
      if (summaryInput && name === updateImportKey('Gross P&L') ||
          !summaryInput && name === updateImportKey('登録損益（Gross・Net不明）')) {
        errors.push(summaryInput ? 'Final Summaryには登録損益（Gross・Net不明）を指定してください。' : '決済EventにはGross P&Lを指定してください。');
        continue;
      }
    }
    if (seen.has(key)) { errors.push(`${label}: 同じ項目が複数あります。1つにしてください。`); continue; }
    seen.add(key);
    let parsed = value;
    if (key === 'type') parsed = type === 'New Entry' ? undefined : type;
    else if (key === 'datetime') parsed = updateImportDatetime(value);
    else if (['price', 'quantity', 'realizedPnl','fee'].includes(key)) {
      if (summaryInput && key === 'price' && value === '') parsed = null;
      else if (['realizedPnl','fee'].includes(key)) {
        parsed = /^null$/i.test(value) ? null : parseTradeMoney(value);
      } else {
        const numeric = updateImportNumber(value);
        parsed = numeric && numeric.unit !== '%' ? numeric.number : undefined;
        if (numeric) units[key] = numeric.unit;
        if (!(parsed > 0)) parsed = undefined;
      }
    } else if (key === 'result' && !value && !summaryInput) continue;
    else if (key === 'result') parsed = ({ win: 'Win', loss: 'Loss', be: 'BE', '勝ち': 'Win', '負け': 'Loss', '建値': 'BE' })[updateImportKey(value)];
    if (key === 'type' && tradeImportType(value) === 'New Entry') errors.push('New Entryは新規取引画面へ貼り付けてください。既存取引へは適用できません。');
    if (parsed === undefined) errors.push(`${label}: 形式または値を確認してください。`);
    else fields[key] = parsed;
  }
  const executionKeys = ['datetime', 'price', 'quantity'];
  for (const [label, key, required] of format) {
    if (required && fields[key] == null && !(editing && !summaryInput && ['fee', 'realizedPnl'].includes(key))) {
      errors.push(`${executionKeys.includes(key) ? key + '（' + label + '）' : label}が不足、または無効です。`);
    }
  }
  if (summaryInput && !Number.isFinite(fields.realizedPnl)) errors.push('Final Summaryでは登録損益の値が必須です（0は有効）。');
  if (summaryInput && fields.quantity !== undefined) warnings.push('Final Summaryの数量は原文にだけ保持し、残数量や決済数量の履歴を推測しません。');
  const event = { type: fields.type, datetime: fields.datetime, price: fields.price, quantity: fields.quantity,
    realizedPnl: type === 'Add Entry' ? null : fields.realizedPnl ?? null, reason: fields.reason || '',
    memo: [fields.memo, fields.review].filter(value => value !== undefined && value !== '').join('\n'), rawText };
  if(Object.hasOwn(fields,'fee'))event.fee=fields.fee;
  const exitUpdate = {};
  if (['Final Exit', 'Final Summary'].includes(fields.type)) for (const key of ['review', 'reason', 'memo']) {
    if (Object.hasOwn(fields, key)) exitUpdate[key] = fields[key];
  }
  const analysis = Object.fromEntries(EXIT_ANALYSIS_FIELDS.filter(([key]) => Object.hasOwn(fields, key)).map(([key]) => [key, fields[key]]));
  if (Object.keys(analysis).length) {
    if (['Final Exit', 'Final Summary'].includes(fields.type)) exitUpdate.analysis = analysis;
    else warnings.push('Exit分析は原文に保持します。分析の反映はFinal Exitのみです。');
  }
  if (type !== 'Add Entry' && event.realizedPnl === null) warnings.push('Gross P&Lは未記録（null）で保存します。');
  if (fields.result && !summaryInput) warnings.push('旧形式の結果は原文に保持します。');
  const summary = summaryInput ? { datetime: fields.datetime, price: fields.price ?? null, realizedPnl: fields.realizedPnl, result: fields.result, rawText } : null;
  return { event, summary, exitUpdate, fields, units, errors, warnings, unknown };
}

function updateImportRevision(trade) {
  return JSON.stringify({ id: trade.id, symbol: trade.symbol, type: trade.type, date: trade.date, side: trade.side,
    cryptoJournal: trade.cryptoJournal, legs: trade.legs, entryPrice: trade.entryPrice, quantity: trade.quantity,
    notes:trade.notes,tags:trade.tags,mistakes:trade.mistakes,rules:trade.rules,
    events: trade.events, exitUpdate: trade.exitUpdate, historyMode: trade.historyMode, finalSummary: trade.finalSummary,
    legacyEntryFee: trade.legacyEntryFee,
    screenshots: trade.screenshots?.map(({ blob, dataUrl, ...metadata }) => metadata) });
}

function previewUpdateImport(trade, rawText) {
  const parsed = parseUpdateImportText(rawText), errors = [...parsed.errors];
  const before = getResolvedTradeState(trade);
  if (trade.historyMode === 'summary') errors.push('Summaryでクローズ済みです。更新の二重登録はできません。');
  if (parsed.summary) {
    try { validateTradeEvents(trade.events); } catch (error) { errors.push(error.message); }
    const storedEvents = Array.isArray(trade.events) ? trade.events : [];
    const baselineTime = storedEvents.some(e => e.type === 'Entry') ? null : getLegacyEntryBaseline(trade)?.datetime;
    const times = [baselineTime, ...storedEvents.map(e => e.datetime)].filter(Boolean);
    if (parsed.summary.datetime && times.some(time => tradeEventTimeKey(time) > tradeEventTimeKey(parsed.summary.datetime))) errors.push('決済日時は保存済みのEntry・売買イベント以降にしてください。');
    const candidate = { ...trade, historyMode: 'summary', finalSummary: parsed.summary };
    if (!errors.length) { try { validateTradeSummary(candidate); } catch (error) { errors.push(error.message); } }
    const after = errors.length ? null : getResolvedTradeState(candidate);
    const warnings = [...parsed.warnings, 'Summaryとしてクローズします。途中イベントは作らず、既存履歴を保持したまま集計はこの最終損益へ切り替わります。'];
    return { ...parsed, errors, warnings, before, after, revision: updateImportRevision(trade), tradeId: trade.id };
  }
  let after = null;
  if (!before.isValid) errors.push('現在の取引状態がInvalidです。既存履歴を確認してください。');
  if (!errors.length) {
    const e = parsed.event;
    const duplicate = (trade.events || []).some(old => old.type === e.type && tradeEventTimeKey(old.datetime) === tradeEventTimeKey(e.datetime) && old.price === e.price && old.quantity === e.quantity);
    if (duplicate) errors.push('同じtype・datetime・price・quantityのeventが登録済みです。重複追加はできません。');
    let id = '__update_import_preview__'; while (trade.events?.some(old => old.id === id)) id += '_';
    const candidate = withTradeEvent(trade, { ...e, id });
    after = getResolvedTradeState(candidate);
    if (!after.isValid) errors.push(...after.issues.map(issue => `反映後: ${issue.code}`));
    const epsilon = Math.max(before.epsilon || 0, after.epsilon || 0);
    if (e.type !== 'Add Entry' && e.quantity - before.remainingQuantity > epsilon) errors.push('数量が現在残数量を超えています。補正せず保存を停止します。');
    if (e.type === 'Final Exit' && Math.abs(e.quantity - before.remainingQuantity) > epsilon) errors.push('Final Exit数量が現在残数量と一致しません。補正せず保存を停止します。');
    const expectedRemaining = before.remainingQuantity + (e.type === 'Add Entry' ? e.quantity : -e.quantity);
    if (Math.abs(after.remainingQuantity - expectedRemaining) > epsilon) errors.push('従来の決済情報とevents基準が一致しません。履歴を確認してください。');
  }
  return { ...parsed, errors: [...new Set(errors)], before, after, revision: updateImportRevision(trade), tradeId: trade.id };
}

async function commitUpdateImport({ tradeId, rawText, expectedRevision, images = [] }) {
  if (typeof rawText !== 'string' || !rawText.trim() || typeof expectedRevision !== 'string') throw new Error('解析プレビューを確認してから保存してください。');
  const parsed = parseUpdateImportText(rawText);
  if (parsed.errors.length) throw new Error(parsed.errors.join('\n'));
  if (parsed.summary) return commitFinalSummary({ tradeId, rawText, expectedRevision, images: images.map(image => ({...image, importImageRefs:[{type:"Final Summary"}]})) });
  return appendTradeEvent(tradeId, parsed.event, {
    images,
    referenceImages: true,
    exitUpdate: Object.keys(parsed.exitUpdate).length ? parsed.exitUpdate : undefined,
    beforeAppend: current => {
      const preview = previewUpdateImport(current, rawText);
      if (preview.errors.length) throw new Error(preview.errors.join('\n'));
      if (updateImportRevision(current) !== expectedRevision) throw new Error('プレビュー後に対象取引が変更されました。再解析して確認してください。');
    },
  });
}

async function commitFinalSummary({ tradeId, rawText, expectedRevision, images }) {
  const additions = screenshotsAsBlobs(images);
  validateScreenshots(additions);
  const db = await _openTjDb();
  const saved = await new Promise((resolve, reject) => {
    const tx = db.transaction('trades', 'readwrite');
    let updated;
    _tjWriteComplete(tx, () => resolve(updated), reject);
    const store = tx.objectStore('trades'), request = store.get(tradeId);
    request.onsuccess = () => {
      try {
        if (!request.result) throw new Error('対象取引が見つかりません。');
        const preview = previewUpdateImport(request.result, rawText);
        if (preview.errors.length) throw new Error(preview.errors.join('\n'));
        if (preview.revision !== expectedRevision) throw new Error('対象取引が変更されました。再解析してください。');
        updated = { ...request.result, historyMode: 'summary', finalSummary: preview.summary };
        if (Object.keys(preview.exitUpdate).length) {
          updated.exitUpdate = { review: '', reason: '', memo: '', ...updated.exitUpdate, ...preview.exitUpdate };
          if (preview.exitUpdate.analysis) updated.exitUpdate.analysis = { ...request.result.exitUpdate?.analysis, ...preview.exitUpdate.analysis };
          validateExitUpdate(updated.exitUpdate);
        }
        if (additions.length) updated.screenshots = [...(updated.screenshots || []), ...additions];
        validateScreenshots(updated.screenshots);
        validateTradeSummary(updated);
      } catch (error) { reject(error); return; }
      try { store.put(updated); } catch (error) { tx.abort(); reject(error); }
    };
  });
  _trades = load().map(trade => trade.id === saved.id ? saved : trade);
  return structuredClone(saved);
}
