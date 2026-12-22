const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const { sendMarketPush, openSubscription } = require('./push.cjs');
const { monitorAccept, monitorDecide, validateMonitorSnapshot } = require('./policy.js');

const repository = 'yo-shi99/local-trading-journal-monitor';
const stateRef = 'refs/heads/monitor-state';
const git = (args, input) => execFileSync('git', args, { input, encoding:'utf8', maxBuffer:64 * 1024,
  stdio:[input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'] }).trim();

function loadState(now) {
  const line = git(['ls-remote','origin',stateRef]);
  const revision = line ? line.split(/\s+/)[0] : '';
  if (!revision) return { revision, current:{snapshot:null,alerted:{}} };
  if (!/^[a-f0-9]{40}$/.test(revision)) throw new Error('監視状態ブランチの参照が不正です');
  git(['fetch','--no-tags','--depth=1','origin',stateRef]);
  if (git(['rev-parse','FETCH_HEAD']) !== revision) throw new Error('監視状態が処理中に更新されました');
  const current = JSON.parse(git(['show','FETCH_HEAD:state.json']));
  if (current.snapshot !== null) validateMonitorSnapshot(current.snapshot, now);
  if (!current.alerted || typeof current.alerted !== 'object') throw new Error('通知状態が不正です');
  return { revision, current };
}

function saveState(revision, current) {
  const blob = git(['hash-object','-w','--stdin'], JSON.stringify(current));
  const tree = git(['mktree'], `100644 blob ${blob}\tstate.json\n`);
  const commit = git(['-c','user.name=market-monitor','-c','user.email=market-monitor@users.noreply.github.com',
    'commit-tree',tree,'-m','Latest market monitor state']);
  // This disposable branch holds exactly one root commit. A lease protects
  // against concurrent changes. The default branch is never written.
  git(['push',`--force-with-lease=${stateRef}:${revision}`,'origin',`${commit}:${stateRef}`]);
}

function output(name, value) {
  fs.appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`);
}

async function main() {
  if (process.env.GITHUB_REPOSITORY !== repository || process.env.GITHUB_REF !== 'refs/heads/main') {
    throw new Error('監視リポジトリまたは実行ブランチが不正です');
  }
  const now = Date.now();
  const mode = process.env.MONITOR_MODE;
  const request = process.env.MONITOR_REQUEST_ID;
  if (mode !== 'schedule' && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(request || '')) {
    throw new Error('invalid request identifier');
  }
  const { revision, current } = loadState(now);
  const settings = { privateKey:process.env.MARKET_PUSH_ENVELOPE_KEY,
    vapidPublic:process.env.MARKET_PUSH_VAPID_PUBLIC, vapidPrivate:process.env.MARKET_PUSH_VAPID_PRIVATE,
    subject:'https://yo-shi99.github.io/local-trading-journal/' };
  if (mode === 'push-register' || mode === 'push-unregister') {
    const inputs=JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH,'utf8')).inputs;
    const at=Number(inputs?.request_at);
    if (!Number.isSafeInteger(at) || at <= 0 || at > now+300000) throw new Error('invalid request time');
    if (at <= (current.pushAt || 0)) { output('superseded','true'); return; }
    const sealed = mode === 'push-register' ? inputs.subscription : null;
    if (mode === 'push-register') {
      if (!settings.vapidPublic || !settings.vapidPrivate) throw new Error('push not configured');
      openSubscription(sealed,settings.privateKey);
    }
    saveState(revision,{...current,push:sealed,pushAt:at,pushStatus:sealed ? 'registered' : 'unregistered',lastTest:null});
    return;
  }
  if (mode === 'update') {
    const input = process.env.MONITOR_SNAPSHOT || '';
    if (input.length > 3000) throw new Error('監視データが大きすぎます');
    const next = monitorAccept(current, JSON.parse(input), now);
    if (next !== current) saveState(revision,{...current,...next,
      pendingPush:next.snapshot.enabled ? current.pendingPush : null});
    else output('superseded','true');
    return;
  }

  const test = mode === 'test';
  if (!test && mode !== 'schedule') throw new Error('監視処理の種類が不正です');
  if (!test && !current.snapshot?.enabled) return;
  const result = test
    ? { messages:['テスト通知 · Binance先物OI監視用'], keys:[request] }
    : monitorDecide(current.snapshot,current.alerted,now,current.pendingPush?.expiry);
  const { messages } = result;
  const fallback = process.env.MARKET_PUSH_EMAIL_FALLBACK !== 'false';
  const next = { ...current };
  if (messages.length) {
    const topic = createHash('sha256').update(JSON.stringify(result.keys)).digest('hex').slice(0,32);
    let code = current.pushStatus === 'expired' ? 'expired' : 'unregistered';
    if (test && current.lastTest?.request === request) code = current.lastTest.code;
    else if (current.push) {
      try {
        code = await sendMarketPush(current.push,messages,topic,settings,require('web-push').sendNotification);
      } catch {
        code = 'failed';
      }
    }
    output('push',code);
    if (code === 'expired') {
      next.push = null;
      next.pushStatus = 'expired';
    }
    if (test) next.lastTest = { request,code };

    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,'## 市場データ監視通知\n\n'+messages.map(message=>'- '+message).join('\n')+'\n');
    for (const message of messages) console.log(message);
    if (fallback) output('notify','true');
    if (!test) {
      // The legacy email path requests the intentional workflow failure. Neither
      // this handoff nor push acceptance proves receipt on the device.
      const handedOff = code === 'accepted' || fallback;
      next.alerted = handedOff ? result.state : result.undelivered;
      next.pendingPush = handedOff ? null : { expiry:result.expiry ?? null };
    }
  } else if (!test) {
    next.alerted = result.state;
    next.pendingPush = null;
  }
  if (JSON.stringify(next) !== JSON.stringify(current)) saveState(revision,next);
}

if (require.main === module) {
  main().catch(() => {
    // Do not echo event inputs, Git output, credentials or exception contents.
    console.error('監視処理で障害が発生しました。状態ブランチ、入力形式、GitHub Actionsの権限を確認してください。');
    process.exitCode = 1;
  });
}
