// Read-only TradingView indicator export. Persisted wall times carry no timezone.
const PINE_EXPORT_ZONES = { 'Asia/Tokyo': 9 * 60, UTC: 0 };
const PINE_MARKERS = { Entry: 'En', 'Add Entry': 'Ad', 'Partial TP': 'Tp', 'Partial SL': 'Sl', 'Final Exit': 'Ex' };
const PINE_DRAWING_LIMIT = 500;
const PINE_LABELS_PER_FILL = 2;
const PINE_SOURCE_LIMIT = 100000;
const PINE_BACKGROUND_LIMIT = 2000;

function pineExportTimestamp(value, zone) {
  if (!Object.hasOwn(PINE_EXPORT_ZONES, zone) || typeof value !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(value)) return null;
  const full = value.length === 16 ? value + ':00' : value;
  const wall = Date.parse(full + 'Z');
  if (!Number.isFinite(wall) || new Date(wall).toISOString().slice(0, 19) !== full) return null;
  return wall - PINE_EXPORT_ZONES[zone] * 60000;
}

// Each segment records the active categories as bits: Win, Loss, BE, Open.
function pineBackgroundSegments(intervals) {
  const boundaries = new Map();
  for (const { start, end, result } of intervals) {
    for (const [time, delta] of [[start, 1], [result === 4 ? end : end + 1, -1]]) {
      if (!boundaries.has(time)) boundaries.set(time, []);
      boundaries.get(time).push([result, delta]);
    }
  }
  const active = [0, 0, 0, 0], segments = [];
  let previous;
  for (const time of [...boundaries.keys()].sort((a, b) => a - b)) {
    const code = active.reduce((mask, count, index) => count > 0 ? mask | (1 << index) : mask, 0);
    if (code && previous !== undefined) {
      const last = segments.at(-1);
      if (last && last[1] === previous && last[2] === code) last[1] = time;
      else segments.push([previous, time, code]);
    }
    for (const [result, delta] of boundaries.get(time)) active[result - 1] += delta;
    previous = time;
  }
  return segments;
}

function pineAverageSegments(timeline, zone, end) {
  const lines = [];
  let start = null, price = null;
  for (const point of timeline) {
    const time = pineExportTimestamp(point.datetime, zone);
    if (time === null || time > end) break;
    const next = point.remainingQuantity > 0 ? point.averageEntryPrice : null;
    if (next === price) continue;
    if (price !== null && time > start) lines.push([start, price, time, price]);
    if (price !== null && next !== null) lines.push([time, price, time, next]);
    start = time;
    price = next;
  }
  if (price !== null && end > start) lines.push([start, price, end, price]);
  return lines;
}

