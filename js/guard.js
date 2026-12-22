// Break-in alerts: harmonie watching for someone trying to get in.
//
// What it notices, and what harmonie does about it:
//  - a file that is a program, or a program dressed up as a photo or a
//    document (by its name, its type or hidden characters in its name), or
//    one carrying a known virus signature: kept away from you, or opened
//    only after a warning;
//  - a message changed on its way through the server: it fails its seal and
//    is thrown away;
//  - someone pretending to be a friend, or stepping into a connection
//    between you: their proof of who they are fails, and the connection is
//    closed;
//  - a post, like or comment that isn't signed by the person it names;
//  - wrong passwords typed on this device;
//  - a flood of packets from one person;
//  - someone asking to be friends under the name of one of your friends, and
//    links that lead somewhere other than they seem;
//  - your ID in use somewhere else on the introduction server;
//  - a friend's account on a device harmonie hasn't seen it on (store.js has
//    each device's own key), and, told by a friend's harmonie, yours.
// Each one is kept in a log on this device (encrypted with everything else),
// and the serious ones are shown at once.
//
// It can't see everything: a file harmonie lets through can still be harmful
// (there's no virus scanner in a browser), and a friend can be fooled into
// passing something on. It catches the tricks used most.

/* ---------- the log ---------- */

const MAX = 200;
let log = [], hooks = { save() {}, alert() {} };
export function init(saved, h) {
  log = Array.isArray(saved) ? saved.filter(e => e && typeof e.k === 'string').slice(-MAX) : [];
  hooks = { ...hooks, ...h };
}
export const all = () => log.slice().reverse();
export const unseen = () => log.filter(e => !e.seen && SEVERE.has(e.k));
export function seenAll() {
  let any = false;
  for (const e of log) if (!e.seen) { e.seen = true; any = true; }
  if (any) hooks.save(log);
}
export function clear() { log = []; hooks.save(log); }

// The serious ones are shown at once; the others go in the log.
const SEVERE = new Set(['virus', 'disguised', 'tamper', 'mitm', 'impostor', 'forged', 'pw', 'pwx', 'taken', 'flood', 'linkflood', 'newdevice', 'stolen']);
export const severe = k => SEVERE.has(k);

// The same thing from the same person within ten minutes is counted, not repeated.
export function report(k, who = '', d = {}) {
  const t = Date.now();
  const last = log.findLast(e => e.k === k && e.who === who && t - e.t < 600000 && (e.d?.what || '') === (d.what || ''));
  if (last) { last.n = (last.n || 1) + 1; last.t = t; last.seen = false; last.d = { ...last.d, ...d }; }
  else log.push({ k, who, t, n: 1, d, seen: false });
  if (log.length > MAX) log.splice(0, log.length - MAX);
  hooks.save(log);
  const e = last || log.at(-1);
  if (SEVERE.has(k)) hooks.alert(e);
  return e;
}

/* ---------- files ---------- */

const EICAR = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';
// Characters that turn text around or hide in it: "photo\u202Egpj.exe" shows as "photoexe.jpg".
export const HIDDEN = /[\u202a-\u202e\u2066-\u2069\u200b-\u200f\u061c\ufeff\u00ad\u2028\u2029]/;
// Files that run programs, or can, when opened.
const RUNS = /^(exe|scr|com|pif|bat|cmd|msi|msix|msp|vbs|vbe|js|jse|ws|wsf|wsh|ps1|psm1|psd1|hta|cpl|jar|apk|xapk|aab|app|dmg|pkg|mpkg|sh|bash|zsh|command|lnk|url|reg|dll|sys|ocx|iso|img|vhd|vhdx|xll|docm|xlsm|pptm|dotm|xltm|xlam|ppam|html?|xhtml|svg|mht|mhtml|chm|desktop|appimage|deb|rpm|run|ipa|scpt|workflow|action|inf|gadget|msc|application|appref-ms|py|pyw|pl|rb|php|vb|wsc|sct|msh|scf|website|ics)$/i;
// What a name ending in this would look like.
const LOOKS = { jpg: 'a photo', jpeg: 'a photo', png: 'a picture', gif: 'a picture', webp: 'a picture', heic: 'a photo', bmp: 'a picture', pdf: 'a PDF', doc: 'a document', docx: 'a document', xls: 'a spreadsheet', xlsx: 'a spreadsheet', ppt: 'a presentation', pptx: 'a presentation', txt: 'a text file', rtf: 'a document', csv: 'a spreadsheet', mp3: 'a song', m4a: 'a sound', wav: 'a sound', ogg: 'a sound', mp4: 'a video', mov: 'a video', webm: 'a video', avi: 'a video', zip: 'a zip file' };
const extOf = n => (/\.([a-z0-9-]{1,12})$/i.exec(n || '') || [])[1]?.toLowerCase() || '';
const starts = (b, sig, at = 0) => sig.every((x, i) => b[at + i] === x);
const latin1 = b => { let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return s; };

