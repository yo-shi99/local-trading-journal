const BULK_UPDATE_FIELDS = new Map([
  ['Datetime', 'datetime'], ['Price', 'price'], ['Quantity', 'quantity'],
  ['Fee', 'fee'], ['Gross P&L', 'realizedPnl'],
]);

function bulkUpdateFieldLabel(label) {
  return FORMER_GROSS_PNL_LABELS.some(alias => alias.toLowerCase() === label.toLowerCase()) ? 'Gross P&L' : label;
}

function parseBulkUpdateValue(field, value, expected) {
  if (value === 'null' && expected) return null;
  if (field === 'Datetime') {
    const time = value.replace(' ', 'T');
    if (validTradeEventDateTime(time)) return time;
  } else {
    const decimal = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/;
    const amount = ['Fee', 'Gross P&L'].includes(field) ? parseTradeMoney(value) : decimal.test(value) ? Number(value) : undefined;
    // Reject underflow to zero for nonzero monetary literals.
    const nonzeroMantissa = /[1-9]/.test(value.normalize('NFKC').split(/[eE]/)[0]);
    if (Number.isFinite(amount) && !(amount === 0 && nonzeroMantissa) &&
        (!['Price', 'Quantity'].includes(field) || amount > 0)) return amount;
  }
  throw new Error(field + ' の値が不正です（変更後の null は不可）。');
}

function parseBulkTradeUpdate(text) {
  const lines = text.split(/\r?\n/);
  const trades = new Map();
  let trade, event, header = false;
  for (const [index, raw] of lines.entries()) {
    const line = raw.trim();
    if (!line) continue;
    try {
      if (!header) {
        if (line !== 'Bulk Trade Update: 1') throw new Error('先頭に Bulk Trade Update: 1 が必要です。');
        header = true;
      } else if (line.startsWith('Trade ID: ') && !trade) {
        const id = line.slice(10);
        if (!id || trades.has(id)) throw new Error('Trade ID が空欄または重複しています。');
        trade = new Map();
        trades.set(id, trade);
      } else if (trade && !event && (line.startsWith('Event ID: ') || line === 'Event: Legacy Entry')) {
        const id = line === 'Event: Legacy Entry' ? null : line.slice(10);
        if (id === '' || trade.has(id)) throw new Error('Event の指定が空欄または重複しています。');
        event = { id, line: index + 1, fields: new Map() };
        trade.set(id, event);
      } else if (line === 'End Event' && event) {
        if (!event.fields.size || [...event.fields.values()].some(change => !Object.hasOwn(change, 'expected') || !Object.hasOwn(change, 'value'))) {
          throw new Error('変更項目には Expected 値と変更後の値の両方が必要です。');
        }
        event = null;
      } else if (line === 'End Trade' && trade && !event && trade.size) {
        trade = null;
      } else if (event) {
        const match = /^(Expected )?([^:]+): (.+)$/.exec(line);
        if (!match || !BULK_UPDATE_FIELDS.has(bulkUpdateFieldLabel(match[2]))) throw new Error('未知のフィールドまたは不正な区切りです。');
        const [, prefix, label, value] = match;
        const field = bulkUpdateFieldLabel(label);
        const change = event.fields.get(field) || {};
        const key = prefix ? 'expected' : 'value';
        if (Object.hasOwn(change, key)) throw new Error(field + ' の指定が重複しています。');
        change[key] = parseBulkUpdateValue(field, value, Boolean(prefix));
        event.fields.set(field, change);
      } else {
        throw new Error('Trade ID、Event ID、End Event、End Trade の順序を確認してください。');
      }
    } catch (error) {
      throw new Error(`${index + 1}行目: ${error.message}`);
    }
  }
  if (!trades.size || trade || event) throw new Error('Trade / Event の区切りが完結していません。');
  return trades;
}

