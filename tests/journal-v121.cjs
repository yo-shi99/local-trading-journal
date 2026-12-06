const assert = require('node:assert/strict');
const fs = require('node:fs');
const { chromium } = require('playwright');
const base = process.env.JOURNAL_TEST_URL || 'http://127.0.0.1:8088';
const captures = process.env.JOURNAL_SCREENSHOTS;
const sample = [...fs.readFileSync(require('node:path').join(__dirname,'../docs/bulk-trade-import.md'),'utf8')
  .matchAll(/```text\n(Bulk Trade Import: 1[\s\S]*?)\n```/g)].at(-1)[1];

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', args: ['--no-sandbox'] });
  let passed = 0;
  async function test(name, width, run) {
    const context = await browser.newContext({ viewport: { width, height: 850 }, isMobile: width < 500, hasTouch: width < 500 });
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const capture = async label => {
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), label);
      if (captures) await page.screenshot({ path: captures + '/' + label + '.png', fullPage: false });
    };
    try {
      await page.goto(base);
      await page.waitForSelector('.day-cell',{state:'attached'});
      await run(page, capture);
      assert.deepEqual(errors, []);
      passed++;
      console.log('PASS', name);
    } finally { await context.close(); }
  }
  try {
    await test('mobile top, review modes, scoped cursor crop, persistence and detail tabs', 320, async (page, capture) => {
      await capture('01-top');
      const filter = page.locator('#journal-search > summary');
      await filter.click();
      await page.locator('#global-filter-bar').scrollIntoViewIfNeeded();
      await capture('02-filters');
      await filter.click();
      await page.locator('.journal-actions').getByRole('button',{name:'一括登録',exact:true}).click();
      const canvas = await page.evaluate(() => {
        const c = document.createElement('canvas'); c.width=720; c.height=380;
        const g=c.getContext('2d'); g.fillStyle='#172539'; g.fillRect(0,0,720,380);
        g.strokeStyle='#82baf5'; g.lineWidth=4; g.beginPath(); g.moveTo(0,260);
        for(let i=1;i<=20;i++)g.lineTo(i*36,260-i*7+Math.sin(i)*35); g.stroke();
        g.fillStyle='white'; g.font='16px sans-serif'; g.fillText('12/05 09:15',240,368);
        return c.toDataURL().split(',')[1];
      });
      await page.setInputFiles('#bulk-trade-files',{ name:'chart.png', mimeType:'image/png', buffer:Buffer.from(canvas,'base64') });
      await page.waitForFunction(() => !bulkTradeBusy && bulkTradeFiles.length === 1);
      await page.locator('#bulk-trade-text').fill(sample.replace(',"history.png"',''));
      await page.locator('#bulk-trade-analyse').click();
      await page.waitForFunction(() => !bulkTradeBusy && bulkTradePreview?.drafts.length === 1);
      await page.locator('[data-review-offset]').fill('+09:00');
      await page.locator('[data-review-offset]').press('Tab');
      assert.match(await page.locator('[data-review-attention]').textContent(),/0枚/);
      await page.locator('[data-file]').first().scrollIntoViewIfNeeded();
      await capture('03-gallery');
      await page.locator('[data-file] [data-bulk-sheet]').click();
      await page.locator('#bulk-link-sheet').waitFor();
      await capture('10-link-sheet');
      await page.locator('#bulk-link-sheet [data-crop-manual]').click();
      const cropDialog = page.locator('#journal-crop-dialog');
      const picture = cropDialog.locator('img');
      await picture.waitFor();
      await cropDialog.locator('[data-crop-clear]').click();
      await page.locator('#bulk-link-sheet [data-crop-manual]').click();
      await picture.waitFor();
      await picture.scrollIntoViewIfNeeded();
      const bounds = await picture.boundingBox();
      await page.mouse.move(bounds.x+bounds.width*.25,bounds.y+bounds.height*.35);
      await page.mouse.down();
      await page.mouse.move(bounds.x+bounds.width*.73,bounds.y+bounds.height*.65,{steps:5});
      await page.mouse.up();
      assert.equal(await cropDialog.locator('[data-crop-apply]').isEnabled(),true);
      await capture('11-manual-region');
      await cropDialog.locator('[data-crop-apply]').click();
      await page.locator('#bulk-link-sheet [data-sheet-close]').click();
      await page.locator('[data-bulk-image]').first().click();
      assert.ok(await page.locator('.bulk-image-large').isVisible());
      await page.locator('[data-cursor-crop]').click();
      await page.waitForSelector('#bulk-trade-preview canvas');
      await page.locator('#bulk-trade-preview canvas').scrollIntoViewIfNeeded();
      await capture('04-cursor');
      await page.locator('[data-file] [data-bulk-sheet]').click();
      await page.locator('#bulk-link-sheet [data-sheet-close]').click();
      await page.locator('[data-mark-reviewed]').click();
      await page.locator('[data-review-mode=trades]').click();
      await page.locator('#bulk-trade-preview details').first().locator('summary').click();
      await capture('05-review-trades');
      await page.locator('[data-bulk-sheet]').first().click();
      await page.locator('#bulk-link-sheet [data-sheet-close]').click();
      await page.locator('[data-review-mode=gallery]').click();
      assert.match(await page.locator('[data-file]').textContent(), /レビュー済み/);
      await page.locator('#bulk-trade-save').click();
      await page.waitForFunction(() => load().length === 1);
      assert.equal(await page.evaluate(() => load()[0].screenshots[0].cursorMetadata.raw),'12/05 09:15');
      assert.ok(await page.evaluate(() => load()[0].screenshots[0].cursorMetadata.crop[2] > .4));
      await page.locator('#bulk-trade-close').click();
      await page.locator('#nav-trades').click();
      await page.locator('.journal-trade-row').first().scrollIntoViewIfNeeded();
      await capture('06-standard');
      await page.locator('#journal-density').selectOption('compact');
      await page.locator('.journal-trade-row').first().scrollIntoViewIfNeeded();
      await capture('07-compact');
      await page.reload(); await page.locator('#nav-trades').click();
      assert.equal(await page.locator('#journal-density').inputValue(),'compact');
      await page.locator('[data-journal-trade]').click();
      for (const tab of ['overview','events','images','analysis']) {
        await page.locator('[data-detail-tab='+tab+']').click();
        assert.ok(await page.locator('[data-detail-panel='+tab+']').isVisible());
        await capture('08-' + tab);
      }
    });

    await test('desktop individual duplicate warning and independent registration', 1024, async (page, capture) => {
      const text = sample.split('End Event')[0].split('\n').slice(3).filter(line=>!line.startsWith('画像ファイル名:')).join('\n');
      await page.evaluate(async batch => {
        const { drafts } = previewBulkTradeImport(batch);
        await saveBulkTradeImport({drafts,trades:drafts.map(item=>item.trade),text:batch,duplicates:new Map()});
      },sample);
      await page.locator('.header-add-btn').click();
      await page.locator('#update-import-text').fill(text);
      await page.locator('#update-import-analyse').click();
      const link = page.locator('#update-import-duplicates button');
      await link.waitFor();
      await capture('09-entry-duplicate');
      await link.click();
      await page.locator('#journal-candidate-dialog').getByRole('button',{name:'入力に戻る'}).click();
      assert.equal(await page.locator('#update-import-text').inputValue(),text);
      page.once('dialog', dialog => dialog.accept());
      await page.locator('#update-import-confirm').click();
      await page.waitForFunction(() => load().length === 2);
    });
    await test('individual Exit Review retains fills and accepts filename-based cursor metadata', 393, async page => {
      await page.evaluate(async text => {
        const { drafts } = previewBulkTradeImport(text);
        await saveBulkTradeImport({ drafts, trades: drafts.map(item=>item.trade), text, duplicates:new Map() });
        openTradeDetail(load()[0].id);
        editTradeEntry('append');
      }, sample);
      const buf = await page.evaluate(() => {
        const canvas = document.createElement('canvas'); canvas.width = 16; canvas.height = 16;
        canvas.getContext('2d').fillRect(0,0,16,16);return canvas.toDataURL().split(',')[1];
      });
      await page.setInputFiles('#update-import-input',{ name:'review.png',mimeType:'image/png',buffer:Buffer.from(buf,'base64') });
      await page.waitForFunction(() => !updateImportImagesBusy && updateImportImages.length === 1);
      await page.locator('#update-import-text').fill('更新種別: Exit Review\n振り返り: 条件を確認した\n画像情報: {"name":"review.png","kind":"execution"}');
      await page.locator('#update-import-analyse').click();
      await page.waitForFunction(() => updateImportPending?.kind === 'review');
      await page.locator('#update-import-confirm').click();
      await page.waitForFunction(() => load()[0].exitUpdate?.review === '条件を確認した');
      const snapshot = await page.evaluate(async() => {
        const snapshot = await screenshotsForBackup(await dbSnapshot());
        return screenshotStoresAsBlobs(JSON.parse(JSON.stringify(snapshot))).trades[0];
      });
      assert.equal(snapshot.events?.length ?? 0,0);
      assert.equal(snapshot.screenshots[0].category,'Exit');
      assert.equal(snapshot.screenshots[0].cursorMetadata.kind,'execution');
      assert.match(snapshot.exitUpdate.rawText,/Exit Review/);
    });
    await test('Pixel 7a viewport retains values across entry modes and invalidates an edited preview',393,async(page,capture)=>{
      await page.locator('.header-add-btn').click();
      const form = page.locator('#trade-form');
      await form.waitFor();
      assert.equal(await form.getAttribute('data-entry-mode'),'import');
      assert.equal(await page.locator('#journal-manual-fields').isVisible(),false);
      await capture('12-individual-import');
      const raw = sample.split('End Event')[0].split('\n').slice(3).filter(line=>!line.startsWith('画像ファイル名:')).join('\n');
      const textArea = page.locator('#update-import-text');
      await textArea.fill(raw.replace('ポジションサイズ: 0.01','ポジションサイズ: 0'));
      await page.locator('#update-import-analyse').click();
      await page.waitForFunction(()=>document.getElementById('update-import-status').textContent.includes('数量') ||
        document.getElementById('update-import-status').textContent.includes('ポジションサイズ'));
      assert.equal(await page.locator('#update-import-confirm').isDisabled(),true);
      await page.locator('#update-import-status').scrollIntoViewIfNeeded();
      assert.match(await page.locator('#update-import-status strong').textContent(), /件の入力エラー/);
      assert.ok(await page.locator('#update-import-status li').count() > 0);
      await page.getByRole('button',{name:'原文を修正'}).click();
      assert.equal(await page.locator('#update-import-text').evaluate(el => el === document.activeElement), true);
      await capture('16-import-error');
      await textArea.fill(raw);
      await page.locator('#update-import-analyse').click();
      await page.waitForFunction(()=>updateImportPending?.kind==='new');
      assert.equal(await page.locator('#update-import-source').getAttribute('open'),null);
      await page.locator('button[data-entry-mode=manual]').click();
      assert.equal(await page.locator('#crypto-entry-price').inputValue(),'65000');
      await capture('13-manual');
      await page.locator('#crypto-entry-price').fill('65001');
      await page.locator('button[data-entry-mode=import]').click();
      assert.equal(await page.locator('#update-import-text').inputValue(),raw);
      assert.equal(await page.locator('#update-import-confirm').isDisabled(),true);
      await page.locator('#update-import-analyse').click();
      await page.waitForFunction(()=>updateImportPending?.c.entryPrice===65001);
      await page.locator('#update-import-confirm').click();
      await page.waitForFunction(()=>load()[0]?.cryptoJournal.entryPrice===65001);
      await page.waitForFunction(()=>activeTradeDetailId&&!hasTradeEditorNavigation());
      await page.locator('[data-detail-action=append]').click();
      await page.locator('#update-import-text').fill('更新種別: Add Entry\n日時: 2026-12-05 10:00:00\n価格: 65100\n数量: 0.01\n手数料: 0');
      await page.locator('#update-import-analyse').click();
      await page.waitForFunction(()=>updateImportPending?.event?.type==='Add Entry');
      await page.locator('.journal-quantity-bars').scrollIntoViewIfNeeded();
      await capture('14-before-after');
    });

    await test('status cards distinguish Open, Win, Loss, BE, Invalid and pending',393,async(page,capture)=>{
      await page.evaluate(async text=>{
        const draft=previewBulkTradeImport(text).drafts[0].trade;
        for(const [index,kind] of ['Open','Win','Loss','BE','Invalid','Pending'].entries()){
          const t={...draft,id:'status-'+kind,symbol:kind.toUpperCase(),date:'2026-12-05',screenshots:[],cryptoJournal:{...draft.cryptoJournal,entryFee:0}};
          if(kind!=='Open') t.events=[{id:'end-'+kind,type:'Final Exit',datetime:'2026-12-05T12:00:00',price:65001,quantity:kind==='Invalid'?.03:.01,fee:0,
            realizedPnl:kind==='Pending'?null:kind==='Loss'?-2:kind==='Win'?2:0,reason:'',memo:''}];
          await dbPut('trades',t);
        }
        await _initStorageCore();
        switchView('trades');
      },sample);
      for(const status of ['open','win','loss','be','invalid','pending']) {
        const card=page.locator('.journal-trade-row.status-'+status);
        assert.equal(await card.count(),1,status);
        await card.scrollIntoViewIfNeeded();
        await capture('15-status-'+status);
      }
    });
    await test('shared image keeps independent links, warning and selected bulk scope through sheets',393,async(page,capture)=>{
      const sampleSet = [...fs.readFileSync(require('node:path').join(__dirname,'../docs/journal-import-samples.md'),'utf8')
        .matchAll(/```text\n([\s\S]*?)\n```/g)].map(match=>match[1]);
      await page.evaluate(()=>openBulkTradeImport());
      const payload = await page.evaluate(() => {
        const c = document.createElement('canvas');c.width=320;c.height=180;
        c.getContext('2d').fillRect(0,0,320,180);return c.toDataURL().split(',')[1];
      });
      await page.setInputFiles('#bulk-trade-files',{name:'1000005550.png',mimeType:'image/png',buffer:Buffer.from(payload,'base64')});
      await page.waitForFunction(()=>!bulkTradeBusy && bulkTradeFiles.length===1);
      await page.locator('#bulk-trade-text').fill(sampleSet[3]);
      await page.locator('#bulk-trade-analyse').click();
      await page.waitForFunction(()=>!bulkTradeBusy && bulkTradePreview?.drafts.length===2);
      await page.locator('[data-review-offset]').fill('+09:00');
      await page.locator('[data-review-offset]').press('Tab');
      assert.match(await page.locator('[data-review-attention]').textContent(),/1枚/);
      await page.locator('[data-review-attention]').click();
      const file = page.locator('[data-file]');
      await file.locator('[data-bulk-select]').check();
      await page.locator('[data-batch-apply]').scrollIntoViewIfNeeded();
      await capture('17-image-batch');
      await file.locator('[data-bulk-sheet]').click();
      const sheet=page.locator('#bulk-link-sheet');
      assert.equal(await sheet.locator('[data-category]').count(),2);
      assert.match(await sheet.textContent(),/時間範囲外/);
      await capture('18-shared-warning');
      await sheet.locator('[data-category]').first().selectOption('Other');
      await sheet.locator('[data-sheet-close]').click();
      await page.locator('[data-bulk-image]').click();
      await file.locator('[data-bulk-sheet]').click();
      assert.deepEqual(await sheet.locator('[data-category]').evaluateAll(nodes=>nodes.map(n=>n.value)),['Other','Entry']);
    });
    await test('individual draft back cancellation keeps text and Entry cursor reference survives backup', 393, async page => {
      await page.locator('.header-add-btn').click();
      const text = '更新種別: New Entry\n銘柄: BTC\n方向: Long\nエントリー日時: 2026-12-05 09:15:23\nエントリー価格: 65000\nポジションサイズ: .01\n手数料: 0\n画像情報: {"name":"chart.png","kind":"chart","datetime":"2026-12-05T00:15","offset":"+00:00","timeframe":"15m","meaning":"bar-start"}';
      const input = page.locator('#update-import-text');
      await input.fill(text);
      page.once('dialog', dialog => dialog.dismiss());
      await page.goBack();
      await input.waitFor();
      assert.equal(await input.inputValue(), text);
      await page.locator('#update-import-offset').fill('+09:00');
      const url = await page.evaluate(() => {
        const canvas = document.createElement('canvas'); canvas.width = canvas.height = 12;
        canvas.getContext('2d').fillRect(0,0,12,12);
        return canvas.toDataURL().split(',')[1];
      });
      await page.setInputFiles('#update-import-input',{name:'chart.png', mimeType:'image/png', buffer:Buffer.from(url,'base64')});
      await page.waitForFunction(()=>!updateImportImagesBusy && updateImportImages.length === 1);
      await page.locator('#update-import-analyse').click();
      await page.waitForFunction(()=>updateImportPending?.kind === 'new');
      assert.match(await page.locator('#update-import-card').innerText(), /時間範囲内/);
      const cursorIdentity = await page.evaluate(() => {
        updateImportImages.push({...updateImportImages[0], id:'second-same-name', blob:new Blob(['different'])});
        const result = individualImportImages(updateImportPending.imageInfo).every(image => !image.cursorMetadata);
        updateImportImages.pop();
        return result;
      });
      assert.equal(cursorIdentity,true);
      await page.locator('[data-entry-mode=manual]').click();
      await page.getByRole('button',{name:'Save Trade',exact:true}).click();
      await page.waitForFunction(()=>load().length===1);
      const result = await page.evaluate(async()=>{
        const backup = await screenshotsForBackup(await dbSnapshot());
        const trade = screenshotStoresAsBlobs(JSON.parse(JSON.stringify(backup))).trades[0];
        const image = trade.screenshots[0];
        return {refs:image.importImageRefs,offset:image.cursorMetadata.tradeOffset,
          status:cursorMatch(image.cursorMetadata,trade.cryptoJournal.entryAt,image.cursorMetadata.tradeOffset)};
      });
      assert.deepEqual(result,{refs:[{type:'New Entry'}],offset:'+09:00', status:'時間範囲内'});
      await page.locator('[data-detail-tab=events]').click();
      await page.locator('[data-event-images="@New Entry"]').click();
      assert.match(await page.locator('[data-saved-shots]').innerText(), /時間範囲内/);
    });
    console.log(passed + ' tests passed');
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
