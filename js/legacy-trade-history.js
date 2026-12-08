const LEGACY_RESTORE_HEADER = 'Legacy Trade History Restore: 1';
const LEGACY_RESTORE_EXITS = ['Partial TP', 'Partial SL', 'Final Exit'];

function parseLegacyTradeHistory(text) {
  const trades = new Map();
  let header = false, trade, event;
  for (const [index, raw] of text.split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (!line) continue;
    try {
      if (!header) {
        if (line !== LEGACY_RESTORE_HEADER) throw new Error(`先頭に ${LEGACY_RESTORE_HEADER} が必要です。`);
        header = true;
      } else if (!trade && line.startsWith('Trade ID: ')) {
        const id = line.slice(10);
        if (trades.has(id)) throw new Error('Trade ID が重複しています。');
        trade = { id, expected: new Map(), entry: new Map(), exits: [] };
        trades.set(id, trade);
      } else if (trade && !event && line.startsWith('Event: ')) {
        const type = line.slice(7);
        if (!LEGACY_RESTORE_EXITS.includes(type)) throw new Error('決済Eventの種別が不正です。');
        event = { type, fields: new Map(), line: index + 1 };
        trade.exits.push(event);
      } else if (event && line === 'End Event') {
        if (event.fields.size !== BULK_UPDATE_FIELDS.size) throw new Error('決済Eventには日時・価格・数量・Fee・Gross P&Lが必要です。');
        event = null;
      } else if (trade && !event && line === 'End Trade') {
        if (trade.expected.size !== 2 || trade.entry.size !== 8 || !trade.exits.length) {
          throw new Error('旧決済のExpected値、Entryの4項目の変更前後、決済Eventが必要です。');
        }
        trade = null;
      } else if (trade) {
        const match = /^([^:]+): (.+)$/.exec(line);
        if (!match) throw new Error('不正な区切りです。');
        const [, label, value] = match;
        const key = event ? bulkUpdateFieldLabel(label) : label === 'Expected Legacy P&L' ? 'Expected 登録損益（Gross・Net不明）' : label;
        const oldFields = { 'Expected Exit Datetime': 'Datetime', 'Expected 登録損益（Gross・Net不明）': 'Gross P&L' };
        const entryField = /^(Expected )?Entry (Datetime|Price|Quantity|Fee)$/.exec(key);
        const group = event?.fields || (entryField ? trade.entry : trade.expected);
        const field = event ? key : entryField?.[2] ?? (Object.hasOwn(oldFields, key) ? oldFields[key] : null);
        if (!BULK_UPDATE_FIELDS.has(field) || group.has(key)) throw new Error('未知または重複したフィールドです。');
        group.set(key, parseBulkUpdateValue(field, value, !event && (!entryField || Boolean(entryField[1]))));
      } else throw new Error('Trade ID と End Trade の区切りを確認してください。');
    } catch (error) {
      throw new Error(`${index + 1}行目: ${error.message}`);
    }
  }
  if (!trades.size || trade || event) throw new Error('履歴復元のブロックが完結していません。');
  return trades;
}

function buildLegacyRestoredTrade(trade, patch, receipt) {
  if (!trade || trade.id !== patch.id) throw new Error('Trade ID が存在しません。');
  if (trade.legacyHistoryRestoration) throw new Error('このTradeは履歴復元済みです。');
  if (!isCryptoTrade(trade) || hasResolvedTradeState(trade)) throw new Error('Full HistoryやSummaryは復元対象外です。');
  const journal = trade.cryptoJournal;
  validateCryptoJournal(journal);
  const before = getResolvedTradeState(trade);
  if (!before.isValid || before.source !== 'legacy' || before.status !== 'Closed' || !validTradeEventDateTime(journal.exitAt)) {
    throw new Error('決済日時を持つ旧形式Closed Tradeのみ復元できます。');
  }
  if (journal.exitAt !== patch.expected.get('Expected Exit Datetime')) throw new Error('旧決済日時がExpectedと一致しません。');
  if ((journal.realizedPnl ?? null) !== patch.expected.get('Expected 登録損益（Gross・Net不明）')) throw new Error('旧登録損益がExpectedと一致しません。');
  const entry = bulkLegacyEntryTarget(trade);
  const changes = {};
  for (const [label, field] of BULK_UPDATE_FIELDS) {
    if (label === 'Gross P&L') continue;
    const value = (entry[field] ?? null);
    if (value !== patch.entry.get('Expected Entry ' + label)) throw new Error(`Entry ${label} がExpectedと一致しません。`);
    const next = patch.entry.get('Entry ' + label);
    if (next !== value) changes[field] = next;
  }

  const next = structuredClone(trade);
  next.legacyHistoryRestoration = {
    receipt, exitAt: journal.exitAt, realizedPnl: journal.realizedPnl,
    result: journal.result, resultMode: journal.resultMode,
  };
  // Retire the legacy close from accounting, and preserve it as audit data.
  Object.assign(next.cryptoJournal, { exitAt: '', realizedPnl: null, result: '', resultMode: 'auto' });
  applyBulkLegacyEntry(next, { ...entry, ...changes }, changes);
  next.events = patch.exits.map((fill, index) => ({
    id: 'restored-' + receipt + '-' + trade.id + '-' + (index + 1), type: fill.type,
    ...Object.fromEntries([...fill.fields].map(([field, value]) => [BULK_UPDATE_FIELDS.get(field), value])),
    reason: '', memo: '',
  }));
  next.historyMode = 'full';
  validateTradeEvents(next.events);
  if (next.events.at(-1).type !== 'Final Exit' || next.events.slice(0, -1).some(fill => fill.type === 'Final Exit')) {
    throw new Error('決済列の末尾にFinal Exitを1件指定してください。');
  }
  if (next.events.some((fill, index) => index && tradeEventTimeKey(fill.datetime) < tradeEventTimeKey(next.events[index - 1].datetime))) {
    throw new Error('決済Eventを時系列順に指定してください。');
  }
  const after = getResolvedTradeState(next, true);
  const issues = bulkUpdateSequenceIssues(next, after);
  if (!after.isValid || after.status !== 'Closed' || after.remainingQuantity !== 0 || after.netRealizedPnl === null || issues.size) {
    throw new Error('決済数量・時系列・損益を確認してください。 ' + [...issues, ...after.issues.map(issue => issue.code)].join(' / '));
  }
  return { next, before, after };
}

function commitLegacyTradeHistory({ patches, originals, receipt }) {
  if (!receipt) throw new Error('有効なプレビューを確認してください。');
  return commitBulkTradeChanges(patches, originals, (trade, patch) => buildLegacyRestoredTrade(trade, patch, receipt).next);
}
