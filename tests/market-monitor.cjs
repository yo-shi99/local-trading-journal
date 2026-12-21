const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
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
    let allowPrivacy = true, outcome = 'queued', transport = 'ok';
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
      if (transport==='expired') return reply(401,{message:fakeToken});
      if (path==='/repos/'+repository) return reply(200,{full_name:repository,private:allowPrivacy,default_branch:'main'});
      if (path.endsWith('/market-monitor.yml')) return reply(200,{state:'active',path:'.github/workflows/market-monitor.yml'});
      if (path.endsWith('/dispatches')) {
        const dispatch=request.postDataJSON();
        posts.push(dispatch);
        const id=1000+posts.length;
        runs.set(id,{id,mode:dispatch.inputs.mode,display_title:`LTJ ${dispatch.inputs.mode} ${dispatch.inputs.request_id}`,
          event:'workflow_dispatch',created_at:new Date().toISOString()});
        return reply(200,{workflow_run_id:id});
      }
      const run=runs.get(Number(path.match(/runs\/(\d+)/)?.[1]));
      if (!run) return reply(404,{});
      if (path.endsWith('/jobs')) {
        return reply(200,{jobs:[{steps:[{name:'監視状態の処理',conclusion:outcome==='failed'?'failure':'success'},
          ...(run.mode==='test'?[{name:'意図的な監視通知',conclusion:'failure'}]:[])]}]});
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
    await visibleText('error',/監視側の処理が失敗/);
    await page.evaluate(async()=>marketSetting('monitor-delivery',{...await marketSetting('monitor-delivery'),retryAt:0,lastTestAt:0}));
    outcome='success';
    await page.evaluate(()=>monitorProcess('test'));
    await visibleText('message',/テスト通知用の失敗を確認/);
    console.log('PASS private-only verification, expired token, network and workflow failures, intentional test awareness');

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
    console.log('3 tests passed');
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