function bulkLegacyEntryTarget(trade) {
  if (trade.events?.some(event => event.type === 'Entry')) throw new Error('明示 Entry の Event ID を指定してください。');
  const baseline = getLegacyEntryBaseline(trade);
  if (!baseline) throw new Error('旧Entryの約定情報を特定できません。');
  if (isCryptoTrade(trade)) {
    return { ...baseline, fee: trade.cryptoJournal.entryFee, type: 'Entry' };
  }
  if (trade.type !== 'stock') throw new Error('旧Entryの補正は暗号資産と株式に対応しています。');
  const legs = trade.legs || [];
  const opening = legs.filter(leg => leg.action === (trade.side === 'short' ? 'sell' : 'buy'));
  if (opening.length > 1 || (legs.length && opening.length !== 1) ||
      (opening.length && (Number(opening[0].price) !== baseline.price || Number(opening[0].quantity) !== baseline.quantity))) {
    throw new Error('旧Entryが複数約定または旧フィールドと不一致のため、一意に補正できません。');
  }
  const costs = opening[0] || trade;
  const fee = hasTradeEventHistory(trade) ? trade.legacyEntryFee : costs.fees;
  const datetime = trade.entryAt ?? opening[0]?.date ?? null;
  return { ...baseline, datetime, fee: fee == null || fee === '' ? null : Number(fee), type: 'Entry' };
}

function bulkUpdateTarget(trade, id) {
  if (id === null) return bulkLegacyEntryTarget(trade);
  const event = trade.events?.find(event => event.id === id);
  if (!event) throw new Error('Event ID が存在しません。');
  return event;
}

function bulkCheckExpected(target, event) {
  let changed = false;
  for (const [field, change] of event.fields) {
    if (field === 'Gross P&L' && !['Partial TP', 'Partial SL', 'Final Exit'].includes(target.type)) {
      throw new Error('Gross P&L は決済Eventにのみ指定できます。');
    }
    const current = target[BULK_UPDATE_FIELDS.get(field)] ?? null;
    if (current !== change.expected) throw new Error(`${field} の Expected が不一致です（保存値: ${current ?? 'null'}）。`);
    changed ||= current !== change.value;
  }
  if (!changed) throw new Error('実際に変わる値がありません。');
}

function inspectBulkUpdateEvent(trade, event, receipt) {
  try {
    if (!trade) throw new Error('Trade ID が存在しません。');
    const target = bulkUpdateTarget(trade, event.id);
    const recorded = trade.bulkUpdateEventReceipts?.some(record => record.receipt === receipt && record.eventIds.includes(event.id));
    const atDestination = [...event.fields].every(([field, change]) =>
      target[BULK_UPDATE_FIELDS.get(field)] === change.value);
    const legacyReceipt = trade.bulkUpdateReceipts?.includes(receipt);
    if ((recorded || legacyReceipt) && atDestination) return { status: 'applied', target, reason: '適用済み' };
    if (recorded) return { status: 'conflict', target, reason: '適用後に保存値が変更されました。' };
    bulkCheckExpected(target, event);
    return { status: 'pending', target };
  } catch (error) {
    return { status: 'conflict', reason: error.message };
  }
}

function summarizeBulkUpdate(preview, updated) {
  const result = { events: 0, fields: 0, feeFilled: 0, corrected: 0, byField: new Map(), skipped: [] };
  for (const [id, events] of preview.patches) {
    for (const event of events.values()) {
      if (!preview.selected.has(event)) {
        result.skipped.push({ id, event, reason: preview.inspections.get(event).reason || '未選択' });
        continue;
      }
      result.events++;
      for (const [field, change] of event.fields) {
        if (change.expected === change.value) continue;
        result.fields++;
        result.byField.set(field, (result.byField.get(field) || 0) + 1);
        if (field === 'Fee' && change.expected === null) result.feeFilled++;
        if (change.expected !== null) result.corrected++;
      }
    }
  }
  return Object.assign(result, bulkUpdateFinancialSummary(updated));
}

function bulkUpdateFinancialSummary(updated) {
  const states = updated.map(trade => getResolvedTradeState(trade));
  const aggregate = (key, coverage) => {
    const known = states.filter(state => Number.isFinite(state[key]));
    const sum = known.length ? eventStateSum(known.map(state => state[key])) : null;
    return { amount: Number.isFinite(sum) ? sum : null,
      partial: known.length !== states.length || states.some(state => state[coverage] === 'partial') };
  };
  const gross = aggregate('grossRealizedPnl', 'pnlCoverage'), fees = aggregate('totalFees', 'feeCoverage');
  const net = aggregate('netRealizedPnl');
  return {
    totals: { grossRealizedPnl: gross.amount, totalFees: fees.amount,
      netRealizedPnl: net.partial ? null : net.amount,
      pnlCoverage: gross.partial ? 'partial' : 'complete', feeCoverage: fees.partial ? 'partial' : 'complete' },
    trades: updated.map((trade, index) => ({ trade, state: states[index] })),
  };
}

