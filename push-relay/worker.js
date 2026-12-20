// harmonie push relay: a Cloudflare Worker that passes a friend's "new
// message" or "incoming call" on to your phone's or computer's push service,
// which then wakes harmonie even while it's closed.
//
// Browsers only let web pages send to Firefox's push service. Apple's,
// Google's and Microsoft's push services only take requests from a server,
// and this is that server, as small as it can be. It keeps nothing and needs
// no keys or settings. It can't read what it passes on: harmonie encrypts each
// message for the device it goes to, and signs it with a key that only that
// device's friends have.
//
// Setting it up: in the Cloudflare dashboard, go to Workers & Pages → Create
// application → Start with Hello World!, name it harmonie-push and deploy.
// Then Edit code, replace everything with this file, and Deploy again.

// Pages that may use the relay: harmonie on GitHub Pages, and copies running
// on your own computer for testing.
const PAGES = ['https://pinkbingojam-hub.github.io'];
const LOCAL = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

// Where it may send: the browsers' push services, and nowhere else.
const SERVICES = [
  /^fcm\.googleapis\.com$/, // Chrome, Android, Samsung Internet, Opera
  /^([a-z0-9-]+\.)*push\.apple\.com$/, // Safari on iPhone, iPad and Mac
  /^([a-z0-9-]+\.)*push\.services\.mozilla\.com$/, // Firefox
  /^([a-z0-9-]+\.)+notify\.windows\.com$/, // Edge on Windows
];

const MAX = 4096; // push services take at most 4096 bytes

export default {
  async fetch(request) {
    const origin = request.headers.get('Origin') || '';
    const allowed = PAGES.includes(origin) || LOCAL.test(origin);
    const cors = {
      'Access-Control-Allow-Origin': allowed ? origin : PAGES[0],
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'X-Push-To, X-Push-Auth, X-Push-TTL, X-Push-Urgency, X-Push-Topic, Content-Type',
      'Access-Control-Expose-Headers': 'Retry-After',
      'Access-Control-Max-Age': '86400',
      'Vary': 'Origin',
    };
    const say = (status, text, extra = {}) => new Response([101, 204, 205, 304].includes(status) ? null : text, {
      status,
      headers: { ...cors, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', ...extra },
    });

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (request.method === 'GET' || request.method === 'HEAD') return say(200, 'harmonie push relay: ready');
    if (request.method !== 'POST') return say(405, 'Use POST');
    if (!allowed) return say(403, 'Only harmonie can use this relay');

    // X-Push-To: the push address of the device to wake.
    let to;
    try { to = new URL(request.headers.get('X-Push-To') || ''); } catch { return say(400, 'X-Push-To is missing'); }
    if (to.protocol !== 'https:' || to.port || to.username || !SERVICES.some(s => s.test(to.hostname))) {
      return say(400, 'X-Push-To is not a push service');
    }
    // X-Push-Auth: "vapid t=<signed token>, k=<public key>" (RFC 8292).
    const auth = request.headers.get('X-Push-Auth') || '';
    if (!/^vapid t=[\w-]+\.[\w-]+\.[\w-]+, ?k=[\w-]+$/.test(auth)) return say(400, 'X-Push-Auth is missing or malformed');
    // The body: the encrypted message (RFC 8291), or nothing.
    const body = await request.arrayBuffer();
    if (body.byteLength > MAX) return say(413, `Too big: at most ${MAX} bytes`);

    const ttl = parseInt(request.headers.get('X-Push-TTL') || '', 10);
    const headers = { 'Authorization': auth, 'TTL': String(Number.isFinite(ttl) ? Math.min(Math.max(ttl, 0), 2419200) : 86400) };
    const urgency = request.headers.get('X-Push-Urgency') || '';
    if (/^(very-low|low|normal|high)$/.test(urgency)) headers['Urgency'] = urgency;
    const topic = request.headers.get('X-Push-Topic') || '';
    if (/^[A-Za-z0-9_-]{1,32}$/.test(topic)) headers['Topic'] = topic;
    if (body.byteLength) {
      headers['Content-Encoding'] = 'aes128gcm';
      headers['Content-Type'] = 'application/octet-stream';
    }

    let res;
    try {
      res = await fetch(to.href, { method: 'POST', headers, body: body.byteLength ? body : null, redirect: 'manual' });
    } catch (e) {
      return say(502, `The push service didn't answer: ${e && e.message || e}`);
    }
    // Pass on the push service's answer: 201 sent, 404 or 410 that address is
    // gone for good, 429 too many (see Retry-After), and so on.
    const status = res.status >= 200 && res.status < 600 && (res.status < 300 || res.status >= 400) ? res.status : 502;
    const text = (await res.text().catch(() => '')).slice(0, 500);
    const retry = res.headers.get('Retry-After');
    return say(status, text, retry ? { 'Retry-After': retry } : {});
  },
};
