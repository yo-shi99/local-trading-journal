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
      await page.waitForSelector('.day-cell');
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
      await page.locator('[data-bulk-image]').first().click();
      assert.ok(await page.locator('.bulk-image-large').isVisible());
      await page.locator('[data-cursor-crop]').click();
      await page.waitForSelector('#bulk-trade-preview canvas');
      await page.locator('#bulk-trade-preview canvas').scrollIntoViewIfNeeded();
      await capture('04-cursor');
      await page.locator('[data-mark-reviewed]').click();
      await page.locator('[data-review-mode=trades]').click();
      await page.locator('#bulk-trade-preview details').first().locator('summary').click();
      await capture('05-review-trades');
      await page.locator('[data-review-mode=gallery]').click();
      assert.match(await page.locator('[data-file]').textContent(), /レビュー済み/);
      await page.locator('#bulk-trade-save').click();
      await page.waitForFunction(() => load().length === 1);
      assert.equal(await page.evaluate(() => load()[0].screenshots[0].cursorMetadata.raw),'12/05 09:15');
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
    await test('individual Exit Review retains fills and accepts filename-based cursor metadata', 390, async page => {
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
    console.log(passed + ' tests passed');
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