function applyBulkLegacyEntry(trade, projected, changes) {
  const original = bulkLegacyEntryTarget(trade);
  const journal = isCryptoTrade(trade) ? trade.cryptoJournal : null;
  if (journal) {
    if (Object.hasOwn(changes, 'datetime')) journal.entryAt = changes.datetime;
    if (Object.hasOwn(changes, 'price')) journal.entryPrice = changes.price;
    if (Object.hasOwn(changes, 'quantity')) journal.positionSize = changes.quantity;
    if (Object.hasOwn(changes, 'fee')) journal.entryFee = changes.fee;
    validateCryptoJournal(journal);
  }
  const legs = trade.legs || [];
  const matching = legs.filter(leg => leg.action === (trade.side === 'short' ? 'sell' : 'buy') &&
    Number(leg.price) === original.price && Number(leg.quantity) === original.quantity &&
    validTradeEventDateTime(leg.date) && validTradeEventDateTime(original.datetime) &&
    tradeEventTimeKey(leg.date) === tradeEventTimeKey(original.datetime));
  const changesFill = ['datetime', 'price', 'quantity'].some(field => Object.hasOwn(changes, field));
  if (!journal && changesFill && legs.length && matching.length !== 1) {
    throw new Error('旧Entryに対応する約定行を一意に確認できません。');
  }
  if (matching.length === 1) {
    const leg = matching[0];
    if (Object.hasOwn(changes, 'datetime')) leg.date = changes.datetime;
    if (Object.hasOwn(changes, 'price')) leg.price = changes.price;
    if (Object.hasOwn(changes, 'quantity')) leg.quantity = changes.quantity;
  }
  if (Object.hasOwn(changes, 'datetime')) {
    trade.date = projected.datetime.split('T')[0];
    if (!journal || (validTradeEventDateTime(trade.entryAt) &&
        tradeEventTimeKey(trade.entryAt) === tradeEventTimeKey(original.datetime))) trade.entryAt = projected.datetime;
  }
  if (Object.hasOwn(changes, 'price') && ((!journal && !legs.length) || Number(trade.entryPrice) === original.price)) trade.entryPrice = projected.price;
  if (Object.hasOwn(changes, 'quantity') && ((!journal && !legs.length) || Number(trade.quantity) === original.quantity)) trade.quantity = projected.quantity;
  if (!journal && Object.hasOwn(changes, 'fee')) {
    if (hasTradeEventHistory(trade)) trade.legacyEntryFee = changes.fee;
    else (matching[0] || trade).fees = changes.fee;
  }
}

// Explicit Entry remains authoritative. Update compatibility mirrors only when
// they are demonstrably copies of this fill.
function syncBulkExplicitEntry(trade, target, changes) {
  if (changes.datetime && trade.date === target.datetime.split('T')[0]) trade.date = changes.datetime.split('T')[0];
  const journal = trade.cryptoJournal;
  const sources = [[trade, 'entryAt', 'entryPrice', 'quantity'], [journal, 'entryAt', 'entryPrice', 'positionSize']];
  for (const [record, datetime, price, quantity] of sources) {
    if (!record || Number(record[price]) !== target.price || Number(record[quantity]) !== target.quantity ||
        !validTradeEventDateTime(record[datetime]) || tradeEventTimeKey(record[datetime]) !== tradeEventTimeKey(target.datetime)) continue;
    if (changes.datetime) record[datetime] = changes.datetime;
    if (changes.price) record[price] = changes.price;
    if (changes.quantity) record[quantity] = changes.quantity;
    if (record === journal && Object.hasOwn(changes, 'fee') && (journal.entryFee ?? null) === (target.fee ?? null)) journal.entryFee = changes.fee;
  }
  const matching = (trade.legs || []).filter(leg => leg.action === (trade.side === 'short' ? 'sell' : 'buy') &&
    Number(leg.price) === target.price && Number(leg.quantity) === target.quantity &&
    validTradeEventDateTime(leg.date) && tradeEventTimeKey(leg.date) === tradeEventTimeKey(target.datetime));
  if (matching.length !== 1) return;
  if (changes.datetime) matching[0].date = changes.datetime;
  if (changes.price) matching[0].price = changes.price;
  if (changes.quantity) matching[0].quantity = changes.quantity;
}

