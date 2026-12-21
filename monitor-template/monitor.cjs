const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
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
  validateMonitorSnapshot(current.snapshot, now);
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

function main() {
  if (process.env.GITHUB_REPOSITORY !== repository || process.env.GITHUB_REF !== 'refs/heads/main') {
    throw new Error('監視リポジトリまたは実行ブランチが不正です');
  }
  const now = Date.now();
  const mode = process.env.MONITOR_MODE;
  let messages = [];
  if (mode === 'test') {
    messages = ['テスト通知 · Binance先物OI監視用 · この失敗は受信確認のため意図的に発生させています'];
  } else {
    const { revision, current } = loadState(now);
    if (mode === 'update') {
      const input = process.env.MONITOR_SNAPSHOT || '';
      if (input.length > 1500) throw new Error('監視データが大きすぎます');
      const next = monitorAccept(current, JSON.parse(input), now);
      if (next !== current) saveState(revision, next);
      else fs.appendFileSync(process.env.GITHUB_OUTPUT, 'superseded=true\n');
      return;
    }
    if (mode !== 'schedule') throw new Error('監視処理の種類が不正です');
    if (!current.snapshot) return;
    const result = monitorDecide(current.snapshot, current.alerted, now);
    messages = result.messages;
    if (JSON.stringify(result.state) !== JSON.stringify(current.alerted)) {
      saveState(revision, { ...current, alerted:result.state });
    }
  }
  if (messages.length) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, '## 意図的な監視通知\n\n'+messages.map(message=>'- '+message).join('\n')+'\n');
    fs.appendFileSync(process.env.GITHUB_OUTPUT, 'notify=true\n');
    for (const message of messages) console.log(message);
  }
}

if (require.main === module) {
  try { main(); }
  catch {
    // Do not echo event inputs, Git output, credentials or exception contents.
    console.error('監視処理で障害が発生しました。状態ブランチ、入力形式、GitHub Actionsの権限を確認してください。');
    process.exitCode = 1;
  }
}
