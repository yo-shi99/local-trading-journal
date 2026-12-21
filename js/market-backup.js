// Portable format: 8-byte magic, little-endian uint32 JSON manifest length,
// UTF-8 manifest, then day frames ordered as listed in the manifest.
const MARKET_MAGIC = 'LTJMD001';
const MARKET_BACKUP_VERSION = 2;
const MARKET_RETRY_BYTES = 13;
const MARKET_MANIFEST_LIMIT = 4 * 1024 * 1024;

function marketFrameLength(series) {
  return MARKET_DAY / series.step * (1 + series.fields.reduce((sum, field) => sum + (field === 'trades' ? 4 : 8), 0));
}

function marketEncodeDay(series, day) {
  const retries = marketRetryRuns(day);
  const bytes = new Uint8Array(marketFrameLength(series) + retries.length * MARKET_RETRY_BYTES);
  bytes.set(day.status);
  const data = new DataView(bytes.buffer);
  let offset = day.status.length;
  for (const column of day.columns) {
    for (const value of column) {
      if (column instanceof Uint32Array) data.setUint32(offset, value, true);
      else data.setFloat64(offset, value, true);
      offset += column.BYTES_PER_ELEMENT;
    }
  }
  for (const [from, to, count, next] of retries) {
    data.setUint16(offset, from, true);
    data.setUint16(offset + 2, to, true);
    data.setUint8(offset + 4, count);
    data.setFloat64(offset + 5, next ?? 0, true);
    offset += MARKET_RETRY_BYTES;
  }
  return bytes;
}

function marketDecodeDay(series, day, bytes, now) {
  const block = marketDayRecord(series, day);
  const data = new DataView(bytes);
  block.status.set(new Uint8Array(bytes, 0, block.status.length));
  let offset = block.status.length;
  for (const column of block.columns) {
    for (let i = 0; i < column.length; i++) {
      column[i] = column instanceof Uint32Array ? data.getUint32(offset, true) : data.getFloat64(offset, true);
      offset += column.BYTES_PER_ELEMENT;
    }
  }
  for (let i = 0; i < block.status.length; i++) {
    const status = block.status[i];
    const values = block.columns.map(column => column[i]);
    if (status > MARKET_STATUS.invalid || (status === MARKET_STATUS.expired && series.id !== 'binance-oi') ||
        (status !== MARKET_STATUS.pending && day + i * series.step >= marketEnd(series, now))) {
      throw new Error('バックアップの状態または日時が不正です');
    }
    if (marketHasValue(status)) {
      if (!marketValidValues(series, values) ||
          (status === MARKET_STATUS.zero) !== (series.fields.includes('trades') && values.at(-1) === 0)) {
        throw new Error('バックアップの数値または取引ゼロの状態が不正です');
      }
    } else if (values.some(value => value !== 0)) {
      throw new Error('バックアップの欠損区間に数値があります');
    }
  }
  const retries = [];
  while (offset < bytes.byteLength) {
    const from = data.getUint16(offset, true), to = data.getUint16(offset + 2, true);
    const count = data.getUint8(offset + 4), next = data.getFloat64(offset + 5, true);
    if (from < (retries.at(-1)?.[1] ?? 0) || from >= to || to > block.status.length ||
        count > MARKET_MAX_RETRIES || (count === MARKET_MAX_RETRIES ? next !== 0 : !marketSafeTime(next) || next <= 0) ||
        !block.status.subarray(from, to).every(marketIsGap)) {
      throw new Error('バックアップの欠損再取得状態が不正です');
    }
    retries.push([from, to, count, next || null]);
    offset += MARKET_RETRY_BYTES;
  }
  if (retries.length) block.retries = retries;
  return block;
}

function marketBackupSeries() {
  return Object.values(MARKET_SERIES).map(({ id, source, symbol, step, fields }) => ({
    id, source, symbol, step, units: fields.map(field => [field, MARKET_FIELDS[field]]),
  }));
}

function marketBackupHeader(manifest) {
  const encoder = new TextEncoder();
  const meta = encoder.encode(JSON.stringify(manifest));
  if (meta.length > MARKET_MANIFEST_LIMIT) throw new Error('バックアップの目録が大きすぎます');
  const header = new Uint8Array(12 + meta.length);
  header.set(encoder.encode(MARKET_MAGIC));
  new DataView(header.buffer).setUint32(8, meta.length, true);
  header.set(meta, 12);
  return header;
}

