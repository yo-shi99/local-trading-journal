const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const base = process.env.JOURNAL_TEST_URL || 'http://127.0.0.1:8088';

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', args: ['--no-sandbox'] });
  try {
    const context = await browser.newContext({ viewport: { width: 320, height: 760 }, isMobile: true, hasTouch: true,
      permissions: ['clipboard-read', 'clipboard-write'], acceptDownloads: true });
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(base);
    await page.waitForFunction(() => navigator.serviceWorker.controller && document.querySelector('.day-cell'));
    const before = await page.evaluate(async () => {
      const c = { version: 1, direction: 'Long', entryAt: '2026-11-11T00:00:37', entryPrice: 100,
        positionSize: 2, strategy: '', entryFee: 0, realizedPnl: null, result: '', analysisText: 'private-note' };
      await dbPut('trades', { id: 'target', date: '2026-11-11', type: 'stock', symbol: 'BTC', side: 'long', cryptoJournal: c,
        events: [
          { id: 'tp', type: 'Partial TP', datetime: '2026-11-11T00:01:00', price: 120, quantity: 1, realizedPnl: 20 },
          { id: 'add', type: 'Add Entry', datetime: '2026-11-11T00:02:01', price: 130, quantity: 1, realizedPnl: null },
          { id: 'close', type: 'Final Exit', datetime: '2026-11-12T00:10:38', price: 150, quantity: 2, realizedPnl: 50 },
        ].map(fill => ({ ...fill, fee: 0, reason: '', memo: '' })) });
      await _initStorageCore();
      return JSON.stringify(await dbSnapshot());
    });
    await context.setOffline(true);
    await page.reload();
    await page.waitForFunction(() => load().length === 1);
    await page.evaluate(() => openTradeDetail('target'));
    const average = page.locator('.trade-state-grid div').filter({ hasText: '平均建値' }).locator('dd');
    assert.equal(await average.innerText(), '115');
    await page.evaluate(() => closeTradeDetail());
    await page.locator('.util-dropdown-toggle').click();
    await page.getByRole('button', { name: 'TradingView Pine Export' }).click();
    const dialog = page.getByRole('dialog', { name: 'TradingView Pine Export' });
    await dialog.getByLabel('対象ベース資産').selectOption('BTC');
    await dialog.getByLabel('開始日').fill('2026-11-11');
    await dialog.getByLabel('終了日').fill('2026-11-11');
    await dialog.getByRole('button', { name: 'Pine Script生成' }).click();
    assert.match(await dialog.getByRole('status').innerText(), /タイムゾーン/);
    await dialog.getByLabel('保存日時のタイムゾーン').selectOption('Asia/Tokyo');
    await dialog.getByRole('button', { name: 'Pine Script生成' }).click();
    const source = await dialog.getByLabel('Pine Script v6').inputValue();
    assert.match(source, /\/\/@version=6/);
    assert.match(source, /readLines\("[^"]*,100,\d+,115,1;[^"]*\d+,115,\d+,115,1"\)/);
    assert.doesNotMatch(source, /private-note/);
    const summary = await dialog.locator('#pine-export-summary').innerText();
    assert.match(summary, /期間外 1件/);
    assert.match(summary, /対象ベース資産：BTC/);
    assert.match(summary, /保存銘柄内訳：BTC 1件/);
    assert.match(summary, /最古の出力約定日時：2026-11-11 00:00:37/);
    assert.match(summary, /最新の出力約定日時：2026-11-12 00:10:38/);
    assert.equal(await dialog.evaluate(el => el.clientWidth + 1 >= el.scrollWidth), true);
    await dialog.getByRole('button', { name: 'コピー', exact: true }).click();
    await dialog.getByText('コピーしました。', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), source);
    await page.evaluate(() => Object.defineProperty(navigator.clipboard, 'writeText', { value: async () => { throw Error('blocked'); } }));
    await dialog.getByRole('button', { name: 'コピー', exact: true }).click();
    await dialog.getByText(/自動コピーに失敗/).waitFor();
    assert.equal(await dialog.getByLabel('Pine Script v6').evaluate(el => el.selectionEnd > el.selectionStart), true);
    const downloading = page.waitForEvent('download');
    await dialog.getByRole('button', { name: '.pineをダウンロード' }).click();
    const download = await downloading;
    assert.equal(download.suggestedFilename(), 'trading-journal-BTC.pine');
    assert.equal(await readFile(await download.path(), 'utf8'), source);
    assert.equal(await page.evaluate(async () => JSON.stringify(await dbSnapshot())), before);
    assert.deepEqual(errors, []);
    console.log('PASS offline mobile trade detail and export agree; clipboard/fallback, download and unchanged IndexedDB');
    console.log('1 tests passed');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