function buildPineExport(trades, { symbol, start, end, zone, asOf = Date.now() }) {
  const selected = normalizeEnteredSymbol(symbol);
  const base = /^[A-Z][A-Z0-9]*$/.test(selected) && trades.some(trade =>
    isCryptoTrade(trade) && cryptoBaseAsset(trade.symbol) === selected)
    ? selected : cryptoBaseAsset(selected);
  const first = pineExportTimestamp(start + 'T00:00', zone);
  const lastStart = pineExportTimestamp(end + 'T00:00', zone);
  if (!base) throw new Error('対応する銘柄を選択してください。');
  if (!Object.hasOwn(PINE_EXPORT_ZONES, zone)) throw new Error('保存日時のタイムゾーンを選択してください。');
  if (first === null || lastStart === null || first > lastStart) throw new Error('開始日・終了日を確認してください。');
  const last = lastStart + 86400000;
  const plan = { base, symbol, start, end, zone, asOf, trades: 0, open: 0, closed: 0,
    markers: [], connections: [], averages: [], backgrounds: [], outside: 0, excluded: {}, symbolCounts: Object.create(null), missingMarkers: 0 };
  const spans = [];
  const exclude = reason => { plan.excluded[reason] = (plan.excluded[reason] || 0) + 1; };
  for (const trade of trades) {
    if (!isCryptoTrade(trade)) continue;
    if (cryptoBaseAsset(trade.symbol) !== base) { exclude('別銘柄'); continue; }
    const journal = trade.cryptoJournal;
    const events = Array.isArray(trade.events)
      ? trade.events.filter(event => Object.hasOwn(PINE_MARKERS, event?.type)) : [];
    const explicit = events.filter(event => event?.type === 'Entry');
    const fallback = { type: 'Entry', datetime: journal.entryAt, price: journal.entryPrice, quantity: journal.positionSize };
    const initial = explicit.length ? explicit.sort((a, b) =>
      (pineExportTimestamp(a.datetime, zone) ?? Infinity) - (pineExportTimestamp(b.datetime, zone) ?? Infinity))[0] : fallback;
    const resolved = getResolvedTradeState(trade, true);
    const entryTime = pineExportTimestamp(initial.datetime, zone);
    const closingTime = pineExportTimestamp(resolved.lastExitDatetime, zone);
    const fillTimes = [entryTime, closingTime, ...events.map(event => pineExportTimestamp(event?.datetime, zone))].filter(Number.isFinite);
    const hasFillInRange = fillTimes.some(time => time >= first && time < last);
    const holdingEnd = resolved.status === 'Open' ? asOf : closingTime;
    if (!hasFillInRange && !(entryTime !== null && holdingEnd !== null && holdingEnd >= first && entryTime < last)) {
      exclude(fillTimes.length ? '期間外' : '期間を判定できる日時なし');
      continue;
    }
    if (!resolved.isValid) { exclude('Invalid Trade'); continue; }
    if (entryTime === null) { exclude('初回Entry日時が未取得'); continue; }

    const fills = explicit.length ? events.slice() : [fallback, ...events];
    const final = events.findLast(event => event?.type === 'Final Exit' && pineExportTimestamp(event.datetime, zone) === closingTime);
    if (resolved.source === 'summary' && !final && !events.some(event => event?.type === 'Final Exit')) {
      fills.push({ type: 'Final Exit', datetime: trade.finalSummary.datetime, price: trade.finalSummary.price });
    } else if (resolved.source === 'legacy' && journal.exitAt) {
      fills.push({ type: 'Final Exit', datetime: journal.exitAt, price: journal.exitPrice });
    }
    const direction = ['Long', 'Short'].includes(journal.direction) ? journal.direction
      : trade.side === 'long' ? 'Long' : trade.side === 'short' ? 'Short' : '';
    const markers = fills.flatMap(event => {
      const time = pineExportTimestamp(event?.datetime, zone);
      const label = Object.hasOwn(PINE_MARKERS, event?.type) ? PINE_MARKERS[event.type] : null;
      if (!label || time === null || !Number.isFinite(event.price) || event.price <= 0) {
        plan.missingMarkers++;
        return [];
      }
      if (time < first || time >= last) plan.outside++;
      const opening = event.type === 'Entry' || event.type === 'Add Entry';
      const side = !direction ? 'Unknown' : (direction === 'Long') === opening ? 'Buy' : 'Sell';
      return [[time, event.price, label, side, direction || 'Unknown']];
    });
    if (!markers.length) { exclude('描画できる約定日時・価格なし'); continue; }
    plan.trades++;
    plan.symbolCounts[trade.symbol] = (plan.symbolCounts[trade.symbol] || 0) + 1;
    if (resolved.status === 'Open') {
      plan.open++;
      if (asOf > entryTime) spans.push({ start: entryTime, end: asOf, result: 4 });
    } else plan.closed++;
    plan.markers.push(...markers);
    if (resolved.addEntryCount > 0 && holdingEnd !== null) {
      plan.averages.push(...pineAverageSegments(resolved.positionTimeline, zone, holdingEnd));
    }
    if (resolved.status === 'Closed' && closingTime !== null && closingTime >= entryTime) {
      const result = ['Win', 'Loss', 'BE'].indexOf(resolved.result) + 1;
      if (result) spans.push({ start: entryTime, end: closingTime, result });
      if (final && Number.isFinite(final.price) && final.price > 0 && Number.isFinite(initial.price) && initial.price > 0) {
        plan.connections.push([entryTime, initial.price, closingTime, final.price]);
      }
    }
  }
  plan.markers.sort((a, b) => a[0] - b[0]);
  plan.firstFill = plan.markers[0]?.[0] ?? null;
  plan.lastFill = plan.markers.at(-1)?.[0] ?? null;
  plan.backgrounds = pineBackgroundSegments(spans);
  return plan;
}

