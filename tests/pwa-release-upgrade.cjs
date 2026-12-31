const fs = require('node:fs/promises'), http = require('node:http'), path = require('node:path');
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const os = require('node:os');
const next = path.resolve(__dirname,'..');
let old;
const baseline = process.env.JOURNAL_PWA_BASELINE || '6e01e561263945213351d22cbd091e83802e9fb0';
const sourceVersion = process.env.JOURNAL_PWA_SOURCE_VERSION || '1.29.0';
let oldCache, newCache;
const readCache = async root => (await fs.readFile(path.join(root,'sw.js'),'utf8')).match(/const CACHE_VERSION = '([^']+)'/)[1];
const prefix='/local-trading-journal/';
let root;
const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.webmanifest':'application/manifest+json'};
const server=http.createServer(async(req,res)=>{
 const name=new URL(req.url,'http://local').pathname;
 if(name==='/probe')return res.writeHead(200,{'Content-Type':'text/html'}).end('<title>Probe</title>');
 if(!name.startsWith(prefix))return res.writeHead(404).end();
 const file=path.join(root,name.slice(prefix.length)||'index.html');
 try{res.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream','Cache-Control':'no-store'}).end(await fs.readFile(file));}
 catch{res.end();}
});
(async()=>{
 old = await fs.mkdtemp(path.join(os.tmpdir(),'journal-pwa-release-'));
 execFileSync('tar',['-x','-C',old],{input:execFileSync('git',['archive',baseline],{cwd:next,maxBuffer:33_554_432})});
 root = old;
 oldCache = await readCache(old);
 newCache = await readCache(next);
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+server.address().port;
 const b=await chromium.launch({executablePath:'/usr/bin/chromium',args:['--no-sandbox','--disable-features=BackForwardCache']});
 try{
  const c=await b.newContext(), probe=await c.newPage(), page=await c.newPage(); await probe.goto(origin+'/probe');
  const devtools=await c.newCDPSession(probe);
  const versionsSeen = new Map();
  devtools.on('ServiceWorker.workerVersionUpdated',({versions}) => { for (const v of versions) versionsSeen.set(v.versionId,v.status); });
  await devtools.send('ServiceWorker.enable');
  await page.goto(origin+prefix);
  await page.waitForFunction(()=>navigator.serviceWorker.controller && document.querySelector('.day-cell'));
  assert.equal(await page.locator('#app-version').innerText(),'v'+sourceVersion);
  const before=await page.evaluate(async()=>{
   const t={id:'preserve',symbol:'BTCUSDT',type:'stock',date:'2026-12-03',side:'long',legs:[],
     events:[{id:'entry',type:'Entry',datetime:'2026-12-03T09:00:01',price:100,quantity:1,fee:-.0003,reason:'r',memo:'m',realizedPnl:null}],
     screenshots:[{id:'photo',name:'photo.webp',type:'image/webp',size:1,width:1,height:1,category:'Entry',blob:new Blob(['x'],{type:'image/webp'})}]};
   await dbPut('trades',t);return await screenshotsForBackup(await dbSnapshot());
  });
  const marketBefore=await page.evaluate(async()=>{
   if(typeof marketWriteDay!=='function')return null;
   const series=MARKET_SERIES['binance-oi'];
   const day=marketFloor(Date.now()-2*MARKET_DAY,MARKET_DAY);
   await marketWriteDay(series,day,block=>{
     block.status.set([MARKET_STATUS.valid,MARKET_STATUS.missing]);
     block.columns[0][0]=123.456789;
     block.columns[1][0]=31415;
     block.retries=[[1,2,2,day+2*MARKET_DAY]];
   });
   return {day,block:await marketRead('days',[series.id,day])};
  });
  await page.evaluate(async()=>{
   await marketSetting('monitor-auth',{enabled:false,token:'synthetic-release-fixture'});
   await marketSetting('monitor-delivery',{confirmedAt:123,snapshot:{enabled:false}});
  });
  root=next;await page.evaluate(async()=>await (await navigator.serviceWorker.ready).update());
  await page.waitForFunction(async()=>Boolean((await navigator.serviceWorker.getRegistration()).waiting));
  assert.equal(await page.locator('#app-version').innerText(),'v'+sourceVersion);
  assert.equal(await page.evaluate(()=>APP_VERSION),sourceVersion);
  assert.deepEqual(await page.evaluate(async()=>await screenshotsForBackup(await dbSnapshot())),before);
  await page.close();
  await probe.waitForFunction(async ({oldCache,newCache})=>{
    const n=await caches.keys(), reg=await navigator.serviceWorker.getRegistration('/local-trading-journal/');
    if(reg?.active?.state !== 'activated' || reg?.waiting || n.some(x=>x.endsWith(oldCache)))return false;
    const cacheName=n.find(x=>x.endsWith(newCache));
    if(!cacheName)return false;
    const result=await (await caches.open(cacheName)).match('/local-trading-journal/');
    return Boolean((await result?.text())?.includes('id="app-version">v1.30.0'));
  },{oldCache,newCache});
  for (let i=0;i<80 && !([...versionsSeen.values()].includes('redundant') && [...versionsSeen.values()].includes('activated'));i++) {
    await new Promise(resolve=>setTimeout(resolve,100));
  }
  assert.ok([...versionsSeen.values()].includes('redundant') && [...versionsSeen.values()].includes('activated'));
  await c.setOffline(true);
  const offline=await c.newPage();const response=await offline.goto(origin+prefix);
  console.log('response',response.status(),response.fromServiceWorker(),(await response.text()).match(/id="app-version">[^<]+/)[0]);
  assert.ok(response.fromServiceWorker());
  assert.equal(await offline.evaluate(()=>APP_VERSION),'1.30.0');
  for (const file of ['index.html','js/app.js','js/bulk-trade-import-ui.js','js/screenshots.js','js/bulk-trade-update.js','js/bulk-trade-update-ui.js','js/legacy-trade-history.js','js/market-data.js','js/market-sync.js','js/market-monitor.js','js/market-push.js','js/market-orderflow.js','js/market-chart.js','css/market-chart.css','js/trade-excursion.js','js/trade-excursion-ui.js','css/trade-excursion.css','monitor-template/policy.js']) {
    const fromWorker = await offline.evaluate(async file=>(await fetch(file)).text(),file);
    assert.equal(fromWorker,await fs.readFile(path.join(next,file),'utf8'),file);
  }
  await offline.waitForFunction(()=>navigator.serviceWorker.controller && load().length===1);
  await offline.waitForFunction(()=>load().length===1);
  assert.equal(await offline.locator('#app-version').innerText(),'v1.30.0');
  assert.deepEqual(await offline.evaluate(async()=>await screenshotsForBackup(await dbSnapshot())),before);
  assert.equal(await offline.evaluate(()=>typeof cursorMatch),'function');
  assert.equal(await offline.evaluate(()=>typeof excursionSimulate),'function');
  assert.equal(await offline.locator('#excursion-tab-time').count(),1);
  if(marketBefore) assert.deepEqual(await offline.evaluate(day=>marketRead('days',['binance-oi',day]),marketBefore.day),marketBefore.block);
  assert.deepEqual(await offline.evaluate(()=>marketSetting('monitor-auth')),{enabled:false,token:'synthetic-release-fixture'});
  assert.deepEqual(await offline.evaluate(()=>marketSetting('monitor-delivery')),{confirmedAt:123,snapshot:{enabled:false}});
  const fromNotification=await c.newPage();
  const entry=await fromNotification.goto(origin+prefix+'index.html?market-monitor=1');
  assert.ok(entry.fromServiceWorker());
  await fromNotification.waitForFunction(()=>document.getElementById('market-dialog').open);
  console.log('PASS v'+sourceVersion+' → v1.30.0 on Pages subpath, waiting/activation, old cache cleanup, offline startup and unchanged Trade, Event, image, market data and monitor settings');
  console.log('1 tests passed');
 }finally{await b.close();server.close();await fs.rm(old,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1;});
