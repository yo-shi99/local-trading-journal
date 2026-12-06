const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const base = process.env.JOURNAL_TEST_URL || 'http://127.0.0.1:8088';
const captures = process.env.JOURNAL_SCREENSHOTS;
const widths = process.env.JOURNAL_TEST_WIDTHS?.split(",").map(Number) ?? [320,360,393,768,1024];
const reports = {
  daytime:['rtab-days','rtab-months','rtab-tradetime','rtab-duration'],
  risk:[],ticker:['rstab-symbols','rstab-tradetype','rstab-prices'],
  tags:['tabtab-customtags','tabtab-mistakes','tabtab-tradingrules'],
  dte:[],perf:['ptab-summary','ptab-days','ptab-trades']
};
const entryAt = '2026-12-03T23:19:24';
const exitAt = '2026-12-03T23:33:19';
const fixture = {
  id:'sample',symbol:'BTCUSDT',type:'stock',side:'short',date:entryAt.slice(0,10),notes:'Short at resistance.',
  cryptoJournal:{version:1,direction:'Short',entryAt,entryPrice:53027.5,positionSize:.01,entryFee:.25,
    exitAt:'',realizedPnl:null,result:'',strategy:'その他',strategyOther:'Counter Trend',entryReason:'Liquidity sweep above resistance.',
    review:'Wait for confirmation.',stopLossPrice:53200,takeProfitPrice:52900,
    orderFlow:{cvd:'Down',oi:'Flat',fundingRate:'',footprint:'',imbalance:'',orderBook:'',marketProfile:''},
    entryAnalysis:{priceStructure:'Failed breakout',keyLevelZone:'53,000',invalidation:'Reclaim the high'},
    analysisText:'更新種別: New Entry'},
  legs:[{id:'entry-leg',action:'sell',date:entryAt,price:53027.5,quantity:.01,fees:0,commission:0}],
  events:[{id:'exit',type:'Final Exit',datetime:exitAt,price:52984.4,quantity:.01,fee:.227052,
    realizedPnl:.43,reason:'Retest of support',memo:'Reduced exposure',rawText:'更新種別: Final Exit'}],
  exitUpdate:{review:'Exit near support',reason:'Retest',memo:'',analysis:{exitPriceStructure:'Higher low',exitFuturesCvd:'Flat'}},
  tags:[],rules:[],mistakes:[]
};
async function seed(page) {
  await page.evaluate(async template=>{
    for (const [label,pnl] of [['sample',.43],['win',5.44287129],['open',null],['be',.25+.227052],['invalid',4]]) {
      const trade=structuredClone(template);
      trade.id=label;
      if (label==='open') {
        trade.events=[{...trade.events[0],id:'partial',type:'Partial TP',quantity:.004,realizedPnl:.5}];
      } else {
        trade.events[0].realizedPnl=pnl;
        if(label==='invalid') trade.events[0].quantity=.02;
      }
      if(label==='sample') {
        trade.screenshots=await Promise.all([['Entry',400,160],['Exit',180,400],['Update',360,240]].map(async ([category,width,height])=>{
          const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
          const ctx=canvas.getContext('2d');
          ctx.fillStyle='#131c2e';ctx.fillRect(0,0,width,height);
          ctx.strokeStyle='#43c6a0';ctx.lineWidth=3;ctx.beginPath();ctx.moveTo(8,height*.2);ctx.lineTo(width*.45,height*.55);ctx.lineTo(width*.65,height*.35);ctx.lineTo(width-8,height*.7);ctx.stroke();
          ctx.fillStyle='#f0f2f8';ctx.font='14px sans-serif';ctx.fillText('23:19    23:33',10,height-8);
          const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
          return {id:'shot-'+category,name:category.toLowerCase()+'.png',blob,size:blob.size,type:blob.type,width,height,category,
            importImageRefs:[category==='Entry'?{type:'New Entry'}:{type:'Final Exit',eventId:'exit'}]};
        }));
      }
      await dbPut('trades',trade);
    }
    await _initStorageCore();renderStats();renderCalendar();renderTrades();
  },fixture);
}
async function noOverflow(page,label) {
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= document.documentElement.clientWidth),label);
}
async function capture(page,name,selector,fullPage=false) {
  if (!captures) return;
  fs.mkdirSync(captures,{recursive:true});
  const target=path.join(captures,name+'.png');
  if(selector) await (typeof selector==='string'?page.locator(selector).first():selector).screenshot({path:target});
  else await page.screenshot({path:target,fullPage});
}
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
  let passed=0;
  try {
    for (const width of widths) {
      const page=await browser.newPage({viewport:{width,height:850},isMobile:width<500,hasTouch:width<500});
      const errors=[];page.on('pageerror',error=>errors.push(error.message));
      await page.goto(base);
      await page.locator('#view-trades').waitFor();
      await seed(page);
      await noOverflow(page,'home '+width);
      const logo=await page.locator('.header .logo').boundingBox();
      const tools=await page.locator('.header-util-btn').boundingBox();
      assert.ok(logo.x+logo.width<=tools.x,'header does not overlap');
      await page.locator('.header-util-btn').click();
      await noOverflow(page,'data menu '+width);
      await page.locator('.header-util-btn').click();
      assert.equal(await page.locator('#nav-trades').evaluate(button=>button.classList.contains('active')),true);
      assert.equal(await page.locator('.journal-legacy-pnl,.crypto-summary').count(),0);
      const sample=page.locator('.journal-trade-row').filter({has:page.locator('[data-journal-trade=sample]')});
      assert.match(await sample.innerText(),/-\$0.05/);
      assert.match(await sample.innerText(),/53,027.5/);
      assert.equal(await page.locator('.tpg-left:visible').count(),0);
      for(const [category,subtabs] of Object.entries(reports)){
        await page.locator('#nav-reports').click();
        if(width<=640) await page.locator('#reports-mobile-type').selectOption(category);
        else await page.locator('#rtype-'+category).click();
        await noOverflow(page,category+' '+width);
        for(const tab of subtabs){
          await page.locator('#'+tab).click();
          await noOverflow(page,tab+' '+width);
          if(width===393 && tab==='rtab-duration') await capture(page,'17-reports-duration','#view-reports');
        }
        if(width===393) await capture(page,'18-reports-'+category,'#view-reports');
      }
      await page.locator('#nav-trades').click();
      if(width===393){
        await page.evaluate(()=>scrollTo(0,0));
        await capture(page,'01-home-upper');
        await capture(page,'02-home-full',null,true);
        await capture(page,'03-standard-card',sample);
        await page.locator('#journal-density').selectOption('compact');
        await capture(page,'04-compact-card',sample);
        await page.locator('#journal-density').selectOption('standard');
        await sample.locator('summary').click();
        await capture(page,'05-card-extra',sample);
        await sample.locator('summary').click();
        await capture(page,'06-status-cards','#trades-body');
      }
      await sample.locator('[data-journal-trade]').click();
      if(width===393){
        await capture(page,'07-detail-overview');
        await capture(page,'13-position-chart','.journal-chart');
      }
      assert.match(await page.locator('.journal-detail-heading').innerText(),/13分55秒/);
      for(const [tab,captureName] of [['overview','07-detail-overview'],['events','08-detail-events'],['images','09-detail-images'],['analysis','10-analysis-entry']]){
        await page.locator('[data-detail-tab='+tab+']').click();
        assert.equal(await page.locator('[data-detail-tab='+tab+']').getAttribute('aria-selected'),'true');
        await noOverflow(page,tab+' '+width);
        if(tab==='events'){
          const baseline=page.locator('[data-baseline-entry]');
          assert.equal(await baseline.count(),1);
          for(const value of ['New Entry','2026/12/03 23:19:24','53,027.5','0.01','$0.2500','約定後残数量','画像 1枚']){
            assert.ok((await baseline.innerText()).includes(value),value);
          }
          assert.equal(await page.locator('#trade-detail-overlay [data-event-edit]:visible').count(),0);
          assert.equal(await page.locator('#trade-detail-overlay [data-event-delete]:visible').count(),0);
        }
        if(width===393) await capture(page,captureName);
      }
      await page.locator('[data-analysis-tab=exit]').click();
      if(width===393) await capture(page,'11-analysis-exit');
      await page.locator('[data-detail-tab=images]').click();
      for(const columns of [1,2,3]){
        await page.locator('[data-saved-columns]').selectOption(String(columns));
        const grid=page.locator('[data-saved-shots] .screenshot-grid');
        assert.equal(await grid.count(),1);
        assert.equal(await grid.evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(' ').length),columns);
        assert.deepEqual(await grid.locator('img').evaluateAll(elements=>elements.map(el=>getComputedStyle(el).objectFit)),['contain','contain','contain']);
        assert.ok(await grid.locator('figure').evaluateAll(figures=>figures.every(figure=>{
          const text=figure.querySelector('figcaption').getBoundingClientRect();
          const button=figure.querySelector('[data-saved-shot-edit]').getBoundingClientRect();
          return text.bottom<=button.top+1 && button.width>=44 && button.height>=44;
        })));
        if(width===393 && columns>1) await capture(page,columns===2?'14-gallery-2':'15-gallery-3','[data-saved-shots]');
      }
      if(width===393){
        await page.locator('[data-saved-shot-edit]').first().click();
        await capture(page,'16-image-sheet','dialog[aria-label="画像を編集"]');
        await page.getByRole('button',{name:'閉じる',exact:true}).click();
      }
      await page.locator('[data-detail-action=edit]').click();
      await noOverflow(page,'edit picker '+width);
      if(width===393) await capture(page,'19-edit-picker','#journal-edit-targets');
      await page.locator('[data-journal-edit-target=legacy-entry]').click();
      assert.equal(await page.locator('[data-event-mode=import]').getAttribute('aria-pressed'),'true');
      if(width===393) await capture(page,'20-entry-import','#event-editor');
      await page.locator('[data-event-mode=manual]').click();
      assert.equal(await page.locator('#event-edit-price').inputValue(),'53027.5');
      await page.locator('#event-edit-cancel').click();
      await page.waitForFunction(()=>!detailHistoryClosing);
      await page.locator('[data-detail-action=close]').click();
      await page.waitForFunction(()=>!detailHistoryClosing);
      await page.locator('[data-journal-trade=open]').click();
      if(width===393) await capture(page,'12-open-detail');
      await page.locator('[data-detail-action=edit]').click();
      await page.locator('[data-journal-edit-target=partial]').click();
      await page.locator('[data-event-mode=manual]').click();
      if(width===393) await capture(page,'21-partial-manual','#event-editor');
      await page.locator('#event-edit-fee').fill('0.2500001');
      await page.locator('#event-edit-preview-button').click();
      await page.locator('.journal-edit-compare .journal-changed').first().waitFor();
      if(width===393) await capture(page,'22-comparison','#event-edit-preview');
      await page.locator('#event-edit-save').click();
      await page.waitForFunction(()=>!eventEditDraft);
      assert.equal(await page.evaluate(()=>load().find(t=>t.id==='open').events[0].fee),.2500001);
      await page.locator('[data-detail-action=edit]').click();
      await page.locator('[data-journal-edit-target=partial]').click();
      await page.locator('[data-event-mode=manual]').click();
      await page.locator('#event-edit-quantity').fill('9');
      await page.locator('#event-edit-preview-button').click();
      assert.equal(await page.locator('#event-edit-save').isDisabled(),true);
      if(width===393) await capture(page,'23-edit-error','#event-editor');
      await page.locator('#event-edit-cancel').click();
      const discard=page.locator('#journal-discard-editor');
      await discard.waitFor();
      if(width===393) await capture(page,'24-discard-confirmation');
      await discard.getByRole('button',{name:'編集を続ける'}).click();
      assert.equal(await page.locator('#event-edit-quantity').inputValue(),'9');
      await page.getByText('関連画像 0枚',{exact:true}).click();
      let galleryConfirmation;
      page.once('dialog',async dialog=>{galleryConfirmation=dialog.message();await dialog.dismiss();});
      await page.locator('[data-edit-open-images]').click();
      assert.match(galleryConfirmation,/未保存/);
      assert.equal(await page.locator('#event-edit-quantity').inputValue(),'9');
      assert.deepEqual(errors,[]);
      await page.close();
      passed++;
      console.log('PASS responsive views, reports, gallery, edits and exact save at '+width+'px');
    }
    const page=await browser.newPage({viewport:{width:393,height:850},isMobile:true,hasTouch:true});
    await page.goto(base);
    await page.locator('#view-trades').waitFor();
    await seed(page);
    await page.locator('[data-journal-trade=sample]').click();
    await page.locator('[data-detail-action=edit]').click();
    await page.locator('[data-journal-edit-target=common]').click();
    await page.locator('#journal-common-notes').fill('Edited without changing fills.');
    await page.locator('#event-edit-save').click();
    await page.waitForFunction(()=>!eventEditDraft && !detailHistoryClosing);
    await page.locator('[data-detail-action=edit]').click();
    await page.locator('[data-journal-edit-target=review]').click();
    await page.locator('[data-event-mode=manual]').click();
    await page.locator('#event-edit-review').fill('Updated Exit Review');
    await page.locator('#event-edit-preview-button').click();
    await page.locator('#event-edit-save').click();
    await page.waitForFunction(()=>!eventEditDraft && !detailHistoryClosing);
    const saved=await page.evaluate(async()=>{
      const trade=await dbGet('trades','sample');
      return {notes:trade.notes,review:trade.exitUpdate.review,events:trade.events,refs:trade.screenshots.map(image=>image.importImageRefs)};
    });
    assert.equal(saved.notes,'Edited without changing fills.');
    assert.equal(saved.review,'Updated Exit Review');
    assert.deepEqual(saved.events,fixture.events);
    assert.equal(saved.refs.flat().filter(ref=>ref.eventId==='exit').length,2);
    passed++;console.log('PASS common metadata and Exit Review update without touching fills or image links');
    await page.evaluate(async()=>{
      closeTradeDetail();
      const t=structuredClone(load().find(trade=>trade.id==='sample'));
      t.id='explicit';t.screenshots=[];
      const fill=(id,type,datetime,price,quantity,fee,realizedPnl=null)=>({id,type,datetime,price,quantity,fee,realizedPnl,reason:'',memo:''});
      t.events=[
        fill('en','Entry','2026-12-03T23:19:24',53027.5,.01,.25),
        fill('ad','Add Entry','2026-12-03T23:21:41',53008.2,.005,-.0013),
        fill('tp','Partial TP','2026-12-03T23:25:15',52910,.003,.072,.29),
        fill('sl','Partial SL','2026-12-03T23:29:21',53100,.002,.048,-.15),
        fill('ex','Final Exit','2026-12-03T23:33:19',52984.4,.01,.227052,.43)
      ];
      await dbPut('trades',t);await _initStorageCore();renderTrades();
    });
    await page.waitForFunction(()=>!detailHistoryClosing);
    await page.locator('[data-journal-trade=explicit]').click();
    await page.locator('[data-detail-tab=events]').click();
    const fills=page.locator('#trade-detail-overlay [data-fill-id]');
    assert.deepEqual(await fills.locator('.journal-fill-heading strong').allTextContents(),['New Entry','Add Entry','Partial TP','Partial SL','Final Exit']);
    const en=fills.first();
    for(const value of ['2026/12/03 23:19:24','53,027.5','0.01','$0.2500','約定後残数量','画像 0枚']){
      assert.ok((await en.innerText()).includes(value),value);
    }
    assert.equal(await page.locator('[data-baseline-entry]').count(),0);
    await capture(page,'08b-explicit-entry','#trade-detail-overlay [data-fill-id=en]');
    if(captures){
      const viewport=page.viewportSize();
      await page.setViewportSize({...viewport,height:1300});
      await capture(page,'08c-all-executions');
      await page.setViewportSize(viewport);
    }
    passed++;console.log('PASS explicit and virtual Entry show full execution cards without duplicate rows');
    const mutation=await page.evaluate(()=>{
      const valid=load().find(t=>t.id==='explicit');
      const event=valid.events.find(e=>e.id==='ex');
      const change=(trade,event,quantity)=>tradeMutationCandidate(trade,event.id,{event:{...event,quantity}});
      const rejects=fn=>{try{fn();return false;}catch{return true;}};
      const invalid=structuredClone(valid);invalid.events.at(-1).quantity=.011;
      const improved=change(invalid,invalid.events.at(-1),.0105);
      const sameSecond=structuredClone(valid);
      const add=sameSecond.events[1];
      sameSecond.events.splice(2,0,{...add,id:'another-add',price:53010});
      sameSecond.events.at(-1).quantity+=add.quantity;
      const updated=tradeMutationCandidate(sameSecond,'another-add',{event:{...sameSecond.events[2],fee:-.0001}});
      return {
        rejectsInvalid:rejects(()=>change(valid,event,.02)),
        rejectsWorse:rejects(()=>change(invalid,invalid.events.at(-1),.012)),
        rejectsNewIssue:rejects(()=>change(invalid,invalid.events[2],.02)),
        improvement:getResolvedTradeState(improved).issues.length,
        repairs:getResolvedTradeState(change(invalid,invalid.events.at(-1),.01)).isValid,
        duplicates:rejects(()=>tradeMutationCandidate(sameSecond,'another-add',{event:{...add}})),
        ids:updated.events.slice(1,3).map(e=>e.id),fees:updated.events.slice(1,3).map(e=>e.fee)
      };
    });
    assert.deepEqual(mutation,{rejectsInvalid:true,rejectsWorse:true,rejectsNewIssue:true,improvement:2,repairs:true,
      duplicates:true,ids:['ad','another-add'],fees:[-.0013,-.0001]});
    passed++;console.log('PASS invalid repair, worsening rejection, self exclusion and same-second identity');
    const output=await page.evaluate(()=>[
      journalNumber(-.047052,'pnl'),journalNumber(4.372429,'pnl'),journalNumber(.477052,'fee'),
      journalNumber(-.000531,'pnl'),journalNumber(0,'pnl'),journalNumber(null,'pnl'),
      journalNumber(53027.5,'price'),journalNumber(65066.66666667,'price'),journalNumber(.000000123,'price'),
      journalNumber(1.239,'ratio'),journalNumber(50.55,'percent'),journalNumber(1234567.89,'pnl'),
      journalTradeDates('2026-12-31T23:59:59','2027-01-01T00:00:01'),journalDuration(13.91666667),journalDuration(90),journalDuration(1500)]);
    assert.deepEqual(output,['-$0.05','+$4.37','$0.4771','-$0.000531','$0.00','—','53,027.5','65,066.67','0.00000012',
      '1.24','50.6','+$1,234,567.89',['2026/12/31 23:59:59','2027/01/01 00:00:01'],'13分55秒','1時間30分','1日1時間']);
    passed++;console.log('PASS display precision, tiny amounts, missing values, durations and year boundaries');
    console.log(passed+' tests passed');
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