async function marketDownloadBackup() {
  const inventory = await marketIndex();
  const seriesStatus = await Promise.all(MARKET_SYNC_ORDER.map(async id => [id, await marketSetting(id)]));
  const requested = seriesStatus.map(([id, status]) => [id, status?.requested || []]);
  const oi = seriesStatus.find(([id]) => id === 'binance-oi')[1];
  const earliest = inventory.reduce((time, row) => row.first === null ? time : Math.min(time, row.first), Infinity);
  const latest = inventory.reduce((time, row) => row.last === null ? time : Math.max(time, row.last), -Infinity);
  const manifest = { version: MARKET_BACKUP_VERSION, utc: true, series: marketBackupSeries(),
    period: [Number.isFinite(earliest) ? earliest : null, Number.isFinite(latest) ? latest : null],
    days: inventory.map(({ series, day, retries }) => [series, day, retries?.length || 0]), requested, oiExpired: oi?.expiredRanges || [] };
  const fileName = `ltj-market-${new Date().toISOString().slice(0, 10)}.ltjmd`;
  // OPFS allows incremental writes and a file-backed download. The fallback
  // collects compressed-size binary parts (no large JSON or array of rows).
  const directory = navigator.storage?.getDirectory ? await navigator.storage.getDirectory().catch(() => null) : null;
  const tempName = directory ? `market-export-${crypto.randomUUID()}.tmp` : null;
  let writer;
  let downloaded = false;
  const parts = [];
  try {
    const handle = directory ? await directory.getFileHandle(tempName, { create: true }) : null;
    if (handle) writer = await handle.createWritable();
    const write = async bytes => { if (writer) await writer.write(bytes); else parts.push(new Blob([bytes])); };
    await write(marketBackupHeader(manifest));
    for (let i = 0; i < inventory.length; i++) {
      const { series, day } = inventory[i];
      if (i % 30 === 0) {
        await marketCheckSpace();
        marketProgress = `バックアップ · ${i}/${inventory.length}区画`;
        marketChanged();
      }
      await write(marketEncodeDay(MARKET_SERIES[series], await marketRead('days', [series, day])));
    }
    await writer?.close();
    const blob = handle ? await handle.getFile() : new Blob(parts, { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = fileName;
    anchor.click();
    downloaded = true;
    setTimeout(() => {
      URL.revokeObjectURL(url);
      if (directory) void directory.removeEntry(tempName).catch(() => {});
    }, 60_000);
  } finally {
    if (!downloaded && directory) {
      await writer?.abort().catch(() => {});
      await directory.removeEntry(tempName).catch(() => {});
    }
  }
}

function marketSafeTime(time) {
  return Number.isSafeInteger(time) && time >= 0 && time <= 8.64e15;
}

async function marketBackupManifest(file, now) {
  const header = await file.slice(0, 12).arrayBuffer();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  if (header.byteLength !== 12 || decoder.decode(header.slice(0, 8)) !== MARKET_MAGIC) {
    throw new Error('市場データ専用バックアップを選んでください');
  }
  const size = new DataView(header).getUint32(8, true);
  if (size > MARKET_MANIFEST_LIMIT || 12 + size > file.size) throw new Error('バックアップの目録サイズが不正です');
  const manifest = JSON.parse(decoder.decode(await file.slice(12, 12 + size).arrayBuffer()));
  if (![1, MARKET_BACKUP_VERSION].includes(manifest?.version) || manifest.utc !== true ||
      JSON.stringify(manifest.series) !== JSON.stringify(marketBackupSeries()) ||
      !Array.isArray(manifest.days) || !Array.isArray(manifest.oiExpired) ||
      !Array.isArray(manifest.period) || manifest.period.length !== 2 ||
      (manifest.period[0] === null) !== (manifest.period[1] === null) ||
      (manifest.period[0] !== null && (!manifest.period.every(marketSafeTime) || manifest.period[0] > manifest.period[1]))) {
    throw new Error('バックアップの版、系列、または期間が不正です');
  }
  const validRanges = (ranges, interval, end) => {
    if (!Array.isArray(ranges)) return false;
    let previous = -1;
    for (const span of ranges) {
      if (!Array.isArray(span) || span.length !== 2 || !span.every(marketSafeTime) ||
          span[0] >= span[1] || span[0] <= previous || span[1] > end ||
          span.some(time => time % interval)) return false;
      previous = span[1];
    }
    return true;
  };
  const oi = MARKET_SERIES['binance-oi'];
  if (!validRanges(manifest.oiExpired, oi.step, marketOiRetentionStart(now)) ||
      !Array.isArray(manifest.requested) || manifest.requested.length !== MARKET_SYNC_ORDER.length ||
      !manifest.requested.every((pair, index) => {
        const series = MARKET_SERIES[MARKET_SYNC_ORDER[index]];
        return Array.isArray(pair) && pair.length === 2 && pair[0] === series.id &&
          validRanges(pair[1], series.step, marketEnd(series, now));
      })) throw new Error('バックアップの取得対象区間が不正です');
  const seen = new Set();
  let offset = 12 + size;
  for (const key of manifest.days) {
    const [id, day, runs = 0] = Array.isArray(key) ? key : [];
    if (key?.length !== (manifest.version === 1 ? 2 : 3) || !Object.hasOwn(MARKET_SERIES, id) ||
        !Number.isInteger(runs) || runs < 0 || runs > MARKET_DAY / MARKET_SERIES[id].step || !marketSafeTime(day) ||
        day % MARKET_DAY || day > marketFloor(now, MARKET_DAY) || seen.has(`${id}/${day}`)) {
      throw new Error('バックアップに不正または重複した日付・系列があります');
    }
    seen.add(`${id}/${day}`);
    offset += marketFrameLength(MARKET_SERIES[id]) + runs * MARKET_RETRY_BYTES;
  }
  if (offset !== file.size) throw new Error('バックアップのファイルサイズが一致しません');
  return { manifest, start: 12 + size };
}

function marketRestoreReport() {
  return { read: 0, added: 0, skipped: 0, repaired: 0, metadata: 0, failed: 0, validated: false };
}

async function marketRestoreBackup(file, report = marketRestoreReport(), progress = () => {}) {
  const announce = message => {
    marketProgress = message;
    progress(message);
    marketChanged();
  };
  announce('ファイルを検証中…');
  const now = Date.now();
  const { manifest, start } = await marketBackupManifest(file, now);
  // Validate every frame before touching the destination. Re-read one frame
  // at a time to merge, preserving existing observations on conflicts.
  for (const validateOnly of [true, false]) {
    let offset = start;
    let earliest = Infinity, latest = -Infinity;
    for (const [i, [id, day, runs = 0]] of manifest.days.entries()) {
      const series = MARKET_SERIES[id];
      const length = marketFrameLength(series) + runs * MARKET_RETRY_BYTES;
      const incoming = marketDecodeDay(series, day, await file.slice(offset, offset + length).arrayBuffer(), now);
      offset += length;
      if (i % 30 === 0) {
        announce(`${validateOnly ? 'ファイルを検証中' : '復元中'} · ${i}/${manifest.days.length}区画`);
        if (!validateOnly) await marketCheckSpace();
      }
      if (validateOnly) {
        const summary = marketDayIndex(incoming, series);
        report.read += summary.attempted.reduce((count, [from,to]) => count + (to - from) / series.step, 0);
        if (summary.first !== null) {
          earliest = Math.min(earliest, summary.first);
          latest = Math.max(latest, summary.last);
        }
      } else {
        const counts = await marketWriteDay(series, day, current => {
          const counts = { added: 0, skipped: 0, repaired: 0, metadata: 0 };
          const localRuns = marketRetryRuns(current);
          const incomingRuns = marketRetryRuns(incoming);
          const slots = Array(current.status.length);
          for (let slot = 0; slot < current.status.length; slot++) {
            const next = incoming.status[slot];
            const before = current.status[slot];
            const newSlot = before === MARKET_STATUS.pending && next !== MARKET_STATUS.pending;
            const repaired = !newSlot && !marketHasValue(before) && marketHasValue(next);
            if (newSlot || repaired) {
              current.status[slot] = next;
              current.columns.forEach((column, index) => { column[slot] = incoming.columns[index][slot]; });
            }
            let metadataChanged = false;
            if (marketIsGap(current.status[slot])) {
              const local = marketRetryAtSlot(localRuns, slot);
              const imported = marketRetryAtSlot(incomingRuns, slot);
              const preferred = !local || (imported && (imported[2] > local[2] ||
                (imported[2] === local[2] && imported[3] > local[3]))) ? imported : local;
              if (preferred) slots[slot] = preferred.slice(2);
              metadataChanged = Boolean(preferred && preferred !== local);
            }
            if (next !== MARKET_STATUS.pending) {
              if (newSlot) counts.added++;
              else if (repaired) counts.repaired++;
              else if (metadataChanged) counts.metadata++;
              else counts.skipped++;
            }
          }
          current.retries = marketCompactRetries(slots);
          return counts;
        }).catch(error => {
          report.failed = incoming.status.reduce((count, status) => count + (status !== MARKET_STATUS.pending), 0);
          throw error;
        });
        // marketWriteDay resolves only after the transaction commits.
        for (const key of Object.keys(counts)) report[key] += counts[key];
      }
    }
    const actual = [earliest, latest].map(value => Number.isFinite(value) ? value : null);
    if (validateOnly && !manifest.period.every((time, i) => time === actual[i])) {
      throw new Error('バックアップの記載期間がデータと一致しません');
    }
    if (validateOnly) {
      report.validated = true;
      announce(`復元中 · 0/${manifest.days.length}区画`);
    }
  }
  for (const [id, ranges] of manifest.requested) {
    const status = await marketSetting(id) || {};
    const merged = { ...status, requested: marketMergeRanges([...(status.requested || []), ...ranges]) };
    if (id === 'binance-oi') merged.expiredRanges = marketMergeRanges([...(status.expiredRanges || []), ...manifest.oiExpired]);
    await marketSetting(id, merged);
  }
  return report;
}