// What the first bytes say a file really is.
function sniff(b) {
  if (starts(b, [0x4d, 0x5a])) return 'a Windows program';
  if (starts(b, [0x7f, 0x45, 0x4c, 0x46])) return 'a Linux program';
  for (const s of [[0xfe, 0xed, 0xfa, 0xce], [0xfe, 0xed, 0xfa, 0xcf], [0xce, 0xfa, 0xed, 0xfe], [0xcf, 0xfa, 0xed, 0xfe], [0xca, 0xfe, 0xba, 0xbe]]) if (starts(b, s)) return 'a program';
  if (starts(b, [0x4c, 0x00, 0x00, 0x00, 0x01, 0x14, 0x02, 0x00])) return 'a Windows shortcut that runs a program';
  if (starts(b, [0x23, 0x21])) return 'a script';
  const t = latin1(b.subarray(0, 1024)).replace(/^[\s\ufeff\u00ef\u00bb\u00bf]+/, '').toLowerCase();
  if (/^(<!doctype html|<html|<script|<head|<body|<iframe|<meta|<\?xml[^>]*>\s*<!doctype html)/.test(t)) return 'a web page';
  if (/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)?<svg/.test(t) && /<script|on\w+\s*=|javascript:/.test(latin1(b))) return 'a picture with code in it';
  if (/^(@echo off|@rem |rem |set objshell|wscript\.|createobject\(|powershell|function |param\s*\(|\$[a-z]+\s*=)/.test(t)) return 'a script';
  return '';
}
// The names of the files in a zip, from its directory at the end.
async function zipNames(blob) {
  const size = blob.size;
  const tail = new Uint8Array(await blob.slice(Math.max(0, size - 66000)).arrayBuffer());
  const dv = new DataView(tail.buffer);
  let e = -1;
  for (let i = tail.length - 22; i >= 0; i--) if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; }
  if (e < 0) return [];
  const count = Math.min(dv.getUint16(e + 10, true), 5000), cdSize = dv.getUint32(e + 12, true), cdAt = dv.getUint32(e + 16, true);
  if (cdAt + cdSize > size || cdSize > 4 << 20) return [];
  const cd = new Uint8Array(await blob.slice(cdAt, cdAt + cdSize).arrayBuffer()), cv = new DataView(cd.buffer), names = [];
  for (let o = 0, k = 0; k < count && o + 46 <= cd.length && cv.getUint32(o, true) === 0x02014b50; k++) {
    const nl = cv.getUint16(o + 28, true), xl = cv.getUint16(o + 30, true), cl = cv.getUint16(o + 32, true);
    names.push(new TextDecoder().decode(cd.subarray(o + 46, o + 46 + nl)));
    o += 46 + nl + xl + cl;
  }
  return names;
}
const MEDIA = { 'image/jpeg': b => starts(b, [0xff, 0xd8, 0xff]), 'image/png': b => starts(b, [0x89, 0x50, 0x4e, 0x47]), 'image/gif': b => starts(b, [0x47, 0x49, 0x46, 0x38]), 'image/webp': b => starts(b, [0x52, 0x49, 0x46, 0x46]) && starts(b, [0x57, 0x45, 0x42, 0x50], 8) };

