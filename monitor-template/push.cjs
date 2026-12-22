const { constants, createDecipheriv, privateDecrypt } = require('node:crypto');

function validateSubscription(value) {
  const endpoint = new URL(value.endpoint);
  if (endpoint.origin !== 'https://fcm.googleapis.com' || endpoint.username || endpoint.password ||
      endpoint.search || endpoint.hash || !/^\/fcm\/send\/[A-Za-z0-9_:\-.%]{1,500}$/.test(endpoint.pathname) ||
      !/^[A-Za-z0-9_-]{87}$/.test(value.keys?.p256dh) || !/^[A-Za-z0-9_-]{22}$/.test(value.keys?.auth)) {
    throw new Error('invalid subscription');
  }
  return { endpoint:endpoint.href, keys:{ p256dh:value.keys.p256dh, auth:value.keys.auth } };
}

function openSubscription(sealed, privateKey) {
  if (typeof sealed !== 'string' || sealed.length > 2500) throw new Error('invalid envelope');
  const envelope = JSON.parse(sealed);
  const bytes = field => {
    if (typeof envelope[field] !== 'string' || !/^[A-Za-z0-9_-]+$/.test(envelope[field])) throw new Error('invalid envelope');
    return Buffer.from(envelope[field], 'base64url');
  };
  const key = privateDecrypt({key:privateKey, padding:constants.RSA_PKCS1_OAEP_PADDING, oaepHash:'sha256'},bytes('key'));
  const iv = bytes('iv'), cipher = bytes('data');
  if (iv.length !== 12 || cipher.length < 17) throw new Error('invalid envelope');
  const decoder = createDecipheriv('aes-256-gcm',key,iv);
  decoder.setAuthTag(cipher.subarray(-16));
  return validateSubscription(JSON.parse(Buffer.concat([decoder.update(cipher.subarray(0,-16)),decoder.final()])));
}

async function sendMarketPush(sealed, messages, topic, settings, transport, pause = ms => new Promise(resolve => setTimeout(resolve,ms))) {
  const subscription = openSubscription(sealed, settings.privateKey);
  const vapidDetails = {subject:settings.subject,publicKey:settings.vapidPublic,privateKey:settings.vapidPrivate};
  // A stable topic/tag coalesces a retry of the same logical notification.
  const body = messages.join('\n').slice(0, 850);
  const payload = JSON.stringify({title:'BTC市場データ監視',body,tag:topic});
  for (let attempt=0; attempt<3; attempt++) {
    try {
      await transport(subscription,payload,{TTL:86400,urgency:'normal',topic,timeout:10000,vapidDetails});
      return 'accepted';
    } catch (error) {
      if ([404,410].includes(error.statusCode)) return 'expired';
      if (error.statusCode && error.statusCode !== 429 && error.statusCode < 500) return 'failed';
      if (attempt===2) return 'failed';
      const header=error.headers?.['retry-after'];
      const seconds=Number(header);
      const retry=Number.isFinite(seconds) ? seconds*1000 : Date.parse(header)-Date.now();
      if (retry>10000) return 'failed'; // Defer to the next scheduled run.
      await pause(Math.max(1000 * 2 ** attempt,retry || 0));
    }
  }
}

module.exports = { validateSubscription, openSubscription, sendMarketPush };
