const pushB64 = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const pushBytes = value => Uint8Array.from(atob(value.replace(/-/g,'+').replace(/_/g,'/')),char=>char.charCodeAt(0));

async function sealMarketSubscription(subscription, envelopeKey) {
  const rsa = await crypto.subtle.importKey('spki',pushBytes(envelopeKey),{name:'RSA-OAEP',hash:'SHA-256'},false,['encrypt']);
  const key = crypto.getRandomValues(new Uint8Array(32));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const aes = await crypto.subtle.importKey('raw',key,'AES-GCM',false,['encrypt']);
  const encrypted = await crypto.subtle.encrypt({name:'AES-GCM',iv},aes,new TextEncoder().encode(JSON.stringify(subscription.toJSON())));
  const wrapped = await crypto.subtle.encrypt('RSA-OAEP',rsa,key);
  return JSON.stringify({key:pushB64(wrapped),iv:pushB64(iv),data:pushB64(encrypted)});
}

let marketPushBusy = false;

async function marketPushControl(enable) {
  if (marketPushBusy || monitorBusy) return;
  marketPushBusy=true;
  try {
    if (!('Notification' in window) || !('PushManager' in window) || !navigator.serviceWorker.controller) {
      throw new MonitorConnectionError('通知に対応するChromeで、アプリを開き直してください。');
    }
    let permission;
    if (enable && Notification.permission === 'default') permission=await Notification.requestPermission();
    if (enable && (permission || Notification.permission) !== 'granted') {
      throw new MonitorConnectionError('通知が許可されていません。AndroidまたはChromeの設定を確認してください。');
    }
    const registration = await navigator.serviceWorker.ready;
    let subscription = await registration.pushManager.getSubscription();
    if ((await marketSetting('monitor-test-delivery'))?.pending) {
      throw new MonitorConnectionError('先に「テスト・登録の反映を確認」で処理を確認してください。');
    }
    if (!enable) {
      if (subscription && !(await subscription.unsubscribe())) throw new MonitorConnectionError('端末側の購読を解除できませんでした。');
      await monitorProcess('push-unregister');
      return;
    }
    const previous = await marketSetting('monitor-push-config');
    let config;
    try { config=JSON.parse(monitorField('push-config').value.trim() || JSON.stringify(previous)); }
    catch { throw new MonitorConnectionError('監視リポジトリの公開設定コードを確認してください。'); }
    if (!/^[A-Za-z0-9_-]{87}$/.test(config?.vapid || '') ||
        !/^[A-Za-z0-9_-]{100,700}$/.test(config?.envelope || '')) {
      throw new MonitorConnectionError('監視リポジトリの公開設定コードを確認してください。');
    }
    if (!(await marketSetting('monitor-auth'))?.token) throw new MonitorConnectionError('先にGitHubのPATを設定してください。');
    // Validate the envelope key before creating or replacing a browser subscription.
    await crypto.subtle.importKey('spki',pushBytes(config.envelope),{name:'RSA-OAEP',hash:'SHA-256'},false,['encrypt']);
    const delivery=await marketSetting('monitor-test-delivery');
    const expired=delivery?.pushResult === 'Web Push 購読失効';
    const differentKey=subscription?.options.applicationServerKey &&
      pushB64(subscription.options.applicationServerKey) !== config.vapid;
    if (subscription && (expired || differentKey)) {
      if (!(await subscription.unsubscribe())) throw new MonitorConnectionError('以前の端末登録を解除できませんでした。');
      subscription=null;
    }
    subscription ??= await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:pushBytes(config.vapid)});
    if (new URL(subscription.endpoint).origin !== 'https://fcm.googleapis.com') {
      await subscription.unsubscribe();
      throw new MonitorConnectionError('この設定ではAndroid Chromeの通知サービスのみ利用できます。');
    }
    const sealed = await sealMarketSubscription(subscription,config.envelope);
    await marketSetting('monitor-push-config',{vapid:config.vapid,envelope:config.envelope});
    monitorField('push-config').value='';
    await monitorProcess('push-register',{sealed});
  } catch (error) {
    monitorMessage = error instanceof MonitorConnectionError ? error.message : '端末の通知登録に失敗しました。Chromeの通知設定を確認してください。';
  } finally {
    marketPushBusy=false;
    void monitorRender();
  }
}

async function marketPushRender(delivery) {
  const permission = typeof Notification === 'undefined' ? null : Notification.permission;
  monitorField('push-permission').textContent = ({ granted:'許可済み', denied:'拒否・解除済み', default:'未選択' })[permission] || '非対応';
  const registration = await navigator.serviceWorker?.getRegistration();
  const subscription = await registration?.pushManager?.getSubscription();
  monitorField('push-device').textContent = delivery.pending?.mode?.startsWith('push-') ? '登録変更の確認待ち'
    : delivery.pushResult === 'Web Push 購読失効' ? '購読失効・再登録が必要'
    : !subscription ? '端末未登録' : delivery.pushRegistered ? '登録確認済み' : '未反映・再登録可能';
  monitorField('push-result').textContent = delivery.pushResult
    ? `${marketDateLabel(delivery.pushResultAt)} · ${delivery.pushResult}` : '結果なし';
}

monitorField('push-enable').onclick = () => void marketPushControl(true);
monitorField('push-disable').onclick = () => void marketPushControl(false);
if (new URLSearchParams(location.search).get('market-monitor') === '1') {
  setTimeout(openMarketData,0);
}
navigator.serviceWorker?.addEventListener('message',event=>{
  if (event.source === navigator.serviceWorker.controller && event.data?.type === 'open-market-monitor') openMarketData();
});
