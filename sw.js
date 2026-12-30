// Bump this version whenever any cached file changes.
const CACHE_VERSION = '1.29.0-trade-excursion';
const APP_BASE = new URL('./', self.location.href);
const CACHE_PREFIX = `ltj-static:${APP_BASE.pathname}:`;
const CACHE_NAME = CACHE_PREFIX + CACHE_VERSION;
const APP_FILES = [
  './', 'index.html', 'manifest.webmanifest', 'version.json',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png',
  'css/styles.css', 'css/base.css', 'css/header.css', 'css/filters.css',
  'css/calendar.css', 'css/trades.css', 'css/option-strategies.css',
  'css/rules-tags-mistakes.css', 'css/daily-plan.css', 'css/reports.css',
  'css/trade-plan.css', 'css/targets.css', 'css/bulk-entry.css', 'css/llm.css',
  'css/llm-trade-plan.css', 'css/signal-intel.css', 'css/banking.css',
  'css/journal-mobile.css', 'css/market-data.css', 'css/market-chart.css', 'css/trade-excursion.css',
  'js/db.js', 'js/migration.js', 'js/storage.js', 'js/option-strategies.js',
  'js/wotp-storage.js', 'js/helpers.js', 'js/crypto-journal.js', 'js/trade-events.js', 'js/trade-state.js',
  'js/trade-import-format.js', 'js/analysis-import.js', 'js/screenshots.js', 'js/exit-update.js', 'js/update-import-parser.js', 'js/update-import-ui.js', 'js/trade-history-ui.js', 'js/wotp-helpers.js',
  'js/bulk-trade-import.js', 'js/bulk-trade-import-ui.js',
  'js/bulk-trade-update.js', 'js/bulk-trade-update-ui.js', 'js/legacy-trade-history.js',
  'js/wotp-modal.js', 'js/llm-import.js', 'js/plan.js', 'js/calc.js',
  'js/filters.js', 'js/stats.js', 'js/calendar.js', 'js/trades.js',
  'js/modal.js', 'js/form-navigation.js', 'js/reports.js', 'js/bulk.js', 'js/llm-prompts.js',
  'js/banking.js', 'js/signal-intel.js', 'js/llm-trade-plan.js',
  'js/market-data.js', 'js/market-storage.js', 'js/market-sync.js',
  'js/market-backup.js', 'js/market-ui.js', 'js/market-monitor.js', 'js/market-push.js', 'monitor-template/policy.js',
  'js/app.js', 'js/trade-mutations.js', 'js/trade-period.js', 'js/trade-detail.js', 'js/pine-export.js', 'js/market-orderflow.js', 'js/market-chart.js', 'js/trade-excursion.js', 'js/trade-excursion-ui.js', 'js/pwa.js',
];
const STATIC_URLS = new Set(APP_FILES.map(file => new URL(file, APP_BASE).href));

self.addEventListener('install', event => {
  // No skipWaiting: keep active editors on one complete version until closed.
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll([...STATIC_URLS].map(url => new Request(url, { cache: 'reload' })));
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  // Only exact, bundled static URLs are cached. No data, APIs, uploads or Blob URLs.
  const monitorLink = request.mode === 'navigate' && request.url === new URL('index.html?market-monitor=1',APP_BASE).href;
  if (request.method !== 'GET' || (!STATIC_URLS.has(request.url) && !monitorLink)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(monitorLink ? new URL('index.html',APP_BASE).href : request.url);
    if (cached) return cached;
    return fetch(request);
  })());
});

self.addEventListener('push', event => {
  const fallback = {title:'BTC市場データ監視',body:'BTC市場データ管理で通知を確認してください。',tag:'market-monitor'};
  let message=fallback;
  try {
    const data=event.data?.json();
    if (data && typeof data.body === 'string' && /^[a-f0-9]{32}$/.test(data.tag)) {
      message={...fallback,body:data.body.slice(0,850),tag:data.tag};
    }
  } catch { /* Display a generic notification when no payload can be read. */ }
  event.waitUntil(self.registration.showNotification(message.title,{
    body:message.body,tag:message.tag,icon:new URL('icons/icon-192.png',APP_BASE).href,
    renotify:false,data:{marketMonitor:true},
  }));
});

self.addEventListener('notificationclick', event => {
  if (!event.notification.data?.marketMonitor) return;
  event.notification.close();
  const url=new URL('index.html?market-monitor=1',APP_BASE);
  event.waitUntil((async()=>{
    const clients=await self.clients.matchAll({type:'window',includeUncontrolled:true});
    const client=clients.find(item=>item.url.startsWith(APP_BASE.href));
    if (client) {
      await client.focus();
      client.postMessage({type:'open-market-monitor'});
    } else await self.clients.openWindow(url.href);
  })());
});
