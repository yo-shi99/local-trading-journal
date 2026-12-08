const { revealJournalField } = require('./journal-ui-fixtures.cjs');
// JOURNAL_TEST_URL=http://127.0.0.1:8083 node tests/crypto-journal.cjs
// All writes/deletions happen in isolated browser contexts, never a personal profile.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', args: ['--no-sandbox'] });
  const base = process.env.JOURNAL_TEST_URL || 'http://127.0.0.1:8083';
  let passed = 0;
  async function test(name, fn) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const page = await context.newPage(), errors = [], dialogs = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('dialog', async d => { dialogs.push(d.message()); await d.accept(); });
    try {
      await page.goto(base); await page.waitForSelector('.day-cell',{state:'attached'});
      await fn(page, dialogs);
      assert.deepEqual(errors, []);
      console.log('PASS', name); passed++;
    } finally { await context.close(); }
  }
  async function begin(page, symbol, direction, pnl) {
    await page.locator('.header-add-btn').click();
    await revealJournalField(page,'#crypto-entry-price'); await page.locator(`input[name=crypto-asset][value=${symbol}]`).check();
    await revealJournalField(page,'#crypto-entry-price'); await page.locator(`input[name=crypto-direction][value=${direction}]`).check();
    await revealJournalField(page,'#crypto-entry-at'); await page.locator('#crypto-entry-at').fill('2026-10-22T12:34');
    await revealJournalField(page,'#crypto-entry-price'); await page.locator('#crypto-entry-price').fill(symbol === 'BTC' ? '65000.125' : '2500.5');
    await page.locator('#crypto-sl').locator('xpath=ancestor::details[1]').locator('summary').click(); await revealJournalField(page,'#crypto-sl'); await page.locator('#crypto-sl').fill(symbol === 'BTC' ? '64000' : '2600');
    await revealJournalField(page,'#crypto-tp'); await page.locator('#crypto-tp').fill(symbol === 'BTC' ? '68000' : '2300');
    await revealJournalField(page,'#crypto-size'); await page.locator('#crypto-size').fill('0.015');
    await revealJournalField(page,'#crypto-entry-fee'); await page.locator('#crypto-entry-fee').fill('0');
    if (pnl !== null) {
      await revealJournalField(page,'#crypto-exit-at'); await page.locator('#crypto-exit-at').fill('2026-10-22T14:00');
      await revealJournalField(page,'#crypto-pnl'); await page.locator('#crypto-pnl').fill(String(pnl));
    }
  }
  async function save(page, count) {
    await revealJournalField(page,'.journal-manual-actions button[onclick="saveTrade()"]'); await page.getByRole('button', { name: 'Save Trade', exact: true }).click();
    await page.waitForFunction(n => load().length === n && document.getElementById('trade-form').style.display === 'none', count);
    await page.waitForFunction(()=>!tradeEditorHistoryClosing&&!savedTradeDetailPending&&activeTradeDetailId);
    await page.evaluate(() => closeModal());
    await page.waitForFunction(()=>!detailHistoryClosing);
  }
  try {
    await test('BTC Long and ETH Short: create/save/reload/list/detail/edit/backup/delete/restore', async page => {
      for (const [symbol, direction, pnl, strategy] of [['BTC', 'Long', 12.5, 'Breakout'], ['ETH', 'Short', -4.25, 'Absorption']]) {
        await begin(page, symbol, direction, pnl);
        await revealJournalField(page,'#crypto-entry-price'); await page.locator(`input[name=crypto-strategy][value=${strategy}]`).check();
        await revealJournalField(page,'#crypto-reason'); await page.locator('#crypto-reason').fill('出来高増加\n価格の反応を確認 <script>bad()</script>');
        await revealJournalField(page,'#crypto-review'); await page.locator('#crypto-review').fill('待てた\n次回も確認する');
        const details = page.locator('#crypto-fields .crypto-details').first();
        await details.locator('summary').click();
        for (const [key, value] of Object.entries({ cvd: '下降、価格は横ばい', oi: '12000 / 増加', fundingRate: '0.01%\nプラス', footprint: '上部でBuy Absorption',
          imbalance: 'Stacked Imbalance 3段', orderBook: '上に厚い売り板', marketProfile: 'VAHを上抜け' })) {
          await revealJournalField(page,'#crypto-flow-' + key);
          await page.locator('#crypto-flow-' + key).fill(value);
        }
        await save(page, symbol === 'BTC' ? 1 : 2);
      }
      await page.reload(); await page.waitForFunction(() => load().length === 2);
      const records = await page.evaluate(() => load());
      assert.equal(records[0].cryptoJournal.direction, 'Long');
      assert.equal(records[1].cryptoJournal.direction, 'Short');
      assert.equal(records[1].cryptoJournal.result, 'Loss');
      assert.equal(records[1].cryptoJournal.realizedPnl, -4.25);
      assert.equal(records[0].cryptoJournal.orderFlow.footprint, '上部でBuy Absorption');
      assert.equal(await page.evaluate(() => computeStats(load()).totalPnl), 0);
      assert.deepEqual(await page.evaluate(() => load().map(t => getOpenQty(t))), [0, 0]);
      await page.locator('#nav-trades').click();
      await page.locator('#trades-body summary').first().click();
      assert.ok((await page.locator('#trades-body').innerText()).includes('Breakout'));
      assert.ok((await page.locator('#trades-body').innerText()).toLowerCase().includes('short'));
      for (const trade of records) {
        await page.evaluate(()=>{if(hasTradeEditorNavigation())cancelForm();}); await page.waitForFunction(()=>!tradeEditorHistoryClosing&&!detailHistoryClosing); await page.evaluate(id => (openTradeDetail(id), editTradeEntry('fields')), trade.id);
        await page.waitForFunction(id => editingId === id && document.getElementById('crypto-fields').hidden === false, trade.id);
        assert.equal(await page.locator('#crypto-pnl').inputValue(), String(trade.cryptoJournal.realizedPnl));
        assert.ok((await page.locator('#trade-detail-overlay').textContent()).includes('エントリー根拠'));
        const flow = page.locator('[data-analysis-panel=entry] .journal-detail-card').filter({hasText:'Order Flow'});
        assert.ok((await flow.innerText()).includes('下降、価格は横ばい'));
        assert.equal(await page.locator('#crypto-flow-footprint').inputValue(), '上部でBuy Absorption');
        await revealJournalField(page,'#crypto-review'); await page.locator('#crypto-review').fill('編集済み\n振り返り');
        await revealJournalField(page,'#crypto-size'); await page.locator('#crypto-size').fill('0.02');
        await save(page, 2);
      }
      await page.locator('#nav-cal').click();
      await page.evaluate(() => { curMonth = new Date(2026, 9, 1); renderCalendar(); });
      const day = page.locator('.day-cell[onclick="openDay(\'2026-10-22\')"]');
      assert.ok((await day.innerText()).includes('2 close'));
      await day.click();
      await page.evaluate(()=>openTradeDetail(load()[0].id)); await page.locator('[data-detail-tab=analysis]').click(); assert.ok((await page.locator('#trade-detail-overlay').innerText()).includes('編集済み'));
      await page.evaluate(() => closeModal());
      const before = await page.evaluate(() => load());
      const dl = page.waitForEvent('download'); await page.evaluate(() => backupData());
      const backup = JSON.parse(await fs.readFile(await (await dl).path(), 'utf8'));
      assert.deepEqual(backup.stores.trades, before);
      assert.equal(backup.stores.trades[1].cryptoJournal.positionSize, 0.02);
      for (const t of before) await page.evaluate(id => deleteTrade(id), t.id);
      await page.waitForFunction(() => load().length === 0);
      const reloaded = page.waitForEvent('load');
      await page.setInputFiles('#restore-input', { name: 'crypto.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) });
      await reloaded; await page.waitForFunction(() => load().length === 2);
      assert.deepEqual(await page.evaluate(() => load()), before);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    });

    await test('pending, independent result/PnL, SOL/Other and validation', async (page, dialogs) => {
      await begin(page, 'SOL', 'Short', null);
      await revealJournalField(page,'#crypto-entry-price'); await page.locator('input[name=crypto-strategy][value="その他"]').check();
      await revealJournalField(page,'#crypto-strategy-other'); await page.locator('#crypto-strategy-other').fill('独自の反転');
      await save(page, 1);
      assert.deepEqual(await page.evaluate(() => ({ pnl: load()[0].cryptoJournal.realizedPnl, open: getOpenQty(load()[0]), byDate: getRealizationsByDate(load()[0]) })),
        { pnl: null, open: 0.015, byDate: {} });
      await begin(page, 'BTC', 'Long', 3);
      await revealJournalField(page,'#crypto-entry-price'); await page.locator('input[name=crypto-asset][value="その他"]').check();
      await revealJournalField(page,'#crypto-symbol-other'); await page.locator('#crypto-symbol-other').fill('XRP');
      await revealJournalField(page,'#crypto-entry-price'); await page.locator('input[name=crypto-result][value=Loss]').check();
      assert.equal(await page.locator('#crypto-pnl').inputValue(), '3');
      await revealJournalField(page,'#crypto-entry-price'); await page.locator('input[name=crypto-result][value=BE]').check();
      assert.equal(await page.locator('#crypto-pnl').inputValue(), '3');
      await revealJournalField(page,'#crypto-size'); await page.locator('#crypto-size').fill('0');
      await revealJournalField(page,'.journal-manual-actions button[onclick="saveTrade()"]'); await page.getByRole('button', { name: 'Save Trade', exact: true }).click();
      assert.equal(await page.evaluate(() => load().length), 1);
      assert.ok(dialogs.some(m => m.includes('ポジションサイズ')));
      await revealJournalField(page,'#crypto-size'); await page.locator('#crypto-size').fill('1'); await save(page, 2);
      assert.equal(await page.evaluate(() => load()[1].cryptoJournal.result), 'BE');
      assert.equal(await page.evaluate(() => getOpenQty(load()[1])), 0);
      const invalid = await page.evaluate(() => {
        const t = structuredClone(load()[1]); t.cryptoJournal.entryPrice = -1;
        try { parseJournalBackup({ version: 9, trades: [t] }); return false; } catch { return true; }
      });
      assert.equal(invalid, true);
    });

    await test('manual pair edit preserves identity while calendar, list and Reports group crypto aliases', async page => {
      await begin(page, 'BTC', 'Long', null);
      await save(page, 1);
      await begin(page, 'BTC', 'Short', null);
      await revealJournalField(page,'#crypto-entry-price'); await page.locator('input[name=crypto-asset][value="その他"]').check();
      await revealJournalField(page,'#crypto-symbol-other'); await page.locator('#crypto-symbol-other').fill(' btc / usdt ');
      await save(page, 2);
      const id = await page.evaluate(() => load().find(t => t.symbol === 'BTC/USDT').id);
      await page.evaluate(id => (openTradeDetail(id), editTradeEntry('fields')), id);
      await revealJournalField(page,'#crypto-symbol-other'); await page.locator('#crypto-symbol-other').fill('btc/usdc');
      await save(page, 2);
      assert.equal(await page.evaluate(id => load().find(t => t.id === id).symbol, id), 'BTC/USDC');
      const result = await page.evaluate(() => {
        const trades = load();
        const options = gfAllTickers();
        gfSelectedTickers = ['crypto:BTC'];
        curMonth = new Date(2026, 9, 1);
        renderCalendar();
        const calendar = document.querySelector('[onclick="openDay(\'2026-10-22\')"] .day-open-count').textContent;
        const report = document.createElement('div');
        const confirmed = trades.map((trade, i) => ({...trade,
          cryptoJournal:{...trade.cryptoJournal,entryFee:0},
          events:[{id:'confirmed-'+i,type:'Final Exit',datetime:'2026-10-23T10:00',price:100,
            quantity:trade.cryptoJournal.positionSize,fee:0,realizedPnl:1,reason:'',memo:''}]}));
        renderReportTickerSymbols(confirmed, report);
        const reportTradeCount = report.querySelector('.report-table tbody td:nth-child(4)').textContent;
        const reportRows = report.querySelector('.report-table').tBodies[0].rows.length;
        document.getElementById('gf-side').value = 'short';
        const short = applyGlobalFilter(trades).map(t => t.symbol);
        document.getElementById('gf-side').value = '';
        return { options, calendar, reportTradeCount, reportRows, short };
      });
      assert.deepEqual(result.options, [{ sym: 'crypto:BTC', count: 2 }]);
      assert.match(result.calendar, /2 taken trades/);
      assert.equal(result.reportTradeCount, '2');
      assert.equal(result.reportRows, 1);
      assert.deepEqual(result.short, ['BTC/USDC']);
      await page.locator('#nav-trades').click();
      assert.deepEqual((await page.locator('#trades-body [data-journal-trade] strong').allTextContents()).sort(), ['BTC', 'BTC/USDC']);
      const csv = page.waitForEvent('download');
      await page.evaluate(() => { activeDate = '2026-10-22'; activeWeekStart = null; exportDayTradesCSV(); });
      assert.match(await fs.readFile(await (await csv).path(), 'utf8'), /^BTC\/USDC,/m);
      const backup = page.waitForEvent('download');
      await page.evaluate(() => backupData());
      const raw = JSON.parse(await fs.readFile(await (await backup).path(), 'utf8'));
      assert.deepEqual(await page.evaluate(data => parseJournalBackup(data).trades.map(t => t.symbol).sort(), raw), ['BTC', 'BTC/USDC']);
    });

    await test('partial symbol search intersects exact ticker, date, direction and tag filters', async page => {
      const result = await page.evaluate(async () => {
        const fixtures = [
          ['BTC', '22', 'Long', ['focus']], ['BTCUSDT', '22', 'Short', ['focus']],
          ['BTCUSD', '23', 'Short', ['focus']], ['BTCUSDC', '22', 'Short', []],
          ['WBTC', '22', 'Short', ['focus']], ['BCH', '22', 'Short', ['focus']],
          ['ETH', '22', 'Long', []], ['WETH', '22', 'Long', []],
          ['SOL', '22', 'Long', []], ['JITOSOL', '22', 'Long', []],
        ];
        for (const [symbol, day, direction, tags] of fixtures) {
          const date = '2026-10-' + day;
          await dbPut('trades', { id: symbol, symbol, date, tags, type: 'stock', side: direction.toLowerCase(),
            cryptoJournal: { version: 1, direction, entryAt: date + 'T12:34:56', entryPrice: 100,
              positionSize: 1, entryFee: 0, strategy: 'SFP' },
            events:[{id:symbol+'-exit',type:'Final Exit',datetime:date+'T13:00',price:101,quantity:1,fee:0,realizedPnl:1,reason:'',memo:''}] });
        }
        await _initStorageCore();
        const before = JSON.stringify(await dbSnapshot());
        const search = document.getElementById('gf-srch');
        search.value = ' bt ';
        const freeText = applyGlobalFilter(load()).map(t => t.symbol).sort();
        const selected = {};
        search.value = '';
        for (const base of ['BTC', 'WBTC', 'ETH', 'WETH', 'SOL', 'JITOSOL']) {
          gfSelectedTickers = ['crypto:' + base];
          selected[base] = applyGlobalFilter(load()).map(t => t.symbol).sort();
        }
        search.value = 'BTC';
        gfSelectedTickers = ['crypto:BTC'];
        const both = applyGlobalFilter(load()).map(t => t.symbol).sort();
        document.getElementById('gf-date').value = 'custom';
        document.getElementById('gf-from').value = '2026-10-22';
        document.getElementById('gf-to').value = '2026-10-22';
        document.getElementById('gf-side').value = 'short';
        gfSelectedTags = { include: ['focus'], exclude: [] };
        const combined = applyGlobalFilter(load()).map(t => [t.symbol, t.cryptoJournal.strategy]);
        const report = document.createElement('div');
        renderReportTickerSymbols(load(), report);
        const groups = Object.fromEntries([...report.querySelector('.report-table').tBodies[0].rows]
          .map(row => [row.cells[0].textContent, Number(row.cells[3].textContent)]));
        return { freeText, selected, both, combined, groups, unchanged: before === JSON.stringify(await dbSnapshot()) };
      });
      const btc = ['BTC', 'BTCUSD', 'BTCUSDC', 'BTCUSDT'];
      assert.deepEqual(result.freeText, [...btc, 'WBTC']);
      assert.deepEqual(result.selected, { BTC: btc, WBTC: ['WBTC'], ETH: ['ETH'], WETH: ['WETH'],
        SOL: ['SOL'], JITOSOL: ['JITOSOL'] });
      assert.deepEqual(result.both, btc);
      assert.deepEqual(result.combined, [['BTCUSDT', 'SFP']]);
      assert.deepEqual(result.groups, { BTC: 4, WBTC: 1, BCH: 1, ETH: 1, WETH: 1, SOL: 1, JITOSOL: 1 });
      assert.equal(result.unchanged, true);
    });

    await test('legacy editing keeps unknown fields and creates no crypto metadata', async page => {
      await page.evaluate(async () => {
        await save([{ id: 'legacy', date: todayStr(), symbol: 'OLD', type: 'stock', notes: 'old', customFutureField: { keep: true },
          tags: [], mistakes: [], rules: [], legs: [{ id: 'leg', action: 'buy', date: nowDatetime(), price: 10, quantity: 1, commission: 0, fees: 0 }] }]);
      });
      await page.reload(); await page.waitForFunction(() => load().length === 1);
      await page.evaluate(()=>{if(hasTradeEditorNavigation())cancelForm();}); await page.waitForFunction(()=>!tradeEditorHistoryClosing&&!detailHistoryClosing); await page.evaluate(() => (openTradeDetail('legacy'), editTradeEntry('fields')));
      await page.waitForFunction(() => document.getElementById('trade-form').style.display === 'block');
      assert.equal(await page.locator('#crypto-fields').isVisible(), false);
      await revealJournalField(page,'#f-notes'); await page.locator('#f-notes').fill('updated'); await save(page, 1);
      const t = await page.evaluate(() => load()[0]);
      assert.equal(t.notes, 'updated'); assert.deepEqual(t.customFutureField, { keep: true }); assert.equal(t.cryptoJournal, undefined);
      assert.equal(await page.evaluate(() => getPnl(load()[0])), 0);
    });
    await test('cross-month trade realizes only on exit day, including daily and weekly details', async page => {
      await begin(page, 'BTC', 'Long', 12.5);
      await revealJournalField(page,'#crypto-entry-at'); await page.locator('#crypto-entry-at').fill('2026-10-31T23:30');
      await revealJournalField(page,'#crypto-exit-at'); await page.locator('#crypto-exit-at').fill('2026-11-02T01:15');
      await save(page, 1);
      assert.deepEqual(await page.evaluate(() => getRealizationsByDate(load()[0])), { '2026-11-02': 12.5 });
      assert.deepEqual(Object.keys(await page.evaluate(() => getRiskByDate(load()[0]))), ['2026-11-02']);
      await page.reload(); await page.waitForFunction(() => load().length === 1);
      await page.evaluate(() => { curMonth = new Date(2026, 9, 1); renderCalendar(); });
      assert.match(await page.locator('#monthly-pnl').innerText(),/Net P&L 未確定/);
      await page.evaluate(() => openDay('2026-10-31'));
      assert.match(await page.locator('#day-summary .ds-value').first().innerText(),/未確定/);
      await page.evaluate(() => { closeModal(); openWeek('2026-10-25', '2026-10-31'); });
      assert.match(await page.locator('#day-summary .ds-value').first().innerText(),/未確定/);
      await page.evaluate(() => { closeModal(); curMonth = new Date(2026, 10, 1); renderCalendar(); });
      assert.match(await page.locator('#monthly-pnl').innerText(),/Net P&L 未確定/);
      await page.locator('#nav-cal').click();      await page.locator('.day-cell[onclick="openDay(\'2026-11-02\')"]').click();
      assert.ok((await page.locator('#trade-list').innerText()).includes('BTC'));
      assert.match(await page.locator('#day-summary').innerText(),/登録損益（Gross・Net不明）[\s\S]*\+\$12.50/i);
      await page.evaluate(() => { closeModal(); openWeek('2026-11-01', '2026-11-07'); });
      assert.match(await page.locator('#day-summary').innerText(),/登録損益（Gross・Net不明）[\s\S]*\+\$12.50/i);
    });

    await test('pending amounts stay saved but are excluded from daily realized PnL', async page => {
      await begin(page, 'ETH', 'Short', null);
      await revealJournalField(page,'#crypto-pnl'); await page.locator('#crypto-pnl').fill('9.25');
      await save(page, 1);
      await page.reload(); await page.waitForFunction(() => load().length === 1);
      assert.equal(await page.evaluate(() => load()[0].cryptoJournal.realizedPnl), 9.25);
      assert.deepEqual(await page.evaluate(() => getRealizationsByDate(load()[0])), {});
      assert.equal(await page.evaluate(() => computeStats(load()).totalPnl), 0);
      assert.equal(await page.evaluate(() => getOpenQty(load()[0])), 0.015);
      await page.evaluate(() => openDay('2026-10-22'));
      assert.match(await page.locator('#day-summary .ds-value').first().innerText(),/未確定/);
    });

    await test('BE with a small negative PnL survives editing, backup and restore', async page => {
      await begin(page, 'BTC', 'Long', -0.35);
      await revealJournalField(page,'#crypto-entry-price'); await page.locator('input[name=crypto-result][value=BE]').check();
      assert.equal(await page.locator('#crypto-pnl').inputValue(), '-0.35');
      await revealJournalField(page,'#crypto-pnl'); await page.locator('#crypto-pnl').fill('-0.45');
      assert.equal(await page.locator('input[name=crypto-result][value=BE]').isChecked(), true);
      await save(page, 1);
      await page.reload(); await page.waitForFunction(() => load().length === 1);
      const original = await page.evaluate(() => load()[0]);
      assert.equal(original.cryptoJournal.result, 'BE');
      assert.equal(original.cryptoJournal.realizedPnl, -0.45);
      assert.equal(await page.evaluate(() => computeStats(load()).losses), 0);
      assert.equal(await page.evaluate(() => computeStats(load()).totalPnl), 0);
      await page.evaluate(() => { curMonth = new Date(2026, 9, 1); renderCalendar(); });
      assert.equal(await page.locator('.day-cell[onclick="openDay(\'2026-10-22\')"] .day-pnl').evaluate(el => el.firstChild.textContent.trim()), '未確定');
      const dl = page.waitForEvent('download'); await page.evaluate(() => backupData());
      const backup = await fs.readFile(await (await dl).path());
      await page.evaluate(id => deleteTrade(id), original.id);
      await page.waitForFunction(() => load().length === 0);
      const loaded = page.waitForEvent('load');
      await page.setInputFiles('#restore-input', { name: 'be.json', mimeType: 'application/json', buffer: backup });
      await loaded; await page.waitForFunction(() => load().length === 1);
      assert.deepEqual(await page.evaluate(() => load()[0]), original);
    });

    await test('stored manual labels survive but resolved results follow final PnL', async page => {
      await begin(page, 'BTC', 'Long', 50);
      assert.equal(await page.locator('input[name=crypto-result][value=Win]').isChecked(), true);
      await revealJournalField(page,'#crypto-entry-price'); await page.locator('input[name=crypto-result][value=Loss]').check();
      assert.equal(await page.locator('#crypto-pnl').inputValue(), '50');
      await revealJournalField(page,'#crypto-pnl'); await page.locator('#crypto-pnl').fill('60');
      assert.equal(await page.locator('input[name=crypto-result][value=Loss]').isChecked(), true);
      await save(page, 1);
      await page.reload(); await page.waitForFunction(() => load().length === 1);
      await page.evaluate(()=>{if(hasTradeEditorNavigation())cancelForm();}); await page.waitForFunction(()=>!tradeEditorHistoryClosing&&!detailHistoryClosing); await page.evaluate(() => (openTradeDetail(load()[0].id), editTradeEntry('fields')));
      await page.waitForFunction(() => document.getElementById('trade-form').style.display === 'block');
      await revealJournalField(page,'#crypto-pnl'); await page.locator('#crypto-pnl').fill('70');
      assert.equal(await page.locator('input[name=crypto-result][value=Loss]').isChecked(), true);
      assert.equal(await page.evaluate(() => computeStats(load()).losses), 0);
      await page.locator('#crypto-result-auto').click();
      assert.equal(await page.locator('input[name=crypto-result][value=Win]').isChecked(), true);
      assert.equal(await page.locator('#crypto-pnl').inputValue(), '70');
      await save(page, 1);
      await begin(page, 'ETH', 'Short', 0);
      assert.equal(await page.locator('input[name=crypto-result]:checked').count(), 0);
      await revealJournalField(page,'#crypto-entry-price'); await page.locator('input[name=crypto-result][value=Win]').check();
      assert.equal(await page.locator('#crypto-pnl').inputValue(), '0');
      await save(page, 2);
      assert.equal(await page.evaluate(() => load()[1].cryptoJournal.result), 'Win');
    });

    await test('old crypto records without exit datetime remain intact and editable', async page => {
      await begin(page, 'BTC', 'Long', 25); await save(page, 1);
      const original = await page.evaluate(async () => {
        const t = structuredClone(load()[0]);
        delete t.cryptoJournal.exitAt; delete t.cryptoJournal.resultMode;
        await dbPut('trades', t); return t;
      });
      await page.reload(); await page.waitForFunction(() => load().length === 1);
      assert.deepEqual(await page.evaluate(() => load()[0]), original);
      assert.deepEqual(await page.evaluate(() => getRealizationsByDate(load()[0])), {});
      await page.evaluate(()=>{if(hasTradeEditorNavigation())cancelForm();}); await page.waitForFunction(()=>!tradeEditorHistoryClosing&&!detailHistoryClosing); await page.evaluate(() => (openTradeDetail(load()[0].id), editTradeEntry('fields')));
      await page.waitForFunction(() => document.getElementById('trade-form').style.display === 'block');
      assert.equal(await page.locator('#crypto-exit-at').inputValue(), '');
      assert.equal(await page.locator('#crypto-pnl').inputValue(), '25');
      await revealJournalField(page,'#crypto-review'); await page.locator('#crypto-review').fill('互換性確認');
      await save(page, 1);
      assert.equal(await page.evaluate(() => load()[0].cryptoJournal.realizedPnl), 25);
      assert.equal(await page.evaluate(() => load()[0].cryptoJournal.exitAt), '');
      await page.evaluate(()=>{if(hasTradeEditorNavigation())cancelForm();}); await page.waitForFunction(()=>!tradeEditorHistoryClosing&&!detailHistoryClosing); await page.evaluate(() => (openTradeDetail(load()[0].id), editTradeEntry('fields')));
      await page.waitForFunction(() => document.getElementById('trade-form').style.display === 'block');
      await revealJournalField(page,'#crypto-exit-at'); await page.locator('#crypto-exit-at').fill('2026-10-23T09:00'); await save(page, 1);
      assert.deepEqual(await page.evaluate(() => getRealizationsByDate(load()[0])), { '2026-10-23': 25 });
    });

    for (const width of [320, 412, 915]) {
      await test(`crypto form and expanded order-flow fit ${width}px viewport`, async page => {
        await page.setViewportSize({ width, height: 844 });
        await begin(page, 'ETH', 'Short', -0.5);
        await page.locator('#crypto-fields .crypto-details summary').first().click();
        await revealJournalField(page,'#crypto-flow-cvd'); await page.locator('#crypto-flow-cvd').fill('下降、価格は横ばい\n文章と数値: 123.45');
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        for (const name of ['crypto-asset', 'crypto-direction', 'crypto-result', 'crypto-strategy']) {
          for (const span of await page.locator(`input[name="${name}"] + span`).all()) {
            const box = await span.boundingBox(); assert.ok(box.width >= 44 && box.height >= 44);
          }
        }
        const fields = await page.locator('#crypto-fields .crypto-field:visible').all();
        let previous = -Infinity;
        for (const field of fields) { const box = await field.boundingBox(); assert.ok(box.y >= previous); previous = box.y + box.height; }
      });
    }
    console.log(`${passed} tests passed`);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
