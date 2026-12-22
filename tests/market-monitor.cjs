const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { generateKeyPairSync } = require('node:crypto');
const { openSubscription } = require('../monitor-template/push.cjs');
const { chromium } = require('playwright');
const url = process.env.JOURNAL_TEST_URL || 'http://127.0.0.1:8088';
const repository = 'yo-shi99/local-trading-journal-monitor';
const fakeToken = 'github_pat_' + 'synthetic_not_a_real_token_123456789';

(async () => {
  const browser = await chromium.launch({ executablePath:process.env.CHROMIUM_PATH || '/usr/bin/chromium',
    args:['--no-sandbox'] });
  try {
    const context = await browser.newContext({ viewport:{width:360,height:780},isMobile:true,hasTouch:true });
    const posts = [], requests = [], runs = new Map();
    let allowPrivacy = true, outcome = 'queued', transport = 'ok', delayIdentity = true;
    const cors = { 'access-control-allow-origin':'*', 'access-control-allow-headers':'authorization,content-type,x-github-api-version',
      'access-control-allow-methods':'GET,POST,OPTIONS' };
    await context.route('https://api.github.com/**', async route => {
      const request=route.request();
      const path=new URL(request.url()).pathname;
      const reply=(status,json)=>route.fulfill({status,headers:cors,json});
      if (request.method()==='OPTIONS') return route.fulfill({status:204,headers:cors});
      requests.push({path,apiVersion:request.headers()['x-github-api-version']});
      if (!path.startsWith('/repos/'+repository)) return reply(400,{});
      if (transport==='network') return route.abort();
      if (transport==='limited') return route.fulfill({status:429,headers:{...cors,'retry-after':'60',
        'access-control-expose-headers':'retry-after'},json:{}});
      if (transport==='expired') return reply(401,{message:fakeToken});
      if (path==='/repos/'+repository) return reply(200,{full_name:repository,private:allowPrivacy,default_branch:'main'});
      if (path.endsWith('/market-monitor.yml')) return reply(200,{state:'active',path:'.github/workflows/market-monitor.yml'});
      if (path.endsWith('/dispatches')) {
        const dispatch=request.postDataJSON();
        posts.push(dispatch);
        const id=1000+posts.length;
        runs.set(id,{id,mode:dispatch.inputs.mode,display_title:`LTJ ${dispatch.inputs.mode} ${dispatch.inputs.request_id}`,
          event:'workflow_dispatch',head_branch:'main',path:'.github/workflows/market-monitor.yml',created_at:new Date().toISOString()});
        return reply(200,{workflow_run_id:id});
      }
      if (path.endsWith('/market-monitor.yml/runs')) return reply(200,{workflow_runs:[]});
      const run=runs.get(Number(path.match(/runs\/(\d+)/)?.[1]));
      if (!run) return reply(404,{});
      if (path.endsWith('/jobs')) {
        return reply(200,{jobs:[{steps:[{name:'監視状態の処理',conclusion:outcome==='failed'?'failure':'success'},
          ...(run.mode==='test'?[{name:'意図的な監視通知',conclusion:'failure'}]:[])]}]});
      }
      if (delayIdentity) {
        delayIdentity=false;
        return reply(200,{...run,display_title:'BTC市場データ未取得監視',status:'queued'});
      }
      return reply(200,{...run,status:outcome==='queued'?'queued':'completed',
        conclusion:outcome==='failed'||run.mode==='test'?'failure':'success'});
    });
    const page=await context.newPage(), diagnostics=[];
    const waitDelivery=async predicate=>{
      for(let tries=0;tries<100;tries++){
        const state=await page.evaluate(async()=>({busy:monitorBusy,...await marketSetting('monitor-delivery')}));
        if(predicate(state)) return state;
        if(state.error) throw new Error(state.error);
        await new Promise(resolve=>setTimeout(resolve,100));
      }
      throw new Error('monitor state timed out');
    };
    page.on('pageerror',error=>diagnostics.push(error.message));
    page.on('console',message=>diagnostics.push(message.text()));
    const visibleText=(id, pattern)=>page.locator('#monitor-'+id).filter({hasText:pattern}).waitFor();
    await page.goto(url);
    await page.waitForFunction(()=>marketTracking&&!marketSyncController&&!monitorBusy);
    await page.evaluate(async()=>{
      await monitorProcess();
      const now=Date.now(), day=marketFloor(now-20*MARKET_DAY,MARKET_DAY);
      const series=MARKET_SERIES['binance-oi'];
      await marketSetting('binance-oi',{code:'network',requested:[[day,marketFloor(now,series.step)]]});
      window.monitorTestStart=day;
      await marketApplyWindow(series,day,day,day+series.step,new Map(),MARKET_STATUS.missing);
      const last=marketFloor(now,series.step)-series.step;
      await marketApplyWindow(series,marketFloor(last,MARKET_DAY),last,last+series.step,
        new Map([[last,{status:MARKET_STATUS.valid,values:[1234.56789,98765.4321]}]]),MARKET_STATUS.missing);
      openMarketData();
    });
    assert.equal(requests.length,0);
    await page.locator('#market-monitor-panel summary').click();
    await page.locator('#monitor-enabled').check();
    await page.locator('#monitor-token').fill(fakeToken);
    await page.getByRole('button',{name:'通知設定を保存'}).click();
    await waitDelivery(state=>Boolean(state.pending?.id));
    assert.equal(await page.evaluate(async()=>Boolean((await marketSetting('monitor-delivery')).confirmedAt)),false);
    outcome='success';
    await waitDelivery(state=>Boolean(state.confirmedAt)&&!state.busy);
    const sent=JSON.parse(posts[0].inputs.snapshot);
    assert.deepEqual(Object.keys(sent),['version','at','latest','missing','expired','status','enabled']);
    assert.equal(sent.version,2);
    assert.equal(sent.status,'range');
    assert.ok(sent.missing.length > 0);
    assert.ok(sent.latest[4]>await page.evaluate(()=>monitorTestStart));
    const serialized=JSON.stringify(posts[0]);
    for(const secret of [fakeToken,'1234.56789','98765.4321']) assert.equal(serialized.includes(secret),false);
    assert.equal(Object.hasOwn(posts[0],'return_run_details'),false);
    assert.ok(requests.every(request=>request.apiVersion==='2026-03-10'));
    assert.equal(await page.locator('#monitor-token').inputValue(),'');
    assert.equal(await page.locator('#monitor-token').getAttribute('type'),'password');
    assert.equal(await page.evaluate(()=>{
      const dialog=document.getElementById('market-dialog');
      return dialog.scrollWidth<=dialog.clientWidth+1;
    }),true);
    await page.evaluate(async()=>{await monitorProcess();await monitorProcess();});
    assert.equal(posts.length,1);
    await page.evaluate(async()=>{
      await marketSetting('sync',{start:monitorTestStart});
      await monitorProcess();
    });
    assert.equal(posts.length,2);
    const normal=JSON.parse(posts[1].inputs.snapshot);
    assert.equal(normal.status,'failed');
    assert.equal(await page.evaluate(({sent,normal})=>
      monitorDecodeGaps(normal.missing,normal.at)[0][0] === monitorDecodeGaps(sent.missing,sent.at)[0][0],{sent,normal}),true);
    assert.deepEqual(await page.evaluate(()=>{
      const now=Date.now(), base={version:2,at:now-1000,enabled:true,expired:null,latest:Array(5).fill(null),missing:''};
      return ['idle','range','tracking','partial','failed'].map(before=>
        ['idle','range','tracking','partial','failed'].map(after=>
          monitorShouldSend({...base,status:before},{...base,status:after},now)));
    }),[
      [false,true,true,true,true],[true,false,true,true,true],
      [true,true,false,false,false],[true,true,false,false,false],[true,true,false,false,false],
    ]);
    assert.equal(await page.evaluate(()=>{
      const at=marketFloor(Date.now(),MONITOR_OI_STEP);
      const base={version:2,at,enabled:true,expired:null,latest:Array(5).fill(null),status:'range'};
      const gap=days=>{
        const start=at-days*MONITOR_DAY;
        return {...base,missing:monitorEncodeGaps([[start,start+MONITOR_OI_STEP]],at)};
      };
      return monitorRisk(gap(20),at).level===14 && monitorRisk(gap(15),at).level===14 &&
        monitorShouldSend(gap(20),gap(15),at);
    }),true);
    console.log('PASS 360px settings, range-to-normal, API version, metadata-only dispatch, reflection and deduplication');

    allowPrivacy=false;
    await page.evaluate(()=>monitorProcess('connect'));
    await visibleText('error',/非公開/);
    allowPrivacy=true;
    await page.evaluate(async()=>{
      await marketSetting('monitor-delivery',{...await marketSetting('monitor-delivery'),retryAt:0});
    });
    transport='expired';
    await page.evaluate(()=>monitorProcess('connect'));
    await visibleText('error',/期限切れ/);
    await page.evaluate(async()=>marketSetting('monitor-delivery',{...await marketSetting('monitor-delivery'),retryAt:0}));
    transport='network';
    await page.evaluate(()=>monitorProcess('connect'));
    await visibleText('error',/接続できません/);
    transport='ok';
    assert.equal(posts.length,2);
    await page.evaluate(async()=>marketSetting('monitor-delivery',{...await marketSetting('monitor-delivery'),retryAt:0}));
    outcome='failed';
    const confirmed=await page.evaluate(async()=>{
      const delivery=await marketSetting('monitor-delivery');
      const original=delivery.confirmedAt;
      await marketSetting('monitor-delivery',{...delivery,snapshot:{...delivery.snapshot,at:delivery.snapshot.at-120000}});
      await monitorProcess('manual');
      return {original,after:(await marketSetting('monitor-delivery')).confirmedAt};
    });
    assert.equal(confirmed.after,confirmed.original);
    assert.equal(posts.at(-1).inputs.mode,'update');
    await visibleText('error',/監視側の処理が失敗/);
    await page.evaluate(async()=>marketSetting('monitor-delivery',{...await marketSetting('monitor-delivery'),retryAt:0}));
    outcome='failed';
    await page.evaluate(()=>monitorProcess('test'));
    await visibleText('test-state',/監視側の処理が失敗/);
    await page.evaluate(async()=>marketSetting('monitor-test-delivery',{...await marketSetting('monitor-test-delivery'),retryAt:0,lastTestAt:0}));
    outcome='success';
    const normalBeforeTest=await page.evaluate(()=>marketSetting('monitor-delivery'));
    await page.evaluate(()=>monitorProcess('test'));
    assert.deepEqual(await page.evaluate(()=>marketSetting('monitor-delivery')),normalBeforeTest);
    await visibleText('message',/テスト通知用の失敗を確認/);
    console.log('PASS private-only verification, expired token, network and workflow failures, intentional test awareness');

    const mismatch = await page.evaluate(async()=>{
      const result=await monitorConfirm('synthetic',{
        pending:{id:1000+1,title:'LTJ other synthetic',mode:'update',acceptedAt:Date.now()-61000},
      },false);
      return {error:result.error,retry:result.retryAt>Date.now(),pending:result.pending};
    });
    assert.match(mismatch.error,/一致しません/);
    assert.equal(mismatch.retry,true);
    assert.equal(mismatch.pending,null);
    transport='limited';
    await page.evaluate(()=>monitorProcess('connect'));
    await visibleText('retry',/\d/);
    transport='ok';
    const countBeforeLimit=requests.length;
    await page.evaluate(()=>monitorProcess('test'));
    assert.equal(requests.length,countBeforeLimit);
    await page.evaluate(async()=>{
      await marketSetting('monitor-api-retry',0);
      await marketSetting('monitor-delivery',{...await marketSetting('monitor-delivery'),error:'',retryAt:0});
    });
    console.log('PASS report identity delay, confirmed mismatch, and shared rate limit');

    const {publicKey,privateKey}=generateKeyPairSync('rsa',{modulusLength:2048,
      publicKeyEncoding:{type:'spki',format:'der'},privateKeyEncoding:{type:'pkcs8',format:'pem'}});
    const config={vapid:'B'+'a'.repeat(86),envelope:publicKey.toString('base64url')};
    await page.evaluate(async config=>{
      const registration=await navigator.serviceWorker.ready;
      let subscription;
      let permission='denied';
      Object.defineProperty(Notification,'permission',{configurable:true,get:()=>permission});
      window.allowPush=()=>{permission='granted';};
      window.revokePush=()=>{permission='denied';};
      window.pushSubscriptions=0;
      Object.defineProperty(registration,'pushManager',{value:{
        getSubscription:async()=>subscription,
        subscribe:async options=>{
          window.pushSubscriptions++;
          subscription={endpoint:'https://fcm.googleapis.com/fcm/send/synthetic-endpoint',
            options:{applicationServerKey:options.applicationServerKey},
            toJSON(){return {endpoint:this.endpoint,keys:{p256dh:'B'+'a'.repeat(86),auth:'a'.repeat(22)}};},
            async unsubscribe(){subscription=null;return true;}};
          return subscription;
        },
      }});
      Object.defineProperty(navigator.serviceWorker,'ready',{value:Promise.resolve(registration)});
      Object.defineProperty(navigator.serviceWorker,'getRegistration',{value:async()=>registration});
      monitorField('push-config').value=JSON.stringify(config);
      await marketPushControl(true);
    },config);
    await visibleText('message',/通知が許可されていません/);
    const beforeRegistration=posts.length;
    await page.evaluate(async()=>{allowPush();await marketPushControl(true);});
    assert.equal(posts.length,beforeRegistration+1);
    assert.equal(posts.at(-1).inputs.mode,'push-register');
    const sealed=posts.at(-1).inputs.subscription;
    assert.equal(sealed.includes('synthetic-endpoint'),false);
    assert.equal(openSubscription(sealed,privateKey).endpoint,'https://fcm.googleapis.com/fcm/send/synthetic-endpoint');
    await visibleText('push-device',/登録確認済み/);
    await page.evaluate(async()=>{
      await marketSetting('monitor-test-delivery',{...await marketSetting('monitor-test-delivery'),pushResult:'Web Push 購読失効',pushRegistered:false});
      await monitorRender();
    });
    await visibleText('push-device',/購読失効・再登録が必要/);
    await page.evaluate(()=>marketPushControl(true));
    assert.equal(await page.evaluate(()=>pushSubscriptions),2);
    await page.evaluate(async()=>{revokePush();await monitorRender();});
    await visibleText('push-permission',/拒否・解除済み/);
    await page.evaluate(()=>marketPushControl(false));
    assert.equal(posts.at(-1).inputs.mode,'push-unregister');
    console.log('PASS Push permission denial and revocation, sealed registration, expiry and opt-out');

    const retrieve=async run=>{
      const event=page.waitForEvent('download');
      await page.evaluate(run);
      return fs.readFile(await (await event).path());
    };
    for (const backup of [await retrieve(()=>backupData()),await retrieve(()=>marketUtility(marketDownloadBackup, 'test backup'))]) {
      assert.equal(backup.includes(fakeToken),false);
      assert.equal(backup.includes('monitor-auth'),false);
    }
    await page.locator('#monitor-enabled').uncheck();
    await page.getByRole('button',{name:'通知設定を保存'}).click();
    await waitDelivery(state=>state.snapshot?.enabled===false&&!state.busy);
    assert.equal(JSON.parse(posts.at(-1).inputs.snapshot).enabled,false);
    const sentBefore=posts.length;
    await page.evaluate(async()=>{await monitorProcess();await monitorProcess('delete');});
    assert.equal(posts.length,sentBefore);
    assert.equal(await page.evaluate(async()=>Object.hasOwn(await marketSetting('monitor-auth'),'token')),false);
    assert.equal(diagnostics.some(line=>line.includes(fakeToken)),false);
    await visibleText('state',/無効/);
    console.log('PASS credentials excluded from both backups and logs; remote disable and local deletion');
    console.log('5 tests passed');
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