// Rules that involve multiple fills are checked only after all selected corrections are applied.
function bulkUpdateSequenceIssues(trade, state) {
  const events = (trade.events || []).slice().sort((a, b) => tradeEventTimeKey(a.datetime).localeCompare(tradeEventTimeKey(b.datetime)));
  const explicit = events.filter(event => event.type === 'Entry');
  const baseline = explicit.length ? null : getLegacyEntryBaseline(trade);
  const entry = explicit[0] || baseline;
  const issues = new Set();
  if (explicit.length > 1) issues.add('Entryが複数あります');
  if (events.length && !entry) issues.add('Entry が存在しません');
  let finalSeen = false;
  const seen = new Map();
  for (const [index, event] of events.entries()) {
    const time = tradeEventTimeKey(event.datetime);
    if (entry && (time < tradeEventTimeKey(entry.datetime) || (explicit.length && events[0] !== entry))) {
      issues.add('Entryより前のEvent: ' + event.id);
    }
    if (finalSeen) issues.add('Final Exit後のEvent: ' + event.id);
    if (event.type === 'Final Exit') finalSeen = true;
    const remaining = state.positionTimeline?.[index + Number(Boolean(state.baselineUsed))]?.remainingQuantity;
    if (['Partial TP', 'Partial SL'].includes(event.type) && remaining === 0) issues.add('部分決済で残数量が0: ' + event.id);
    const key = JSON.stringify([event.type, time, event.price, event.quantity]);
    const previous = seen.get(key) || [];
    for (const other of previous) issues.add('重複Event: ' + JSON.stringify([other, event.id].sort()));
    previous.push(event.id);
    seen.set(key, previous);
  }
  if (entry && state.source === 'summary' && state.lastExitDatetime &&
      tradeEventTimeKey(state.lastExitDatetime) < tradeEventTimeKey(entry.datetime)) issues.add('SummaryがEntryより前です');
  if (state.source === 'legacy' && trade.type === 'stock' && !isCryptoTrade(trade) && entry &&
      validTradeEventDateTime(trade.exitAt) && tradeEventTimeKey(trade.exitAt) < tradeEventTimeKey(entry.datetime)) {
    issues.add('旧決済日時がEntryより前です');
  }
  if (state.source === 'legacy' && !isCryptoTrade(trade) && entry && trade.legs?.length) {
    const exits = trade.legs.filter(leg => leg.action !== (trade.side === 'short' ? 'sell' : 'buy'));
    if (exits.some(leg => validTradeEventDateTime(leg.date) && tradeEventTimeKey(leg.date) < tradeEventTimeKey(entry.datetime))) {
      issues.add('旧決済行がEntryより前です');
    }
  }
  return issues;
}

function buildBulkUpdatedTrade(trade, events) {
  const next = structuredClone(trade);
  for (const event of events) {
    try {
      const target = bulkUpdateTarget(trade, event.id);
      bulkCheckExpected(target, event);
      const changes = Object.fromEntries([...event.fields].map(([field, change]) => [BULK_UPDATE_FIELDS.get(field), change.value]));
      if (event.id === null) applyBulkLegacyEntry(next, { ...target, ...changes }, changes);
      else {
        if (target.type === 'Entry') syncBulkExplicitEntry(next, target, changes);
        Object.assign(bulkUpdateTarget(next, event.id), changes);
      }
    } catch (error) {
      throw new Error(`${event.line}行目: ${error.message}`);
    }
  }
  validateTradeEvents(next.events);
  if (isCryptoTrade(next) && bulkUpdateRevision(trade.cryptoJournal) !== bulkUpdateRevision(next.cryptoJournal)) validateCryptoJournal(next.cryptoJournal);
  const before = getResolvedTradeState(trade, true);
  const after = getResolvedTradeState(next, true);
  assertJournalEditDoesNotWorsenHistory(before, after);
  if (before.status !== 'Invalid' && before.status !== after.status) {
    throw new Error(`Tradeの状態が変化します（${before.status} → ${after.status}）。`);
  }
  const existing = bulkUpdateSequenceIssues(trade, before);
  const added = [...bulkUpdateSequenceIssues(next, after)].filter(issue => !existing.has(issue));
  if (added.length) throw new Error(added.join(' / '));
  if (after.source === 'legacy' && !isCryptoTrade(next) && next.legs?.length) {
    const closingAction = next.side === 'short' ? 'buy' : 'sell';
    const closed = record => eventStateSum(record.legs.filter(leg => leg.action === closingAction).map(leg => Number(leg.quantity)));
    const deficit = (record, resolved) => Math.max(0, closed(record) - resolved.totalEntryQuantity);
    if (deficit(next, after) - deficit(trade, before) > Number.EPSILON * 32 * after.totalEntryQuantity) {
      throw new Error('旧決済数量がEntry数量を超えます。');
    }
  }
  return { next, before, after };
}

