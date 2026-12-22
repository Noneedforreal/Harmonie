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

/* ---------- encryption at rest ----------
   Once the vault is open, every record is sealed with AES-256-GCM before it is
   written. Only the vault header and the "stay signed in" key stay plain. */

let dataKey = null;
const KEYPATH = { msgs: 'id', files: 'id', outbox: 'k' };
const PLAIN = new Set(['vault', 'device-key', 'dk']);
const isPlain = (s, k) => s === 'kv' && PLAIN.has(k);
const isSealed = r => !!r && r.$v === 1 && r.ct instanceof ArrayBuffer;
const BLOB = '\u0000blob';

async function seal(store, key, value) {
  // JSON for the data, with any Blob stored as raw bytes after it.
  const blobs = [];
  const json = JSON.stringify(value, (k, v) => (v instanceof Blob ? { [BLOB]: blobs.push(v) - 1, t: v.type } : v)) ?? 'null';
  const parts = [enc(json), ...(await Promise.all(blobs.map(b => b.arrayBuffer()))).map(b => new Uint8Array(b))];
  const body = new Uint8Array(4 + parts.length * 4 + parts.reduce((n, p) => n + p.length, 0));
  const dv = new DataView(body.buffer);
  dv.setUint32(0, parts.length, true);
  let o = 4 + parts.length * 4;
  parts.forEach((p, i) => { dv.setUint32(4 + i * 4, p.length, true); body.set(p, o); o += p.length; });
  const iv = crypto.getRandomValues(new Uint8Array(12));
  // The store and key are bound in, so sealed records can't be swapped around.
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc(store + '|' + key) }, dataKey, body);
  const rec = { $v: 1, iv, ct };
  if (KEYPATH[store]) rec[KEYPATH[store]] = key;
  return rec;
}

async function unseal(store, key, rec) {
  if (!isSealed(rec)) return rec; // written before the vault existed
  const body = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: rec.iv, additionalData: enc(store + '|' + key) }, dataKey, rec.ct));
  const dv = new DataView(body.buffer);
  const n = dv.getUint32(0, true);
  let o = 4 + n * 4;
  const parts = Array.from({ length: n }, (_, i) => { const l = dv.getUint32(4 + i * 4, true); const p = body.subarray(o, o + l); o += l; return p; });
  return JSON.parse(new TextDecoder().decode(parts[0]), (k, v) =>
    (v && typeof v === 'object' && typeof v[BLOB] === 'number' ? new Blob([parts[v[BLOB] + 1]], { type: v.t }) : v));
}

const keyOf = (s, v, k) => (k !== undefined ? k : v?.[KEYPATH[s]]);

// Encrypting takes a moment, so operations go through one queue: they reach the
// database in the order they were made, and a read sees every earlier write.
let queue = Promise.resolve();
const inOrder = fn => { const p = queue.then(fn); queue = p.catch(() => {}); return p; };

export const db = {
  get: (s, k) => inOrder(async () => {
    const r = await run(s, 'readonly', o => o.get(k));
    return dataKey && !isPlain(s, k) ? unseal(s, k, r) : r;
  }),
  all: s => inOrder(async () => {
    const rows = await run(s, 'readonly', o => o.getAll());
    return dataKey ? Promise.all(rows.map(r => unseal(s, r[KEYPATH[s]], r))) : rows;
  }),
  put: (s, v, k) => inOrder(async () => {
    const key = keyOf(s, v, k);
    const rec = dataKey && !isPlain(s, key) ? await seal(s, key, v) : v;
    return run(s, 'readwrite', o => (k === undefined ? o.put(rec) : o.put(rec, k)));
  }),
  del: (s, k) => inOrder(() => run(s, 'readwrite', o => o.delete(k))),
  async wipe() {
    dataKey = null;
    dkp = null;
    const d = await open();
    d.close();
    dbp = null;
    await new Promise(r => {
      const q = indexedDB.deleteDatabase('harmonie');
      q.onsuccess = q.onerror = q.onblocked = () => r();
    });
  },
};

/* ---------- the vault ----------
   Your password goes through PBKDF2 (SHA-256, 600 000 rounds) to make a key
   that unlocks a random data key. The password itself is never stored. */

