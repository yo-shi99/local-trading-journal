const { revealJournalField } = require('./journal-ui-fixtures.cjs');
const{chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs/promises');
const base=process.env.JOURNAL_TEST_URL||'http://127.0.0.1:8088';
const entry=(datetime='2026-11-11 00:38:58',qty='.045',fee='0')=>`更新種別: New Entry\n銘柄: BTC\n方向: Short\nエントリー日時: ${datetime}\nエントリー価格: 73400\nポジションサイズ: ${qty} BTC\n手数料: ${fee}\nFutures CVD: Entry分析\nエントリー根拠: 保持`;
const update=(type='Partial TP',pnl='5.6373',fee='0.757153',qty='.023',datetime='2026-11-11 00:40:39')=>`更新種別: ${type}\n決済日時: ${datetime}\n決済価格: ${type==='Final Exit'?'73190.6':'73154.9'}\n決済数量: ${qty} BTC\n実現損益: ${pnl} USDT${fee===undefined?'':'\n手数料: '+fee+' USDT'}\n理由: 一部利確\n未知項目: raw保持`;
(async()=>{let passed=0;const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
async function test(name,fn,width=412){const context=await browser.newContext({viewport:{width,height:915},isMobile:true,hasTouch:true,timezoneId:'Asia/Tokyo'});const p=await context.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>d.accept());try{await p.goto(base);await p.waitForSelector('.day-cell',{state:'attached'});await fn(p);assert.deepEqual(errors,[]);passed++;console.log('PASS',name);}finally{await context.close();}}
async function analyse(p,raw){await revealJournalField(p,'#update-import-source'); await p.locator('#update-import-source').waitFor(); if (await p.locator('#update-import-source').getAttribute('open') === null) await p.locator('#update-import-source > summary').click(); await revealJournalField(p,'#update-import-text'); await p.locator('#update-import-text').fill(raw);await revealJournalField(p,'#update-import-analyse'); await p.locator('#update-import-analyse').click();await p.waitForFunction(()=>document.getElementById('update-import-status').textContent!=='解析しています…');}
async function confirm(p){assert.equal(await p.locator('#update-import-confirm').isEnabled(),true,await p.locator('#update-import-status').innerText());await revealJournalField(p,'#update-import-confirm'); await p.locator('#update-import-confirm').click();await p.waitForFunction(()=>!hasTradeEditorNavigation()&&!tradeEditorHistoryClosing&&!updateImportSaving&&activeTradeDetailId);}
async function create(p,raw=entry()){await p.locator('.header-add-btn').click();await analyse(p,raw);await confirm(p);return p.evaluate(()=>load()[0].id);}
async function append(p,raw){await p.evaluate(()=>editTradeEntry('append'));await analyse(p,raw);await confirm(p);}
async function real(p){await create(p);await append(p,update());await append(p,update('Final Exit','4.6068','0.724586','.022','2026-11-11 00:46:35'));}
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-12,`${a} != ${b}`);
try{
await test('seconds source survives preview, changed wall clock and unintentional default reset',async p=>{
 await p.evaluate(()=>{const Original=Date;window.Date=class extends Original{constructor(...args){super(...(args.length?args:[new Original('2026-11-09T12:40:00Z').getTime()]));}static now(){return new Original('2026-11-09T12:40:00Z').getTime();}};});
 await p.locator('.header-add-btn').click();assert.equal(await p.locator('#crypto-entry-at').inputValue(),'2026-11-09T21:40');
 await analyse(p,entry('2026-11-09 21:05:18','.01'));assert.equal(await p.locator('#crypto-entry-at').inputValue(),'2026-11-09T21:05:18');assert.ok((await p.locator('#update-import-preview').innerText()).includes('2026/11/09 21:05:18'));
 await p.evaluate(()=>{document.getElementById('crypto-entry-at').value='2026-11-09T22:00';});await confirm(p);assert.equal(await p.evaluate(()=>load()[0].cryptoJournal.entryAt),'2026-11-09T21:05:18');assert.equal(await p.evaluate(()=>load()[0].legs[0].date),'2026-11-09T21:05:18');await p.reload();await p.waitForFunction(()=>load().length===1);assert.equal(await p.evaluate(()=>load()[0].cryptoJournal.entryAt),'2026-11-09T21:05:18');
 await p.evaluate(()=>openTradeDetail(load()[0].id));await append(p,update('Final Exit','1','0','.01','2026-11-09 21:38:52'));assert.equal(await p.evaluate(()=>getResolvedTradeState(load()[0]).status),'Closed');
});
await test('explicit post-parse manual Entry time survives re-preview and Save',async p=>{await p.locator('.header-add-btn').click();const text=entry();await analyse(p,text);await revealJournalField(p,'#crypto-entry-at'); await p.locator('#crypto-entry-at').fill('2026-11-11T00:39:12');await revealJournalField(p,'#update-import-analyse'); await p.locator('#update-import-analyse').click();assert.ok((await p.locator('#update-import-preview').innerText()).includes('00:39:12'));await confirm(p);assert.equal(await p.evaluate(()=>load()[0].cryptoJournal.entryAt),'2026-11-11T00:39:12');});
await test('zero seconds survive browser normalization and later Entry memo edit',async p=>{await create(p,entry('2026-11-11 00:38:00'));await p.evaluate(()=>editTradeEntry('fields'));await revealJournalField(p,'#crypto-review'); await p.locator('#crypto-review').fill('Entryメモ修正');await revealJournalField(p,'.journal-manual-actions button[onclick="saveTrade()"]'); await p.getByRole('button',{name:'Save Trade',exact:true}).click();await p.waitForFunction(()=>!cryptoSaving&&!hasTradeEditorNavigation());assert.equal(await p.evaluate(()=>load()[0].cryptoJournal.entryAt),'2026-11-11T00:38:00');});
await test('genuinely earlier Exit is rejected without changing Entry or events',async p=>{await create(p);const before=await p.evaluate(()=>JSON.stringify(load()[0]));await p.evaluate(()=>editTradeEntry('append'));await analyse(p,update('Final Exit','1','0','.045','2026-11-11 00:38:57'));assert.equal(await p.locator('#update-import-confirm').isEnabled(),false);assert.ok((await p.locator('#update-import-status').innerText()).includes('EXIT_EXCEEDS_ENTRY'));assert.equal(await p.evaluate(()=>JSON.stringify(load()[0])),before);
 await p.evaluate(()=>cancelForm());await p.waitForFunction(()=>!tradeEditorHistoryClosing);
 await p.evaluate(async()=>{const t=await dbGet('trades',load()[0].id);t.events=[{id:'past-exit',type:'Final Exit',datetime:'2026-11-11T00:38:57',price:73190.6,quantity:.045,realizedPnl:1,fee:0,reason:'',memo:''}];await dbPut('trades',t);await _initStorageCore();});
 assert.equal(await p.evaluate(()=>getResolvedTradeState(load()[0]).status),'Invalid');await p.evaluate(()=>openEventEditor('legacy-entry'));
 await p.locator('#event-edit-text').fill(entry('2026-11-11 00:38:01'));await p.locator('#event-edit-analyse').click();await p.locator('#event-edit-save').click();await p.waitForFunction(()=>!eventEditDraft&&!detailHistoryClosing);
 assert.equal(await p.evaluate(()=>load()[0].cryptoJournal.entryAt),'2026-11-11T00:38:01');assert.equal(await p.evaluate(()=>getResolvedTradeState(load()[0]).status),'Closed');assert.equal(await p.evaluate(()=>load()[0].events[0].id),'past-exit');
});
await test('untyped Entry registration is rejected and saved Entry stays editable',async p=>{await p.locator('.header-add-btn').click();await analyse(p,entry('2026-11-11 00:38').replace('更新種別: New Entry\n',''));assert.equal(await p.locator('#update-import-confirm').isEnabled(),false);await analyse(p,entry('2026-11-11 00:38'));await confirm(p);assert.equal(await p.evaluate(()=>load()[0].cryptoJournal.entryAt),'2026-11-11T00:38');await p.evaluate(()=>editTradeEntry('fields'));await revealJournalField(p,'#crypto-entry-at'); await p.locator('#crypto-entry-at').fill('2026-11-11T00:37:42');await revealJournalField(p,'.journal-manual-actions button[onclick="saveTrade()"]'); await p.getByRole('button',{name:'Save Trade',exact:true}).click();await p.waitForFunction(()=>!cryptoSaving&&!hasTradeEditorNavigation());assert.equal(await p.evaluate(()=>load()[0].cryptoJournal.entryAt),'2026-11-11T00:37:42');});
await test('provided real exchange sample preserves gross/fees/raw/Entry and books Net everywhere',async p=>{await real(p);const s=await p.evaluate(()=>getResolvedTradeState(load()[0]));near(s.grossRealizedPnl,10.2441);near(s.totalFees,1.481739);near(s.netRealizedPnl,8.762361);assert.equal(s.status,'Closed');assert.equal(s.result,'Win');assert.equal(s.remainingQuantity,0);await p.locator('[data-detail-tab=events]').click();for(const summary of await p.locator('.trade-event-card:not(.journal-entry-baseline) .journal-fill-footer > details > summary').all())await summary.click();const cards=await p.locator('.trade-event-card:not(.journal-entry-baseline)').allInnerTexts();assert.ok(cards[0].includes('13.43%'));assert.ok(cards[1].includes('15.73%'));assert.ok(cards[0].includes('0.7572'));assert.ok(cards[0].includes('4.88'));assert.ok((await p.locator('#trade-detail-overlay').innerText()).includes('8.76'));const t=await p.evaluate(()=>load()[0]);assert.equal(t.events[0].realizedPnl,5.6373);assert.equal(t.events[0].fee,.757153);assert.equal(t.events[1].price,73190.6);assert.equal(t.events[1].datetime,'2026-11-11T00:46:35');assert.equal(t.events[0].netRealizedPnl,undefined);assert.equal(t.cryptoJournal.entryAt,'2026-11-11T00:38:58');assert.ok(t.events[0].rawText.includes('未知項目'));
 await p.goBack();await p.waitForFunction(()=>!activeTradeDetailId);await p.evaluate(()=>{curMonth=new Date(2026,10,1);renderCalendar();switchView('trades');renderStats();});assert.ok((await p.locator('#trades-body').innerText()).includes('8.76'));assert.ok((await p.locator('[onclick="openDay(\'2026-11-11\')"] .day-pnl').innerText()).includes('8.76'));near(await p.evaluate(()=>computeStats(load()).totalPnl),8.762361);
 for(const weekly of [false,true]){await p.evaluate(weekly=>weekly?openWeek('2026-11-09','2026-11-15'):openDay('2026-11-11'),weekly);const text=await p.locator('#day-summary').innerText();for(const value of ['10.24','1.4817','8.76'])assert.ok(text.includes(value));}
});
await test('Net loss overrides positive gross; zero gross fee rate never NaN/Infinity',async p=>{await create(p);await p.evaluate(()=>editTradeEntry('append'));await analyse(p,update('Final Exit','.3','.5','.045')+'\n結果: Win');assert.ok((await p.locator('#update-import-preview').innerText()).includes('結果: Loss'));await confirm(p);assert.equal(await p.evaluate(()=>tradeOutcome(load()[0])),'Loss');near(await p.evaluate(()=>getPnl(load()[0])),-.2);await p.evaluate(()=>openEventEditor(''+load()[0].events[0].id));await p.locator('[data-event-mode=manual]').click(); await p.locator('#event-edit-realizedPnl').fill('0');await p.locator('#event-edit-preview-button').click();await p.locator('#event-edit-save').click();await p.waitForFunction(()=>!eventEditDraft&&!detailHistoryClosing);assert.equal(await p.evaluate(()=>getEventFinancials(load()[0].events[0]).feeRate),null);assert.ok(!(await p.locator('.trade-event-card:not(.journal-entry-baseline)').innerText()).match(/Infinity|NaN/));});
await test('manual fee edit and pasted fee edit update same ID/count and recalculate',async p=>{await real(p);const before=await p.evaluate(()=>({entry:structuredClone(load()[0].cryptoJournal),ids:load()[0].events.map(e=>e.id)}));await p.evaluate(()=>openEventEditor(load()[0].events[1].id));await p.locator('[data-event-mode=manual]').click(); await p.locator('#event-edit-fee').fill('1');await p.locator('#event-edit-preview-button').click();await p.locator('#event-edit-save').click();await p.waitForFunction(()=>!eventEditDraft&&!detailHistoryClosing);near(await p.evaluate(()=>getPnl(load()[0])),8.486947);await p.evaluate(()=>openEventEditor(load()[0].events[1].id));const raw=update('Final Exit','4.6068','0.724586','.022','2026-11-11 00:46:35');await p.locator('#event-edit-text').fill(raw);await p.locator('#event-edit-analyse').click();await p.locator('#event-edit-save').click();await p.waitForFunction(()=>!eventEditDraft&&!detailHistoryClosing);near(await p.evaluate(()=>getPnl(load()[0])),8.762361);assert.deepEqual(await p.evaluate(()=>load()[0].events.map(e=>e.id)),before.ids);assert.deepEqual(await p.evaluate(()=>load()[0].cryptoJournal),before.entry);});
await test('no-fee paste edit preserves stored fee; explicit manual clear is rejected',async p=>{await real(p);await p.evaluate(()=>openEventEditor(load()[0].events[1].id));await p.locator('#event-edit-text').fill(update('Final Exit','4.6068','0.724586','.022','2026-11-11 00:46:35').replace('\n手数料: 0.724586 USDT',''));await p.locator('#event-edit-analyse').click();assert.equal(await p.locator('#event-edit-fee').inputValue(),'0.724586');await p.locator('[data-event-mode=manual]').click(); await p.locator('#event-edit-fee').fill('');await p.locator('#event-edit-preview-button').click();assert.equal(await p.locator('#event-edit-save').isEnabled(),false);assert.match(await p.locator('#event-edit-preview').innerText(),/登録済みの手数料/);assert.equal(await p.evaluate(()=>load()[0].events[1].fee),.724586);});
await test('backup/restore preserves second timestamps, fee, raw, category/Blob, Entry/Exit analysis',async p=>{await real(p);await p.evaluate(async()=>{const t=await dbGet('trades',load()[0].id),canvas=document.createElement('canvas');canvas.width=20;canvas.height=20;const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/webp'));t.screenshots=[{id:'img',name:'img.webp',type:blob.type,width:20,height:20,size:blob.size,blob,category:'Entry'}];t.exitUpdate={reason:'Exit',review:'保持',memo:'',analysis:{exitFuturesCvd:'Exit分析'}};await dbPut('trades',t);await _initStorageCore();});const before=await p.evaluate(async()=>screenshotsForBackup(await dbSnapshot()));const dl=p.waitForEvent('download');await p.evaluate(()=>backupData());const json=await fs.readFile(await(await dl).path());assert.equal(JSON.parse(json).version,10);assert.equal(JSON.parse(json).databaseVersion,5);await p.evaluate(()=>deleteTrade(load()[0].id));await p.waitForFunction(()=>load().length===0);const loaded=p.waitForEvent('load');await p.setInputFiles('#restore-input',{name:'fees.json',mimeType:'application/json',buffer:json});await loaded;await p.waitForFunction(()=>load().length===1);assert.deepEqual(await p.evaluate(async()=>screenshotsForBackup(await dbSnapshot())),before);assert.equal(await p.evaluate(()=>load()[0].screenshots[0].blob instanceof Blob),true);near(await p.evaluate(()=>getPnl(load()[0])),8.762361);});
await test('all five imported rebates persist, edit, and round-trip without creating an Entry event',async p=>{
 const id=await create(p,entry('2026-11-11 00:38:58','.045','-0.5 USDC'));
 const saved=await p.evaluate(id=>dbGet('trades',id),id);
 assert.equal(saved.cryptoJournal.entryFee,-.5);assert.equal(Object.hasOwn(saved,'events'),false);
 await append(p,'更新種別: Add Entry\n日時: 2026-11-12 00:40:00\n価格: 73400\n数量: 0.005 BTC\n手数料: -.25 USD');
 await append(p,update('Partial TP','1','-.125','.01','2026-11-13 00:40:39'));
 await append(p,update('Partial SL','-.25','-.125','.01','2026-11-14 00:40:39'));
 await append(p,update('Final Exit','.125','-.25','.03','2026-11-15 00:46:35'));
 const before=await p.evaluate(()=>load()[0]);
 assert.deepEqual(before.events.map(e=>[e.type,e.fee]),[['Add Entry',-.25],['Partial TP',-.125],['Partial SL',-.125],['Final Exit',-.25]]);
 assert.equal(before.events[0].realizedPnl,null);
 async function editFee(eventId,fee){
  await p.evaluate(id=>openEventEditor(id),eventId);
  await p.locator('[data-event-mode=manual]').click(); await p.locator('#event-edit-fee').fill(fee);await p.locator('#event-edit-preview-button').click();
  await p.locator('#event-edit-save').click();await p.waitForFunction(()=>!eventEditDraft&&!detailHistoryClosing);
 }
 for(const index of [0,1,2,3])await editFee(before.events[index].id,String(-(index+1)/4));
 assert.deepEqual(await p.evaluate(()=>load()[0].events.map(e=>e.id)),before.events.map(e=>e.id));
 assert.deepEqual(await p.evaluate(()=>load()[0].events.map(e=>e.fee)),[-.25,-.5,-.75,-1]);
 assert.deepEqual(await p.evaluate(()=>load()[0].events.map(({fee,...facts})=>facts)),before.events.map(({fee,...facts})=>facts));
 await p.evaluate(()=>editTradeEntry('fields'));await revealJournalField(p,'#crypto-entry-fee'); await p.locator('#crypto-entry-fee').fill('-.75 USDC');
 await revealJournalField(p,'.journal-manual-actions button[onclick="saveTrade()"]'); await p.getByRole('button',{name:'Save Trade',exact:true}).click();
 await p.waitForFunction(()=>!cryptoSaving&&!hasTradeEditorNavigation()&&!tradeEditorHistoryClosing);
 assert.equal(await p.evaluate(()=>load()[0].cryptoJournal.entryFee),-.75);
 const download=p.waitForEvent('download');await p.evaluate(()=>backupData());
 const json=await fs.readFile(await(await download).path());
 assert.equal(JSON.parse(json).version,10);assert.equal(JSON.parse(json).databaseVersion,5);
 await p.evaluate(()=>deleteTrade(load()[0].id));await p.waitForFunction(()=>load().length===0);
 const loaded=p.waitForEvent('load');
 await p.setInputFiles('#restore-input',{name:'fees.json',mimeType:'application/json',buffer:json});
 await loaded;await p.waitForFunction(()=>load().length===1);
 const restored=await p.evaluate(()=>load()[0]);
 assert.equal(restored.cryptoJournal.entryFee,-.75);assert.deepEqual(restored.events.map(e=>e.fee),[-.25,-.5,-.75,-1]);
 assert.deepEqual(restored.events.map(e=>e.id),before.events.map(e=>e.id));
 await p.evaluate(async()=>{const t=load()[0];await appendTradeEvent(t.id,{type:'Entry',datetime:'2026-11-10T09:00',price:73400,quantity:.045,fee:0});openTradeDetail(t.id);});
 const entryEvent=await p.evaluate(()=>load()[0].events[0]);
 await editFee(entryEvent.id,'-.125');
 const explicit=await p.evaluate(()=>({fee:load()[0].events[0].fee,entryFee:load()[0].cryptoJournal.entryFee,total:getResolvedTradeState(load()[0]).totalFees}));
 assert.deepEqual(explicit,{fee:-.125,entryFee:-.75,total:-2.625});
});
await test('invalid New Entry paste is blocked and a signed manual fee is saved',async p=>{
 await p.locator('.header-add-btn').click();
 for(const value of ['-1 BTC','NaN','Infinity']){
  await analyse(p,entry('2026-11-11 00:38:58','.045',value));
  assert.equal(await p.locator('#update-import-confirm').isEnabled(),false);
  assert.match(await p.locator('#update-import-status').innerText(),/手数料/);
 }
 await analyse(p,entry('2026-11-11 00:38:58','.045','0'));
 assert.equal(await p.evaluate(()=>load().length),0);
 await revealJournalField(p,'#crypto-entry-fee'); await p.locator('#crypto-entry-fee').fill('-1');await revealJournalField(p,'#update-import-analyse'); await p.locator('#update-import-analyse').click();
 await revealJournalField(p,'#update-import-confirm'); await p.locator('#update-import-confirm').click();
 await p.waitForFunction(()=>load().length===1);
 assert.equal(await p.evaluate(()=>load()[0].cryptoJournal.entryFee),-1);
 assert.equal(await p.evaluate(()=>getResolvedTradeState(load()[0]).netRealizedPnl),1);
});
await test('new amounts required with one error list and no writes, legacy incomplete details stay editable',async p=>{
 await p.locator('.header-add-btn').click();
 await analyse(p,'更新種別: New Entry');
 const errors=await p.locator('#update-import-status').innerText();
 for(const label of ['銘柄','方向','エントリー日時','エントリー価格','ポジションサイズ','手数料'])assert.ok(errors.includes(label));
 assert.equal(await p.locator('#update-import-confirm').isEnabled(),false);
 assert.equal(await p.evaluate(async()=> (await dbSnapshot()).trades.length),0);
 await analyse(p,entry());await confirm(p);
 const before=await p.evaluate(()=>JSON.stringify(load()[0]));
 await p.evaluate(()=>editTradeEntry('append'));
 await analyse(p,'更新種別: Final Exit');
 const updateErrors=await p.locator('#update-import-status').innerText();
 for(const label of ['日時','価格','数量','実現損益','手数料'])assert.ok(updateErrors.includes(label));
 assert.equal(await p.locator('#update-import-confirm').isEnabled(),false);
 assert.equal(await p.evaluate(async()=>JSON.stringify(await dbGet('trades',load()[0].id))),before);
 await p.evaluate(()=>cancelForm());await p.waitForFunction(()=>!tradeEditorHistoryClosing);
 await p.evaluate(async()=>{
   const t=load()[0];
   await appendTradeEvent(t.id,{type:'Partial TP',datetime:'2026-11-12T00:00',price:73401,quantity:.02,realizedPnl:10});
   await appendTradeEvent(t.id,{type:'Final Exit',datetime:'2026-11-13T00:00',price:73402,quantity:.025});
   renderTradeDetail();
 });
 await p.locator('[data-detail-tab=events]').click();
 await p.getByText('状態の補足',{exact:true}).click();
 const detail=await p.locator('#trade-detail-overlay').innerText();
 assert.match(detail,/判定保留/);assert.match(detail,/登録済み分/);assert.match(detail,/未確定/);
 await p.evaluate(()=>openEventEditor(load()[0].events[1].id));
 await p.locator('[data-event-mode=manual]').click(); await p.locator('#event-edit-reason').fill('メモ修正');
 await p.locator('#event-edit-preview-button').click();await p.locator('#event-edit-save').click();
 await p.waitForFunction(()=>!eventEditDraft&&!detailHistoryClosing);
 assert.equal(await p.evaluate(()=>load()[0].events[1].realizedPnl),null);
 assert.equal(await p.evaluate(()=>Object.hasOwn(load()[0].events[1],'fee')),false);
 await p.evaluate(()=>{closeTradeDetail();});await p.waitForFunction(()=>!detailHistoryClosing);
 await p.evaluate(()=>{curMonth=new Date(2026,10,1);renderCalendar();openDay('2026-11-13');});
 assert.match(await p.locator('#day-summary').innerText(),/損益未確定/);
 assert.match(await p.locator('[onclick="openDay(\'2026-11-13\')"] .day-pnl').innerText(),/未確定/);
});
await test('fee save abort rolls back amount and prior fee without corrupting cached trade',async p=>{await real(p);const before=await p.evaluate(()=>JSON.stringify(load()[0]));await p.evaluate(()=>openEventEditor(load()[0].events[1].id));await p.locator('[data-event-mode=manual]').click(); await p.locator('#event-edit-fee').fill('2');await p.locator('#event-edit-preview-button').click();await p.evaluate(()=>{window.origFeePut=IDBObjectStore.prototype.put;IDBObjectStore.prototype.put=function(v){if(this.name==='trades'){this.transaction.abort();throw new Error('test abort');}return origFeePut.call(this,v);};});await p.locator('#event-edit-save').click();await p.waitForFunction(()=>!eventEditBusy);assert.equal(await p.evaluate(()=>JSON.stringify(load()[0])),before);await p.evaluate(()=>IDBObjectStore.prototype.put=origFeePut);assert.equal(await p.evaluate(async()=>JSON.stringify(await dbGet('trades',load()[0].id))),before);});

await test('legacy partial -> explicit zero switches every financial surface atomically and cannot be cleared',async p=>{
 await create(p);
 await append(p,update('Partial TP','.1','.5','.023','2026-11-11 00:40:39'));
 await p.evaluate(async()=>{const t=load()[0]; await appendTradeEvent(t.id,{type:'Final Exit',datetime:'2026-11-16T00:46:35',price:73190.6,quantity:.022,realizedPnl:.2});refreshTradeManagementViews();});
 const original=await p.evaluate(()=>({entry:structuredClone(load()[0].cryptoJournal),ids:load()[0].events.map(e=>e.id),pnl:load()[0].events.map(e=>e.realizedPnl)}));
 let checkedBefore=false;
 async function surfaces(complete){
  const s=await p.evaluate(()=>getResolvedTradeState(load()[0]));assert.equal(s.feeCoverage,complete?'complete':'partial');assert.equal(s.accountingBasis,complete?'net':'gross');near(s.realizedPnl,complete?-.2:.3);assert.equal(s.result,complete?'Loss':'Win');
  if(complete)near(s.netRealizedPnl,-.2);else assert.equal(s.netRealizedPnl,null);
  await p.locator('[data-detail-tab=events]').click();
  await p.getByText('状態の補足',{exact:true}).click();
  const text=await p.locator('#trade-detail-overlay').innerText();assert.ok(text.includes(complete?'全約定登録済':'一部未登録・Net未確定'));
  const t=await p.evaluate(()=>load()[0]);assert.equal(Object.hasOwn(t.events[1],'fee'),complete);if(complete)assert.equal(t.events[1].fee,0);
  assert.deepEqual(t.events.map(e=>e.id),original.ids);assert.deepEqual(t.events.map(e=>e.realizedPnl),original.pnl);assert.deepEqual(t.cryptoJournal,original.entry);
  const live=await p.evaluate(()=>Object.fromEntries([...document.querySelectorAll('#stats-bar .stat-card')].map(el=>[el.querySelector('.stat-label').textContent,el.querySelector('.stat-value').textContent])));assert.equal(live.Wins,complete?'0':'1');assert.equal(live.Losses,complete?'1':'0');assert.ok(live['Realized P&L'].includes(complete?'-$0.20':'$0.30'));
  if(checkedBefore){const liveList=await p.locator('#trades-body').innerText();assert.ok(liveList.includes(complete?'LOSS':'WIN'));assert.ok((await p.locator('[onclick="openDay(\'2026-11-11\')"] .day-pnl').innerText()).includes(complete?'-$0.40':'$0.10'));}
  checkedBefore=true;
  await p.goBack();await p.waitForFunction(()=>!activeTradeDetailId);
  await p.evaluate(()=>{curMonth=new Date(2026,10,1);renderCalendar();renderStats();switchView('trades');});
  await p.locator('#trades-body summary').first().click();
  const list=await p.locator('#trades-body').innerText();assert.ok(list.includes(complete?'LOSS':'WIN'));assert.ok(list.includes(complete?'-$0.20':'$0.30'));
  const stats=await p.evaluate(()=>computeStats(load()));near(stats.totalPnl,complete?-.2:.3);assert.equal(stats.wins,complete?0:1);assert.equal(stats.losses,complete?1:0);assert.equal(stats.pf,complete?'0.00':'∞');
  const actualStats=await p.evaluate(()=>Object.fromEntries([...document.querySelectorAll('#stats-bar .stat-card')].map(el=>[el.querySelector('.stat-label').textContent,el.querySelector('.stat-value').textContent])));
  assert.equal(actualStats.Wins,complete?'0':'1');assert.equal(actualStats.Losses,complete?'1':'0');assert.ok(actualStats['Realized P&L'].includes(complete?'-$0.20':'$0.30'));assert.equal((await p.locator('.stat-primary strong').innerText()),complete?'-$0.20':'未確定');
  for(const [date,expected]of [['2026-11-11',complete?'-$0.40':'$0.10'],['2026-11-16','$0.20']])assert.ok((await p.locator(`[onclick="openDay('${date}')"] .day-pnl`).innerText()).includes(expected));
  for(const weekly of [false,true])for(const closing of [false,true]){
    await p.evaluate(({weekly,closing})=>weekly?openWeek(closing?'2026-11-16':'2026-11-09',closing?'2026-11-22':'2026-11-15'):openDay(closing?'2026-11-16':'2026-11-11'),{weekly,closing});
    const values=await p.evaluate(()=>Object.fromEntries([...document.querySelectorAll('#day-summary .ds-card')].map(el=>[el.querySelector('.ds-label').textContent,el.querySelector('.ds-value').textContent])));
    assert.equal(values['Realized P&L'],closing?'+$0.20':complete?'-$0.40':'+$0.10');assert.equal(values['Closed Trades'],closing?'1':'0');assert.equal(values.Wins,closing&&!complete?'1':'0');assert.equal(values.Losses,closing&&complete?'1':'0');assert.equal(values['Net P&L'],complete?(closing?'+$0.20':'-$0.40'):'未確定');
  }
  await p.evaluate(()=>{closeModal();openTradeDetail(load()[0].id);});
 }
 await surfaces(false);
 await p.evaluate(()=>openEventEditor(load()[0].events[1].id));await p.locator('[data-event-mode=manual]').click(); await p.locator('#event-edit-fee').fill('0');await p.locator('#event-edit-preview-button').click();await p.locator('#event-edit-save').click();await p.waitForFunction(()=>!eventEditDraft&&!detailHistoryClosing);
 await surfaces(true);
 await p.evaluate(()=>openEventEditor(load()[0].events[1].id));await p.locator('[data-event-mode=manual]').click(); await p.locator('#event-edit-fee').fill('');await p.locator('#event-edit-preview-button').click();
 assert.equal(await p.locator('#event-edit-save').isEnabled(),false);
 await p.reload();await p.waitForFunction(()=>load().length===1);assert.equal(await p.evaluate(()=>getResolvedTradeState(load()[0]).feeCoverage),'complete');near(await p.evaluate(()=>getPnl(load()[0])),-.2);
});
for(const mode of ['seconds','minutes','manual-after-parse'])await test('Parse/Preview/Save/reload Entry datetime source '+mode,async p=>{
 const datetime=mode==='minutes'?'2026-11-09 21:05':'2026-11-09 21:05:18';let raw=entry(datetime);
 await p.locator('.header-add-btn').click();await analyse(p,raw);
 let expected=datetime.replace(' ','T');assert.ok((await p.locator('#update-import-preview').innerText()).includes(expected.replaceAll('-','/').replace('T',' ')));
 if(mode==='manual-after-parse'){expected='2026-11-09T21:06:07';await revealJournalField(p,'#crypto-entry-at'); await p.locator('#crypto-entry-at').fill(expected);await revealJournalField(p,'#update-import-analyse'); await p.locator('#update-import-analyse').click();await p.waitForFunction(value=>updateImportPending?.c.entryAt===value,expected);assert.ok((await p.locator('#update-import-preview').innerText()).includes(expected.replaceAll('-','/').replace('T',' ')));}
 await confirm(p);assert.equal(await p.evaluate(()=>load()[0].cryptoJournal.entryAt),expected);
 await p.reload();await p.waitForFunction(()=>load().length===1);
 assert.equal(await p.evaluate(()=>load()[0].cryptoJournal.entryAt),expected);assert.equal(await p.evaluate(()=>load()[0].legs[0].date),expected);assert.equal(await p.evaluate(()=>load()[0].cryptoJournal.analysisText),raw);
 await p.evaluate(()=>{openTradeDetail(load()[0].id);editTradeEntry('fields');});assert.equal(await p.locator('#crypto-entry-at').inputValue(),expected);
});
for(const width of [320,412,915])await test('mobile seconds Entry + fee preview/detail/editor fit '+width,async p=>{await real(p);assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);await p.evaluate(()=>openEventEditor(load()[0].events[0].id));await p.locator('[data-event-mode=manual]').click();assert.equal(await p.locator('#event-edit-fee').isVisible(),true);assert.equal(await p.locator('#trade-detail-overlay').evaluate(el=>el.scrollWidth>el.clientWidth),false);},width);
console.log(passed+' tests passed');
}finally{await browser.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
