// Portable format: 8-byte magic, little-endian uint32 JSON manifest length,
// UTF-8 manifest, then day frames ordered as listed in the manifest.
const MARKET_MAGIC = 'LTJMD001';
const MARKET_MANIFEST_LIMIT = 4 * 1024 * 1024;

function marketFrameLength(series) {
  return MARKET_DAY / series.step * (1 + series.fields.reduce((sum, field) => sum + (field === 'trades' ? 4 : 8), 0));
}

function marketEncodeDay(series, day) {
  const bytes = new Uint8Array(marketFrameLength(series));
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
  const manifest = { version: MARKET_SCHEMA, utc: true, series: marketBackupSeries(),
    period: [Number.isFinite(earliest) ? earliest : null, Number.isFinite(latest) ? latest : null],
    days: inventory.map(({ series, day }) => [series, day]), requested, oiExpired: oi?.expiredRanges || [] };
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
  if (manifest?.version !== MARKET_SCHEMA || manifest.utc !== true ||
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
    const [id, day] = Array.isArray(key) ? key : [];
    if (key?.length !== 2 || !Object.hasOwn(MARKET_SERIES, id) || !marketSafeTime(day) ||
        day % MARKET_DAY || day > marketFloor(now, MARKET_DAY) || seen.has(`${id}/${day}`)) {
      throw new Error('バックアップに不正または重複した日付・系列があります');
    }
    seen.add(`${id}/${day}`);
    offset += marketFrameLength(MARKET_SERIES[id]);
  }
  if (offset !== file.size) throw new Error('バックアップのファイルサイズが一致しません');
  return { manifest, start: 12 + size };
}

async function marketRestoreBackup(file) {
  const now = Date.now();
  const { manifest, start } = await marketBackupManifest(file, now);
  // Validate every frame before touching the destination. Re-read one frame
  // at a time to merge, preserving existing observations on conflicts.
  for (const validateOnly of [true, false]) {
    let offset = start;
    let earliest = Infinity, latest = -Infinity;
    for (const [i, [id, day]] of manifest.days.entries()) {
      const series = MARKET_SERIES[id];
      const length = marketFrameLength(series);
      const incoming = marketDecodeDay(series, day, await file.slice(offset, offset + length).arrayBuffer(), now);
      offset += length;
      if (i % 30 === 0) {
        if (!validateOnly) await marketCheckSpace();
        marketProgress = `${validateOnly ? 'バックアップ検証' : '復元'} · ${i}/${manifest.days.length}区画`;
        marketChanged();
      }
      if (validateOnly) {
        const summary = marketDayIndex(incoming, series);
        if (summary.first !== null) {
          earliest = Math.min(earliest, summary.first);
          latest = Math.max(latest, summary.last);
        }
      } else await marketWriteDay(series, day, current => {
        for (let slot = 0; slot < current.status.length; slot++) {
          const next = incoming.status[slot];
          if (marketHasValue(current.status[slot]) || next === MARKET_STATUS.pending ||
              (!marketHasValue(next) && current.status[slot] !== MARKET_STATUS.pending)) continue;
          current.status[slot] = next;
          current.columns.forEach((column, index) => { column[slot] = incoming.columns[index][slot]; });
        }
      });
    }
    const actual = [earliest, latest].map(value => Number.isFinite(value) ? value : null);
    if (validateOnly && !manifest.period.every((time, i) => time === actual[i])) {
      throw new Error('バックアップの記載期間がデータと一致しません');
    }
  }
  for (const [id, ranges] of manifest.requested) {
    const status = await marketSetting(id) || {};
    const merged = { ...status, requested: marketMergeRanges([...(status.requested || []), ...ranges]) };
    if (id === 'binance-oi') merged.expiredRanges = marketMergeRanges([...(status.expiredRanges || []), ...manifest.oiExpired]);
    await marketSetting(id, merged);
  }
}