function pineNumberText(value) {
  const text = String(value);
  if (!text.includes('e')) return text;
  const [coefficient, exponent] = text.split('e');
  const [integer, fraction = ''] = coefficient.split('.');
  const digits = integer + fraction;
  const point = integer.length + Number(exponent);
  if (point <= 0) return '0.' + '0'.repeat(-point) + digits;
  if (point >= digits.length) return digits + '0'.repeat(point - digits.length);
  return digits.slice(0, point) + '.' + digits.slice(point);
}

function pineRows(rows) {
  // Bound each Pine string literal. Every value is a validated number or fixed marker code.
  const chunks = [];
  let chunk = '';
  for (const row of rows) {
    const line = row.map(value => typeof value === 'number' ? pineNumberText(value) : value).join(',');
    if (chunk && chunk.length + line.length > 2000) { chunks.push(JSON.stringify(chunk)); chunk = ''; }
    chunk += (chunk ? ';' : '') + line;
  }
  if (chunk) chunks.push(JSON.stringify(chunk));
  return chunks;
}

function renderPineExport(plan) {
  const lines = plan.connections.length + plan.averages.length;
  if (plan.markers.length * PINE_LABELS_PER_FILL > PINE_DRAWING_LIMIT || lines > PINE_DRAWING_LIMIT ||
      plan.backgrounds.length > PINE_BACKGROUND_LIMIT) {
    throw new Error('描画上限を超えています。期間を短縮するか分割してください。境界をまたぐTradeは分割後も全履歴を含みます。');
  }
  if (!plan.trades) throw new Error('出力対象のTradeがありません。');
  const calls = (functionName, rows, indent = '        ') => pineRows(rows)
    .map(chunk => indent + functionName + '(' + chunk + ')').join('\n');
  const lineRows = [
    ...plan.connections.map(row => [...row, 0]),
    ...plan.averages.map(row => [...row, 1]),
  ].sort((a, b) => a[2] - b[2]);
  const times = [...new Set([
    ...plan.markers.map(row => row[0]),
    ...lineRows.flatMap(row => [row[0], row[2]]),
  ])].sort((a, b) => a - b);
  const source = `//@version=6
indicator("Local Trading Journal — ${plan.base}", overlay = true, behind_chart = false, max_labels_count = 500, max_lines_count = 500)

// Static journal snapshot. Timestamps are UNIX milliseconds; coordinates are independent of chart timezone.
showBackground = input.bool(true, "Show Trade Background")
winBackground = input.color(color.green, "Win Background Color")
lossBackground = input.color(color.red, "Loss Background Color")
beBackground = input.color(color.gray, "BE Background Color")
showOpenBackground = input.bool(true, "Show Open Trade Background")
openBackground = input.color(color.blue, "Open Background Color")
opacity = input.int(80, "Background Transparency", minval = 0, maxval = 100)
markerSize = input.string("Normal", "Marker Size", options = ["Small", "Normal", "Large"])
markerSpacing = input.float(0.10, "Marker Candle Spacing", minval = 0.05, maxval = 2, step = 0.01, tooltip = "Fraction of the candle range used as padding. A minimum gap applies.")
showMarkerBackground = input.bool(true, "Show Marker Background")
showMarkerText = input.bool(true, "Show Marker Text")
showExecutionPoint = input.bool(true, "Show Execution Point")
executionPointSize = input.int(7, "Execution Point Size", minval = 6, maxval = 24)
executionPointColor = input.color(color.white, "Execution Point Color")
showConnection = input.bool(false, "Show Trade Connection")
connectionWidth = input.int(3, "Connection Line Width", minval = 1, maxval = 5)
connectionStyle = input.string("Dashed", "Connection Line Style", options = ["Solid", "Dashed", "Dotted"])
showAverage = input.bool(false, "Show Average Entry")
averageWidth = input.int(3, "Average Entry Line Width", minval = 1, maxval = 5)
averageColor = input.color(color.orange, "Average Entry Line Color")
markerTextSize = markerSize == "Small" ? size.small : markerSize == "Large" ? size.large : size.normal
connectionStroke = connectionStyle == "Solid" ? line.style_solid : connectionStyle == "Dotted" ? line.style_dotted : line.style_dashed
symbolOK = str.upper(syminfo.basecurrency) == "${plan.base}" and (syminfo.currency == "USD" or syminfo.currency == "USDC" or syminfo.currency == "USDT")
var array<int> starts = array.new<int>()
var array<int> ends = array.new<int>()
var array<int> outcomes = array.new<int>()
var int cursor = 0

var array<int> fillTimes = array.new<int>()
var array<float> fillPrices = array.new<float>()
var array<string> fillKinds = array.new<string>()
var array<string> fillSides = array.new<string>()
var array<string> fillHints = array.new<string>()
var int fillCursor = 0

var array<int> anchorTimes = array.new<int>()
var map<int, int> barOpens = map.new<int, int>()
var int anchorCursor = 0
var array<int> lineStarts = array.new<int>()
var array<int> lineEnds = array.new<int>()
var array<float> lineStartPrices = array.new<float>()
var array<float> lineEndPrices = array.new<float>()
var array<bool> lineIsAverage = array.new<bool>()
var int lineCursor = 0

readAnchors(string packed) =>
    for value in str.split(packed, ";")
        array.push(anchorTimes, int(str.tonumber(value)))

fillColor(string kind) =>
    switch kind
        "En" => #1849A9
        "Ad" => #73D8F7
        "Tp" => #11663D
        "Sl" => #A82336
        => #FFE073

readFills(string packed) =>
    for row in str.split(packed, ";")
        fields = str.split(row, ",")
        int fillTime = int(str.tonumber(array.get(fields, 0)))
        string priceText = array.get(fields, 1)
        string kind = array.get(fields, 2)
        string side = array.get(fields, 3)
        string direction = array.get(fields, 4)
        string hint = kind + " | " + direction + " | " + side + "\\n" + str.format_time(fillTime, "yyyy-MM-dd HH:mm:ss", "UTC") + " UTC | Fill: " + priceText
        array.push(fillTimes, fillTime)
        array.push(fillPrices, str.tonumber(priceText))
        array.push(fillKinds, kind)
        array.push(fillSides, side)
        array.push(fillHints, hint)

drawMarker(int barOpen, float markerPrice, string kind, bool above, string hint) =>
    color ink = not showMarkerBackground ? chart.fg_color : kind == "Ad" or kind == "Ex" ? #171B23 : color.white
    string badgeStyle = not showMarkerBackground ? label.style_none : not showMarkerText ? label.style_circle : above ? label.style_label_down : label.style_label_up
    label.new(barOpen, markerPrice, showMarkerText ? kind : "", xloc = xloc.bar_time, yloc = yloc.price, style = badgeStyle, color = fillColor(kind), textcolor = ink, size = markerTextSize, tooltip = hint)

readLines(string packed) =>
    for row in str.split(packed, ";")
        fields = str.split(row, ",")
        bool average = array.get(fields, 4) == "1"
        if average ? showAverage : showConnection
            array.push(lineStarts, int(str.tonumber(array.get(fields, 0))))
            array.push(lineStartPrices, str.tonumber(array.get(fields, 1)))
            array.push(lineEnds, int(str.tonumber(array.get(fields, 2))))
            array.push(lineEndPrices, str.tonumber(array.get(fields, 3)))
            array.push(lineIsAverage, average)

readBackground(string packed) =>
    for row in str.split(packed, ";")
        fields = str.split(row, ",")
        array.push(starts, int(str.tonumber(array.get(fields, 0))))
        array.push(ends, int(str.tonumber(array.get(fields, 1))))
        array.push(outcomes, int(str.tonumber(array.get(fields, 2))))

if barstate.isfirst
    if symbolOK
        if showExecutionPoint or showMarkerBackground or showMarkerText or showConnection or showAverage
${calls('readAnchors', times.map(value => [value]), '            ')}
        if showExecutionPoint or showMarkerBackground or showMarkerText
${calls('readFills', plan.markers, '            ')}
${calls('readBackground', plan.backgrounds)}
${lineRows.length ? '        if showConnection or showAverage\n' + calls('readLines', lineRows, '            ') : ''}
    else
        var table warning = table.new(position.top_right, 1, 1)
        table.cell(warning, 0, 0, "Select a ${plan.base} USD/USDC/USDT chart", text_color = color.white, bgcolor = color.red)

// Resolve each requested timestamp once, using the same confirmed candle for every drawing.
if symbolOK and barstate.isconfirmed and not na(time_close)
    while anchorCursor < array.size(anchorTimes) and array.get(anchorTimes, anchorCursor) < time_close
        int stamp = array.get(anchorTimes, anchorCursor)
        if time <= stamp
            map.put(barOpens, stamp, time)
        anchorCursor += 1
    int aboveCount = 0
    int belowCount = 0
    float gap = math.max((high - low) * markerSpacing, math.max(syminfo.mintick * 3, math.abs(close) * 0.00025))
    while fillCursor < array.size(fillTimes) and array.get(fillTimes, fillCursor) < time_close
        int fillTime = array.get(fillTimes, fillCursor)
        string side = array.get(fillSides, fillCursor)
        string kind = array.get(fillKinds, fillCursor)
        string hint = array.get(fillHints, fillCursor)
        int barOpen = map.get(barOpens, fillTime)
        if not na(barOpen) and showExecutionPoint
            label.new(barOpen, array.get(fillPrices, fillCursor), "●", xloc = xloc.bar_time, yloc = yloc.price, style = label.style_none, textcolor = executionPointColor, size = executionPointSize, tooltip = hint)
        if not na(barOpen) and (showMarkerBackground or showMarkerText) and (side == "Buy" or side == "Sell")
            bool above = side == "Sell"
            int lane = above ? aboveCount : belowCount
            float markerPrice = above ? high + gap * (1 + lane) : low - gap * (1 + lane)
            drawMarker(barOpen, markerPrice, kind, above, hint)
            if above
                aboveCount += 1
            else
                belowCount += 1
        fillCursor += 1

    while lineCursor < array.size(lineEnds) and array.get(lineEnds, lineCursor) < time_close
        int x1 = map.get(barOpens, array.get(lineStarts, lineCursor))
        int x2 = map.get(barOpens, array.get(lineEnds, lineCursor))
        if not na(x1) and not na(x2)
            bool average = array.get(lineIsAverage, lineCursor)
            line.new(x1, array.get(lineStartPrices, lineCursor), x2, array.get(lineEndPrices, lineCursor), xloc = xloc.bar_time, color = average ? averageColor : color.aqua, width = average ? averageWidth : connectionWidth, style = average ? line.style_solid : connectionStroke)
        lineCursor += 1

int seen = 0
if symbolOK and showBackground and not na(time_close)
    while cursor < array.size(ends) and array.get(ends, cursor) <= time
        cursor += 1
    int scan = cursor
    while scan < array.size(starts) and array.get(starts, scan) < time_close and seen != 16
        int mask = array.get(outcomes, scan)
        int outcome = showOpenBackground ? mask : mask % 8
        if outcome != 0
            bool single = outcome == 1 or outcome == 2 or outcome == 4 or outcome == 8
            seen := single and (seen == 0 or seen == outcome) ? outcome : 16
        scan += 1
color shade = switch seen
    1 => winBackground
    2 => lossBackground
    4 => beBackground
    8 => openBackground
    16 => color.orange
    => na
bgcolor(color.new(shade, opacity), title = "Trade holding period")
`;
  if (new TextEncoder().encode(source).length > PINE_SOURCE_LIMIT) {
    throw new Error('生成コードのサイズ上限を超えています。期間を分割してください。');
  }
  return source;
}

