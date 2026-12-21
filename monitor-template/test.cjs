// Run locally with Node.js and Git. All fixtures are synthetic.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const { MONITOR_DAY: day, validateMonitorSnapshot, monitorRisk, monitorDecide, monitorAccept } = require('./policy.js');

const now = Date.parse('2026-12-21T10:15:00Z');
const snapshot = (oldest, extra = {}) => ({
  version:1, at:now, latest:[null,null,null,null,null], oldest, expired:false, status:'partial', enabled:true, ...extra,
});
let total = 0;
function test(name, callback) {
  callback();
  total++;
  console.log('PASS', name);
}

test('14, 25, 28 and 30-day boundaries use elapsed UTC time', () => {
  const report = snapshot(now-14*day);
  assert.equal(monitorRisk(report,now-1).level,0);
  assert.equal(monitorRisk(report,now).level,14);
  assert.equal(monitorRisk(report,now+11*day-1).level,14);
  assert.equal(monitorRisk(report,now+11*day).level,25);
  assert.equal(monitorRisk(report,now+14*day-1).level,25);
  assert.equal(monitorRisk(report,now+14*day).level,28);
  assert.equal(monitorRisk(report,now+16*day).expired.length,1);
});
test('stored coverage projects inactivity and respects earlier gaps and manual-only ranges', () => {
  const latest = now-300000;
  const fresh = snapshot(null,{latest:[null,null,null,null,latest],status:'tracking'});
  assert.equal(monitorRisk(fresh,now).level,0);
  assert.equal(monitorRisk(fresh,now+14*day).oldest.start,now);
  assert.match(monitorDecide(fresh,{},now+14*day).messages.join('\n'),/最終報告からの推定/);
  const failed = {...fresh,status:'failed',oldest:now-25*day};
  assert.equal(monitorRisk(failed,now).level,25);
  assert.equal(monitorRisk({...fresh,status:'range'},now+25*day).level,0);
});
test('deduplicate severity across runs, repeat 28 daily, expire once, clear on recovery', () => {
  const report = snapshot(now-14*day);
  let result = monitorDecide(report,{},now);
  assert.equal(result.messages.length,1);
  assert.equal(monitorDecide(report,result.state,now+1000).messages.length,0);
  result=monitorDecide(report,result.state,now+14*day);
  assert.equal(result.state.level,28);
  assert.match(result.messages.join('\n'),/最終警告/);
  assert.match(result.messages.join('\n'),/7日以上/);
  assert.equal(monitorDecide(report,result.state,now+14*day+10_000).messages.length,0);
  assert.equal(monitorDecide(report,result.state,now+15*day).messages.length,1);
  result=monitorDecide(report,result.state,now+16*day);
  assert.match(result.messages.join('\n'),/取得可能期間超過/);
  assert.equal(monitorDecide(report,result.state,now+17*day).messages.length,0);
  const recovered = monitorAccept({snapshot:report,alerted:result.state},snapshot(null,{at:now+17*day}),now+17*day);
  assert.equal(recovered.alerted.level,0);
  assert.equal(recovered.alerted.expiredFlag,false);
  const next = snapshot(now+3*day,{at:now+17*day});
  assert.match(monitorDecide(next,recovered.alerted,now+17*day).messages.join('\n'),/注意/);
});
test('reject extra fields and older snapshots, suppress notifications after disable', () => {
  assert.throws(()=>validateMonitorSnapshot({...snapshot(null),profit:5},now),/不正/);
  const current=monitorAccept({},snapshot(now-28*day),now);
  assert.equal(monitorAccept(current,snapshot(null,{at:now-1}),now),current);
  const off=monitorAccept(current,snapshot(now-28*day,{at:now+1,enabled:false}),now+1);
  assert.deepEqual(monitorDecide(off.snapshot,off.alerted,now+10*day).messages,[]);
});
test('private workflow runner saves one state commit, rejects old updates, and produces intentional notification output', () => {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'ltj-monitor-'));
  try {
    const git=(cwd,...args)=>execFileSync('git',args,{cwd,stdio:['ignore','pipe','pipe'],encoding:'utf8'}).trim();
    git(root,'init','--bare','remote.git');
    git(root,'init','working');
    const work=path.join(root,'working');
    git(work,'remote','add','origin','file://'+path.join(root,'remote.git'));
    const summary=path.join(root,'summary'), output=path.join(root,'output');
    const at=Date.now(), cutoff=Math.floor((at-28*day)/300000)*300000;
    const run=(mode,report)=>execFileSync(process.execPath,[path.join(__dirname,'monitor.cjs')],{cwd:work,
      env:{...process.env,GITHUB_REPOSITORY:'yo-shi99/local-trading-journal-monitor',GITHUB_REF:'refs/heads/main',
        GITHUB_STEP_SUMMARY:summary,GITHUB_OUTPUT:output,MONITOR_MODE:mode,MONITOR_SNAPSHOT:report?JSON.stringify(report):''},
      stdio:['ignore','pipe','pipe']});
    run('update',snapshot(cutoff,{at}));
    const ref='refs/heads/monitor-state';
    const remote=path.join(root,'remote.git');
    const first=git(remote,'rev-parse',ref);
    run('update',snapshot(null,{at:at-1000}));
    assert.equal(git(remote,'rev-parse',ref),first);
    run('schedule');
    assert.match(fs.readFileSync(summary,'utf8'),/最終警告/);
    assert.equal(git(remote,'rev-list','--count',ref),'1');
    const second=git(remote,'rev-parse',ref);
    run('schedule');
    assert.equal(git(remote,'rev-parse',ref),second);
    run('test');
    assert.match(fs.readFileSync(output,'utf8'),/notify=true/);
  } finally { fs.rmSync(root,{recursive:true,force:true}); }
});
console.log(total+' tests passed');
