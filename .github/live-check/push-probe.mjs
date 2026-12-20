// Can a web page send a web push message straight to a friend's push service?
// harmonie has no server of its own, so its notifications for a closed app
// would have to come from the friend's browser. A browser only sends such a
// request (it has Authorization, TTL and Content-Encoding headers) if the push
// service answers the CORS preflight. This asks each big push service.
import { webcrypto as crypto } from 'node:crypto';

const ORIGIN = 'https://pinkbingojam-hub.github.io';
const ENDPOINTS = {
  'Chrome, Edge on Android (FCM)': 'https://fcm.googleapis.com/fcm/send/fake:APA91bFakeTokenForACorsCheck',
  'Chrome (FCM, newer form)': 'https://fcm.googleapis.com/wp/fakeTokenForACorsCheck',
  'Firefox (Mozilla)': 'https://updates.push.services.mozilla.com/wpush/v2/gAAAAABfakeTokenForACorsCheck',
  'Safari, iPhone (Apple)': 'https://web.push.apple.com/QGfakeTokenForACorsCheck',
  'Edge on Windows (WNS)': 'https://wns2-bl2p.notify.windows.com/w/?token=fakeTokenForACorsCheck',
};
const b64u = b => Buffer.from(b).toString('base64url');

async function vapid(aud) {
  const k = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']);
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw', k.publicKey));
  const head = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const body = b64u(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: ORIGIN + '/harmonie/' }));
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, k.privateKey, new TextEncoder().encode(`${head}.${body}`)));
  return `vapid t=${head}.${body}.${b64u(sig)}, k=${b64u(pub)}`;
}

const pick = (h, names) => Object.fromEntries(names.map(n => [n, h.get(n)]).filter(([, v]) => v != null));
const CORS = ['access-control-allow-origin', 'access-control-allow-methods', 'access-control-allow-headers', 'access-control-max-age', 'access-control-expose-headers', 'vary'];

for (const [name, url] of Object.entries(ENDPOINTS)) {
  console.log(`=== ${name}: ${url}`);
  try {
    const pre = await fetch(url, {
      method: 'OPTIONS',
      headers: { Origin: ORIGIN, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization,content-encoding,content-type,ttl,urgency,topic' },
    });
    console.log(`  preflight: HTTP ${pre.status} ${JSON.stringify(pick(pre.headers, CORS))}`);
  } catch (e) { console.log(`  preflight failed: ${e.message}`); }
  try {
    const r = await fetch(url, {
      method: 'POST',
      headers: { Origin: ORIGIN, TTL: '60', Urgency: 'high', 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', Authorization: await vapid(new URL(url).origin) },
      body: crypto.getRandomValues(new Uint8Array(120)),
    });
    const t = (await r.text()).replace(/\s+/g, ' ').slice(0, 220);
    console.log(`  push: HTTP ${r.status} ${JSON.stringify(pick(r.headers, CORS))} ${t}`);
  } catch (e) { console.log(`  push failed: ${e.message}`); }
}
