// harmonie: app state, logic and rendering.

import {
  db, uid, sleep, makeKeys, loadSigner, idFromPub, ID_RE, sign, verify, deviceKey, deviceSign,
  makeVault, openVault, changePassword, remember, forget, isRemembered, openRemembered, sealAll, isUnlocked,
} from './store.js';
import * as net from './net.js';
import * as rtc from './call.js';
import * as push from './push.js';
import {
  $, $$, esc, icon, avatar, COLORS, safeColor, safeImg, initials, fmtTime, fmtDay, ago, fmtDur, fmtClock,
  fmtSize, markup, bigEmoji, toast, untoast, sheet, closeSheet, sheetOpen, menu, closeMenu, sfx,
  showNote, clearNotes, startLoop, stopLoop, audioCtx, setSounds, setSoundSink, RINGS, PINGS, preview, stopPreview, testSpeaker,
} from './ui.js';
import qrcode from '../vendor/qrcode.mjs';
import * as move from './move.js';
import * as posts from './posts.js';
import * as wall from './wall.js';
import { NEWS } from './news.js';
import * as fx from './effects.js';
import * as camera from './camera.js';
import * as hub from './hub.js';
import * as chorus from './chorus.js';
import * as encore from './encore.js';
import * as pwc from './pwcheck.js';
import * as guard from './guard.js';
import * as streak from './streak.js';
import * as owner from './owner.js';

/* ---------- state ---------- */

const S = {
  me: null, keys: null, devWait: new Set(),
  contacts: {}, convs: {}, msgs: {}, blocked: [],
  settings: { sounds: true, notify: false, receipts: true, server: null, turn: null },
  index: new Map(),  // message id -> message
  conv: null,        // the open conversation (null = home)
  page: null,        // with no conversation open: 'posts', or null for home
  pres: {},          // pid -> 'active' | 'away'
  calls: {},         // conversation id -> Map(pid -> { m, since })
  typing: {},        // conversation id -> Map(pid -> until)
  reply: null, edit: null, tray: [],
  limit: 120, newFrom: 0, stageFull: false, stageSmall: false,
  progress: {}, ring: null, dialing: null, clock: 0, drafts: {},
  push: null,        // this device's push address and keys (js/push.js)
  answer: null,      // a call answered on its notification before harmonie knew of it
  rang: {},          // conversation id -> people whose harmonie rang for our call
  woke: {},          // conversation id -> { pids, video, since }: rung by push
};

// Bump with every release, together with --harmonie in app.css, the meta tag in
// index.html and CACHE in sw.js: a page that mixes versions reloads itself.
const VERSION = 23;
const MAX_FILE = 25 * 1024 * 1024;
const REACTS = ['❤️', '😂', '👍', '😮', '😢', '🔥'];
const EMOJI = '😀 😁 😂 🤣 😊 😍 🥰 😘 😎 🤩 🥳 😇 🙂 😉 😌 😴 🤔 🤨 😐 🙄 😏 😬 😮 😲 😳 🥺 😢 😭 😤 😡 🤯 😱 🤗 🤭 🫡 🫠 😅 😆 🙃 👍 👎 👏 🙌 🙏 🤝 💪 👋 🤙 ✌️ 🤞 👀 💯 🔥 ✨ 🎉 🎊 ❤️ 🧡 💛 💚 💙 💜 🖤 🤍 💔 ⭐ 🌙 ☀️ 🌈 ☕ 🍕 🍔 🍟 🍣 🍰 🎂 🍿 🎵 🎶 🎧 🎮 ⚽ 🏀 🚀 ✈️ 🏠 💡 📷 🎁 🐶 🐱 🦊 🐼 🌸 🌻'.split(' ');
const CONV_RE = /^(d:h[a-z2-7]{25}~h[a-z2-7]{25}|g:[a-z2-7]{16})$/;
const MSG_RE = /^[a-z2-7]{16}$/;
const SAFE_TYPE = /^(image\/(jpeg|png|gif|webp)|audio\/(webm|ogg|mp4|mpeg|aac|wav|x-m4a)|video\/(mp4|webm|quicktime))$/;
// The kind of device harmonie runs on here, for friends to see.
const DEVICES = ['phone', 'tablet', 'computer'];
const DEVICE = (() => {
  const ua = navigator.userAgent || '';
  if (/iPad|Tablet|PlayBook|Silk|Kindle/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) || (/Android/i.test(ua) && !/Mobile/i.test(ua))) return 'tablet';
  if (navigator.userAgentData?.mobile || /iPhone|iPod|Android|Mobile|Windows Phone/i.test(ua)) return 'phone';
  return 'computer';
})();
const DEV_ICON = { phone: 'mobile', tablet: 'tablet', computer: 'laptop' };

const now = () => Date.now();
const me = () => S.me.id;
const str = (x, n) => (typeof x === 'string' ? x.slice(0, n) : '');
const num = x => (typeof x === 'number' && Number.isFinite(x) ? x : 0);
const coarse = () => matchMedia('(pointer: coarse)').matches;
const firstName = n => String(n || '').trim().split(/\s+/)[0] || 'them';
// The name you see: the one you gave them, else the one they chose.
const dn = c => c?.nick || c?.name || '';
const known = pid => (dn(S.contacts[pid]) ? firstName(dn(S.contacts[pid])) : ''); // '' until we know their name
const hash = s => { let h = 7; for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) | 0; return Math.abs(h); };
const dmId = pid => 'd:' + [me(), pid].sort().join('~');
const contact = pid => (pid === me() ? S.me : S.contacts[pid]);
const newContact = id => ({ id, name: '', color: '#8a8f98', avatar: '', status: '', v: 0, friend: false, they: false, added: now() });
const nameOf = pid => (pid === me() ? 'You' : dn(S.contacts[pid]) || 'New friend');
const mutual = pid => !!(S.contacts[pid]?.friend && S.contacts[pid]?.they);
const others = cv => cv.members.filter(p => p !== me());
const convName = cv => (cv.kind === 'dm' ? nameOf(others(cv)[0]) : cv.name || others(cv).map(p => firstName(nameOf(p))).join(', ') || 'Group');
const msgsOf = cid => (S.msgs[cid] ||= []);
const cur = () => (S.conv ? S.convs[S.conv] : null);
const findMsg = (cid, id) => { const m = S.index.get(id); return m && m.conv === cid ? m : null; };
const stamp = () => (S.clock = Math.max(S.clock + 1, now()));
const callActive = cid => rtc.call.conv === cid || !!S.calls[cid]?.size;
const inCallAnywhere = pid => Object.values(S.calls).some(m => m.has(pid));
const onlinePeers = () => Object.keys(S.contacts).filter(net.isOnline);
const reactOk = e => (typeof e === 'string' && e.length <= 16 && /\p{Extended_Pictographic}/u.test(e) ? e : null);

// No network at all (Wi-Fi and mobile data off): the browser knows at once.
const noNet = () => navigator.onLine === false;
const devOf = pid => (DEVICES.includes(S.contacts[pid]?.dev) ? S.contacts[pid].dev : '');
// Teal: on harmonie now, on their phone or computer. Amber: harmonie is open
// in the background ("Phone on"). Friends on versions before 15 don't say which.
function presWord(pid, p = presence(pid)) {
  const d = devOf(pid);
  if (p === 'off') return 'Offline';
  if (p === 'on') return d ? `On their ${d}` : 'On harmonie';
  return d ? `${cap(d)} on` : 'Away';
}

function presence(pid) {
  if (!net.isOnline(pid) || noNet()) return 'off';
  if (inCallAnywhere(pid) || S.pres[pid] !== 'away') return 'on';
  return 'idle';
}

// How this device reaches someone, in words, for their card and the chat intro.
function routeNote(pid) {
  const n = known(pid) || 'them';
  switch (net.route(pid)) {
    case 'direct': return 'Connected directly.';
    case 'relay': return `Your networks don’t allow a direct connection to ${n} right now, so messages and calls go through the introduction server, end-to-end encrypted: it can’t read them. Calls this way have lower quality.`;
    case 'away': return `${cap(n)}’s harmonie isn’t open right now.`;
  }
  return net.status === 'online' && wanted().includes(pid) ? `Trying to reach ${n}…` : '';
}

function statusText(pid) {
  const c = S.contacts[pid];
  if (!c) return '';
  if (c.friend && !c.they) return c.key ? (net.isOnline(pid) ? 'Connecting…' : 'Friends as soon as they are online') : c.name ? 'Friend request sent' : 'Waiting for them to come online';
  if (!c.friend && c.they) return 'Wants to be friends';
  if (inCallAnywhere(pid)) return 'In a call';
  const p = presence(pid);
  if (p === 'off') return c.seen ? `Offline · seen ${ago(c.seen)}` : 'Offline';
  return presWord(pid, p);
}

function snippet(m) {
  if (!m) return '';
  if (m.del) return 'Deleted message';
  if (m.post && !m.post.note) return `Sent a post by ${m.post.by === me() ? 'you' : firstName(dn(S.contacts[m.post.by]) || m.post.name || 'someone')}`;
  if (m.text) return m.text.slice(0, 140);
  const f = m.file;
  if (!f) return '';
  if (f.voice) return 'Voice message · ' + fmtDur(f.dur);
  if (/^image\//.test(f.type)) return 'Photo';
  if (/^video\//.test(f.type)) return 'Video';
  return f.name;
}

function groupAv(cv, size) {
  return `<span class="av sq" style="--s:${size}px;--c:${COLORS[hash(cv.id) % COLORS.length]}" data-i="${esc(initials(convName(cv)))}" aria-hidden="true"></span>`;
}
const ringAv = (pid, size) => `<span class="ring ${presence(pid)}">${avatar(contact(pid), size)}</span>`;
const convAv = (cv, size) => (cv.kind === 'dm' ? ringAv(others(cv)[0], size) : groupAv(cv, size));

/* ---------- persistence ---------- */

// Changes are written within a quarter second, however busy things get.
const dirty = new Set();
let saveT = 0;
function save(...keys) {
  keys.forEach(k => dirty.add(k));
  saveT ||= setTimeout(flushSave, 250);
}
function flushSave() {
  clearTimeout(saveT);
  saveT = 0;
  const keys = [...dirty];
  dirty.clear();
  if (keys.includes('settings') || keys.includes('convs')) mirrorPrefs();
  return Promise.all([...keys.map(k => db.put('kv', S[k], k)), posts.flush(), secFlush()]).catch(e => console.error(e));
}

function insert(list, m) {
  let i = list.length;
  while (i > 0 && list[i - 1].ts > m.ts) i--;
  list.splice(i, 0, m);
  S.index.set(m.id, m);
}

async function sysMsg(cid, text, kind = '', extra = {}) {
  const m = { id: uid(), conv: cid, from: 'sys', sys: true, kind, ts: stamp(), text, ...extra };
  insert(msgsOf(cid), m);
  await db.put('msgs', m);
  paint('feed', 'home');
}

/* ---------- start ---------- */

async function main() {
  // Inside another site's page, clicks on harmonie could be tricked: it only runs in its own tab.
  if (window.top !== window.self) {
    $('#bootMsg').innerHTML = 'harmonie only works in its own tab. <a href="./" target="_blank" rel="noopener">Open harmonie</a>';
    return;
  }
  if (!window.isSecureContext || !crypto.subtle || !window.indexedDB) {
    $('#bootMsg').textContent = 'harmonie needs a secure (https) address and a modern browser.';
    return;
  }
  if (await stalePage()) return;
  setViewport();
  // Nothing on this device can be read until it is unlocked with your password.
  const vault = await db.get('kv', 'vault');
  $('#boot').hidden = true;
  if (vault) {
    if (!(await openRemembered())) await signIn(vault);
    if (vault.sealed === false) await finishSealing(vault);
  } else if (await db.get('kv', 'me')) await protect(await db.get('kv', 'me'));
  let me0 = await db.get('kv', 'me'), keys = await db.get('kv', 'keys');
  if (!me0 || !keys) { ({ me: me0, keys } = await welcome()); joined = true; }
  staySignedIn = await isRemembered();
  const saved = (await db.get('kv', 'settings')) || {};
  S.settings = { ...DEFAULTS, ...saved, dev: { ...DEFAULTS.dev, ...saved.dev } };
  // Version 18: posts can go up to 7 steps away. Friends of friends was the
  // furthest before, so whoever had it chosen has the furthest again.
  if (!S.settings.aud18) { if (S.settings.postAud === 'fof') S.settings.postAud = 'far'; S.settings.aud18 = true; save('settings'); }
  // Version 20: how far a post goes is a number of steps, 1 to 7.
  if (typeof S.settings.postAud !== 'number') { S.settings.postAud = posts.stepsOf(S.settings.postAud); save('settings'); }
  // A new account has no news to catch up on.
  if (joined && S.settings.newsSeen === undefined) { S.settings.newsSeen = newsLatest(); save('settings'); }
  applySettings();
  deviceLists();
  // A new account made from a friend's link uses the server that friend is on.
  if (joined && linkServer()) { S.settings.server = linkServer(); save('settings'); }
  S.me = me0;
  S.keys = keys;
  if (!S.me.inv) { S.me.inv = uid(16); save('me'); }
  await loadSigner(keys.priv);
  S.contacts = (await db.get('kv', 'contacts')) || {};
  S.convs = (await db.get('kv', 'convs')) || {};
  S.blocked = (await db.get('kv', 'blocked')) || [];
  S.drafts = (await db.get('kv', 'drafts')) || {};
  S.push = (await db.get('kv', 'push')) || null;
  guard.init(await db.get('kv', 'security'), { save: secSave, alert: secAlert });
  for (const m of await db.all('msgs')) { msgsOf(m.conv).push(m); S.index.set(m.id, m); }
  for (const k in S.msgs) S.msgs[k].sort((a, b) => a.ts - b.ts);
  for (const l of Object.values(S.msgs)) S.clock = Math.max(S.clock, l.at(-1)?.ts || 0);
  pruneStrangers();
  await posts.load(postHooks);

  $('#shell').hidden = false;
  for (const el of $$('[data-icon]')) el.insertAdjacentHTML('afterbegin', icon(el.dataset.icon));
  bind();
  if (unlockInfo) {
    const u = unlockInfo;
    unlockInfo = null;
    if (u.tries) guard.report('pw', '', { n: u.tries.n, first: u.tries.first, last: u.tries.last });
    u.weak.then(w => { if (w !== null && !!S.settings.pwWeak !== w) { S.settings.pwWeak = w; save('settings'); paint('home'); } });
  }
  wall.init(wallHooks);
  fx.setup({ on: () => S.settings.effects !== false, sounds: () => !!S.settings.sounds, repaint: () => paint('feed') });
  streak.init(streakHooks);
  ownerStart();
  camera.init(camHooks);
  hub.init(hubHooks);
  chorus.init(chorusHooks);
  encore.init(encoreHooks);
  rtc.init(callHooks);
  net.setHandler(onPacket);
  net.on('status', () => { paint('top', 'dock', 'home'); checkState(true); if (net.status === 'taken') guard.report('taken'); });
  // Someone who isn't who they say, or a connection someone got in the middle of.
  net.on('alert', (k, pid, d) => { if (S.contacts[pid] && !S.blocked.includes(pid)) guard.report(k, pid, d || {}); });
  // Wi-Fi or mobile data gone, or back: say so at once, before the server notices.
  for (const ev of ['offline', 'online']) addEventListener(ev, () => paint('top', 'dock', 'home', 'feed'));
  addEventListener('online', () => clockCheck(true));
  net.on('online', pid => { S.pres[pid] ||= 'active'; paint('dock', 'top', 'feed', 'home'); });
  net.on('offline', gone);
  net.on('ready', onReady);
  net.on('acked', onAcked);
  net.on('call', mc => rtc.incoming(mc));
  net.on('media', (pid, bytes) => rtc.mediaIn(pid, bytes));
  net.on('progress', onProgress);
  net.on('route', pid => { paint('top', 'feed', 'stage', 'home'); rtc.routeChanged(pid); });
  net.on('held', () => paint('feed'));
  net.start({ id: me0.id, pub: keys.pub, wanted, blocked: pid => S.blocked.includes(pid), trusted: pid => mayWake(pid), direct: directOk, held: devHeld, server: serverOpts });
  paint('all');
  // A new account's settings (the server from a friend's link, say) are written
  // now, not in a moment: closed right away, a page can't finish writing.
  if (joined) flushSave();
  activity();
  handleHash();
  addEventListener('hashchange', handleHash);
  registerSW();
  keepStorage();
  pushStart().catch(e => console.warn('harmonie: push', e));
  notesWatch();
  newsWatch();
  streak.start(); // the first time: the days you already posted count
  if (S.settings.restored) {
    delete S.settings.restored;
    save('settings');
    setTimeout(() => toast('Your account is back from its backup. Words and call time don’t come back with a backup: post to get more.', { ms: 9000, action: 'New post', onAction: newPost }), 1500);
  }
  clockMoved();
  clockCheck(true);
  setTimeout(streakCheck, 5000);
  setInterval(streakCheck, 60e3);
  setInterval(callMeter, 1000);
}

/* ---------- what's new ---------- */

// The list is in js/news.js. An entry for a later version waits until it is out.
const newsOut = () => NEWS.filter(n => n.v <= VERSION).sort((a, b) => b.v - a.v);
const newsLatest = () => newsOut()[0]?.v || 0;

// since: the version they had before, after an update. What came after it is new.
// What harmonie is made with, and whose words and pictures Encore and Chorus
// show: their licenses ask for this credit.
function creditsSheet() {
  const a = (u, t) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${t}</a>`;
  sheet(`<h2>Credits and licenses</h2>
    <p class="sub">harmonie’s own code, design and ringtones are original. It’s built with these, used under their licenses:</p>
    <ul class="credits">
      <li><b>${a('https://peerjs.com/', 'PeerJS')} 1.5.5</b>, connections between devices. © 2015 Michelle Bu and Eric Zhang, ${a('vendor/peerjs.LICENSE', 'MIT license')}.</li>
      <li><b>${a('https://github.com/kazuhikoarase/qrcode-generator', 'QR Code Generator')} 2.0.4</b>. © 2009 Kazuhiko Arase, MIT license. QR Code is a registered trademark of DENSO WAVE INCORPORATED.</li>
      <li><b>${a('https://rsms.me/inter/', 'Inter')}</b> © 2016 The Inter Project Authors, and <b>${a('https://github.com/Outfitio/Outfit-Fonts', 'Outfit')}</b> © 2021 The Outfit Project Authors: ${a('fonts/Inter-OFL.txt', 'SIL Open Font License 1.1')}.</li>
      <li><b>The password check’s lists</b>: common passwords from Mark Burnett (public domain) and names, via ${a('https://github.com/zxcvbn-ts/zxcvbn', 'zxcvbn-ts')} (MIT); common words from OpenSubtitles via ${a('https://opus.nlpl.eu/', 'OPUS')} (ODC-BY); and the ${a('https://www.eff.org/dice', 'EFF’s long wordlist')} (${a('https://creativecommons.org/licenses/by/4.0/', 'CC BY 4.0')}).</li>
    </ul>
    <h3>What Encore and Chorus show</h3>
    <ul class="credits">
      <li>Text from <b>Wikipedia</b> and <b>Wiktionary</b>, by their editors, under ${a('https://creativecommons.org/licenses/by-sa/4.0/', 'CC BY-SA 4.0')}. Each card and source links to its page.</li>
      <li>Pictures from <b>Wikimedia Commons</b> and photos from <b>iNaturalist</b>: each one names who made it and its license, and only free licenses are shown.</li>
      <li>Facts from <b>Wikidata</b> and research from <b>OpenAlex</b> (CC0). Posts and links from <b>Mastodon</b> and stories from <b>Hacker News</b> belong to the people who shared them, each with a link. Web results by <b>Marginalia Search</b>, under ${a('https://creativecommons.org/licenses/by-nc-sa/4.0/', 'CC BY-NC-SA 4.0')}, used without making money from them.</li>
    </ul>
    <div class="actions"><button type="button" class="btn primary" data-close>Done</button></div>`, { cls: 'creditsheet' });
}

function newsSheet(since = null) {
  const list = newsOut();
  if (!list.length) return;
  if (!(S.settings.newsSeen >= list[0].v)) { S.settings.newsSeen = list[0].v; save('settings'); }
  const fresh = since === null ? [] : list.filter(n => n.v > since).slice(0, 3);
  const top = fresh.length ? fresh : list.slice(0, 1), rest = list.filter(n => !top.includes(n));
  const entry = n => `<section class="nv"><h3>Version ${n.v}${n.date ? `<small>${esc(n.date)}</small>` : ''}</h3><ul>${(n.items || []).map(it =>
    `<li><span class="ni">${icon(it.icon || 'check')}</span><div><b>${esc(it.title || '')}</b>${it.text ? `<p>${esc(it.text)}</p>` : ''}</div></li>`).join('')}</ul></section>`;
  sheet(`<h2>What’s new</h2>
    <p class="sub">${fresh.length ? `harmonie has been updated to version ${VERSION}.` : `You’re on harmonie ${VERSION}.`}</p>
    <div class="news">${top.map(entry).join('')}
      ${rest.length ? `<details class="nold"><summary>Earlier updates</summary>${rest.map(entry).join('')}</details>` : ''}
    </div>
    <div class="actions"><button class="btn primary" data-close>Got it</button></div>`, { cls: 'newsheet' });
}

// Once after an update, when nothing else is going on: on the home screen, with
// harmonie in front, and no dialog, menu, call or ringing.
function newsWatch() {
  const seen = S.settings.newsSeen ?? newsLatest() - 1;
  if (newsLatest() <= seen) return;
  const t = setInterval(() => {
    if (document.hidden || $('#shell').hidden || S.conv || S.page || sheetOpen() || S.ring || rtc.call.conv || $('.menu')) return;
    const a = document.activeElement;
    if (a?.matches?.('input, textarea') && a.value) return;
    clearInterval(t);
    newsSheet(seen);
  }, 1500);
}

// Right after an update a browser can, for a few minutes, pair a cached page from
// the old version with this script. Fetch every file fresh and start again, once.
// After an update the browser can still hold an older copy of some files. If the
// page, its styles and this script are not all the same version, fetch them
// fresh and reload once.
async function stalePage() {
  const html = +($('meta[name="harmonie-version"]')?.content || 0);
  const css = +getComputedStyle(document.documentElement).getPropertyValue('--harmonie').trim() || 0;
  if (html === VERSION && css === VERSION) { sessionStorage.removeItem('harmonie.refreshed'); return false; }
  if (sessionStorage.getItem('harmonie.refreshed') === String(VERSION)) return false;
  sessionStorage.setItem('harmonie.refreshed', String(VERSION));
  const files = ['./', 'index.html', 'app.css', 'js/app.js', 'js/store.js', 'js/net.js', 'js/relay.js', 'js/call.js', 'js/media.js', 'js/worklet.js',
    'js/ui.js', 'js/push.js', 'js/move.js', 'js/ringtone.js', 'js/tunes.js', 'js/posts.js', 'js/wall.js', 'js/news.js', 'js/effects.js', 'js/camera.js', 'js/hub.js', 'js/chorus.js', 'js/encore.js', 'js/guard.js', 'js/pwcheck.js',
    'js/pages.js', 'js/streak.js', 'js/owner.js', 'js/credits.js'];
  await Promise.all(files.map(f => fetch(f, { cache: 'reload' }).catch(() => {})));
  location.reload();
  return true;
}

let staySignedIn = false;
const PW_MIN = 8;
// Enter in a field moves on to the next one while that one is still empty.
function nextOnEnter(input, next) {
  input.addEventListener('keydown', e => {
    const n = next();
    if (e.key !== 'Enter' || e.isComposing || !n || n.value || !input.value.trim()) return;
    e.preventDefault();
    n.focus();
  });
}
function pwProblem(pw, pw2) {
  if (pw.length < PW_MIN) return `Use at least ${PW_MIN} characters.`;
  if (pw !== pw2) return 'The two passwords are not the same.';
  return '';
}
// Under a new password: how long it would hold on a stolen phone, and a
// suggestion. Returns check(): a reason it can't be used, or ''.
function pwGuide(pw, pw2, extra = () => []) {
  let m = pw2.nextElementSibling?.classList.contains('pwm') ? pw2.nextElementSibling : null;
  if (!m) {
    m = document.createElement('div');
    m.className = 'pwm';
    m.setAttribute('aria-live', 'polite');
    pw2.after(m);
  }
  const draw = () => {
    const v = pw.value;
    if (!v || v.length < PW_MIN) { m.hidden = !!v; m.innerHTML = v ? '' : `<p class="pwm-h">Three or four random words make a strong password that’s easy to remember. <button type="button" class="link" data-pwsuggest>Suggest one</button></p>`; m.dataset.l = ''; return; }
    const r = pwc.check(v, extra());
    m.hidden = false;
    m.dataset.l = r.level;
    m.innerHTML = `<span class="pwm-bar" aria-hidden="true"><i></i><i></i><i></i><i></i></span><p class="pwm-t">${esc(r.text)}</p>${r.hint ? `<p class="pwm-h">${esc(r.hint)} <button type="button" class="link" data-pwsuggest>Suggest one</button></p>` : ''}`;
  };
  // The word lists (75 kB) load once a password is being chosen, not with the screen.
  const want = () => { if (!pwc.ready()) pwc.load().then(draw); };
  let t = 0;
  pw.addEventListener('focus', want);
  pw2.addEventListener('focus', want);
  pw.addEventListener('input', () => { want(); clearTimeout(t); t = setTimeout(draw, 120); });
  m.addEventListener('click', async e => {
    if (!e.target.closest('[data-pwsuggest]')) return;
    await pwc.load();
    const phrase = pwc.suggest();
    if (!phrase) return;
    pw.value = pw2.value = phrase;
    pw.type = pw2.type = 'text';
    draw();
    m.insertAdjacentHTML('beforeend', '<p class="pwm-h"><b>Write it down</b> or keep it in your password manager: it can’t be recovered.</p>');
  });
  if (document.activeElement === pw || document.activeElement === pw2) want();
  draw();
  return async () => {
    await Promise.race([pwc.load(), sleep(4000)]);
    const r = pwc.check(pw.value, extra());
    return r.block ? `${r.text} ${r.hint}` : '';
  };
}

function showErr(el, text) {
  el.textContent = text;
  el.hidden = !text;
  if (text) { el.closest('form').classList.remove('shake'); void el.offsetWidth; el.closest('form').classList.add('shake'); }
}

function welcome() {
  return new Promise(resolve => {
    const w = $('#welcome'), nameIn = $('#helloName'), pwIn = $('#helloPw'), pw2In = $('#helloPw2');
    // Already unlocked means set-up was interrupted after the password was chosen.
    const needPw = !isUnlocked();
    for (const el of $$('.pw-only', w)) el.hidden = !needPw;
    pwIn.required = pw2In.required = needPw;
    nameIn.enterKeyHint = needPw ? 'next' : 'go';
    w.hidden = false;
    nextOnEnter(nameIn, () => needPw && pwIn);
    nextOnEnter(pwIn, () => pw2In);
    const pwBad = needPw ? pwGuide(pwIn, pw2In, () => [nameIn.value]) : async () => '';
    let color = COLORS[Math.floor(Math.random() * 9)], photo = '';
    const face = () => {
      $('#helloAv').innerHTML = `<button type="button" class="avpick" aria-label="${photo ? 'Change your photo' : 'Add a photo'}" title="${photo ? 'Change your photo' : 'Add a photo'}">${avatar({ name: nameIn.value.trim() || '?', color, avatar: photo }, 92)}<span class="cam">${icon('camera')}</span></button>`;
    };
    $('#helloAv').addEventListener('click', () => pickPhoto(url => { photo = url; face(); }));
    const draw = () => {
      face();
      $('#helloColors').innerHTML = COLORS.slice(0, 9).map(c =>
        `<button type="button" role="radio" aria-checked="${c === color}" aria-label="Colour" style="--c:${c}" data-c="${c}"></button>`).join('');
    };
    draw();
    const gated = gate(w);
    if (linkFriend()) {
      const who = nameHint(linkParams()) || 'A friend';
      $('#hello .lede').textContent = linkKey(linkParams())
        ? `${who} invited you. Set up harmonie and you are friends straight away.`
        : `${who} invited you. Set up harmonie to send them a friend request.`;
      // On iPhone a scanned code opens Safari, which keeps its own separate harmonie.
      if (iosBrowser() && !gated) {
        const link = location.href;
        const tip = document.createElement('div');
        tip.className = 'tip';
        tip.innerHTML = `<p>Already use harmonie from your Home Screen? This is Safari, which keeps a separate copy. Copy this link, open harmonie from your Home Screen, and paste it under <b>Add friends</b>.</p><button type="button" class="btn sm">${icon('copy')}Copy link</button>`;
        tip.querySelector('button').addEventListener('click', () => copy(link, 'Link copied. Now open harmonie from your Home Screen.'));
        $('#hello .lede').after(tip);
      }
    }
    if (!needPw) $('#helloNote').textContent = 'No account, and no server keeping your chats: everything stays on this device.';
    if (linkParams().has('moved')) $('#hello .lede').textContent = 'Your account moved to your other device. To use it here again, sign in.';
    if (needPw) signInForm(resolve);
    else $('#hello .alt').hidden = true;
    nameIn.addEventListener('input', () => {
      face();
      $('#helloUser').value = nameIn.value.trim();
    });
    $('#helloColors').addEventListener('click', e => {
      const b = e.target.closest('[data-c]');
      if (b) { color = b.dataset.c; draw(); }
    });
    $('#hello').addEventListener('submit', async e => {
      e.preventDefault();
      const name = nameIn.value.trim().slice(0, 40);
      if (!name) { nameIn.focus(); return; }
      if (needPw) {
        const bad = pwProblem(pwIn.value, pw2In.value) || await pwBad();
        showErr($('#helloErr'), bad);
        if (bad) { (pwIn.value.length < PW_MIN || pwIn.value === pw2In.value ? pwIn : pw2In).focus(); return; }
      }
      $('#helloGo').disabled = true;
      $('#helloGo').textContent = 'Setting up…';
      if (needPw) {
        const vault = await makeVault(pwIn.value, { name, color });
        await db.put('kv', vault, 'vault');
        if ($('#helloStay').checked) await remember();
      }
      pwIn.value = pw2In.value = '';
      const keys = await makeKeys();
      const me0 = { id: await idFromPub(keys.pub), name, color, status: '', avatar: photo, v: now(), inv: uid(16) };
      await db.put('kv', keys, 'keys');
      await db.put('kv', me0, 'me');
      w.hidden = true;
      resolve({ me: me0, keys });
    });
    // Unless they already went to a field.
    setTimeout(() => { if (!document.activeElement || document.activeElement === document.body) nameIn.focus(); }, 60);
  });
}

// Before an account is made where it would be stuck: in an iPhone's browser (its
// Home Screen keeps a separate harmonie, the only one that can notify), or in
// another app's own browser. Until they choose to stay.
function gate(w) {
  try { if (localStorage.getItem('harmonie.here')) return false; } catch {}
  const app = inAppBrowser();
  if (!app && !iosBrowser()) return false;
  const q = linkParams(), friend = linkFriend(q), sc = move.cleanCode(q.get('signin') || '');
  const android = /Android/.test(navigator.userAgent), br = browserName();
  const el = document.createElement('div');
  el.className = 'hello gate';
  el.innerHTML = `<div class="logo big">harmonie<i>.</i></div>` + (app ? `
    <h1 class="auth-t">Open harmonie in your browser</h1>
    <p class="lede">This is ${esc(app)}’s own browser. harmonie set up here would stay inside ${esc(app)}, apart from ${android ? 'Chrome' : 'Safari'} and your Home Screen.</p>
    <ol class="steps">
      <li><span>Tap <b>${android ? '⋮' : '⋯'}</b> (in a top or bottom corner) and choose <b>Open in browser</b>${android ? '' : ' or <b>Open in Safari</b>'}.</span></li>
      <li><span>Or copy the link, and paste it in ${android ? 'Chrome' : 'Safari'}.</span></li>
    </ol>
    <button type="button" class="btn primary wide" data-g="copy">${icon('copy')}Copy link</button>
    <button type="button" class="link" data-g="here">Use harmonie here anyway</button>` : `
    <h1 class="auth-t">First, add harmonie to your Home Screen</h1>
    <p class="lede">On ${phoneName()}, harmonie on the Home Screen keeps its own account, apart from ${br}’s. Only there can it notify you of messages and calls.</p>
    <ol class="steps">
      <li><span>Tap <b>Share</b> <span class="sh">${icon('share')}</span>. Don’t see it? Tap <b>⋯</b> first.</span></li>
      <li><span>Choose <b>Add to Home Screen</b>. You may need to scroll down to it.</span></li>
      <li><span>Open harmonie from your Home Screen${sc ? ', choose <b>Sign in</b>, and type this code there:' : friend ? ', set it up, and paste your invite under <b>Add friends</b>.' : ' and set it up there.'}</span></li>
    </ol>
    ${sc ? `<p class="movecode">${move.fmtCode(sc)}</p>` : ''}
    ${friend && !sc ? `<button type="button" class="btn primary wide" data-g="copy">${icon('copy')}Copy your invite first</button>` : ''}
    <button type="button" class="link" data-g="here">Use harmonie in ${esc(br)} instead</button>`);
  el.addEventListener('click', e => {
    const x = e.target.closest('[data-g]')?.dataset.g;
    if (x === 'copy') copy(location.href, app ? `Link copied. Paste it in ${android ? 'Chrome' : 'Safari'}.` : 'Invite copied. Now add harmonie to your Home Screen.');
    if (x !== 'here') return;
    try { localStorage.setItem('harmonie.here', '1'); } catch {}
    el.remove();
    w.classList.remove('gated');
  });
  w.prepend(el);
  w.classList.add('gated');
  return true;
}

// Signing in on this device: your account comes from your other device (with
// the code it shows) or from a backup file. See js/move.js.
function signInForm(done) {
  const f = $('#signin'), err = $('#siErr'), code = $('#siCode'), pw = $('#siPw'), pw2 = $('#siPw2'), go = $('#siGo');
  let file = null, busy = false;
  const q = linkParams(), srv = parseServer(q.get('srv') || '');
  // A code from a QR code: the connection server your other device uses comes along.
  const server = () => ({ ...serverOpts(), ...(srv ? { host: srv.host, port: srv.port, path: srv.path, secure: srv.secure, key: 'peerjs' } : {}) });
  const step = t => { $('#siStep').textContent = t; $('#siStep').hidden = !t; };
  const mode = fl => {
    file = fl;
    f.querySelector('.si-code').hidden = !!fl;
    f.querySelector('.si-file').hidden = !fl;
    $('#siFileName').textContent = fl ? `Backup${fl.name ? ': ' + fl.name : ''}` : '';
    $('#siPwLabel').textContent = fl ? 'The password you used on that device' : 'Choose a password for this device';
    pw2.hidden = !!fl;
    pw.autocomplete = fl ? 'current-password' : 'new-password';
    pw.placeholder = fl ? 'Password' : `At least ${PW_MIN} characters`;
    pw.type = 'password';
    guide?.();
    $('#siFileBtn').hidden = !!fl;
    showErr(err, '');
  };
  const show = on => {
    $('#hello').hidden = on;
    f.hidden = !on;
    // Unless you're already typing in it (or your password manager is).
    if (on) setTimeout(() => { if (!f.contains(document.activeElement)) (file || move.codeOk(move.cleanCode(code.value)) ? pw : code).focus(); }, 60);
  };
  $('#helloSignIn').addEventListener('click', () => show(true));
  $('#siBack').addEventListener('click', () => { if (!busy) show(false); });
  $('#siUseCode').addEventListener('click', () => mode(null));
  // Typed in groups of four; a pasted link works too.
  code.addEventListener('input', () => {
    const m = /signin=([a-z2-7]{16})/i.exec(code.value);
    const c = m ? m[1].toLowerCase() : move.cleanCode(code.value).slice(0, 16);
    if (code.value !== move.fmtCode(c)) code.value = move.fmtCode(c);
  });
  nextOnEnter(code, () => pw);
  nextOnEnter(pw, () => (pw2.hidden ? null : pw2));
  const pwBad = pwGuide(pw, pw2);
  const guide = () => { const m = pw2.nextElementSibling; if (m?.classList.contains('pwm')) m.style.display = file ? 'none' : ''; };
  $('#siFile').addEventListener('change', async () => {
    const fl = $('#siFile').files[0];
    $('#siFile').value = '';
    if (!fl) return;
    if (!(await move.backupHead(fl))) { showErr(err, 'That isn’t a harmonie backup file.'); return; }
    mode(fl);
    pw.focus();
  });
  f.addEventListener('submit', async e => {
    e.preventDefault();
    if (busy) return;
    const c = move.cleanCode(code.value);
    const bad = file ? (pw.value ? '' : 'Enter the password.')
      : !move.codeOk(c) ? 'Type the code your other device shows: 16 letters and digits.' : pwProblem(pw.value, pw2.value) || await pwBad();
    showErr(err, bad);
    if (bad) return;
    busy = true;
    go.disabled = true;
    for (const el of [code, pw, pw2]) el.readOnly = true;
    let account = null, ok = null;
    try {
      if (file) {
        step('Opening the backup…');
        account = await move.restore(file, pw.value);
        if (!account) throw new Error('password');
      } else {
        step('Looking for your other device…');
        const t = await move.take(c, server(), (s, p, viaServer) => step(
          s === 'find' ? 'Looking for your other device…'
            : s === 'ask' ? 'Found it. On your other device, press Move my account.'
              : `Bringing your account over… ${Math.round(p * 100)}%${viaServer ? ' (through the server, which can take a minute)' : ''}`), move.deviceName());
        account = t.account;
        ok = t.ok;
      }
      step('Signing in…');
      const me0 = account.kv.me;
      const vault = await makeVault(pw.value, { name: me0.name, color: me0.color });
      await db.put('kv', vault, 'vault');
      if ($('#siStay').checked) await remember();
      const kv = await move.unpack(account, { backup: !!file });
      await ok?.(); // your other device signs out once it hears the account arrived
      pw.value = pw2.value = '';
      $('#welcome').hidden = true;
      done({ me: kv.me, keys: kv.keys });
    } catch (e) {
      step('');
      showErr(err, {
        password: 'That password doesn’t open this backup.',
        reach: 'Your other device didn’t answer. Keep harmonie open there, showing the code, with its screen on, and try again. If it still doesn’t answer, close harmonie on it and open it again to update it.',
        'peer-unavailable': 'Couldn’t find your other device. Check the code, and that your other device still shows it.',
        slow: 'Your other device stopped before the end. Keep harmonie open on both devices, with their screens on, and try again.',
        no: 'Your other device said no.',
        server: 'Couldn’t reach the connection server. Check your internet connection and try again.',
        bad: file ? 'This backup can’t be read. It may be damaged.' : 'Your account didn’t come over in one piece. Try again.',
      }[e.message] || 'That didn’t work. Try again, or use a backup file.');
    } finally {
      busy = false;
      go.disabled = false;
      for (const el of [code, pw, pw2]) el.readOnly = false;
    }
  });
  // On one phone the code can't work: only one of two harmonies runs at a time.
  const same = $('#siSame');
  if (iOS() || /Android/.test(navigator.userAgent)) {
    const home = iOS() && standalone();
    same.querySelector('summary').textContent = home ? `Is your account in ${browserName() === 'your browser' ? 'Safari' : browserName()} on this ${phoneName()}?` : 'Is your account on this same phone?';
    same.querySelector('div').innerHTML = `<p>The code needs harmonie running in two places at once, which one phone doesn’t allow. Use a backup file instead:</p>
      <ol class="steps">
        <li><span>${home ? 'In Safari, open harmonie' : 'Open harmonie where your account is'} and go to <b>Settings › Privacy › Save a backup</b>.</span></li>
        <li><span>Come back here, tap <b>Use a backup file instead</b>, and choose that file.</span></li>
      </ol>`;
    same.open = home;
    same.hidden = false;
  }
  // Opened from the QR code your other device shows.
  const sc = move.cleanCode(q.get('signin') || '');
  if (move.codeOk(sc)) { code.value = move.fmtCode(sc); show(true); }
}

// The sign-in screen. mode 'in': unlock with the password. mode 'set': choose one
// (for harmonie set up before passwords existed).
function authScreen(mode, hint, onSubmit) {
  return new Promise(resolve => {
    const a = $('#auth'), form = $('#authForm'), pw = $('#authPw'), pw2 = $('#authPw2'), go = $('#authGo');
    const setting = mode === 'set', first = hint?.name ? firstName(hint.name) : '';
    $('#authAv').innerHTML = avatar({ name: hint?.name || '?', color: hint?.color || '#8a8f98' }, 84);
    $('#authTitle').textContent = setting ? 'Protect harmonie with a password' : `Welcome back${first ? ', ' + first : ''}`;
    $('#authSub').textContent = setting
      ? 'Your password locks harmonie and encrypts everything it keeps on this device. It can’t be recovered, so keep it somewhere safe.'
      : 'Enter your password to unlock harmonie on this device.';
    $('#authUser').value = hint?.name || '';
    pw.autocomplete = setting ? 'new-password' : 'current-password';
    pw.placeholder = setting ? `New password (at least ${PW_MIN} characters)` : 'Password';
    pw2.hidden = !setting;
    pw2.required = setting;
    $('#authForgot').hidden = setting;
    go.textContent = setting ? 'Protect harmonie' : 'Sign in';
    a.hidden = false;
    if (setting) nextOnEnter(pw, () => pw2);
    const pwBad = setting ? pwGuide(pw, pw2, () => [hint?.name || '']) : async () => '';
    setTimeout(() => { if (!form.contains(document.activeElement)) pw.focus(); }, 60);
    $('#authForgot').onclick = forgotSheet;
    form.onsubmit = async e => {
      e.preventDefault();
      const wait = setting ? 0 : guard.waitBefore();
      const bad = setting ? pwProblem(pw.value, pw2.value) || await pwBad() : !pw.value ? 'Enter your password.'
        : wait ? `Too many wrong passwords. Try again in ${Math.ceil(wait / 1000)} seconds.` : '';
      showErr($('#authErr'), bad);
      if (bad) return;
      go.disabled = true;
      go.textContent = setting ? 'Encrypting…' : 'Unlocking…';
      const ok = await onSubmit(pw.value);
      go.disabled = false;
      go.textContent = setting ? 'Protect harmonie' : 'Sign in';
      if (!ok) {
        const n = setting ? 0 : guard.wrongPassword();
        showErr($('#authErr'), `That password is not right.${n >= 3 ? ` That’s ${n} wrong tries.` : ''}`);
        pw.select();
        return;
      }
      // Wrong tries before this one, and how strong the password is, for after start-up.
      if (!setting) { const pwv = pw.value, nm = hint?.name || ''; unlockInfo = { tries: guard.takeTries(), weak: pwc.load().then(() => pwc.check(pwv, [nm]).level <= 1).catch(() => null) }; }
      if ($('#authStay').checked) await remember();
      pw.value = pw2.value = '';
      a.hidden = true;
      resolve();
    };
  });
}

let unlockInfo = null;
const signIn = vault => authScreen('in', vault.hint, pw => openVault(vault, pw));

async function protect(me0) {
  await authScreen('set', me0, async pw => {
    const vault = await makeVault(pw, { name: me0.name, color: me0.color });
    vault.sealed = false; // the header goes first, so an interrupted switch can resume
    await db.put('kv', vault, 'vault');
    await finishSealing(vault);
    return true;
  });
}

// Encrypt everything that was stored before the password existed.
async function finishSealing(vault) {
  await sealAll();
  try {
    const old = JSON.parse(localStorage.getItem('harmonie.drafts') || 'null');
    if (old) await db.put('kv', old, 'drafts');
    localStorage.removeItem('harmonie.drafts');
  } catch {}
  vault.sealed = true;
  await db.put('kv', vault, 'vault');
}

function forgotSheet() {
  const el = sheet(`<h2>Forgot your password?</h2>
    <p class="sub">It can’t be recovered. Your password is the only key to what harmonie keeps on this device, and it never leaves it.</p>
    <p class="sub">You can erase harmonie here and start again. You get a new identity, so your friends have to add you again, and your old messages are gone from this device.</p>
    <div class="actions"><button class="btn" data-close autofocus>Keep trying</button><button class="btn danger-fill" data-x="erase">Erase and start again</button></div>`);
  let armed = false;
  el.addEventListener('click', async e => {
    if (!e.target.closest('[data-x="erase"]')) return;
    if (!armed) { armed = true; e.target.closest('button').textContent = 'Tap again to erase'; return; }
    await push.forget();
    await db.wipe();
    try { localStorage.removeItem('harmonie.drafts'); } catch {}
    location.reload();
  });
}

// Anyone who knows your ID can connect and ask to be friends, under as many
// made-up accounts as they like, each with a picture: people you don't know
// are forgotten, and only the newest REQ_MAX requests wait for you.
const REQ_MAX = 50;
function pruneStrangers(keep) {
  const inGroups = new Set();
  for (const cv of Object.values(S.convs)) if (cv.kind === 'group') cv.members.forEach(p => inGroups.add(p));
  const kept = id => id === keep || inGroups.has(id) || !!S.convs[dmId(id)] || S.blocked.includes(id);
  for (const [id, c] of Object.entries(S.contacts)) {
    if (!c.friend && !c.they && !c.nick && !kept(id)) delete S.contacts[id];
  }
  Object.values(S.contacts).filter(c => c.they && !c.friend && !c.nick && !kept(c.id))
    .sort((a, b) => (b.reqAt || 0) - (a.reqAt || 0)).slice(REQ_MAX).forEach(c => delete S.contacts[c.id]);
}
// More than ten requests in ten minutes from people you don't know: a flood,
// not friends. One alert says so, and the requests come in quietly.
const asks = [];
let askSound = 0;
// Your link makes friends at once. If it got out (posted somewhere), anyone
// who found it could be your friend: so after five people in ten minutes, or
// fifteen in a day, the next ones are asked like any friend request, and
// you're told. A new link starts the count again.
let linkHeldN = 0;
function linkBusy() {
  const t = now(), uses = (S.me.invUses || []).filter(x => t - x < 864e5);
  const busy = uses.filter(x => t - x < 600000).length >= 5 || uses.length >= 15;
  if (!busy) uses.push(t);
  S.me.invUses = uses;
  save('me');
  if (busy && (++linkHeldN === 1 || linkHeldN % 25 === 0)) guard.report('linkflood', '', {});
  return busy;
}
function askFlood() {
  const t = now();
  asks.push(t);
  while (asks.length && t - asks[0] > 600000) asks.shift();
  if (asks.length <= 10) return false;
  if (asks.length === 11 || asks.length % 25 === 0) guard.report('flood', '', { what: 'requests' });
  return true;
}

/* ---------- links ---------- */

const linkParams = () => new URLSearchParams(location.hash.slice(1));
const nameHint = q => (q.get('n') || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 40);
// Safari on an iPhone or iPad, rather than harmonie opened from the Home Screen.
const iosBrowser = () => (/iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1))
  && !navigator.standalone && !matchMedia('(display-mode: standalone)').matches;
const iPad = () => /iPad/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const iOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || iPad();
const standalone = () => !!navigator.standalone || matchMedia('(display-mode: standalone)').matches;
const phoneName = () => (iPad() ? 'iPad' : 'iPhone');
const browserName = () => {
  const ua = navigator.userAgent;
  return /SamsungBrowser\//.test(ua) ? 'Samsung Internet' : /EdgA?\/|EdgiOS|Edg\//.test(ua) ? 'Edge' : /OPR\/|OPT\/|Opera/.test(ua) ? 'Opera'
    : 'brave' in navigator ? 'Brave' : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /FxiOS|Firefox/.test(ua) ? 'Firefox'
    : iOS() || (/Safari\//.test(ua) && /Version\//.test(ua) && !/Android/.test(ua)) ? 'Safari' : 'your browser';
};
const isAndroid = () => /Android/.test(navigator.userAgent);
// Another app's own browser (Instagram, Facebook, Snapchat, TikTok…) keeps its
// own harmonie, apart from the phone's browser and Home Screen. Its name, or ''.
function inAppBrowser() {
  const ua = navigator.userAgent;
  for (const [re, name] of [[/Instagram/, 'Instagram'], [/Messenger/, 'Messenger'], [/FBAN|FBAV|FB_IAB|FBIOS/, 'Facebook'], [/Snapchat/, 'Snapchat'],
    [/musical_ly|BytedanceWebview|TikTok/i, 'TikTok'], [/LinkedInApp/, 'LinkedIn'], [/MicroMessenger/, 'WeChat'], [/\bLine\//, 'LINE'], [/Pinterest/, 'Pinterest'], [/KAKAOTALK/, 'KakaoTalk']]) {
    if (re.test(ua)) return name;
  }
  if (/Android/.test(ua) && /; wv\)/.test(ua)) return 'this app';
  if (/iPhone|iPad|iPod/.test(ua) && !/Safari\//.test(ua) && !standalone()) return 'this app';
  return '';
}
function linkFriend(q = linkParams()) { const id = q.get('add'); return ID_RE.test(id || '') ? id : null; }
function serverUrl() {
  const s = S.settings.server;
  return s?.host ? `${s.secure === false ? 'http' : 'https'}://${s.host}${s.port ? ':' + s.port : ''}${s.path || '/'}` : '';
}
function parseServer(u) {
  try {
    const x = new URL(u);
    if (!/^https?:$/.test(x.protocol)) return null;
    return { host: x.hostname, port: +x.port || (x.protocol === 'https:' ? 443 : 80), path: x.pathname || '/', secure: x.protocol === 'https:' };
  } catch { return null; }
}
// Your link carries a private invite key: whoever opens it becomes your friend
// without you having to accept. Resetting the key turns old links back into requests.
function myLink() {
  const srv = serverUrl();
  const n = encodeURIComponent(S.me.name.slice(0, 40));
  return `${location.origin}${location.pathname}#add=${me()}&n=${n}&k=${S.me.inv}${srv ? '&srv=' + encodeURIComponent(srv) : ''}`;
}
const linkKey = q => (/^[a-z2-7]{8,40}$/.test(q.get('k') || '') ? q.get('k') : '');
// A link can carry the connection server its sender uses.
function linkServer(q = linkParams()) {
  const srv = q.get('srv'), s = srv ? parseServer(srv) : null;
  return s && serverUrl() !== srv ? s : null;
}

// What a link asks for: a friend, a server, a chat or a call to open. Anyone can
// make a link and get you to open it, so nothing happens without asking, except
// for a new account made from a friend's link: setting it up was the yes.
let joined = false;
async function handleHash() {
  if (!location.hash) return;
  const q = linkParams(), fresh = joined;
  joined = false;
  history.replaceState(null, '', location.pathname + location.search);
  const srv = linkServer(q);
  if (srv && await ask(`<h2>Use another connection server?</h2>
      <p class="sub">This link asks harmonie to go through the connection server at <b>${esc(srv.host)}</b>. Switch only if you trust whoever sent it: a server can’t read your messages, but it sees when you’re online and who you connect to.</p>
      <div class="actions"><button class="btn" data-close>Keep mine</button><button class="btn primary" data-x="srvok">Switch</button></div>`, 'srvok')) {
    S.settings.server = srv;
    save('settings');
    net.boot();
  }
  const id = linkFriend(q);
  if (id) await friendFromLink(id, nameHint(q), linkKey(q), fresh);
  const open = q.get('open'), act = q.get('act') || '';
  if (open) fromNote({ open, act: act === 'answer' && !(await push.takeTicket(q.get('t'), open, act)) ? '' : act });
}

async function friendFromLink(id, hint, key, fresh) {
  if (id === me() || !ID_RE.test(id)) return addFriend(id);
  const c = S.contacts[id], who = hint || (c && dn(c)) || '';
  if (mutual(id)) { toast(`You and ${dn(c) || 'they'} are already friends`, { key: 'fr:' + id }); openFriend(id); return; }
  // Someone you already asked to be friends: their link only finishes what you started.
  const asked = c?.friend && !S.blocked.includes(id);
  if (!fresh && !asked && !(await ask(`<h2>Add ${who ? esc(who) : 'a new friend'}?</h2>
      <p class="sub">${who ? 'The name comes from the link, so make sure you know who sent it.' : 'Make sure you know who sent this link.'} Friends can message and call you, and see when you’re online.${S.blocked.includes(id) ? ' <b>You blocked this person:</b> adding them unblocks them.' : ''}</p>
      <div class="actions"><button class="btn" data-close>Not now</button><button class="btn primary" data-x="addlink">Add friend</button></div>`, 'addlink'))) return;
  addFriend(id, hint, key);
}

// A question in a sheet: true if its button `yes` is pressed.
function ask(html, yes) {
  return new Promise(res => {
    let ok = false;
    const el = sheet(html, { cls: 'confirm', onClose: () => res(ok) });
    el.querySelector(`[data-x="${yes}"]`).addEventListener('click', () => { ok = true; closeSheet(); });
  });
}

/* ---------- network glue ---------- */

function wanted() {
  const out = new Set();
  for (const c of Object.values(S.contacts)) if (c.friend) out.add(c.id);
  for (const cv of Object.values(S.convs)) if (cv.kind === 'group' && !cv.left) for (const p of cv.members) out.add(p);
  out.delete(me());
  for (const b of S.blocked) out.delete(b);
  return [...out];
}

// Public STUN servers tell a device its address as the internet sees it. The
// relay (TURN) servers PeerJS used to offer stopped working in 2026, so a relay
// for calls only comes from Settings; messages and calls fall back to the
// server route.
const STUN = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }, { urls: 'stun:stun.cloudflare.com:3478' }];
function serverOpts() {
  const o = {}, s = S.settings.server, t = S.settings.turn;
  if (s?.host) Object.assign(o, { host: s.host, port: s.port || 443, path: s.path || '/', secure: s.secure !== false, key: 'peerjs' });
  const ice = [...STUN];
  if (t?.urls) ice.push({ urls: t.urls.split(/[\s,]+/).filter(Boolean), username: t.username || undefined, credential: t.credential || undefined });
  o.config = { iceServers: ice, sdpSemantics: 'unified-plan' };
  return o;
}

const profile = () => ({ name: S.me.name, color: S.me.color, avatar: S.me.avatar, status: S.me.status, v: S.me.v, app: VERSION });
const coMember = pid => Object.values(S.convs).some(cv => cv.kind === 'group' && !cv.left && cv.members.includes(pid));
// Who sees your profile and presence: friends, people you asked, and your groups.
const shares = pid => !S.blocked.includes(pid) && (!!S.contacts[pid]?.friend || coMember(pid));
function introduce(pid) {
  net.send(pid, { t: 'prof', p: profile() });
  net.send(pid, { t: 'pres', s: myState, d: DEVICE });
}

function onReady(pid, pub) {
  if (S.blocked.includes(pid)) { net.hangUp(pid); return; }
  if (!S.contacts[pid]) {
    S.contacts[pid] = newContact(pid);
    if (Object.keys(S.contacts).length > 300) pruneStrangers(pid);
  }
  const c = S.contacts[pid];
  c.pub = pub;
  save('contacts');
  // Which device is their account on? A friend's new session waits for the
  // answer when harmonie knows their devices: until then nothing goes to it.
  const d = dev.get(pid), n = uid(16);
  clearTimeout(d?.t);
  if (d?.st !== 'ok' && c.dks?.length && devCheck(pid)) {
    dev.set(pid, { st: 'wait', n, buf: [], t: setTimeout(() => noProof(pid), 12000) });
    net.send(pid, { t: 'dkq', n });
    return;
  }
  dev.set(pid, { ...d, st: 'ok', n, t: 0 });
  net.send(pid, { t: 'dkq', n });
  ready2(pid);
}

function ready2(pid) {
  const c = S.contacts[pid];
  if (!c || !net.isOnline(pid)) return;
  // Your name, photo, status and whether you're looking go only to people you
  // chose: not to a stranger who knows your ID and sends a request.
  if (shares(pid)) introduce(pid);
  net.send(pid, relPkt(c));
  if (c.ask) { delete c.ask; save('contacts'); }
  net.send(pid, pushPktFor(pid));
  for (const cv of Object.values(S.convs)) {
    if (cv.left || !cv.members.includes(pid)) continue;
    if (S.settings.receipts && cv.read?.[me()]) net.send(pid, { t: 'read', conv: cv.id, ts: cv.read[me()] });
    if (rtc.call.conv === cv.id) net.send(pid, callPkt(cv.id, true));
  }
  net.flush(pid);
  // The owner's latest word on unlimited, each time: so a friend who restored
  // an old backup can't bring back unlimited that was taken back (and gets it
  // back if it still stands).
  const gv = S.settings.gifts?.[pid];
  if (gv?.sig && gv.to === pid) net.send(pid, { t: 'gift', ...gv });
  posts.connected(pid);
  const ans = S.answer?.conv;
  if (ans && S.convs[ans]?.kind === 'dm' && others(S.convs[ans])[0] === pid) {
    setTimeout(() => { if (S.answer?.conv === ans && !callActive(ans)) { answered(); toast('The call has ended'); } }, 5000);
  }
  paint('dock', 'top', 'feed', 'banner', 'home');
}

function gone(pid) {
  const c = S.contacts[pid];
  if (c) { c.seen = now(); save('contacts'); }
  clearTimeout(dev.get(pid)?.t);
  dev.delete(pid);
  posts.disconnected(pid);
  delete S.pres[pid];
  for (const cid of Object.keys(S.calls)) dropFromCall(cid, pid);
  for (const m of Object.values(S.typing)) m.delete(pid);
  paint('dock', 'top', 'banner', 'stage', 'typing', 'feed', 'home');
}

/* ---------- the devices your friends' accounts are on ----------
   Each device has its own key that never leaves it (store.js). Friends'
   harmonie keeps which devices your account is on; a new session is let in
   when its device proves it is one of them, or carries the word of one of them
   (moving with a code does that). Any other device, like one with a copy of
   your account from a stolen backup and its password, gets nothing until the
   friend says it's really you, and your own device hears that it happened. */

const dev = new Map(); // pid -> { st: 'wait' | 'ok' | 'held', n, buf, t, pub }
const devHeld = pid => { const st = dev.get(pid)?.st; return st === 'wait' || st === 'held'; };
// Only friends and your groups: there's nothing to keep from anyone else.
const devCheck = pid => mayWake(pid);
async function deviceProof(pid, n) {
  const k = await deviceKey();
  net.send(pid, { t: 'dk', n, pub: k.pub, s: await deviceSign(`harmonie-dk/1|${n}|${me()}|${pid}`), h: (await db.get('kv', 'dkchain')) || [] });
}
// The device a chain of moves leads to from one you know: the one it starts at, or null.
async function chainFrom(pid, pins, chain, pub) {
  if (!Array.isArray(chain)) return null;
  let cur = null, start = null;
  for (const x of chain.slice(-8)) {
    if (!x || typeof x.f !== 'string' || typeof x.t !== 'string' || typeof x.s !== 'string' || !Number.isSafeInteger(x.at)) return null;
    if (cur === null) { if (!pins.includes(x.f)) continue; start = cur = x.f; }
    if (x.f !== cur || !(await verify(x.f, `harmonie-dk/1|move|${pid}|${x.t}|${x.at}`, x.s))) return null;
    cur = x.t;
  }
  return cur === pub ? start : null;
}
async function gotDevice(pid, d) {
  const st = dev.get(pid), c = S.contacts[pid];
  if (!st || !st.n || d.n !== st.n || typeof d.pub !== 'string' || !/^[\w-]{87}$/.test(d.pub) || typeof d.s !== 'string') return;
  if (!(await verify(d.pub, `harmonie-dk/1|${d.n}|${pid}|${me()}`, d.s)) || dev.get(pid) !== st) return;
  st.n = null; // one answer to each question
  st.seenPub = d.pub;
  const pins = c.dks || [];
  if (!devCheck(pid)) return devOk(pid, d.pub);
  if (!pins.length || pins.includes(d.pub)) {
    if (!pins.length) { c.dks = [d.pub]; save('contacts'); }
    return devOk(pid, d.pub);
  }
  const from = await chainFrom(pid, pins, d.h, d.pub);
  if (from) {
    // Moved: the old device signed out, so it's let go.
    c.dks = [...pins.filter(x => x !== from), d.pub].slice(-6);
    save('contacts');
    guard.report('moved', pid);
    return devOk(pid, d.pub);
  }
  devUnknown(pid, d.pub);
}
// Friends since this session began: the device it proved is the one to know.
function pinNow(pid) {
  const c = S.contacts[pid], st = dev.get(pid);
  if (!c || c.dks?.length || st?.st !== 'ok' || !st.seenPub || !devCheck(pid)) return;
  c.dks = [st.seenPub];
  save('contacts');
}
function devOk(pid, pub) {
  const st = dev.get(pid), c = S.contacts[pid];
  if (!st || !c) return;
  clearTimeout(st.t);
  const was = st.st, buf = st.buf || [];
  Object.assign(st, { st: 'ok', pub, buf: [], t: 0 });
  if (c.dkNew) { delete c.dkNew; save('contacts'); }
  // Tell the device you know about other devices that used the account while it was away.
  const others = (c.dkSeen || []).filter(x => x.k !== pub);
  if (others.length) net.send(pid, { t: 'dkseen', l: others.slice(-5).map(x => ({ at: x.at, ok: !!x.ok })) });
  if (c.dkSeen) { c.dkSeen = c.dkSeen.filter(x => x.k === pub && !x.told).map(x => ({ ...x, told: 1 })); if (!c.dkSeen.length) delete c.dkSeen; save('contacts'); }
  if (was !== 'ok') {
    ready2(pid);
    for (const p of buf) onPacket(pid, p).catch(e => console.warn('harmonie: packet failed', e));
  }
  paint('feed', 'home', 'dock');
}
function devUnknown(pid, pub) {
  const st = dev.get(pid), c = S.contacts[pid];
  clearTimeout(st.t);
  Object.assign(st, { st: 'held', buf: [], t: 0, pub });
  const fresh = c.dkNew?.pub !== pub;
  c.dkNew = { pub, at: now() };
  if (pub && !(c.dkSeen || []).some(x => x.k === pub)) c.dkSeen = [...(c.dkSeen || []), { k: pub, at: now() }].slice(-5);
  save('contacts');
  net.send(pid, { t: 'dkwait' });
  if (fresh) guard.report('newdevice', pid);
  paint('feed', 'home', 'dock');
}
// Asked, and no answer: again twice, then it counts as a device harmonie doesn't know.
function noProof(pid) {
  const st = dev.get(pid);
  if (st?.st !== 'wait') return;
  if (!net.isOnline(pid)) { dev.delete(pid); return; }
  if ((st.tries = (st.tries || 0) + 1) < 3) {
    st.n = uid(16);
    net.send(pid, { t: 'dkq', n: st.n });
    st.t = setTimeout(() => noProof(pid), 12000);
    return;
  }
  devUnknown(pid, '');
}
// You said it's really them.
function devAllow(pid) {
  const c = S.contacts[pid], st = dev.get(pid), pub = c?.dkNew?.pub || st?.pub || '';
  if (!c) return;
  if (pub) {
    c.dks = [...(c.dks || []).filter(x => x !== pub), pub].slice(-6);
    c.dkSeen = (c.dkSeen || []).map(x => (x.k === pub ? { ...x, ok: 1 } : x));
  }
  delete c.dkNew;
  save('contacts');
  net.send(pid, { t: 'dkok' });
  if (st?.st === 'held') devOk(pid, pub); else paint('feed', 'home', 'dock');
  toast(`${cap(dn(c) || 'They')} can reach you again on that device`);
}
// A friend's harmonie saw your account on another device while this one was away.
function gotSeen(pid, d) {
  if (dev.get(pid)?.st !== 'ok' || !Array.isArray(d.l)) return;
  for (const x of d.l.slice(0, 5)) if (Number.isSafeInteger(x?.at) && x.at <= now() + 60000) guard.report('stolen', pid, { at: x.at, ok: !!x.ok, what: String(x.at) });
}
// "Only trust this device": from a device of theirs you trust, about itself.
async function gotOnly(pid, d) {
  const st = dev.get(pid), c = S.contacts[pid];
  ack(pid, d);
  if (st?.st !== 'ok' || !st.pub || !Number.isSafeInteger(d.at) || typeof d.s !== 'string') return;
  if (!(await verify(st.pub, `harmonie-dk/1|only|${pid}|${me()}|${d.at}`, d.s))) return;
  c.dks = [st.pub];
  save('contacts');
}
async function onlyThisDevice() {
  const at = now();
  for (const pid of Object.keys(S.contacts)) {
    if (!devCheck(pid)) continue;
    net.durable(pid, 'dkonly', { t: 'dkonly', at, s: await deviceSign(`harmonie-dk/1|only|${me()}|${pid}|${at}`) });
  }
  toast('Your friends’ harmonie will trust only this device for your account');
}
function devCard() {
  const pid = Object.keys(S.contacts).find(p => dev.get(p)?.st === 'held' && S.contacts[p].dkNew);
  if (!pid) return '';
  const n = dn(S.contacts[pid]) || 'A friend';
  return `<section class="nudge alert" aria-label="New device">
    <span class="nudge-i">${icon('shield')}</span>
    <div class="nudge-t"><b>Is this really ${esc(n)}?</b><p>${esc(n)}’s account is on a device you haven’t seen it on. harmonie keeps your messages from it until you say so.</p></div>
    <div class="nudge-b"><button class="btn primary sm" data-act="devcheck" data-pid="${pid}">Check it</button></div>
  </section>`;
}
function deviceSheet(pid) {
  const c = S.contacts[pid];
  if (!c) return;
  const n = dn(c) || 'your friend', f = esc(firstName(n));
  const el = sheet(`<h2>Is this really ${esc(n)}?</h2>
    <p class="sub">${esc(cap(n))}’s account just connected from a device harmonie hasn’t seen it on${c.dkNew?.pub ? '' : ' (and it wouldn’t say which device it is)'}. That happens when someone restores a backup, adds harmonie to their Home Screen or gets a new phone without moving with a code. It also happens when someone copied ${f}’s account.</p>
    <p class="warnbox">${icon('shield')}<span>Until you allow it, harmonie sends nothing to that device and takes nothing from it. Ask ${f} another way, in person or with a call, before you allow it.</span></p>
    <div class="actions"><button class="btn" data-close>Not now</button><button class="btn primary" data-x="allow">It’s ${f}: allow</button></div>`);
  el.querySelector('[data-x="allow"]').addEventListener('click', () => { closeSheet(); devAllow(pid); });
}

function onAcked(pid, key) {
  if (!key.startsWith('m:')) return;
  const m = S.index.get(key.slice(2));
  if (!m || (m.dl ||= []).includes(pid)) return;
  m.dl.push(pid);
  db.put('msgs', m);
  paint('feed');
}

function onProgress(fid, p) {
  S.progress[fid] = p;
  const el = document.querySelector(`[data-prog="${fid}"]`);
  if (el) el.textContent = `${el.dataset.dir === 'in' ? 'Receiving' : 'Sending'} ${Math.round(p * 100)}%`;
}

const ack = (pid, d) => { if (d.k) net.send(pid, { t: 'ack', k: d.k }); };

async function onPacket(pid, d) {
  if (S.blocked.includes(pid) || !S.contacts[pid]) return;
  if (guard.flooding(pid, 3000)) return;
  switch (d.t) {
    case 'dkq': if (typeof d.n === 'string' && d.n.length <= 40) await deviceProof(pid, d.n); return;
    case 'dk': return gotDevice(pid, d);
    case 'dkwait': S.devWait.add(pid); toast(`${cap(dn(S.contacts[pid]) || 'Your friend')}’s harmonie is asking them to confirm this device is yours. Tell them it is.`, { key: 'dkw:' + pid, ms: 9000 }); return paint('feed');
    case 'dkok': S.devWait.delete(pid); return paint('feed');
  }
  // Waiting to hear which device this is: kept for a moment. A device harmonie
  // doesn't know: nothing it sends is taken (it isn't told it arrived, so if
  // it's really your friend, it all comes again once you say so).
  const st = dev.get(pid);
  if (st?.st === 'wait') { if (st.buf.length < 300) st.buf.push(d); return; }
  if (st?.st === 'held') return;
  if (d.t === 'dkonly') return gotOnly(pid, d);
  if (d.t === 'dkseen') return gotSeen(pid, d);
  switch (d.t) {
    case 'prof': return gotProfile(pid, d.p);
    case 'rel': return gotRel(pid, d);
    case 'kx': return gotOldKey(pid, d.h === 1);
    case 'pres': {
      S.pres[pid] = d.s === 'away' ? 'away' : 'active';
      const c = S.contacts[pid];
      if (DEVICES.includes(d.d) && c.dev !== d.d) { c.dev = d.d; save('contacts'); }
      paint('dock', 'top', 'home');
      return;
    }
    case 'typing': return gotTyping(pid, d);
    case 'msg': return gotMsg(pid, d);
    case 'file': return gotFile(pid, d);
    case 'upd': return gotUpd(pid, d);
    case 'react': return gotReact(pid, d);
    case 'read': return gotRead(pid, d);
    case 'conv': return gotConv(pid, d);
    case 'call': return gotCall(pid, d);
    case 'decline': return gotDecline(pid, d);
    case 'ringing': return gotRinging(pid, d);
    case 'creact':
      if (rtc.call.conv === d.conv && reactOk(d.e) && S.calls[d.conv]?.has(pid)) floatEmoji(pid, d.e);
      return;
    case 'mfp': return rtc.checkFp(pid, d);
    case 'push': return gotPush(pid, d);
    case 'gift': return gotGift(pid, d);
    case 'post': case 'pacts': case 'psync': case 'pget': case 'ppic': return posts.got(pid, d);
  }
}

function gotProfile(pid, p) {
  if (!p || typeof p !== 'object') return;
  setTimeout(() => lookalike(pid), 0);
  const c = S.contacts[pid];
  // Which harmonie they run: a newer one means there is an update for us too.
  const app = num(p.app);
  if (app !== (c.app || 0)) { c.app = app; save('contacts'); }
  if (app > VERSION) checkUpdate();
  if (c.name && num(p.v) <= (c.v || 0)) return;
  Object.assign(c, {
    name: str(p.name, 40).trim() || 'Someone', color: safeColor(p.color), avatar: safeImg(p.avatar),
    status: str(p.status, 80), v: num(p.v),
  });
  save('contacts');
  paint('dock', 'top', 'feed', 'home', 'stage');
}

// A rel packet says where the sender stands with you:
//   f  they want to be friends with you
//   k  the key from your link, if they opened it (you become friends at once)
//   y  what they believe you want, so you can put them right if they are wrong
//   r  they asked again on purpose, so the request shows again
const alerted = new Map();
function gotRel(pid, d) {
  const c = S.contacts[pid], was = c.they, f = !!d.f, k = typeof d.k === 'string' ? d.k : '';
  c.they = f;
  if (f && !was && !c.friend) c.reqAt = now();
  if (f) delete c.key;
  if (f && !c.friend && k && k === S.me.inv && !c.linkHeld && linkBusy()) { c.linkHeld = true; save('contacts'); net.send(pid, { t: 'kx', h: 1 }); }
  if (f && !c.friend && k && k === S.me.inv && !c.linkHeld) {
    // They opened your link or scanned your code: no request, you are friends.
    c.friend = true;
    delete c.declined;
    ensureDm(pid);
    save('contacts');
    pinNow(pid);
    introduce(pid);
    net.send(pid, relPkt(c));
    net.flush(pid);
    const who = dn(c) || 'Someone';
    const showingCode = addSheetEl?.isConnected && sheetOpen();
    if (showingCode) closeSheet();
    if (showingCode || !S.conv) openConv(ensureDm(pid).id);
    net.send(pid, pushPktFor(pid));
    toast(`${who} opened your link. You are now friends.`, { key: 'fr:' + pid, action: S.conv === dmId(pid) ? '' : 'Say hi', onAction: () => openFriend(pid) });
    if (S.settings.sounds) sfx.msg();
    notify(`${who} is now your friend`, 'They opened your harmonie link', dmId(pid));
    paint('dock', 'top', 'composer', 'feed', 'home');
    updateTitle();
    return;
  }
  // A key from a link you have since replaced: it becomes an ordinary request.
  if (f && !c.friend && k && !c.linkHeld) net.send(pid, { t: 'kx' });
  // Opening your link or sending the request again brings it back, even if you declined it.
  const again = f && was && !c.friend && !!(k || d.r);
  if (again) delete c.declined;
  // Their picture of you is out of date, or they wait to hear that their key arrived.
  if ((typeof d.y === 'boolean' && d.y !== !!c.friend) || (k && c.friend)) net.send(pid, relPkt(c));
  save('contacts');
  if (f && !was && mutual(pid)) net.send(pid, pushPktFor(pid));
  if (f && (!was || again)) {
    net.flush(pid); // anything they could not accept before goes out now
    if (c.friend) {
      toast(`You and ${dn(c) || 'your friend'} are now friends`, { key: 'fr:' + pid });
    } else if (!c.declined && !askFlood()) {
      toast(`${dn(c) || 'Someone'} wants to be friends`, { key: 'fr:' + pid, action: 'View', ms: 8000, onAction: () => requestSheet(pid) });
      // Anyone who knows your ID can ask again and again: one sound and alert in
      // ten minutes from each, and one a minute in all.
      if (now() - (alerted.get(pid) || 0) > 600000 && now() - askSound > 60000) {
        alerted.set(pid, now());
        askSound = now();
        if (S.settings.sounds) sfx.msg();
        notify(`${dn(c) || 'Someone'} wants to be friends`, 'Open harmonie to accept', 'req:' + pid);
      }
    }
  }
  if (mutual(pid)) posts.connected(pid);
  posts.prefsChanged();
  lookalike(pid);
  pinNow(pid);
  paint('dock', 'top', 'composer', 'feed', 'home');
  updateTitle();
}

// held: their link was used by many people lately, so they're asked first.
function gotOldKey(pid, held) {
  const c = S.contacts[pid];
  if (!c.key || c.they) return;
  delete c.key;
  save('contacts');
  toast(held ? `${cap(dn(c) || 'your friend')} needs to accept your request first.` : `${cap(dn(c) || 'your friend')} has a new link since then, so they need to accept your request.`, { key: 'fr:' + pid, ms: 7000 });
  paint('dock', 'top', 'feed', 'home');
}

function canPost(pid, cid) {
  if (typeof cid !== 'string') return false;
  if (cid.startsWith('d:')) return cid === dmId(pid) && mutual(pid);
  const cv = S.convs[cid];
  return !!cv && cv.kind === 'group' && !cv.left && cv.members.includes(pid);
}

function ensureDm(pid) {
  const id = dmId(pid);
  if (!S.convs[id]) {
    S.convs[id] = { id, kind: 'dm', members: [me(), pid].sort(), created: now(), unread: 0, read: {}, last: 0 };
    save('convs');
  }
  return S.convs[id];
}

function gotTyping(pid, d) {
  if (!canPost(pid, d.conv)) return;
  (S.typing[d.conv] ||= new Map()).set(pid, now() + 5000);
  paint('typing', 'top', 'dock');
  setTimeout(() => paint('typing', 'top', 'dock'), 5100);
}

function cleanFile(f) {
  if (!f || typeof f !== 'object' || !MSG_RE.test(f.id || '')) return null;
  return {
    id: f.id, name: str(f.name, 200) || 'file', size: Math.min(num(f.size), MAX_FILE),
    type: /^[\w.+-]+\/[\w.+-]+$/.test(f.type || '') ? f.type.slice(0, 100) : 'application/octet-stream',
    w: num(f.w), h: num(f.h), dur: num(f.dur), voice: !!f.voice, sha: /^[\w-]{43}$/.test(f.sha || '') ? f.sha : '',
  };
}

// A post sent in a chat: which post, and a little of it for older versions and lists.
function cleanPostRef(x) {
  if (!x || typeof x !== 'object' || !/^[a-z2-7]{16}$/.test(x.id || '') || !ID_RE.test(x.by || '')) return null;
  return { id: x.id, by: x.by, name: str(x.name, 40), snip: str(x.snip, 160), kind: ['photo', 'video', 'text'].includes(x.kind) ? x.kind : 'text', note: !!x.note };
}

async function gotMsg(pid, d, quiet) {
  const m = d.m;
  if (!m || typeof m !== 'object' || !MSG_RE.test(m.id || '') || m.from !== pid || !CONV_RE.test(m.conv || '')) { ack(pid, d); return; }
  if (!canPost(pid, m.conv)) return; // not allowed yet: it stays queued on their side
  const cv = m.conv.startsWith('d:') ? ensureDm(pid) : S.convs[m.conv];
  if (!S.index.has(m.id)) {
    const msg = {
      id: m.id, conv: cv.id, from: pid, ts: Math.min(num(m.ts) || now(), now() + 6e4), text: str(m.text, 8000),
      reply: MSG_RE.test(m.reply || '') ? m.reply : null, file: cleanFile(m.file), re: {}, edit: 0, del: false,
    };
    const ref = cleanPostRef(m.post);
    if (ref) msg.post = ref;
    S.clock = Math.max(S.clock, msg.ts);
    insert(msgsOf(cv.id), msg);
    await db.put('msgs', msg);
    cv.last = Math.max(cv.last || 0, msg.ts);
    const looking = S.conv === cv.id && document.visibilityState === 'visible';
    if (!looking) cv.unread = (cv.unread || 0) + 1;
    save('convs');
    S.typing[cv.id]?.delete(pid);
    if (!quiet) alertMsg(cv, msg, looking);
    if (!quiet && looking) fx.message(msg, isBig(msg), 'got');
    paint('feed', 'dock', 'top', 'typing', 'home');
    updateTitle();
    if (looking) markReadSoon();
  }
  ack(pid, d);
}

function alertMsg(cv, m, looking) {
  if (cv.muted) return;
  // A big call can hide the messages of the chat that's open.
  looking &&= !$('#main').matches('.full, .tall');
  const who = nameOf(m.from), title = cv.kind === 'dm' ? who : `${who} in ${convName(cv)}`;
  // Out of sight: a notification, which comes with the system's own sound.
  if (!front() && notify(title, S.settings.preview ? snippet(m) : 'New message', cv.id, { icon: photoOf(m.from) })) return;
  if (S.settings.sounds && !(looking && front() && nearBottom())) sfx.msg();
  if (!looking && document.visibilityState === 'visible') popMsg(cv, m, title);
}

/* ---------- notifications and pop-ups ---------- */

const front = () => document.visibilityState === 'visible' && document.hasFocus();
const notesOn = () => !!S.settings.notify && 'Notification' in window && Notification.permission === 'granted';
const photoOf = pid => safeImg(contact(pid)?.avatar) || undefined;
// A system notification, if they are on. Says whether one was shown.
function notify(title, body, tag, o = {}) {
  if (!notesOn()) return false;
  showNote(title, { body, tag, silent: !S.settings.sounds, ...o });
  return true;
}
/* Turning notifications on. Most browsers ask "Allow notifications?". Some
   don't: Samsung Internet and Chrome can be set to block the question, they
   stop asking a site that was told no, some ask quietly (a bell or a small
   message), and older ones answer only through a callback. So harmonie waits
   for an answer, and when none comes shows where to allow it, for this browser
   and phone. Back from the settings, it finishes turning them on by itself. */
let notesAsking = null;
function askNotes() {
  return new Promise(res => {
    let got = false;
    const end = p => { if (!got) { got = true; res(p || 'default'); } };
    try { Promise.resolve(Notification.requestPermission(end)).then(p => { if (p) end(p); }, () => end('error')); }
    catch { end('error'); }
  });
}
// From a tap (the browser asks only then). back: what to show after the help.
async function turnOnNotes(back) {
  if (!('Notification' in window)) return notesHelp('missing', back);
  const s = S.settings;
  if (!s.notifyWant) { s.notifyWant = true; save('settings'); }
  if (Notification.permission === 'denied') return notesHelp('denied', back);
  if (notesAsking) return notesHelp('waiting', back); // tapped again: the browser still hasn't answered
  const t0 = Date.now();
  const asking = notesAsking = askNotes();
  const slow = setTimeout(() => { if (notesAsking === asking) notesHelp('waiting', back); }, 6000);
  const p = await asking;
  clearTimeout(slow);
  if (notesAsking === asking) notesAsking = null;
  if (p === 'granted') return notesGranted();
  // An answer at once means no question was shown.
  const quick = Date.now() - t0 < 1500, open = !!$('.sheet.noteshelp');
  if (p === 'denied') {
    s.noteAsked = true;
    save('settings');
    paint('home');
    syncNoteSwitch();
    if (quick || open) notesHelp('denied', back);
    else toast('Notifications are blocked for harmonie', { ms: 8000, action: 'How to allow', onAction: () => notesHelp('denied') });
    return;
  }
  if (quick || p === 'error') notesHelp('quiet', back);
  else if (!open) toast(`No answer from ${browserName()} yet. Tap Turn on when you’re ready.`, { ms: 6000 });
}
const syncNoteSwitch = () => { const sw = $('#sNotify'); if (sw) sw.checked = !!S.settings.notify; };
async function notesGranted() {
  const s = S.settings;
  s.notify = true;
  s.noteAsked = true;
  s.notifyWant = false;
  save('settings');
  paint('home');
  syncNoteSwitch();
  if ($('.sheet.noteshelp')) closeSheet();
  // Setting up the push address can take a moment: don't keep them waiting for long.
  const done = await Promise.race([pushCheck().then(() => true), sleep(8000).then(() => false)]);
  toast(pushOn() ? 'Notifications are on, also when harmonie is closed.'
    : done ? 'Notifications are on. harmonie shows them while it’s open in the background.' : 'Notifications are on.', { ms: 6000 });
}
// Back from the settings: if they're allowed now, finish what was started.
function notesRecheck() {
  const s = S.settings;
  if (!s || s.notify || !s.notifyWant || !('Notification' in window) || Notification.permission !== 'granted') return;
  notesGranted();
}
function notesWatch() {
  notesRecheck();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) notesRecheck(); });
  navigator.permissions?.query({ name: 'notifications' }).then(st => st.addEventListener('change', notesRecheck)).catch(() => {});
}

// Where to allow notifications, for this browser and device.
function notesSteps() {
  const ua = navigator.userAgent, br = browserName(), site = `<b>${esc(location.host)}</b>`;
  const b = t => `<b>${t}</b>`;
  if (iOS()) return [
    `Open the ${phoneName()}’s ${b('Settings')} app › ${b('Notifications')} › ${b('harmonie')}, and turn on ${b('Allow Notifications')}.`,
    `Not listed there? Open harmonie from your Home Screen, and tap ${b('Turn on')} again.`,
  ];
  if (isAndroid()) {
    const named = br !== 'your browser';
    const app = standalone() ? [`Press and hold the ${b('harmonie')} icon › ${b('App info')} › ${b('Notifications')}, and allow them.`] : [];
    const os = `Check that Android lets ${named ? esc(br) : 'your browser'} notify: Android ${b('Settings')} › ${b('Notifications')} › ${b('App notifications')}${named ? `, and turn on ${b(esc(br))}` : ', and turn your browser on'}.`;
    if (br === 'Samsung Internet') return [...app,
      `In Samsung Internet, tap ${b('≡')} › ${b('Settings')} › ${b('Sites and downloads')} › ${b('Notifications')}.`,
      `Let sites ask, and make sure ${site} isn’t blocked: ${b('⋮')} › ${b('Allow or block sites')} there.`,
      os,
      `Notifications don’t work in a ${b('Secret mode')} tab: use a normal one.`];
    if (br === 'Chrome') return [...app,
      `In Chrome, tap the icon left of the address › ${b('Permissions')}, and turn ${b('Notifications')} on. Or ${b('⋮')} › ${b('Settings')} › ${b('Site settings')} › ${b('Notifications')}, and allow ${site}.`,
      os];
    if (br === 'Firefox') return [...app,
      `In Firefox, tap ${b('⋮')} › ${b('Settings')} › ${b('Site permissions')} › ${b('Notifications')}: choose ${b('Ask to allow')}, and if ${site} is under ${b('Exceptions')}, allow it.`,
      os];
    return [...app,
      `In ${named ? esc(br) : 'your browser'}, open its menu › ${b('Settings')} › ${b('Site settings')} (or ${b('Site permissions')}) › ${b('Notifications')}, and allow ${site}.`,
      os];
  }
  // Computers.
  const steps = br === 'Firefox' ? [`Click the icon left of the address. Next to ${b('Send notifications')}, click ${b('×')} to clear the block. Or ${b('Settings')} › ${b('Privacy & Security')} › ${b('Permissions')} › ${b('Notifications')} › ${b('Settings…')}, and allow ${site}.`]
    : br === 'Safari' ? [`${b('Safari')} › ${b('Settings')} › ${b('Websites')} › ${b('Notifications')}: set ${site} to ${b('Allow')}.`]
    : [`Click the icon left of the address (a lock, or two sliders) › ${b('Notifications')} › ${b('Allow')}. Or ${b('Settings')} › ${b('Privacy and security')} › ${b('Site settings')} › ${b('Notifications')}, and allow ${site}.`];
  if (br === 'Brave') steps.push(`For notifications while harmonie is closed: Brave ${b('Settings')} › ${b('Privacy and security')}, and turn on ${b('Use Google services for push messaging')}.`);
  const who = br === 'your browser' ? 'your browser' : esc(br);
  if (/Mac OS X|Macintosh/.test(ua)) steps.push(`On the Mac: ${b('System Settings')} › ${b('Notifications')} › ${b(who)}, and turn on ${b('Allow notifications')}.`);
  else if (/Windows/.test(ua)) steps.push(`On Windows: ${b('Settings')} › ${b('System')} › ${b('Notifications')}: turn on ${b(who)}, and check that ${b('Do not disturb')} is off.`);
  return steps;
}

// why: denied (blocked), quiet (no question shown), waiting (no answer yet),
// missing (this browser has no notifications).
function notesHelp(why, back) {
  const br = esc(browserName()), app = inAppBrowser(), android = isAndroid();
  if (why === 'missing' && iosBrowser() && !app) return homeScreenSheet();
  const html = why === 'missing' ? `<h2 id="notesHelpH">Turn on notifications</h2>
    <p class="sub">${app ? `${esc(app)}’s own browser can’t show notifications. Open harmonie in ${android ? 'Chrome or Samsung Internet' : 'Safari'} for them.` : 'This browser can’t show notifications. Chrome, Samsung Internet, Firefox, Edge and Safari can.'}</p>
    ${app ? `<ol class="steps">
      <li><span>Tap <b>${android ? '⋮' : '⋯'}</b> (in a top or bottom corner) and choose <b>Open in browser</b>${android ? '' : ' or <b>Open in Safari</b>'}. Or copy the link and paste it there.</span></li>
      <li><span>Your account stays here until you move it: there, choose <b>Sign in</b>, and here open <b>Settings › Privacy › Move to another device</b>.</span></li>
    </ol>` : ''}
    <div class="actions">${app ? `<button type="button" class="btn" data-x="copy">${icon('copy')}Copy link</button>` : ''}<button type="button" class="btn primary" data-close>Done</button></div>`
    : `<h2 id="notesHelpH">Turn on notifications</h2>
    <p class="sub" id="notesWhy">${{
      denied: `${br} has notifications blocked for harmonie, so it can’t ask you. You can allow them in its settings:`,
      quiet: `${br} didn’t show the question. It may be set to block sites from asking, or to block harmonie. Here’s how to allow it:`,
      waiting: `Don’t see a question from ${br}? It may be asking quietly (look for a bell, or a small message at the top or bottom of the screen), or blocking the question. Here’s how to allow harmonie:`,
    }[why]}</p>
    <ol class="steps">${notesSteps().map(x => `<li><span>${x}</span></li>`).join('')}</ol>
    <p class="fine">The names can differ a little on your ${android || iOS() ? 'phone' : 'computer'}. Then come back: harmonie turns notifications on by itself once they’re allowed.</p>
    <div class="actions"><button type="button" class="btn" data-close>Not now</button><button type="button" class="btn primary" data-x="again">Try again</button></div>`;
  // Already open: change it where it is, rather than closing and opening.
  let el = $('.sheet.noteshelp');
  if (el) el.innerHTML = html;
  else el = sheet(html, { cls: 'noteshelp', onClose: back });
  el.querySelector('[data-x="copy"]')?.addEventListener('click', () => copy(location.origin + location.pathname, `Link copied. Paste it in ${android ? 'Chrome or Samsung Internet' : 'Safari'}.`));
  el.querySelector('[data-x="again"]')?.addEventListener('click', () => {
    if (Notification.permission === 'granted') return notesGranted();
    if (Notification.permission === 'denied') {
      const w = $('#notesWhy');
      w.textContent = `Still blocked in ${browserName()}. Allow harmonie with the steps below, then tap Try again.`;
      w.classList.remove('nudged'); void w.offsetWidth; w.classList.add('nudged');
      return;
    }
    turnOnNotes(back);
  });
}

// On the home screen until they say yes or not now.
function noteCard() {
  const s = S.settings;
  if (s.noteAsked || s.notify) return '';
  if (!('Notification' in window)) {
    if (inAppBrowser() || !iosBrowser()) return ''; // inside another app: noteElsewhereCard
    return `<section class="nudge" aria-label="Notifications">
      <span class="nudge-i">${icon('bell')}</span>
      <div class="nudge-t"><b>Want notifications on this ${phoneName()}?</b><p>${phoneName()}s only allow them for apps on the Home Screen. harmonie there starts empty, so bring your account along with a backup.</p>
      <div class="nudge-b"><button class="btn primary sm" data-act="homescreen">Show me how</button><button class="btn sm" data-act="notifyno">Not now</button></div>
    </section>`;
  }
  if (Notification.permission === 'denied') return ''; // blocked: noteElsewhereCard
  return `<section class="nudge" aria-label="Notifications">
    <span class="nudge-i">${icon('bell')}</span>
    <div class="nudge-t"><b>Know when friends write or call</b><p>${push.supported() ? 'Get a notification, even when harmonie is closed.' : 'Get a notification while harmonie is open in the background.'}</p></div>
    <div class="nudge-b"><button class="btn primary sm" data-act="notifyon">Turn on</button><button class="btn sm" data-act="notifyno">Not now</button></div>
  </section>`;
}

/* ---------- keeping your account ----------
   There's no copy of your account anywhere but this device. So harmonie asks
   the browser to keep its storage for good (without that, a browser may clear
   a site's data when the device runs low on space, and Safari clears it after
   seven days of use without a visit), and now and then reminds you to save a
   backup. */

const DAY_MS = 864e5;
const isFirefox = () => /Firefox\//.test(navigator.userAgent);
// Whether this browser keeps harmonie's data for good: true, false, or null if it can't say.
async function kept() {
  try { return navigator.storage?.persisted ? await navigator.storage.persisted() : null; } catch { return null; }
}
// Asks for it. Most browsers decide by themselves, without asking you; Firefox
// asks you, so there it waits for you to do something about your account.
async function keepStorage(asked) {
  if (!navigator.storage?.persist || (await kept()) !== false) return kept();
  if (isFirefox() && !asked) return false;
  try { return await navigator.storage.persist(); } catch { return false; }
}
function backupDue() {
  const s = S.settings, t = now();
  if ((s.backupSnooze || 0) > t) return false;
  const friends = Object.values(S.contacts).filter(c => c.friend && c.they && !S.blocked.includes(c.id));
  if (!friends.length) return false;
  // Never: a day after your first friend. Since then: a month on, if you have new friends.
  if (!s.backupAt) return t - Math.min(...friends.map(c => c.added || t)) > DAY_MS;
  return t - s.backupAt > 30 * DAY_MS && friends.some(c => (c.added || 0) > s.backupAt);
}
// Notifications that can't be turned on from here: harmonie is open inside
// another app, or the browser blocks them. The fix is outside harmonie, so these
// cards come after the backup and password cards rather than hiding them.
function noteElsewhereCard() {
  const s = S.settings;
  if (s.noteAsked || s.notify) return '';
  if (!('Notification' in window)) {
    const app = inAppBrowser();
    return app ? `<section class="nudge" aria-label="Notifications">
      <span class="nudge-i">${icon('bell')}</span>
      <div class="nudge-t"><b>No notifications in ${esc(app)}’s browser</b><p>Open harmonie in ${isAndroid() ? 'Chrome or Samsung Internet' : 'Safari'} to know when friends write or call.</p></div>
      <div class="nudge-b"><button class="btn primary sm" data-act="notifyhelp">Show me how</button><button class="btn sm" data-act="notifyno">Not now</button></div>
    </section>` : '';
  }
  if (Notification.permission !== 'denied') return '';
  return `<section class="nudge" aria-label="Notifications">
    <span class="nudge-i">${icon('bell')}</span>
    <div class="nudge-t"><b>Notifications are blocked</b><p>${esc(browserName() === 'your browser' ? 'Your browser' : browserName())} blocks them for harmonie. You can allow them in its settings.</p></div>
    <div class="nudge-b"><button class="btn primary sm" data-act="notifyhelp">Show me how</button><button class="btn sm" data-act="notifyno">Not now</button></div>
  </section>`;
}
function backupCard() {
  if (!backupDue()) return '';
  const when = S.settings.backupAt ? `Your last backup is from ${new Date(S.settings.backupAt).toLocaleDateString()}, and you have new friends since.` : 'Your account lives only on this device.';
  return `<section class="nudge" aria-label="Backup">
    <span class="nudge-i">${icon('download')}</span>
    <div class="nudge-t"><b>Save a backup of your account</b><p>${when} If it’s lost, or its browser data is cleared, a backup brings back your friends and chats.</p></div>
    <div class="nudge-b"><button class="btn primary sm" data-act="backup">Save a backup</button><button class="btn sm" data-act="backupno">Not now</button></div>
  </section>`;
}
function backedUp() {
  S.settings.backupAt = now();
  delete S.settings.backupSnooze;
  save('settings');
  keepStorage(true);
  paint('home');
}

/* ---------- break-in alerts (guard.js watches, this shows) ---------- */

const RISK = { virus: 'Blocked: it carries a virus', disguised: 'Blocked: a program in disguise', tamper: 'Blocked: changed on its way' };
const fileHash = async b => { try { return push.b64u(await crypto.subtle.digest('SHA-256', await b.arrayBuffer())); } catch { return ''; } };
// Written soon, and at once before harmonie locks or closes (flushSave).
let secT = 0, secLog = null;
function secFlush() {
  clearTimeout(secT);
  const log = secLog;
  secLog = null;
  return log ? db.put('kv', log, 'security').catch(() => {}) : Promise.resolve();
}
const secSave = log => { secLog = log; clearTimeout(secT); secT = setTimeout(secFlush, 150); };
function secText(e) {
  const c = e.who && S.contacts[e.who], who = c ? dn(c) || 'Someone' : 'Someone';
  const d = e.d || {}, what = d.what ? `“${d.what}”` : 'a file', times = e.n > 1 ? ` (${e.n} times)` : '';
  switch (e.k) {
    case 'virus': return `${who} sent ${what}, which carries a virus. harmonie didn’t keep it.`;
    case 'disguised': return `${who} sent ${what}, a program dressed up as something else. harmonie didn’t keep it.`;
    case 'program': return `${who} sent ${what}, which can run programs. harmonie asks before you save it.`;
    case 'tamper': return d.what && d.what !== 'message' ? `${what} from ${who} was changed on its way to you, so harmonie threw it away.` : `A message from ${who} was changed on its way to you, so harmonie threw it away${times}.`;
    case 'mitm': return `Someone got between you and ${who}${d.what === 'call' ? ' in a call' : ''}. harmonie noticed and hung up${times}.`;
    case 'impostor': return d.like ? `Someone named “${d.what}” asked to be friends. The name looks like your friend ${dn(S.contacts[d.like]) || 'someone'}’s, but it’s a different account.` : `Someone pretended to be ${who} but couldn’t prove it, so harmonie hung up${times}.`;
    case 'forged': return d.what === 'reach'
      ? `A post${who !== 'Someone' ? ` passed on by ${who}` : ''} had been changed to go further than its author chose, so harmonie keeps it to friends of friends${times}.`
      : d.what === 'gift' ? `${who} sent you “unlimited” that wasn’t really from harmonie’s owner, so harmonie ignored it${times}.`
      : `${d.what === 'push' ? 'A notification' : d.what === 'act' ? 'A like or comment' : 'A post'}${who !== 'Someone' ? ` passed on by ${who}` : ''} wasn’t really from who it named, so harmonie dropped it${times}.`;
    case 'pw': return `${d.n} wrong password${d.n > 1 ? 's were' : ' was'} typed on this device since you last signed in, the last ${ago(d.last || e.t)}.`;
    case 'taken': return 'Your account is connected from somewhere else right now. If that isn’t you on another device, someone may have a copy of your account.';
    case 'linkflood': return `More people than usual opened your invite link: five within minutes, or fifteen in a day. If you didn’t share it with all of them, it may have been posted somewhere. To get a new one, tap Add in the bar, then “Get a new link”. Until then, anyone else who opens it is asked first, like a friend request.`;
    case 'flood': return d.what === 'requests'
      ? `More than ten friend requests came within minutes from people you don’t know. That’s a flood, not new friends, so harmonie stopped alerting you about them. Friends can still send you their link.`
      : `${who} sent far more than anyone normally does. harmonie ignored the extra.`;
    case 'link': return `You were warned about a link to ${d.what || 'a site'}: ${d.why || ''}`;
    case 'newdevice': return `${who}’s account connected from a device you haven’t seen it on. harmonie keeps your messages from it until you say it’s really ${firstName(who)}.`;
    case 'moved': return `${who} moved their account to a new device, with a code from their old one.`;
    case 'stolen': return `${who}’s harmonie says another device used your account ${ago(d.at || e.t)}, ${d.ok ? `and ${firstName(who)} allowed it` : 'and stopped it'}. If that wasn’t you, someone has a copy of your account.`;
    case 'pwx': return `Someone typed a wrong password trying to ${d.what === 'move' ? 'move your account to another device' : 'save a backup of your account'}${times}.`;
    default: return 'harmonie stopped something.';
  }
}
// One pop-up at a time, however many come at once: the newest, and how many more.
let secRecent = [];
function secAlert(e) {
  const t = secText(e), at = Date.now();
  // The same alert again counts once: its text says how many times.
  secRecent = secRecent.filter(x => at - x.at < 9000 && x.e !== e).concat({ e, at });
  const more = secRecent.length - 1;
  toast(more ? `${t} And ${more} more alert${more > 1 ? 's' : ''}.` : t, { key: 'sec', ms: 9000, action: 'See', onAction: securitySheet });
  if (document.hidden) notify('harmonie stopped something', t, 'sec');
  paint('home');
}
function secCard() {
  const list = guard.unseen();
  if (!list.length) return '';
  return `<section class="nudge alert" aria-label="Break-in alert">
    <span class="nudge-i">${icon('shield')}</span>
    <div class="nudge-t"><b>${list.length > 1 ? `${list.length} break-in alerts` : 'Break-in alert'}</b><p>${esc(secText(list.at(-1)))}</p></div>
    <div class="nudge-b"><button class="btn primary sm" data-act="security">See what happened</button><button class="btn sm" data-act="secok">OK</button></div>
  </section>`;
}
function securitySheet() {
  const list = guard.all(), refused = net.refusedCount();
  const el = sheet(`<h2>Break-in alerts</h2>
    <p class="sub">What harmonie stopped on this device. It watches for files that are programs in disguise or carry a virus, messages changed on their way, people pretending to be your friends or getting between you, and wrong passwords.</p>
    ${refused ? `<p class="note">${icon('shield')} Kept your internet address from ${refused} connection${refused > 1 ? 's' : ''} by people who aren’t your friends.</p>` : ''}
    ${list.some(e => e.k === 'stolen' || e.k === 'taken') ? `<p class="warnbox">${icon('shield')}<span>If someone has a copy of your account, ask your friends’ harmonie to trust only this device for it. Then tell your friends not to allow a new device unless you told them yourself.</span></p><div class="rowx"><button class="btn" data-act="onlyme">${icon('shield')}Trust only this device</button></div>` : ''}
    ${list.length ? `<ul class="seclog">${list.map(e => `<li class="${guard.severe(e.k) ? 'bad' : ''}"><span>${esc(secText(e))}</span><small>${esc(ago(e.t))}</small></li>`).join('')}</ul>` : '<p class="empty-note">Nothing so far.</p>'}
    <div class="actions">${list.length ? '<button class="btn" data-x="clear">Clear</button>' : ''}<button class="btn primary" data-close autofocus>Done</button></div>`, { cls: 'seclist' });
  guard.seenAll();
  paint('home');
  el.querySelector('[data-x="clear"]')?.addEventListener('click', () => { guard.clear(); closeSheet(); toast('Cleared'); });
}
function linkSheet(href, why) {
  let host = '';
  try { host = new URL(href).hostname; } catch {}
  guard.report('link', '', { what: host.slice(0, 80), why });
  const el = sheet(`<h2>Careful with this link</h2>
    <p class="sub">${esc(why)}</p><p class="fine mono">${esc(href.slice(0, 300))}</p>
    <div class="actions"><button class="btn" data-x="open">Open it anyway</button><button class="btn primary" data-close autofocus>Don’t open it</button></div>`);
  el.querySelector('[data-x="open"]').addEventListener('click', () => { closeSheet(); window.open(href, '_blank', 'noopener,noreferrer'); });
}
function riskSheet(id) {
  const m = S.index.get(id), url = m?.file && urls.get(m.file.id);
  if (!url) return;
  const el = sheet(`<h2>This file can run programs</h2>
    <p class="sub">${esc(m.file.risk?.why || '')} Save it only if you trust ${esc(dn(S.contacts[m.from]) || 'who sent it')} and were expecting it. If it’s unexpected, ask them about it another way first.</p>
    <p class="fine mono">${esc(m.file.name)}</p>
    <div class="actions"><button class="btn" data-x="save">Save it anyway</button><button class="btn primary" data-close autofocus>Don’t save it</button></div>`);
  el.querySelector('[data-x="save"]').addEventListener('click', () => {
    closeSheet();
    const a = document.createElement('a');
    a.href = url;
    a.download = m.file.name;
    a.click();
  });
}
// Files that came before version 16 get looked at when they're shown.
const scanning = new Set();
async function scanLater(m) {
  if (scanning.has(m.id)) return;
  scanning.add(m.id);
  try {
    const f = await db.get('files', m.file.id);
    if (!f?.blob) return;
    const risk = await guard.scanFile(f.blob, m.file.name, m.file.type).catch(() => null);
    m.file.scanned = 1;
    if (risk) {
      m.file.risk = risk;
      if (risk.level !== 'program') { await db.del('files', m.file.id); urls.delete(m.file.id); }
      guard.report(risk.level, m.from, { what: m.file.name.slice(0, 80), why: risk.why });
    }
    await db.put('msgs', m);
    if (risk) paint('feed');
  } finally { scanning.delete(m.id); }
}
// Someone asking to be friends under the name of one of your friends.
function lookalike(pid) {
  const c = S.contacts[pid];
  if (!c || c.friend || !c.they || !c.name || c.likeOf === c.name) return;
  c.likeOf = c.name;
  const twin = guard.lookalike(c.name, Object.values(S.contacts).filter(x => x.id !== pid && x.friend && x.name));
  if (twin) { c.like = twin.id; guard.report('impostor', pid, { what: c.name.slice(0, 40), like: twin.id }); } else delete c.like;
  save('contacts');
}
function pwCard() {
  const s = S.settings;
  if (!s.pwWeak || (s.pwSnooze || 0) > now()) return '';
  return `<section class="nudge" aria-label="Password">
    <span class="nudge-i">${icon('lock')}</span>
    <div class="nudge-t"><b>Your password is easy to guess</b><p>Someone who got hold of this device or a backup could find it quickly. Three or four random words make a strong one.</p></div>
    <div class="nudge-b"><button class="btn primary sm" data-act="pwfix">Change it</button><button class="btn sm" data-act="pwno">Not now</button></div>
  </section>`;
}

// A message in a chat that isn't open, while harmonie is in front: a banner at
// the top for a few seconds. Tap it to open the chat; swipe it up to dismiss.
let popT = 0;
function popMsg(cv, m, title) {
  let el = $('#pop');
  if (!el) {
    el = document.createElement('div');
    el.id = 'pop';
    el.className = 'pop';
    el.addEventListener('click', e => {
      const go = !e.target.closest('.pop-x') && el.dataset.for;
      hidePop();
      if (go === S.conv && $('#main').matches('.full, .tall')) { S.stageFull = false; S.stageSmall = phoneCall; }
      if (go) openConv(go);
    });
    el.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.closest('.pop-in')) { e.preventDefault(); e.target.click(); } });
    el.addEventListener('pointerenter', () => clearTimeout(popT));
    el.addEventListener('pointerleave', () => { clearTimeout(popT); popT = setTimeout(hidePop, 2500); });
    let y0 = null;
    el.addEventListener('pointerdown', e => { y0 = e.clientY; });
    el.addEventListener('pointermove', e => {
      if (y0 === null) return;
      const dy = Math.min(0, e.clientY - y0);
      el.style.transform = dy ? `translateY(${dy}px)` : '';
      if (dy < -36) { y0 = null; el.style.transform = ''; hidePop(); }
    });
    for (const ev of ['pointerup', 'pointercancel']) el.addEventListener(ev, () => { y0 = null; el.style.transform = ''; });
  }
  const host = $('#toasts');
  if (el.parentNode !== host) host.prepend(el);
  el.dataset.for = cv.id;
  el.innerHTML = `<div class="pop-in" role="button" tabindex="0" aria-label="${esc(title)}: ${esc(snippet(m))}. Open the chat">
      ${avatar(contact(m.from), 40)}
      <span class="tx"><b>${esc(title)}</b><small>${esc(snippet(m))}</small></span>
    </div>
    <button class="pop-x" aria-label="Dismiss">${icon('x')}</button>`;
  el.classList.remove('out', 'in');
  void el.offsetWidth;
  el.classList.add('in');
  clearTimeout(popT);
  popT = setTimeout(hidePop, 5500);
}
function hidePop(cid) {
  const el = $('#pop');
  if (!el || (cid && el.dataset.for !== cid)) return;
  clearTimeout(popT);
  delete el.dataset.for;
  el.classList.add('out');
  setTimeout(() => { if (!el.dataset.for) el.remove(); }, 260);
}

async function gotFile(pid, d) {
  if (await posts.gotPhoto(pid, d)) return ack(pid, d);
  const m = [...S.index.values()].find(x => x.file?.id === d.id);
  if (!m || m.from !== pid) return;
  if (!m.file.risk && !(await db.get('files', d.id))) {
    // Changed on the way, a virus, or a program dressed up as something else: never kept.
    const risk = m.file.sha && m.file.sha !== await fileHash(d.blob)
      ? { level: 'tamper', why: 'It was changed on its way to you.' }
      : await guard.scanFile(d.blob, m.file.name, m.file.type).catch(() => null);
    m.file.scanned = 1;
    if (risk) {
      m.file.risk = risk;
      guard.report(risk.level, pid, { what: m.file.name.slice(0, 80), why: risk.why });
    }
    await db.put('msgs', m);
  }
  if (m.file.risk && m.file.risk.level !== 'program') {
    delete S.progress[d.id];
    ack(pid, d);
    paint('feed');
    return;
  }
  if (!(await db.get('files', d.id))) {
    const type = SAFE_TYPE.test(m.file.type) ? m.file.type : 'application/octet-stream';
    const blob = new Blob([d.blob], { type });
    await db.put('files', { id: d.id, blob, name: m.file.name, type });
    urls.set(d.id, URL.createObjectURL(blob));
    missing.delete(d.id);
  }
  delete S.progress[d.id];
  ack(pid, d);
  paint('feed');
}

async function gotUpd(pid, d) {
  const m = findMsg(d.conv, d.id);
  if (m && m.from === pid && num(d.ts) > (m.edit || 0)) {
    if (d.del) {
      if (m.file) { db.del('files', m.file.id); urls.delete(m.file.id); }
      Object.assign(m, { del: true, text: '', file: null, re: {} });
    } else {
      m.text = str(d.text, 8000);
    }
    m.edit = num(d.ts);
    await db.put('msgs', m);
    paint('feed', 'home');
  }
  ack(pid, d);
}

async function gotReact(pid, d) {
  if (!canPost(pid, d.conv)) return;
  const m = findMsg(d.conv, d.id);
  if (m && !m.del && !m.sys) {
    m.rt ||= {};
    if (num(d.ts) > (m.rt[pid] || 0)) {
      m.rt[pid] = num(d.ts);
      const e = reactOk(d.e);
      m.re ||= {};
      if (e) m.re[pid] = e; else delete m.re[pid];
      await db.put('msgs', m);
      paint('feed');
    }
  }
  ack(pid, d);
}

function gotRead(pid, d) {
  if (!canPost(pid, d.conv)) return;
  const cv = S.convs[d.conv];
  if (!cv || num(d.ts) <= (cv.read?.[pid] || 0)) return;
  (cv.read ||= {})[pid] = num(d.ts);
  save('convs');
  paint('feed');
}

async function gotConv(pid, d) {
  const g = d.c;
  if (!g || typeof g !== 'object' || !/^g:[a-z2-7]{16}$/.test(g.id || '') || !Array.isArray(g.members)) { ack(pid, d); return; }
  const ex = S.convs[g.id];
  if (ex ? !ex.members.includes(pid) : !mutual(pid)) { ack(pid, d); return; }
  // Versions are times, taken no later than now here: one set in the future
  // would stop every change after it.
  const ver = Math.min(num(g.ver), now());
  if (ex && ver <= (ex.ver || 0)) { ack(pid, d); return; }
  const members = [];
  for (const mm of g.members.slice(0, 32)) {
    if (!mm || !ID_RE.test(mm.id || '') || members.includes(mm.id)) continue;
    if (mm.id !== me() && !S.contacts[mm.id]) {
      if (typeof mm.pub !== 'string' || (await idFromPub(mm.pub)) !== mm.id) continue;
      S.contacts[mm.id] = { id: mm.id, name: str(mm.name, 40) || 'Someone', color: safeColor(mm.color), avatar: '', status: '', v: 0, pub: mm.pub, friend: false, they: false, added: now() };
    }
    members.push(mm.id);
  }
  const before = ex ? [...ex.members] : null, oldName = ex?.name || '';
  // People leave by themselves: nobody can take someone else out of a group.
  if (before) for (const p of before) if (p !== pid && !members.includes(p)) members.push(p);
  const cv = ex || (S.convs[g.id] = { id: g.id, kind: 'group', created: num(g.created) || now(), unread: 0, read: {}, last: now() });
  Object.assign(cv, { name: str(g.name, 60).trim(), members, ver, left: !members.includes(me()) });
  const who = nameOf(pid);
  if (!before) {
    await sysMsg(cv.id, `${who} added you to ${cv.name || 'a group'}`);
    cv.unread = (cv.unread || 0) + 1;
    if (S.settings.sounds) sfx.msg();
    notify(cv.name || 'New group', `${who} added you`, cv.id);
  } else {
    for (const p of members) if (!before.includes(p)) await sysMsg(cv.id, `${who} added ${nameOf(p)}`);
    for (const p of before) if (!members.includes(p)) await sysMsg(cv.id, p === pid ? `${who} left` : `${who} removed ${nameOf(p)}`);
    if (oldName !== cv.name && cv.name) await sysMsg(cv.id, `${who} renamed the group to ${cv.name}`);
  }
  save('convs', 'contacts');
  for (const p of others(cv)) net.dial(p);
  ack(pid, d);
  paint('all');
  updateTitle();
}

/* ---------- sending ---------- */

const wireMsg = m => ({ id: m.id, conv: m.conv, from: m.from, ts: m.ts, text: m.text, reply: m.reply, file: m.file, ...(m.post ? { post: m.post } : {}) });

async function post(cv, fields) {
  const m = { id: uid(), conv: cv.id, from: me(), ts: stamp(), text: '', reply: null, file: null, re: {}, edit: 0, del: false, dl: [], ...fields };
  insert(msgsOf(cv.id), m);
  cv.last = m.ts;
  save('convs');
  await db.put('msgs', m);
  paint('feed', 'home', 'dock');
  for (const pid of others(cv)) {
    await net.durable(pid, 'm:' + m.id, { t: 'msg', m: wireMsg(m) });
    if (m.file) await net.durable(pid, 'f:' + m.file.id, { t: 'file', id: m.file.id });
    wake(pid);
  }
  return m;
}

async function shrinkImage(file) {
  try {
    const bmp = await createImageBitmap(file);
    let w = bmp.width, h = bmp.height;
    if (Math.max(w, h) <= 2048 && file.size < 1.5e6) { bmp.close?.(); return { blob: file, w, h }; }
    const k = Math.min(1, 2048 / Math.max(w, h));
    w = Math.round(w * k); h = Math.round(h * k);
    const c = Object.assign(document.createElement('canvas'), { width: w, height: h });
    const g = c.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, w, h);
    g.drawImage(bmp, 0, 0, w, h);
    bmp.close?.();
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.86));
    return { blob: blob || file, w, h };
  } catch { return { blob: file, w: 0, h: 0 }; }
}

async function sendFile(cv, file, o = {}) {
  if (file.size > MAX_FILE) { toast(`${file.name || 'That file'} is over 25 MB`); return; }
  let blob = file, w = 0, h = 0;
  let type = (file.type || 'application/octet-stream').split(';')[0];
  if (/^image\/(jpeg|png|webp)$/.test(type)) ({ blob, w, h } = await shrinkImage(file));
  else if (type === 'image/gif') { try { const b = await createImageBitmap(file); w = b.width; h = b.height; b.close?.(); } catch {} }
  // A video's size goes with it, so the chat has its space before it loads.
  else if (/^video\//.test(type) && o.w > 0 && o.h > 0) { w = Math.round(o.w); h = Math.round(o.h); }
  type = (blob.type || type).split(';')[0];
  const id = uid(), name = str(file.name, 200) || 'file';
  const local = new Blob([blob], { type: SAFE_TYPE.test(type) ? type : 'application/octet-stream' });
  await db.put('files', { id, blob: local, name, type });
  urls.set(id, URL.createObjectURL(local));
  // So their harmonie can tell if anything changed it on the way.
  const sha = await fileHash(local);
  return post(cv, { text: o.text || '', reply: o.reply || null, file: { id, name, size: local.size, type, w, h, dur: o.dur || 0, voice: !!o.voice, sha } });
}

let measuring = false;
async function submit() {
  const cv = cur();
  if (!cv || !canWrite(cv) || measuring) return;
  const ta = $('#text');
  if (S.edit) {
    // A change uses the words it adds (js/streak.js editCost); taking words out is free.
    const id = S.edit, m = findMsg(cv.id, id), text = ta.value.replace(/^\s*\n/, '').replace(/\s+$/, '');
    const need = m && text.trim() && text !== m.text ? streak.editCost(m.text, text) : 0;
    if (need && !streak.canSend(need)) { streak.outOfWords(need, { edit: true }); return; }
    S.edit = null;
    ta.value = '';
    afterType();
    if (await editMsg(id, text) && need) { streak.spend(need); bankChanged(); }
    paint('composer');
    return;
  }
  if (!ta.value.trim() && !S.tray.length) return;
  // A video or a sound file uses a word a second, a text file its words: wait
  // for its length, if it isn't known yet.
  if (S.tray.some(t => t.wait && !t.known)) {
    measuring = true;
    try { await Promise.all(S.tray.map(t => t.wait)); } finally { measuring = false; }
    if (cur() !== cv) return;
  }
  const text = ta.value.replace(/^\s*\n/, '').replace(/\s+$/, '');
  if (!text.trim() && !S.tray.length) return;
  // A message uses its words and emojis, and a few for each photo or file (js/streak.js cost).
  const need = streak.cost(text, S.tray);
  if (!streak.canSend(need)) { streak.outOfWords(need); return; }
  streak.spend(need);
  bankChanged();
  const files = S.tray.splice(0);
  const reply = S.reply?.id || null;
  S.reply = null;
  ta.value = '';
  afterType();
  delete S.drafts[cv.id];
  saveDrafts();
  paint('composer');
  scrollBottom();
  if (S.settings.sounds) sfx.out();
  for (const [i, t] of files.entries()) {
    await sendFile(cv, t.file, { reply: i === 0 ? reply : null, text: i === files.length - 1 ? text : '', w: t.w, h: t.h });
    if (t.url) URL.revokeObjectURL(t.url);
  }
  if (!files.length) fx.message(await post(cv, { text, reply }), !reply && bigEmoji(text), 'sent');
  else if (text) fx.message({ id: 'cap' + now(), text }, false, 'sent');
  scrollBottom();
}

function canWrite(cv) {
  if (cv.kind === 'group') return !cv.left;
  return !!S.contacts[others(cv)[0]]?.friend;
}

// Whether it changed.
async function editMsg(id, text) {
  const cv = cur(), m = cv && findMsg(cv.id, id);
  if (!m || m.from !== me() || m.del || !text.trim() || text === m.text) return false;
  m.text = text;
  m.edit = now();
  await db.put('msgs', m);
  paint('feed');
  for (const pid of others(cv)) net.durable(pid, 'u:' + id, { t: 'upd', conv: cv.id, id, text, ts: m.edit });
  return true;
}

async function deleteMsg(id) {
  const cv = cur(), m = cv && findMsg(cv.id, id);
  if (!m || m.from !== me()) return;
  const fid = m.file?.id;
  Object.assign(m, { del: true, text: '', file: null, re: {}, edit: now() });
  await db.put('msgs', m);
  if (fid) { db.del('files', fid); urls.delete(fid); }
  paint('feed', 'home');
  for (const pid of others(cv)) {
    await net.unqueue(pid, 'm:' + id);
    if (fid) await net.unqueue(pid, 'f:' + fid);
    net.durable(pid, 'u:' + id, { t: 'upd', conv: cv.id, id, del: true, ts: m.edit });
  }
}

async function react(id, e) {
  const cv = cur(), m = cv && findMsg(cv.id, id);
  if (!m || m.del || m.sys || !canWrite(cv)) return;
  m.re ||= {};
  const next = m.re[me()] === e ? null : e;
  const ts = now();
  (m.rt ||= {})[me()] = ts;
  if (next) m.re[me()] = next; else delete m.re[me()];
  await db.put('msgs', m);
  paint('feed');
  for (const pid of others(cv)) net.durable(pid, 'r:' + id, { t: 'react', conv: cv.id, id, e: next, ts });
}

let readT = 0;
const markReadSoon = () => { clearTimeout(readT); readT = setTimeout(markRead, 350); };
function markRead() {
  const cv = cur();
  if (!cv || document.visibilityState !== 'visible') return;
  if (S.settings.notify) clearNotes(cv.id);
  let changed = false;
  if (cv.unread) { cv.unread = 0; changed = true; }
  const last = msgsOf(cv.id).filter(m => m.from !== me() && !m.sys).at(-1)?.ts || 0;
  cv.read ||= {};
  if (last > (cv.read[me()] || 0)) {
    cv.read[me()] = last;
    changed = true;
    if (S.settings.receipts) for (const pid of others(cv)) net.send(pid, { t: 'read', conv: cv.id, ts: last });
  }
  if (changed) { save('convs'); paint('dock', 'home'); updateTitle(); }
}

let typingSent = 0;
function typed() {
  const cv = cur();
  if (!cv || !S.settings.typing || now() - typingSent < 2500 || !$('#text').value.trim() || S.edit) return;
  typingSent = now();
  for (const pid of others(cv)) net.send(pid, { t: 'typing', conv: cv.id });
}

/* ---------- friends & groups ---------- */

function addFriend(id, hint, key) {
  if (!ID_RE.test(id || '')) { toast('That does not look like a harmonie link'); return; }
  if (id === me()) { toast('That is your own link. Send it to a friend.'); return; }
  untoast('fr:' + id);
  if (S.blocked.includes(id)) { S.blocked = S.blocked.filter(x => x !== id); save('blocked'); }
  const c = S.contacts[id] ||= newContact(id);
  // The name from their link shows until their own profile replaces it (v -1 loses to any real one).
  if (hint && !c.name) Object.assign(c, { name: hint, v: -1 });
  // Kept until they confirm, so it also reaches them if what we know about them is out of date.
  if (key) c.key = key;
  delete c.declined;
  delete c.linkHeld;
  const name = dn(c) || 'your friend', already = c.friend && c.they;
  c.friend = true;
  c.ask = true; // a request sent on purpose shows on their side again
  save('contacts');
  if (net.isOnline(id)) { introduce(id); net.send(id, relPkt(c)); net.send(id, pushPktFor(id)); delete c.ask; }
  else net.poke(id);
  toast(already ? `You and ${name} are already friends` : c.they ? `You and ${name} are now friends` : c.key ? `Connecting you with ${name}…` : `Friend request sent to ${name}`, { key: 'fr:' + id });
  openConv(ensureDm(id).id);
}
const cap = t => t.charAt(0).toUpperCase() + t.slice(1);
const relPkt = c => {
  const p = { t: 'rel', f: !!c.friend, y: !!c.they };
  if (c.friend && c.key) p.k = c.key;
  if (c.friend && c.ask) p.r = 1;
  return p;
};

function acceptFriend(pid) {
  untoast('fr:' + pid);
  const c = S.contacts[pid];
  if (!c) return;
  c.friend = true;
  delete c.declined;
  delete c.linkHeld;
  save('contacts');
  pinNow(pid);
  introduce(pid);
  net.send(pid, relPkt(c));
  net.send(pid, pushPktFor(pid));
  posts.prefsChanged();
  posts.connected(pid);
  closeSheet();
  openConv(ensureDm(pid).id);
  updateTitle();
}

// Declining hides the request without telling them. Blocking is a separate choice.
function declineFriend(pid) {
  untoast('fr:' + pid);
  const c = S.contacts[pid];
  if (!c) return;
  c.declined = true;
  save('contacts');
  closeSheet();
  if (S.conv === dmId(pid)) goHome(); else paint('all');
  updateTitle();
  toast(`Request from ${dn(c) || 'them'} declined`, { key: 'fr:' + pid, action: 'Undo', onAction: () => { delete c.declined; save('contacts'); paint('all'); updateTitle(); } });
}

function resendRequest(pid) {
  const c = S.contacts[pid];
  if (!c) return;
  c.friend = true;
  c.ask = true;
  save('contacts');
  if (net.isOnline(pid)) { net.send(pid, relPkt(c)); delete c.ask; }
  else net.poke(pid);
  toast(net.isOnline(pid) ? `Request sent again to ${dn(c) || 'your friend'}` : `${cap(dn(c) || 'your friend')} gets your request when they are next online`, { key: 'fr:' + pid });
  paint('dock', 'top', 'feed', 'home');
}

function cancelRequest(pid) {
  const c = S.contacts[pid];
  if (!c) return;
  c.friend = false;
  delete c.key;
  delete c.ask;
  save('contacts');
  net.send(pid, relPkt(c));
  closeSheet();
  if (S.conv === dmId(pid)) goHome(); else paint('all');
  toast('Friend request cancelled', { key: 'fr:' + pid });
}

function blockPerson(pid) {
  const c = S.contacts[pid];
  if (c) { c.wasFriend = !!c.friend; c.friend = false; delete c.key; delete c.ask; }
  net.send(pid, { t: 'rel', f: false });
  if (!S.blocked.includes(pid)) S.blocked.push(pid);
  save('contacts', 'blocked');
  net.hangUp(pid);
  posts.tidy();
  posts.prefsChanged();
  dropMac(pid);
  pushRenew();
  closeSheet();
  if (S.conv === dmId(pid)) goHome(); else paint('all');
  updateTitle();
}

// Unblocking undoes the block: someone who was your friend is your friend again.
function unblockPerson(pid) {
  S.blocked = S.blocked.filter(x => x !== pid);
  const c = S.contacts[pid];
  if (c?.wasFriend) { c.friend = true; delete c.declined; }
  if (c) delete c.wasFriend;
  save('blocked', 'contacts');
  posts.prefsChanged();
  if (net.isOnline(pid) && c) net.send(pid, relPkt(c)); else net.dial(pid);
  paint('all');
  updateTitle();
}

function removeFriend(pid) {
  const c = S.contacts[pid];
  if (!c) return;
  c.friend = false;
  delete c.key;
  delete c.ask;
  save('contacts');
  net.send(pid, relPkt(c));
  posts.prefsChanged();
  dropMac(pid);
  pushRenew();
  closeSheet();
  if (S.conv === dmId(pid)) goHome(); else paint('all');
}

const wireConv = cv => ({
  id: cv.id, name: cv.name || '', created: cv.created, ver: cv.ver,
  members: cv.members.map(p => {
    const c = contact(p) || {};
    return { id: p, name: c.name || '', color: c.color, pub: p === me() ? S.keys.pub : c.pub };
  }),
});

async function pushConv(cv, extra = []) {
  const pkt = { t: 'conv', c: wireConv(cv) };
  for (const p of new Set([...others(cv), ...extra])) if (p !== me()) await net.durable(p, 'c:' + cv.id, pkt);
}

async function createGroup(name, ids) {
  const cv = { id: 'g:' + uid(), kind: 'group', name: name.trim().slice(0, 60), members: [me(), ...ids], created: now(), ver: now(), unread: 0, read: {}, last: now() };
  S.convs[cv.id] = cv;
  save('convs');
  await sysMsg(cv.id, `You started ${cv.name || 'this group'}`);
  await pushConv(cv);
  for (const p of ids) net.dial(p);
  openConv(cv.id);
}

async function updateGroup(cv, change) {
  const before = [...cv.members];
  change(cv);
  cv.ver = Math.max(now(), (cv.ver || 0) + 1);
  save('convs');
  await pushConv(cv, before);
  paint('all');
}

async function leaveGroup(cv) {
  if (rtc.call.conv === cv.id) rtc.leave();
  await updateGroup(cv, c => { c.members = c.members.filter(p => p !== me()); c.left = true; });
  await sysMsg(cv.id, 'You left the group');
  closeSheet();
}

/* ---------- calls ---------- */

const callHooks = {
  get me() { return me(); },
  parts: cid => new Set(S.calls[cid]?.keys() || []),
  allowed: (pid, cid) => canPost(pid, cid) && net.isOnline(pid) && !devHeld(pid),
  saw(pid, cid) {
    const m = S.calls[cid] ||= new Map();
    if (!m.has(pid)) { m.set(pid, { m: {}, since: now() }); paint('banner', 'stage', 'dock'); }
  },
  announce: (cid, inCall) => announce(cid, inCall),
  changed: () => { if (!rtc.call.conv) meterStop(); paint('stage', 'banner', 'dock', 'top'); },
  warn: t => toast(t),
  alert: (k, pid, d) => { if (S.contacts[pid]) guard.report(k, pid, d); },
  noMedia: (kind, e, joining, retry) => toast((joining ? 'You joined to listen only. ' : '') + mediaHelp(kind, e),
    { key: 'nomedia', ms: 15000, ...(retry ? { action: 'Try again', onAction: retry } : {}) }),
  talk: map => { for (const [pid, on] of Object.entries(map)) $(`#stage [data-tile="${pid}"]`)?.classList.toggle('talk', on); },
  needsTap: () => toast('Tap anywhere to turn on call sound', { action: 'Turn on', onAction: () => {} }),
  // Once per phone: calls have their own volume, set with the buttons during a call.
  phoneCall() {
    try {
      if (localStorage.getItem('harmonie.callVol')) return;
      localStorage.setItem('harmonie.callVol', '1');
    } catch { return; }
    setTimeout(() => toast('Phones keep a separate volume for calls: press volume up during a call to make it louder', { ms: 9000 }), 1500);
  },
};

// Why the microphone or camera can't be used, and what to do about it.
function mediaHelp(kind, e) {
  const what = kind === 'cam' ? 'camera' : 'microphone', What = cap(what), ua = navigator.userAgent, name = e?.name || '';
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1), android = /Android/.test(ua);
  const inApp = /FBAN|FBAV|FB_IAB|Instagram|Snapchat|TikTok|musical_ly|Line\/|MicroMessenger|LinkedInApp|Pinterest|GSA\//i.test(ua);
  if (!navigator.mediaDevices?.getUserMedia || inApp) return `This browser can’t use your ${what}. Open harmonie in ${ios ? 'Safari' : 'Chrome'} itself, not inside another app.`;
  if (['NotAllowedError', 'SecurityError', 'PermissionDeniedError'].includes(name)) {
    // Safari won't ask again in the same page after a no: then only reopening helps.
    return `harmonie isn’t allowed to use your ${what}. ` + (ios
      ? `In Safari, tap aA in the address bar → Website Settings → ${What} → Allow. For harmonie on your Home Screen: Settings → Safari → ${What} → Ask or Allow. Then try again (if it doesn’t ask, reopen harmonie).`
      : (android ? `Tap the icon left of the address → Permissions → ${What} → Allow.`
        : `Click the icon left of the address bar and allow the ${what}.`) + ' Then try again.');
  }
  if (['NotFoundError', 'OverconstrainedError', 'DevicesNotFoundError'].includes(name)) return `No ${what} found on this device.`;
  if (['NotReadableError', 'TrackStartError', 'AbortError'].includes(name)) return `Your ${what} is busy: another app or tab is using it (a phone call?). Close that, then try again.`;
  return `Could not use your ${what}.`;
}

function callSince(cid) {
  let s = rtc.call.conv === cid ? rtc.call.since : Infinity;
  for (const v of S.calls[cid]?.values() || []) s = Math.min(s, v.since || Infinity);
  return Number.isFinite(s) ? s : now();
}
const callPkt = (cid, inCall) => ({ t: 'call', conv: cid, in: inCall, since: callSince(cid), m: rtc.media() });
const cleanMedia = m => ({ mic: m?.mic !== false, cam: !!m?.cam, scr: !!m?.scr });

const announced = {};
let noAnswerT = 0;
function announce(cid, inCall) {
  const cv = S.convs[cid];
  if (!cv) return;
  const pkt = callPkt(cid, inCall);
  for (const p of others(cv)) net.send(p, pkt);
  if (inCall !== !!announced[cid]) {
    announced[cid] = inCall;
    if (S.settings.sounds) (inCall ? sfx.join : sfx.leave)();
  }
  if (!inCall) { clearTimeout(noAnswerT); stopDialing(); missedByPush(cid); }
  callLog(cid, me());
  checkState(true);
}

const logged = {};
function callLog(cid, by, since) {
  const active = callActive(cid);
  if (active && !logged[cid]) {
    logged[cid] = now();
    const late = since && now() - since > 15000;
    sysMsg(cid, by === me() ? 'You started a call' : late ? `${nameOf(by)} is in a call` : `${nameOf(by)} started a call`, 'call');
  } else if (!active && logged[cid]) {
    const len = Math.round((now() - logged[cid]) / 60000);
    delete logged[cid];
    sysMsg(cid, `Call ended · ${len < 1 ? 'under a minute' : len + ' min'}`, 'call');
  }
}

function gotCall(pid, d) {
  if (!canPost(pid, d.conv)) return;
  const cid = d.conv, map = S.calls[cid] ||= new Map();
  if (d.in) {
    const isNew = !map.has(pid), wasActive = callActive(cid);
    map.set(pid, { m: cleanMedia(d.m), since: Math.min(num(d.since) || now(), now()) });
    S.woke[cid]?.pids.delete(pid);
    if (S.dialing?.conv === cid && S.dialing.pid === pid) stopDialing();
    if (isNew && !wasActive) callStarted(cid, pid, num(d.since));
    else if (isNew && rtc.call.conv === cid && S.settings.sounds) sfx.join();
  } else {
    const left = map.delete(pid), mine = rtc.call.conv === cid;
    // In a 1:1 call, the other person hanging up ends the call for both.
    const hangUp = left && mine && !map.size && S.convs[cid]?.kind === 'dm';
    if (left && mine && !hangUp && S.settings.sounds) sfx.leave();
    if (!map.size) delete S.calls[cid];
    if (S.ring?.conv === cid && !S.calls[cid]) stopRing(true);
    if (hangUp) rtc.leave();
  }
  if (!S.calls[cid]?.size) delete S.calls[cid];
  callLog(cid, pid, num(d.since));
  rtc.mesh();
  paint('banner', 'stage', 'dock', 'top', 'home');
}

function dropFromCall(cid, pid) {
  const map = S.calls[cid];
  if (!map?.delete(pid)) return;
  if (!map.size) delete S.calls[cid];
  if (S.ring?.conv === cid && !S.calls[cid]) stopRing(true);
  callLog(cid, pid);
}

// A call that just started rings. One that has been going on for a while
// doesn't: the banner above the chat offers to join it.
function callStarted(cid, pid, since) {
  const cv = S.convs[cid];
  if (!cv || rtc.call.conv === cid) return;
  if (S.answer?.conv === cid) { answered(); joinCall(cid, false, true); return; }
  if (cv.muted) return;
  if (!since || now() - since < 60000) ring(cid, pid);
}

function gotDecline(pid, d) {
  const cv = S.convs[d.conv];
  if (!cv || cv.kind !== 'dm' || !canPost(pid, d.conv)) return;
  S.woke[d.conv]?.pids.delete(pid);
  if (rtc.call.conv === d.conv && !S.calls[d.conv]?.size) {
    rtc.leave();
    toast(`${nameOf(pid)} can't talk right now`);
  }
}

/* ---------- waking friends by push ----------
   When a friend's harmonie is closed, or paused on a phone, a message or call
   wakes it through the push relay (js/push.js, push-relay/worker.js). Friends
   pass each other their push addresses when they connect. */

const pushPkt = pid => (notesOn() && S.push?.sub && S.push.vapid && S.push.inbox
  ? { t: 'push', s: { ...S.push.sub, k: S.push.vapid, b: S.push.inbox.pub, m: macFor(pid) } }
  : { t: 'push', off: true });
// A key for each friend who may wake this device, so its notifications show
// only what really comes from them (push.pushMac, sw.js).
function macFor(pid) {
  const mk = S.push.mk ||= {};
  if (!mk[pid]) { mk[pid] = push.macKey(); save('push'); mirrorSoon(); }
  return mk[pid];
}
function dropMac(pid) {
  if (!S.push?.mk?.[pid]) return;
  delete S.push.mk[pid];
  save('push');
  mirrorSoon();
}
// Who may wake this device: friends, and people you share a group with.
const mayWake = pid => !S.blocked.includes(pid) && (mutual(pid) || coMember(pid));
// Who may connect to this device directly, and so see its internet address:
// friends and groups, unless you let anyone.
const directOk = pid => S.settings.hideAddr === false ? !S.blocked.includes(pid) : mayWake(pid);
const pushPktFor = pid => (mayWake(pid) ? pushPkt(pid) : { t: 'push', off: true });
const sharePush = () => { for (const pid of onlinePeers()) net.send(pid, pushPktFor(pid)); };

function gotPush(pid, d) {
  const c = S.contacts[pid], s = d.s;
  if (d.off || !s || typeof s !== 'object') { if (c.push) { delete c.push; save('contacts'); } return; }
  const k = s.k || {};
  if (typeof s.e !== 'string' || s.e.length > 1000 || !push.SERVICE.test(s.e) || !push.isKey(s.p, 65) || !push.isKey(s.a, 16)
    || !push.isKey(k.x, 32) || !push.isKey(k.y, 32) || !push.isKey(k.d, 32) || !push.isKey(s.b, 65)) return;
  const next = { e: s.e, p: s.p, a: s.a, k: { x: k.x, y: k.y, d: k.d }, b: s.b, ...(push.isKey(s.m, 32) ? { m: s.m } : {}) };
  if (JSON.stringify(next) === JSON.stringify(c.push)) return;
  if (next.e !== c.push?.e) c.pushAt = now();
  c.push = next;
  save('contacts');
}

// Sends a push to a friend's device. keep: packets their app should take in,
// newest first; as many as fit go along, sealed for their app and signed.
async function pushTo(pid, data, opts = {}, keep = []) {
  const c = S.contacts[pid], to = c?.push;
  if (!to || S.blocked.includes(pid)) return 'none';
  const cv = S.convs[data.c];
  const d = { h: 1, f: me(), n: S.me.name, ...data };
  if (cv?.kind === 'group') d.g = cv.name || 'a group';
  if (to.m) d.a = 'x'.repeat(43); // its room, for the code that goes last
  for (let n = Math.min(keep.length, 20); n > 0; n--) {
    const body = JSON.stringify({ to: pid, from: me(), at: now(), p: keep.slice(0, n) });
    d.b = await push.seal(to.b, JSON.stringify({ body, sig: await sign('harmonie-push/1|' + body) }));
    if (push.size(d) <= push.MAX) break;
    delete d.b;
  }
  if (to.m) d.a = await push.pushMac(to.m, d);
  let res = await push.send(to, d, opts);
  // Google's push service says a brand-new address doesn't exist (410) for about
  // ten seconds. One that has never worked yet and arrived in the last two
  // minutes isn't gone, it's not there yet: try again, and keep it.
  const fresh = () => c.pushOk !== to.e && now() - (c.pushAt || 0) < 120000;
  for (let i = 0; res.r === 'gone' && fresh() && c.push === to && i < 3; i++) {
    await sleep(5000 * (i + 1));
    res = await push.send(to, d, opts);
  }
  if (res.r === 'sent') c.pushOk = to.e;
  c.pushRes = { r: res.r, why: res.why, at: now() };
  if (res.r === 'gone' && c.push === to && !fresh()) delete c.push;
  save('contacts');
  return res.r;
}

// A message their harmonie hasn't confirmed after a few seconds: wake it.
const wakeT = {};
function wake(pid, ms) {
  if (!S.contacts[pid]?.push) return;
  clearTimeout(wakeT[pid]);
  wakeT[pid] = setTimeout(() => wakeNow(pid), ms ?? (!net.isOnline(pid) ? 400 : net.route(pid) === 'direct' ? 4000 : 8000));
}
async function wakeNow(pid) {
  const c = S.contacts[pid];
  if (!c?.push) return;
  const waiting = (await net.queuedFor(pid)).filter(e => e.pkt?.t === 'msg' && e.pkt.m).reverse();
  const last = waiting[0];
  if (!last || last.ts <= (c.pushed || 0)) return; // nothing new since the last push
  const m = last.pkt.m;
  const r = await pushTo(pid, { t: 'msg', c: m.conv, x: snippet(m), s: m.ts }, { ttl: 7 * 86400, urgency: 'high', topic: 'msgs' },
    waiting.map(e => ({ ...e.pkt, k: e.key })));
  if (r === 'sent') { c.pushed = last.ts; save('contacts'); }
}

// Our call: friends whose harmonie doesn't ring within a few seconds (closed,
// or paused on a phone) get a push that rings.
function ringByPush(cv, video) {
  const since = callSince(cv.id); // the time the call itself carries, so both ends name it alike
  for (const pid of others(cv)) {
    if (!S.contacts[pid]?.push || S.blocked.includes(pid)) continue;
    const go = async () => {
      if (rtc.call.conv !== cv.id || S.calls[cv.id]?.has(pid) || S.rang[cv.id]?.has(pid)) return;
      if (await pushTo(pid, { t: 'call', c: cv.id, v: video ? 1 : 0, s: since }, { ttl: 60, urgency: 'high', topic: 'call' }) !== 'sent') return;
      if (rtc.call.conv !== cv.id) return;
      const w = S.woke[cv.id] ||= { pids: new Set(), video, since };
      w.pids.add(pid);
      if (cv.kind === 'dm' && !S.calls[cv.id]?.size) noAnswer(cv.id, 60000); // waking up takes a moment
    };
    if (net.isOnline(pid)) setTimeout(go, 3000); else go();
  }
}
// A call rung by push that wasn't answered: their notification turns into a missed call.
function missedByPush(cid) {
  const w = S.woke[cid];
  delete S.woke[cid];
  if (!w?.pids.size || S.convs[cid]?.kind !== 'dm') return;
  for (const pid of w.pids) {
    pushTo(pid, { t: 'end', c: cid, v: w.video ? 1 : 0, s: w.since }, { ttl: 7 * 86400, topic: 'call' },
      [{ t: 'missed', conv: cid, video: !!w.video, at: w.since }]);
  }
}

// What came by push while harmonie was closed: opened with this device's inbox
// key, checked against the sender's own signature, then taken in quietly.
// live: it just came in, so a message pops up as any other would (the service
// worker shows no notification while harmonie is in front).
let importing = false, importAgain = false, importLive = false;
async function importInbox(live = false) {
  importLive ||= live;
  if (importing) { importAgain = true; return; }
  importing = true;
  try {
    do {
      importAgain = false;
      const l = importLive;
      importLive = false;
      await takeIn(l);
    } while (importAgain);
  } finally { importing = false; }
}
async function takeIn(live) {
  if (!S.push?.inbox || !push.supported()) return;
  for (const e of await push.takeInbox().catch(() => [])) {
    const text = await push.unseal(S.push.inbox, e.b);
    if (!text) continue;
    try {
      const { body, sig } = JSON.parse(text), o = JSON.parse(body), pid = o.from, c = S.contacts[pid];
      if (o.to !== me() || !c?.pub || S.blocked.includes(pid) || !Array.isArray(o.p)) continue;
      if (!(await verify(c.pub, 'harmonie-push/1|' + body, sig))) { guard.report('forged', pid, { what: 'push' }); continue; }
      for (const p of o.p.slice(0, 50)) {
        if (p?.t === 'msg') await gotMsg(pid, p, !(live && front()));
        else if (p?.t === 'missed') await gotMissed(pid, p, live);
      }
    } catch (err) { console.warn('harmonie: a push could not be read', err); }
  }
}
async function gotMissed(pid, p, live) {
  const cid = p.conv, cv = S.convs[cid];
  if (!cv || cv.kind !== 'dm' || !canPost(pid, cid)) return;
  // The call you answered on its notification ended just now (an older one may wait here too).
  if (live && S.answer?.conv === cid && !callActive(cid)) { answered(); toast('The call has ended'); }
  const at = Math.min(num(p.at) || now(), now());
  // It may have rung here too, and been noted then. (Lines from before version 10 have no call time.)
  if (msgsOf(cid).some(m => m.sys && m.kind === 'missed' && (m.call ? Math.abs(m.call - at) < 50 : Math.abs(m.ts - at) < 180000))) return;
  const m = { id: uid(), conv: cid, from: 'sys', sys: true, kind: 'missed', ts: at, call: at, text: `Missed ${p.video ? 'video' : 'voice'} call from ${nameOf(pid)}` };
  insert(msgsOf(cid), m);
  await db.put('msgs', m);
  if (S.conv !== cid || document.visibilityState !== 'visible') cv.unread = (cv.unread || 0) + 1;
  cv.last = Math.max(cv.last || 0, at);
  save('convs');
  paint('feed', 'dock', 'home');
  updateTitle();
}

// This device's push address: made when notifications go on, checked each
// time harmonie opens, and passed to friends when it changes. The work on it
// runs one piece at a time, in order.
let pushErr = '', pushFailed = 0, pushSlow = 0, pushWait = 0, pushQ = Promise.resolve(), pushNext = null;
const pushSerial = fn => (pushQ = pushQ.then(fn, fn));
// Asked for while a check waits its turn: that one will do.
const pushCheck = () => (pushNext ||= pushSerial(() => { pushNext = null; return checkPush(); }));
async function checkPush() {
  if (!push.supported() || !notesOn()) return paintPushNote();
  try {
    if (!S.push?.vapid || !S.push?.inbox) { S.push = { ...(S.push || {}), ...(await push.newKeys()) }; save('push'); }
    await push.shared.del('kv', 'resub').catch(() => {});
    const sub = await push.subscribe(S.push.vapid, S.push.sub);
    pushErr = '';
    pushSlow = 0;
    const was = S.push.sub;
    if (!was || sub.e !== was.e || sub.p !== was.p || sub.a !== was.a) {
      S.push.sub = sub;
      save('push');
      sharePush();
    }
  } catch (e) {
    pushErr = String(e?.message || e);
    pushFailed = Date.now();
    console.warn('harmonie: no push address', e);
    // The first time can be slow (Chrome took up to 29 s on a new profile, and
    // harmonie's helper may still be installing). The browser keeps at it: look again soon.
    if (/didn’t answer|isn’t running/.test(pushErr) && pushSlow < 3) {
      clearTimeout(pushWait);
      pushWait = setTimeout(() => { pushWait = 0; pushCheck(); }, 30000 * 2 ** pushSlow++);
    }
  }
  paintPushNote();
}
// Coming forward checks again, but not every time once it has failed.
function pushCheckSoon() { if (!pushErr || Date.now() - pushFailed > 10 * 60000) pushCheck(); }
// Why there is no push address, in words.
const pushWhy = () => /permission denied|NotAllowed/i.test(pushErr) ? 'this browser doesn’t allow it here (private and incognito windows can’t have it)'
  : /isn’t one harmonie knows/.test(pushErr) ? pushErr
  : /service worker/.test(pushErr) ? 'harmonie’s helper for working offline isn’t running. Reload harmonie and try again'
  : 'this browser’s push service isn’t available right now';
const pushOff = () => pushSerial(async () => {
  const had = !!S.push?.sub;
  if (had) { S.push.sub = null; save('push'); }
  await push.unsubscribe().catch(() => {});
  if (had) sharePush();
  paintPushNote();
});
// Someone you blocked or removed has this device's push address: make a new one.
const pushRenew = () => pushSerial(async () => {
  if (!S.push?.sub || !push.supported()) return;
  try {
    await push.unsubscribe();
    S.push.vapid = (await push.newKeys()).vapid;
    S.push.sub = null;
    save('push');
  } catch {}
}).then(() => pushCheck());
// What the service worker needs to word notifications. It can't use your
// password, so it gets no names and no IDs: muted chats go as hashes.
const chatCodes = new Map();
const chatCode = id => { if (!chatCodes.has(id)) chatCodes.set(id, push.chatHash(id)); return chatCodes.get(id); };
let mirrored = '';
async function mirrorPrefs() {
  if (!push.supported() || !S.me) return;
  try {
    const s = S.settings, muted = await Promise.all(Object.values(S.convs).filter(cv => cv.muted).map(cv => chatCode(cv.id)));
    // The key that makes each friend's notification believable, with the chats
    // it may be about: as codes, like muted chats, never their name or ID.
    const groups = Object.values(S.convs).filter(cv => cv.kind === 'group' && !cv.left);
    const keys = await Promise.all(Object.entries(S.push?.mk || {}).filter(([pid]) => mayWake(pid))
      .map(async ([pid, m]) => ({ m, c: await Promise.all([dmId(pid), ...groups.filter(cv => cv.members.includes(pid)).map(cv => cv.id)].slice(0, 60).map(chatCode)) })));
    const prefs = { preview: s.preview !== false, sounds: !!s.sounds, muted, keys }, j = JSON.stringify(prefs);
    if (j === mirrored) return;
    await push.shared.put('kv', prefs, 'prefs');
    mirrored = j;
  } catch {}
}
let mirrorT = 0;
const mirrorSoon = () => { clearTimeout(mirrorT); mirrorT = setTimeout(() => { mirrorT = 0; mirrorPrefs(); }, 800); };
// Closing harmonie: a friend's new key goes to the service worker now, not in a moment.
const mirrorNow = () => { if (!mirrorT) return; clearTimeout(mirrorT); mirrorT = 0; mirrorPrefs(); };
async function pushStart() {
  if (!push.supported()) return;
  mirrorPrefs();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { importInbox(); pushCheckSoon(); } });
  await importInbox();
  await pushCheck();
  // Messages that didn't get their push before harmonie closed.
  for (const c of Object.values(S.contacts)) if (c.push && !S.blocked.includes(c.id)) wake(c.id, 15000);
}

const pushOn = () => push.supported() && notesOn() && !!S.push?.sub;
function pushNoteHtml() {
  if (!push.supported()) return '';
  if (!notesOn()) return 'Notifications also come when harmonie is closed, once they’re on.';
  if (pushOn()) return 'They also come when harmonie is closed, from friends who have harmonie 10 or newer. <button class="link" data-x="pushtest">Send a test</button>';
  if (pushErr && pushWait) return 'Setting up notifications for when harmonie is closed. It’s taking a while: harmonie keeps trying.';
  return pushErr ? `Notifications when harmonie is closed couldn’t be set up: ${esc(pushWhy())}.` : 'Setting up notifications for when harmonie is closed…';
}
function paintPushNote() {
  const el = $('#pushNote');
  if (el) el.innerHTML = pushNoteHtml();
}
async function pushTest() {
  if (!pushOn()) return;
  const send = () => push.send({ ...S.push.sub, k: S.push.vapid }, { h: 1, t: 'test', s: now() }, { ttl: 60, urgency: 'high' });
  let r = await send();
  // Google's push service doesn't know a brand-new address for about ten seconds.
  for (let i = 0; r.r === 'gone' && i < 4; i++) {
    if (!i) toast('The push service is still setting up this device. Trying again in a few seconds…', { ms: 6000 });
    await sleep(i < 2 ? 5000 : 10000);
    if (!pushOn()) return;
    r = await send();
  }
  if (r.r === 'sent') toast('Test sent. A notification should appear in a moment.');
  else if (r.r === 'gone') toast('The test didn’t go through: the push service doesn’t know this device. Turn notifications off and on again.', { ms: 8000 });
  else toast(`The test didn’t go through: ${r.why || r.r}`, { ms: 8000 });
}

/* ---------- ringing ---------- */

// An incoming call fills the screen and rings until it is answered, declined
// or given up on after 45 seconds. Out of sight, a notification rings too.
const QUICK = ['Can’t talk right now. I’ll call you back.', 'I’ll call you back in a few minutes.', 'Can you write instead?'];
function ring(cid, from) {
  if (S.ring) return;
  const cv = S.convs[cid], c = contact(from), group = cv.kind === 'group';
  const video = !!S.calls[cid]?.get(from)?.m?.cam, busy = !!rtc.call.conv;
  const who = nameOf(from), img = safeImg(c?.avatar);
  const what = group ? `${firstName(who)} started a call` : `harmonie ${video ? 'video' : 'voice'} call`;
  const el = document.createElement('div');
  el.className = 'callin';
  el.style.setProperty('--c', safeColor(c?.color));
  el.setAttribute('role', 'alertdialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-labelledby', 'ciName');
  el.setAttribute('aria-describedby', 'ciWhat');
  el.innerHTML = `${img ? `<div class="ci-bg" style="background-image:url('${img}')"></div>` : ''}
    <div class="ci-in">
    <div class="ci-body">
      <p class="ci-what" id="ciWhat">${icon(group ? 'users' : video ? 'video' : 'phone')}${esc(what)}</p>
      <div class="ci-av"><i></i><i></i><i></i>${group ? convAv(cv, 132) : avatar(c, 132)}</div>
      <h2 id="ciName">${esc(group ? convName(cv) : who)}</h2>
      <p class="ci-sub">${busy ? 'Answering ends the call you’re in' : group ? 'Join the call?' : video ? 'wants to see you' : 'is calling you'}</p>
    </div>
    <div class="ci-foot">
      ${group ? '' : `<button class="ci-msg" data-x="msg" aria-expanded="false">${icon('chat')}Reply with a message</button>
      <div class="ci-quick" hidden>${QUICK.map((q, i) => `<button data-q="${i}">${esc(q)}</button>`).join('')}<button data-q="write">Write your own…</button></div>`}
      <div class="ci-acts">
        <span><button class="cbig red" data-x="no" aria-label="${group ? 'Not now' : 'Decline'}">${icon(group ? 'x' : 'hangup')}</button><small aria-hidden="true">${group ? 'Not now' : 'Decline'}</small></span>
        <span><button class="cbig green" data-x="yes" aria-label="${group ? 'Join' : 'Answer'}">${icon('phone')}</button><small aria-hidden="true">${group ? 'Join' : 'Answer'}</small></span>
        <span><button class="cbig green" data-x="video" aria-label="${group ? 'Join' : 'Answer'} with video">${icon('video')}</button><small aria-hidden="true">Video</small></span>
      </div>
    </div>
    </div>`;
  el.addEventListener('click', e => {
    const q = e.target.closest('[data-q]');
    if (q) { quickReply(cid, q.dataset.q); return; }
    const x = e.target.closest('[data-x]')?.dataset.x;
    if (x === 'no') stopRing(false, true);
    else if (x === 'yes' || x === 'video') joinCall(cid, x === 'video');
    else if (x === 'msg') {
      const box = el.querySelector('.ci-quick'), b = el.querySelector('.ci-msg');
      box.hidden = !box.hidden;
      el.classList.toggle('quick', !box.hidden);
      b.setAttribute('aria-expanded', !box.hidden);
      if (!box.hidden) box.querySelector('button').focus();
    }
  });
  el.addEventListener('keydown', e => {
    // Escape only silences it here, without telling the caller no.
    if (e.key === 'Escape') { e.stopPropagation(); stopRing(false, false); return; }
    if (e.key !== 'Tab') return;
    const f = [...el.querySelectorAll('button')].filter(b => b.offsetParent), i = f.indexOf(document.activeElement);
    if (e.shiftKey ? i <= 0 : i === f.length - 1) { e.preventDefault(); f.at(e.shiftKey ? -1 : 0).focus(); }
  });
  closeMenu();
  document.body.append(el);
  for (const id of ['#shell', '#layer']) $(id).inert = true;
  requestAnimationFrame(() => el.querySelector('[data-x=yes]').focus({ preventScroll: true }));
  const sound = busy ? 'wait' : 'ring';
  S.ring = {
    conv: cid, from, el, video, sound, flash: false, n: 0, since: S.calls[cid]?.get(from)?.since || now(),
    title: group ? `📞 Call in ${convName(cv)}` : `📞 ${who} is calling…`,
    timer: setInterval(ringTick, 1300),
    until: setTimeout(() => stopRing(true, false), 45000),
  };
  if (S.settings.sounds) startLoop(sound);
  ringTick();
  // Their screen then says Ringing…, and they know not to ring us by push.
  net.send(from, { t: 'ringing', conv: cid });
  if (!front()) {
    notify(group ? convName(cv) : who, group ? `${who} started a call` : `Incoming ${video ? 'video' : 'voice'} call`, 'call:' + cid, {
      sticky: true, icon: photoOf(from), vibrate: [500, 250, 500, 250, 500],
      actions: [{ action: 'answer', title: group ? 'Join' : 'Answer' }, { action: 'decline', title: group ? 'Not now' : 'Decline' }],
    });
  }
}

// Flashes the tab title, and buzzes phones that can, in time with the ring.
function ringTick() {
  const r = S.ring;
  if (!r) return;
  r.flash = !r.flash;
  updateTitle();
  if (r.n++ % 2 === 0 && document.visibilityState === 'visible' && navigator.userActivation?.hasBeenActive !== false) {
    try { navigator.vibrate?.([500, 250, 500]); } catch {}
  }
}

function stopRing(missed, declined) {
  const r = S.ring;
  if (!r) return;
  S.ring = null;
  clearInterval(r.timer);
  clearTimeout(r.until);
  stopLoop(r.sound);
  try { navigator.vibrate?.(0); } catch {}
  for (const id of ['#shell', '#layer']) $(id).inert = false;
  r.el.classList.add('out');
  setTimeout(() => r.el.remove(), 220);
  clearNotes('call:' + r.conv);
  const cv = S.convs[r.conv];
  if (cv?.kind === 'dm') {
    if (declined) net.send(r.from, { t: 'decline', conv: r.conv });
    if (missed) {
      sysMsg(r.conv, `Missed call from ${nameOf(r.from)}`, 'missed', { call: r.since });
      if (S.conv !== r.conv || document.visibilityState !== 'visible') { cv.unread = (cv.unread || 0) + 1; save('convs'); }
      if (!front()) notify(nameOf(r.from), `Missed ${r.video ? 'video' : 'voice'} call`, r.conv, { icon: photoOf(r.from) });
    }
  }
  updateTitle();
  paint('dock', 'home');
}

// Declines with a ready-made message, or opens the chat to write one.
async function quickReply(cid, q) {
  stopRing(false, true);
  const cv = S.convs[cid];
  if (!cv) return;
  if (q === 'write') { openConv(cid); setTimeout(() => $('#text')?.focus(), 80); return; }
  const need = streak.cost(QUICK[+q]);
  if (!streak.canSend(need)) { streak.outOfWords(need); return; }
  streak.spend(need);
  bankChanged();
  await post(cv, { text: QUICK[+q] });
  toast(`Sent: ${QUICK[+q]}`);
}

// Answer or decline from the call's notification, or open what one is about.
function fromNote(d) {
  const tag = d?.open, act = d?.act;
  if (typeof tag !== 'string') return;
  if (!tag.startsWith('call:')) { openFromTag(tag); return; }
  const cid = tag.slice(5), ringing = S.ring?.conv === cid;
  if (act === 'decline') { if (ringing) stopRing(false, true); return; }
  if (act === 'answer' && (ringing || callActive(cid))) { joinCall(cid, false, true); return; }
  if (act === 'answer' && S.convs[cid]) answerWhenThere(cid);
  if (!ringing) openFromTag(cid);
}

// Answered on the notification of a call harmonie didn't know about yet (it was
// closed): join as soon as the caller's harmonie is reached.
let answerT = 0;
function answerWhenThere(cid) {
  S.answer = { conv: cid };
  toast('Connecting to the call…', { key: 'answer', ms: 40000 });
  clearTimeout(answerT);
  answerT = setTimeout(() => {
    if (S.answer?.conv !== cid) return;
    answered();
    toast('The call has ended');
  }, 40000);
}
function answered() {
  S.answer = null;
  clearTimeout(answerT);
  untoast('answer');
}

// Calling someone: their tile says Calling… until their harmonie rings, then
// Ringing…, with a soft ringback, until they answer.
function gotRinging(pid, d) {
  if (!canPost(pid, d.conv)) return;
  (S.rang[d.conv] ||= new Set()).add(pid);
  S.woke[d.conv]?.pids.delete(pid);
  const g = S.dialing;
  if (!g || g.conv !== d.conv || g.pid !== pid || g.ringing || rtc.call.conv !== d.conv) return;
  g.ringing = true;
  if (S.settings.sounds) startLoop('back');
  paint('stage');
}
function stopDialing() {
  if (!S.dialing) return;
  S.dialing = null;
  stopLoop('back');
  paint('stage');
}

async function startCall(video) {
  const cv = cur();
  if (!cv) return;
  if (callActive(cv.id)) { joinCall(cv.id, video); return; }
  if (!streak.canCall()) { streak.outOfCalls(); return; }
  if (cv.kind === 'dm') {
    const pid = others(cv)[0];
    if (!mutual(pid)) { toast('You can call once you are both friends'); return; }
    if (!net.isOnline(pid) && !S.contacts[pid]?.push) { toast(`${known(pid) || 'Your friend'} is offline right now`); return; }
  } else if (cv.left) return;
  await rtc.join(cv.id, { video });
  deviceLists();
  watchCall(cv.id);
  if (rtc.call.conv !== cv.id || S.calls[cv.id]?.size) return;
  S.rang[cv.id] = new Set();
  if (cv.kind === 'dm') {
    S.dialing = { conv: cv.id, pid: others(cv)[0], ringing: false };
    paint('stage');
    noAnswer(cv.id, 45000);
  }
  ringByPush(cv, video);
}

function noAnswer(cid, ms) {
  clearTimeout(noAnswerT);
  noAnswerT = setTimeout(() => {
    if (rtc.call.conv === cid && !S.calls[cid]?.size) { rtc.leave(); toast('No answer'); }
  }, ms);
}

// Answering a call that rings is always allowed, out of call time or not
// (then the call ends after a minute, unless a post gives more).
async function joinCall(cid, video, answer = false) {
  if (S.ring?.conv === cid) { stopRing(false, false); answer = true; }
  if (!answer && !streak.canCall()) { streak.outOfCalls(); return; }
  if (S.conv !== cid) openConv(cid);
  await rtc.join(cid, { video });
  deviceLists();
  watchCall(cid);
}

// Call time (js/streak.js): each second in a call with someone else in it uses
// a second. Near the end, a word with a button to post (a post gives more
// minutes); at the end, a minute to post or say goodbye, then the call ends.
const GRACE = 60;
// Time goes by the steady clock (performance.now): not by how often the timer
// runs (less often with harmonie in the background), nor by this device's
// clock (which can be moved).
const meter = { on: false, warned: 0, out: 0, at: 0, part: 0 };
// The call is over: keep what it used right away.
function meterStop() {
  if (!meter.on) return;
  Object.assign(meter, { on: false, warned: 0, out: 0, at: 0, part: 0 });
  streak.flushCall();
  if (dirty.size) flushSave(); // written now: harmonie may be closed right after a call
}
function callMeter() {
  const cid = rtc.call.conv;
  if (!cid) return meterStop();
  meter.on = true;
  const t = performance.now(), gone = meter.at ? Math.min(600, Math.max(0, (t - meter.at) / 1000)) : 1;
  meter.at = t;
  if (!S.calls[cid]?.size || streak.unlimited()) return paintMeter();
  let left = streak.left().secs;
  meter.part += gone;
  const secs = Math.floor(meter.part);
  meter.part -= secs;
  if (left > 0 && secs) left = streak.spendCall(secs);
  if (left > 0) {
    meter.out = 0;
    if (left > 120) meter.warned = 0;
    else if (left <= 30 && meter.warned < 2) { meter.warned = 2; streak.callLow(left); }
    else if (meter.warned < 1) { meter.warned = 1; streak.callLow(left); }
  } else if (!meter.out) {
    meter.out = t;
    streak.flushCall();
    streak.callOut(GRACE);
  } else if (t - meter.out >= GRACE * 1000) {
    meter.out = meter.warned = 0;
    rtc.leave();
    streak.callEnded();
  }
  paintMeter();
}
// On the call: how much time is left, once it's under 2 minutes. A tap writes a post.
function paintMeter() {
  const el = $('#stage .callleft');
  if (!el) return;
  const cid = rtc.call.conv, left = cid && S.calls[cid]?.size ? streak.left().secs : Infinity;
  const show = left <= 120;
  el.hidden = !show;
  if (!show) return;
  const out = left <= 0, grace = !out ? 0 : meter.out ? Math.max(0, GRACE - Math.floor((performance.now() - meter.out) / 1000)) : GRACE;
  el.classList.toggle('out', out);
  el.innerHTML = `${icon('clock')}<span>${out ? `Call ends in ${streak.clock(grace)}` : `${streak.clock(left)} left`}</span><b>Post for more</b>`;
  el.setAttribute('aria-label', out ? `Out of call time: the call ends in ${streak.clock(grace)}. Post for more.` : `${streak.clock(left)} of call time left. Post for more.`);
}

// Calls go direct where they can, else through the server (call.js). With
// someone we only reach through the server, try for a direct connection now,
// and if after a while the call reaches them neither way, say why.
let callWatchT = 0;
const unreachable = cid => [...(S.calls[cid]?.keys() || []), ...rtc.call.peers.keys()]
  .filter(p => p !== me() && !rtc.streamOf(p) && !rtc.viaServerOf(p) && net.route(p) === 'relay');
function watchCall(cid) {
  for (const p of others(S.convs[cid] || { members: [] })) if (net.route(p) === 'relay') net.poke(p);
  clearTimeout(callWatchT);
  callWatchT = setTimeout(() => {
    if (rtc.call.conv !== cid) return;
    paint('stage');
    const stuck = [...new Set(unreachable(cid))];
    if (!stuck.length) return;
    // Calls through the server came with version 8.
    const old = stuck.filter(p => (contact(p)?.app || 0) < 8);
    if (old.length) { toast(`There’s no direct connection with ${listNames(old)}, and calls through the server need a newer harmonie. Ask ${old.length > 1 ? 'them' : firstName(nameOf(old[0]))} to close harmonie completely and open it again.`, { ms: 14000 }); return; }
    toast(`Your network and ${listNames(stuck)}’s don’t allow a direct connection, and the call couldn’t go through the server either. Messages still work.`,
      { ms: 12000, action: 'Check connection', onAction: () => settingsSheet('privacy', 'connection') });
  }, 15000);
}

function sendCallReact(e) {
  const cid = rtc.call.conv;
  if (!cid) return;
  for (const p of S.calls[cid]?.keys() || []) net.send(p, { t: 'creact', conv: cid, e });
  floatEmoji(me(), e);
}

function floatEmoji(pid, e) {
  const t = $(`#stage [data-tile="${pid}"]`);
  if (!t) return;
  const f = document.createElement('span');
  f.className = 'floaty';
  f.textContent = e;
  f.style.left = 25 + Math.random() * 50 + '%';
  t.append(f);
  setTimeout(() => f.remove(), 2600);
}

/* ---------- presence of this device ---------- */

let myState = 'active', lastInput = now();
function activity() {
  const bump = () => { lastInput = now(); if (myState !== 'active') checkState(); };
  for (const ev of ['pointerdown', 'keydown', 'touchstart', 'wheel']) addEventListener(ev, bump, { passive: true, capture: true });
  let mv = 0;
  addEventListener('pointermove', () => { if (now() - mv > 3000) { mv = now(); bump(); } }, { passive: true });
  document.addEventListener('visibilitychange', () => {
    checkState();
    if (document.visibilityState === 'visible') { markReadSoon(); paint('all'); setTimeout(streakCheck, 2000); }
    else { streak.flushCall(); if (dirty.size) flushSave(); posts.flush(); secFlush(); mirrorNow(); } // the page may be closing
  });
  addEventListener('focus', () => { checkState(); markReadSoon(); });
  addEventListener('blur', () => checkState());
  setInterval(checkState, 15000);
}
function checkState(force) {
  const looking = document.visibilityState === 'visible' && document.hasFocus() && now() - lastInput < 5 * 60e3;
  const s = looking || rtc.call.conv ? 'active' : 'away';
  if (s === myState && !force) return;
  const changed = s !== myState;
  myState = s;
  if (changed) for (const pid of onlinePeers()) if (shares(pid)) net.send(pid, { t: 'pres', s, d: DEVICE });
  paint('dock');
}

/* ---------- rendering ---------- */

const need = new Set();
let raf = 0;
function paint(...parts) {
  parts.forEach(p => need.add(p));
  if (!raf) raf = requestAnimationFrame(doPaint);
}
function doPaint() {
  raf = 0;
  const p = new Set(need), all = p.has('all');
  need.clear();
  const go = (k, f) => { if (all || p.has(k)) { try { f(); } catch (e) { console.error(e); } } };
  go('dock', renderDock);
  go('top', renderTop);
  go('banner', renderBanner);
  go('stage', renderStage);
  if (all || p.has('view')) { try { renderView(); } catch (e) { console.error(e); } }
  else {
    if (p.has('feed') && cur()) go('feed', () => renderFeed());
    if (p.has('home') && !cur()) go('home', renderHome);
  }
  go('typing', renderTyping);
  go('composer', renderComposer);
  updateTitle();
}

function updateTitle() {
  const reqs = Object.values(S.contacts).filter(c => c.they && !c.friend && !c.declined && !S.blocked.includes(c.id)).length;
  const n = Object.values(S.convs).reduce((a, c) => a + (c.unread || 0), 0) + reqs;
  document.title = S.ring?.flash ? S.ring.title : (n ? `(${n}) ` : '') + 'harmonie';
  try { (n ? navigator.setAppBadge?.(n) : navigator.clearAppBadge?.())?.catch?.(() => {}); } catch {}
}

const byPresence = (a, b) => {
  const o = { on: 0, idle: 1, off: 2 };
  return o[presence(a.id)] - o[presence(b.id)] || (S.convs[dmId(b.id)]?.last || 0) - (S.convs[dmId(a.id)]?.last || 0) || dn(a).localeCompare(dn(b));
};
const isTyping = (cid, pid) => (S.typing[cid]?.get(pid) || 0) > now();

function renderDock() {
  const d = $('#dock');
  const scroll = $('#people')?.scrollLeft || 0;
  const st = net.status;
  const meGlow = noNet() ? 'off' : st === 'online' ? 'on' : st === 'connecting' ? 'idle' : 'off';
  const reqs = Object.values(S.contacts).filter(c => c.they && !c.friend && !c.declined && !S.blocked.includes(c.id));
  const groups = Object.values(S.convs).filter(c => c.kind === 'group' && !c.left).sort((a, b) => (b.last || 0) - (a.last || 0));
  const friends = Object.values(S.contacts).filter(c => c.friend && !S.blocked.includes(c.id)).sort(byPresence);
  const label = (c, pres) => `${dn(c) || 'New friend'}: ${c.they ? (inCallAnywhere(c.id) ? 'in a call' : presWord(c.id, pres).toLowerCase()) : 'request sent'}${c.status ? ' · ' + c.status : ''}`;

  const friend = c => {
    const pres = presence(c.id), cid = dmId(c.id), cv = S.convs[cid];
    const unread = cv?.unread || 0;
    return `<button class="f ${pres} ${S.conv === cid ? 'sel' : ''} ${c.they ? '' : 'pending'}" data-open="${c.id}" title="${esc(label(c, pres))}" aria-label="${esc(label(c, pres))}${unread ? `, ${unread} unread` : ''}">
      <span class="ring">${avatar(c, 48)}</span>
      ${unread ? `<span class="badge" data-n="${unread > 99 ? '99+' : unread}" aria-hidden="true"></span>` : ''}
      ${inCallAnywhere(c.id) ? `<span class="incall">${icon('headset')}</span>` : pres !== 'off' && devOf(c.id) ? `<span class="devb ${pres}">${icon(DEV_ICON[devOf(c.id)])}</span>` : ''}
      ${isTyping(cid, c.id) ? '<span class="tdots"><i></i><i></i><i></i></span>' : ''}
      <span class="dl">${esc(dn(c) ? firstName(dn(c)) : 'New friend')}</span>
    </button>`;
  };
  const group = cv => `<button class="f grp ${S.conv === cv.id ? 'sel' : ''}" data-conv="${cv.id}" title="${esc(convName(cv))}" aria-label="${esc(convName(cv))}, group${cv.unread ? `, ${cv.unread} unread` : ''}">
      <span class="ring">${groupAv(cv, 48)}</span>
      ${cv.unread ? `<span class="badge" data-n="${cv.unread > 99 ? '99+' : cv.unread}" aria-hidden="true"></span>` : ''}
      ${S.calls[cv.id]?.size || rtc.call.conv === cv.id ? `<span class="incall">${icon('headset')}</span>` : ''}
      <span class="dl">${esc(convName(cv))}</span>
    </button>`;
  const req = c => `<button class="f req" data-req="${c.id}" title="${esc(dn(c) || 'Someone')} wants to be friends" aria-label="Friend request from ${esc(dn(c) || 'someone')}">
      <span class="ring">${avatar(c, 48)}</span><span class="badge new">${icon('plus')}</span>
      <span class="dl">${esc(firstName(dn(c) || 'Someone'))}</span>
    </button>`;

  const empty = !friends.length && !groups.length && !reqs.length;
  d.innerHTML = `<div class="dock-in">
    <button class="self ${meGlow}" data-act="me" title="You · ${esc(connText())}" aria-label="You: profile and settings">
      <span class="ring">${avatar(S.me, 40)}</span><span class="dl">You</span>
    </button>
    <span class="vr"></span>
    <div class="people" id="people">
      ${reqs.map(req).join('')}${groups.map(group).join('')}${friends.map(friend).join('')}
      ${empty ? '<p class="empty">Friends show up here. A teal glow means they are on harmonie, amber means their phone or computer is on, with harmonie in the background.</p>' : ''}
    </div>
    <button class="add" data-act="add" aria-label="Add friends or start a group"><span class="plus">${icon('plus')}</span><span class="dl">Add</span></button>
  </div>`;
  $('#people').scrollLeft = scroll;
}

function connText() {
  if (noNet()) return 'offline';
  return {
    online: 'connected', connecting: 'connecting…', offline: 'offline', off: 'starting…',
    elsewhere: 'open in another tab', taken: 'could not sign in', unsupported: 'this browser cannot connect directly',
  }[net.status] || net.status;
}

// Not connected: a strip under the top bar says so, and what to do. Not during
// the moment it takes to connect, so it doesn't flash each time harmonie opens.
function connNote() {
  const s = net.status;
  if (s === 'elsewhere') return `harmonie is open in another tab or window. <button class="link" data-act="takeover">Use it here</button>`;
  if (s === 'taken') return `harmonie couldn’t connect. <button class="link" data-act="retry">Try again</button>`;
  if (s === 'unsupported') return 'This browser can’t connect to your friends. Try another one, like Chrome, Safari or Firefox.';
  return s === 'offline' ? 'You’re offline. harmonie reconnects when your internet is back.' : 'Connecting…';
}
// No internet: at once, and plainly. Back: "Back online" for a moment.
let connSince = 0, connLater = 0, connShown = false, connBack = 0;
function renderConn() {
  const el = $('#connbar'), s = net.status, off = noNet() || s === 'offline';
  const later = ms => { clearTimeout(connLater); connLater = setTimeout(() => paint('top'), ms); };
  const show = (cls, html) => { el.className = `connbar ${cls}`; el.innerHTML = html; el.hidden = false; };
  if (!off && (s === 'online' || s === 'off')) {
    connSince = 0;
    if (connShown && s === 'online') { connShown = false; connBack = Date.now(); }
    if (connBack && Date.now() - connBack < 2500) { later(2600 - (Date.now() - connBack)); return show('ok', `${icon('wifi')}<b>Back online</b>`); }
    connBack = 0;
    el.hidden = true; el.innerHTML = '';
    return;
  }
  connSince ||= Date.now();
  connBack = 0;
  const waited = Date.now() - connSince;
  const wait = noNet() || ['elsewhere', 'taken', 'unsupported'].includes(s) ? 0 : 1500 - waited;
  if (wait > 0) { later(wait); el.hidden = true; return; }
  if (off) { connShown = true; return show('off', `${icon('wifiOff')}<span><b>No internet connection.</b> What you send goes out when you’re back online.</span>`); }
  if (s === 'connecting') {
    if (waited < 12000) { later(12050 - waited); return show('', connNote()); }
    connShown = true;
    return show('off', `${icon('wifiOff')}<span><b>Can’t connect right now.</b> Check your Wi-Fi or mobile data: harmonie keeps trying.</span>`);
  }
  show('', connNote());
}

function subtitle(cv) {
  const typers = [...(S.typing[cv.id] || [])].filter(([, t]) => t > now()).map(([p]) => p);
  if (cv.kind === 'dm') {
    const pid = others(cv)[0], c = S.contacts[pid];
    if (typers.length) return { t: 'typing…', cls: 'live' };
    const via = net.route(pid) === 'relay' && mutual(pid);
    return { t: statusText(pid) + (c?.status && presence(pid) !== 'off' ? ' · ' + c.status : ''), cls: presence(pid), via, dev: presence(pid) !== 'off' && !inCallAnywhere(pid) ? devOf(pid) : '' };
  }
  if (cv.left) return { t: 'You left this group', cls: '' };
  if (typers.length) return { t: `${typers.map(p => firstName(nameOf(p))).join(', ')} ${typers.length > 1 ? 'are' : 'is'} typing…`, cls: 'live' };
  const on = others(cv).filter(net.isOnline).length;
  return { t: `${cv.members.length} members · ${on} online`, cls: '' };
}

// The chat's status. On the narrowest phones the device's icon says which one,
// so the words can be short: "Online" for "On their computer", "Away" for "Phone on".
function subWords(sub) {
  const short = sub.dev && /^(On their \w+|\w+ on)$/.test(sub.t) ? (sub.cls === 'on' ? 'Online' : 'Away') : '';
  return short ? `<span class="sw-long">${esc(sub.t)}</span><span class="sw-short">${short}</span>` : esc(sub.t);
}

function renderTop() {
  const t = $('#top'), cv = cur();
  renderConn();
  if (!cv && S.page) {
    const pg = S.page, title = { posts: 'Posts', chorus: 'Chorus', encore: 'Encore' }[pg];
    t.innerHTML = `<button class="ib back" data-home aria-label="Back">${icon('back')}</button>
      <button class="brand wide-only" data-home>harmonie<i>.</i></button>
      <span class="vr wide-only"></span>
      <h1 class="ptitle pt-${pg}">${pg === 'chorus' ? chorus.mark() : pg === 'encore' ? icon('infinity') : ''}${title}</h1><span class="grow"></span>
      ${pg === 'posts' ? `<button class="ib" data-act="postprefs" aria-label="What your feed shows" title="What your feed shows">${icon('sliders')}</button>` : ''}
      ${pg === 'encore' ? `<button class="ib" data-act="encoreprefs" aria-label="What Encore shows" title="What Encore shows">${icon('sliders')}</button>` : ''}
      ${hub.button('top', pg === 'posts' ? 0 : posts.unseen())}
      ${pg === 'posts' ? `<button class="btn primary sm pnewbtn" data-act="newpost" aria-label="New post">${icon('plus')}<span>New post</span></button>` : ''}`;
    return;
  }
  if (!cv) {
    t.innerHTML = `<button class="brand" data-home>harmonie<i>.</i></button><span class="grow"></span>
      <button class="ib search-top" data-act="search" aria-label="Search messages">${icon('search')}</button>
      ${hub.button('pill', posts.unseen())}`;
    return;
  }
  const sub = subtitle(cv);
  const callable = cv.kind === 'dm' ? mutual(others(cv)[0]) : !cv.left;
  t.innerHTML = `
    <button class="ib back" data-home aria-label="Back">${icon('back')}</button>
    <button class="brand wide-only" data-home>harmonie<i>.</i></button>
    <span class="vr wide-only"></span>
    <h1 class="sr">${esc(convName(cv))}</h1>
    <button class="who" data-act="info">
      ${convAv(cv, 38)}
      <span class="tt"><b>${esc(convName(cv))}</b> <small class="${sub.cls}">${sub.dev ? icon(DEV_ICON[sub.dev]) : ''}${subWords(sub)}${sub.via ? '<span class="via"> · via server</span>' : ''}</small></span><span class="sr">. Details</span>
    </button>
    <span class="grow"></span>
    <button class="ib wide-only" data-act="search" aria-label="Search messages">${icon('search')}</button>
    ${callable ? `<button class="ib" data-act="call" aria-label="Voice call">${icon('phone')}</button>
    <button class="ib" data-act="video" aria-label="Video call">${icon('video')}</button>` : ''}
    <button class="ib" data-act="more" aria-label="More">${icon('more')}</button>`;
}

function listNames(ids) {
  const n = ids.map(p => firstName(nameOf(p)));
  return n.length <= 2 ? n.join(' and ') : `${n.slice(0, 2).join(', ')} and ${n.length - 2} more`;
}

function renderBanner() {
  const b = $('#banner'), cid = S.conv, inCall = rtc.call.conv;
  let h = '';
  if (inCall && inCall !== cid && S.convs[inCall]) {
    h += `<div class="pill">
      <span class="dot live"></span><b>${esc(convName(S.convs[inCall]))}</b><span class="tm" data-since="${callSince(inCall)}"></span>
      <span class="grow"></span>
      <button class="cb sm ${rtc.call.mic ? '' : 'off'}" data-call="mic" aria-label="${rtc.call.mic ? 'Mute' : 'Unmute'}">${icon(rtc.call.mic ? 'mic' : 'micOff')}</button>
      <button class="btn sm" data-go="${inCall}">Back to call</button>
      <button class="cb sm end" data-call="leave" aria-label="Leave call">${icon('hangup')}</button>
    </div>`;
  }
  if (cid && S.calls[cid]?.size && inCall !== cid) {
    const ids = [...S.calls[cid].keys()];
    h += `<div class="ongoing">
      <span class="stack">${ids.slice(0, 3).map(p => avatar(contact(p), 28)).join('')}</span>
      <span class="txt"><b>${esc(listNames(ids))}</b> ${ids.length > 1 ? 'are' : 'is'} in a call · <span class="tm" data-since="${callSince(cid)}"></span></span>
      <button class="btn join" data-join="${cid}">${icon('phone')}Join</button>
      <button class="btn ghost" data-joinv="${cid}" aria-label="Join with video">${icon('video')}</button>
    </div>`;
  }
  b.innerHTML = h;
  tickClocks();
}

// The number of columns that shows pictures of this shape (width / height) biggest.
function bestCols(n, W, H, ar = 16 / 9) {
  let best = 1, score = 0;
  for (let c = 1; c <= n; c++) {
    const r = Math.ceil(n / c), w = W / c, h = H / r;
    const s = Math.min(w, h * ar);
    if (s > score + 0.5) { score = s; best = c; }
  }
  return best;
}

// The shape of a tile's picture (width / height), or 0 without one. Phones
// film upright, computers wide.
function picShape(t) {
  if (!t.classList.contains('vid')) return 0;
  const c = t.classList.contains('via') && t.querySelector('canvas.rv'), v = t.querySelector('video');
  const w = c ? c.width : v.videoWidth, h = c ? c.height : v.videoHeight;
  return w > 0 && h > 0 ? w / h : 0;
}
// A picture fills its tile, unless that would cut off too much of it.
const fitTo = (t, ar, box) => t.classList.toggle('fit', !!ar && Math.abs(Math.log(box / ar)) > Math.log(1.35));

let phoneCall = false;
function layoutTiles(st, tiles, sharer) {
  const all = [...tiles.children], n = all.length, shape = new Map(all.map(t => [t, picShape(t)]));
  const vids = all.filter(t => shape.get(t));
  // A phone, upright or sideways (or a small window), with video: the call
  // takes the screen down to the message box (the friends bar steps aside),
  // until "Show messages".
  const phone = Math.min(innerWidth, innerHeight) <= 520 || (innerWidth <= 720 && innerHeight > innerWidth);
  phoneCall = phone && !sharer && vids.length > 0;
  const tall = phoneCall && (S.stageFull || !S.stageSmall);
  // Two people: the other one big, and you small in the corner, like on a phone call.
  const mine = tall && n === 2 ? all.find(t => t.dataset.tile === me()) : null;
  st.classList.toggle('tall', tall);
  st.parentElement.classList.toggle('tall', tall);
  st.classList.toggle('pip', !!mine);
  tiles.classList.toggle('pip', !!mine);
  const W = tiles.clientWidth || 600, H = tiles.clientHeight || 300;
  for (const t of all) {
    t.classList.toggle('mini', t === mine);
    if (t !== mine) t.style.width = t.style.height = '';
  }
  if (mine) {
    // In the top corner (44px down, under the call's title), clear of the buttons.
    const ar = shape.get(mine) || 3 / 4, ctl = st.querySelector('.controls');
    const room = Math.min(H * 0.46, (ctl?.childElementCount ? ctl.offsetTop : H - 90) - 52);
    let w = Math.min(W * 0.34, 160), h = w / ar;
    if (h > room) { h = Math.max(40, room); w = h * ar; }
    Object.assign(mine.style, { width: `${Math.round(w)}px`, height: `${Math.round(h)}px`, gridColumn: '' });
    mine.classList.remove('fit');
    const big = all.find(t => t !== mine);
    big.style.gridColumn = '';
    fitTo(big, shape.get(big), W / H);
    return;
  }
  // Each tile spans two half-columns, so a short last row can sit centred.
  const shapes = vids.map(t => shape.get(t)).sort((a, b) => a - b);
  const ar = shapes.length ? shapes[shapes.length >> 1] : 16 / 9;
  const cols = sharer ? Math.max(1, n - 1) : bestCols(n, W, H, ar), rem = sharer ? 0 : n % cols;
  tiles.style.setProperty('--cols', cols * 2);
  all.forEach((t, i) => { t.style.gridColumn = rem && i === n - rem ? `${cols - rem + 1} / span 2` : ''; });
  const rows = Math.ceil(n / cols), gap = parseFloat(getComputedStyle(tiles).columnGap) || 10;
  const box = ((W - gap * (cols - 1)) / cols) / Math.max(1, (H - gap * (rows - 1)) / rows);
  for (const t of all) fitTo(t, sharer ? 0 : shape.get(t), box);
}

function renderStage() {
  const st = $('#stage'), cid = rtc.call.conv, show = !!cid && cid === S.conv;
  st.hidden = !show;
  $('#main').classList.toggle('full', show && S.stageFull);
  if (!show) { $('#main').classList.remove('tall'); if (st.firstChild) st.innerHTML = ''; return; }
  if (!st.querySelector('.tiles')) st.innerHTML = '<div class="stage-top"></div><button type="button" class="callleft" data-act="postmore" hidden></button><div class="tiles"></div><div class="controls"></div>';
  const tiles = st.querySelector('.tiles');
  const ids = [me(), ...rtc.call.peers.keys()];
  for (const p of S.calls[cid]?.keys() || []) if (!ids.includes(p)) ids.push(p);
  // The person being called, until they answer.
  const dial = S.dialing?.conv === cid && !ids.includes(S.dialing.pid) ? S.dialing.pid : null;
  if (dial) ids.push(dial);
  for (const t of [...tiles.children]) if (!ids.includes(t.dataset.tile)) t.remove();
  let sharer = null;
  for (const pid of ids) {
    let t = tiles.querySelector(`[data-tile="${pid}"]`);
    if (!t) {
      t = document.createElement('div');
      t.className = 'tile';
      t.dataset.tile = pid;
      t.innerHTML = '<video autoplay playsinline muted></video><div class="who"></div><div class="name"></div><div class="badges"></div>';
      // The picture's shape is known once it plays, and changes when a phone turns.
      t.querySelector('video').addEventListener('resize', () => paint('stage'));
      tiles.append(t);
    }
    const mine = pid === me();
    const m = mine ? rtc.media() : S.calls[cid]?.get(pid)?.m || {};
    const stream = rtc.streamOf(pid), via = !mine && !stream ? rtc.viaServerOf(pid) : null;
    const v = t.querySelector('video');
    const vid = !!((stream || via?.picture) && (m.cam || m.scr));
    if (v.srcObject !== stream) v.srcObject = stream;
    if (stream && vid && v.paused) v.play().catch(() => {});
    // Through the server, their picture comes as pictures drawn on a canvas.
    const rv = t.querySelector('canvas.rv');
    if (via && rv !== via.canvas) {
      rv?.remove();
      t.prepend(via.canvas);
      if (!via.canvas.dataset.shaped) { via.canvas.dataset.shaped = 1; via.canvas.addEventListener('shape', () => paint('stage')); }
    } else if (!via && rv) rv.remove();
    t.classList.toggle('via', !!via);
    t.classList.toggle('vid', vid);
    t.classList.toggle('scr', !!m.scr);
    t.classList.toggle('mirror', mine && !!m.cam && !m.scr && rtc.call.facing !== 'environment');
    t.classList.toggle('wait', !mine && !stream && !via);
    t.classList.toggle('dialing', pid === dial);
    if (m.scr && !sharer) sharer = pid;
    const c = contact(pid), key = `${dn(c)}|${c?.color}|${c?.avatar?.length}`;
    const who = t.querySelector('.who');
    if (who.dataset.k !== key) { who.innerHTML = avatar(c, 96); who.dataset.k = key; }
    const stuck = !stream && !via && net.route(pid) === 'relay' && now() - rtc.call.since > 14000;
    const how = pid === dial ? (S.dialing.ringing ? ' · ringing…' : ' · calling…')
      : via ? (net.route(pid) === 'relay' ? ' · through the server' : '') : stuck ? ' · no direct connection' : ' · connecting…';
    t.querySelector('.name').textContent = mine ? 'You' : nameOf(pid) + (stream ? '' : how);
    t.querySelector('.badges').innerHTML = m.mic === false ? icon('micOff') : '';
  }
  tiles.classList.toggle('spot', !!sharer);
  for (const t of tiles.children) t.classList.toggle('lead', t.dataset.tile === sharer);
  layoutTiles(st, tiles, sharer);
  const n = ids.length;
  const md = rtc.media(), sp = rtc.speaker(), big = S.stageFull || st.classList.contains('tall');
  // At the top: who, how long, and the two buttons used now and then (devices,
  // a bigger call). At the bottom: the five used all the time, big enough to hit.
  st.querySelector('.stage-top').innerHTML = `<span class="dot live"></span><span>${esc(convName(S.convs[cid]))}</span><span class="tm" data-since="${callSince(cid)}"></span><span>· ${n - (dial ? 1 : 0)} ${n - (dial ? 1 : 0) === 1 ? 'person' : 'people'}</span><span class="grow"></span>
    <button class="cb tb" data-call="dev" aria-label="Microphone, speaker and camera" title="Microphone, speaker and camera">${icon('sliders')}</button>
    <button class="cb tb" data-call="full" aria-label="${big ? 'Show messages' : 'Make the call bigger'}" title="${big ? 'Show messages' : 'Make the call bigger'}">${icon(big ? 'shrink' : 'expand')}</button>`;
  st.querySelector('.controls').innerHTML = `
    <button class="cb ${md.mic ? '' : 'off'}" data-call="mic" aria-label="${md.mic ? 'Mute microphone' : 'Unmute microphone'}" title="${md.mic ? 'Mute' : 'Unmute'}">${icon(md.mic ? 'mic' : 'micOff')}</button>
    <button class="cb ${md.cam ? 'on' : ''}" data-call="cam" aria-label="${md.cam ? 'Turn camera off' : 'Turn camera on'}" title="${md.cam ? 'Camera off' : 'Camera on'}">${icon(md.cam ? 'video' : 'videoOff')}</button>
    ${sp.show ? `<button class="cb ${sp.on ? 'on' : ''}" data-call="speaker" aria-pressed="${sp.on}" aria-label="Speaker" title="${sp.on ? 'Speaker on' : 'Speaker off'}">${icon(sp.on ? 'speaker' : 'speakerOff')}</button>` : ''}
    ${rtc.canShare() ? `<button class="cb ${md.scr ? 'on' : ''}" data-call="screen" aria-label="${md.scr ? 'Stop sharing' : 'Share your screen'}" title="${md.scr ? 'Stop sharing' : 'Share your screen'}">${icon('screen')}</button>` : ''}
    <button class="cb" data-call="react" aria-label="Send a reaction" title="React">${icon('smile')}</button>
    <button class="cb end" data-call="leave" aria-label="Leave call" title="Leave">${icon('hangup')}</button>`;
  tickClocks();
  paintMeter();
}

function renderView() {
  const cv = cur(), pg = cv ? null : S.page;
  $('#home').hidden = !!cv || !!pg;
  for (const k of ['posts', 'chorus', 'encore']) $('#' + k).hidden = pg !== k;
  $('#feed').hidden = !cv;
  $('#main').classList.toggle('chat', !!cv);
  $('#main').dataset.page = pg || '';
  if (cv) renderFeed(true);
  else {
    if (pg === 'posts') { if (!$('#posts').childElementCount) wall.show(); }
    else if (pg === 'chorus') chorus.show();
    else if (pg === 'encore') encore.show();
    else renderHome();
    $('#jump').hidden = true;
  }
}

function qrSvg(text) {
  const q = qrcode(0, 'M');
  q.addData(text);
  q.make();
  const n = q.getModuleCount();
  let d = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c} ${r}h1v1h-1z`;
  return `<svg viewBox="-2 -2 ${n + 4} ${n + 4}" shape-rendering="crispEdges" role="img" aria-label="QR code of your harmonie link"><rect x="-2" y="-2" width="${n + 4}" height="${n + 4}" fill="#fff"/><path d="${d}" fill="#111214"/></svg>`;
}

function renderHome() {
  if (S.page) return; // behind Posts, Chorus or Encore: drawn when you come back
  const h = $('#home');
  const hr = new Date().getHours();
  const greet = hr < 5 ? 'Good night' : hr < 12 ? 'Good morning' : hr < 18 ? 'Good afternoon' : 'Good evening';
  const friends = Object.values(S.contacts).filter(c => c.friend && c.they);
  const on = friends.filter(c => presence(c.id) === 'on').length, idle = friends.filter(c => presence(c.id) === 'idle');
  const idleOn = d => idle.filter(c => (devOf(c.id) || 'x') === d).length, atComputer = idleOn('computer'), phoneOn = idleOn('phone') + idleOn('tablet'), away = idleOn('x');
  const line = !friends.length ? 'Add a friend to get started.' :
    on || idle.length ? [on && `${on} ${on === 1 ? 'friend is' : 'friends are'} on harmonie`, atComputer && `${atComputer} at the computer`,
      phoneOn && `${phoneOn} with their phone on`, away && `${away} away`].filter(Boolean).join(' · ') :
      'None of your friends are online right now.';
  const convs = Object.values(S.convs).filter(c => (c.kind === 'group' && !c.left) || S.msgs[c.id]?.some(m => !m.sys)).sort((a, b) => (b.last || 0) - (a.last || 0)).slice(0, 12);
  const row = cv => {
    const m = msgsOf(cv.id).filter(x => !x.sys || x.kind).at(-1);
    const pre = !m || m.sys ? '' : m.from === me() ? 'You: ' : cv.kind === 'group' ? firstName(nameOf(m.from)) + ': ' : '';
    return `<button class="crow ${cv.unread ? 'unread' : ''}" data-conv="${cv.id}">
      ${convAv(cv, 44)}
      <span class="tx"><b>${esc(convName(cv))}</b><small>${esc(pre + (m ? (m.sys ? m.text : snippet(m)) : 'No messages yet'))}</small></span>
      <span class="meta">${m ? `<time>${esc(shortTime(m.ts))}</time>` : ''}${cv.unread ? `<span class="badge">${cv.unread}</span>` : ''}${callActive(cv.id) ? `<span class="incall">${icon('headset')}</span>` : ''}</span>
    </button>`;
  };
  const link = myLink();
  const invite = `<section class="invite">
      <div class="qr">${qrSvg(link)}</div>
      <div class="inv-t">
        <h2>${friends.length ? 'Invite more friends' : 'Add your first friend'}</h2>
        <p>Send them your link, or let them point their phone camera at this code. When they open it, you are friends right away: no accounts, no phone numbers.</p>
        <div class="linkbox"><input class="input" readonly value="${esc(link)}" aria-label="Your harmonie link"><button class="btn primary" data-act="copylink">${icon('copy')}Copy</button>${navigator.share ? `<button class="btn" data-act="sharelink">${icon('share')}Share</button>` : ''}</div>
        <button class="link" data-act="add">Got a friend's link? Add it here</button>
      </div>
    </section>`;
  h.innerHTML = `<div class="home-in">
    <header class="hello-h">
      <h1>${greet}, ${esc(firstName(S.me.name))}</h1>
      <p class="sub">${esc(line)}</p>
    </header>
    ${bigButton()}
    ${streak.banner()}
    ${devCard() || secCard() || noteCard() || backupCard() || pwCard() || noteElsewhereCard()}
    ${friends.length ? '' : invite}
    ${wall.homeHtml()}
    ${convs.length ? `<section class="recent"><div class="rh"><h2>Conversations</h2><button class="ib sm" data-act="search" aria-label="Search messages">${icon('search')}</button></div><div class="rows">${convs.map(row).join('')}</div></section>` : ''}
    ${friends.length ? invite : ''}
    <section class="legend" aria-label="What the glows mean">
      <span><i class="g on"></i>Teal glow: on harmonie now</span>
      <span><i class="g idle"></i>Amber glow: phone or computer on, harmonie in the background</span>
      <span><i class="g dev">${icon('mobile')}</i>On a phone</span>
      <span><i class="g dev">${icon('laptop')}</i>On a computer</span>
      <span><i class="g off"></i>No glow: offline</span>
    </section>
    <p class="fine">${icon('lock')}Messages, files and calls travel directly between devices, encrypted, and are kept only on the devices in the conversation.</p>
    <p class="fine hver">harmonie ${VERSION}<span aria-hidden="true">·</span><button class="link" data-act="news">What’s new</button></p>
  </div>`;
}

// The big way in: a tap for the camera; hold it for Chorus, Posts and Encore.
function bigButton() {
  const tip = !S.settings.hubTip;
  return `<div class="hubwrap">${hub.button('big', posts.unseen())}
    ${tip ? `<div class="hubtip" role="note"><span>${icon('sparkle')}<b>New:</b> hold the button for Chorus (ask anything), Posts and Encore.</span>
      <button type="button" class="btn sm" data-act="hubshow">Show me</button><button type="button" class="ib sm" data-act="hubtip" aria-label="Got it, hide this">${icon('x')}</button></div>` : ''}
  </div>`;
}

function shortTime(ts) {
  const d = fmtDay(ts);
  return d === 'Today' ? fmtTime(ts) : d === 'Yesterday' ? d : new Date(ts).toLocaleDateString([], { day: 'numeric', month: 'short' });
}

/* ---------- the conversation ---------- */

const urls = new Map(), missing = new Set();
function fileUrl(id) {
  if (urls.has(id)) return urls.get(id);
  if (!missing.has(id)) {
    missing.add(id);
    db.get('files', id).then(f => {
      if (!f) return;
      missing.delete(id);
      urls.set(id, URL.createObjectURL(f.blob));
      paint('feed');
    });
  }
  return null;
}

const dayKey = ts => new Date(ts).toDateString();
const nearBottom = () => { const el = $('#feed'); return el.scrollHeight - el.scrollTop - el.clientHeight < 140; };
function scrollBottom() { requestAnimationFrame(() => { const el = $('#feed'); el.scrollTop = el.scrollHeight; $('#jump').hidden = true; }); }

// Reading further up the chat: the message at the top of the view, and where it
// sits. After a redraw, or anything changing height above it, it goes back
// there, so what you're reading stays put.
function topMsg(el) {
  const top = el.getBoundingClientRect().top;
  for (const m of el.querySelectorAll('.msg[data-id]')) {
    const r = m.getBoundingClientRect();
    if (r.bottom > top + 1) return { id: m.dataset.id, y: r.top - top };
  }
  return null;
}
function backTo(el, at) {
  const m = at && el.querySelector(`.msg[data-id="${CSS.escape(at.id)}"]`);
  if (!m) return false;
  el.scrollTop += m.getBoundingClientRect().top - el.getBoundingClientRect().top - at.y;
  return true;
}
// Something in the open chat changes height after it was drawn (a video finding
// its shape, one that can't play becoming a file): stay on the newest message if
// you were there, or keep what you're reading where it is.
function keepView(change) {
  const el = $('#feed');
  if (el.hidden || !cur()) return change();
  const pin = nearBottom(), at = pin ? null : topMsg(el);
  change();
  if (pin) el.scrollTop = el.scrollHeight;
  else backTo(el, at);
}
// While a video from the chat is full screen, the chat waits to be redrawn:
// taking the video out of the page, even for a moment, would end full screen.
const fullClip = () => [...$('#feed').querySelectorAll('video.clip')].some(v => v === (document.fullscreenElement || document.webkitFullscreenElement) || v.webkitDisplayingFullscreen);
let feedHeld = 0;

function renderFeed(fresh) {
  const cv = cur();
  if (!cv) return;
  const el = $('#feed');
  if (!fresh && fullClip()) {
    feedHeld ||= setInterval(() => { if (!fullClip()) { clearInterval(feedHeld); feedHeld = 0; paint('feed'); } }, 700);
    return;
  }
  const stick = fresh || nearBottom();
  const top = el.scrollTop, at = stick ? null : topMsg(el);
  const list = msgsOf(cv.id);
  const start = Math.max(0, list.length - S.limit);
  const items = list.slice(start);
  el.classList.toggle('grp', cv.kind === 'group');
  const lastMine = [...items].reverse().find(m => m.from === me() && !m.sys && !m.del);
  const newIdx = S.newFrom ? items.findIndex(m => m.ts >= S.newFrom && m.from !== me() && !m.sys) : -1;
  const sepAt = i => {
    const m = items[i], p = items[i - 1] || list[start - 1];
    if (!p || dayKey(p.ts) !== dayKey(m.ts)) return 'day';
    if (m.ts - p.ts > 20 * 60e3) return 'time';
    return i === newIdx ? 'new' : '';
  };
  const seps = items.map((_, i) => sepAt(i));
  const joined = (a, b, i) => a && b && !a.sys && !b.sys && a.from === b.from && b.ts - a.ts < 5 * 60e3 && !seps[i] && i !== newIdx;

  let h = start > 0 ? '<button class="more-btn" data-act="earlier">Show earlier messages</button>' : intro(cv);
  for (let i = 0; i < items.length; i++) {
    const m = items[i];
    if (seps[i] === 'day') h += `<div class="sep">${esc(fmtDay(m.ts))}</div>`;
    else if (seps[i] === 'time') h += `<div class="sep t">${esc(fmtTime(m.ts))}</div>`;
    if (i === newIdx) h += '<div class="newline"><span>New</span></div>';
    if (m.sys) { h += `<div class="sys ${m.kind || ''}">${m.kind ? icon(m.kind === 'missed' ? 'phone' : 'headset') : ''}<span>${esc(m.text)} · ${esc(fmtTime(m.ts))}</span></div>`; continue; }
    const first = !joined(items[i - 1], m, i), last = !joined(m, items[i + 1], i + 1);
    h += bubble(cv, m, first, last);
    if (m === lastMine) h += receipt(cv, m);
  }
  // The videos already in the chat stay the same ones: one you're watching
  // plays on, and none has to load and find its size again.
  const clips = new Map([...el.querySelectorAll('video.clip[data-clip]')].map(v => [v.dataset.clip, v]));
  el.innerHTML = h;
  for (const v of el.querySelectorAll('video.clip[data-clip]')) {
    const was = clips.get(v.dataset.clip);
    if (was && was.getAttribute('src') === v.getAttribute('src')) v.replaceWith(was);
  }
  if (stick) el.scrollTop = el.scrollHeight;
  else if (!backTo(el, at)) el.scrollTop = top;
  $('#jump').hidden = stick;
  voiceUi();
  fx.after(el);
}

function intro(cv) {
  if (cv.kind === 'group') {
    return `<div class="intro">${groupAv(cv, 76)}<h2>${esc(convName(cv))}</h2>
      <span class="stack">${cv.members.slice(0, 6).map(p => avatar(contact(p), 30)).join('')}</span>
      <p>${cv.members.length} members. Everything here goes straight between your devices.</p></div>`;
  }
  const pid = others(cv)[0], c = S.contacts[pid] || {};
  const n = known(pid) || 'your friend';
  const btn = (a, label, cls = '') => `<button class="btn sm ${cls}" data-act="${a}">${label}</button>`;
  let note, acts = '';
  if (S.blocked.includes(pid)) { note = `You blocked ${n}.`; acts = btn('unblock', 'Unblock'); }
  else if (dev.get(pid)?.st === 'held') { note = `${cap(n)}’s account is on a device you haven’t seen it on, so harmonie keeps your messages from it until you say it’s really ${n}.`; acts = `<button class="btn sm primary" data-act="devcheck" data-pid="${pid}">Check it</button>`; }
  else if (S.devWait.has(pid)) note = `Waiting for ${n} to confirm this device: their harmonie asks them first, because your account is on a device it hasn’t seen. Tell them it’s you.`;
  else if (!c.friend && c.they) { note = `${cap(n)} wants to be friends.`; acts = btn('declinereq', 'Decline') + btn('acceptreq', 'Accept', 'primary'); }
  else if (!c.friend) { note = 'You are not friends.'; acts = btn('addback', 'Add friend', 'primary'); }
  else if (!c.they && c.key) note = `You opened ${n}’s link, so you become friends as soon as you are both online. You can start writing now.`;
  else if (!c.they && c.name) { note = `Waiting for ${n} to accept your request. You can start writing now: messages are delivered once they accept.`; acts = btn('resend', 'Send request again') + btn('cancelreq', 'Cancel request'); }
  else if (!c.they) note = 'Waiting for your friend to open harmonie for the first time.';
  else if (net.route(pid) === 'relay') note = `This chat is just you and ${n}. ${routeNote(pid)}`;
  else note = `This chat is just you and ${n}. Messages and calls go directly between your devices.`;
  // Not connected yet: say what we know, so a request that seems stuck isn't a mystery.
  if (c.friend && !c.they && !S.blocked.includes(pid) && !net.isOnline(pid)) {
    if (net.route(pid) === 'away') note += ` ${cap(n)}’s harmonie isn’t open right now.`;
    else if (net.status === 'online') note += ` If you both have harmonie open and this doesn’t change within a minute, close harmonie completely on both phones and open it again, so you both have the latest version.`;
    acts += btn('conncheck', 'Check connection');
  }
  // A version from before invite keys cannot take your link, so say so.
  if (c.friend && !c.they && c.v > 0 && (c.app || 0) < VERSION) note += ` ${cap(n)} is on an older version of harmonie: ask them to close it and open it again.`;
  return `<div class="intro"><span class="ring ${presence(pid)}">${avatar(c, 76)}</span><h2>${esc(dn(c) || 'New friend')}</h2><p>${esc(note)}</p>${acts ? `<div class="intro-acts">${acts}</div>` : ''}</div>`;
}

const isBig = m => !m.del && !m.file && !m.reply && !m.post && bigEmoji(m.text);

function bubble(cv, m, first, last) {
  const mine = m.from === me(), grp = cv.kind === 'group', c = contact(m.from);
  let inner = '';
  let media = false;
  if (m.del) {
    inner = mine ? 'You deleted this message' : 'This message was deleted';
  } else {
    if (m.reply) inner += quote(cv, m.reply);
    // A blocked photo or video shows as a file that was stopped, in a bubble like the others.
    if (m.file) { inner += fileHtml(m); media = /^(image|video)\//.test(m.file.type) && !m.file.voice && !(m.file.risk && m.file.risk.level !== 'program'); }
    if (m.post) inner += wall.chatCard(m.post);
    if (m.text && (!m.post || m.post.note || m.edit)) inner += `<div class="txt">${markup(m.text)}${m.edit ? '<span class="edited">edited</span>' : ''}</div>`;
  }
  const big = isBig(m), neon = !big && !m.del && !m.file && fx.secret(m.text);
  const cls = ['bub', big && 'big', neon && 'neon', m.del && 'del', m.post && !m.del && 'withpost', media && (m.text || m.reply ? 'withmedia' : 'media'), m.file?.voice && 'voicebub'].filter(Boolean).join(' ');
  const rx = reactions(m);
  return `<div class="msg ${mine ? 'me' : 'them'} ${first ? 'first' : ''} ${last ? 'last' : ''} ${rx ? 'hasrx' : ''}" data-id="${m.id}">
    ${grp && !mine && first ? `<div class="from">${esc(nameOf(m.from))}</div>` : ''}
    <div class="line">
      ${grp && !mine ? `<span class="side">${last ? avatar(c, 30) : ''}</span>` : ''}
      <div class="${cls}" title="${esc(fmtDay(m.ts) + ', ' + fmtTime(m.ts))}">${inner}</div>
      ${m.del ? '' : `<span class="acts">
        <button data-mact="react" aria-label="React">${icon('smile')}</button>
        <button data-mact="reply" aria-label="Reply">${icon('reply')}</button>
        <button data-mact="more" aria-label="More actions">${icon('more')}</button></span>`}
    </div>
    ${rx}
  </div>`;
}

function quote(cv, id) {
  const r = findMsg(cv.id, id);
  return `<button class="quote" data-jump="${esc(id)}"><b>${r ? esc(nameOf(r.from)) : 'Message'}</b><span>${r ? esc(snippet(r)) : 'Original message not available'}</span></button>`;
}

function reactions(m) {
  const by = {};
  for (const [p, e] of Object.entries(m.re || {})) (by[e] ||= []).push(p);
  const keys = Object.keys(by);
  if (!keys.length) return '';
  return `<div class="rx">${keys.map(e => `<button class="${by[e].includes(me()) ? 'mine' : ''}" data-rx="${esc(e)}" title="${esc(by[e].map(nameOf).join(', '))}">${esc(e)}${by[e].length > 1 ? `<span>${by[e].length}</span>` : ''}</button>`).join('')}</div>`;
}

// A video in a chat has its space from the start, so the chat doesn't move when
// it loads (on an iPhone, only once you tap play): its own shape, or a phone
// video's until that's known. It's the size of a photo of that shape, at least
// 180 pixels wide for its buttons and never taller than 400.
const clipShape = f => (f.w > 0 && f.h > 0 ? Math.min(20 / 9, Math.max(9 / 20, f.w / f.h)) : 9 / 19.5);
const clipStyle = f => { const r = clipShape(f); return `aspect-ratio:${r.toFixed(4)};width:min(320px,64vw,${Math.max(180, Math.round(340 * r))}px)`; };
// A video this device can't play (made by a phone that records another kind) is a file to download.
const badClip = new Set();
const cantPlay = url => `<a class="file" href="${url}" download="video">${icon('video')}<span><b>This video can’t play here</b><small>Download it to watch</small></span>${icon('download')}</a>`;

function fileHtml(m) {
  const f = m.file, url = fileUrl(f.id), p = S.progress[f.id];
  const dir = m.from === me() ? 'out' : 'in';
  if (f.risk && f.risk.level !== 'program') return `<div class="file risk">${icon('shield')}<span><b>${esc(f.name)}</b><small>${esc(RISK[f.risk.level] || 'Blocked')}</small></span></div>`;
  if (url && dir === 'in' && !f.scanned) scanLater(m);
  const wait = p ? `${dir === 'in' ? 'Receiving' : 'Sending'} ${Math.round(p * 100)}%`
    : dir === 'out' ? 'Preparing…'
    : net.route(m.from) === 'relay' && net.waitsForDirect(f.size) ? 'Too big to go through the server: arrives once you have a direct connection'
    : 'Arrives when the sender is online';
  if (f.voice || /^audio\//.test(f.type)) {
    const bars = Array.from({ length: 30 }, (_, i) => `<i style="height:${22 + ((hash(f.id + i) % 70))}%"></i>`).join('');
    return `<div class="voice ${url ? '' : 'wait'}" data-voice="${f.id}" data-dur="${f.dur || 0}">
      <button class="vp" ${url ? '' : 'disabled'} aria-label="Play voice message">${icon('play')}</button>
      <span class="wave">${bars}</span><span class="vd">${url ? fmtDur(f.dur) : `<span data-prog="${f.id}" data-dir="${dir}">${esc(wait)}</span>`}</span></div>`;
  }
  if (/^image\//.test(f.type)) {
    const r = f.w && f.h ? f.w / f.h : 4 / 3;
    const st = `aspect-ratio:${f.w && f.h ? `${f.w}/${f.h}` : '4/3'};width:min(300px,64vw,${Math.round(340 * r)}px)`;
    return url ? `<button class="img" data-view="${m.id}" style="${st}" aria-label="Open photo"><img src="${url}" alt=""></button>`
      : `<div class="img wait" style="${st}"><span data-prog="${f.id}" data-dir="${dir}">${esc(wait)}</span></div>`;
  }
  if (/^video\//.test(f.type) && url) {
    return badClip.has(m.id) ? cantPlay(url)
      : `<video class="clip" data-clip="${m.id}" src="${url}" style="${clipStyle(f)}" controls playsinline preload="metadata"></video>`;
  }
  if (url && f.risk) return `<a class="file warn" href="${url}" download="${esc(f.name)}" data-risk="${m.id}">${icon('shield')}<span><b>${esc(f.name)}</b><small>${fmtSize(f.size)} · can run programs</small></span>${icon('download')}</a>`;
  return url
    ? `<a class="file" href="${url}" download="${esc(f.name)}">${icon('file')}<span><b>${esc(f.name)}</b><small>${fmtSize(f.size)}</small></span>${icon('download')}</a>`
    : `<div class="file">${icon('file')}<span><b>${esc(f.name)}</b><small data-prog="${f.id}" data-dir="${dir}">${esc(wait)}</small></span></div>`;
}

function receipt(cv, m) {
  const oth = others(cv);
  if (!oth.length) return '';
  const read = S.settings.receipts ? oth.filter(p => (cv.read?.[p] || 0) >= m.ts) : [];
  const dl = oth.filter(p => (m.dl || []).includes(p) || read.includes(p));
  let t;
  if (cv.kind === 'dm') {
    const p = oth[0], n = known(p) || 'your friend';
    t = m.file && net.isHeld(p, m.file.id) ? 'The file is too big to go through the server: it waits for a direct connection'
      : read.length ? 'Seen' : dl.length ? 'Delivered' : noNet() || net.status === 'offline' ? 'Sends when you’re back online'
      : !mutual(p) ? (contact(p)?.key ? `Delivered once ${n} is online` : `Delivered once ${n} accepts your request`)
      : net.isOnline(p) ? 'Sending…' : `Waiting for ${n} to come online`;
  } else {
    t = read.length === oth.length ? 'Seen by everyone' : read.length ? `Seen by ${read.map(p => firstName(nameOf(p))).join(', ')}` :
      dl.length === oth.length ? 'Delivered' : dl.length ? `Delivered to ${dl.length} of ${oth.length}` : noNet() || net.status === 'offline' ? 'Sends when you’re back online' : 'Waiting for the group to come online';
  }
  return `<div class="rcpt">${esc(t)}</div>`;
}

function renderTyping() {
  const el = $('#typing'), cv = cur();
  const ids = cv ? [...(S.typing[cv.id] || [])].filter(([, t]) => t > now()).map(([p]) => p) : [];
  el.innerHTML = ids.length ? `<span class="tdots"><i></i><i></i><i></i></span>${esc(ids.map(p => firstName(nameOf(p))).join(', '))} ${ids.length > 1 ? 'are' : 'is'} typing` : '';
  el.classList.toggle('on', !!ids.length);
}

/* ---------- composer ---------- */

let rec = null;

function renderComposer() {
  const cv = cur(), f = $('#composer');
  f.hidden = !cv;
  $('#typing').hidden = !cv;
  if (!cv) return;
  const closed = cv.kind === 'group' && cv.left;
  const note = closed ? 'You left this group.' : !canWrite(cv) ? 'You are not friends any more.' : '';
  $('#cxNote').hidden = !note;
  $('#cxNote').textContent = note;
  $('#cxRow').hidden = !!note || !!rec;
  $('#rec').hidden = !rec;
  paintWords();
  const bar = $('#cxBar'), ref = S.edit ? S.index.get(S.edit) : S.reply;
  if (ref && !note) {
    bar.hidden = false;
    bar.innerHTML = `<span class="q"><b>${S.edit ? 'Editing your message' : 'Replying to ' + esc(nameOf(ref.from))}</b><span>${esc(snippet(ref))}</span></span><button type="button" class="ib sm" data-act="cancelcx" aria-label="Cancel">${icon('x')}</button>`;
  } else bar.hidden = true;
  const tray = $('#tray');
  tray.hidden = !S.tray.length || !!note;
  tray.innerHTML = S.tray.map((t, i) => `<div class="tf">${t.url ? `<img src="${t.url}" alt="">` : `${icon('file')}<span>${esc(t.file.name)}</span>`}<button type="button" data-untray="${i}" aria-label="Remove ${esc(t.file.name)}">${icon('x')}</button></div>`).join('');
  $('#text').placeholder = cv.kind === 'dm' ? (known(others(cv)[0]) ? `Message ${known(others(cv)[0])}` : 'Write a message') : `Message ${convName(cv)}`;
  syncSend();
}

// Above the message box, once 100 words or fewer are left, or this message
// needs more than that: how many are left, what this message uses, and how to
// get more. Red once there are none, or too few for this message.
function paintWords() {
  const el = $('#cxLeft'), cv = cur();
  if (!el) return;
  const closed = !cv || !canWrite(cv) || !!rec;
  const n = streak.left().words, wait = streak.locked();
  const need = closed || n === Infinity ? 0 : msgCost();
  const show = !closed && (wait || n <= streak.LOW[0] || need > n);
  el.hidden = !show;
  if (!show) return;
  if (wait) { // a post was deleted: messages wait for the next one
    el.className = 'cx-left out';
    el.innerHTML = `${icon('chat')}<span><b>Post to keep texting.</b> You deleted a post, so messages wait for your next one.</span><button type="button" class="btn sm primary" data-act="postmore">New post</button>`;
    return;
  }
  const e = streak.nextGift(), more = e.words ? `A post gives you ${e.words} more.` : 'Posts give more again tomorrow.', short = need > n;
  const words = k => `${k} ${k === 1 ? 'word' : 'words'}`;
  el.className = `cx-left${n <= 0 || short ? ' out' : n <= streak.LOW[2] ? ' low' : ''}`;
  el.innerHTML = `${icon('chat')}<span>${n <= 0 ? `<b>Out of words.</b> ${n < 0 ? `You’re ${words(-n)} behind. ` : ''}${more}`
    : short ? `<b>This needs ${words(need)}: you have ${n}.</b> ${S.edit ? 'Change less' : 'Make it shorter'}, or post: ${more.charAt(0).toLowerCase() + more.slice(1)}`
    : `<b>${words(n)} left</b>${need ? ` · this uses ${need}` : ''}. ${more}`}</span>${e.words ? '<button type="button" class="btn sm primary" data-act="postmore">New post</button>' : ''}`;
}
// The words what's in the message box would use (for a change: what it adds).
function msgCost() {
  const text = $('#text')?.value || '';
  if (S.edit) { const m = S.index.get(S.edit); return m && text.trim() && text !== m.text ? streak.editCost(m.text, text) : 0; }
  return text.trim() || S.tray.length ? streak.cost(text, S.tray) : 0;
}
// Words or call time changed: what shows them.
function bankChanged() {
  paintWords();
  paintMeter();
  if (S.page === 'posts' && !S.conv) wall.streakChanged();
}

function syncSend() {
  const has = !!($('#text').value.trim() || S.tray.length || S.edit);
  $('#sendBtn').hidden = !has;
  $('#micBtn').hidden = has;
  $('#camBtn').hidden = has;
  paintWords();
}

function autosize() {
  const ta = $('#text');
  ta.style.height = 'auto';
  ta.style.height = Math.min(ta.scrollHeight, 160) + 'px';
}
function afterType() { autosize(); syncSend(); }

const saveDrafts = () => save('drafts');

function addTray(files) {
  const cv = cur();
  if (!cv || !canWrite(cv)) return;
  for (const file of files) {
    if (file.size > MAX_FILE) { toast(`${file.name} is over 25 MB`); continue; }
    if (S.tray.length >= 10) break;
    const kind = /^video\//.test(file.type) ? 'video' : /^audio\//.test(file.type) ? 'voice' : /^image\//.test(file.type) ? 'photo' : 'file';
    const t = { file, kind, url: kind === 'photo' ? URL.createObjectURL(file) : '' };
    const known = () => { t.known = true; if (S.tray.includes(t)) paintWords(); };
    if (kind === 'video' || kind === 'voice') t.wait = mediaInfo(file).then(i => { t.dur = i.dur; t.w = i.w; t.h = i.h; known(); });
    else if (kind === 'file' && TEXT_FILE(file)) t.wait = textWords(file).then(n => { t.words = n; known(); });
    S.tray.push(t);
  }
  paint('composer');
  $('#text').focus({ preventScroll: true });
}

// A text file is a message in a file: it uses its words (js/streak.js fileCost).
const TEXT_FILE = f => /^text\/(plain|markdown)$/.test(f.type) || (!f.type && /\.(txt|md|markdown|text)$/i.test(f.name || ''));
async function textWords(file) {
  try {
    const part = await file.slice(0, 1e6).text();
    return Math.ceil(streak.cost(part) * Math.max(1, file.size / 1e6));
  } catch { return 0; }
}
// How long a video or a sound file plays, in seconds (NaN when the browser
// can't tell), and a video's width and height (0 when unknown).
function mediaInfo(file) {
  return new Promise(res => {
    const el = document.createElement(/^audio\//.test(file.type) ? 'audio' : 'video'), url = URL.createObjectURL(file);
    const end = (dur, w = 0, h = 0) => { clearTimeout(t); el.removeAttribute('src'); URL.revokeObjectURL(url); res({ dur, w, h }); };
    const t = setTimeout(() => end(NaN), 5000);
    el.preload = 'metadata';
    el.muted = true;
    el.onloadedmetadata = () => end(Number.isFinite(el.duration) ? el.duration : NaN, el.videoWidth || 0, el.videoHeight || 0);
    el.onerror = () => end(NaN);
    el.src = url;
  });
}

function cancelCx() {
  if (S.edit) { $('#text').value = S.drafts[S.conv] || ''; afterType(); }
  S.edit = null;
  S.reply = null;
  paint('composer');
}

function startReply(id) {
  const m = S.index.get(id);
  if (!m) return;
  S.edit = null;
  S.reply = m;
  paint('composer');
  $('#text').focus();
}

function startEdit(id) {
  const m = S.index.get(id);
  if (!m || m.from !== me() || !m.text) return;
  S.reply = null;
  S.edit = id;
  const ta = $('#text');
  ta.value = m.text;
  afterType();
  paint('composer');
  ta.focus();
  ta.setSelectionRange(ta.value.length, ta.value.length);
}

async function startRec() {
  const cv = cur();
  if (!cv || rec) return;
  if (!window.MediaRecorder) { toast('This browser cannot record voice messages'); return; }
  if (!streak.canSend(streak.COST.min)) { streak.outOfWords(streak.COST.min); return; }
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
  catch { toast('No microphone access'); return; }
  const type = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/webm'].find(t => MediaRecorder.isTypeSupported?.(t)) || '';
  let mr;
  try { mr = new MediaRecorder(stream, type ? { mimeType: type } : undefined); } catch { stream.getTracks().forEach(t => t.stop()); toast('Could not start recording'); return; }
  // A voice message uses a word a second, so it stops when the words run out (or at 5 minutes).
  const r = rec = { mr, stream, chunks: [], t0: now(), send: false, conv: cv.id, most: Math.min(300, streak.left().words) };
  mr.ondataavailable = e => { if (e.data.size) r.chunks.push(e.data); };
  mr.onstop = async () => {
    stream.getTracks().forEach(t => t.stop());
    clearInterval(r.timer);
    rec = null;
    paint('composer');
    const dur = (now() - r.t0) / 1000;
    if (!r.send || dur < 0.7) return;
    const btype = (mr.mimeType || type || 'audio/webm').split(';')[0];
    const ext = btype.includes('mp4') ? 'm4a' : btype.includes('ogg') ? 'ogg' : 'webm';
    const target = S.convs[r.conv];
    if (target) { streak.spend(Math.min(streak.fileCost({ kind: 'voice', dur }), Math.max(streak.COST.min, r.most))); bankChanged(); }
    if (target) await sendFile(target, new File(r.chunks, `voice-message.${ext}`, { type: btype }), { voice: true, dur, reply: S.reply?.id || null });
    S.reply = null;
    paint('composer');
    scrollBottom();
  };
  r.timer = setInterval(() => {
    const s = (now() - r.t0) / 1000, end = r.most - s;
    $('#recTime').textContent = fmtDur(s) + (r.most < 300 && end <= 15 ? ` · ${Math.max(0, Math.ceil(end))}s left` : '');
    if (end <= 0) { if (r.most < 300) toast('Out of words: your voice message stopped there and was sent.'); stopRec(true); }
  }, 250);
  $('#recTime').textContent = '0:00';
  $('#recLvl').innerHTML = '<i></i>'.repeat(24);
  mr.start(250);
  paint('composer');
}
function stopRec(send) {
  if (!rec) return;
  rec.send = send;
  if (rec.mr.state !== 'inactive') rec.mr.stop();
}

/* ---------- voice playback ---------- */

const player = new Audio();
let playing = null;
function playVoice(fid) {
  const url = urls.get(fid);
  if (!url) return;
  if (playing === fid && !player.paused) { player.pause(); return; }
  if (playing !== fid) { player.src = url; playing = fid; }
  player.play().catch(() => {});
}
function voiceUi() {
  for (const el of $$('[data-voice]')) {
    const on = el.dataset.voice === playing;
    const btn = el.querySelector('.vp');
    const want = on && !player.paused ? 'pause' : 'play';
    if (btn.dataset.s !== want) { btn.innerHTML = icon(want); btn.dataset.s = want; }
    const dur = Number.isFinite(player.duration) && player.duration > 0 ? player.duration : +el.dataset.dur || 1;
    const p = on ? Math.min(1, player.currentTime / dur) : 0;
    const bars = el.querySelectorAll('.wave i');
    bars.forEach((b, i) => b.classList.toggle('on', i / bars.length < p));
    const vd = el.querySelector('.vd');
    if (on && !player.paused) vd.textContent = fmtDur(player.currentTime);
    else if (!vd.querySelector('[data-prog]')) vd.textContent = fmtDur(+el.dataset.dur);
  }
}
for (const ev of ['timeupdate', 'play', 'pause']) player.addEventListener(ev, voiceUi);
player.addEventListener('ended', () => { player.currentTime = 0; playing = null; voiceUi(); });

/* ---------- navigation ---------- */

function openConv(cid, focusId) {
  const cv = S.convs[cid];
  if (!cv) return;
  hidePop(cid);
  leavePage();
  if (S.conv !== cid) {
    if (S.conv && !S.edit) { S.drafts[S.conv] = $('#text').value; saveDrafts(); }
    S.conv = cid;
    S.limit = 120;
    S.reply = null;
    S.edit = null;
    S.tray.forEach(t => t.url && URL.revokeObjectURL(t.url));
    S.tray = [];
    S.stageFull = S.stageSmall = false;
    const theirs = msgsOf(cid).filter(m => m.from !== me() && !m.sys);
    S.newFrom = cv.unread ? theirs[Math.max(0, theirs.length - cv.unread)]?.ts || 0 : 0;
    if (cv.unread) fx.opened(theirs.slice(-Math.min(cv.unread, 30)), isBig);
    $('#text').value = S.drafts[cid] || '';
  }
  for (const p of others(cv)) if (!net.isOnline(p)) net.poke(p);
  paint('all');
  requestAnimationFrame(autosize);
  markReadSoon();
  if (!coarse()) setTimeout(() => $('#text')?.focus({ preventScroll: true }), 0);
  if (focusId) setTimeout(() => flashMsg(focusId), 60);
}

function openFriend(pid) {
  const c = S.contacts[pid];
  if (!c) return;
  openConv(ensureDm(pid).id);
}

function goHome() {
  if (S.conv && !S.edit) { S.drafts[S.conv] = $('#text').value; saveDrafts(); }
  S.conv = null;
  S.reply = S.edit = null;
  leavePage();
  paint('all');
}

// Posts, Chorus and Encore: pages in place of the home screen.
const PAGES = { posts: wall, chorus, encore };
function leavePage() {
  if (S.page) PAGES[S.page]?.hidden();
  S.page = null;
}
function openPage(k, o = {}) {
  if (k === 'posts') return openPosts(o.focus, o.first);
  if (!PAGES[k]) return;
  if (S.conv) goHome();
  if (S.page !== k) leavePage();
  S.page = k;
  renderView();
  renderTop();
  PAGES[k].shown();
  if (o.q) chorus.show(o);
}

/* ---------- posts (js/posts.js, js/wall.js) ---------- */

// The Posts page (from the top bar or the home screen). focus: a post to scroll
// to; first: one to put first (yours, just posted).
function openPosts(focus, first) {
  if (S.conv) goHome();
  if (S.page !== 'posts') leavePage();
  S.page = 'posts';
  renderView();
  wall.show({ focus, first });
  renderTop();
  wall.shown();
  if (!first) setTimeout(streakCheck, 900);
}

const isFriend = pid => mutual(pid) && !S.blocked.includes(pid);
const friendIds = () => Object.keys(S.contacts).filter(isFriend);

// How much you have talked with a friend lately, 0 to 1: their posts come higher.
function closeness(pid) {
  const list = S.msgs[dmId(pid)];
  if (!list?.length) return 0;
  const since = now() - 21 * 864e5;
  let n = 0;
  for (let i = list.length - 1; i >= 0 && list[i].ts > since; i--) if (!list[i].sys) n++;
  return Math.min(1, Math.log1p(n) / Math.log1p(80));
}

// Likes and comments on your posts, while harmonie is in front.
function heardPosts(acts) {
  if (document.hidden) return;
  const who = a => firstName(dn(S.contacts[a.by]) || a.name || 'Someone');
  const a = acts[0];
  const text = acts.length > 1 ? `${acts.length} new likes and comments on your posts`
    : a.k === 'like' ? `${who(a)} liked your post` : `${who(a)} commented: ${a.text.replace(/\s+/g, ' ').slice(0, 80)}`;
  toast(text, { key: 'posts', action: S.page === 'posts' && !S.conv ? '' : 'See', onAction: () => openPosts(a.p) });
}

const postHooks = {
  alert: (k, pid, d) => { if (S.contacts[pid]) guard.report(k, pid, d); },
  me: () => S.me.id,
  pub: () => S.keys.pub,
  name: () => S.me.name,
  color: () => S.me.color,
  isFriend,
  blocked: pid => S.blocked.includes(pid),
  friends: friendIds,
  online: pid => net.isOnline(pid),
  send: (pid, p) => net.send(pid, p),
  durable: (pid, k, p) => net.durable(pid, k, p),
  chat: closeness,
  pref: k => (k === 'ai' ? !!S.settings.aiPosts : k === 'fof' ? S.settings.fofPosts !== false : false),
  changed: (what, ids, extra) => {
    wall.changed(what, ids, extra);
    paint('top', 'home');
    if (what === 'new' && S.wantPost && ids.includes(S.wantPost)) { const id = S.wantPost; S.wantPost = ''; untoast('wantpost'); openPostLink(id); }
    if (what === 'new' && extra !== 'mine') newPosts(ids);
    if (S.conv && what !== 'pic' && ids.some(id => S.msgs[S.conv]?.some(m => m.post?.id === id))) paint('feed');
  },
  heard: heardPosts,
  unpic: fid => wall.unpic(fid),
};

const wallHooks = {
  camera: (o = {}) => camera.open({ to: 'post', stay: !!o.stay }),
  sharePost,
  friendList: () => camTargets().filter(t => t.pid).map(t => ({ id: t.pid, name: t.name, av: avatar(contact(t.pid), 44) })),
  me: () => S.me.id,
  meC: () => S.me,
  first: () => firstName(S.me.name),
  // How to show someone: your name for them if they are your contact, otherwise
  // the name they signed with (and no photo: harmonie only has friends' photos).
  who: (pid, name = '', color = '') => {
    if (pid === me()) return { name: S.me.name || 'You', first: firstName(S.me.name), friend: false, c: S.me };
    const c = S.contacts[pid], known = dn(c), nm = known || String(name).trim() || 'Someone';
    return { name: nm, first: firstName(nm), friend: isFriend(pid), c: known ? c : { id: pid, name: nm, color: safeColor(color), avatar: '' } };
  },
  isFriend,
  hasFriends: () => friendIds().length > 0,
  pref: k => S.settings[k],
  setPref: (k, v) => { S.settings[k] = v; save('settings'); },
  openChat: pid => openFriend(pid),
  confirm: (title, body, ok, fn) => confirmSheet(title, body, ok, fn),
  settings: () => settingsSheet('look', 'posts'),
  showing: () => S.page === 'posts' && !S.conv,
  posted: (id, o = {}) => {
    if (!o.stay && (S.page !== 'posts' || S.conv)) openPosts(null, id);
    postedToast('Posted.');
    celebrate(id);
  },
  deleted: id => { streak.deletedPost(id); bankChanged(); },
  // A message with a post or an answer uses its words in each chat it goes to.
  cost: text => streak.cost(text),
  canSend: n => streak.canSend(n),
  noWords: (n, o = { note: true }) => streak.outOfWords(n, o),
  spend: n => { streak.spend(n); bankChanged(); },
  streakOpen: () => streak.open(),
};

// The streak (js/streak.js): kept in the settings, so it goes with backups.
const streakHooks = {
  get: () => S.settings.streak,
  set: v => { S.settings.streak = v; save('settings'); },
  mine: () => posts.mine(),
  compose: () => { if (S.page !== 'posts' || S.conv) openPosts(); wall.compose(); },
  post: () => newPost(),
  fx: () => S.settings.effects !== false,
  play: name => fx.play(name),
  sounds: () => !!S.settings.sounds,
  free: () => ownerFree(),
  notify: (title, body) => notify(title, body, 'streak'),
  now: () => trueNow(),
};
/* ---------- the real time ----------
   Streaks, and the words and call time posts give, go by days, so a clock set
   ahead mustn't make days go by. harmonie's own website says what time it is
   (the Date on its answers), and the streak goes by that: this device's clock
   plus how far off it is. Checked at the start, when harmonie comes back to
   the front or online, when this device's clock moves, and every 10 minutes. */
let clockOff = 0, clockAt = -Infinity, clockBusy = false, clockWall = 0, clockMono = 0;
const trueNow = () => Date.now() + clockOff;
async function clockCheck(force = false) {
  if (clockBusy || noNet() || (!force && performance.now() - clockAt < 10 * 60e3)) return;
  clockBusy = true;
  try {
    const t0 = Date.now(), p0 = performance.now();
    const r = await fetch(`${location.pathname}?time=${t0}`, { method: 'HEAD', cache: 'no-store' });
    // (A copy kept by the website's cache is older by its Age.)
    const p1 = performance.now(), server = Date.parse(r.headers.get('Date') || '') + (Number(r.headers.get('Age')) || 0) * 1000;
    if (!Number.isFinite(server) || p1 - p0 > 8000) return;
    clockAt = p1;
    // The Date is in whole seconds, from about the middle of the wait. A few
    // minutes either way is a clock that drifted, not one that was moved.
    const off = server + 500 - (t0 + (p1 - p0) / 2);
    clockOff = Math.abs(off) < 5 * 60e3 ? 0 : Math.round(off);
    const fix = streak.timeFix();
    if (fix) timeFixed(fix);
  } catch {} finally { clockBusy = false; }
}
// This device's clock moved (not just time going by): check again now.
function clockMoved() {
  const w = Date.now(), m = performance.now(), moved = clockWall && Math.abs((w - clockWall) - (m - clockMono)) > 2 * 60e3;
  clockWall = w;
  clockMono = m;
  return moved;
}
function timeFixed(fix) {
  const parts = [fix.days && `${fix.days} streak day${fix.days > 1 ? 's' : ''}`, fix.words && `${fix.words} words`, fix.mins && `${fix.mins} min of calls`].filter(Boolean);
  if (parts.length) toast(`This device’s clock was set ahead, so ${parts.length > 1 ? parts.slice(0, -1).join(', ') + ' and ' + parts.at(-1) : parts[0]} from then don’t count.`, { key: 'timefix', ms: 9000 });
  bankChanged();
  wall.streakChanged();
  paint('home');
}
/* ---------- harmonie's owner, and unlimited (js/owner.js) ---------- */

// meOwner: this account is harmonie's owner. gift: the unlimited the owner
// gave you, checked: { on, at, by, ... } (the newest, on or off).
let meOwner = false, gift = null;
function ownerFree() {
  if (meOwner) return { owner: true };
  return gift?.on ? { by: firstName(nameOf(gift.by)) || 'harmonie’s owner' } : null;
}
// At the start: whether you're the owner, and whether the unlimited you were
// given is still real (it's checked again each time, not taken on trust).
async function ownerStart() {
  try {
    meOwner = await owner.isOwner(me());
    gift = S.settings.gift ? await owner.check(S.settings.gift, me()) : null;
  } catch (e) { console.warn('harmonie: owner', e); }
  if (meOwner || gift?.on) { bankChanged(); paint('home'); }
}
// The owner gave you unlimited, or took it back. Only the owner's own account
// can: it's signed with their key, names you, and is newer than the last one.
async function gotGift(pid, d) {
  const got = { to: d.to, on: d.on, at: d.at, pub: d.pub, sig: d.sig };
  let g = await owner.check(got, me());
  // Open since before the owner was named? The website's list of owners first.
  if ((!g || g.by !== pid) && d.to === me() && await owner.fresh()) g = await owner.check(got, me());
  if (!g || g.by !== pid) { if (d.to === me()) guard.report('forged', pid, { what: 'gift' }); return ack(pid, d); }
  ack(pid, d);
  if (gift && g.at <= gift.at) return;
  const was = !!gift?.on;
  gift = g;
  S.settings.gift = { to: g.to, on: g.on, at: g.at, pub: g.pub, sig: g.sig };
  save('settings');
  bankChanged();
  paint('home');
  const who = firstName(nameOf(pid)) || 'harmonie’s owner';
  if (g.on && !was) streak.pop({ big: '<span class="spop-e">♾️</span>', title: `${who} gave you unlimited!`, text: 'No limits on words, calls or posts, for as long as they say.', ms: 7000, fx: 'confetti', ding: 'pop' });
  else if (!g.on && was) streak.pop({ size: 'small', big: '<span class="spop-e">♾️</span>', title: `${who} took back unlimited`, text: 'Words and call time come from posting again, like before.', ms: 6000 });
}
// The owner: give a friend unlimited, or take it back. It waits on this device
// until their harmonie (version 22 or later) takes it.
async function giveUnlimited(pid, on) {
  if (!meOwner || !mutual(pid)) return;
  const g = await owner.make(pid, on, S.keys.pub);
  (S.settings.gifts ||= {})[pid] = g; // kept, to send again (see ready2)
  save('settings');
  await net.durable(pid, 'gift', { t: 'gift', ...g });
  const c = S.contacts[pid], who = cap(dn(c) || 'They');
  const when = (c.app || 0) < 22 ? ' once their harmonie updates' : net.isOnline(pid) ? '' : ' next time they’re online';
  toast(on ? `${who} ${when ? `gets unlimited${when}` : 'has unlimited now'}.` : `Unlimited taken back from ${dn(c) || 'them'}${when ? `: they hear${when}` : ''}.`, { ms: 5000 });
}
const gaveTo = pid => !!S.settings.gifts?.[pid]?.on;
// From a friend's menu or profile: give, or (after asking) take back.
function giftTap(pid) {
  if (!gaveTo(pid)) return giveUnlimited(pid, true);
  confirmSheet('Take back unlimited?', `${cap(dn(S.contacts[pid]) || 'They')} goes back to getting words and call time from posting.`, 'Take it back', () => giveUnlimited(pid, false));
}

// After a post of yours: the streak's pop-ups, more for a post that shares more,
// and the texts and call time it gives.
function celebrate(id) {
  const p = posts.get(id)?.p;
  if (!p) return;
  streak.posted({ id, text: p.text, pics: p.pics.length, video: p.pics.some(x => posts.isVideo(x.type)) });
  wall.streakChanged();
  bankChanged();
  paint('home');
}
// Writing a post from a chat or a call (out of texts or call time): the
// composer opens on top, and after posting you're still where you were.
function newPost() {
  if (camera.isOpen()) return;
  wall.compose({ stay: true });
}
// Every minute: the streak warning on the home screen, and while harmonie is
// in front, on the home screen or Posts, with nothing else open, a reminder
// before the streak runs out, or a word once it has. With harmonie open in
// the background, a reminder comes as a notification, if they're on.
function streakCheck() {
  clockCheck(clockMoved());
  if (S.page === 'posts') wall.streakChanged(); // a new day: what it says changes
  paintStreakBan();
  if (!S.me || $('#shell').hidden) return;
  if (document.hidden) { if (notesOn()) streak.check(trueNow(), true); return; }
  if (S.conv || (S.page && S.page !== 'posts') || sheetOpen() || S.ring || rtc.call.conv || $('.menu') || streak.popping()) return;
  streak.check();
}
// The streak warning on the home screen, while today's post is missing.
function paintStreakBan() {
  const el = $('#home .sban'), html = streak.banner();
  if (el) { if (html) el.outerHTML = html; else el.remove(); }
  else if (html && !S.page) $('#home .hubwrap')?.insertAdjacentHTML('afterend', html);
}

// Sending a post to friends: the post goes to each of them, and a message
// with it in your chat, so it opens from there.
async function sharePost(pids, id, note) {
  const rec = posts.get(id);
  if (!rec) return;
  const p = rec.p, who = wallHooks.who(p.by, p.name, p.color);
  const kind = p.pics.length ? (posts.isVideo(p.pics[0].type) ? 'video' : 'photo') : 'text';
  const snip = p.text.replace(/\s+/g, ' ').trim().slice(0, 140);
  const ref = { id: p.id, by: p.by, name: str(p.name, 40), snip, kind, note: !!note };
  // What older versions of harmonie show instead of the post.
  const plain = `📮 ${p.by === me() ? 'My post' : `${who.first}’s post`}${snip ? `: “${snip.length > 100 ? snip.slice(0, 100) + '…' : snip}”` : kind === 'text' ? '' : ` (a ${kind})`}`;
  const sent = [], per = note ? streak.cost(note) : 0;
  for (const pid of pids) {
    if (!posts.give(pid, id)) continue;
    if (per) { streak.spend(per); bankChanged(); }
    await post(ensureDm(pid), { text: note || plain, post: ref });
    sent.push(firstName(nameOf(pid)));
  }
  if (sent.length) toast(`Sent to ${sent.length <= 2 ? sent.join(' and ') : `${sent.length} friends`}`);
}

// After posting. With only a few friends, a nudge to invite more: posts are
// better with more people to see them.
function postedToast(text) {
  const few = friendIds().length < 3;
  if (few) return toast(`${text} Invite friends, so more people see your posts.`, { key: 'posted', action: 'Invite', onAction: invite, ms: 7000 });
  toast(text + (friendIds().some(net.isOnline) ? '' : ' Your friends get it when they’re online.'), { key: 'posted' });
}
function invite() {
  if (navigator.share) return navigator.share({ title: 'harmonie', text: `Add me on harmonie, ${S.me.name}`, url: myLink() }).catch(() => {});
  copy(myLink(), 'Your link is copied: send it to a friend');
}

// A friend posted: say so now and then, while harmonie is in front and Posts isn't open.
let lastPostNote = 0;
function newPosts(ids) {
  if (document.hidden || (S.page === 'posts' && !S.conv) || camera.isOpen()) return;
  const t = now();
  const list = ids.map(id => posts.get(id)).filter(rec => rec && isFriend(rec.p.by) && t - rec.p.at < 6 * 3600e3 && posts.visible(rec.p.id));
  if (!list.length || t - lastPostNote < 3 * 60e3) return;
  lastPostNote = t;
  const p = list[0].p, who = firstName(nameOf(p.by));
  const what = p.pics.length ? (posts.isVideo(p.pics[0].type) ? 'a video' : p.pics.length > 1 ? `${p.pics.length} photos` : 'a photo') : 'something new';
  toast(list.length > 1 ? `${list.length} new posts from your friends` : `${who} posted ${what}`, { key: 'newpost', action: 'See', onAction: () => openPosts(p.id, p.id) });
}

// A post someone sent in a chat: open it, or ask them for it first.
function openPostLink(id, from) {
  const rec = posts.get(id);
  if (rec) {
    if (!posts.visible(id)) return toast(rec.p.ai && !S.settings.aiPosts ? 'This post was made with AI, and your Posts settings hide those.' : 'Your Posts settings hide this post.');
    return openPosts(id, id);
  }
  S.wantPost = id;
  if (from && posts.ask(from, id)) toast('Getting the post…', { key: 'wantpost' });
  else toast(`The post comes once ${from ? firstName(nameOf(from)) : 'your friend'} is online`);
}

// What the camera borrows (js/camera.js): who you can send to, and sending.
function camTargets() {
  const out = [];
  for (const pid of friendIds()) out.push({ id: dmId(pid), pid, name: nameOf(pid), av: avatar(contact(pid), 50), last: S.convs[dmId(pid)]?.last || 0 });
  for (const cv of Object.values(S.convs)) if (cv.kind === 'group' && !cv.left) out.push({ id: cv.id, name: convName(cv), av: convAv(cv, 50), last: cv.last || 0 });
  return out.sort((a, b) => b.last - a.last).slice(0, 40);
}
const hubHooks = {
  camera: () => camera.open({ to: S.page === 'posts' ? 'post' : S.conv || '' }),
  go: k => openPage(k),
  unseen: () => posts.unseen(),
};
const keep = k => ({ load: () => db.get('kv', k), save: v => db.put('kv', v, k).catch(e => console.error(e)) });
// Chorus searches the web through harmonie's search helper: a Cloudflare Worker
// named harmonie-search on the same Cloudflare account as the push relay (see
// search-helper/README.md). If it isn't set up, Chorus uses its other sources.
const SEARCH_HELPER = /^https:\/\/harmonie-push\./.test(push.RELAY) ? push.RELAY.replace(/^https:\/\/harmonie-push\./, 'https://harmonie-search.').replace(/\/+$/, '') : '';
const chorusHooks = { ...keep('chorus'), share: (text, title) => shareSheet(text, title), helper: SEARCH_HELPER };
const encoreHooks = { ...keep('encore'), share: (text, title) => shareSheet(text, title), home: () => goHome(), chorus: q => openPage('chorus', { q }) };

// Sends a bit of text (an answer, a link) to the friends and groups you pick.
function shareSheet(text, title = 'Send to a friend') {
  const list = camTargets();
  if (!list.length) return toast('Add a friend first, then you can send them things.');
  const pick = new Set();
  const el = sheet(`<h2>${esc(title)}</h2>
    <p class="shprev">${esc(text.length > 300 ? text.slice(0, 300) + '…' : text)}</p>
    <div class="sendto">${list.map(t => `<button type="button" class="sto" data-sto="${esc(t.id)}" aria-pressed="false">${t.av}<span class="nm">${esc(t.name)}</span><span class="ck">${icon('check')}</span></button>`).join('')}</div>
    <input class="input" id="shNote" maxlength="500" placeholder="Add a message (if you like)" aria-label="Message" enterkeyhint="send">
    <div class="actions"><button type="button" class="btn" data-close>Cancel</button><button type="button" class="btn primary" id="shGo" disabled>${icon('send')}<span>Send</span></button></div>`, { cls: 'psend' });
  const go = el.querySelector('#shGo');
  const send = async () => {
    if (!pick.size) return;
    const note = el.querySelector('#shNote').value.trim(), body = (note ? `${note}\n\n${text}` : text).slice(0, 4000);
    const per = note ? streak.cost(note) : 0;
    if (per && !streak.canSend(per * pick.size)) { streak.outOfWords(per * pick.size, { note: true }); return; }
    closeSheet();
    const names = [];
    for (const id of pick) {
      let cv = S.convs[id];
      if (!cv) { const pid = friendIds().find(p => dmId(p) === id); if (pid) cv = ensureDm(pid); }
      if (!cv || !canWrite(cv)) continue;
      if (per) { streak.spend(per); bankChanged(); }
      await post(cv, { text: body });
      names.push(firstName(convName(cv)));
    }
    if (names.length) toast(`Sent to ${names.length <= 2 ? names.join(' and ') : `${names.length} chats`}.${friendIds().some(net.isOnline) ? '' : ' Your friends get it when they’re online.'}`);
  };
  el.addEventListener('click', e => {
    const b = e.target.closest('[data-sto]');
    if (b) {
      const id = b.dataset.sto;
      if (pick.has(id)) pick.delete(id); else pick.add(id);
      b.setAttribute('aria-pressed', String(pick.has(id)));
      go.disabled = !pick.size;
      go.querySelector('span').textContent = pick.size > 1 ? `Send to ${pick.size}` : 'Send';
      return;
    }
    if (e.target.closest('#shGo')) send();
  });
  el.querySelector('#shNote').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); send(); } });
}

const camHooks = {
  busy: () => (rtc.call.conv ? 'You can use the camera once the call ends.' : ''),
  camId: () => S.settings.dev?.cam || '',
  why: e => mediaHelp('cam', e),
  aiMark: f => posts.aiMark(f),
  maxFile: MAX_FILE,
  maxPost: t => posts.maxPost(t),
  targets: camTargets,
  sound: () => { if (S.settings.sounds) sfx.shutter(); },
  async send(id, file, text, m) {
    let cv = S.convs[id];
    if (!cv) { const pid = friendIds().find(p => dmId(p) === id); if (pid) cv = ensureDm(pid); }
    if (!cv || !canWrite(cv)) return;
    streak.spend(camHooks.cost(text, m));
    bankChanged();
    await sendFile(cv, file, { text, dur: m.dur, w: m.w, h: m.h });
  },
  // What sending it to one chat uses: the words with it, and the photo, or the video's seconds.
  cost: (text, m) => streak.cost(text, [{ kind: m.kind === 'video' ? 'video' : 'photo', dur: m.dur }]),
  // Enough words for that? Posting it too gives more first.
  canSend: (n, posting) => streak.canSend(n, posting),
  noWords: (n, turnOnPost) => streak.outOfWords(n, turnOnPost ? { camera: 'off', action: 'Post it too', onAction: turnOnPost } : { camera: 'on', action: null }),
  // How far a post goes (1 to 7 steps): the same choice as when writing a post.
  reach: {
    max: posts.REACH, get: () => posts.stepsOf(S.settings.postAud), set: n => { S.settings.postAud = posts.stepsOf(n); save('settings'); },
    name: wall.reachName, line: wall.reachLine, icon: wall.reachIcon,
  },
  async post(m, text, ai) {
    const rec = await posts.create({ text, pics: [{ blob: m.blob, type: m.type, w: m.w, h: m.h }], aud: posts.stepsOf(S.settings.postAud), ai: !!ai });
    S.settings.postTip = true;
    save('settings');
    return rec?.p.id || '';
  },
  done({ to, postId, from, stay }) {
    const names = to.map(id => (S.convs[id] ? firstName(convName(S.convs[id])) : '')).filter(Boolean);
    const sent = names.length ? `Sent to ${names.length <= 2 ? names.join(' and ') : `${names.length} chats`}` : '';
    const later = friendIds().some(net.isOnline) ? '' : ' Your friends get it when they’re online.';
    if (postId) { postedToast(sent ? `${sent} and posted.` : 'Posted.'); celebrate(postId); }
    else toast(`${sent}.${later}`);
    if (stay || (from && from !== 'post')) return; // back to the chat it was taken from
    if (postId) openPosts(null, postId);
    else if (to.length === 1 && !from) openConv(to[0]);
  },
};

function flashMsg(id) {
  const m = S.index.get(id);
  if (!m) return;
  if (S.conv !== m.conv) { openConv(m.conv, id); return; }
  const list = msgsOf(m.conv), i = list.indexOf(m);
  if (i < list.length - S.limit) { S.limit = list.length - i + 20; renderFeed(); }
  const el = $(`#feed [data-id="${id}"]`);
  if (!el) return;
  el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  el.classList.remove('flash');
  void el.offsetWidth;
  el.classList.add('flash');
}

function openFromTag(tag) {
  if (typeof tag !== 'string') return;
  if (tag.startsWith('req:')) { requestSheet(tag.slice(4)); return; }
  if (S.convs[tag]) openConv(tag);
}

/* ---------- the connection check ---------- */

// The kind of device and app, in a few words.
function deviceKind() {
  const ua = navigator.userAgent;
  const ipad = /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const dev = /iPhone/.test(ua) ? 'iPhone' : ipad ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : 'Linux';
  const br = /EdgA?\/|EdgiOS/.test(ua) ? 'Edge' : /Firefox|FxiOS/.test(ua) ? 'Firefox' : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'a browser';
  const app = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  return `${dev}, ${app ? (/iP/.test(dev) ? 'Home Screen app' : 'installed app') : br}`;
}
const idTail = id => id.slice(-5);
const since = t => { const s = Math.max(0, Math.round((Date.now() - t) / 1000)); return s < 90 ? `${s}s` : s < 5400 ? `${Math.round(s / 60)}m` : `${Math.round(s / 3600)}h`; };

// Checks what this device can reach, step by step, in words, with a report to copy.
let checkRun = 0;
async function connCheck() {
  const run = ++checkRun;
  const people = Object.values(S.contacts)
    .filter(c => (c.friend || c.they) && c.id !== me() && !S.blocked.includes(c.id))
    .sort((a, b) => (mutual(a.id) - mutual(b.id)) || dn(a).localeCompare(dn(b)))
    .slice(0, 12);
  const wait = '<span class="dot"></span>';
  const el = sheet(`<h2>Connection check</h2>
    <p class="sub">What harmonie on this device can reach right now.</p>
    <ul class="checks">
      <li class="ok">${icon('check')}<span>harmonie ${VERSION} on ${esc(deviceKind())}</span></li>
      <li class="wait" data-k="srv">${wait}<span>Introduction server: checking…</span></li>
      <li class="wait" data-k="echo">${wait}<span>Messages through the server: checking…</span></li>
      <li class="wait" data-k="push">${wait}<span>Notifications when harmonie is closed: checking…</span></li>
    </ul>
    ${people.length ? `<h3>Friends and requests</h3><ul class="checks">${people.map(c => `<li class="wait" data-pid="${c.id}">${wait}<span><b>${esc(dn(c) || 'Someone')}</b> <small>ID …${idTail(c.id)}</small><span class="r">Checking…</span></span></li>`).join('')}</ul>` : ''}
    <p class="fine block">Your ID ends in <b>…${idTail(me())}</b>. Compare with your friend: the ending next to their name here should be the one their own check shows as theirs. If it isn’t, one of you is using another copy of harmonie (on iPhone, Safari and the Home Screen app are separate): add each other again from the copies you use.</p>
    <div class="actions"><button class="btn" data-x="again">Check again</button><button class="btn primary" data-x="copy">${icon('copy')}Copy report</button></div>`, { cls: 'conncheck' });
  const done = { srv: '', echo: '', push: '', f: {} };
  const live = () => run === checkRun && el.isConnected;
  const put = (li, cls, text) => {
    if (!li || !live()) return;
    li.className = cls;
    li.firstElementChild.outerHTML = cls === 'ok' ? icon('check') : cls === 'bad' ? icon('x') : cls === 'off' ? icon('bellOff') : wait;
    const r = li.querySelector('.r');
    if (r) r.textContent = text; else li.lastElementChild.textContent = text;
  };
  el.addEventListener('click', e => {
    const x = e.target.closest('[data-x]')?.dataset.x;
    if (x === 'again') connCheck();
    else if (x === 'copy') copy(report(), 'Report copied. Paste it wherever you need it.');
  });

  function report() {
    const d = net.diag(people.map(c => c.id));
    const nw = navigator.connection?.type || navigator.connection?.effectiveType;
    const out = [
      `harmonie connection check, ${new Date().toLocaleString()}`,
      `harmonie ${VERSION} on ${deviceKind()}${nw ? `, network: ${nw}` : ''}${navigator.onLine === false ? ', offline' : ''}`,
      `Server: ${done.srv || d.status}${S.settings.server ? ' (own server)' : ''}${d.drops ? `, lost ${d.drops}×` : ''}${d.err ? `, last error ${d.err} ${since(d.errAt)} ago` : ''}`,
      `Through the server: ${done.echo || 'not checked'}${d.cutoffs || d.notesOff ? `, server hung up after notes${d.notesOff ? ' (off)' : ` ${d.cutoffs}×`} code ${d.cutCode} ${since(d.cutAt)} ago` : ''}, pieces ${d.frameSize}, allowance ${d.allowance}/${d.rate}s${S.settings.turn?.urls ? ' · relay (TURN) set' : ''}`,
      `Notifications when closed: ${done.push || 'not checked'}`,
      `Your ID: …${idTail(me())}`,
    ];
    const h = rtc.hearing();
    if (h) {
      const sound = h.chain
        ? (h.louder ? 'levelled (speaker)' : h.speaker ? 'straight (the leveller didn\'t load)' : 'as it comes (earpiece or headset)') + (h.direct ? `, ${h.viaChain} of ${h.direct} direct through it` : '')
        : `played straight${h.phone ? ` (sound ${h.sound}, output ${h.out})` : ''}`;
      out.push(`In a call: ${h.direct} direct, ${h.relayed} through the server; sound ${sound}`);
    }
    for (const f of d.friends) {
      const c = S.contacts[f.pid] || {};
      const rel = mutual(f.pid) ? 'friends' : c.friend ? 'you asked' : 'they asked';
      const l = f.link;
      const pr = c.pushRes;
      out.push(`${dn(c) ? firstName(dn(c)) : 'Someone'} …${idTail(f.pid)} (${rel}, v${c.app || '?'}): ${done.f[f.pid] || 'not checked'}${f.heard ? `, last heard ${since(f.heard)} ago` : ''}${l ? `, server route ${l.out} out, ${l.in} in${l.bad || l.late || l.gaps ? ` (${l.bad} unreadable, ${l.late} late, ${l.gaps} gaps)` : ''}` : ''}${c.push ? `, can wake them${pr ? ` (last push ${since(pr.at)} ago: ${pr.r}${pr.r === 'sent' ? '' : ' ' + pr.why})` : ''}` : ', can’t wake them'}`);
      if (f.steps.length) out.push('  ' + f.steps.map(([t, w]) => `${since(t)} ago ${w}`).join('; '));
    }
    if (d.trail.length) out.push('Recent packets: ' + d.trail.slice(-24).map(([t, w]) => `${since(t)} ago ${w}`).join('; '));
    return out.join('\n');
  }

  // The server.
  const srv = el.querySelector('[data-k="srv"]'), echo = el.querySelector('[data-k="echo"]');
  if (net.status !== 'online') {
    net.wake(true);
    for (let i = 0; i < 40 && net.status !== 'online' && live(); i++) await sleep(250);
  }
  if (!live()) return;
  const d0 = net.diag([]);
  if (net.status === 'online') {
    done.srv = `connected for ${since(d0.linkedAt)}`;
    put(srv, 'ok', `Introduction server: connected${S.settings.server ? ` (${serverUrl()})` : ''}.`);
  } else {
    done.srv = `not connected (${net.status})`;
    put(srv, 'bad', {
      elsewhere: 'harmonie is open in another tab or window. Use it there, or close it and press Check again.',
      taken: 'The server says your ID is already in use. Close harmonie everywhere else on this device, then press Check again.',
      unsupported: 'This browser can’t make the connections harmonie needs.',
    }[net.status] || (navigator.onLine === false
      ? 'This device is offline. harmonie reconnects when it’s back online.'
      : 'Can’t reach the introduction server. harmonie keeps trying: if this lasts, the server may be down for a while.'));
  }
  // Notes through the server: the same path messages take when there's no direct connection.
  const ms = net.status === 'online' && !d0.notesOff ? await net.echoTest() : null;
  if (!live()) return;
  if (ms != null) { done.echo = `works (${ms} ms)`; put(echo, 'ok', `Messages through the server: work (${(ms / 1000).toFixed(2)} s).`); }
  else if (d0.notesOff) { done.echo = 'off: the server hangs up on them'; put(echo, 'bad', 'Messages through the server: this introduction server hangs up on them, so they’re off. Direct connections still work. Reloading harmonie tries again.'); }
  else { done.echo = net.status === 'online' ? 'no answer in 5 s' : 'not checked (offline)'; put(echo, 'bad', net.status === 'online' ? 'Messages through the server: no answer. The server may be busy: press Check again in a minute.' : 'Messages through the server: can’t check without the server.'); }

  // Being woken while closed: this device's push address, and the relay.
  const pl = el.querySelector('[data-k="push"]');
  if (!push.supported()) {
    done.push = 'not possible in this browser';
    put(pl, 'off', iosBrowser() && !('Notification' in window)
      ? 'Notifications when harmonie is closed: on iPhone and iPad, only for harmonie on the Home Screen.'
      : 'Notifications when harmonie is closed: this browser can’t do them.');
  } else if (!notesOn()) {
    done.push = 'off';
    put(pl, 'off', 'Notifications when harmonie is closed: off. Turn on notifications in Settings to get them.');
  } else {
    await pushCheck();
    const relay = pushOn() && await push.relayReady();
    if (!live()) return;
    if (!pushOn() && pushWait) { done.push = `no push address yet, trying again: ${pushErr}`; put(pl, 'bad', 'Notifications when harmonie is closed: not set up yet. It’s taking a while: harmonie keeps trying.'); }
    else if (!pushOn()) { done.push = `no push address: ${pushErr || 'unknown'}`; put(pl, 'bad', `Notifications when harmonie is closed: not set up, because ${pushErr ? pushWhy() : 'of an unknown problem'}.`); }
    else if (!relay) { done.push = 'push relay not reachable'; put(pl, 'bad', 'Notifications when harmonie is closed: the push relay doesn’t answer, so friends can’t wake this device right now.'); }
    else { done.push = `on (${new URL(S.push.sub.e).host}), relay ready`; put(pl, 'ok', 'Notifications when harmonie is closed: on. Friends with harmonie 10 or newer can wake this device.'); }
  }

  // Each friend.
  await Promise.all(people.map(async c => {
    const li = el.querySelector(`[data-pid="${c.id}"]`);
    const nm = known(c.id), theirs = nm ? `${nm}’s` : 'their';
    const via = () => net.route(c.id);
    const say = (cls, text, short) => { done.f[c.id] = short; put(li, cls, text); };
    const ok = () => say('ok', via() === 'direct' ? 'Connected directly.' : 'Connected through the server, end-to-end encrypted.', via() === 'direct' ? 'connected directly' : 'connected through the server');
    if (via() === 'direct' || via() === 'relay') return ok();
    if (net.status !== 'online') return say('bad', 'Can’t check without the server.', 'not checked (offline)');
    net.poke(c.id);
    const there = await net.reachTest(c.id, 10000);
    if (!live()) return;
    if (via() === 'direct' || via() === 'relay') return ok();
    if (there === null) return say('bad', 'Can’t check without the server.', 'not checked (offline)');
    if (!there) {
      return say('bad', `The server says ${theirs} harmonie isn’t connected right now. If it is open, compare your ID endings (below).`, 'the server says their harmonie isn’t connected');
    }
    if (there === 'quiet') {
      return say('bad', `${cap(theirs)} harmonie is connected to the server but doesn’t answer, so ${nm ? 'it' : 'theirs'} is probably an older version that can’t connect. Ask ${nm || 'them'} to close harmonie completely and open it again, to update to version ${VERSION}.`, 'on the server, but no answer (older version?)');
    }
    for (let i = 0; i < 48 && !net.isOnline(c.id) && live(); i++) await sleep(250);
    if (!live()) return;
    if (net.isOnline(c.id)) return ok();
    say('bad', `${cap(theirs)} harmonie answers, but the connection didn’t finish yet. Press Check again in a minute. If it keeps happening, copy the report.`, 'answers, but not connected yet');
  }));
}

/* ---------- menus & sheets ---------- */

const msgIdOf = el => el.closest('[data-id]')?.dataset.id;

async function copy(text, what = 'Copied') {
  try { await navigator.clipboard.writeText(text); toast(what); }
  catch { toast('Could not copy. Select the text and copy it yourself.'); }
}

function reactRow(onPick, more = true) {
  return {
    head: `<div class="reacts">${REACTS.map(e => `<button data-pick="${e}" aria-label="React ${e}">${e}</button>`).join('')}${more ? `<button data-pick="+" class="plus" aria-label="More emoji">${icon('plus')}</button>` : ''}</div>`,
    onMount: el => el.querySelector('.reacts').addEventListener('click', e => {
      const b = e.target.closest('[data-pick]');
      if (!b) return;
      const anchor = el.querySelector('.reacts');
      const r = anchor.getBoundingClientRect();
      closeMenu();
      if (b.dataset.pick === '+') emojiPicker(pointAt(r.left, r.top), onPick);
      else onPick(b.dataset.pick);
    }),
  };
}
const pointAt = (x, y) => ({ getBoundingClientRect: () => ({ left: x, right: x, top: y, bottom: y, width: 0, height: 0 }) });

function emojiPicker(anchor, onPick) {
  menu(anchor, [], {
    cls: 'emoji-menu',
    head: `<div class="emojis">${EMOJI.map(e => `<button data-e="${e}">${e}</button>`).join('')}</div>`,
    onMount: el => el.addEventListener('click', e => {
      const b = e.target.closest('[data-e]');
      if (b) { closeMenu(); onPick(b.dataset.e); }
    }),
  });
}

function insertEmoji(e) {
  const ta = $('#text');
  ta.focus();
  ta.setRangeText(e, ta.selectionStart ?? ta.value.length, ta.selectionEnd ?? ta.value.length, 'end');
  afterType();
}

function msgMenu(id, anchor) {
  const m = S.index.get(id), cv = cur();
  if (!m || m.sys || m.del || !cv) return;
  const mine = m.from === me(), url = m.file && urls.get(m.file.id);
  const items = [
    canWrite(cv) && { label: 'Reply', icon: 'reply', on: () => startReply(id) },
    m.text && { label: 'Copy text', icon: 'copy', on: () => copy(m.text) },
    mine && m.text && { label: 'Edit', icon: 'edit', on: () => startEdit(id) },
    S.settings.effects !== false && fx.has(m, isBig(m)) && { label: 'Replay effect', icon: 'sparkle', on: () => fx.message(m, isBig(m), 'again') },
    url && { label: 'Save file', icon: 'download', on: () => { const a = Object.assign(document.createElement('a'), { href: url, download: m.file.name }); a.click(); } },
    mine && { label: 'Delete for everyone', icon: 'trash', danger: true, on: () => confirmDelete(id) },
  ];
  menu(anchor, items, canWrite(cv) ? reactRow(e => react(id, e)) : {});
}

function confirmDelete(id) {
  const el = sheet(`<h2>Delete this message?</h2><p class="sub">It disappears for everyone in the chat. Friends who are offline will see it go next time you are both online.</p>
    <div class="actions"><button class="btn" data-close>Cancel</button><button class="btn danger-fill" data-x="del">Delete</button></div>`);
  el.querySelector('[data-x="del"]').addEventListener('click', () => { closeSheet(); deleteMsg(id); });
}

function convMenu(anchor) {
  const cv = cur();
  if (!cv) return;
  const items = [
    { label: cv.kind === 'group' ? 'Group details' : 'Profile', icon: cv.kind === 'group' ? 'users' : 'user', on: infoSheet },
    { label: 'Search messages', icon: 'search', on: searchSheet },
    { label: cv.muted ? 'Unmute notifications' : 'Mute notifications', icon: cv.muted ? 'bell' : 'bellOff', on: () => toggleMute(cv) },
    cv.kind === 'dm' && { label: 'Edit name', icon: 'edit', on: () => nickSheet(others(cv)[0]) },
    cv.kind === 'group' && !cv.left && { label: 'Leave group', icon: 'leave', danger: true, on: () => confirmLeave(cv) },
  ];
  menu(anchor, items, { align: 'right' });
}

function infoSheet() {
  const cv = cur();
  if (!cv) return;
  if (cv.kind === 'group') groupSheet(cv); else contactSheet(others(cv)[0]);
}

/* ---------- people: the contact card, the hold menu, names, blocking ---------- */

function contactSheet(pid) {
  const c = S.contacts[pid];
  if (!c) return;
  const cv = S.convs[dmId(pid)], blocked = S.blocked.includes(pid);
  const friends = mutual(pid), sent = c.friend && !c.they, asked = !c.friend && c.they;
  const renamed = c.nick && c.name && c.nick !== c.name;
  const el = sheet(`<div class="profile">
      <span class="ring ${blocked ? 'off' : presence(pid)}">${avatar(c, 92)}</span>
      <h2 class="nm"><span>${esc(dn(c) || 'New friend')}</span><button class="ib" data-x="nick" aria-label="Edit the name you see" title="Edit name">${icon('edit')}</button></h2>
      ${renamed ? `<p class="sub">Their own name: ${esc(c.name)}</p>` : ''}
      <p class="sub">${esc(blocked ? 'Blocked' : statusText(pid))}</p>
      ${c.status && !blocked ? `<p class="status-q">${esc(c.status)}</p>` : ''}
      ${meOwner && gaveTo(pid) && !blocked ? '<p class="owner-l">♾️ Has unlimited from you</p>' : ''}
      ${!blocked && routeNote(pid) ? `<p class="fine route">${esc(routeNote(pid))}</p>` : ''}
    </div>
    <div class="actions${friends && !blocked ? ' cardacts' : ''}">${
      blocked ? `<button class="btn primary" data-x="unblock">Unblock</button>` :
      friends ? `${S.conv !== dmId(pid) ? `<button class="btn" data-x="msg">${icon('send')}Message</button>` : ''}<button class="btn" data-x="call">${icon('phone')}Call</button><button class="btn" data-x="video">${icon('video')}Video</button>` :
      asked ? `<button class="btn" data-x="decline">Decline</button><button class="btn primary" data-x="accept">Accept</button>` :
      sent ? `<button class="btn" data-x="resend">${icon('userPlus')}Send request again</button>` :
      `<button class="btn primary" data-x="add">${icon('userPlus')}Add friend</button>`}</div>
    <div class="list">
      <button data-x="nick">${icon('edit')}<span>Edit name</span></button>
      ${cv ? `<button data-x="mute">${icon(cv.muted ? 'bell' : 'bellOff')}<span>${cv.muted ? 'Unmute notifications' : 'Mute notifications'}</span></button>` : ''}
      ${sent && !blocked ? `<button data-x="cancel">${icon('x')}<span>Cancel friend request</span></button>` : ''}
      ${meOwner && friends && !blocked ? `<button data-x="gift">${icon('gift')}<span>${gaveTo(pid) ? 'Take back unlimited' : 'Give unlimited ∞'}</span></button>` : ''}
      ${friends && !blocked ? `<button data-x="remove" class="danger">${icon('userMinus')}<span>Remove friend</span></button>` : ''}
      ${blocked ? '' : `<button data-x="block" class="danger">${icon('block')}<span>Block</span></button>`}
    </div>
    <p class="fine mono">ID ${esc(pid)}</p>`, { cls: 'contact' });
  el.addEventListener('click', e => {
    const x = e.target.closest('[data-x]')?.dataset.x;
    if (!x) return;
    if (x === 'nick') nickSheet(pid);
    else if (x === 'msg') { closeSheet(); openFriend(pid); }
    else if (x === 'call' || x === 'video') { closeSheet(); callFriend(pid, x === 'video'); }
    else if (x === 'accept') acceptFriend(pid);
    else if (x === 'decline') declineFriend(pid);
    else if (x === 'resend') { resendRequest(pid); closeSheet(); }
    else if (x === 'add') { closeSheet(); addFriend(pid); }
    else if (x === 'unblock') { unblockPerson(pid); contactSheet(pid); toast(`${cap(dn(c) || 'They')} can reach you again`); }
    else if (x === 'mute') { toggleMute(cv); contactSheet(pid); }
    else if (x === 'cancel') cancelRequest(pid);
    else if (x === 'gift') { closeSheet(); giftTap(pid); }
    else if (x === 'remove') confirmRemove(pid);
    else if (x === 'block') confirmBlock(pid);
  });
}

function callFriend(pid, video) {
  if (!mutual(pid)) { toast('You can call once you are both friends'); return; }
  openFriend(pid);
  startCall(video);
}

function toggleMute(cv) {
  cv.muted = !cv.muted;
  save('convs');
  toast(cv.muted ? `${convName(cv)} is muted` : `Notifications on for ${convName(cv)}`, { key: 'mute' });
  paint('dock', 'home', 'top');
}

// Only you see the name you give someone. Group members still get their own name.
function nickSheet(pid) {
  const c = S.contacts[pid];
  if (!c) return;
  const el = sheet(`<h2>Edit name</h2>
    <p class="sub">Only you see the name you choose${c.name ? `. They call themselves ${esc(c.name)}` : ''}.</p>
    <form class="field" id="nickF"><label for="nick">Name</label><input class="input" id="nick" maxlength="40" value="${esc(dn(c))}" placeholder="${esc(c.name || 'Their name')}" autocomplete="off" enterkeyhint="done" autofocus></form>
    <div class="actions">${c.nick ? '<button class="btn" data-x="reset">Use their name</button>' : '<button class="btn" data-close>Cancel</button>'}<button class="btn primary" data-x="save">Save</button></div>`);
  const input = el.querySelector('#nick');
  if (!coarse()) requestAnimationFrame(() => input.select());
  const done = v => {
    const nick = v.trim().slice(0, 40);
    if (!nick || nick === c.name) delete c.nick; else c.nick = nick;
    save('contacts');
    closeSheet();
    paint('all');
    toast(c.nick ? `You now see them as ${c.nick}` : `Showing the name they chose${c.name ? ': ' + c.name : ''}`, { key: 'nick' });
  };
  el.querySelector('#nickF').addEventListener('submit', e => { e.preventDefault(); done(input.value); });
  el.addEventListener('click', e => {
    const x = e.target.closest('[data-x]')?.dataset.x;
    if (x === 'save') done(input.value);
    else if (x === 'reset') done('');
  });
}

function confirmSheet(title, body, ok, onOk) {
  const el = sheet(`<h2>${esc(title)}</h2><p class="sub">${esc(body)}</p>
    <div class="actions"><button class="btn" data-close>Cancel</button><button class="btn danger-fill" data-x="ok">${esc(ok)}</button></div>`, { cls: 'confirm' });
  el.querySelector('[data-x="ok"]').addEventListener('click', () => { closeSheet(); onOk(); });
}
const confirmRemove = pid => confirmSheet(`Remove ${dn(S.contacts[pid]) || 'this friend'}?`,
  'You stop seeing each other online and can’t message or call until you are friends again. Your chat stays on this device.',
  'Remove friend', () => { removeFriend(pid); toast(`${cap(dn(S.contacts[pid]) || 'They')} is no longer your friend`); });
const confirmBlock = pid => confirmSheet(`Block ${dn(S.contacts[pid]) || 'them'}?`,
  'They can’t message or call you or see when you are online, and they are not told. You can unblock them in Settings.',
  'Block', () => { blockPerson(pid); toast(`${cap(dn(S.contacts[pid]) || 'They')} is blocked`, { action: 'Undo', onAction: () => unblockPerson(pid) }); });
const confirmLeave = cv => confirmSheet(`Leave ${convName(cv)}?`,
  'You stop getting its messages and calls. Someone in the group can add you back.',
  'Leave group', () => leaveGroup(cv));

// What holding (or right-clicking) a friend, a group or yourself offers.
function personMenu(pid, anchor) {
  const c = S.contacts[pid];
  if (!c) return;
  const cv = S.convs[dmId(pid)], friends = mutual(pid), sent = c.friend && !c.they, asked = !c.friend && c.they;
  navigator.vibrate?.(8);
  menu(anchor, [
    friends && { label: 'Message', icon: 'send', on: () => openFriend(pid) },
    friends && { label: 'Voice call', icon: 'phone', on: () => callFriend(pid, false) },
    friends && { label: 'Video call', icon: 'video', on: () => callFriend(pid, true) },
    asked && { label: 'Accept request', icon: 'check', on: () => acceptFriend(pid) },
    asked && { label: 'Decline request', icon: 'x', on: () => declineFriend(pid) },
    sent && { label: 'Send request again', icon: 'userPlus', on: () => resendRequest(pid) },
    { label: 'Edit name', icon: 'edit', on: () => nickSheet(pid) },
    cv && { label: cv.muted ? 'Unmute notifications' : 'Mute notifications', icon: cv.muted ? 'bell' : 'bellOff', on: () => toggleMute(cv) },
    meOwner && friends && { label: gaveTo(pid) ? 'Take back unlimited' : 'Give unlimited ∞', icon: 'gift', on: () => giftTap(pid) },
    { label: 'View profile', icon: 'user', on: () => contactSheet(pid) },
    sent && { label: 'Cancel friend request', icon: 'x', danger: true, on: () => cancelRequest(pid) },
    friends && { label: 'Remove friend', icon: 'userMinus', danger: true, on: () => confirmRemove(pid) },
    { label: 'Block', icon: 'block', danger: true, on: () => confirmBlock(pid) },
  ], { cls: 'pmenu', head: `<div class="mhead">${ringAv(pid, 40)}<span class="tx"><b>${esc(dn(c) || 'New friend')}</b><small>${esc(statusText(pid))}</small></span></div>` });
}

function groupMenu(cid, anchor) {
  const cv = S.convs[cid];
  if (!cv) return;
  navigator.vibrate?.(8);
  menu(anchor, [
    { label: 'Open chat', icon: 'send', on: () => openConv(cid) },
    !cv.left && { label: callActive(cid) ? 'Join the call' : 'Start a call', icon: 'phone', on: () => { openConv(cid); startCall(false); } },
    { label: 'Group details', icon: 'users', on: () => groupSheet(cv) },
    { label: cv.muted ? 'Unmute notifications' : 'Mute notifications', icon: cv.muted ? 'bell' : 'bellOff', on: () => toggleMute(cv) },
    !cv.left && { label: 'Leave group', icon: 'leave', danger: true, on: () => confirmLeave(cv) },
  ], { cls: 'pmenu', head: `<div class="mhead">${groupAv(cv, 40)}<span class="tx"><b>${esc(convName(cv))}</b><small>${cv.members.length} ${cv.members.length === 1 ? 'member' : 'members'}</small></span></div>` });
}

function selfMenu(anchor) {
  navigator.vibrate?.(8);
  menu(anchor, [
    { label: S.me.avatar ? 'Change photo' : 'Add a photo', icon: 'camera', on: () => pickPhoto() },
    S.me.avatar && { label: 'Remove photo', icon: 'trash', on: () => { S.me.avatar = ''; broadcastProfile(); toast('Photo removed'); } },
    { label: 'Edit profile', icon: 'edit', on: () => settingsSheet('profile') },
    { label: 'Sound & video', icon: 'speaker', on: () => settingsSheet('av') },
    { label: 'All settings', icon: 'settings', on: () => settingsSheet() },
    { label: 'Lock harmonie', icon: 'lock', on: lockNow },
  ], { cls: 'pmenu', head: `<div class="mhead">${avatar(S.me, 40)}<span class="tx"><b>${esc(S.me.name)}</b><small>${esc(cap(connText()))}</small></span></div>` });
}

function holdMenu(el, anchor) {
  const d = el.dataset;
  if (d.open || d.req) return personMenu(d.open || d.req, anchor);
  if (d.act === 'me') return selfMenu(anchor);
  const cv = S.convs[d.conv];
  if (!cv) return;
  if (cv.kind === 'dm') personMenu(others(cv)[0], anchor); else groupMenu(cv.id, anchor);
}

// Press and hold on touch screens, right-click or the menu key elsewhere.
function holdable(root, selector, open) {
  let lp = null, swallow = false, opened = 0;
  const cancel = () => { if (lp) { clearTimeout(lp.t); lp.el.classList.remove('held'); lp = null; } };
  root.addEventListener('pointerdown', e => {
    swallow = false;
    cancel();
    if (e.pointerType === 'mouse') return;
    const el = e.target.closest(selector);
    if (!el) return;
    const r = el.getBoundingClientRect(); // the tile may be redrawn before the menu opens
    lp = { el, x: e.clientX, y: e.clientY, t: setTimeout(() => {
      lp = null;
      el.classList.remove('held');
      swallow = true;
      opened = Date.now();
      open(el, { getBoundingClientRect: () => r });
    }, 450) };
    el.classList.add('held');
  });
  root.addEventListener('pointermove', e => { if (lp && Math.hypot(e.clientX - lp.x, e.clientY - lp.y) > 10) cancel(); });
  for (const ev of ['pointerup', 'pointercancel']) root.addEventListener(ev, cancel);
  root.addEventListener('scroll', cancel, { capture: true, passive: true });
  // The press that opened the menu must not also open the chat underneath.
  root.addEventListener('click', e => { if (swallow) { swallow = false; e.stopPropagation(); e.preventDefault(); } }, true);
  root.addEventListener('contextmenu', e => {
    const el = e.target.closest(selector);
    if (!el) return;
    e.preventDefault();
    if (Date.now() - opened < 1500) return; // the long press already opened it
    cancel();
    const r = el.getBoundingClientRect();
    const onIt = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    opened = Date.now();
    open(el, onIt ? pointAt(e.clientX, e.clientY) : el);
  });
}

function groupSheet(cv) {
  const addable = Object.values(S.contacts).filter(c => mutual(c.id) && !cv.members.includes(c.id));
  const el = sheet(`<h2>${esc(convName(cv))}</h2><p class="sub">${cv.members.length} members</p>
    ${cv.left ? '' : `<div class="field"><label for="gname">Group name</label><div class="rowx"><input class="input" id="gname" maxlength="60" value="${esc(cv.name || '')}" placeholder="Name this group"><button class="btn" data-x="rename">Save</button></div></div>`}
    <h3>Members</h3>
    <div class="plist">${cv.members.map(p => p === me()
      ? `<div class="pick">${avatar(S.me, 38)}<span class="tx"><b>${esc(S.me.name + ' (you)')}</b><small>That is you</small></span></div>`
      : `<button class="pick" data-x="who" data-pid="${p}">${ringAv(p, 38)}<span class="tx"><b>${esc(nameOf(p))}</b><small>${esc(statusText(p))}</small></span></button>`).join('')}</div>
    ${!cv.left && addable.length ? `<h3>Add friends</h3><div class="plist">${addable.map(c => `<label class="pick">${ringAv(c.id, 38)}<span class="tx"><b>${esc(dn(c))}</b><small>${esc(statusText(c.id))}</small></span><input type="checkbox" value="${c.id}"></label>`).join('')}</div>
      <button class="btn" data-x="addm" disabled>Add to group</button>` : ''}
    <div class="list">
      <button data-x="mute">${icon(cv.muted ? 'bell' : 'bellOff')}<span>${cv.muted ? 'Unmute notifications' : 'Mute notifications'}</span></button>
      ${cv.left ? '' : `<button data-x="leave" class="danger">${icon('leave')}<span>Leave group</span></button>`}
    </div>`);
  const checks = () => [...el.querySelectorAll('input[type=checkbox]:checked')].map(i => i.value);
  el.addEventListener('change', () => { const b = el.querySelector('[data-x="addm"]'); if (b) b.disabled = !checks().length; });
  el.addEventListener('click', async e => {
    const x = e.target.closest('[data-x]')?.dataset.x;
    if (x === 'rename') {
      const name = el.querySelector('#gname').value.trim().slice(0, 60);
      if (name === (cv.name || '')) return;
      await updateGroup(cv, c => { c.name = name; });
      await sysMsg(cv.id, name ? `You renamed the group to ${name}` : 'You removed the group name');
      closeSheet();
    } else if (x === 'addm') {
      const ids = checks().filter(id => mutual(id));
      if (!ids.length) return;
      await updateGroup(cv, c => { c.members = [...new Set([...c.members, ...ids])]; });
      for (const p of ids) { await sysMsg(cv.id, `You added ${nameOf(p)}`); net.dial(p); }
      closeSheet();
    } else if (x === 'mute') { toggleMute(cv); closeSheet(); }
    else if (x === 'leave') confirmLeave(cv);
    else if (x === 'who') contactSheet(e.target.closest('[data-pid]').dataset.pid);
  });
}

let addSheetEl = null;
function addSheet() {
  let link = myLink();
  const el = addSheetEl = sheet(`<h2>Add friends</h2>
    <p class="sub">Send your link to a friend, or let them scan this code with their phone's camera. Whoever opens it becomes your friend straight away.</p>
    <p class="fine">On iPhone, the camera opens the code in Safari, which keeps a separate harmonie. If your friend uses harmonie from their Home Screen, send them the link instead.</p>
    <div class="invite small"><div class="qr">${qrSvg(link)}</div>
      <div class="inv-t"><div class="linkbox"><input class="input" readonly value="${esc(link)}" aria-label="Your link"><button class="btn primary" data-x="copy">${icon('copy')}Copy</button></div>
      ${navigator.share ? `<button class="btn" data-x="share">${icon('share')}Share link</button>` : ''}
      <button class="link reset" data-x="reset">Shared it with the wrong person? Get a new link</button></div></div>
    <div class="field"><label for="code">Got a friend's link?</label><div class="rowx"><input class="input" id="code" placeholder="Paste it here" autocomplete="off"><button class="btn primary" data-x="addcode">Add</button></div></div>
    <button class="crow" data-x="group"><span class="av sq ico" style="--s:44px;--c:#2a2c31" aria-hidden="true">${icon('users')}</span><span class="tx"><b>Start a group</b><small class="wrap">Chat and call with several friends at once</small></span></button>`);
  const addCode = () => {
    const v = el.querySelector('#code').value.trim();
    const id = (/h[a-z2-7]{25}/.exec(v) || [])[0];
    if (!id) { toast('Paste the whole link your friend sent you'); return; }
    let hint = '', key = '';
    try {
      const q = new URLSearchParams(new URL(v).hash.slice(1));
      hint = nameHint(q);
      key = linkKey(q);
      const srv = q.get('srv');
      if (srv && srv !== serverUrl()) {
        const s = parseServer(srv);
        if (s) toast('Your friend uses a different connection server.', { action: 'Switch', ms: 9000, onAction: () => { S.settings.server = s; save('settings'); net.boot(); } });
      }
    } catch {}
    closeSheet();
    addFriend(id, hint, key);
  };
  el.querySelector('#code').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addCode(); } });
  el.addEventListener('click', e => {
    const x = e.target.closest('[data-x]')?.dataset.x;
    if (x === 'copy') copy(link, 'Link copied');
    else if (x === 'share') navigator.share({ title: 'harmonie', text: `Add me on harmonie, ${S.me.name}`, url: link }).catch(() => {});
    else if (x === 'reset') {
      S.me.inv = uid(16);
      S.me.invUses = [];
      save('me');
      link = myLink();
      el.querySelector('.qr').innerHTML = qrSvg(link);
      el.querySelector('.linkbox .input').value = link;
      paint('home');
      toast('New link ready. Old links now only send a friend request.');
    }
    else if (x === 'addcode') addCode();
    else if (x === 'group') newGroupSheet();
  });
}

function newGroupSheet() {
  const fr = Object.values(S.contacts).filter(c => mutual(c.id)).sort(byPresence);
  if (!fr.length) { toast('Add a friend first, then you can start a group'); return; }
  const el = sheet(`<h2>Start a group</h2>
    <div class="field"><label for="gn">Name</label><input class="input" id="gn" maxlength="60" placeholder="Weekend plans"></div>
    <div class="plist">${fr.map(c => `<label class="pick">${ringAv(c.id, 38)}<span class="tx"><b>${esc(dn(c))}</b><small>${esc(statusText(c.id))}</small></span><input type="checkbox" value="${c.id}"></label>`).join('')}</div>
    <button class="btn primary wide" data-x="create" disabled>Create group</button>`);
  const picked = () => [...el.querySelectorAll('input[type=checkbox]:checked')].map(i => i.value);
  el.addEventListener('change', () => { el.querySelector('[data-x="create"]').disabled = !picked().length; });
  el.querySelector('[data-x="create"]').addEventListener('click', () => {
    const ids = picked();
    if (!ids.length) return;
    const name = el.querySelector('#gn').value;
    closeSheet();
    createGroup(name, ids);
  });
}

function requestSheet(pid) {
  untoast('fr:' + pid);
  const c = S.contacts[pid];
  if (!c || c.friend) { if (c) openFriend(pid); return; }
  const like = c.like && S.contacts[c.like];
  const el = sheet(`<div class="profile">${avatar(c, 92)}<h2>${esc(dn(c) || 'Someone')}</h2>
      <p class="sub">wants to be friends on harmonie</p>${c.status ? `<p class="status-q">${esc(c.status)}</p>` : ''}</div>
    ${like ? `<p class="warnbox">${icon('shield')}<span>This name looks like your friend <b>${esc(dn(like))}</b>’s, but it’s someone else. If they say they’re ${esc(firstName(dn(like)))} with a new account, ask ${esc(firstName(dn(like)))} another way first.</span></p>` : ''}
    <div class="actions"><button class="btn" data-x="no">Decline</button><button class="btn primary" data-x="yes">Accept</button></div>
    <div class="list"><button data-x="block" class="danger">${icon('block')}<span>Block ${esc(firstName(dn(c) || 'them'))}</span></button></div>
    <p class="fine mono">ID ${esc(pid)}</p>`);
  el.addEventListener('click', e => {
    const x = e.target.closest('[data-x]')?.dataset.x;
    if (x === 'yes') acceptFriend(pid);
    else if (x === 'no') declineFriend(pid);
    else if (x === 'block') confirmBlock(pid);
  });
}

function searchSheet() {
  const el = sheet(`<h2>Search</h2><input class="input" id="q" placeholder="Search your messages" autocomplete="off" autofocus><div class="results" id="res"></div>`, { cls: 'search' });
  const q = el.querySelector('#q'), res = el.querySelector('#res');
  const hl = (text, s) => {
    const i = text.toLowerCase().indexOf(s);
    if (i < 0) return esc(text.slice(0, 90));
    const a = Math.max(0, i - 30);
    return (a ? '…' : '') + esc(text.slice(a, i)) + '<mark>' + esc(text.slice(i, i + s.length)) + '</mark>' + esc(text.slice(i + s.length, i + s.length + 60));
  };
  q.addEventListener('input', () => {
    const s = q.value.trim().toLowerCase();
    if (s.length < 2) { res.innerHTML = ''; return; }
    const hits = [];
    for (const m of S.index.values()) {
      if (m.sys || m.del || !S.convs[m.conv]) continue;
      const t = m.text || m.file?.name || '';
      if (t.toLowerCase().includes(s)) hits.push(m);
    }
    hits.sort((a, b) => b.ts - a.ts);
    res.innerHTML = hits.slice(0, 60).map(m => `<button class="crow" data-hit="${m.id}">${avatar(contact(m.from), 38)}
      <span class="tx"><b>${esc(nameOf(m.from))} <span class="in">in ${esc(convName(S.convs[m.conv]))}</span></b><small>${hl(m.text || m.file.name, s)}</small></span>
      <span class="meta"><time>${esc(shortTime(m.ts))}</time></span></button>`).join('') || '<p class="sub">No messages found.</p>';
  });
  res.addEventListener('click', e => {
    const b = e.target.closest('[data-hit]');
    if (!b) return;
    const m = S.index.get(b.dataset.hit);
    closeSheet();
    if (m) openConv(m.conv, m.id);
  });
}

function viewImage(id) {
  const m = S.index.get(id), url = m?.file && urls.get(m.file.id);
  if (!url) return;
  sheet(`<img src="${url}" alt="">
    <div class="rowx"><span class="grow name">${esc(m.file.name)}</span><a class="btn" href="${url}" download="${esc(m.file.name)}">${icon('download')}Save</a><button class="btn" data-close>Close</button></div>`, { cls: 'viewer', label: 'Picture' });
}

let installPrompt = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installPrompt = e; });

/* ---------- profile photo ---------- */

// The file picker, then the editor. onDone gets the finished photo as a data URL;
// after() runs once the editor has closed, used or not.
function pickPhoto(onDone = setMyPhoto, after = null) {
  const input = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/*', hidden: true });
  document.body.append(input);
  input.addEventListener('change', async () => {
    const f = input.files[0];
    input.remove();
    if (!f) return;
    const url = await photoEditor(f);
    if (url) onDone(url);
    after?.();
  }, { once: true });
  input.addEventListener('cancel', () => input.remove(), { once: true });
  input.click();
}

function setMyPhoto(url) {
  S.me.avatar = url;
  broadcastProfile();
  toast(url ? 'Photo updated' : 'Photo removed', { key: 'photo' });
}

// Drag to move, pinch, scroll or slide to zoom. Exports a 256 px square that
// stays small enough to travel with your profile.
function photoEditor(file) {
  return new Promise(resolve => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onerror = () => { URL.revokeObjectURL(url); toast('Could not open that picture. Try a JPEG or PNG.'); resolve(''); };
    img.onload = () => {
      URL.revokeObjectURL(url);
      // Big camera photos are scaled down once, so moving and zooming stay smooth.
      const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
      const src = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(img.naturalWidth * k)), height: Math.max(1, Math.round(img.naturalHeight * k)) });
      src.getContext('2d').drawImage(img, 0, 0, src.width, src.height);
      edit(src);
    };
    img.src = url;

    function edit(src) {
      let finished = false;
      const el = sheet(`<h2>Your photo</h2>
        <p class="sub">Drag to move it. Pinch, scroll or use the slider to zoom.</p>
        <div class="crop" tabindex="0" role="img" aria-label="Photo preview. Arrow keys move it, plus and minus zoom."><canvas></canvas></div>
        <div class="range"><button type="button" class="ib sm" data-z="-1" aria-label="Zoom out">${icon('minus')}</button><input type="range" min="1" max="5" step="0.01" value="1" aria-label="Zoom"><button type="button" class="ib sm" data-z="1" aria-label="Zoom in">${icon('plus')}</button></div>
        <div class="actions"><button class="btn" data-close>Cancel</button><button class="btn primary" data-x="use">Use photo</button></div>`,
      { cls: 'photo', onClose: () => { if (!finished) resolve(''); } });
      const box = el.querySelector('.crop'), cv = el.querySelector('canvas'), slider = el.querySelector('input[type=range]');
      const W = src.width, H = src.height;
      let z = 1, cx = W / 2, cy = H / 2;
      const side = () => Math.min(W, H) / z; // the square you keep, in picture pixels
      const clamp = () => {
        const h = side() / 2;
        cx = Math.min(W - h, Math.max(h, cx));
        cy = Math.min(H - h, Math.max(h, cy));
      };
      const paintTo = (canvas, n) => {
        const g = canvas.getContext('2d'), sd = side();
        g.fillStyle = '#fff';
        g.fillRect(0, 0, n, n);
        g.imageSmoothingQuality = 'high';
        g.drawImage(src, cx - sd / 2, cy - sd / 2, sd, sd, 0, 0, n, n);
      };
      const draw = () => paintTo(cv, cv.width);
      const zoomAt = (z1, fx = 0.5, fy = 0.5) => {
        const s0 = side(), px = cx - s0 / 2 + fx * s0, py = cy - s0 / 2 + fy * s0;
        z = Math.min(5, Math.max(1, z1));
        const s1 = side();
        cx = px - fx * s1 + s1 / 2;
        cy = py - fy * s1 + s1 / 2;
        clamp();
        slider.value = z;
        draw();
      };
      cv.width = cv.height = Math.round((box.clientWidth || 300) * Math.min(2, devicePixelRatio || 1));
      draw();

      const pts = new Map();
      let last = null;
      const gesture = () => {
        const a = [...pts.values()];
        if (!a.length) return null;
        return { n: a.length, x: a.reduce((t, q) => t + q.x, 0) / a.length, y: a.reduce((t, q) => t + q.y, 0) / a.length, d: a.length > 1 ? Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y) : 0 };
      };
      box.addEventListener('pointerdown', e => {
        box.setPointerCapture?.(e.pointerId);
        pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
        last = gesture();
      });
      box.addEventListener('pointermove', e => {
        if (!pts.has(e.pointerId)) return;
        pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
        const g = gesture(), r = box.getBoundingClientRect();
        if (last && g && g.n === last.n) {
          if (g.n > 1 && last.d) zoomAt(z * g.d / last.d, (g.x - r.left) / r.width, (g.y - r.top) / r.height);
          cx -= (g.x - last.x) * side() / r.width;
          cy -= (g.y - last.y) * side() / r.height;
          clamp();
          draw();
        }
        last = g;
      });
      const up = e => { pts.delete(e.pointerId); last = gesture(); };
      box.addEventListener('pointerup', up);
      box.addEventListener('pointercancel', up);
      box.addEventListener('wheel', e => {
        e.preventDefault();
        const r = box.getBoundingClientRect();
        zoomAt(z * Math.exp(-e.deltaY * 0.0015), (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
      }, { passive: false });
      box.addEventListener('keydown', e => {
        const step = side() * 0.05, mv = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
        if (mv) { cx += mv[0] * step; cy += mv[1] * step; clamp(); draw(); }
        else if (e.key === '+' || e.key === '=') zoomAt(z * 1.1);
        else if (e.key === '-') zoomAt(z / 1.1);
        else return;
        e.preventDefault();
      });
      slider.addEventListener('input', () => zoomAt(+slider.value));
      el.addEventListener('click', e => {
        const zb = e.target.closest('[data-z]');
        if (zb) { zoomAt(z * (+zb.dataset.z > 0 ? 1.25 : 0.8)); return; }
        if (!e.target.closest('[data-x="use"]')) return;
        const out = document.createElement('canvas');
        let data = '';
        for (const [n, q] of [[256, 0.86], [256, 0.74], [256, 0.6], [200, 0.6], [160, 0.55]]) {
          out.width = out.height = n;
          paintTo(out, n);
          data = out.toDataURL('image/jpeg', q);
          if (data.length < 60000) break;
        }
        if (!safeImg(data)) { toast('Could not use that picture'); return; }
        finished = true;
        closeSheet();
        resolve(data);
      });
    }
  });
}

function broadcastProfile() {
  S.me.v = now();
  save('me');
  updateHint();
  for (const pid of onlinePeers()) if (shares(pid)) net.send(pid, { t: 'prof', p: profile() });
  paint('dock', 'home', 'stage');
}

async function updateHint() {
  const vault = await db.get('kv', 'vault');
  if (!vault || (vault.hint?.name === S.me.name && vault.hint?.color === S.me.color)) return;
  vault.hint = { name: S.me.name, color: S.me.color };
  await db.put('kv', vault, 'vault');
}

function passwordSheet() {
  const el = sheet(`<h2>Change password</h2>
    <p class="sub">Your messages stay as they are. Only the key that unlocks them changes.</p>
    <form id="pwForm">
      <input type="text" autocomplete="username" value="${esc(S.me.name)}" hidden>
      <div class="field"><label for="pwOld">Current password</label><input class="input" type="password" id="pwOld" autocomplete="current-password" required autofocus></div>
      <div class="field"><label for="pwNew">New password</label><input class="input" type="password" id="pwNew" autocomplete="new-password" placeholder="At least ${PW_MIN} characters" required></div>
      <div class="field"><label for="pwNew2">Type the new one again</label><input class="input" type="password" id="pwNew2" autocomplete="new-password" required></div>
      <p class="err" id="pwErr" role="alert" hidden></p>
      <div class="actions"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary" id="pwGo">Change password</button></div>
    </form>`);
  const q = s => el.querySelector(s);
  nextOnEnter(q('#pwOld'), () => q('#pwNew'));
  nextOnEnter(q('#pwNew'), () => q('#pwNew2'));
  const pwBad = pwGuide(q('#pwNew'), q('#pwNew2'), () => [S.me.name]);
  q('#pwForm').addEventListener('submit', async e => {
    e.preventDefault();
    const old = q('#pwOld').value, pw = q('#pwNew').value;
    const bad = pwProblem(pw, q('#pwNew2').value) || (pw === old ? 'That is the password you have now.' : '') || await pwBad();
    showErr(q('#pwErr'), bad);
    if (bad) return;
    q('#pwGo').disabled = true;
    q('#pwGo').textContent = 'Changing…';
    const next = await changePassword(await db.get('kv', 'vault'), old, pw);
    q('#pwGo').disabled = false;
    q('#pwGo').textContent = 'Change password';
    if (!next) { showErr(q('#pwErr'), 'The current password is not right.'); q('#pwOld').select(); return; }
    await db.put('kv', next, 'vault');
    S.settings.pwWeak = pwc.check(pw, [S.me.name]).level <= 1;
    save('settings');
    closeSheet();
    paint('home');
    toast('Password changed');
  });
}

// Moving your account: this device shows a code, the new one types or scans it.
// Nothing leaves this device until you say yes here. Then harmonie signs out here.
async function moveSheet() {
  const el0 = sheet(`<h2>Move to another device</h2>
    <p class="sub">Your password first, so only you can send your account somewhere else.</p>
    <form id="mvF"><div class="field"><label for="mvPw">Your password</label><input class="input" type="password" id="mvPw" autocomplete="current-password" required autofocus></div>
      <p class="err" id="mvErr" hidden></p>
      <div class="actions"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary" id="mvGo">Continue</button></div></form>`);
  const okd = await new Promise(res => {
    const f = el0.querySelector('#mvF');
    f.addEventListener('submit', async e => {
      e.preventDefault();
      const go = el0.querySelector('#mvGo'), pw = el0.querySelector('#mvPw');
      go.disabled = true;
      const vault = await db.get('kv', 'vault');
      const right = !!vault && await openVault(vault, pw.value);
      go.disabled = false;
      if (right) { pw.value = ''; res(true); return; }
      guard.report('pwx', '', { what: 'move' });
      showErr(el0.querySelector('#mvErr'), 'That password is not right.');
      pw.select();
    });
    const gone = new MutationObserver(() => { if (!el0.isConnected) { gone.disconnect(); res(false); } });
    gone.observe($('#layer'), { childList: true, subtree: true });
  });
  if (!okd) return;
  const code = move.newCode(), srv = serverUrl();
  const link = `${location.origin}${location.pathname}#signin=${code}${srv ? '&srv=' + encodeURIComponent(srv) : ''}`;
  let g = null;
  const el = sheet(`<h2>Move to another device</h2>
    <p class="sub">On the new device, open harmonie and choose <b>Sign in</b>. Type this code there, or scan the QR code with its camera.</p>
    <div class="qr">${qrSvg(link)}</div>
    <p class="movecode" id="mvCode">${move.fmtCode(code)}</p>
    <p class="sub" id="mvStep">Getting ready…</p>
    <div class="ask" id="mvAsk" hidden></div>
    ${srv ? `<p class="sub">This harmonie uses its own connection server, so scan the QR code on the new device rather than typing the code: the QR code tells it which server.</p>` : ''}
    <p class="fine">Keep this open, with the screen on, until your new device has your account. Your account, friends and chats move there, and harmonie signs out here. Never give this code to anyone else: whoever has it can ask for your account.</p>`,
  { cls: 'move', onClose: () => { g?.stop(); awake?.release().catch(() => {}); awake = null; document.removeEventListener('visibilitychange', keepAwake); } });
  // A phone that dims and sleeps stops answering, so the screen stays on while this is open.
  let awake = null;
  const keepAwake = async () => {
    if (!el.isConnected || document.visibilityState !== 'visible' || (awake && !awake.released)) return;
    try { awake = await navigator.wakeLock?.request('screen'); } catch {}
  };
  keepAwake();
  document.addEventListener('visibilitychange', keepAwake);
  const say = t => { const x = el.querySelector('#mvStep'); if (x) x.textContent = t; };
  const ask = dev => new Promise(res => {
    const a = el.querySelector('#mvAsk');
    el.querySelector('#mvStep').innerHTML = `A device calling itself <b>${esc(dev)}</b> entered your code. Move your account there? Only if it’s your own device, here with you: anyone who asked you for this code wants your account.`;
    a.innerHTML = `<button class="btn" data-x="mvno">No</button><button class="btn primary" data-x="mvyes">Move my account</button>`;
    a.hidden = false;
    a.onclick = async e => {
      const x = e.target.closest('[data-x]')?.dataset.x;
      if (!x) return;
      a.hidden = true;
      if (x === 'mvyes') { rtc.leave(); await flushSave(); }
      res(x === 'mvyes');
    };
  });
  g = move.give(code, serverOpts(), { ask, step: (s, p) => say(s === 'wait' ? 'Waiting for your new device…' : s === 'pack' ? 'Getting your account ready…' : p < 1 ? `Sending… ${Math.round(p * 100)}%` : 'Sent. Waiting for your new device to say it has everything…') });
  g.done.then(async moved => {
    if (moved) { say('Your account is on your new device. Signing out here…'); await movedAway(); }
    else if (el.isConnected) { closeSheet(); toast('Your account stays on this device'); }
  }).catch(e => { if (el.isConnected) say(e.message === 'server' ? 'The connection server can’t be reached. Check your internet connection.' : 'That didn’t work. Close this and try again.'); });
}

// After a move: nothing of the account stays on this device.
async function movedAway() {
  await push.forget();
  await db.wipe();
  try { localStorage.removeItem('harmonie.drafts'); } catch {}
  location.replace(location.pathname + '#moved');
  location.reload();
}

function backupSheet(then) {
  const el = sheet(`<h2>Save a backup</h2>
    <p class="sub">A file with your account, friends and chats, locked with your password. With it you can sign in on a new device, even if you lose this one.</p>
    <form id="bkF"><div class="field"><label for="bkPw">Your password</label><input class="input" type="password" id="bkPw" autocomplete="current-password" required autofocus></div>
      <p class="err" id="bkErr" hidden></p>
      <div class="actions"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary" id="bkGo">Save backup</button></div></form>
    <p class="fine">Whoever has the file and your password can be you on harmonie, so keep both safe. Use your account on one device at a time.</p>`);
  const saved = () => { backedUp(); closeSheet(); if (then) then(); else toast('Backup saved. Keep it somewhere safe.'); };
  el.querySelector('#bkF').addEventListener('submit', async e => {
    e.preventDefault();
    const pw = el.querySelector('#bkPw').value, go = el.querySelector('#bkGo');
    go.disabled = true;
    go.textContent = 'Locking…';
    const vault = await db.get('kv', 'vault');
    if (!vault || !(await openVault(vault, pw))) {
      guard.report('pwx', '', { what: 'backup' });
      go.disabled = false;
      go.textContent = 'Save backup';
      showErr(el.querySelector('#bkErr'), 'That password is not right.');
      el.querySelector('#bkPw').select();
      return;
    }
    await flushSave();
    const blob = await move.backup(pw, S.me.name);
    const name = `harmonie-${S.me.name.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 24) || 'backup'}-${new Date().toISOString().slice(0, 10)}.harmonie`;
    const file = new File([blob], name, { type: 'application/octet-stream' });
    if (!(iOS() && navigator.canShare?.({ files: [file] }))) { download(blob, name); saved(); return; }
    el.innerHTML = `<h2>Your backup is ready</h2>
      <p class="sub">Tap <b>Save</b>, then choose <b>Save to Files</b>, and remember where you put it.</p>
      <div class="actions"><button type="button" class="btn" data-close>Cancel</button><button type="button" class="btn primary" data-x="save">${icon('download')}Save</button></div>`;
    el.querySelector('[data-x="save"]').addEventListener('click', async () => {
      try { await navigator.share({ files: [file] }); } catch (err) {
        if (err?.name === 'AbortError') return; // closed the share sheet: still here to try again
        download(blob, name);
      }
      saved();
    });
  });
}
function download(blob, name) {
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

// harmonie in an iPhone's browser, moving to the Home Screen: the two keep
// separate accounts, so it goes along in a backup file.
function homeScreenSheet() {
  const dev = phoneName(), br = browserName();
  const el = sheet(`<h2>harmonie on your Home Screen</h2>
    <p class="sub">On ${dev}, harmonie on the Home Screen keeps its own account, apart from ${esc(br)}’s, and only there can it notify you. Your account goes along in a backup file:</p>
    <ol class="steps">
      <li><span><b>Save a backup</b> of your account here.</span> <button type="button" class="btn sm" data-x="backup">${icon('download')}Save a backup</button></li>
      <li><span>Tap <b>Share</b> <span class="sh">${icon('share')}</span> (under <b>⋯</b> if you don’t see it), then <b>Add to Home Screen</b>.</span></li>
      <li><span>Open harmonie from your Home Screen. Choose <b>Sign in</b>, then <b>Use a backup file instead</b>, and pick your backup.</span></li>
      <li><span>Once it works there, erase harmonie from ${esc(br)}, so your account is in one place: <b>Settings › Privacy › Erase harmonie from this device</b>.</span></li>
    </ol>
    <div class="actions"><button type="button" class="btn" data-close>Done</button></div>`, { cls: 'homescreen' });
  el.querySelector('[data-x="backup"]').addEventListener('click', () => backupSheet(() => { homeScreenSheet(); toast('Backup saved. Next: add harmonie to your Home Screen.'); }));
}

async function lockNow() {
  rtc.leave();
  await flushSave();
  await forget();
  location.reload();
}

/* ---------- settings ---------- */

const DEFAULTS = {
  sounds: true, notify: false, preview: true, noteAsked: false, notifyWant: false, receipts: true, typing: true, server: null, turn: null,
  dev: { mic: '', spk: '', cam: '', micName: '', spkName: '', camName: '' }, noise: true, agc: true,
  ring: 'harmonie', ping: 'chime', vol: 0.8,
  theme: 'system', text: 'm', enter: true,
  aiPosts: false, fofPosts: true, postAud: 7, postTip: false, effects: true, hubTip: false,
  hideAddr: true,
};

// Puts the saved choices to work: look, sounds and devices.
function applySettings() {
  const s = S.settings, root = document.documentElement;
  if (s.theme === 'system') delete root.dataset.theme; else root.dataset.theme = s.theme;
  if (s.text === 'm') delete root.dataset.text; else root.dataset.text = s.text;
  try { localStorage.setItem('harmonie.look', JSON.stringify({ t: s.theme === 'system' ? '' : s.theme, x: s.text === 'm' ? '' : s.text })); } catch {}
  setSounds({ vol: s.vol, ring: s.ring, ping: s.ping, on: !!s.sounds });
  rtc.setPrefs({ mic: s.dev.mic, cam: s.dev.cam, spk: s.dev.spk, micName: s.dev.micName, camName: s.dev.camName, noise: s.noise, agc: s.agc });
  rtc.sink(player, s.dev.spk);
  setSoundSink(s.dev.spk);
}

async function deviceLists() {
  const all = (await navigator.mediaDevices?.enumerateDevices?.().catch(() => [])) || [];
  const of = kind => all.filter(d => d.kind === kind && d.deviceId && d.deviceId !== 'default');
  const def = kind => (all.find(d => d.kind === kind && d.deviceId === 'default')?.label || '').replace(/^default\s*-\s*/i, '');
  return refind({
    mic: of('audioinput'), spk: of('audiooutput'), cam: of('videoinput'),
    named: all.some(d => d.label), defMic: def('audioinput'), defSpk: def('audiooutput'),
  });
}

// Some browsers give a device a new id on a later visit (Safari, private
// windows, or after clearing site data), so a choice is kept with its name and
// found again by that name.
function refind(d) {
  const v = S.settings?.dev;
  if (!v || !d.named) return d;
  let moved = false;
  for (const k of ['mic', 'spk', 'cam']) {
    if (!v[k] || !v[k + 'Name'] || d[k].some(x => x.deviceId === v[k])) continue;
    const x = d[k].find(x => x.label === v[k + 'Name']);
    if (x) { v[k] = x.deviceId; moved = true; }
  }
  if (moved) { save('settings'); applySettings(); }
  return d;
}

function devOptions(list, cur, def, noun) {
  const there = !cur || list.some(d => d.deviceId === cur);
  return `<option value="">${esc(def ? `System default · ${def}` : 'System default')}</option>` +
    list.map((d, i) => `<option value="${esc(d.deviceId)}" data-name="${esc(d.label)}" ${d.deviceId === cur ? 'selected' : ''}>${esc(d.label || `${noun} ${i + 1}`)}</option>`).join('') +
    (there ? '' : `<option value="${esc(cur)}" selected>Your ${noun.toLowerCase()} (not connected now)</option>`);
}

// Choosing a device: saved, and switched straight away if you are in a call.
function useDevice(kind, id, name = '') {
  const v = S.settings.dev;
  if (id !== v[kind]) v[kind + 'Name'] = id ? name : '';
  v[kind] = id;
  save('settings');
  applySettings();
  if (kind === 'mic') rtc.switchMic(id);
  else if (kind === 'cam') rtc.switchCam(id);
}
const pickDevice = (kind, sel) => useDevice(kind, sel.value, sel.selectedOptions[0]?.dataset.name || '');

const segHtml = (name, cur, opts) => `<div class="seg" role="radiogroup" data-seg="${name}">${opts.map(([v, label, ic]) =>
  `<button type="button" role="radio" aria-checked="${v === cur}" data-v="${v}">${ic ? icon(ic) : ''}${esc(label)}</button>`).join('')}</div>`;
// The ringtones: a tile each, with its name and what it sounds like.
const ringsHtml = cur => `<div class="tunes" role="radiogroup" aria-labelledby="ringLbl" data-seg="ring">${Object.entries(RINGS).map(([k, r]) =>
  `<button type="button" role="radio" aria-checked="${k === cur}" data-v="${k}"><span class="tn"><b>${esc(r.name)}</b><small>${esc(r.desc)}</small></span><span class="eq" aria-hidden="true"><i></i><i></i><i></i></span></button>`).join('')}</div>`;
const swHtml = (id, label, on, note = '') => `<label class="sw"><span>${esc(label)}${note ? `<small>${esc(note)}</small>` : ''}</span><input type="checkbox" id="${id}" ${on ? 'checked' : ''}><i></i></label>`;

function settingsSheet(tab = 'profile', part = '') {
  const s = S.settings;
  const notifOk = 'Notification' in window;
  // A shorter name for when the tabs are narrow (phones).
  const TABS = [['profile', 'Profile'], ['av', 'Sound & video', 'Sound'], ['look', 'Chats & look', 'Look'], ['privacy', 'Privacy']];
  const declined = Object.values(S.contacts).filter(c => c.declined && c.they && !c.friend && !S.blocked.includes(c.id));
  const person = (c, btn) => `<div class="pick">${avatar(c, 38)}<span class="tx"><b>${esc(dn(c) || 'Someone')}</b><small class="mono">${esc(c.id.slice(0, 12))}…</small></span>${btn}</div>`;
  const test = { mic: null, an: null, raf: 0, cam: null };
  const el = sheet(`
    <div class="tabbar"><div class="tabs" role="tablist" aria-label="Settings">${TABS.map(([k, l, sh]) => `<button type="button" role="tab" id="tab-${k}" aria-controls="pane-${k}" data-tab="${k}" aria-selected="${k === tab}">${sh ? `<span class="long">${esc(l)}</span><span class="short">${esc(sh)}</span>` : esc(l)}</button>`).join('')}</div></div>

    <div class="pane" id="pane-profile" role="tabpanel" aria-labelledby="tab-profile" data-pane="profile">
      <div class="profile">
        <button class="avpick" data-x="photo" aria-label="Change your photo" title="Change your photo">${avatar(S.me, 96)}<span class="cam">${icon('camera')}</span></button>
        <div class="avedit"><button class="link" data-x="photo">${S.me.avatar ? 'Change photo' : 'Upload a photo'}</button>${S.me.avatar ? '<button class="link danger" data-x="nophoto">Remove photo</button>' : ''}</div>
      </div>
      <div class="field"><label for="sName">Name</label><input class="input" id="sName" maxlength="40" value="${esc(S.me.name)}"></div>
      <div class="field"><label for="sStatus">Status</label><input class="input" id="sStatus" maxlength="80" value="${esc(S.me.status || '')}" placeholder="What are you up to?"></div>
      <div class="field"><span class="lbl">Colour</span><div class="swatches" role="radiogroup" aria-label="Colour">${COLORS.map(c => `<button type="button" role="radio" aria-checked="${c === S.me.color}" aria-label="Colour" style="--c:${c}" data-col="${c}"></button>`).join('')}</div></div>
      <h3>Your link</h3>
      <div class="linkbox"><input class="input" readonly value="${esc(myLink())}" aria-label="Your link"><button class="btn" data-x="copy">${icon('copy')}Copy</button></div>
      <p class="fine mono">Your ID ${esc(me())}</p>
      ${meOwner ? '<p class="owner-l">♾️ <span><b>harmonie’s owner</b>: no limits on words, calls or posts. To give a friend the same, hold them and choose “Give unlimited”.</span></p>'
        : ownerFree() ? `<p class="owner-l">♾️ <span><b>Unlimited</b>, from ${esc(ownerFree().by)}: no limits on words, calls or posts.</span></p>` : ''}
      <h3>harmonie ${VERSION}</h3>
      <div class="rowx sec"><button class="btn" data-x="news">${icon('gift')}What’s new</button><button class="btn" data-x="credits">${icon('heart')}Credits and licenses</button></div>
    </div>

    <div class="pane" id="pane-av" role="tabpanel" aria-labelledby="tab-av" data-pane="av" hidden>
      <p class="note" id="devAsk" hidden>Your browser shows device names once harmonie may use the microphone. <button class="link" data-x="allow">Allow</button></p>
      <h3>Microphone</h3>
      <div class="devrow"><div class="selwrap"><select class="select" id="sMic" aria-label="Microphone"></select></div><button class="btn" data-x="mictest">Test</button></div>
      <div class="meter" id="micLvl" hidden><i></i></div>
      ${swHtml('sNoise', 'Noise reduction', s.noise, 'Softens typing, fans and background hum.')}
      ${swHtml('sAgc', 'Adjust my volume automatically', s.agc)}
      <h3>Speaker</h3>
      <div class="devrow" id="spkRow"><div class="selwrap"><select class="select" id="sSpk" aria-label="Speaker"></select></div><button class="btn" data-x="spktest">${icon('play')}Test</button></div>
      <p class="note" id="spkNote" hidden></p>
      <h3>Camera</h3>
      <div class="devrow"><div class="selwrap"><select class="select" id="sCam" aria-label="Camera"></select></div><button class="btn" data-x="camtest">Preview</button></div>
      <video class="campv" id="camPv" muted playsinline autoplay hidden></video>
      <h3>Sounds</h3>
      ${swHtml('sSounds', 'Play sounds', s.sounds)}
      <div class="field"><span class="lbl" id="ringLbl">Ringtone</span><small>Tap one to hear it, and again to stop it.</small>${ringsHtml(RINGS[s.ring] ? s.ring : 'harmonie')}</div>
      <div class="field"><span class="lbl">New message</span>${segHtml('ping', s.ping, Object.entries(PINGS).map(([k, v]) => [k, v[0]]))}</div>
      <div class="field"><label for="sVol">Volume</label><div class="range">${icon('speaker')}<input type="range" id="sVol" min="0" max="1" step="0.05" value="${s.vol}"></div></div>
      <h3 id="notifySet">Notifications</h3>
      ${notifOk ? swHtml('sNotify', 'Notifications for messages and calls', s.notify && Notification.permission === 'granted',
        push.supported() ? 'When harmonie is in another tab or app, or closed.' : 'While harmonie is open in another tab or app. Phones pause harmonie soon after you leave it: then nothing arrives until you open it again.')
        + (Notification.permission === 'denied' ? `<p class="note">${esc(browserName() === 'your browser' ? 'Your browser' : browserName())} blocks notifications for harmonie: <button type="button" class="link" data-x="noteshelp">how to allow them</button>.</p>` : '')
        + swHtml('sPreview', 'Show message text', s.preview, 'When off, a notification only says who wrote.')
        + (push.supported() ? `<p class="note" id="pushNote">${pushNoteHtml()}</p>` : '')
      : `<p class="note">${iosBrowser() ? `${phoneName()}s only allow notifications for apps on the Home Screen. harmonie there starts empty, so bring your account along: <button type="button" class="link" data-x="homescreen">show me how</button>.` : inAppBrowser() ? `${esc(inAppBrowser())}’s own browser can’t show notifications: <button type="button" class="link" data-x="noteshelp">open harmonie in your browser</button>.` : 'This browser can’t show notifications. Chrome, Samsung Internet, Firefox, Edge and Safari can.'}</p>`}
    </div>

    <div class="pane" id="pane-look" role="tabpanel" aria-labelledby="tab-look" data-pane="look" hidden>
      <h3>Theme</h3>
      ${segHtml('theme', s.theme, [['system', 'Auto', 'screen'], ['light', 'Light', 'sun'], ['dark', 'Dark', 'moon']])}
      <h3>Message text size</h3>
      ${segHtml('text', s.text, [['s', 'Small'], ['m', 'Default'], ['l', 'Large'], ['xl', 'Huge']])}
      <div class="tprev" aria-hidden="true"><div class="msg them first last"><div class="line"><div class="bub">Dinner at 8? I’ll bring dessert 🍰</div></div></div><div class="msg me first last"><div class="line"><div class="bub">Perfect, see you then!</div></div></div></div>
      <h3>Writing</h3>
      ${swHtml('sEnter', 'Enter sends the message', s.enter, coarse() ? 'On this device the send button sends, and Enter adds a new line.' : 'Shift + Enter adds a new line. When off, Ctrl + Enter sends.')}
      ${swHtml('sFx', 'Message effects', s.effects !== false, 'Balloons for “happy birthday”, a sunrise for “good morning”, fireworks, hearts and over 30 more, and emoji that move. Tap one to see it again.')}
      ${installPrompt ? `<button class="btn wide" data-x="install">${icon('download')}Install harmonie as an app</button>` : ''}
      <h3 id="postsSet">Posts</h3>
      ${swHtml('sAiPosts', 'Show posts made with AI', !!s.aiPosts, 'Off: posts marked Made with AI stay hidden.')}
      ${swHtml('sFofPosts', 'Show posts from beyond your friends', s.fofPosts !== false, 'Friends of friends, and on up to 7 steps away. Off: only your friends’ posts.')}
      ${posts.muted().length ? `<h3>Hidden from your feed</h3><div class="plist" id="mutedList">${posts.muted().map(pid => person(S.contacts[pid]?.name ? S.contacts[pid] : { id: pid, name: posts.nameOf(pid) }, `<button class="btn sm" data-unmute="${pid}">Show</button>`)).join('')}</div>` : ''}
      <p class="sub">Your feed learns what you like from what you do, here on this device. Nothing it learns leaves it.</p>
      <div class="rowx sec"><button class="btn" data-x="feedover">${icon('flip')}Start the feed over</button></div>
    </div>

    <div class="pane" id="pane-privacy" role="tabpanel" aria-labelledby="tab-privacy" data-pane="privacy" hidden>
      <h3>What friends see</h3>
      ${swHtml('sReceipts', 'Read receipts', s.receipts, 'Friends see when you have read their messages.')}
      ${swHtml('sTyping', 'Typing indicator', s.typing, 'Friends see when you are writing to them.')}
      <h3>Your internet address</h3>
      ${swHtml('sHideAddr', 'Hide it from people who aren’t friends', s.hideAddr !== false, 'Only friends and your groups connect to this device directly. Everyone else, like someone asking to be friends, reaches you through the introduction server, so they can’t see your address or roughly where you are.')}
      <h3>Blocked</h3>
      <div class="plist" id="blockedList">${S.blocked.length ? S.blocked.map(pid => person(S.contacts[pid] || { id: pid }, `<button class="btn sm" data-unblock="${pid}">Unblock</button>`)).join('') : '<p class="empty-note">Nobody. Hold someone in your friends bar to block them.</p>'}</div>
      ${declined.length ? `<h3>Requests you declined</h3><div class="plist">${declined.map(c => person(c, `<button class="btn sm" data-accept="${c.id}">Accept</button>`)).join('')}</div>` : ''}
      <h3>Security</h3>
      <p class="sub">Your password encrypts everything harmonie keeps on this device.</p>
      ${swHtml('sStay', 'Stay signed in on this device', staySignedIn)}
      <div class="rowx sec"><button class="btn" data-x="pw">${icon('lock')}Change password</button><button class="btn" data-x="lock">${icon('leave')}Lock now</button></div>
      <p class="sub">harmonie watches for break-ins: files that are programs in disguise, messages changed on their way, people pretending to be your friends, and wrong passwords.</p>
      <div class="rowx sec"><button class="btn" data-x="seclog">${icon('shield')}Break-in alerts${guard.all().length ? ` (${guard.all().length})` : ''}</button></div>
      <h3>Your account on another device</h3>
      <p class="sub">There’s no server with your account: it lives on this device. Move it to a new one, or keep a backup in case you lose this one.</p>
      <div class="rowx sec"><button class="btn" data-x="move">${icon('qr')}Move to another device</button><button class="btn" data-x="backup">${icon('download')}Save a backup</button></div>
      <p class="note" id="keepNote">${S.settings.backupAt ? `Last backup: ${esc(new Date(S.settings.backupAt).toLocaleDateString())}.` : 'No backup yet.'} <span id="keepState"></span></p>
      ${iosBrowser() ? `<p class="note">Using harmonie from your Home Screen too? It keeps its own account, apart from ${esc(browserName())}’s: <button type="button" class="link" data-x="homescreen">bring yours there</button>.</p>` : ''}
      <details class="adv" id="connBox"><summary>Connection</summary>
        <p class="sub">Status: ${esc(connText())}. Devices find each other through an introduction server, then talk directly. Where a network doesn’t allow that, messages go through the server instead, still end-to-end encrypted.</p>
        <p class="sub">Calls are best over a direct connection. On networks that block one (often phone networks), calls go through the server at lower quality, unless you enter a relay (TURN) server you have an account with.</p>
        <div class="field"><label for="sServer">Introduction server</label><input class="input" id="sServer" placeholder="Default: the free PeerJS server" value="${esc(serverUrl())}"><small>Friends must use the same one. Your invite link carries it.</small></div>
        <div class="field"><label for="sTurn">Relay (TURN) server, for strict networks</label><input class="input" id="sTurn" placeholder="turn:turn.example.com:3478" value="${esc(s.turn?.urls || '')}"></div>
        <div class="rowx"><input class="input" id="sTurnU" placeholder="Username" aria-label="Relay username" value="${esc(s.turn?.username || '')}"><input class="input" id="sTurnP" placeholder="Password" aria-label="Relay password" type="password" value="${esc(s.turn?.credential || '')}"></div>
        <div class="rowx"><button class="btn" data-x="reconnect">Save and reconnect</button><button class="btn" data-x="check">Check connection</button></div>
      </details>
      <div class="danger-zone"><button class="btn danger" data-x="erase">Erase harmonie from this device</button></div>
    </div>`, { cls: 'settings', label: 'Settings', onClose: () => { stopMic(); stopCam(); navigator.mediaDevices?.removeEventListener?.('devicechange', fillDevices); } });

  const $in = q => el.querySelector(q);
  const show = k => {
    tab = k;
    for (const b of el.querySelectorAll('[data-tab]')) b.setAttribute('aria-selected', b.dataset.tab === k);
    for (const p of el.querySelectorAll('[data-pane]')) p.hidden = p.dataset.pane !== k;
    if (k !== 'av') { stopMic(); stopCam(); }
    if (k === 'av') fillDevices();
    el.scrollTop = 0;
  };

  /* profile */
  let t = 0;
  const later = () => { clearTimeout(t); t = setTimeout(() => {
    const name = $in('#sName').value.trim().slice(0, 40);
    S.me.name = name || S.me.name;
    S.me.status = $in('#sStatus').value.trim().slice(0, 80);
    broadcastProfile();
  }, 500); };
  $in('#sName').addEventListener('input', later);
  $in('#sStatus').addEventListener('input', later);
  const redrawAv = () => {
    $in('.avpick').innerHTML = avatar(S.me, 96) + `<span class="cam">${icon('camera')}</span>`;
    $in('.avedit').innerHTML = `<button class="link" data-x="photo">${S.me.avatar ? 'Change photo' : 'Upload a photo'}</button>${S.me.avatar ? '<button class="link danger" data-x="nophoto">Remove photo</button>' : ''}`;
  };

  /* sound & video */
  async function fillDevices() {
    if (!el.isConnected) return;
    const d = await deviceLists();
    $in('#sMic').innerHTML = devOptions(d.mic, s.dev.mic, d.defMic, 'Microphone');
    $in('#sCam').innerHTML = devOptions(d.cam, s.dev.cam, '', 'Camera');
    $in('#devAsk').hidden = d.named || !navigator.mediaDevices;
    const sel = $in('#sSpk'), note = $in('#spkNote');
    if (!rtc.sinkOk()) {
      $in('#spkRow').hidden = true;
      note.hidden = false;
      note.textContent = /iPhone|iPad|Macintosh/.test(navigator.userAgent) && 'ontouchend' in document
        ? 'On iPhone and iPad, choose where sound plays from Control Centre.'
        : 'This browser always plays through the speaker chosen in your system settings.';
    } else if (!d.spk.length && navigator.mediaDevices?.selectAudioOutput) {
      sel.innerHTML = `<option value="">${esc(s.dev.spk ? 'Your chosen speaker' : 'System default')}</option>`;
      note.hidden = false;
      note.innerHTML = `Firefox asks before letting a site use another speaker. <button class="link" data-x="pickspk">Choose a speaker</button>`;
    } else {
      sel.innerHTML = devOptions(d.spk, s.dev.spk, d.defSpk, 'Speaker');
      note.hidden = true;
    }
  }
  navigator.mediaDevices?.addEventListener?.('devicechange', fillDevices);

  function stopMic() {
    cancelAnimationFrame(test.raf);
    try { test.an?._src.disconnect(); } catch {}
    test.mic?.stop();
    test.mic = test.an = null;
    const lvl = $in('#micLvl'), b = $in('[data-x="mictest"]');
    if (lvl) lvl.hidden = true;
    if (b) b.textContent = 'Test';
  }
  async function startMic() {
    stopMic();
    try { test.mic = await rtc.openMic(s.dev.mic); } catch { toast('harmonie may not use the microphone. Allow it in your browser’s site settings.'); return; }
    if (!el.isConnected || tab !== 'av') { test.mic.stop(); test.mic = null; return; }
    const a = audioCtx(), src = a.createMediaStreamSource(new MediaStream([test.mic])), an = a.createAnalyser();
    an.fftSize = 512;
    src.connect(an);
    an._src = src;
    test.an = an;
    $in('#micLvl').hidden = false;
    $in('[data-x="mictest"]').textContent = 'Stop';
    const buf = new Float32Array(512), bar = $in('#micLvl i');
    const loop = () => {
      if (!test.an) return;
      an.getFloatTimeDomainData(buf);
      let sum = 0;
      for (const v of buf) sum += v * v;
      bar.style.width = Math.min(100, Math.sqrt(sum / buf.length) * 500) + '%';
      test.raf = requestAnimationFrame(loop);
    };
    loop();
    fillDevices();
  }
  function stopCam() {
    test.cam?.stop();
    test.cam = null;
    const v = $in('#camPv'), b = $in('[data-x="camtest"]');
    if (v) { v.srcObject = null; v.hidden = true; }
    if (b) b.textContent = 'Preview';
  }
  async function startCam() {
    stopCam();
    try { test.cam = await rtc.openCam(s.dev.cam); } catch { toast('harmonie may not use the camera. Allow it in your browser’s site settings.'); return; }
    if (!el.isConnected || tab !== 'av') { test.cam.stop(); test.cam = null; return; }
    const v = $in('#camPv');
    v.srcObject = new MediaStream([test.cam]);
    v.hidden = false;
    v.play().catch(() => {});
    $in('[data-x="camtest"]').textContent = 'Stop';
    fillDevices();
  }
  $in('#sMic').addEventListener('change', e => { pickDevice('mic', e.target); if (test.mic) startMic(); });
  $in('#sSpk').addEventListener('change', e => pickDevice('spk', e.target));
  $in('#sCam').addEventListener('change', e => { pickDevice('cam', e.target); if (test.cam) startCam(); });
  const remic = () => { save('settings'); applySettings(); if (rtc.call.conv) rtc.switchMic(); if (test.mic) startMic(); };
  $in('#sNoise').addEventListener('change', e => { s.noise = e.target.checked; remic(); });
  $in('#sAgc').addEventListener('change', e => { s.agc = e.target.checked; remic(); });
  $in('#sSounds').addEventListener('change', e => { s.sounds = e.target.checked; save('settings'); });
  $in('#sVol').addEventListener('input', e => { s.vol = +e.target.value; save('settings'); applySettings(); });
  $in('#sVol').addEventListener('change', () => sfx.msg());
  $in('#sNotify')?.addEventListener('change', async e => {
    s.noteAsked = true;
    if (!e.target.checked) { s.notify = false; s.notifyWant = false; save('settings'); clearNotes(); paint('home'); pushOff(); return; }
    if (Notification.permission === 'granted') { s.notify = true; s.notifyWant = false; save('settings'); paint('home'); pushCheck(); return; }
    e.target.checked = false;
    await turnOnNotes(() => settingsSheet('av', 'notify'));
  });
  $in('#sPreview')?.addEventListener('change', e => { s.preview = e.target.checked; save('settings'); });

  /* chats & look */
  $in('#sEnter').addEventListener('change', e => { s.enter = e.target.checked; save('settings'); });
  $in('#sFx').addEventListener('change', e => { s.effects = e.target.checked; save('settings'); });
  const feedPrefs = () => { save('settings'); posts.prefsChanged(); paint('top', 'home'); if (S.page === 'posts') wall.show({ keep: true }); };
  $in('#sAiPosts').addEventListener('change', e => { s.aiPosts = e.target.checked; feedPrefs(); });
  $in('#sFofPosts').addEventListener('change', e => { s.fofPosts = e.target.checked; feedPrefs(); });

  /* privacy */
  async function fillKeep() {
    const k = await kept(), at = $in('#keepState');
    if (!at || k === null) return;
    at.innerHTML = k ? 'This browser keeps harmonie’s data for good.'
      : `This browser may clear harmonie’s data when the device runs low on space. <button type="button" class="link" data-x="keep">Ask it to keep it</button>`;
  }
  fillKeep();
  $in('#sReceipts').addEventListener('change', e => { s.receipts = e.target.checked; save('settings'); });
  $in('#sTyping').addEventListener('change', e => { s.typing = e.target.checked; save('settings'); });
  $in('#sHideAddr').addEventListener('change', e => { s.hideAddr = e.target.checked; save('settings'); });
  $in('#sStay').addEventListener('change', async e => {
    staySignedIn = e.target.checked;
    await (staySignedIn ? remember() : forget());
  });

  let armed = false;
  el.addEventListener('click', async e => {
    const tb = e.target.closest('[data-tab]');
    if (tb) { show(tb.dataset.tab); return; }
    const sg = e.target.closest('[data-seg] [data-v]');
    if (sg) {
      const name = sg.parentElement.dataset.seg, v = sg.dataset.v;
      // The ringtone that's playing: a tap stops it.
      if (name === 'ring' && sg.classList.contains('busy')) return stopPreview();
      for (const b of sg.parentElement.children) b.setAttribute('aria-checked', b === sg);
      s[name] = v;
      save('settings');
      applySettings();
      if (name === 'ring') preview(name, v, st => { sg.classList.toggle('busy', st !== 'end'); sg.classList.toggle('wait', st === 'wait'); });
      else if (name === 'ping') preview(name, v);
      return;
    }
    const sw = e.target.closest('[data-col]');
    if (sw) {
      S.me.color = sw.dataset.col;
      el.querySelectorAll('[data-col]').forEach(b => b.setAttribute('aria-checked', b === sw));
      broadcastProfile();
      redrawAv();
      return;
    }
    const ub = e.target.closest('[data-unblock]');
    if (ub) {
      const pid = ub.dataset.unblock;
      unblockPerson(pid);
      ub.closest('.pick').remove();
      if (!S.blocked.length) $in('#blockedList').innerHTML = '<p class="empty-note">Nobody. Hold someone in your friends bar to block them.</p>';
      toast(`${cap(dn(S.contacts[pid]) || 'They')} can reach you again`);
      return;
    }
    const ab = e.target.closest('[data-accept]');
    if (ab) { acceptFriend(ab.dataset.accept); return; }
    const um = e.target.closest('[data-unmute]');
    if (um) {
      posts.mute(um.dataset.unmute, false);
      um.closest('.pick').remove();
      if (S.page === 'posts') wall.show({ keep: true });
      return;
    }
    const x = e.target.closest('[data-x]')?.dataset.x;
    if (x === 'photo') pickPhoto(setMyPhoto, () => settingsSheet('profile'));
    else if (x === 'nophoto') { setMyPhoto(''); redrawAv(); }
    else if (x === 'copy') copy(myLink(), 'Link copied');
    else if (x === 'allow') {
      try { (await rtc.openMic(''))?.stop(); } catch { toast('harmonie may not use the microphone. Allow it in your browser’s site settings.'); }
      fillDevices();
    } else if (x === 'mictest') { if (test.mic) stopMic(); else startMic(); }
    else if (x === 'camtest') { if (test.cam) stopCam(); else startCam(); }
    else if (x === 'pushtest') pushTest();
    else if (x === 'spktest') testSpeaker(s.dev.spk);
    else if (x === 'pickspk') {
      try { const d = await navigator.mediaDevices.selectAudioOutput(); useDevice('spk', d.deviceId, d.label); toast(`Sound now plays through ${d.label || 'that speaker'}`); } catch {}
      fillDevices();
    }
    else if (x === 'install') { installPrompt?.prompt(); installPrompt = null; }
    else if (x === 'noteshelp') notesHelp(!('Notification' in window) ? 'missing' : 'denied', () => settingsSheet('av', 'notify'));
    else if (x === 'news') newsSheet();
    else if (x === 'credits') creditsSheet();
    else if (x === 'feedover') {
      confirmSheet('Start the feed over?', 'It forgets what it learned about what you like. Your posts, likes and comments stay.', 'Start over', () => {
        posts.forget();
        toast('Your feed starts fresh');
      });
    }
    else if (x === 'pw') passwordSheet();
    else if (x === 'seclog') securitySheet();
    else if (x === 'move') moveSheet();
    else if (x === 'backup') backupSheet();
    else if (x === 'keep') { await keepStorage(true); fillKeep(); }
    else if (x === 'homescreen') homeScreenSheet();
    else if (x === 'lock') lockNow();
    else if (x === 'check') connCheck();
    else if (x === 'reconnect') {
      const srv = $in('#sServer').value.trim();
      const parsed = srv ? parseServer(srv) : null;
      if (srv && !parsed) { toast('That server address is not a valid http(s) URL'); return; }
      s.server = parsed;
      const urls_ = $in('#sTurn').value.trim();
      s.turn = urls_ ? { urls: urls_, username: $in('#sTurnU').value.trim(), credential: $in('#sTurnP').value } : null;
      save('settings');
      net.boot();
      toast('Reconnecting…');
    } else if (x === 'erase') {
      if (!armed) { armed = true; e.target.closest('button').textContent = 'Tap again to erase everything'; return; }
      rtc.leave();
      await push.forget();
      await db.wipe();
      try { localStorage.removeItem('harmonie.drafts'); localStorage.removeItem('harmonie.look'); } catch {}
      location.reload();
    }
  });
  show(tab);
  if (part === 'posts') setTimeout(() => $in('#postsSet')?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 120);
  if (part === 'notify') setTimeout(() => $in('#notifySet')?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 120);
  if (part === 'connection') {
    const box = $in('#connBox');
    box.open = true;
    setTimeout(() => box.scrollIntoView({ block: 'start', behavior: 'smooth' }), 120);
  }
}

// The devices button in a call: switch microphone, speaker or camera without leaving.
async function devMenu(anchor) {
  const s = S.settings, d = await deviceLists(), md = rtc.media();
  const r = anchor.getBoundingClientRect(), at = { getBoundingClientRect: () => r };
  const flip = coarse() && md.cam && d.cam.length > 1;
  menu(at, [], {
    cls: 'devmenu',
    head: `<h3>Sound & video</h3>
      <div class="field"><label for="dMic">Microphone</label><div class="selwrap"><select class="select" id="dMic">${devOptions(d.mic, s.dev.mic, d.defMic, 'Microphone')}</select></div></div>
      ${rtc.sinkOk() && d.spk.length ? `<div class="field"><label for="dSpk">Speaker</label><div class="selwrap"><select class="select" id="dSpk">${devOptions(d.spk, s.dev.spk, d.defSpk, 'Speaker')}</select></div></div>` : ''}
      ${d.cam.length ? `<div class="field"><label for="dCam">Camera</label><div class="selwrap"><select class="select" id="dCam">${devOptions(d.cam, s.dev.cam, '', 'Camera')}</select></div></div>` : ''}
      ${flip ? `<button class="btn" data-x="flip">${icon('flip')}Switch to the ${rtc.call.facing === 'environment' ? 'front' : 'back'} camera</button>` : ''}
      ${swHtml('dNoise', 'Noise reduction', s.noise)}`,
    onMount: el => {
      el.querySelector('#dMic').addEventListener('change', e => pickDevice('mic', e.target));
      el.querySelector('#dSpk')?.addEventListener('change', e => pickDevice('spk', e.target));
      el.querySelector('#dCam')?.addEventListener('change', e => pickDevice('cam', e.target));
      el.querySelector('#dNoise').addEventListener('change', e => { s.noise = e.target.checked; save('settings'); applySettings(); rtc.switchMic(); });
      el.querySelector('[data-x="flip"]')?.addEventListener('click', () => { closeMenu(); rtc.flipCam(); });
    },
  });
}

/* ---------- events ---------- */

function bind() {
  document.addEventListener('click', e => {
    const r = e.target.closest('[data-risk]');
    if (r) { e.preventDefault(); riskSheet(r.dataset.risk); return; }
    const a = e.target.closest('a[href][target="_blank"]');
    if (!a || !/^https?:/.test(a.href)) return;
    const why = guard.linkRisk(a.href);
    if (why) { e.preventDefault(); linkSheet(a.href, why); }
  }, true);
  document.addEventListener('click', onClick);
  // A video this device can't play (made by a phone that records another kind):
  // in a chat it becomes a file to download; in a post it says so.
  document.addEventListener('error', e => {
    const v = e.target;
    if (!(v instanceof HTMLVideoElement) || v.dataset.bad) return;
    if (v.matches('video.clip')) {
      if (v.dataset.clip) badClip.add(v.dataset.clip);
      const url = v.getAttribute('src') || '';
      keepView(() => { v.insertAdjacentHTML('afterend', cantPlay(/^blob:[\w:/.-]+$/.test(url) ? url : '')); v.remove(); });
    } else if (v.closest('.ppic')) { v.dataset.bad = 1; v.closest('.ppic').classList.add('bad'); }
  }, true);
  // A chat video's own shape, once it has loaded: its space changes to fit (the
  // view staying where it is), and the message keeps it for next time.
  document.addEventListener('loadedmetadata', e => {
    const v = e.target;
    if (!(v instanceof HTMLVideoElement) || !v.matches('video.clip[data-clip]') || !v.videoWidth || !v.videoHeight) return;
    const m = S.index.get(v.dataset.clip), f = m?.file;
    if (!f || (f.w === v.videoWidth && f.h === v.videoHeight)) return;
    f.w = v.videoWidth;
    f.h = v.videoHeight;
    db.put('msgs', m);
    const st = clipStyle(f);
    keepView(() => { v.style.cssText = st; });
  }, true);
  $('#composer').addEventListener('submit', e => { e.preventDefault(); submit(); });
  const ta = $('#text');
  ta.addEventListener('input', () => { afterType(); typed(); if (S.conv && !S.edit) { S.drafts[S.conv] = ta.value; saveDrafts(); } });
  ta.addEventListener('blur', saveDrafts);
  ta.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.isComposing && !coarse() && (e.ctrlKey || e.metaKey || (S.settings.enter && !e.shiftKey))) { e.preventDefault(); submit(); }
    else if (e.key === 'Escape' && (S.reply || S.edit)) { e.stopPropagation(); cancelCx(); }
    else if (e.key === 'ArrowUp' && !ta.value && !S.edit) {
      const m = msgsOf(S.conv).filter(x => x.from === me() && x.text && !x.del).at(-1);
      if (m) { e.preventDefault(); startEdit(m.id); }
    }
  });
  ta.addEventListener('paste', e => {
    const files = [...(e.clipboardData?.files || [])];
    if (files.length) { e.preventDefault(); addTray(files); }
  });
  $('#fileIn').addEventListener('change', e => { addTray([...e.target.files]); e.target.value = ''; });

  let drag = 0;
  const hasFiles = e => [...(e.dataTransfer?.types || [])].includes('Files');
  addEventListener('dragenter', e => { if (hasFiles(e) && cur()) { drag++; $('#drop').hidden = false; } });
  addEventListener('dragleave', e => { if (hasFiles(e) && --drag <= 0) { drag = 0; $('#drop').hidden = true; } });
  addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault(); });
  addEventListener('drop', e => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    drag = 0;
    $('#drop').hidden = true;
    addTray([...e.dataTransfer.files]);
  });

  // Notices sit just under the header and any banner, clear of every control.
  const placeToasts = () => {
    const bar = $('#banner').offsetHeight ? $('#banner') : $('#top');
    const y = $('#shell').hidden ? 0 : bar.getBoundingClientRect().bottom;
    document.documentElement.style.setProperty('--toast-top', Math.round(y + 10) + 'px');
  };
  const ro = new ResizeObserver(placeToasts);
  ro.observe($('#top'));
  ro.observe($('#banner'));

  const feed = $('#feed');
  // Stay on the newest message when the feed changes height (call bar, banner, keyboard).
  let pinned = true;
  feed.addEventListener('scroll', () => { pinned = nearBottom(); if (pinned) $('#jump').hidden = true; }, { passive: true });
  new ResizeObserver(() => { if (pinned && !feed.hidden) feed.scrollTop = feed.scrollHeight; }).observe(feed);
  let lp = null;
  feed.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse') return;
    const b = e.target.closest('.bub');
    if (!b || e.target.closest('a,video,.vp')) return;
    lp = { x: e.clientX, y: e.clientY, t: setTimeout(() => { lp = null; navigator.vibrate?.(8); msgMenu(msgIdOf(b), b); }, 460) };
  });
  feed.addEventListener('pointermove', e => { if (lp && Math.hypot(e.clientX - lp.x, e.clientY - lp.y) > 10) { clearTimeout(lp.t); lp = null; } });
  for (const ev of ['pointerup', 'pointercancel']) feed.addEventListener(ev, () => { if (lp) { clearTimeout(lp.t); lp = null; } });
  feed.addEventListener('contextmenu', e => {
    const b = e.target.closest('.bub');
    if (!b || e.target.closest('a') || coarse()) { if (b && coarse()) e.preventDefault(); return; }
    e.preventDefault();
    msgMenu(msgIdOf(b), pointAt(e.clientX, e.clientY));
  });

  holdable($('#dock'), '.f, .self', holdMenu);
  holdable($('#home'), '.crow[data-conv]', holdMenu);

  addEventListener('harmonie:open', e => fromNote({ open: e.detail }));
  navigator.serviceWorker?.addEventListener('message', e => (e.data?.inbox ? importInbox(true) : fromNote(e.data)));
  setInterval(tickClocks, 1000);
  setInterval(() => paint('top', 'home'), 30000);
  addEventListener('resize', () => paint('stage'));
}

function tickClocks() {
  for (const el of $$('[data-since]')) el.textContent = fmtClock(now() - +el.dataset.since);
}

function onClick(e) {
  const pl = e.target.closest('#feed [data-postlink]');
  if (pl) return openPostLink(pl.dataset.postlink, S.index.get(msgIdOf(pl))?.from);
  const fun = e.target.closest('#feed .bub.big, #feed .bub.neon');
  if (fun) { const m = S.index.get(msgIdOf(fun)); if (m) fx.message(m, isBig(m), 'again'); return; }
  const el = e.target.closest('button, a, [data-open], [data-conv]');
  if (!el) return;
  const d = el.dataset;
  if (d.open) return openFriend(d.open);
  if (d.conv) return openConv(d.conv);
  if (d.req) return requestSheet(d.req);
  if ('home' in d) return goHome();
  if (d.go) return openConv(d.go);
  if (d.join) return joinCall(d.join, false);
  if (d.joinv) return joinCall(d.joinv, true);
  if (d.call) return callAction(d.call, el);
  if (d.mact) {
    const id = msgIdOf(el);
    if (d.mact === 'reply') startReply(id);
    else if (d.mact === 'react') menu(el, [], reactRow(x => react(id, x)));
    else msgMenu(id, el);
    return;
  }
  if (d.rx) return react(msgIdOf(el), d.rx);
  if (d.jump) return flashMsg(d.jump);
  if (d.view) return viewImage(d.view);
  if (d.untray !== undefined) {
    const [t] = S.tray.splice(+d.untray, 1);
    if (t?.url) URL.revokeObjectURL(t.url);
    paint('composer');
    return;
  }
  if (el.classList.contains('vp')) return playVoice(el.closest('[data-voice]')?.dataset.voice);
  if (d.act) return act(d.act, el);
}

function callAction(a, el) {
  if (a === 'mic') rtc.toggleMic();
  else if (a === 'speaker') rtc.toggleSpeaker();
  else if (a === 'cam') rtc.toggleCam();
  else if (a === 'screen') rtc.toggleScreen();
  else if (a === 'leave') rtc.leave();
  else if (a === 'full') {
    // Bigger: a phone goes back to the tall call, anything else fills the space.
    // Smaller: the messages show again.
    if (S.stageFull || $('#stage').classList.contains('tall')) { S.stageSmall ||= phoneCall; S.stageFull = false; }
    else if (phoneCall && S.stageSmall) S.stageSmall = false;
    else S.stageFull = true;
    paint('stage');
  }
  else if (a === 'react') menu(el, [], reactRow(sendCallReact, false));
  else if (a === 'dev') devMenu(el);
}

function act(a, el) {
  switch (a) {
    case 'me': return settingsSheet();
    case 'update': return location.reload();
    case 'add': return addSheet();
    case 'search': return searchSheet();
    case 'info': return infoSheet();
    case 'more': return convMenu(el);
    case 'call': return startCall(false);
    case 'video': return startCall(true);
    case 'copylink': return copy(myLink(), 'Link copied');
    case 'invite': return invite();
    case 'camera': return camera.open({ to: el?.dataset.to || S.conv || '' });
    case 'postmore': return newPost(); // out of texts or call time: post, and stay where you are
    case 'notifyon': return turnOnNotes();
    case 'notifyhelp': return notesHelp(!('Notification' in window) ? 'missing' : Notification.permission === 'denied' ? 'denied' : 'quiet');
    case 'notifyno': S.settings.noteAsked = true; S.settings.notifyWant = false; save('settings'); return paint('home');
    case 'backup': return backupSheet();
    case 'backupno': S.settings.backupSnooze = now() + 14 * DAY_MS; save('settings'); return paint('home');
    case 'security': return securitySheet();
    case 'devcheck': return deviceSheet(el?.dataset.pid);
    case 'onlyme': return onlyThisDevice();
    case 'secok': guard.seenAll(); return paint('home');
    case 'pwfix': return passwordSheet();
    case 'pwno': S.settings.pwSnooze = now() + 14 * DAY_MS; save('settings'); return paint('home');
    case 'homescreen': return homeScreenSheet();
    case 'sharelink': return navigator.share?.({ title: 'harmonie', text: `Add me on harmonie, ${S.me.name}`, url: myLink() }).catch(() => {});
    case 'takeover': return net.takeover();
    case 'retry': return net.boot();
    case 'attach': return $('#fileIn').click();
    case 'emoji': return emojiPicker(el, insertEmoji);
    case 'mic': return startRec();
    case 'recCancel': return stopRec(false);
    case 'recSend': return stopRec(true);
    case 'cancelcx': return cancelCx();
    case 'conncheck': return connCheck();
    case 'posts': return openPosts(el?.dataset.post);
    case 'chorus': return openPage('chorus');
    case 'encore': return openPage('encore');
    case 'encoreprefs': return encore.prefs();
    case 'hubtip': S.settings.hubTip = true; save('settings'); return paint('home');
    case 'hubshow': { S.settings.hubTip = true; save('settings'); paint('home'); const b = $('#home [data-hub]'); return b && hub.reveal(b); }
    case 'newpost': return wall.compose();
    case 'streak': return streak.open();
    case 'postprefs': return settingsSheet('look', 'posts');
    case 'news': return newsSheet();
    case 'resend': case 'cancelreq': case 'acceptreq': case 'declinereq': case 'addback': case 'unblock': {
      const cv = cur(), pid = cv?.kind === 'dm' && others(cv)[0];
      if (!pid) return;
      return { resend: resendRequest, cancelreq: cancelRequest, acceptreq: acceptFriend, declinereq: declineFriend, addback: addFriend, unblock: unblockPerson }[a](pid);
    }
    case 'bottom': return scrollBottom();
    case 'earlier': {
      const f = $('#feed'), h = f.scrollHeight, top = f.scrollTop;
      S.limit += 150;
      renderFeed();
      f.scrollTop = top + (f.scrollHeight - h);
      return;
    }
  }
}

/* ---------- viewport, service worker ---------- */

function setViewport() {
  const vv = window.visualViewport;
  const set = () => {
    const h = vv ? vv.height : innerHeight;
    document.documentElement.style.setProperty('--app-h', h + 'px');
    document.body.classList.toggle('kb', coarse() && !!vv && vv.height < screen.height * 0.62 && document.activeElement?.tagName === 'TEXTAREA');
    if (vv && vv.offsetTop) scrollTo(0, 0);
  };
  set();
  (vv || window).addEventListener('resize', set);
  addEventListener('focusin', () => setTimeout(set, 300));
  addEventListener('focusout', () => setTimeout(set, 300));
}

let checkUpdate = () => {};
function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  const sw = navigator.serviceWorker;
  let had = !!sw.controller;
  // A new service worker takes over as soon as an update is published.
  sw.addEventListener('controllerchange', () => {
    if (!had) { had = true; return; } // the first one on this device: nothing new to load
    toast('A new version of harmonie is ready', { key: 'update', action: 'Update', ms: 36e5, onAction: () => location.reload() });
  });
  sw.register('sw.js').then(reg => {
    if (!reg) return;
    checkUpdate = () => reg.update().catch(() => {});
    setInterval(checkUpdate, 30 * 60 * 1000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) checkUpdate(); });
  }).catch(() => {});
}

main().catch(e => {
  console.error(e);
  const b = $('#boot');
  b.hidden = false;
  $('#bootMsg').textContent = 'Something went wrong while starting harmonie. Reload the page to try again.';
});
