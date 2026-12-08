let analysisEntryDatetime = null;
/* Local, deterministic parsing of manually copied ChatGPT text. No network/clipboard API. */
let analysisFormGeneration = 0;
let analysisApplied = false;
let analysisPasteTicket = 0;
const analysisEditedFields = new Set();
function analysisImportMarkup() {
  return `<div id="analysis-import" hidden aria-hidden="true">
    <textarea id="crypto-analysis-text" hidden></textarea>
    <button type="button" id="analysis-apply" hidden>Entry解析（内部互換）</button><p id="analysis-status"></p>
  </div>`;
}
// Only an explicit, unambiguous type switches the workflow. Untyped text stays legacy Entry.
function classifyChatgptText(text, { indentedContinuation = false } = {}) {
  const types = [];
  for (const line of text.split(/\r?\n/)) {
    if (indentedContinuation && line.startsWith('  ')) continue;
    const match = line.trim().replace(/^[-*•]\s+/, '').replace(/^\d+[.)]\s+/, '').match(/^([^:：]{1,80})[:：]\s*(.*)$/);
    if (match && entryImportKey(match[1]) === 'type') types.push(match[2].replace(/[*`]/g, '').trim());
  }
  if (!types.length) return { kind: 'entry', explicit: false };
  if (types.length !== 1) return { kind: 'invalid', explicit: true, reason: 'duplicate-type' };
  const type = tradeImportType(types[0]);
  if (type === 'New Entry') return { kind: 'entry', explicit: true };
  if (type) return { kind: 'update', explicit: true, type };
  return { kind: 'invalid', explicit: true, reason: 'invalid-type' };
}
function normalizeAnalysisKey(key) {
  return key.normalize('NFKC').toLowerCase().replace(/[\s_\-/／・&＆().（）*`]/g, '');
}
const ENTRY_IMPORT_FIELDS = TRADE_IMPORT_FORMAT_SPEC['New Entry'];
const ENTRY_IMPORT_KEYS = new Map(ENTRY_IMPORT_FIELDS.map(([label, key]) => [normalizeAnalysisKey(label), key]));
const ANALYSIS_ALIASES = new Map();
for (const [key, aliases] of Object.entries({
  symbol: ['通貨', 'symbol', 'ticker', 'asset', 'coin'],
  direction: ['売買方向', '取引方向', 'Long/Short', 'direction', 'side'],
  entryAt: ['エントリー時間', 'entry datetime', 'entry date', 'entry time', 'entryAt'],
  exitAt: ['決済日時', '決済時間', 'exit datetime', 'exit time', 'exitAt'],
  entryPrice: ['entry price', 'entry'],
  stopLossPrice: ['損切り', '損切り価格', 'stop loss', 'stop loss price'],
  takeProfitPrice: ['利確', '利確価格', 'take profit', 'take profit price'],
  positionSize: ['数量', 'size', 'position size', 'quantity', 'qty'],
  realizedPnl: ['実現損益', '損益', 'PnL', 'P&L', 'realized pnl', 'realised pnl'],
  result: ['結果', '勝敗', 'result', 'outcome', 'Win/Loss/BE'],
  strategy: ['戦略タグ', 'strategy', 'strategy tag'],
  keyLevelZone: ['Key Level', 'Zone'],
  volume: ['出来高'],
  invalidation: ['Invalidation'],
  cvd: ['CVD', 'cumulative volume delta'], oi: ['open interest', '建玉'],
  fundingRate: ['Funding', 'FR', 'ファンディング', '資金調達率'],
  footprint: ['フットプリント'],
  imbalance: ['Imbalance', 'Stacked Imbalance', 'インバランス'],
  orderBook: ['Heatmap', 'Order Book', 'Order Book Heatmap', '板', 'ヒートマップ'],
  marketProfile: ['TPO', 'Market Profile', 'マーケットプロファイル'],
  entryReason: ['根拠', 'entry reason', 'rationale', 'reason'],
  review: ['反省', 'review', 'reflection'],
})) for (const alias of aliases) ANALYSIS_ALIASES.set(normalizeAnalysisKey(alias), key);
ANALYSIS_ALIASES.set(normalizeAnalysisKey('Update Type'), 'type');
for (const alias of ['Fee', 'Fees', 'Commission']) ANALYSIS_ALIASES.set(normalizeAnalysisKey(alias), 'entryFee');
function entryImportKey(label) {
  const key = normalizeAnalysisKey(label);
  return ENTRY_IMPORT_KEYS.get(key) ?? ANALYSIS_ALIASES.get(key);
}
function analysisNumber(raw) {
  const value = raw.normalize('NFKC').trim().replace(/−/g, '-');
  const match = value.match(/^(?:[$¥]\s*)?([+-]?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?)(?:\s*(?:USDT|USDC|USD|JPY|BTC|ETH|SOL|枚))?$/i);
  if (!match) return undefined;
  const n = Number(match[1].replace(/,/g, ''));
  return Number.isFinite(n) ? n : undefined;
}
function analysisDate(raw) {
  const value = raw.normalize('NFKC').trim();
  const match = value.match(/^(\d{4})(?:[-/.]|年)(\d{1,2})(?:[-/.]|月)(\d{1,2})日?[T\s]+(\d{1,2})(?::|時)(\d{2})分?(?::(\d{2})|([0-5]\d)秒)?$/);
  if (!match) return undefined; // No guessed dates or silent timezone conversion.
  const [, year, month, day, hour, minute, colonSecond, japaneseSecond] = match;
  const second=colonSecond??japaneseSecond;
  const date = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}T${hour.padStart(2, '0')}:${minute}${second===undefined?'':':'+second}`;
  return validCryptoDateTime(date) ? date : undefined;
}
function parseAnalysisText(text, { registration = false, indentedContinuation = false } = {}) {
  const fields = {}, warnings = [], unknown = [], errors = [];
  const classification = classifyChatgptText(text, { indentedContinuation });
  if (classification.kind !== 'entry') return { fields, warnings: [classification.kind === 'update' ? '更新テキストは既存取引のUpdate Import欄へ貼り付けてください。' : '更新種別が不明または重複しています。'], unknown, errors, classification };
  let current = null;
  const blocks = [];
  for (const line of text.split(/\r?\n/)) {
    if (indentedContinuation && line.startsWith('  ') && current) { current.value += '\n' + line.slice(2); continue; }
    const cleaned = line.trim().replace(/^[-*•]\s+/, '').replace(/^\d+[.)]\s+/, '');
    const match = cleaned.match(/^([^:：]{1,80})[:：]\s*(.*)$/);
    if (match) {
      const label = match[1].replace(/[*`]/g, '').trim();
      if (normalizeAnalysisKey(label) === normalizeAnalysisKey('Gross P&L')) {
        errors.push('Gross P&Lは決済Eventで指定してください。');
        current = null;
        continue;
      }
      const key = entryImportKey(label);
      if (key === 'type') { current = null; continue; }
      current = key ? { key, label, value: match[2].replace(/^\*\*\s*/, '') } : null;
      if (current) blocks.push(current); else unknown.push(label);
    } else if (current && !/^```/.test(cleaned)) current.value += '\n' + line;
  }
  for (const { key, label, value: body } of blocks) {
    const value = body.trim();
    if (key === 'entryFee') {
      const fee = /^null$/i.test(value) ? null : parseTradeMoney(value);
      if (!validOptionalTradeFee(fee) || fee === undefined) errors.push(`${label}（有限の数値を入力してください）`);
      else if (Object.hasOwn(fields, key)) errors.push(`${label}（重複）`);
      else fields[key] = fee;
      continue;
    }
    if (!value) { warnings.push(`${label}（空欄）`); continue; }
    let parsed = value;
    if (['entryPrice', 'stopLossPrice', 'takeProfitPrice', 'positionSize', 'realizedPnl'].includes(key)) {
      parsed = key === 'realizedPnl' ? parseTradeMoney(value) : analysisNumber(value);
      if (parsed !== undefined && key !== 'realizedPnl' && parsed <= 0) parsed = undefined;
    } else if (['entryAt', 'exitAt'].includes(key)) parsed = analysisDate(value);
    else if (key === 'direction') {
      parsed = ({ long: 'Long', buy: 'Long', 'ロング': 'Long', '買い': 'Long', short: 'Short', sell: 'Short', 'ショート': 'Short', '売り': 'Short' })[normalizeAnalysisKey(value)];
    } else if (key === 'result') {
      parsed = ({ win: 'Win', '勝ち': 'Win', '勝利': 'Win', loss: 'Loss', lose: 'Loss', '負け': 'Loss', be: 'BE', breakeven: 'BE', '建値': 'BE', '引き分け': 'BE' })[normalizeAnalysisKey(value)];
    } else if (key === 'symbol') {
      parsed = ({ bitcoin: 'BTC', 'ビットコイン': 'BTC', ethereum: 'ETH', 'イーサリアム': 'ETH', solana: 'SOL', 'ソラナ': 'SOL' })[normalizeAnalysisKey(value)] || normalizeEnteredSymbol(value.replace(/^[$#]/, ''));
      if (!/^[A-Z0-9][A-Z0-9/_.:-]{0,39}$/.test(parsed)) parsed = undefined;
    } else if (key === 'strategy') {
      parsed = ({ breakout: 'Breakout', 'ブレイクアウト': 'Breakout', sfp: 'SFP', swingfailurepattern: 'SFP',
        absorption: 'Absorption', '吸収': 'Absorption', pullback: 'Pullback', '押し目': 'Pullback', '戻り売り': 'Pullback' })[normalizeAnalysisKey(value)] || value;
    }
    if (parsed === undefined) {
      const messages = registration || key === 'realizedPnl' ? errors : warnings;
      messages.push(`${label}（形式または値を確認してください）`);
      continue;
    }
    if (Object.hasOwn(fields, key)) warnings.push(`${label}（重複・後の有効な値を採用）`);
    fields[key] = parsed;
  }
  if (registration) {
    if (fields.entryAt && fields.exitAt && cryptoDateTimeKey(fields.exitAt) < cryptoDateTimeKey(fields.entryAt)) {
      errors.push('決済日時はエントリー日時以降にしてください。');
    }
    const missing = missingTradeImportFields(ENTRY_IMPORT_FIELDS, { ...fields, type: classification.explicit ? 'New Entry' : null });
    if (missing.length) errors.push('必須項目が不足、または無効です: ' + missing.join('、'));
  }
  return { fields, warnings, unknown, errors, classification };
}
function analysisOperations(fields) {
  const ops = [];
  const input = (id, value) => ops.push({ key: id, value: String(value ?? ''), old: document.getElementById(id).value, set: () => { document.getElementById(id).value = value ?? ''; } });
  const choice = (name, value) => ops.push({ key: name, value, old: selectedCryptoChoice(name), set: () => selectCryptoChoice(name, value) });
  if (fields.symbol !== undefined) {
    const known = ['BTC', 'ETH', 'SOL'].includes(fields.symbol);
    choice('crypto-asset', known ? fields.symbol : 'その他');
    if (!known) input('crypto-symbol-other', fields.symbol);
  }
  if (fields.direction !== undefined) choice('crypto-direction', fields.direction);
  const ids = { entryAt: 'crypto-entry-at', exitAt: 'crypto-exit-at', entryPrice: 'crypto-entry-price', stopLossPrice: 'crypto-sl',
    takeProfitPrice: 'crypto-tp', positionSize: 'crypto-size', entryFee: 'crypto-entry-fee', realizedPnl: 'crypto-pnl', entryReason: 'crypto-reason', review: 'crypto-review' };
  for (const [key, id] of Object.entries(ids)) if (fields[key] !== undefined) input(id, fields[key]);
  if (fields.result !== undefined) choice('crypto-result', fields.result);
  if (fields.strategy !== undefined) {
    const known = CRYPTO_STRATEGIES.includes(fields.strategy) && fields.strategy !== 'その他';
    choice('crypto-strategy', known ? fields.strategy : 'その他');
    if (!known) input('crypto-strategy-other', fields.strategy);
  }
  for (const [key] of CRYPTO_FLOW_FIELDS) if (fields[key] !== undefined) input('crypto-flow-' + key, fields[key]);
  for (const [key] of ENTRY_ANALYSIS_FIELDS) if (fields[key] !== undefined) input('crypto-analysis-' + key, fields[key]);
  return ops;
}
function applyAnalysisText(options = {}) {
  if (!cryptoFormActive || cryptoSaving) return;
  const text = document.getElementById('crypto-analysis-text').value;
  const parsed = parseAnalysisText(text);
  const { fields } = parsed;
  if (parsed.errors.length) {
    document.getElementById('analysis-status').textContent = parsed.errors.length + '件のエラー\n' + parsed.errors.join('\n');
    return;
  }
  if (parsed.classification.kind !== 'entry' || (editingId && parsed.classification.explicit)) {
    document.getElementById('analysis-status').textContent = parsed.classification.kind === 'entry' ? 'New Entryは新規取引画面で登録してください。既存取引には反映しません。' : parsed.warnings.join('\n');
    return;
  }
  // Do not introduce an invalid entry/exit pair into the existing form.
  const entry = fields.entryAt ?? document.getElementById('crypto-entry-at').value;
  const exit = fields.exitAt ?? document.getElementById('crypto-exit-at').value;
  if (entry && exit && cryptoDateTimeKey(exit) < cryptoDateTimeKey(entry)) {
    for (const key of ['entryAt', 'exitAt']) {
      if (fields[key] !== undefined) {
        delete fields[key];
        parsed.warnings.push(`${key === 'entryAt' ? 'エントリー日時' : '決済日時'}（前後関係を確認）`);
      }
    }
  }
  const operations = analysisOperations(fields);
  const conflicts = operations.filter(op => op.old !== '' && op.old !== op.value && (editingId || analysisApplied || analysisEditedFields.has(op.key)));
  if (conflicts.length && options.confirmOverwrite !== false && !confirm('解析結果で入力済みの項目を上書きしますか？認識した項目だけを反映します。元の解析テキストは残ります。')) {
    document.getElementById('analysis-status').textContent = '反映をキャンセルしました。各項目は変更していません。原文は保存対象に残ります。';
    return;
  }
  for (const op of operations) op.set();
  if(fields.entryAt!==undefined){analysisEntryDatetime=fields.entryAt;analysisEditedFields.delete('crypto-entry-at');}
  if (fields.result !== undefined) cryptoResultManual = true; // Never derive/alter PnL from a qualitative outcome.
  updateCryptoChoices();
  analysisApplied = true;
  const messages = [`${Object.keys(fields).length}項目を反映しました。保存前に内容を確認してください。`];
  if (parsed.warnings.length) messages.push('未反映・注意: ' + parsed.warnings.join('、'));
  if (parsed.unknown.length) messages.push('不明な項目（原文に保持）: ' + parsed.unknown.join('、'));
  if (!operations.length) messages.push('反映できる項目がありません。原文は保存できます。必須項目は手動で入力してください。');
  document.getElementById('analysis-status').textContent = messages.join('\n');
}
function initAnalysisImport(root) {
  document.getElementById('analysis-apply').addEventListener('click', applyAnalysisText);
  root.addEventListener('input', event => {
    if (event.target.id === 'crypto-analysis-text') return;
    analysisEditedFields.add(event.target.name || event.target.id);
  });
  root.addEventListener('change', event => { analysisEditedFields.add(event.target.name || event.target.id); });
  const textarea = document.getElementById('crypto-analysis-text');
  const afterPaste = () => {
    const generation = analysisFormGeneration, ticket = ++analysisPasteTicket;
    setTimeout(() => {
      if (ticket === analysisPasteTicket && generation === analysisFormGeneration && document.getElementById('day-overlay').classList.contains('open') && document.getElementById('trade-form').style.display === 'block') applyAnalysisText();
    }, 0);
  };
  textarea.addEventListener('paste', afterPaste);
  textarea.addEventListener('input', event => { if (event.inputType === 'insertFromPaste') afterPaste(); });
}
function resetAnalysisImport(text = '') {
  analysisEntryDatetime = null;
  analysisFormGeneration++;
  analysisApplied = false;
  analysisEditedFields.clear();
  document.getElementById('crypto-analysis-text').value = text;
  document.getElementById('analysis-status').textContent = '';
}
