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
      await page.waitForSelector('.day-cell',{state:'attached'});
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
    await page.waitForFunction(() => !bulkTradeBusy);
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
      await page.waitForSelector('.day-cell',{state:'attached'});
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
      await analyse(page, samples[0].replace('Gross P&L: 10', 'Gross P&L: null'));
      assert.equal(await page.locator('#bulk-trade-save').isDisabled(), true);
      assert.equal(await page.evaluate(async () => (await dbGetAll('trades')).length), 0);
      await analyse(page, samples[0]);
      await page.evaluate(async () => Promise.all([confirmBulkTradeImport(), confirmBulkTradeImport()]));
      await waitStatus(page, '1件のTradeを登録しました');
      await page.reload();
      await page.waitForSelector('.day-cell',{state:'attached'});
      await page.evaluate(() => openBulkTradeImport());
      await analyse(page, samples[0]);
      assert.match(await page.locator('#bulk-trade-preview').innerText(), /重複候補Trade 1件/);
      await waitStatus(page, '同じ一括Importテキストは登録済み');
      assert.equal(await page.locator('#bulk-trade-save').isDisabled(), true);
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
      await other.waitForSelector('.day-cell',{state:'attached'});
      const save = p => p.evaluate(async text => {
        const { drafts } = previewBulkTradeImport(text);
        try { await saveBulkTradeImport({ drafts, trades: drafts.map(d => d.trade), text, duplicates: new Map() }); return 'saved'; }
        catch (error) { return error.message; }
      }, samples[6]);
      const results = await Promise.all([save(page), save(other)]);
      assert.equal(results.filter(r => r === 'saved').length, 1);
      assert.equal(results.filter(r => r.includes('登録済み')).length, 1);
      assert.equal(await page.evaluate(async () => (await dbGetAll('trades')).length), 2);
      await Promise.all([page, other].map(tab => tab.waitForFunction(() => load().length === 2)));
      assert.deepEqual(await page.evaluate(() => load().map(trade => trade.id).sort()),
        await other.evaluate(() => load().map(trade => trade.id).sort()));
    });

    await test('distinct batches reach both tabs while a preexisting trade draft saves independently', async (page, context) => {
      await page.evaluate(async () => {
        await dbPut('trades', { id: 'legacy', symbol: 'SPY', date: '2026-12-03', type: 'stock', side: 'long', legs: [] });
        await _initStorageCore();
      });
      const other = await context.newPage();
      await other.goto(base);
      await other.waitForFunction(() => load().length === 1);
      const persist = (tab, text) => tab.evaluate(async text => {
        const { drafts } = previewBulkTradeImport(text);
        await saveBulkTradeImport({ drafts, trades: drafts.map(d => d.trade), text, duplicates: new Map() });
      }, text);
      await Promise.all([
        persist(page, samples[3]),
        persist(other, samples[3].replace('09:00:01', '10:00:01')),
        page.evaluate(async () => {
          const old = load().find(t => t.id === 'legacy');
          await replaceTradeDraftAtomic({ ...old, notes: '独立した編集' }, tradeDraftRevision(old));
        }),
      ]);
      await Promise.all([page, other].map(tab => tab.waitForFunction(() => load().length === 3)));
      const stored = await page.evaluate(() => dbGetAll('trades'));
      assert.equal(stored.find(t => t.id === 'legacy').notes, '独立した編集');
      for (const tab of [page, other]) assert.deepEqual(await tab.evaluate(() => load().map(t => t.id).sort()), stored.map(t => t.id).sort());
    });

    await test('every bulk event keeps continuation syntax and metadata through edits and real backup restore', async page => {
      const text = samples[1].replaceAll('End Event', '画像ファイル名: ["each.png"]\nEnd Event')
        .replace('エントリー価格: 100', 'エントリー価格: 100\nエントリー根拠: 原文\n  更新種別: メモ中の見出し');
      await page.locator('#bulk-trade-files').setInputFiles(await file(page, 'each.png'));
      await analyse(page, text);
      await page.locator('#bulk-trade-save').click();
      await waitStatus(page, '1件のTradeを登録しました');
      await page.locator('#bulk-trade-close').click();
      const initial = await page.evaluate(() => {
        const trade = load()[0];
        openTradeDetail(trade.id);
        return { id: trade.id, ids: trade.events.map(e => e.id), types: trade.events.map(e => e.type), receipt: trade.bulkImportReceipt };
      });
      for (const [index, id] of ['legacy-entry', ...initial.ids].entries()) {
        await page.evaluate(id => openEventEditor(id), id);
        const raw = page.locator('#event-edit-text');
        const text = await raw.inputValue();
        const label = index === 0 ? 'エントリー根拠' : initial.types[index - 1] === 'Final Exit' ? '振り返り' : 'メモ';
        let revised = text.replace('手数料: 0', '手数料: -0.1');
        if (!revised.includes(label + ':')) revised += '\n' + label + ': 編集済み\n  更新種別: 原文\n  手数料: 分析';
        else revised = revised.replace('原文', '編集済み').replace('メモ中の見出し', 'メモ中の見出し\n  手数料: 分析');
        await raw.fill(revised);
        await page.locator('#event-edit-analyse').click();
        await page.locator('#event-edit-save').click();
        await page.waitForSelector('#event-editor', { state: 'detached' });
      }
      const feeOnly = initial.ids[1];
      await page.evaluate(id => openEventEditor(id), feeOnly);
      const original = await page.locator('#event-edit-text').inputValue();
      await page.locator('#event-edit-text').fill(original.replace('手数料: -0.02 USDT', '手数料: -0.07 USDT'));
      await page.locator('#event-edit-analyse').click();
      await page.locator('#event-edit-save').click();
      await page.waitForSelector('#event-editor', { state: 'detached' });
      const after = await page.evaluate(async id => {
        const trade = await dbGet('trades', id);
        return { ids: trade.events.map(e => e.id), receipt: trade.bulkImportReceipt, entry: trade.cryptoJournal.entryReason,
          memos: trade.events.slice(0, -1).map(e => e.memo), addFee: trade.events[1].fee, exit: trade.exitUpdate.review,
          refs: trade.screenshots.flatMap(s => s.importImageRefs).map(ref => ref.eventId).filter(Boolean) };
      }, initial.id);
      assert.deepEqual(after.ids, initial.ids);
      assert.deepEqual(after.refs.sort(), [...initial.ids].sort());
      assert.equal(after.receipt, initial.receipt);
      assert.equal(after.addFee, -.07);
      for (const value of [after.entry, ...after.memos, after.exit]) {
        assert.match(value, /編集済み/);
        assert.match(value, /\n更新種別:/);
        assert.match(value, /\n手数料: 分析/);
      }
      await page.evaluate(async ({ id, ids }) => {
        const t = load().find(t => t.id === id);
        await replaceTradeDraftAtomic({ ...t, notes: 'other edit' }, tradeDraftRevision(t));
        await mutateSavedScreenshots(id, images => images.map(image => ({ ...image, category: 'Other' })));
        const current = load().find(t => t.id === id);
        await mutateTradeHistory(id, ids[0], {}, updateImportRevision(current), true);
      }, initial);
      const before = await page.evaluate(async () => screenshotsForBackup(await dbSnapshot()));
      const [trade] = before.trades;
      assert.equal(trade.bulkImportReceipt, initial.receipt);
      assert.equal(trade.notes, 'other edit');
      assert.equal(trade.screenshots.every(image => image.category === 'Other'), true);
      assert.equal(trade.screenshots.flatMap(image => image.importImageRefs).some(ref => ref.eventId === initial.ids[0]), false);
      await page.evaluate(async id => dbDelete('trades', id), initial.id);
      const fileData = { format: 'local-trading-journal', version: 10, databaseVersion: 5, exportedAt: new Date().toISOString(), stores: before };
      const loaded = page.waitForEvent('load');
      await page.setInputFiles('#restore-input', { name: 'bulk.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(fileData)) });
      await loaded;
      await page.waitForFunction(() => load().length === 1);
      const restored = await page.evaluate(async () => (await screenshotsForBackup(await dbSnapshot())).trades);
      assert.deepEqual(restored, before.trades);
    });

    await test('shared image deletion is local; Reports, Calendar and Pine match individual fills', async page => {
      const text = samples[6];
      const value = await page.evaluate(async text => {
        const { drafts } = previewBulkTradeImport(text);
        const file = { name: '1000005550.png', image: { id: 'x', name: 'share.webp', width: 1, height: 1, type: 'image/webp',
          size: 1, blob: new Blob(['x'], { type: 'image/webp' }) } };
        const trades = bulkTradeImageRecords(getBulkTradeImagePlan(drafts, [file]), drafts);
        await saveBulkTradeImport({ drafts, trades, text, duplicates: new Map() });
        let individual = newBulkCryptoTrade(drafts[0].events[0]);
        individual = { ...individual, id: trades[0].id };
        for (const fill of drafts[0].events.slice(1)) individual = withTradeEvent(individual, previewUpdateImport(individual, fill.rawText).event);
        const day = '2026-12-03';
        const options = { symbol: 'BTC', start: day, end: day, zone: 'UTC', asOf: Date.UTC(2026, 11, 4) };
        const snapshots = [trades[0], individual].map(t => {
          const { entries, closed, ...period } = getPeriodTradeStats([t], day, day);
          return [period, entries.length, closed.length, buildRptGroupStats([t]), renderPineExport(buildPineExport([t], options))];
        });
        await mutateSavedScreenshots(trades[0].id, () => []);
        return { snapshots, images: await Promise.all(trades.map(async t => (await dbGet('trades', t.id)).screenshots.length)) };
      }, text);
      assert.deepEqual(value.snapshots[0], value.snapshots[1]);
      assert.deepEqual(value.images, [0, 1]);
    });

    await test('ten trades, fifty fills and fifty compressed images', async page => {
      page.setDefaultTimeout(60000);
      const one = samples[1].split('\n').slice(1).join('\n');
      const text = ['Bulk Trade Import: 1', ...Array.from({ length: 10 }, (_, index) =>
        one.replace('Trade: 1', 'Trade: ' + index)
          .replace('手数料: 0\nEnd Event', '手数料: 0\n画像ファイル名: ' +
            JSON.stringify(['a','b','c','d','e'].map(suffix => index + '-' + suffix + '.png')) + '\nEnd Event'))].join('\n');
      const original = await file(page, 'sample.png');
      const images = Array.from({ length: 10 }, (_, index) => ['a','b','c','d','e'].map(suffix =>
        ({ ...original, name: index + '-' + suffix + '.png' }))).flat();
      const started = performance.now();
      await page.locator('#bulk-trade-files').setInputFiles(images.reverse());
      await page.waitForFunction(() => !bulkTradeBusy && document.querySelectorAll('[data-file]').length === 50);
      await analyse(page, text);
      assert.match(await page.locator('#bulk-trade-preview').innerText(), /紐付け済み 50枚/);
      await page.locator('#bulk-trade-save').click();
      await waitStatus(page, '10件のTradeを登録しました');
      const counts = await page.evaluate(async () => {
        const trades = await dbGetAll('trades');
        return trades.reduce(([fills, images], trade) => [fills + 1 + trade.events.length, images + trade.screenshots.length], [0, 0]);
      });
      assert.deepEqual(counts, [50, 50]);
      console.log('10 trades / 50 fills / 50 synthetic 6px photos wall ms:', Math.round(performance.now() - started));
    });

    await test('offline startup and import, without an image', async (page, context) => {
      await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
      await page.waitForFunction(() => navigator.serviceWorker.controller);
      await context.setOffline(true);
      await page.reload();
      await page.waitForSelector('.day-cell',{state:'attached'});
      await page.evaluate(() => openBulkTradeImport());
      await analyse(page, samples[3]);
      await page.locator('#bulk-trade-save').click();
      await waitStatus(page, '1件のTradeを登録しました');
    });
    console.log(passed + ' tests passed');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
