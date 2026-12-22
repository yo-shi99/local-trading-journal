// Run locally with Node.js and Git. All fixtures are synthetic.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const { MONITOR_DAY: day, validateMonitorSnapshot, monitorRisk, monitorDecide, monitorAccept, monitorEncodeGaps, monitorMode } = require('./policy.js');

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
  assert.equal(monitorRisk(recovered.snapshot,now+17*day).expired.length,0);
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
const step = 300000;
function packet(spans, extra = {}) {
  return { version:2, at:now, latest:[null,null,null,null,null], missing:monitorEncodeGaps(spans, now),
    expired:null, status:'failed', enabled:true, ...extra };
}

test('a range-only report has no future projection, normal states inherit all 30-day thresholds', () => {
  const range=packet([],{status:'range'});
  assert.equal(monitorMode('range'),'range');
  assert.equal(monitorMode('idle'),'idle');
  assert.equal(monitorRisk(range,now+30*day).insufficient,true);
  for(const status of ['tracking','partial','failed']){
    const normal={...range,status};
    assert.equal(monitorMode(status),'normal');
    for(const [age,level] of [[13,0],[14,14],[25,25],[28,28]]) {
      assert.equal(monitorRisk(normal,now+age*day).level,level);
    }
    const result=monitorDecide(normal,{},now+30*day);
    assert.match(result.messages.join('\n'),/取得可能期間超過/);
    assert.equal(monitorRisk(normal,now+31*day).level,28);
    assert.equal(monitorDecide(normal,result.state,now+31*day).messages.filter(line=>line.includes('期間超過')).length,0);
  }
});

test('zero OI acquisition keeps monitoring following gaps after separate expiries', () => {
  const first=now-29*day, second=now-27*day;
  const report=packet([[first,first+step],[second,second+2*step]]);
  validateMonitorSnapshot(report,now);
  assert.equal(monitorRisk(report,now).oldest.start,first);
  const old=monitorDecide(report,{},now+day);
  assert.match(old.messages.join('\n'),new RegExp(new Date(first).toISOString().replace('.','\.')));
  assert.equal(monitorRisk(report,now+day).oldest.start,second);
  const later=monitorDecide(report,old.state,now+3*day);
  assert.match(later.messages.join('\n'),new RegExp(new Date(second).toISOString().replace('.','\.')));
  assert.equal(monitorRisk(report,now+4*day).oldest.start,now);
  assert.equal(monitorDecide(report,later.state,now+4*day).messages.filter(line=>line.includes('期間超過')).length,0);
});

test('baseline expired range is quiet; a new contiguous or separate expiry still alerts once', () => {
  const oldStart=now-60*day, boundary=now-30*day;
  const initial=packet([[boundary,boundary+step]],{expired:[oldStart,boundary]});
  const stored=monitorAccept({},initial,now);
  assert.equal(stored.alerted.baselineThrough,boundary);
  // The exact boundary belongs to the first newly expired slot.
  const fresh=monitorDecide(initial,stored.alerted,now);
  assert.equal(fresh.messages.filter(line=>line.includes('期間超過')).length,1);
  assert.equal(fresh.state.expiredThrough,boundary);
  assert.equal(monitorDecide(initial,fresh.state,now+step).messages.filter(line=>line.includes('期間超過')).length,0);
  const onlyOld=packet([],{expired:[oldStart,boundary]});
  assert.equal(monitorDecide(onlyOld,monitorAccept({},onlyOld,now).alerted,now).messages.length,0);
  const afterAt=now+2*day;
  const second=packet([],{at:afterAt,expired:[boundary+day,boundary+day+step]});
  const entered=monitorAccept({snapshot:initial,alerted:fresh.state},second,afterAt);
  const result=monitorDecide(second,entered.alerted,afterAt);
  assert.equal(result.state.baselineThrough,boundary);
  assert.equal(result.messages.filter(line=>line.includes('期間超過')).length,1);
  assert.equal(monitorDecide(second,result.state,afterAt+step).messages.filter(line=>line.includes('期間超過')).length,0);
});

test('unsent warning keeps its identity on retry, advances in severity and clears after recovery', () => {
  const from = now - 14 * day;
  const report = packet([[from,from+step]]);
  const first = monitorDecide(report,{},now);
  assert.equal(first.state.level,14);
  assert.equal(first.undelivered.level,undefined);
  assert.deepEqual(monitorDecide(report,first.undelivered,now+step).keys,first.keys);
  const later = monitorDecide(report,first.undelivered,now+11*day);
  assert.match(later.messages[0],/警告/);
  assert.doesNotMatch(later.messages.join(' '),/注意/);
  const recovered = packet([],{at:now+step});
  assert.deepEqual(monitorDecide(recovered,first.undelivered,now+step).keys,[]);
  assert.deepEqual(monitorDecide(report,first.state,now+step).keys,[]);
});

