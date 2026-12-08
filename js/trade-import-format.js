const FORMER_GROSS_PNL_LABELS = ['実現損益', '実現損益（Gross）', 'Realized P&L', 'Realized PnL', 'Realised P&L', 'Realised PnL', 'P&L', 'PnL'];
// The signed fee rule applies to every required fill fee, including the legacy Entry baseline.
const TRADE_IMPORT_FEE_RULE = '手数料は有限の正数・0・負数を入力できます。負数はメイカーリベートです。符号を維持し、Net P&LはGross P&Lから符号付きのTotal Feesを引きます。';

// Ordered rows: [canonical label, parser key, required = false, section break = false].
const IMPORT_TYPE_FIELD = ['更新種別', 'type', true];
const IMPORT_FEE_FIELD = ['手数料', 'fee', true];
const IMPORT_EXIT_FIELDS = [
  ['決済日時', 'datetime', true],
  ['決済価格', 'price', true],
  ['決済数量', 'quantity', true],
  ['Gross P&L', 'realizedPnl', true],
  IMPORT_FEE_FIELD,
];
const IMPORT_PARTIAL_FIELDS = [...IMPORT_EXIT_FIELDS, ['理由', 'reason'], ['メモ', 'memo']];
const TRADE_IMPORT_FORMAT_SPEC = {
  'New Entry': [
    IMPORT_TYPE_FIELD,
    ['銘柄', 'symbol', true], ['方向', 'direction', true],
    ['エントリー日時', 'entryAt', true], ['エントリー価格', 'entryPrice', true],
    ['SL', 'stopLossPrice'], ['TP', 'takeProfitPrice'], ['ポジションサイズ', 'positionSize', true],
    ['手数料', 'entryFee', true], ['戦略', 'strategy'],
    ['Price Structure', 'priceStructure', false, true], ['Key Level / Zone', 'keyLevelZone'],
    ['Futures CVD', 'futuresCvd', false, true], ['Spot CVD', 'spotCvd'], ['OI', 'oi'],
    ['Funding Rate', 'fundingRate'], ['Volume', 'volume'], ['Futures Bid & Ask Delta', 'futuresBidAskDelta'],
    ['Footprint', 'footprint', false, true], ['Imbalance / Stacked Imbalance', 'imbalance'],
    ['Order Book / Heatmap', 'orderBook'], ['TPO / Market Profile', 'marketProfile'],
    ['エントリー根拠', 'entryReason', false, true], ['Invalidation条件', 'invalidation'], ['振り返り', 'review'],
  ],
  'Add Entry': [
    IMPORT_TYPE_FIELD, ['日時', 'datetime', true], ['価格', 'price', true], ['数量', 'quantity', true],
    IMPORT_FEE_FIELD, ['理由', 'reason'], ['メモ', 'memo'],
  ],
  'Partial TP': [IMPORT_TYPE_FIELD, ...IMPORT_PARTIAL_FIELDS],
  'Partial SL': [IMPORT_TYPE_FIELD, ...IMPORT_PARTIAL_FIELDS],
  'Final Exit': [
    IMPORT_TYPE_FIELD, IMPORT_EXIT_FIELDS[0], ['Exit価格', 'price', true], ...IMPORT_EXIT_FIELDS.slice(2),
    ['Exit理由', 'reason'],
    ['Exit時Price Structure', 'exitPriceStructure', false, true], ['Exit時Futures CVD', 'exitFuturesCvd'],
    ['Exit時Spot CVD', 'exitSpotCvd'], ['Exit時OI', 'exitOi'], ['Exit時Funding Rate', 'exitFundingRate'],
    ['Exit時Volume', 'exitVolume'], ['Exit時Futures Bid & Ask Delta', 'exitFuturesBidAskDelta'],
    ['Exit時Footprint', 'exitFootprint'], ['Exit時Order Book / Heatmap', 'exitOrderBookHeatmap'],
    ['振り返り', 'review', false, true],
  ],
  'Final Summary': [
    IMPORT_TYPE_FIELD, ['決済日時', 'datetime', true], ['Exit価格', 'price'],
    ['登録損益（Gross・Net不明）', 'realizedPnl', true], ['結果', 'result', true], ['Exit理由', 'reason'], ['メモ', 'memo'], ['振り返り', 'review'],
  ],
};

