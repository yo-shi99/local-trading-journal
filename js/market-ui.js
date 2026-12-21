const MARKET_JST = new Intl.DateTimeFormat('ja-JP', {
  timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const MARKET_GAP_LABELS = {
  [MARKET_STATUS.pending]: '未取得', [MARKET_STATUS.missing]: 'API応答に該当足なし',
  [MARKET_STATUS.expired]: 'Binance OIの提供範囲外',
  [MARKET_STATUS.invalid]: '値・識別子・終了時刻の検証に失敗',
};
const MARKET_SYNC_LABELS = {
  success: '同期完了', partial: '部分取得', network: '通信失敗', offline: 'オフライン',
  'rate-limit': 'レート制限', denied: 'アクセス制限', http: 'HTTPエラー',
  api: 'APIエラー', quota: '容量不足', storage: '保存失敗',
};
let marketViewRun = 0;
let marketViewScheduled = false;

function marketDateLabel(value) {
  return Number.isFinite(value) ? MARKET_JST.format(value) : '—';
}

function marketSizeLabel(value) {
  return Number.isFinite(value) ? `${(value / 1048576).toLocaleString('ja-JP', { maximumFractionDigits: 2 })} MiB` : '—';
}

// Subtract sorted half-open observed spans from the requested spans.
function marketUncovered(wanted, observed) {
  const result = [];
  const known = marketMergeRanges(observed);
  let index = 0;
  for (const [from, to] of marketMergeRanges(wanted)) {
    let cursor = from;
    while (index < known.length && known[index][1] <= cursor) index++;
    while (index < known.length && known[index][0] < to) {
      const [start, end] = known[index];
      if (start > cursor) result.push([cursor, start]);
      cursor = Math.max(cursor, end);
      if (cursor >= to) break;
      index++;
    }
    if (cursor < to) result.push([cursor, to]);
  }
  return result;
}

function marketSummary(series, rows, status, plan, now) {
  const rejections = new Map();
  const attempted = rows.flatMap(row => row.attempted);
  for (const row of rows) for (const [from, to, reason] of row.spans) {
    if (!rejections.has(reason)) rejections.set(reason, []);
    rejections.get(reason).push([from, to]);
  }
  const wanted = [...(status.requested || []), ...plan.map(([from, to]) =>
    [Math.ceil(from / series.step) * series.step, marketFloor(to, series.step)])];
  const expired = series.id === 'binance-oi' ? marketMergeRanges([
    ...(status.expiredRanges || []),
    ...wanted.map(([from, to]) => [from, Math.min(to, marketOiRetentionStart(now))]),
  ]) : [];
  const valid = expired.length ? marketUncovered(attempted, rows.flatMap(row => row.spans)) : [];
  const unavailable = expired.length ? marketUncovered(expired, valid) : [];
  if (unavailable.length) rejections.set(MARKET_STATUS.expired, [
    ...(rejections.get(MARKET_STATUS.expired) || []), ...unavailable,
  ]);
  const pending = marketUncovered(wanted, [...attempted, ...expired]);
  if (pending.length) rejections.set(MARKET_STATUS.pending, pending);
  const retryRanges = rows.flatMap(row => (row.retries || []).map(([from, to, count, next]) =>
    [row.day + from * series.step, row.day + to * series.step, count, next]));
  let retryIndex = 0;
  const spans = [];
  const sorted = [...rejections.entries()].flatMap(([reason, ranges]) =>
    (reason === MARKET_STATUS.expired ? marketMergeRanges(ranges) : marketUncovered(ranges, expired))
      .map(([from, to]) => ({ from, to, reason }))).sort((a, b) => a.from - b.from);
  for (const span of sorted) {
    if (!marketIsGap(span.reason)) { spans.push(span); continue; }
    let cursor = span.from;
    while (retryIndex < retryRanges.length && retryRanges[retryIndex][1] <= cursor) retryIndex++;
    while (cursor < span.to) {
      const run = retryRanges[retryIndex];
      if (!run || run[0] >= span.to) { spans.push({ ...span, from: cursor }); break; }
      if (run[0] > cursor) {
        spans.push({ ...span, from: cursor, to: run[0] });
        cursor = run[0];
      }
      const end = Math.min(span.to, run[1]);
      spans.push({ ...span, from: cursor, to: end, count: run[2], next: run[3] });
      cursor = end;
      if (cursor === run[1]) retryIndex++;
    }
  }
  const oldestActionable = spans.find(span => span.reason !== MARKET_STATUS.expired &&
    span.to > marketOiRetentionStart(now));
  const oiDays = oldestActionable ? Math.max(0, Math.floor((now - Math.max(oldestActionable.from,
    marketOiRetentionStart(now))) / MARKET_DAY)) : 0;
  return {
    spans, oiDays,
    count: rows.reduce((sum, row) => sum + row.count, 0),
    first: rows.find(row => row.first !== null)?.first ?? null,
    last: rows.findLast(row => row.last !== null)?.last ?? null,
  };
}

function openMarketData() {
  const dialog = document.getElementById('market-dialog');
  if (!dialog.open) dialog.showModal();
  void marketRender(true);
}

async function marketRender(loadOffset = false) {
  const dialog = document.getElementById('market-dialog');
  if (!dialog.open) return;
  const generation = ++marketViewRun;
  const controls = id => document.getElementById('market-' + id);
  const busy = Boolean(marketSyncController) || marketUtilityBusy;
  for (const id of ['now', 'range', 'range-resume', 'backup', 'restore', 'offset-save']) controls(id).disabled = busy;
  controls('pause').disabled = !marketSyncController || marketSyncController.signal.aborted;
  controls('status').textContent = marketProgress || marketSyncResult || (busy ? '準備中…' : '待機中');
  try {
    const [rows, sync, rangeSync, offset, storage, persisted, ...statuses] = await Promise.all([
      marketIndex(), marketSetting('sync'), marketSetting('range-sync'), marketSetting('offset'), navigator.storage?.estimate?.().catch(() => null),
      navigator.storage?.persisted?.().catch(() => null), ...MARKET_SYNC_ORDER.map(id => marketSetting(id)),
    ]);
    if (!dialog.open || generation !== marketViewRun) return;
    if (loadOffset) controls('offset').value = offset ?? 540;
    const start = marketTradeStart(load(), offset ?? 540);
    const planned = start === null ? sync?.start ?? null : Math.min(sync?.start ?? start, start);
    const now = Date.now();
    if (typeof monitorRender === 'function') void monitorRender();
    const plan = planned === null ? [] : [[planned, now]];
    controls('plan').textContent = planned === null ? 'BTCトレードの登録待ち' : marketDateLabel(planned);
    controls('attempt').textContent = marketDateLabel(sync?.lastAttempt);
    const pendingRange = rangeSync?.range || sync?.range;
    controls('range-resume').hidden = !pendingRange;
    controls('range-info').textContent = pendingRange
      ? `再開待ちの期間 ${marketDateLabel(pendingRange.from)} ～ ${marketDateLabel(pendingRange.to)}` : '';
    controls('last').textContent = marketDateLabel(sync?.lastSuccess);
    controls('resume').textContent = sync?.paused ? '同期を中断しています。「今すぐ同期」で再開できます。' : '';
    controls('size').textContent = marketSizeLabel(rows.reduce((sum, row) => sum + row.bytes, 0));
    controls('quota').textContent = `${marketSizeLabel(storage?.usage)} / ${marketSizeLabel(storage?.quota)}`;
    controls('persisted').textContent = persisted === true ? '許可済み' : persisted === false ? '未許可' : '取得できません';
    controls('series').replaceChildren(...MARKET_SYNC_ORDER.map((id, index) => {
      const series = MARKET_SERIES[id], status = statuses[index] || {};
      const report = marketSummary(series, rows.filter(row => row.series === id), status, plan, now);
      const card = document.createElement('section');
      card.className = 'market-card';
      const warning = report.oiDays >= 28 ? '最終警告' : report.oiDays >= 25 ? '警告' : report.oiDays >= 14 ? '注意' : '';
      const retry = status.retryAt > now ? ` · 再試行可能 ${marketDateLabel(status.retryAt)}` : '';
      card.innerHTML = `<h3>${series.label} · ${series.step / MARKET_MINUTE}分</h3>
        <p>${report.count.toLocaleString('ja-JP')}件 · ${marketDateLabel(report.first)} ～ ${marketDateLabel(report.last)}</p>
        <p>通常同期の最終成功 ${marketDateLabel(status.lastSuccess)} · ${MARKET_SYNC_LABELS[status.code] || '未実行'}${retry}</p>
        ${status.message ? `<p>${escHtml(status.message)}</p>` : ''}
        ${id === 'binance-oi' && warning ? `<p class="market-warning">${warning}：取得可能期間内に${report.oiDays}日前の未取得・欠損があります。</p>` : ''}`;
      if (report.spans.length) {
        const details = document.createElement('details');
        const label = document.createElement('summary');
        label.textContent = `欠損・未取得 ${report.spans.length.toLocaleString('ja-JP')}区間`;
        details.append(label);
        details.addEventListener('toggle', () => {
          if (!details.open || details.children.length > 1) return;
          const list = document.createElement('ul');
          let visible = 0;
          const more = document.createElement('button');
          more.type = 'button';
          more.textContent = '次の100区間';
          const append = () => {
            for (const { from, to, reason, count, next } of report.spans.slice(visible, visible + 100)) {
              const li = document.createElement('li');
              li.textContent = `${marketDateLabel(from)} ～ ${marketDateLabel(to)}（終了を含まない） · ${MARKET_GAP_LABELS[reason]}`;
              if (marketIsGap(reason)) {
                li.textContent += count === undefined ? ' · 再取得履歴なし'
                  : ` · 自動再取得 ${count}/5回 · ${next === null ? '自動再取得終了（期間指定で再取得可）'
                    : '次回可能 ' + marketDateLabel(next)}`;
              }
              list.append(li);
            }
            visible += 100;
            more.hidden = visible >= report.spans.length;
          };
          more.addEventListener('click', append);
          details.append(list, more);
          append();
        });
        card.append(details);
      }
      return card;
    }));
  } catch (error) {
    if (generation === marketViewRun) controls('status').textContent = '市場データの読み込みに失敗しました。';
  }
}

document.addEventListener('market-data-change', () => {
  const dialog = document.getElementById('market-dialog');
  if (!dialog.open) return;
  document.getElementById('market-status').textContent = marketProgress || marketSyncResult || '処理中…';
  // Keep gap disclosures and form focus intact during long backfills.
  if (marketProgress || marketViewScheduled) return;
  marketViewScheduled = true;
  setTimeout(() => { marketViewScheduled = false; void marketRender(); }, 0);
});

async function marketUtility(task, success) {
  if (marketUtilityBusy || marketSyncController) return;
  marketUtilityBusy = true;
  marketChanged();
  try {
    await marketExclusive(async () => { await task(); marketSyncResult = success; },
      () => { marketSyncResult = '別タブで市場データを処理中です'; });
  } catch (error) {
    marketSyncResult = error.name === 'QuotaExceededError' ? '容量不足で停止しました。保存済み分は保持しています。' : error.message;
  } finally {
    marketProgress = '';
    marketUtilityBusy = false;
    marketChanged();
  }
}

// Reserve the utility slot before opening the native picker. Its visibility
// events can arrive before either change or cancel.
let marketRestorePicking = false;

function marketBeginRestoreSelection(fileInput) {
  if (marketUtilityBusy || marketSyncController) return;
  marketRestorePicking = true;
  marketUtilityBusy = true;
  marketProgress = '復元するファイルを選択中…';
  marketChanged();
  try { fileInput.click(); }
  catch (error) {
    marketCancelRestoreSelection();
    marketSyncResult = error.message || 'ファイル選択画面を開けませんでした';
    marketChanged();
  }
}

function marketCancelRestoreSelection() {
  if (!marketRestorePicking) return;
  marketRestorePicking = false;
  marketUtilityBusy = false;
  marketProgress = '';
  marketChanged();
}

async function marketRestoreSelected(file) {
  const reserved = marketRestorePicking;
  marketRestorePicking = false;
  const dialog = document.getElementById('market-restore-dialog');
  const field = id => document.getElementById('market-restore-' + id);
  if (dialog.open && field('close').disabled) return;
  const report = marketRestoreReport();
  const status = field('status');
  let error = null;
  const busy = !reserved && (marketUtilityBusy || marketSyncController);
  if (!busy) marketUtilityBusy = true;
  field('filename').textContent = file.name;
  field('details').hidden = true;
  field('reason').textContent = '';
  field('close').disabled = true;
  status.textContent = 'ファイルを検証中…';
  if (!dialog.open) dialog.showModal();
  try {
    if (busy) throw new Error('同期または市場データの処理が進行中です。完了後に同じファイルを選び直してください。');
    await marketExclusive(() => marketRestoreBackup(file, report, message => { status.textContent = message; }), () => {
      throw new Error('別タブで市場データを処理中です。完了後に同じファイルを選び直してください。');
    });
  } catch (failure) {
    error = failure;
  } finally {
    if (!busy) {
      marketProgress = '';
      marketUtilityBusy = false;
    }
    const saved = report.added + report.repaired + report.metadata;
    const unprocessed = report.validated ? report.read - saved - report.skipped - report.failed : null;
    const counts = { read: report.validated ? report.read : null, saved,
      added: report.added, skipped: report.skipped, repaired: report.repaired, metadata: report.metadata,
      errors: error ? 1 : 0, failed: report.failed, remaining: unprocessed };
    for (const [id, value] of Object.entries(counts)) {
      field(id).textContent = value === null ? '未確定' : value.toLocaleString('ja-JP') + '件';
    }
    status.textContent = error ? (saved ? '復元は一部保存して停止しました' : '復元に失敗しました') : '復元が完了しました';
    if (error) {
      const reason = error.name === 'QuotaExceededError' ? 'ブラウザの保存容量が不足しています。' : error.message;
      const retry = report.validated ? '原因を解消した後、同じファイルを再実行できます。保存済み分は保持されます。'
        : '排他や容量の問題を解消するか、有効なバックアップを選び直してください。';
      field('reason').textContent = `${reason} ${retry}`;
    }
    field('details').hidden = false;
    field('close').disabled = false;
    field('close').focus();
    marketChanged();
    if ((report.added || report.repaired || report.metadata) && typeof monitorAfterMarketChange === 'function') monitorAfterMarketChange();
  }
}

function marketManualRange(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const from = marketWallTime(form.elements.from.value, 540);
  const to = marketWallTime(form.elements.to.value, 540);
  if (from === null || to === null || from < 0 || from >= to || to > Date.now()) {
    marketSyncResult = '日本時間で開始・終了を入力してください。終了は開始より後、現在以前です。';
    marketChanged();
    return;
  }
  void marketSync({ range: { from, to } });
}

function initMarketControls() {
  const byId = id => document.getElementById('market-' + id);
  byId('now').onclick = () => void marketSync();
  byId('range-resume').onclick = () => void marketSync({ resumeRange: true });
  byId('pause').onclick = () => { marketPause(); byId('pause').disabled = true; };
  byId('range-form').onsubmit = marketManualRange;
  byId('offset-form').onsubmit = event => {
    event.preventDefault();
    const offset = byId('offset').valueAsNumber;
    if (!Number.isInteger(offset) || Math.abs(offset) > 840) return;
    void marketUtility(async () => {
      await marketSetting('offset', offset);
      marketOffset = offset;
      marketObservedStart = null;
    }, '取引日時のUTCオフセットを保存しました。次回の同期から適用します。');
  };
  byId('persist').onclick = async () => {
    const allowed = await navigator.storage?.persist?.().catch(() => false);
    marketSyncResult = allowed ? '永続ストレージが許可されました' : '永続ストレージは許可されませんでした';
    marketChanged();
  };
  byId('backup').onclick = () => void marketUtility(marketDownloadBackup, '市場データのバックアップを書き出しました');
  const fileInput = byId('file');
  byId('restore').onclick = () => marketBeginRestoreSelection(fileInput);
  fileInput.addEventListener('cancel', marketCancelRestoreSelection);
  fileInput.onchange = () => {
    const file = fileInput.files[0];
    fileInput.value = '';
    if (file) void marketRestoreSelected(file);
    else marketCancelRestoreSelection();
  };
  byId('restore-dialog').addEventListener('cancel', event => {
    if (byId('restore-close').disabled) event.preventDefault();
  });
}

initMarketControls();
