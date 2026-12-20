// The fallback route. Some networks (many phone networks among them) stop two
// devices from reaching each other directly. Then packets travel through the
// introduction server instead, sealed so that the server only ever sees who
// talks to whom and how much, never what is said.
//
// A session starts with a key exchange: both sides make a fresh ECDH key,
// and each signs the whole exchange with its identity key, so the server can
// neither read along nor pose as either side. Every frame after that is
// AES-256-GCM, with one key per direction and a counter for the nonce.
// This file only does the cryptography; net.js runs the sessions.

const te = new TextEncoder(), td = new TextDecoder();

export function b64(u) {
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
  return btoa(s);
}
export const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

const EC = { name: 'ECDH', namedCurve: 'P-256' };

export async function ephemeral() {
  const kp = await crypto.subtle.generateKey(EC, false, ['deriveBits']);
  return { priv: kp.privateKey, pub: b64(new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey))) };
}

// What both sides sign: a starts, b answers; their exchange keys and nonces; the session id.
export const transcript = s => ['harmonie-relay/1', s.a, s.b, s.ea, s.eb, s.na, s.nb, s.sid].join('|');

export async function sessionKeys(priv, theirPub, t, starter) {
  const pk = await crypto.subtle.importKey('raw', unb64(theirPub), EC, false, []);
  const bits = await crypto.subtle.deriveBits({ name: 'ECDH', public: pk }, priv, 256);
  const hk = await crypto.subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
  const salt = await crypto.subtle.digest('SHA-256', te.encode(t));
  const key = info => crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: te.encode(info) },
    hk, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const [ab, ba] = await Promise.all([key('harmonie-relay/1 a>b'), key('harmonie-relay/1 b>a')]);
  return starter ? { tx: ab, rx: ba } : { tx: ba, rx: ab };
}

// Frame n of a session uses nonce n. The session id, the counter and whether
// more of the same packet follows are bound in, so frames can't be moved around.
function nonce(n) {
  const v = new Uint8Array(12), d = new DataView(v.buffer);
  d.setUint32(4, Math.floor(n / 2 ** 32));
  d.setUint32(8, n >>> 0);
  return v;
}
const bound = (sid, n, more) => te.encode(`${sid}|${n}|${more ? 1 : 0}`);

export async function seal(key, sid, n, more, bytes) {
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce(n), additionalData: bound(sid, n, more) }, key, bytes);
  return b64(new Uint8Array(ct));
}
export async function unseal(key, sid, n, more, c) {
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce(n), additionalData: bound(sid, n, more) }, key, unb64(c));
  return new Uint8Array(pt);
}

// A call's sound and picture: the same keys, with a counter of their own and
// nonces of their own (first byte 1), so they never meet a frame's nonce.
function mediaNonce(n) {
  const v = nonce(n);
  v[0] = 1;
  return v;
}
const mediaBound = (sid, n) => te.encode(`${sid}|media|${n}`);
export async function sealMedia(key, sid, n, bytes) {
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: mediaNonce(n), additionalData: mediaBound(sid, n) }, key, bytes);
  return b64(new Uint8Array(ct));
}
export async function unsealMedia(key, sid, n, c) {
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: mediaNonce(n), additionalData: mediaBound(sid, n) }, key, unb64(c));
  return new Uint8Array(pt);
}

// A packet as bytes: the number of parts, their lengths, its JSON, then any
// binary parts (pieces of a file) as they are, so they aren't encoded twice.
export function pack(p) {
  const bins = [];
  const json = JSON.stringify(p, (k, v) =>
    v instanceof ArrayBuffer ? { $b: bins.push(new Uint8Array(v)) - 1 }
      : ArrayBuffer.isView(v) ? { $b: bins.push(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)) - 1 } : v);
  const parts = [te.encode(json ?? 'null'), ...bins];
  const body = new Uint8Array(4 + parts.length * 4 + parts.reduce((n, x) => n + x.length, 0));
  const dv = new DataView(body.buffer);
  dv.setUint32(0, parts.length);
  let o = 4 + parts.length * 4;
  parts.forEach((x, i) => { dv.setUint32(4 + i * 4, x.length); body.set(x, o); o += x.length; });
  return body;
}

export function unpack(body) {
  const dv = new DataView(body.buffer, body.byteOffset, body.byteLength);
  const n = dv.getUint32(0);
  if (n < 1 || n > 64 || 4 + n * 4 > body.length) throw new Error('bad packet');
  let o = 4 + n * 4;
  const parts = [];
  for (let i = 0; i < n; i++) {
    const l = dv.getUint32(4 + i * 4);
    if (o + l > body.length) throw new Error('bad packet');
    parts.push(body.slice(o, o + l));
    o += l;
  }
  return JSON.parse(td.decode(parts[0]), (k, v) => {
    if (v && typeof v === 'object' && !Array.isArray(v) && Number.isInteger(v.$b) && Object.keys(v).length === 1) {
      return v.$b >= 0 && v.$b < n - 1 ? parts[v.$b + 1].buffer : null;
    }
    return v;
  });
}

export function join(list) {
  const out = new Uint8Array(list.reduce((n, x) => n + x.length, 0));
  let o = 0;
  for (const x of list) { out.set(x, o); o += x.length; }
  return out;
}