const ROUNDS = 600000;

async function passKey(password, salt, rounds) {
  const base = await crypto.subtle.importKey('raw', enc(password.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: rounds }, base,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

async function lockRaw(raw, password) {
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const k = await passKey(password, salt, ROUNDS);
  return { salt, rounds: ROUNDS, iv, key: await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, raw) };
}

async function unlockRaw(vault, password) {
  const k = await passKey(password, vault.salt, vault.rounds);
  try { return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: vault.iv }, k, vault.key)); }
  catch { return null; } // wrong password
}

const useRaw = async raw => {
  dataKey = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
  raw.fill(0);
};

// A new vault for a new password. hint ({ name, color }) is shown on the sign-in screen.
export async function makeVault(password, hint) {
  const raw = crypto.getRandomValues(new Uint8Array(32));
  const vault = { v: 1, ...(await lockRaw(raw, password)), hint };
  await useRaw(raw);
  return vault;
}

export async function openVault(vault, password) {
  const raw = await unlockRaw(vault, password);
  if (!raw) return false;
  await useRaw(raw);
  return true;
}

// Same data key, new password: nothing has to be re-encrypted.
export async function changePassword(vault, oldPassword, newPassword) {
  const raw = await unlockRaw(vault, oldPassword);
  if (!raw) return null;
  const next = { ...vault, ...(await lockRaw(raw, newPassword)) };
  raw.fill(0);
  return next;
}

export const isUnlocked = () => !!dataKey;

// "Stay signed in": keep the data key on this device, in a form scripts can't read out.
export const remember = () => run('kv', 'readwrite', o => o.put(dataKey, 'device-key'));
export const forget = () => run('kv', 'readwrite', o => o.delete('device-key'));
export const isRemembered = async () => (await run('kv', 'readonly', o => o.count('device-key'))) > 0;
export async function openRemembered() {
  const k = await run('kv', 'readonly', o => o.get('device-key'));
  if (!(k instanceof CryptoKey)) return false;
  dataKey = k;
  return true;
}

// Encrypt everything written before the vault existed.
export async function sealAll() {
  const d = await open();
  const kv = await new Promise((res, rej) => {
    const out = [], t = d.transaction('kv'), c = t.objectStore('kv').openCursor();
    c.onsuccess = () => { const cur = c.result; if (cur) { out.push([cur.key, cur.value]); cur.continue(); } };
    t.oncomplete = () => res(out);
    t.onerror = () => rej(t.error);
  });
  for (const [k, v] of kv) if (!isPlain('kv', k) && !isSealed(v)) await db.put('kv', v, k);
  for (const s of Object.keys(KEYPATH)) {
    for (const r of await run(s, 'readonly', o => o.getAll())) if (!isSealed(r)) await db.put(s, r);
  }
}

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

/* ---------- this device's own key ----------
   Made on this device and kept by the browser, which won't give it out: not to
   a backup, not to another device, not to harmonie's own code. Your friends'
   harmonie learns which devices your account is on, so a copy of your account
   on another device (from a stolen backup, say) isn't enough to be you to them. */

let dkp = null;
export function deviceKey() {
  return dkp ||= (async () => {
    const had = await run('kv', 'readonly', o => o.get('dk'));
    if (had?.priv instanceof CryptoKey && typeof had.pub === 'string') return had;
    const kp = await crypto.subtle.generateKey(ALG, false, ['sign', 'verify']);
    const rec = { priv: kp.privateKey, pub: b64u(await crypto.subtle.exportKey('raw', kp.publicKey)), at: Date.now() };
    await run('kv', 'readwrite', o => o.put(rec, 'dk'));
    return rec;
  })().catch(e => { dkp = null; throw e; });
}
export async function deviceSign(text) {
  return b64u(await crypto.subtle.sign(SIG, (await deviceKey()).priv, enc(text)));
}

export async function idFromPub(pub) {
  try {
    const h = await crypto.subtle.digest('SHA-256', ub64u(pub));
    return 'h' + base32(new Uint8Array(h)).slice(0, 25);
  } catch { return ''; }
}

export const ID_RE = /^h[a-z2-7]{25}$/;