// { level: 'virus' | 'disguised' | 'program', why } or null if nothing stands out.
// virus and disguised: kept away. program: opened only after a warning.
export async function scanFile(blob, name = '', type = '') {
  const size = blob.size || 0;
  const head = new Uint8Array(await blob.slice(0, 4096).arrayBuffer());
  const front = size <= 4096 ? head : new Uint8Array(await blob.slice(0, Math.min(size, 1 << 20)).arrayBuffer());
  const tail = size > 1 << 20 ? new Uint8Array(await blob.slice(Math.max(0, size - 65536)).arrayBuffer()) : null;
  const text = latin1(front) + (tail ? latin1(tail) : '');
  if (text.includes(EICAR)) return { level: 'virus', why: 'It carries a virus signature (the EICAR test virus that antivirus programs look for).' };
  const ext = extOf(name), real = sniff(head), shown = LOOKS[ext];
  if (HIDDEN.test(name)) return { level: 'disguised', why: 'Its name hides characters that turn its end around, a trick to make a program look like something else.' };
  // photo.jpg.exe, invoice.pdf      .scr
  const inner = /\.([a-z0-9]{2,5})[\s._-]*\.([a-z0-9-]{1,12})$/i.exec(name);
  if (inner && LOOKS[inner[1].toLowerCase()] && RUNS.test(inner[2])) return { level: 'disguised', why: `Its name ends in “.${inner[2]}”, so it opens as a program, with “.${inner[1]}” before it to look like ${LOOKS[inner[1].toLowerCase()]}.` };
  if (/\s{4,}\S*$/.test(name) && RUNS.test(ext)) return { level: 'disguised', why: `Its name pushes “.${ext}” out of sight with spaces, so it looks like something other than a program.` };
  if (real && (shown || (real !== 'a web page' && !RUNS.test(ext)))) return { level: 'disguised', why: `It’s ${real}, dressed up as ${shown || (type ? `a file of type ${type.slice(0, 40)}` : 'a harmless file')}.` };
  if (real && /^(image|audio|video)\//.test(type) && !(type === 'image/svg+xml' && ext === 'svg')) return { level: 'disguised', why: `It’s ${real}, sent as ${/^image/.test(type) ? 'a picture' : /^audio/.test(type) ? 'a sound' : 'a video'}.` };
  if (MEDIA[type] && !MEDIA[type](head) && RUNS.test(ext)) return { level: 'disguised', why: `It was sent as a picture, but its name ends in “.${ext}”.` };
  if (real === 'a web page') return { level: 'program', why: 'It’s a web page. Opened from your device, it can run code in your browser or show a fake sign-in page.' };
  if (real) return { level: 'program', why: `It’s ${real}. Opening it can run anything on your device.` };
  if (RUNS.test(ext)) return { level: 'program', why: `Files ending in “.${ext}” can run programs when you open them.` };
  if (starts(head, [0x50, 0x4b, 0x03, 0x04])) {
    const names = await zipNames(blob).catch(() => []);
    if (names.some(n => HIDDEN.test(n))) return { level: 'disguised', why: 'It’s a zip file with a file inside whose name hides characters, a trick to make a program look like something else.' };
    if (names.includes('classes.dex') && names.includes('AndroidManifest.xml')) return { level: 'program', why: 'It’s an Android app. Install apps only from people and places you trust.' };
    if (names.some(n => /(^|\/)vbaProject\.bin$/.test(n))) return { level: 'program', why: 'It’s an Office file with macros, little programs that run when it opens.' };
    const prog = names.find(n => RUNS.test(extOf(n)) || /\.app\//.test(n));
    if (prog) return { level: 'program', why: `It’s a zip file with a program inside (${prog.split('/').filter(Boolean).pop().slice(-40)}).` };
  }
  if (starts(head, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]) && /_\0V\0B\0A\0_\0P\0R\0O\0J\0E\0C\0T|M\0a\0c\0r\0o\0s\0/.test(text)) return { level: 'program', why: 'It’s an older Office file with macros, little programs that run when it opens.' };
  if (starts(head, [0x25, 0x50, 0x44, 0x46]) && /\/(JavaScript|JS|Launch|EmbeddedFile)[\s/(<]/.test(text)) return { level: 'program', why: 'It’s a PDF with code or files inside, which some readers run.' };
  return null;
}

/* ---------- names ---------- */

// Letters that look alike in different alphabets, and tricks like rn for m.
// (Compared in small letters, so a Cyrillic м counts as m: its capital looks like M.)
const LIKE = {
  а: 'a', в: 'b', е: 'e', ё: 'e', к: 'k', м: 'm', н: 'h', о: 'o', р: 'p', с: 'c', т: 't', у: 'y', х: 'x', ѕ: 's', і: 'l', ї: 'l', ј: 'j', ԁ: 'd', һ: 'h', ӏ: 'l', ԛ: 'q', ԝ: 'w',
  α: 'a', β: 'b', ε: 'e', ζ: 'z', η: 'h', ι: 'l', κ: 'k', μ: 'm', ν: 'v', ο: 'o', ρ: 'p', τ: 't', υ: 'u', χ: 'x',
  ɡ: 'g', ı: 'l', ł: 'l', i: 'l', '1': 'l', '|': 'l', '0': 'o', '3': 'e', '5': 's', $: 's', '@': 'a', '4': 'a',
};
export function skeleton(name) {
  return String(name || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(HIDDEN, '').replace(/[^\p{L}\p{N}|@$]/gu, '').replace(/rn/g, 'm').replace(/vv/g, 'w')
    .replace(/./gu, c => LIKE[c] || c);
}
// A friend whose name looks the same as this one, or null.
export function lookalike(name, people) {
  const s = skeleton(name);
  if (s.length < 2) return null;
  return people.find(p => skeleton(p.name) === s) || null;
}

/* ---------- links ---------- */

// Names people are tricked with most: a link with one of them inside the
// address, but going elsewhere (apple.com.account-check.example).
const BRANDS = ['paypal', 'apple', 'icloud', 'google', 'gmail', 'microsoft', 'outlook', 'office', 'live', 'amazon', 'netflix', 'facebook', 'instagram', 'whatsapp', 'tiktok', 'snapchat', 'discord', 'steam', 'steamcommunity', 'roblox', 'epicgames', 'twitter', 'x', 'spotify', 'github', 'dropbox', 'binance', 'coinbase', 'harmonie', 'peerjs', 'cloudflare', 'chase', 'wellsfargo', 'bankofamerica', 'revolut'];
// Why a link may not be what it looks like, or ''.
export function linkRisk(href) {
  let u;
  try { u = new URL(href); } catch { return 'It isn’t a proper web address.'; }
  const host = u.hostname.toLowerCase();
  if (u.username || u.password || /^[^/]*\/\/[^/]*@/.test(href)) return `The part before “@” is a disguise: it really goes to ${host}.`;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host) || host.startsWith('[')) return 'It goes to a bare internet address instead of a site’s name.';
  if (host.split('.').some(p => p.startsWith('xn--'))) return `Its address uses letters from other alphabets that look like ordinary ones: it really goes to ${host}.`;
  if (HIDDEN.test(decodeURIComponent(href).replace(/%/g, ''))) return 'It hides characters that change how it looks.';
  const labels = host.split('.');
  for (let i = 0; i < labels.length - 2; i++) {
    const tld = /^(com|net|org|io|co)(?=[-.]|$)/.exec(labels[i + 1]);
    if (BRANDS.includes(labels[i]) && tld) return `It looks like ${labels[i]}.${tld[1]}, but goes to ${labels.slice(-2).join('.')}.`;
  }
  return '';
}

/* ---------- wrong passwords ----------
   Counted before harmonie is unlocked, so outside the encrypted storage:
   only how many and when, never what was typed. */

const TRIES = 'harmonie.tries';
export function wrongPassword() {
  let r;
  try { r = JSON.parse(localStorage.getItem(TRIES) || 'null'); } catch {}
  r = r && Number.isSafeInteger(r.n) ? r : { n: 0, first: Date.now() };
  r.n++; r.last = Date.now();
  try { localStorage.setItem(TRIES, JSON.stringify(r)); } catch {}
  return r.n;
}
// Since the last time you unlocked: { n, first, last } or null. Clears the count.
export function takeTries() {
  let r = null;
  try { r = JSON.parse(localStorage.getItem(TRIES) || 'null'); localStorage.removeItem(TRIES); } catch {}
  return r && r.n > 0 ? r : null;
}
// After a few wrong passwords, each try waits a little longer (5 tries free, then 2 s, 4 s, ... up to a minute).
export function waitBefore() {
  let r = null;
  try { r = JSON.parse(localStorage.getItem(TRIES) || 'null'); } catch {}
  if (!r || r.n < 5) return 0;
  return Math.max(0, Math.min(60000, 1000 * 2 ** (r.n - 4)) - (Date.now() - (r.last || 0)));
}

/* ---------- floods ---------- */

// Packets from one person in the last minute; true while they're over the limit.
const rates = new Map();
export function flooding(pid, limit = 1200) {
  const t = Date.now();
  let r = rates.get(pid);
  if (!r || t - r.at > 60000) rates.set(pid, r = { at: t, n: 0, told: r?.told || 0 });
  if (++r.n <= limit) return false;
  if (t - r.told > 600000) { r.told = t; report('flood', pid, { n: r.n }); }
  return true;
}
