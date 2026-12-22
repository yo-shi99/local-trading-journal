const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { generateKeyPairSync, randomBytes, createCipheriv, publicEncrypt, constants } = require('node:crypto');
const { openSubscription, sendMarketPush } = require('../monitor-template/push.cjs');

(async()=>{
  const {publicKey,privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
  const configuration={privateKey,subject:'https://yo-shi99.github.io/local-trading-journal/',vapidPublic:'sample',vapidPrivate:'sample'};
  const subscription={endpoint:'https://fcm.googleapis.com/fcm/send/synthetic',
    keys:{p256dh:'B'+'a'.repeat(86),auth:'a'.repeat(22)}};
  const envelope=value=>{
    const key=randomBytes(32), iv=randomBytes(12);
    const encrypt=createCipheriv('aes-256-gcm',key,iv);
    const data=Buffer.concat([encrypt.update(JSON.stringify(value)),encrypt.final(),encrypt.getAuthTag()]);
    const wrapped=publicEncrypt({key:publicKey,padding:constants.RSA_PKCS1_OAEP_PADDING,oaepHash:'sha256'},key);
    return JSON.stringify({key:wrapped.toString('base64url'),iv:iv.toString('base64url'),data:data.toString('base64url')});
  };
  const sealed=envelope(subscription);
  assert.deepEqual(openSubscription(sealed,privateKey),subscription);
  for (const endpoint of ['https://127.0.0.1/fcm/send/a','https://fcm.googleapis.com.attacker.invalid/fcm/send/a',
    'https://user@fcm.googleapis.com/fcm/send/a','https://fcm.googleapis.com/fcm/send/a?x=1']) {
    let attempted=false;
    await assert.rejects(()=>sendMarketPush(envelope({...subscription,endpoint}),['test'],'a'.repeat(32),
      configuration,async()=>{attempted=true;}));
    assert.equal(attempted,false);
  }
  console.log('PASS sealed subscription round trip and rejection of untrusted destinations');

  const attempts=[], delays=[], tag='a'.repeat(32);
  const success=await sendMarketPush(sealed,['Binance先物OI · 警告 · 未取得25日 · 残り5日'],tag,configuration,
    async (data,payload,options)=>{
      attempts.push({data,payload,options});
      if(attempts.length===1) throw {statusCode:503};
    }, async delay=>delays.push(delay));
  assert.equal(success,'accepted');
  assert.equal(attempts.length,2);
  assert.deepEqual(attempts[0],attempts[1]);
  assert.deepEqual(delays,[1000]);
  assert.equal(JSON.parse(attempts[1].payload).tag,tag);
  assert.equal(await sendMarketPush(sealed,['test'],tag,configuration,async()=>{throw {statusCode:410};}), 'expired');
  let rateAttempts=0;
  assert.equal(await sendMarketPush(sealed,['test'],tag,configuration,async()=>{
    rateAttempts++;
    throw {statusCode:429,headers:{'retry-after':'60'}};
  },async()=>{}),'failed');
  assert.equal(rateAttempts,1);
  console.log('PASS send acceptance, expiry, Retry-After and stable retry topic');

  const listeners={}, notifications=[], opened=[];
  const self={location:{href:'https://example.invalid/local-trading-journal/sw.js'},
    addEventListener:(name,fn)=>{listeners[name]=fn;},
    registration:{showNotification:async(...args)=>notifications.push(args)},
    clients:{matchAll:async()=>[],openWindow:async url=>opened.push(url)}};
  vm.runInNewContext(fs.readFileSync('sw.js','utf8'),{self,URL,Set});
  let task;
  listeners.push({data:{json:()=>JSON.parse(attempts[1].payload)},waitUntil:promise=>{task=promise;}});
  await task;
  assert.equal(notifications[0][1].tag,tag);
  assert.match(notifications[0][1].body,/未取得25日/);
  listeners.notificationclick({notification:{data:{marketMonitor:true},close(){}},waitUntil:promise=>{task=promise;}});
  await task;
  assert.deepEqual(opened,['https://example.invalid/local-trading-journal/index.html?market-monitor=1']);
  console.log('PASS service worker notification and scoped market-screen navigation');
  console.log('3 tests passed');
})().catch(error=>{console.error(error);process.exitCode=1;});