function bulkUpdateRevision(trade) {
  return JSON.stringify(trade, (_, value) => value instanceof Blob ? { size: value.size, type: value.type } : value);
}

async function readBulkUpdateTrades(ids) {
  const db = await _openTjDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('trades', 'readonly');
    const store = tx.objectStore('trades');
    const trades = new Map();
    for (const id of ids) {
      const request = store.get(id);
      request.onsuccess = () => { trades.set(id, request.result); };
    }
    tx.oncomplete = () => resolve(trades);
    tx.onabort = () => reject(tx.error || new Error('Tradeの読み込みに失敗しました。'));
  });
}

async function bulkUpdateImagesMatch(previous, current) {
  for (const [index, image] of (current.screenshots || []).entries()) {
    if (!(image.blob instanceof Blob)) continue;
    const old = previous.screenshots[index].blob;
    const [left, right] = await Promise.all([old.arrayBuffer(), image.blob.arrayBuffer()]);
    const bytes = new Uint8Array(right);
    if (!new Uint8Array(left).every((byte, offset) => byte === bytes[offset])) return false;
  }
  return true;
}

function commitBulkTradeUpdate({ patches, originals, receipt }) {
  if (!receipt) throw new Error('有効なプレビューを確認してください。');
  return commitBulkTradeChanges(patches, originals, (current, events) => {
    for (const event of events) {
      const inspection = inspectBulkUpdateEvent(current, event, receipt);
      if (inspection.status !== 'pending') throw new Error(inspection.reason);
    }
    const { next } = buildBulkUpdatedTrade(current, events);
    const receipts = current.bulkUpdateEventReceipts || [];
    const previous = receipts.find(record => record.receipt === receipt);
    next.bulkUpdateEventReceipts = [
      ...receipts.filter(record => record.receipt !== receipt),
      { receipt, eventIds: [...(previous?.eventIds || []), ...events.map(event => event.id)] },
    ];
    return next;
  });
}

async function commitBulkTradeChanges(patches, originals, buildCandidate) {
  if (!patches.size) throw new Error('更新対象を選択してください。');
  const db = await _openTjDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('trades', 'readwrite');
    const store = tx.objectStore('trades');
    const updated = [];
    let problem;
    tx.oncomplete = () => resolve(updated);
    tx.onabort = () => reject(problem || tx.error || new Error('更新に失敗しました。全件をロールバックしました。'));
    for (const [id, events] of patches) {
      const request = store.get(id);
      request.onsuccess = () => {
        const current = request.result;
        const original = originals.get(id);
        const fail = error => {
          problem = new Error(`Trade ID ${id}: ${error.message}`);
          tx.abort();
        };
        const save = () => {
          try {
            const next = buildCandidate(current, events);
            store.put(next);
            updated.push(next);
          } catch (error) { fail(error); }
        };
        const conflict = () => new Error('プレビュー後に変更されました。再解析してください。');
        if (!current || !original || bulkUpdateRevision(current) !== bulkUpdateRevision(original)) {
          fail(conflict());
          return;
        }
        if (!current.screenshots?.some(image => image.blob instanceof Blob)) { save(); return; }

        // Keep the transaction active across Blob reads and issue the put only
        // in an IndexedDB success callback. A competing write cannot slip in.
        let comparison;
        bulkUpdateImagesMatch(original, current).then(
          matches => { comparison = matches ? true : conflict(); },
          error => { comparison = error; }
        );
        const waitForComparison = () => {
          if (comparison === true) save();
          else if (comparison) fail(comparison);
          else store.getKey(id).onsuccess = waitForComparison;
        };
        waitForComparison();
      };
    }
  });
}
