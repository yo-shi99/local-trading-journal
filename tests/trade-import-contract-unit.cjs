const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
execFileSync(process.execPath, [path.join(root, 'scripts/generate-trade-import-format.cjs'), '--check'], { stdio: 'inherit' });
const context = vm.createContext({});
for (const script of ['crypto-journal', 'trade-events', 'trade-import-format', 'analysis-import', 'update-import-parser']) {
  vm.runInContext(fs.readFileSync(path.join(root, 'js', script + '.js'), 'utf8'), context, { filename: script });
}
vm.runInContext(`
  const values = {
    symbol: 'BTC', direction: 'Long', entryAt: '2026-11-11T00:38:58', datetime: '2026-11-11T00:38:58',
    entryPrice: 10, stopLossPrice: 9, takeProfitPrice: 11, positionSize: 2, entryFee: 0,
    price: 10, quantity: 2, realizedPnl: -1, fee: 0, result: 'Loss', strategy: 'Breakout',
  };
  const expectedKeys = (formats, normalize) => new Map(formats.flatMap(fields =>
    fields.map(([label, key]) => [normalize(label), key])));
  const checkOrder = (label, actual, expected) => {
    if (JSON.stringify([...actual]) !== JSON.stringify([...expected])) throw Error(label);
  };
  checkOrder('Canonical New Entry keys differ from the spec', ENTRY_IMPORT_KEYS,
    expectedKeys([TRADE_IMPORT_FORMAT_SPEC['New Entry']], normalizeAnalysisKey));
  checkOrder('Canonical update keys differ from the spec', UPDATE_IMPORT_KEYS,
    expectedKeys(Object.entries(TRADE_IMPORT_FORMAT_SPEC).filter(([type]) => type !== 'New Entry')
      .map(([, fields]) => fields), updateImportKey));

  const results = [];
  for (const [type, rows] of Object.entries(TRADE_IMPORT_FORMAT_SPEC)) {
    const template = tradeImportTemplate(type).split('\\n').filter(Boolean);
    checkOrder(type + ' template label order', template.map(line => line.split(':')[0]), rows.map(([label]) => label));
    if (new Set(rows.map(([, key]) => key)).size !== rows.length) throw Error(type + ' duplicate parser keys');
    const expected = Object.fromEntries(rows.map(([, key]) => [key, key === 'type' ? type : values[key] ?? key]));
    const text = template.map((line, index) => line.endsWith(':') ? line + ' ' + expected[rows[index][1]] : line).join('\\n');
    const entry = type === 'New Entry';
    const parsed = entry ? parseAnalysisText(text, { registration: true }) : parseUpdateImportText(text);
    if (entry) {
      if (parsed.classification.kind !== 'entry' || !parsed.classification.explicit) throw Error('New Entry type was not recognized');
      parsed.fields.type = type;
    }
    {
      for (const [index, [, key, required]] of rows.entries()) {
        if (!required || key === 'type') continue;
        const missing = text.split('\\n').filter((_, i) => i !== index).join('\\n');
        if (!(entry ? parseAnalysisText(missing, { registration: true }) : parseUpdateImportText(missing)).errors.length) throw Error(type + ' accepted missing ' + key);
      }
    }
    results.push({ type, parsed, expected });
  }
`, context);
const results = JSON.parse(vm.runInContext('JSON.stringify(results)', context));
for (const { type, parsed, expected } of results) {
  assert.deepEqual(parsed.errors, [], type);
  assert.deepEqual(parsed.unknown, [], type);
  assert.deepEqual(parsed.fields, expected, type);
  console.log('PASS', type, 'canonical parser/template contract');
}
console.log(results.length + ' tests passed');