test('daily final warnings get new identities and newly expired gaps survive undelivered runs', () => {
  const a = now-28*day, b = now-27*day;
  const report = packet([[a,a+step],[b,b+step]]);
  const first = monitorDecide(report,{},now);
  const retry = monitorDecide(report,first.undelivered,now+step);
  assert.deepEqual(first.keys,retry.keys);
  const tomorrow = monitorDecide(report,first.undelivered,now+day);
  assert.notDeepEqual(first.keys,tomorrow.keys);
  const expired = monitorDecide(report,tomorrow.undelivered,now+2*day);
  assert.equal(expired.expiry.first,a);
  assert.equal(expired.undelivered.expiredThrough,undefined);
  const latest = packet([],{at:now+2*day,missing:monitorEncodeGaps([[b,b+step]],now+2*day)});
  const next = monitorDecide(latest,expired.undelivered,now+3*day,expired.expiry);
  assert.deepEqual(next.expiry,{first:a,last:b,count:2,projected:false});
  assert.equal(next.state.expiredThrough,b);
  assert.equal(monitorDecide(latest,next.state,now+3*day).expiry,undefined);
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
    const event = path.join(root,'event.json'), preload = path.join(root,'mock.cjs');
    fs.writeFileSync(preload, `
      const Module = require('node:module');
      const send = require(${JSON.stringify(path.join(__dirname,'push.cjs'))});
      send.openSubscription = () => {};
      send.sendMarketPush = async () => process.env.TEST_PUSH_RESULT;
      const load = Module._load;
      Module._load = function (name, ...args) {
        return name === 'web-push' ? {} : load.call(this,name,...args);
      };
    `);
    const at=Date.now(), cutoff=Math.floor((at-14*day)/300000)*300000;
    const run=(mode,report,fallback=true,code='accepted')=>execFileSync(process.execPath,['--require',preload,path.join(__dirname,'monitor.cjs')],{cwd:work,
      env:{...process.env,GITHUB_REPOSITORY:'yo-shi99/local-trading-journal-monitor',GITHUB_REF:'refs/heads/main',
        GITHUB_STEP_SUMMARY:summary,GITHUB_OUTPUT:output,GITHUB_EVENT_PATH:event,TEST_PUSH_RESULT:code,
        MARKET_PUSH_VAPID_PUBLIC:'fake',MARKET_PUSH_VAPID_PRIVATE:'fake',MARKET_PUSH_EMAIL_FALLBACK:String(fallback),MONITOR_MODE:mode,MONITOR_REQUEST_ID:'00000000-0000-4000-8000-000000000001',MONITOR_SNAPSHOT:report?JSON.stringify(report):''},
      stdio:['ignore','pipe','pipe']});
    run('update',snapshot(cutoff,{at}));
    const ref='refs/heads/monitor-state';
    const remote=path.join(root,'remote.git');
    const first=git(remote,'rev-parse',ref);
    run('update',snapshot(null,{at:at-1000}));
    assert.equal(git(remote,'rev-parse',ref),first);
    run('schedule',null,false);
    assert.match(fs.readFileSync(output,'utf8'),/push=unregistered/);
    assert.doesNotMatch(fs.readFileSync(output,'utf8'),/notify=true/);
    const unsent = JSON.parse(git(remote,'show',ref+':state.json'));
    assert.equal(unsent.alerted.level,undefined);
    assert.deepEqual(unsent.pendingPush,{expiry:null});
    const register = request_at => {
      fs.writeFileSync(event,JSON.stringify({inputs:{request_at,subscription:'synthetic'}}));
      run('push-register');
    };
    const read = () => JSON.parse(git(remote,'show',ref+':state.json'));
    register(at);
    run('schedule',null,false,'failed');
    assert.equal(read().alerted.level,undefined);
    run('schedule',null,false,'expired');
    assert.equal(read().pushStatus,'expired');
    assert.equal(read().alerted.level,undefined);
    assert.deepEqual(read().pendingPush,{expiry:null});
    register(at+1);
    run('schedule',null,false,'accepted');
    assert.equal(read().alerted.level,14);
    assert.equal(read().pendingPush,null);
    assert.match(fs.readFileSync(output,'utf8'),/push=failed[\s\S]*push=expired[\s\S]*push=accepted/);
    assert.match(fs.readFileSync(summary,'utf8'),/注意/);
    assert.equal(git(remote,'rev-list','--count',ref),'1');
    const second=git(remote,'rev-parse',ref);
    run('schedule');
    assert.equal(git(remote,'rev-parse',ref),second);
    run('test');
    assert.match(fs.readFileSync(output,'utf8'),/notify=true/);
  } finally { fs.rmSync(root,{recursive:true,force:true}); }
});
console.log(total+' tests passed');
