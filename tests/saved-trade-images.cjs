// Browser coverage with synthetic images and a fresh IndexedDB per scenario.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const base = process.env.JOURNAL_TEST_URL || 'http://127.0.0.1:8088';

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', args: ['--no-sandbox'] });
  let passed = 0;
  async function test(name, run, width = 390) {
    const context = await browser.newContext({ viewport: { width, height: 844 }, isMobile: true, hasTouch: true });
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('dialog', dialog => dialog.accept());
    try {
      await page.goto(base);
      await page.waitForFunction(() => document.querySelector('.day-cell') && !_tjUnavailable);
      await run(page, context);
      assert.deepEqual(errors, []);
      passed++;
      console.log('PASS', name);
    } finally { await context.close(); }
  }
  const section = p => p.locator('[data-saved-shots]');
  const status = p => section(p).locator('[data-saved-shot-status]');
  async function waitStatus(page, text) {
    await status(page).getByText(text, { exact: false }).waitFor();
  }
  async function file(page, name) {
    const data = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 380; canvas.height = 160;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#141b2b'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.strokeStyle = '#32ca9e'; ctx.lineWidth = 4; ctx.beginPath();
      [[0, 142], [35, 130], [62, 147], [98, 112], [130, 117], [168, 90], [197, 106], [230, 68], [265, 75], [301, 41], [342, 49], [380, 18]]
        .forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
      ctx.stroke();
      return canvas.toDataURL('image/png').split(',')[1];
    });
    return { name, mimeType: 'image/png', buffer: Buffer.from(data, 'base64') };
  }
  async function seed(page, { closed = false, legacy = false, other = false } = {}) {
    await page.evaluate(async ({ closed, legacy, other }) => {
      const t = {
        id: 'target', symbol: 'BTC', type: 'stock', side: 'long', date: '2026-11-11',
        tags: [], rules: [], mistakes: [], notes: '', customField: { value: 42 },
        cryptoJournal: {
          version: 1, direction: 'Long', entryAt: '2026-11-11T10:00:00', entryPrice: 65000, positionSize: .1,
          entryFee: .25, exitAt: '', stopLossPrice: null, takeProfitPrice: null, realizedPnl: null, result: '',
          strategy: '', strategyOther: '', review: '', entryReason: '', orderFlow: Object.fromEntries(CRYPTO_FLOW_FIELDS.map(([key]) => [key, ''])),
        },
        events: [{ id: 'entry', type: 'Entry', datetime: '2026-11-11T10:00:00', price: 65000, quantity: .1,
          fee: .25, realizedPnl: null, reason: '', memo: '' }],
      };
      if (closed) t.events.push({ id: 'exit', type: 'Final Exit', datetime: '2026-11-12T10:00:00', price: 65100,
        quantity: .1, fee: .5, realizedPnl: 10, reason: 'exit', memo: '' });
      if (legacy || other) {
        const canvas = document.createElement('canvas');
        canvas.width = 64; canvas.height = 32;
        const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp'));
        const image = { id: 'old', name: 'legacy.webp', type: blob.type, width: 64, height: 32,
          size: blob.size, dataUrl: await readScreenshotBlob(blob), extension: 'preserve' };
        if (legacy) t.screenshots = [image];
        if (other) await dbPut('trades', { ...t, id: 'other', symbol: 'ETH', screenshots: [image] });
      }
      await dbPut('trades', t);
      await _initStorageCore();
      openTradeDetail(t.id);
    }, { closed, legacy, other });
  }
  const snapshot = page => page.evaluate(async () => {
    const records = (await screenshotsForBackup(await dbSnapshot())).trades;
    return { records, states: load().map(t => getResolvedTradeState(t)) };
  });
  const addFiles = (page, files) => section(page).locator('[data-saved-shot-input]').setInputFiles(files);
  async function add(page, files, category) {
    await section(page).locator('[data-saved-shot-add-category]').selectOption(category);
    await addFiles(page, files);
    await waitStatus(page, '画像を追加しました');
  }
  async function remove(page, name, cancel = false) {
    if (cancel) {
      page.removeAllListeners('dialog');
      page.once('dialog', async dialog => {
        assert.ok(dialog.message().includes(name));
        await dialog.dismiss();
      });
    }
    await section(page).getByRole('button', { name: name + 'を削除', exact: true }).click();
    if (cancel) page.on('dialog', dialog => dialog.accept());
    else await waitStatus(page, '画像を削除しました');
  }
  async function openAgain(page) {
    await page.reload();
    await page.waitForFunction(() => load().some(t => t.id === 'target'));
    await page.evaluate(() => openTradeDetail('target'));
  }
  try {
    await test('Open trade single and multiple additions across all categories, delete cancel and restart', async page => {
      await seed(page, { legacy: true, other: true });
      const before = await snapshot(page);
      assert.match(await section(page).innerText(), /未分類/);
      await section(page).getByRole('button', { name: 'legacy.webpを拡大' }).click();
      await page.waitForFunction(() => document.getElementById('screenshot-full').naturalWidth === 64);
      await page.locator('#screenshot-viewer-close').click();
      const chooserPromise = page.waitForEvent('filechooser');
      await section(page).locator('[data-saved-shot-add-category]').selectOption('Entry');
      await section(page).getByRole('button', { name: '画像を追加' }).click();
      const chooser = await chooserPromise;
      assert.equal(chooser.isMultiple(), true);
      await chooser.setFiles(await file(page, 'entry.png')); await waitStatus(page, '画像を追加しました');
      for (const category of ['Update', 'Exit', 'Other']) {
        const names = category === 'Update' ? ['update-1.png', 'update-2.png'] : [category.toLowerCase() + '.png'];
        await add(page, await Promise.all(names.map(name => file(page, name))), category);
      }
      const withImages = await snapshot(page);
      const target = withImages.records.find(t => t.id === 'target');
      assert.deepEqual(target.screenshots.map(s => s.category), [undefined, 'Entry', 'Update', 'Update', 'Exit', 'Other']);
      assert.deepEqual(target.screenshots[0], before.records.find(t => t.id === 'target').screenshots[0]);
      await remove(page, 'legacy.webp', true);
      assert.deepEqual(await snapshot(page), withImages);
      await remove(page, 'update-1.png');
      await openAgain(page);
      const after = await snapshot(page);
      assert.deepEqual(after.records.find(t => t.id === 'target').screenshots, target.screenshots.filter(s => s.name !== 'update-1.png'));
      assert.deepEqual(after.records.find(t => t.id === 'other'), before.records.find(t => t.id === 'other'));
      assert.deepEqual(after.records.map(({ screenshots, ...trade }) => trade), before.records.map(({ screenshots, ...trade }) => trade));
      assert.deepEqual(after.states, before.states);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
        document.querySelector('.trade-detail').scrollWidth <= document.querySelector('.trade-detail').clientWidth + 1), true);
    }, 320);

    await test('Closed trade Base64 classification preserves ID and bytes, offline additions/deletions persist through v10 backup', async (page, context) => {
      await seed(page, { closed: true, legacy: true });
      await page.waitForFunction(() => !!navigator.serviceWorker.controller);
      const before = await snapshot(page);
      await context.setOffline(true);
      await section(page).getByLabel('legacy.webpのカテゴリ').selectOption('Exit');
      await waitStatus(page, 'カテゴリを変更しました');
      assert.equal(await page.evaluate(() => typeof load()[0].screenshots[0].dataUrl), 'string');
      assert.deepEqual((await snapshot(page)).records[0].screenshots[0], { ...before.records[0].screenshots[0], category: 'Exit' });
      await add(page, [await file(page, 'retained.png'), await file(page, 'deleted.png')], 'Other');
      await remove(page, 'deleted.png');
      await openAgain(page);
      const after = await snapshot(page);
      assert.deepEqual(after.states, before.states);
      assert.deepEqual(after.records[0].events, before.records[0].events);
      assert.deepEqual(after.records[0].screenshots.map(i => [i.name, i.category]), [['legacy.webp', 'Exit'], ['retained.png', 'Other']]);
      const downloading = page.waitForEvent('download');
      await page.evaluate(() => backupData());
      const backup = await fs.readFile(await (await downloading).path());
      assert.equal(JSON.parse(backup).version, 10);
      assert.equal(JSON.parse(backup).databaseVersion, 5);
      await page.evaluate(() => deleteTrade('target'));
      await page.waitForFunction(() => !load().length);
      const reloaded = page.waitForEvent('load');
      await page.setInputFiles('#restore-input', { name: 'images.json', mimeType: 'application/json', buffer: backup });
      await reloaded; await page.waitForFunction(() => load().length === 1);
      assert.deepEqual(await snapshot(page), after);
      await page.evaluate(() => openTradeDetail('target'));
      await remove(page, 'retained.png'); await remove(page, 'legacy.webp');
      await openAgain(page);
      assert.deepEqual((await snapshot(page)).records[0].screenshots, []);
      assert.deepEqual((await snapshot(page)).states, before.states);
      assert.match(await section(page).innerText(), /0枚/);
    });

    await test('busy actions are blocked and an intervening trade write is retained at image commit', async page => {
      await seed(page);
      await page.evaluate(() => {
        const original = compressScreenshot;
        compressScreenshot = async file => {
          await new Promise(resolve => window.resumeCompression = resolve);
          return original(file);
        };
      });
      await addFiles(page, await file(page, 'first.png'));
      await page.waitForFunction(() => typeof resumeCompression === 'function');
      assert.equal(await section(page).getByRole('button', { name: '画像を追加' }).isDisabled(), true);
      assert.equal(await section(page).locator('[data-saved-shot-add-category]').isDisabled(), true);
      assert.equal(await section(page).locator('.screenshot-tile').count(), 0);
      await page.evaluate(async () => {
        const latest = await dbGet('trades', 'target');
        latest.notes = 'concurrent save';
        await dbPut('trades', latest);
        resumeCompression();
      });
      await waitStatus(page, '画像を追加しました');
      assert.equal((await snapshot(page)).records[0].notes, 'concurrent save');
    });

    await test('invalid batch and aborted save preserve stored images and trade', async page => {
      await seed(page, { legacy: true });
      const before = await snapshot(page);
      await addFiles(page, [await file(page, 'valid.png'), { name: 'bad.png', mimeType: 'image/png', buffer: Buffer.from('invalid') }]);
      await waitStatus(page, '画像を更新できませんでした');
      assert.deepEqual(await snapshot(page), before);
      await page.evaluate(() => {
        const put = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function (...args) {
          const result = put.apply(this, args);
          if (this.name === 'trades') this.transaction.abort();
          return result;
        };
      });
      await section(page).getByLabel('legacy.webpのカテゴリ').selectOption('Update');
      await waitStatus(page, '画像を更新できませんでした');
      assert.deepEqual(await page.evaluate(async () => (await screenshotsForBackup({ trades: load() })).trades), before.records);
      await openAgain(page);
      assert.match(await section(page).innerText(), /未分類/);
      assert.deepEqual(await snapshot(page), before);
    });
    console.log(passed + ' tests passed');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
