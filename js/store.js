// Local storage (IndexedDB), identity keys and small helpers.
// Nothing here talks to the network.

const B32 = 'abcdefghijklmnopqrstuvwxyz234567';

export const uid = (n = 16) => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => B32[b & 31]).join('');
export const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ---------- IndexedDB ---------- */

let dbp = null;
const open = () => dbp ??= new Promise((res, rej) => {
  const r = indexedDB.open('harmonie', 1);
  r.onupgradeneeded = () => {
    const d = r.result;
    d.createObjectStore('kv');
    d.createObjectStore('msgs', { keyPath: 'id' }).createIndex('conv', 'conv');
    d.createObjectStore('files', { keyPath: 'id' });
    d.createObjectStore('outbox', { keyPath: 'k' });
  };
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
});

function run(store, mode, fn) {
  return open().then(d => new Promise((res, rej) => {
    const t = d.transaction(store, mode);
    const req = fn(t.objectStore(store));
    t.oncomplete = () => res(req?.result);
    t.onerror = t.onabort = () => rej(t.error);
  }));
}

export const db = {
  get: (s, k) => run(s, 'readonly', o => o.get(k)),
  all: s => run(s, 'readonly', o => o.getAll()),
  put: (s, v, k) => run(s, 'readwrite', o => (k === undefined ? o.put(v) : o.put(v, k))),
  del: (s, k) => run(s, 'readwrite', o => o.delete(k)),
  async wipe() {
    const d = await open();
    d.close();
    dbp = null;
    await new Promise(r => {
      const q = indexedDB.deleteDatabase('harmonie');
      q.onsuccess = q.onerror = q.onblocked = () => r();
    });
  },
};

/* ---------- identity ----------
   Every device makes an ECDSA P-256 key pair. Its ID is derived from the
   public key, so a peer can only use an ID if it holds the matching key. */

const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf)))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const ub64u = s => Uint8Array.from(
  atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)),
  c => c.charCodeAt(0));

function base32(bytes) {
  let bits = 0, val = 0, out = '';
  for (const b of bytes) {
    val = ((val << 8) | b) & 0x1fff;
    bits += 8;
    while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; }
  }
  return out;
}

const ALG = { name: 'ECDSA', namedCurve: 'P-256' };
const SIG = { name: 'ECDSA', hash: 'SHA-256' };
const enc = s => new TextEncoder().encode(s);

export async function makeKeys() {
  const kp = await crypto.subtle.generateKey(ALG, true, ['sign', 'verify']);
  return {
    pub: b64u(await crypto.subtle.exportKey('raw', kp.publicKey)),
    priv: await crypto.subtle.exportKey('jwk', kp.privateKey),
  };
}

let signer = null;
export async function loadSigner(priv) {
  signer = await crypto.subtle.importKey('jwk', priv, ALG, false, ['sign']);
}

export async function sign(text) {
  return b64u(await crypto.subtle.sign(SIG, signer, enc(text)));
}

export async function verify(pub, text, sig) {
  try {
    const k = await crypto.subtle.importKey('raw', ub64u(pub), ALG, false, ['verify']);
    return await crypto.subtle.verify(SIG, k, ub64u(sig), enc(text));
  } catch { return false; }
}

export async function idFromPub(pub) {
  try {
    const h = await crypto.subtle.digest('SHA-256', ub64u(pub));
    return 'h' + base32(new Uint8Array(h)).slice(0, 25);
  } catch { return ''; }
}

export const ID_RE = /^h[a-z2-7]{25}$/;
