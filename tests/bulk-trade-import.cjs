const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const samples = [...fs.readFileSync(path.join(__dirname, '../docs/bulk-trade-import.md'), 'utf8')
  .matchAll(/```text\n(Bulk Trade Import: 1[\s\S]*?)\n```/g)].map(m => m[1]);
const base = process.env.JOURNAL_TEST_URL || 'http://127.0.0.1:8088';

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', args: ['--no-sandbox'] });
  let passed = 0;
  const test = async (name, run) => {
    const context = await browser.newContext({ viewport: { width: 320, height: 700 }, isMobile: true, hasTouch: true });
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('dialog', dialog => dialog.accept());
    try {
      await page.goto(base);
      await page.waitForSelector('.day-cell');
      await page.evaluate(() => openBulkTradeImport());
      await run(page, context);
      assert.deepEqual(errors, []);
      console.log('PASS', name);
      passed++;
    } finally { await context.close(); }
  };
  async function file(page, name, color = 'black') {
    const png = await page.evaluate(color => {
      const canvas = document.createElement('canvas'); canvas.width = canvas.height = 6;
      const ctx = canvas.getContext('2d'); ctx.fillStyle = color; ctx.fillRect(0, 0, 6, 6);
      return canvas.toDataURL().split(',')[1];
    }, color);
    return { name, mimeType: 'image/png', buffer: Buffer.from(png, 'base64') };
  }
  const analyse = async (page, text) => {
    await page.locator('#bulk-trade-text').fill(text);
    await page.locator('#bulk-trade-analyse').click();
  };
  const waitStatus = (page, text) => page.waitForFunction(text => document.querySelector('#bulk-trade-status').textContent.includes(text), text);
  try {
    await test('320px, images first, manual category survives reparse, atomic save and backup conversion', async page => {
      const image = await file(page, '1000005550.png');
      await page.locator('#bulk-trade-files').setInputFiles([await file(page, 'extra.png'), image, image]);
      await waitStatus(page, '重複選択');
      await analyse(page, samples[6]);
      assert.ok(await page.evaluate(() => {
        const d = document.getElementById('bulk-trade-dialog');
        return d.getBoundingClientRect().width <= innerWidth && d.scrollWidth <= d.clientWidth + 1;
      }));
      assert.equal(await page.evaluate(async () => (await dbGetAll('trades')).length), 0);
      const imageSection = page.locator('[data-file="1"]');
      await imageSection.locator('summary').click();
      await imageSection.locator('[data-category="0"]').selectOption('Other');
      await analyse(page, samples[6].replace('エントリー価格: 100', 'エントリー価格: 100\n振り返り: 確認'));
      assert.equal(await imageSection.locator('[data-category="0"]').inputValue(), 'Other');
      await page.locator('#bulk-trade-save').click();
      await waitStatus(page, '2件のTradeを登録しました');
      await page.reload();
      await page.waitForSelector('.day-cell');
      const saved = await page.evaluate(async () => {
        const snapshot = await dbSnapshot();
        const backup = JSON.parse(JSON.stringify(await screenshotsForBackup(snapshot)));
        const restored = screenshotStoresAsBlobs(backup);
        return restored.trades.sort((a, b) => a.cryptoJournal.entryAt.localeCompare(b.cryptoJournal.entryAt)).map(t => ({
          images: t.screenshots.map(s => [s.name, s.category, s.importImageRefs[0].type, s.size === s.blob.size]),
          status: getResolvedTradeState(t).status,
        }));
      });
      assert.deepEqual(saved, [
        { images: [['1000005550.png', 'Other', 'Final Exit', true]], status: 'Closed' },
        { images: [['1000005550.png', 'Entry', 'New Entry', true]], status: 'Open' },
      ]);
    });

    await test('text first, ambiguous names, manual target/category, and explicit image-free save', async page => {
      await analyse(page, samples[7]);
      const name = '1000005550.png';
      await page.locator('#bulk-trade-files').setInputFiles([await file(page, name), await file(page, name, 'red')]);
      await page.waitForFunction(() => document.querySelectorAll('[data-file]').length === 2 && !bulkTradeBusy);
      const first = page.locator('[data-file="0"]');
      await first.locator('summary').click();
      assert.match(await first.innerText(), /同名の異なる画像/);
      await first.locator('[data-target]').selectOption({ index: 1 });
      await first.locator('[data-add]').click();
      await first.locator('[data-category]').selectOption('Update');
      await analyse(page, samples[7]);
      assert.equal(await first.locator('[data-category]').inputValue(), 'Update');
      await page.locator('#bulk-trade-omit-images').check();
      await page.locator('#bulk-trade-save').click();
      await waitStatus(page, '1件のTradeを登録しました');
      assert.equal(await page.evaluate(async () => (await dbGetAll('trades'))[0].screenshots.length), 0);
    });

    await test('invalid preview disabled, save double-click and duplicate text after reload', async page => {
      await analyse(page, samples[0].replace('実現損益: 10', '実現損益: null'));
      assert.equal(await page.locator('#bulk-trade-save').isDisabled(), true);
      assert.equal(await page.evaluate(async () => (await dbGetAll('trades')).length), 0);
      await analyse(page, samples[0]);
      await page.evaluate(async () => Promise.all([confirmBulkTradeImport(), confirmBulkTradeImport()]));
      await waitStatus(page, '1件のTradeを登録しました');
      await page.reload();
      await page.waitForSelector('.day-cell');
      await page.evaluate(() => openBulkTradeImport());
      await analyse(page, samples[0]);
      assert.match(await page.locator('#bulk-trade-preview').innerText(), /重複候補Trade 1件/);
      await page.locator('#bulk-trade-save').click();
      await waitStatus(page, '同じ一括Importテキストは登録済み');
      assert.equal(await page.evaluate(async () => (await dbGetAll('trades')).length), 1);
    });

    await test('constraint failure rolls back new trades and images and leaves old data unchanged', async page => {
      const result = await page.evaluate(async text => {
        const { drafts } = previewBulkTradeImport(text);
        const fixture = { id: 'existing', symbol: 'SPY', legs: [], notes: 'keep' };
        await dbPut('trades', fixture);
        const blob = new Blob(['image'], { type: 'image/webp' });
        const image = { id: 'image', width: 1, height: 1, name: 'image.webp', size: blob.size, type: blob.type, blob };
        const trades = [{ ...drafts[0].trade, screenshots: [image] }, { ...drafts[1].trade, id: fixture.id }];
        try { await saveBulkTradeImport({ drafts, trades, text, duplicates: new Map() }); return null; }
        catch (error) { return { name: error.name, trades: await dbGetAll('trades') }; }
      }, samples[6]);
      assert.equal(result.name, 'ConstraintError');
      assert.deepEqual(result.trades, [{ id: 'existing', symbol: 'SPY', legs: [], notes: 'keep' }]);
    });

    await test('two tabs attempting the same batch save at most once', async (page, context) => {
      const other = await context.newPage();
      await other.goto(base);
      await other.waitForSelector('.day-cell');
      const save = p => p.evaluate(async text => {
        const { drafts } = previewBulkTradeImport(text);
        try { await saveBulkTradeImport({ drafts, trades: drafts.map(d => d.trade), text, duplicates: new Map() }); return 'saved'; }
        catch (error) { return error.message; }
      }, samples[6]);
      const results = await Promise.all([save(page), save(other)]);
      assert.equal(results.filter(r => r === 'saved').length, 1);
      assert.equal(results.filter(r => r.includes('登録済み')).length, 1);
      assert.equal(await page.evaluate(async () => (await dbGetAll('trades')).length), 2);
    });

    await test('ten trades, fifty fills and twenty compressed images', async page => {
      const one = samples[1].split('\n').slice(1).join('\n');
      const text = ['Bulk Trade Import: 1', ...Array.from({ length: 10 }, (_, index) =>
        one.replace('Trade: 1', 'Trade: ' + index)
          .replace('手数料: 0\nEnd Event', '手数料: 0\n画像ファイル名: ' +
            JSON.stringify([index + '-a.png', index + '-b.png']) + '\nEnd Event'))].join('\n');
      const original = await file(page, 'sample.png');
      const images = Array.from({ length: 10 }, (_, index) => ['a', 'b'].map(suffix =>
        ({ ...original, name: index + '-' + suffix + '.png' }))).flat();
      const started = performance.now();
      await page.locator('#bulk-trade-files').setInputFiles(images.reverse());
      await page.waitForFunction(() => !bulkTradeBusy && document.querySelectorAll('[data-file]').length === 20);
      await analyse(page, text);
      assert.match(await page.locator('#bulk-trade-preview').innerText(), /紐付け済み 20枚/);
      await page.locator('#bulk-trade-save').click();
      await waitStatus(page, '10件のTradeを登録しました');
      const counts = await page.evaluate(async () => {
        const trades = await dbGetAll('trades');
        return trades.reduce(([fills, images], trade) => [fills + 1 + trade.events.length, images + trade.screenshots.length], [0, 0]);
      });
      assert.deepEqual(counts, [50, 20]);
      console.log('10 trades / 50 fills / 20 synthetic 6px photos wall ms:', Math.round(performance.now() - started));
    });

    await test('offline startup and import, without an image', async (page, context) => {
      await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
      await page.waitForFunction(() => navigator.serviceWorker.controller);
      await context.setOffline(true);
      await page.reload();
      await page.waitForSelector('.day-cell');
      await page.evaluate(() => openBulkTradeImport());
      await analyse(page, samples[3]);
      await page.locator('#bulk-trade-save').click();
      await waitStatus(page, '1件のTradeを登録しました');
    });
    console.log(passed + ' tests passed');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
