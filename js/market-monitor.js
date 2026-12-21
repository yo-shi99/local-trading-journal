// Connection details are intentionally fixed. The credential is stored only
// under monitor-auth in the market DB, outside both backup exporters.
const MONITOR_REPO = 'yo-shi99/local-trading-journal-monitor';
const MONITOR_API = 'https://api.github.com/repos/' + MONITOR_REPO;
const MONITOR_API_VERSION = '2026-03-10';
const MONITOR_WORKFLOW = '/actions/workflows/market-monitor.yml';
const MONITOR_LOCK = 'trading-journal-market-monitor-client';
let monitorBusy = false;
let monitorMessage = '';

class MonitorConnectionError extends Error {
  constructor(message, retryAt = 0, ambiguous = false) {
    super(message);
    this.retryAt = retryAt;
    this.ambiguous = ambiguous;
  }
}

async function monitorApi(token, path, body) {
  let response;
  try {
    response = await fetch(MONITOR_API + path, {
      method: body ? 'POST' : 'GET',
      headers: { Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + token,
        'X-GitHub-Api-Version': MONITOR_API_VERSION,
        ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      credentials: 'omit', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(8_000),
    });
  } catch {
    throw new MonitorConnectionError('GitHubに接続できません。通信状態を確認してください。', 0, Boolean(body));
  }
  if (response.ok) {
    if (response.status === 204) return null;
    try { return await response.json(); }
    catch {
      throw new MonitorConnectionError('GitHubの応答を読み取れませんでした。', 0, Boolean(body));
    }
  }
  if (response.status === 401) throw new MonitorConnectionError('GitHubのPATが無効、期限切れ、または失効しています。');
  if (response.status === 429 || (response.status === 403 &&
      (response.headers.has('Retry-After') || response.headers.get('X-RateLimit-Remaining') === '0'))) {
    const now = Date.now();
    const after = Number(response.headers.get('Retry-After'));
    const reset = Number(response.headers.get('X-RateLimit-Reset'));
    throw new MonitorConnectionError('GitHub APIのレート制限です。時間をおいて再確認してください。',
      Math.max(now + 15 * MARKET_MINUTE, now + (after || 0) * 1000, (reset || 0) * 1000));
  }
  if ([403, 404].includes(response.status)) {
    throw new MonitorConnectionError('GitHubにアクセスできません。非公開リポジトリ、Actions権限、PATの対象・有効期限を確認してください。');
  }
  throw new MonitorConnectionError('GitHub APIが監視の処理を完了できませんでした（HTTP ' + response.status + '）。',
    0, Boolean(body) && response.status >= 500);
}

async function monitorCheckConnection(token) {
  const repo = await monitorApi(token, '');
  if (repo?.full_name !== MONITOR_REPO || repo.private !== true || repo.default_branch !== 'main') {
    throw new MonitorConnectionError('指定の非公開リポジトリと既定ブランチ main を確認できません。');
  }
  const workflow = await monitorApi(token, MONITOR_WORKFLOW);
  if (workflow?.state !== 'active' || workflow.path !== '.github/workflows/market-monitor.yml') {
    throw new MonitorConnectionError('非公開リポジトリの監視ワークフローが有効になっていません。');
  }
}

async function monitorSnapshot(enabled, now = Date.now()) {
  const [rows, sync, oi] = await Promise.all([marketIndex(), marketSetting('sync'), marketSetting('binance-oi')]);
  const latest = MONITOR_SERIES.map(id => rows.reduce((max, row) =>
    row.series === id && row.last !== null ? Math.max(max ?? 0, row.last) : max, null));
  const plan = sync?.start < now ? [[sync.start, now]] : [];
  const summary = marketSummary(MARKET_SERIES['binance-oi'], rows.filter(row => row.series === 'binance-oi'), oi || {}, plan, now);
  const expired = marketMergeRanges(summary.spans.filter(span => span.reason === MARKET_STATUS.expired)
    .map(({from,to}) => [from,to])).at(-1) ?? null;
  const missing = monitorEncodeGaps(summary.spans.filter(span => span.reason !== MARKET_STATUS.expired)
    .map(({from,to}) => [from,to]), now);
  const status = plan.length ? (oi?.code === 'success' ? 'tracking'
    : oi?.code === 'partial' || !oi?.code ? 'partial' : 'failed')
    : oi?.requested?.length ? 'range' : 'idle';
  return validateMonitorSnapshot({ version:2, at:now, latest, missing, expired, status, enabled }, now);
}

function monitorShouldSend(before, after, now, manual = false) {
  if (!before || before.version !== after.version || before.enabled !== after.enabled ||
      monitorMode(before.status) !== monitorMode(after.status) ||
      (before.expired?.[0] ?? null) !== (after.expired?.[0] ?? null) || now - before.at >= MONITOR_DAY) return true;
  const old = monitorRisk(before, now);
  const next = monitorRisk(after, now);
  const deadlineChanged = old.level && next.level && old.oldest && next.oldest &&
    Math.abs(old.oldest.start - next.oldest.start) >= MONITOR_DAY;
  return old.level !== next.level || Boolean(old.expired.length) !== Boolean(next.expired.length) ||
    old.insufficient !== next.insufficient || Boolean(deadlineChanged) || (manual && now - before.at >= MARKET_MINUTE);
}

async function monitorDispatch(token, pending) {
  const { requestId, mode, snapshot } = pending;
  const inputs = { mode, request_id:requestId };
  if (snapshot) inputs.snapshot = JSON.stringify(snapshot);
  const receipt = await monitorApi(token, MONITOR_WORKFLOW + '/dispatches', {
    ref:'main', inputs,
  });
  const id = Number.isSafeInteger(receipt?.workflow_run_id) && receipt.workflow_run_id > 0 ? receipt.workflow_run_id : null;
  return { ...pending, id, acceptedAt:Date.now() };
}

async function monitorRun(token, pending) {
  const { id, title } = pending;
  if (Number.isSafeInteger(id) && id > 0) {
    const run = await monitorApi(token, '/actions/runs/' + id);
    if (run?.display_title !== title || run.event !== 'workflow_dispatch' || run.id !== id) {
      throw new MonitorConnectionError('GitHubの実行と要求を照合できませんでした。');
    }
    return run;
  }
  // API deployments that still return 204 can be matched by the unique title.
  const {workflow_runs: runs} = await monitorApi(token, MONITOR_WORKFLOW + '/runs?event=workflow_dispatch&per_page=30');
  return runs?.find(run => run.display_title === title && Number.isSafeInteger(run.id) && run.id > 0);
}

async function monitorConfirm(token, delivery, poll) {
  let pending = delivery.pending;
  if (!pending) return delivery;
  for (const delay of poll ? [0, 2500, 5000] : [0]) {
    if (delay) await new Promise(resolve => setTimeout(resolve, delay));
    const run = await monitorRun(token, pending);
    pending = { ...pending, lastChecked:Date.now() };
    if (run && !pending.acceptedAt) {
      pending = { ...pending, id:run.id, acceptedAt:Date.parse(run.created_at) || Date.now() };
      delivery = { ...delivery, ...(pending.mode === 'update' ? { sentAt:pending.acceptedAt } : {}) };
    }
    delivery = { ...delivery, pending };
    if (run?.status !== 'completed') {
      if (Date.now() - (pending.acceptedAt || pending.requestedAt) < 30 * MARKET_MINUTE) continue;
      return { ...delivery, pending:null, error:'GitHubの反映を確認できませんでした。ワークフローを確認してください。',
        retryAt:Date.now() + 15 * MARKET_MINUTE };
    }
    const { jobs } = await monitorApi(token, '/actions/runs/' + run.id + '/jobs');
    const processed = jobs?.some(job => job.steps?.some(step => step.name === '監視状態の処理' && step.conclusion === 'success'));
    const notified = jobs?.some(job => job.steps?.some(step => step.name === '意図的な監視通知' && step.conclusion === 'failure'));
    if (processed && pending.mode === 'test' && run.conclusion === 'failure' && notified) {
      monitorMessage = 'テスト通知用の失敗を確認しました。GitHubの通知またはメールを確認してください。';
      return { ...delivery, pending:null, error:'', retryAt:0 };
    }
    if (processed && pending.mode === 'update' && run.conclusion === 'success') {
      if (jobs.some(job => job.steps?.some(step => step.name === '新しい状態が保存済み' && step.conclusion === 'success'))) {
        return { ...delivery, pending:null, error:'GitHub側に新しい状態があるため、この更新は置き換えられませんでした。',
          retryAt:Date.now() + 15 * MARKET_MINUTE };
      }
      monitorMessage = '非公開リポジトリへの反映を確認しました。';
      return { ...delivery, pending:null, error:'', retryAt:0, confirmedAt:Date.now(), snapshot:pending.snapshot };
    }
    return { ...delivery, pending:null, error:'GitHubは要求を受け付けましたが、監視側の処理が失敗・中断しました。',
      retryAt:Date.now() + 15 * MARKET_MINUTE };
  }
  monitorMessage = pending.acceptedAt ? 'GitHubが受け付けました。監視側の反映は確認待ちです。'
    : 'GitHubが要求を受理したか確認待ちです。';
  return delivery;
}

async function monitorProcess(operation = 'automatic', authOverride) {
  if (operation === 'automatic' && !(await marketSetting('monitor-auth').catch(() => null))?.token) return;
  if (monitorBusy) return;
  monitorBusy = true;
  if (operation !== 'automatic') monitorMessage = '';
  void monitorRender();
  try {
    if (!navigator.locks?.request) throw new MonitorConnectionError('このブラウザでは通知設定のタブ間排他を利用できません。');
    await navigator.locks.request(MONITOR_LOCK, { ifAvailable:true }, async lock => {
      if (!lock) {
        monitorMessage = '別タブで監視情報を処理中です。';
        return;
      }
      let auth = await marketSetting('monitor-auth') || { enabled:false };
      let delivery = await marketSetting('monitor-delivery') || {};
      try {
        if (operation === 'delete') {
          await marketSetting('monitor-auth', { enabled:false });
          await marketSetting('monitor-delivery', {
            ...delivery, pending:null, retryAt:0,
            error:delivery.snapshot?.enabled || delivery.pending?.snapshot?.enabled || auth.enabled
              ? '端末のPATを削除しました。監視が有効な可能性があります。GitHub側でワークフローを無効にしてください。' : '',
          });
          monitorMessage = '端末の認証情報を削除しました。';
          return;
        }
        if (operation === 'settings') {
          const prior = auth;
          auth = { enabled:authOverride.enabled, token:authOverride.token || prior.token };
          if (auth.token && !/^github_pat_[a-zA-Z0-9_]{20,250}$/.test(auth.token)) {
            throw new MonitorConnectionError('Fine-grained PATの形式を確認してください。');
          }
          if (auth.enabled && !auth.token) throw new MonitorConnectionError('有効にするにはFine-grained PATを登録してください。');
          if (authOverride.token && authOverride.token !== prior.token) delivery = { ...delivery, retryAt:0, error:'' };
          await marketSetting('monitor-auth', auth);
          await marketSetting('monitor-delivery', delivery);
          monitorMessage = '端末の通知設定を保存しました。';
        }
        if (!auth.token) {
          if (['connect','manual','test','confirm'].includes(operation)) throw new MonitorConnectionError('GitHubのPATを設定してください。');
          return;
        }
        if (delivery.retryAt > Date.now() && operation !== 'settings') {
          if (operation !== 'automatic') monitorMessage = '再試行の待機時間中です。';
          return;
        }
        if (operation === 'connect') {
          await monitorCheckConnection(auth.token);
          monitorMessage = '非公開リポジトリとワークフローを確認しました。書き込みと通知先はテスト通知で確認できます。';
          await marketSetting('monitor-delivery', { ...delivery, error:'', retryAt:0 });
          return;
        }
        if (delivery.pending) {
          if (operation === 'automatic' && Date.now() - (delivery.pending.lastChecked || 0) < MARKET_MINUTE) return;
          delivery = await monitorConfirm(auth.token, delivery, operation !== 'automatic');
          await marketSetting('monitor-delivery', delivery);
          if (delivery.snapshot?.enabled === false && !delivery.pending && !delivery.error) {
            await marketSetting('monitor-dispatched-enabled', false);
          }
          if (delivery.pending || delivery.error || (operation === 'confirm' &&
              auth.enabled === Boolean(delivery.snapshot?.enabled))) return;
        } else if (operation === 'confirm') {
          monitorMessage = '確認待ちの実行はありません。';
          return;
        }
        const desiredDisable = !auth.enabled && (delivery.snapshot?.enabled ||
          Boolean(await marketSetting('monitor-dispatched-enabled')) ||
          (operation === 'settings' && delivery.snapshot?.enabled !== false));
        const test = operation === 'test';
        if (!auth.enabled && !desiredDisable && !test) return;
        if (test && delivery.lastTestAt && Date.now() - delivery.lastTestAt < MARKET_MINUTE) {
          monitorMessage = 'テスト通知は1分間隔で実行できます。';
          return;
        }
        const snapshot = test ? null : await monitorSnapshot(auth.enabled);
        if (!test && !desiredDisable && !monitorShouldSend(delivery.snapshot, snapshot, snapshot.at, operation === 'manual')) {
          if (operation === 'manual') monitorMessage = '監視情報は反映済みです。短時間の重複送信を省略しました。';
          return;
        }
        // Verify repository privacy before submitting any metadata.
        await monitorCheckConnection(auth.token);
        const mode = test ? 'test' : 'update';
        const requestId = crypto.randomUUID();
        let pending = { mode, requestId, title:`LTJ ${mode} ${requestId}`, snapshot, requestedAt:Date.now() };
        delivery = { ...delivery, pending, error:'', retryAt:0 };
        await marketSetting('monitor-delivery', delivery);
        if (!test && snapshot.enabled) await marketSetting('monitor-dispatched-enabled', true);
        try { pending = await monitorDispatch(auth.token, pending); }
        catch (error) {
          if (!error.ambiguous) delivery = { ...delivery, pending:null };
          throw error;
        }
        delivery = { ...delivery, pending, error:'', retryAt:0,
          ...(test ? { lastTestAt:pending.acceptedAt } : { sentAt:pending.acceptedAt }) };
        await marketSetting('monitor-delivery', delivery);
        delivery = await monitorConfirm(auth.token, delivery, true);
        await marketSetting('monitor-delivery', delivery);
        if (delivery.snapshot?.enabled === false) await marketSetting('monitor-dispatched-enabled', false);
      } catch (error) {
        const message = error instanceof MonitorConnectionError ? error.message
          : '監視情報の保存またはGitHub応答の確認に失敗しました。';
        monitorMessage = message;
        await marketSetting('monitor-delivery', { ...delivery, error:message,
          retryAt:error.retryAt || Date.now() + 15 * MARKET_MINUTE }).catch(() => {});
      }
    });
  } catch (error) {
    monitorMessage = error instanceof MonitorConnectionError ? error.message : '端末の監視設定を読み込めませんでした。';
  } finally {
    monitorBusy = false;
    void monitorRender();
  }
}

function monitorAfterMarketChange() {
  void monitorProcess('automatic');
}

const monitorField = id => document.getElementById('monitor-' + id);
let monitorViewVersion = 0;
let monitorFormDirty = false;

async function monitorRender() {
  if (!document.getElementById('market-monitor-panel').open) return;
  const version = ++monitorViewVersion;
  const form = monitorField('form');
  for (const control of [...form.elements, ...document.querySelectorAll('[data-monitor-action]')]) {
    control.disabled = monitorBusy;
  }
  monitorField('message').textContent = monitorBusy ? 'GitHubの処理を確認中…' : monitorMessage;
  try {
    const [auth, delivery, snapshot, dispatched] = await Promise.all([
      marketSetting('monitor-auth'), marketSetting('monitor-delivery'), monitorSnapshot(true),
      marketSetting('monitor-dispatched-enabled'),
    ]);
    if (version !== monitorViewVersion) return;
    if (!monitorFormDirty) monitorField('enabled').checked = Boolean(auth?.enabled);
    monitorField('token').placeholder = auth?.token ? '••••••••（登録済み）' : '未登録';
    monitorField('state').textContent = delivery?.pending ? (delivery.pending.acceptedAt ? 'GitHub受付済み・反映確認待ち' : 'GitHub受付の確認待ち')
      : auth?.enabled ? (delivery?.snapshot?.enabled ? '有効・反映確認済み' : '有効・未反映')
      : (delivery?.snapshot?.enabled || dispatched) ? '端末は無効・GitHub側の停止は未確認' : '無効';
    const risk = monitorRisk(snapshot, Date.now());
    monitorField('level').textContent = snapshot.status === 'idle' ? '監視対象未設定'
      : risk.insufficient ? '監視情報不足' : MONITOR_LEVEL[risk.level];
    monitorField('known-expiry').textContent = snapshot.expired
      ? `${marketDateLabel(snapshot.expired[0])} ～ ${marketDateLabel(snapshot.expired[1])}（終了を含まない）` : 'なし';
    monitorField('remaining').textContent = risk.insufficient || snapshot.status === 'idle' ? '判定不可'
      : risk.remaining === null ? '現在の欠損なし' : `${risk.remaining}日`;
    monitorField('sent').textContent = marketDateLabel(delivery?.sentAt);
    monitorField('confirmed').textContent = marketDateLabel(delivery?.confirmedAt);
    monitorField('error').textContent = delivery?.error || '';
  } catch {
    if (version === monitorViewVersion) monitorField('error').textContent = '端末の監視情報を読み込めませんでした。';
  }
}

document.getElementById('market-monitor-panel').addEventListener('toggle', () => void monitorRender());
monitorField('form').addEventListener('input', () => { monitorFormDirty = true; });
monitorField('form').addEventListener('submit', event => {
  event.preventDefault();
  if (monitorBusy) return;
  const token = monitorField('token').value.trim();
  const enabled = monitorField('enabled').checked;
  monitorField('token').value = '';
  monitorFormDirty = false;
  void monitorProcess('settings', { token, enabled });
});
for (const button of document.querySelectorAll('[data-monitor-action]')) {
  button.addEventListener('click', () => {
    if (button.dataset.monitorAction === 'delete') {
      monitorField('token').value = '';
      monitorFormDirty = false;
    }
    void monitorProcess(button.dataset.monitorAction);
  });
}