function openPineExport() {
  const dialog = document.getElementById('pine-export-dialog');
  const symbol = document.getElementById('pine-export-symbol');
  const previous = symbol.value;
  const symbols = [...new Set(load().filter(isCryptoTrade).map(trade => cryptoBaseAsset(trade.symbol)).filter(Boolean))].sort();
  symbol.replaceChildren(new Option('銘柄を選択', ''), ...symbols.map(value => new Option(value, value)));
  if (symbols.includes(previous)) symbol.value = previous;
  clearPineExport();
  if (!symbols.length) document.getElementById('pine-export-status').textContent = '出力に対応する暗号資産Tradeがありません。';
  dialog.showModal();
}

function clearPineExport() {
  document.getElementById('pine-export-source').value = '';
  document.getElementById('pine-export-summary').textContent = '';
  document.getElementById('pine-export-status').textContent = '';
  for (const id of ['pine-export-copy', 'pine-export-download']) document.getElementById(id).disabled = true;
}

function generatePineExport() {
  clearPineExport();
  const value = name => document.getElementById('pine-export-' + name).value;
  const status = document.getElementById('pine-export-status');
  try {
    const plan = buildPineExport(load(), { symbol: value('symbol'), start: value('start'), end: value('end'), zone: value('zone') });
    const excluded = Object.entries(plan.excluded).map(([reason, count]) => reason + ' ' + count + '件');
    const lineCount = plan.connections.length + plan.averages.length;
    const symbols = Object.entries(plan.symbolCounts).map(([raw, count]) => raw + ' ' + count + '件');
    const formatFill = time => time === null ? '—'
      : new Date(time + PINE_EXPORT_ZONES[plan.zone] * 60000).toISOString().slice(0, 19).replace('T', ' ');
    document.getElementById('pine-export-summary').textContent = [
      `対象ベース資産：${plan.base}`,
      `対象期間 ${plan.start} ～ ${plan.end}（${plan.zone}）`,
      `対象Trade ${plan.trades}件（Closed ${plan.closed}・Open ${plan.open}）`,
      `保存銘柄内訳：${symbols.join(' / ') || '—'}`,
      `最古の出力約定日時：${formatFill(plan.firstFill)}`,
      `最新の出力約定日時：${formatFill(plan.lastFill)}`,
      `出力対象外 ${Object.values(plan.excluded).reduce((sum, count) => sum + count, 0)}件${excluded.length ? '（' + excluded.join('、') + '）' : ''}`,
      `出力Event ${plan.markers.length}件（期間外 ${plan.outside}件・日時／価格不足で描画不可 ${plan.missingMarkers}件）`,
      `Label ${plan.markers.length * PINE_LABELS_PER_FILL}/500（マーカー・約定点を表示時）、Line ${lineCount}/500（両設定ON時）、背景区間 ${plan.backgrounds.length}/${PINE_BACKGROUND_LIMIT}`,
    ].join('\n');
    const source = renderPineExport(plan);
    document.getElementById('pine-export-source').value = source;
    for (const id of ['pine-export-copy', 'pine-export-download']) document.getElementById(id).disabled = false;
    status.textContent = '生成しました。描画上限以内です。';
  } catch (error) { status.textContent = error.message; }
}

async function copyPineExport() {
  const field = document.getElementById('pine-export-source');
  const source = field.value;
  if (!source) return;
  const status = document.getElementById('pine-export-status');
  try {
    await navigator.clipboard.writeText(source);
    if (field.value === source) status.textContent = 'コピーしました。';
  } catch {
    if (field.value !== source) return;
    field.focus();
    field.select();
    status.textContent = '自動コピーに失敗しました。選択したコードを手動でコピーしてください。';
  }
}

function downloadPineExport() {
  const source = document.getElementById('pine-export-source').value;
  if (!source) return;
  const url = URL.createObjectURL(new Blob([source], { type: 'text/plain;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'trading-journal-' + document.getElementById('pine-export-symbol').value.replace(/[^\w.-]/g, '-') + '.pine';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