function normalizeTradeImportType(value) {
  return value.normalize('NFKC').toLowerCase().replace(/\s/g, '');
}
const TRADE_IMPORT_TYPES = new Map(Object.keys(TRADE_IMPORT_FORMAT_SPEC).map(type => [normalizeTradeImportType(type), type]));
for (const [type, names] of Object.entries({
  'Add Entry': ['追加エントリー'],
  'Partial TP': ['部分利確'],
  'Partial SL': ['部分損切り'],
  'Final Exit': ['Exit', '全決済', '最終決済'],
})) for (const name of names) TRADE_IMPORT_TYPES.set(normalizeTradeImportType(name), type);

function tradeImportType(value) {
  return TRADE_IMPORT_TYPES.get(normalizeTradeImportType(value));
}

function tradeImportTemplate(type) {
  return TRADE_IMPORT_FORMAT_SPEC[type].map(([label, key, , sectionBreak], index) =>
    (sectionBreak || index === 1 ? '\n' : '') + label + ':' + (key === 'type' ? ' ' + type : '')
  ).join('\n');
}

const TRADE_MONEY_UNITS = ['USD', 'USDC', 'USDT'];

function parseTradeMoney(raw) {
  const text = raw.normalize('NFKC').trim().replace(/−/g, '-')
    .replace(/^([+-])\s*\$/, (_, sign) => '$' + sign);
  if (!text) return null;
  const match = text.match(/^\$?\s*([+-]?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?)(?:\s*([a-z]+))?$/i);
  if (!match || (match[2] && !TRADE_MONEY_UNITS.includes(match[2].toUpperCase()))) return undefined;
  const number = Number(match[1].replace(/,/g, ''));
  return Number.isFinite(number) ? number : undefined;
}

function missingTradeImportFields(format, fields) {
  return format.filter(([, key, required]) => required && fields[key] == null).map(([label]) => label);
}

// Bulk envelope; each fill body uses the existing individual format.
const BULK_TRADE_IMPORT_FORMAT = {
  header: 'Bulk Trade Import: 1',
  trade: 'Trade: ',
  event: 'Event: ',
  endTrade: 'End Trade',
  endEvent: 'End Event',
  imageLabel: '画像ファイル名',
  imageMetadataPrefix: '画像情報: ',
  idPattern: '[A-Za-z0-9_-]{1,40}',
  continuation: '  ',
  reviewType: 'Exit Review',
  reviewFields: [IMPORT_TYPE_FIELD, ['メモ', 'memo'], ...TRADE_IMPORT_FORMAT_SPEC['Final Exit']
    .filter(([, key]) => key === 'reason' || key === 'review' || key.startsWith('exit'))],
};

const TRADE_IMAGE_INFO_SCHEMA = {
  type: 'object',
  required: ['name'],
  properties: {
    name: { type: 'string', minLength: 1, description: 'ディレクトリパスではなくFile.nameと完全一致する元ファイル名' },
    source: { type: ['string','null'] },
    kind: { enum: ['chart','execution','other',null] },
    raw: { type: ['string','null'] },
    datetime: { type: ['string','null'], pattern: '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}(?::[0-5]\\d)?$' },
    offset: { type: ['string','null'], pattern: '^(?:Z|[+-](?:0[0-9]|1[0-4]):[0-5][0-9])$' },
    timeframe: { type: ['string','null'], description: '1m、5m、15m、30m、1h、4hは足照合可能。その他の値は保存し判定不能。' },
    meaning: { enum: ['bar-start','instant','unknown',null] },
    readable: { type: ['boolean','null'] },
    crop: { type: ['array','null'], minItems: 4, maxItems: 4, items: {type: 'number', minimum: 0, maximum: 1} },
  },
};
