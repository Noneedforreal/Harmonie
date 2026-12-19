// harmonie: app state, logic and rendering.

import {
  db, uid, makeKeys, loadSigner, idFromPub, ID_RE,
  makeVault, openVault, changePassword, remember, forget, isRemembered, openRemembered, sealAll, isUnlocked,
} from './store.js';
import * as net from './net.js';
import * as rtc from './call.js';
import {
  $, $$, esc, icon, avatar, COLORS, safeColor, safeImg, initials, fmtTime, fmtDay, ago, fmtDur, fmtClock,
  fmtSize, markup, bigEmoji, toast, untoast, sheet, closeSheet, sheetOpen, menu, closeMenu, sfx, notify,
} from './ui.js';
import qrcode from '../vendor/qrcode.mjs';

/* ---------- state ---------- */

const S = {
  me: null, keys: null,
  contacts: {}, convs: {}, msgs: {}, blocked: [],
  settings: { sounds: true, notify: false, receipts: true, server: null, turn: null },
  index: new Map(),  // message id -> message
  conv: null,        // the open conversation (null = home)
  pres: {},          // pid -> 'active' | 'away'
  calls: {},         // conversation id -> Map(pid -> { m, since })
  typing: {},        // conversation id -> Map(pid -> until)
  reply: null, edit: null, tray: [],
  limit: 120, newFrom: 0, stageFull: false,
  progress: {}, ring: null, clock: 0, drafts: {},
};

const MAX_FILE = 25 * 1024 * 1024;
const REACTS = ['❤️', '😂', '👍', '😮', '😢', '🔥'];
const EMOJI = '😀 😁 😂 🤣 😊 😍 🥰 😘 😎 🤩 🥳 😇 🙂 😉 😌 😴 🤔 🤨 😐 🙄 😏 😬 😮 😲 😳 🥺 😢 😭 😤 😡 🤯 😱 🤗 🤭 🫡 🫠 😅 😆 🙃 👍 👎 👏 🙌 🙏 🤝 💪 👋 🤙 ✌️ 🤞 👀 💯 🔥 ✨ 🎉 🎊 ❤️ 🧡 💛 💚 💙 💜 🖤 🤍 💔 ⭐ 🌙 ☀️ 🌈 ☕ 🍕 🍔 🍟 🍣 🍰 🎂 🍿 🎵 🎶 🎧 🎮 ⚽ 🏀 🚀 ✈️ 🏠 💡 📷 🎁 🐶 🐱 🦊 🐼 🌸 🌻'.split(' ');
const CONV_RE = /^(d:h[a-z2-7]{25}~h[a-z2-7]{25}|g:[a-z2-7]{16})$/;
const MSG_RE = /^[a-z2-7]{16}$/;
const SAFE_TYPE = /^(image\/(jpeg|png|gif|webp)|audio\/(webm|ogg|mp4|mpeg|aac|wav|x-m4a)|video\/(mp4|webm|quicktime))$/;
const PRES_LABEL = { on: 'On harmonie', idle: 'Computer on', off: 'Offline' };

const now = () => Date.now();
const me = () => S.me.id;
const str = (x, n) => (typeof x === 'string' ? x.slice(0, n) : '');
const num = x => (typeof x === 'number' && Number.isFinite(x) ? x : 0);
const coarse = () => matchMedia('(pointer: coarse)').matches;
const firstName = n => String(n || '').trim().split(/\s+/)[0] || 'them';
const known = pid => (S.contacts[pid]?.name ? firstName(S.contacts[pid].name) : ''); // '' until we know their name
const hash = s => { let h = 7; for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) | 0; return Math.abs(h); };
const dmId = pid => 'd:' + [me(), pid].sort().join('~');
const contact = pid => (pid === me() ? S.me : S.contacts[pid]);
const nameOf = pid => (pid === me() ? 'You' : S.contacts[pid]?.name || 'New friend');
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

function presence(pid) {
  if (!net.isOnline(pid)) return 'off';
  if (inCallAnywhere(pid) || S.pres[pid] !== 'away') return 'on';
  return 'idle';
}

function statusText(pid) {
  const c = S.contacts[pid];
  if (!c) return '';
  if (c.friend && !c.they) return c.key ? (net.isOnline(pid) ? 'Connecting…' : 'Friends as soon as they are online') : c.name ? 'Friend request sent' : 'Waiting for them to come online';
  if (!c.friend && c.they) return 'Wants to be friends';
  if (inCallAnywhere(pid)) return 'In a call';
  const p = presence(pid);
  if (p === 'off') return c.seen ? `Offline · seen ${ago(c.seen)}` : 'Offline';
  return PRES_LABEL[p];
}

function snippet(m) {
  if (!m) return '';
  if (m.del) return 'Deleted message';
  if (m.text) return m.text.slice(0, 140);
  const f = m.file;
  if (!f) return '';
  if (f.voice) return 'Voice message · ' + fmtDur(f.dur);
  if (/^image\//.test(f.type)) return 'Photo';
  if (/^video\//.test(f.type)) return 'Video';
  return f.name;
}

function groupAv(cv, size) {
  return `<span class="av sq" style="--s:${size}px;--c:${COLORS[hash(cv.id) % COLORS.length]}">${esc(initials(convName(cv)))}</span>`;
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
  return Promise.all(keys.map(k => db.put('kv', S[k], k))).catch(e => console.error(e));
}

function insert(list, m) {
  let i = list.length;
  while (i > 0 && list[i - 1].ts > m.ts) i--;
  list.splice(i, 0, m);
  S.index.set(m.id, m);
}

async function sysMsg(cid, text, kind = '') {
  const m = { id: uid(), conv: cid, from: 'sys', sys: true, kind, ts: stamp(), text };
  insert(msgsOf(cid), m);
  await db.put('msgs', m);
  paint('feed', 'home');
}

/* ---------- start ---------- */

async function main() {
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
  if (!me0 || !keys) ({ me: me0, keys } = await welcome());
  staySignedIn = await isRemembered();
  Object.assign(S.settings, (await db.get('kv', 'settings')) || {});
  takeServerFromLink(true);
  S.me = me0;
  S.keys = keys;
  if (!S.me.inv) { S.me.inv = uid(16); save('me'); }
  await loadSigner(keys.priv);
  S.contacts = (await db.get('kv', 'contacts')) || {};
  S.convs = (await db.get('kv', 'convs')) || {};
  S.blocked = (await db.get('kv', 'blocked')) || [];
  S.drafts = (await db.get('kv', 'drafts')) || {};
  for (const m of await db.all('msgs')) { msgsOf(m.conv).push(m); S.index.set(m.id, m); }
  for (const k in S.msgs) S.msgs[k].sort((a, b) => a.ts - b.ts);
  for (const l of Object.values(S.msgs)) S.clock = Math.max(S.clock, l.at(-1)?.ts || 0);
  pruneStrangers();

  $('#shell').hidden = false;
  for (const el of $$('[data-icon]')) el.insertAdjacentHTML('afterbegin', icon(el.dataset.icon));
  bind();
  rtc.init(callHooks);
  net.setHandler(onPacket);
  net.on('status', () => { paint('top', 'dock', 'home'); checkState(true); });
  net.on('online', pid => { S.pres[pid] ||= 'active'; paint('dock', 'top', 'feed', 'home'); });
  net.on('offline', gone);
  net.on('ready', onReady);
  net.on('acked', onAcked);
  net.on('call', mc => rtc.incoming(mc));
  net.on('progress', onProgress);
  net.start({ id: me0.id, pub: keys.pub, wanted, server: serverOpts });
  paint('all');
  activity();
  handleHash();
  addEventListener('hashchange', handleHash);
  registerSW();
}

// Right after an update a browser can, for a few minutes, pair a cached page from
// the old version with this script. Fetch every file fresh and start again, once.
async function stalePage() {
  if ($('#auth')) { sessionStorage.removeItem('harmonie.refreshed'); return false; }
  if (sessionStorage.getItem('harmonie.refreshed')) return false;
  sessionStorage.setItem('harmonie.refreshed', '1');
  const files = ['./', 'index.html', 'app.css', 'js/app.js', 'js/store.js', 'js/net.js', 'js/call.js', 'js/ui.js'];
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
    let color = COLORS[Math.floor(Math.random() * 9)];
    const draw = () => {
      $('#helloAv').innerHTML = avatar({ name: nameIn.value.trim() || '?', color }, 92);
      $('#helloColors').innerHTML = COLORS.slice(0, 9).map(c =>
        `<button type="button" role="radio" aria-checked="${c === color}" aria-label="Colour" style="--c:${c}" data-c="${c}"></button>`).join('');
    };
    draw();
    if (linkFriend()) {
      const who = nameHint(linkParams()) || 'A friend';
      $('#hello .lede').textContent = linkKey(linkParams())
        ? `${who} invited you. Set up harmonie and you are friends straight away.`
        : `${who} invited you. Set up harmonie to send them a friend request.`;
    }
    if (!needPw) $('#helloNote').textContent = 'No account, and no server keeping your chats: everything stays on this device.';
    nameIn.addEventListener('input', () => {
      $('#helloAv').innerHTML = avatar({ name: nameIn.value.trim() || '?', color }, 92);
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
        const bad = pwProblem(pwIn.value, pw2In.value);
        showErr($('#helloErr'), bad);
        if (bad) { (pwIn.value.length < PW_MIN ? pwIn : pw2In).focus(); return; }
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
      const me0 = { id: await idFromPub(keys.pub), name, color, status: '', avatar: '', v: now(), inv: uid(16) };
      await db.put('kv', keys, 'keys');
      await db.put('kv', me0, 'me');
      w.hidden = true;
      resolve({ me: me0, keys });
    });
    setTimeout(() => nameIn.focus(), 60);
  });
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
    setTimeout(() => pw.focus(), 60);
    $('#authForgot').onclick = forgotSheet;
    form.onsubmit = async e => {
      e.preventDefault();
      const bad = setting ? pwProblem(pw.value, pw2.value) : pw.value ? '' : 'Enter your password.';
      showErr($('#authErr'), bad);
      if (bad) return;
      go.disabled = true;
      go.textContent = setting ? 'Encrypting…' : 'Unlocking…';
      const ok = await onSubmit(pw.value);
      go.disabled = false;
      go.textContent = setting ? 'Protect harmonie' : 'Sign in';
      if (!ok) { showErr($('#authErr'), 'That password is not right.'); pw.select(); return; }
      if ($('#authStay').checked) await remember();
      pw.value = pw2.value = '';
      a.hidden = true;
      resolve();
    };
  });
}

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
    await db.wipe();
    try { localStorage.removeItem('harmonie.drafts'); } catch {}
    location.reload();
  });
}

function pruneStrangers() {
  const inGroups = new Set();
  for (const cv of Object.values(S.convs)) if (cv.kind === 'group') cv.members.forEach(p => inGroups.add(p));
  for (const [id, c] of Object.entries(S.contacts)) {
    if (!c.friend && !c.they && !inGroups.has(id) && !S.convs[dmId(id)]) delete S.contacts[id];
  }
}

/* ---------- links ---------- */

const linkParams = () => new URLSearchParams(location.hash.slice(1));
const nameHint = q => (q.get('n') || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 40);
function linkFriend() { const id = linkParams().get('add'); return ID_RE.test(id || '') ? id : null; }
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
// A link can carry the introduction server its sender uses.
function takeServerFromLink(early) {
  const srv = linkParams().get('srv');
  if (!srv) return false;
  const s = parseServer(srv);
  if (!s || serverUrl() === srv) return false;
  if (early || !S.settings.server) {
    S.settings.server = s;
    save('settings');
    return true;
  }
  toast('This link uses a different connection server.', {
    action: 'Switch', ms: 9000,
    onAction: () => { S.settings.server = s; save('settings'); net.boot(); },
  });
  return false;
}
function handleHash() {
  if (!location.hash) return;
  if (takeServerFromLink(false)) net.boot();
  const id = linkFriend();
  if (id) addFriend(id, nameHint(linkParams()), linkKey(linkParams()));
  history.replaceState(null, '', location.pathname + location.search);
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

function serverOpts() {
  const o = {}, s = S.settings.server, t = S.settings.turn;
  if (s?.host) Object.assign(o, { host: s.host, port: s.port || 443, path: s.path || '/', secure: s.secure !== false, key: 'peerjs' });
  if (t?.urls) {
    o.config = {
      iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: t.urls.split(/[\s,]+/).filter(Boolean), username: t.username || undefined, credential: t.credential || undefined },
      ],
    };
  }
  return o;
}

const profile = () => ({ name: S.me.name, color: S.me.color, avatar: S.me.avatar, status: S.me.status, v: S.me.v });

function onReady(pid, pub) {
  if (S.blocked.includes(pid)) { net.hangUp(pid); return; }
  const c = S.contacts[pid] ||= { id: pid, name: '', color: '#8a8f98', avatar: '', status: '', v: 0, friend: false, they: false, added: now() };
  c.pub = pub;
  save('contacts');
  net.send(pid, { t: 'prof', p: profile() });
  net.send(pid, relPkt(c));
  net.send(pid, { t: 'pres', s: myState });
  for (const cv of Object.values(S.convs)) {
    if (cv.left || !cv.members.includes(pid)) continue;
    if (S.settings.receipts && cv.read?.[me()]) net.send(pid, { t: 'read', conv: cv.id, ts: cv.read[me()] });
    if (rtc.call.conv === cv.id) net.send(pid, callPkt(cv.id, true));
  }
  net.flush(pid);
  paint('dock', 'top', 'feed', 'banner', 'home');
}

function gone(pid) {
  const c = S.contacts[pid];
  if (c) { c.seen = now(); save('contacts'); }
  delete S.pres[pid];
  for (const cid of Object.keys(S.calls)) dropFromCall(cid, pid);
  for (const m of Object.values(S.typing)) m.delete(pid);
  paint('dock', 'top', 'banner', 'stage', 'typing', 'feed', 'home');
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
  switch (d.t) {
    case 'prof': return gotProfile(pid, d.p);
    case 'rel': return gotRel(pid, !!d.f, d.k);
    case 'kx': return gotOldKey(pid);
    case 'pres':
      S.pres[pid] = d.s === 'away' ? 'away' : 'active';
      paint('dock', 'top', 'home');
      return;
    case 'typing': return gotTyping(pid, d);
    case 'msg': return gotMsg(pid, d);
    case 'file': return gotFile(pid, d);
    case 'upd': return gotUpd(pid, d);
    case 'react': return gotReact(pid, d);
    case 'read': return gotRead(pid, d);
    case 'conv': return gotConv(pid, d);
    case 'call': return gotCall(pid, d);
    case 'decline': return gotDecline(pid, d);
    case 'creact':
      if (rtc.call.conv === d.conv && reactOk(d.e) && S.calls[d.conv]?.has(pid)) floatEmoji(pid, d.e);
      return;
    case 'mfp': return rtc.checkFp(pid, d);
  }
}

function gotProfile(pid, p) {
  if (!p || typeof p !== 'object') return;
  const c = S.contacts[pid];
  if (c.name && num(p.v) <= (c.v || 0)) return;
  Object.assign(c, {
    name: str(p.name, 40).trim() || 'Someone', color: safeColor(p.color), avatar: safeImg(p.avatar),
    status: str(p.status, 80), v: num(p.v),
  });
  save('contacts');
  paint('dock', 'top', 'feed', 'home', 'stage');
}

function gotRel(pid, f, k) {
  const c = S.contacts[pid], was = c.they;
  c.they = f;
  if (f) delete c.key;
  if (f && !c.friend && typeof k === 'string' && k === S.me.inv) {
    // They opened your link or scanned your code: no request, you are friends.
    c.friend = true;
    ensureDm(pid);
    save('contacts');
    net.send(pid, { t: 'rel', f: true });
    net.flush(pid);
    const who = c.name || 'Someone';
    const showingCode = addSheetEl?.isConnected && sheetOpen();
    if (showingCode) closeSheet();
    if (showingCode || !S.conv) openConv(ensureDm(pid).id);
    toast(`${who} opened your link. You are now friends.`, { key: 'fr:' + pid, action: S.conv === dmId(pid) ? '' : 'Say hi', onAction: () => openFriend(pid) });
    if (S.settings.sounds) sfx.msg();
    notify(`${who} is now your friend`, 'They opened your harmonie link', dmId(pid));
    paint('dock', 'top', 'composer', 'feed', 'home');
    updateTitle();
    return;
  }
  // A key from a link you have since replaced: it becomes an ordinary request.
  if (f && !c.friend && typeof k === 'string') net.send(pid, { t: 'kx' });
  save('contacts');
  if (f && !was) {
    net.flush(pid); // anything they could not accept before goes out now
    if (c.friend) {
      toast(`You and ${c.name || 'your friend'} are now friends`, { key: 'fr:' + pid });
    } else {
      toast(`${c.name || 'Someone'} wants to be friends`, { key: 'fr:' + pid, action: 'View', ms: 8000, onAction: () => requestSheet(pid) });
      if (S.settings.sounds) sfx.msg();
      notify(`${c.name || 'Someone'} wants to be friends`, 'Open harmonie to accept', 'req:' + pid);
    }
  }
  paint('dock', 'top', 'composer', 'feed', 'home');
  updateTitle();
}

function gotOldKey(pid) {
  const c = S.contacts[pid];
  if (!c.key || c.they) return;
  delete c.key;
  save('contacts');
  toast(`${cap(c.name || 'your friend')} has a new link since then, so they need to accept your request.`, { key: 'fr:' + pid, ms: 7000 });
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
    w: num(f.w), h: num(f.h), dur: num(f.dur), voice: !!f.voice,
  };
}

async function gotMsg(pid, d) {
  const m = d.m;
  if (!m || typeof m !== 'object' || !MSG_RE.test(m.id || '') || m.from !== pid || !CONV_RE.test(m.conv || '')) { ack(pid, d); return; }
  if (!canPost(pid, m.conv)) return; // not allowed yet: it stays queued on their side
  const cv = m.conv.startsWith('d:') ? ensureDm(pid) : S.convs[m.conv];
  if (!S.index.has(m.id)) {
    const msg = {
      id: m.id, conv: cv.id, from: pid, ts: Math.min(num(m.ts) || now(), now() + 6e4), text: str(m.text, 8000),
      reply: MSG_RE.test(m.reply || '') ? m.reply : null, file: cleanFile(m.file), re: {}, edit: 0, del: false,
    };
    S.clock = Math.max(S.clock, msg.ts);
    insert(msgsOf(cv.id), msg);
    await db.put('msgs', msg);
    cv.last = Math.max(cv.last || 0, msg.ts);
    const looking = S.conv === cv.id && document.visibilityState === 'visible';
    if (!looking) cv.unread = (cv.unread || 0) + 1;
    save('convs');
    S.typing[cv.id]?.delete(pid);
    alertMsg(cv, msg, looking);
    paint('feed', 'dock', 'top', 'typing', 'home');
    updateTitle();
    if (looking) markReadSoon();
  }
  ack(pid, d);
}

function alertMsg(cv, m, looking) {
  if (cv.muted) return;
  if (S.settings.sounds && !(looking && document.hasFocus() && nearBottom())) sfx.msg();
  if (!looking || !document.hasFocus()) {
    const who = nameOf(m.from);
    notify(cv.kind === 'dm' ? who : `${who} in ${convName(cv)}`, snippet(m), cv.id);
  }
}

async function gotFile(pid, d) {
  const m = [...S.index.values()].find(x => x.file?.id === d.id);
  if (!m || m.from !== pid) return;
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
  if (ex && num(g.ver) <= (ex.ver || 0)) { ack(pid, d); return; }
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
  const cv = ex || (S.convs[g.id] = { id: g.id, kind: 'group', created: num(g.created) || now(), unread: 0, read: {}, last: now() });
  Object.assign(cv, { name: str(g.name, 60).trim(), members, ver: num(g.ver), left: !members.includes(me()) });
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

const wireMsg = m => ({ id: m.id, conv: m.conv, from: m.from, ts: m.ts, text: m.text, reply: m.reply, file: m.file });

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
  type = (blob.type || type).split(';')[0];
  const id = uid(), name = str(file.name, 200) || 'file';
  const local = new Blob([blob], { type: SAFE_TYPE.test(type) ? type : 'application/octet-stream' });
  await db.put('files', { id, blob: local, name, type });
  urls.set(id, URL.createObjectURL(local));
  return post(cv, { text: o.text || '', reply: o.reply || null, file: { id, name, size: local.size, type, w, h, dur: o.dur || 0, voice: !!o.voice } });
}

async function submit() {
  const cv = cur();
  if (!cv || !canWrite(cv)) return;
  const ta = $('#text');
  const text = ta.value.replace(/^\s*\n/, '').replace(/\s+$/, '');
  if (S.edit) {
    const id = S.edit;
    S.edit = null;
    ta.value = '';
    afterType();
    await editMsg(id, text);
    paint('composer');
    return;
  }
  const files = S.tray.splice(0);
  if (!text.trim() && !files.length) return;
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
    await sendFile(cv, t.file, { reply: i === 0 ? reply : null, text: i === files.length - 1 ? text : '' });
    if (t.url) URL.revokeObjectURL(t.url);
  }
  if (!files.length) await post(cv, { text, reply });
  scrollBottom();
}

function canWrite(cv) {
  if (cv.kind === 'group') return !cv.left;
  return !!S.contacts[others(cv)[0]]?.friend;
}

async function editMsg(id, text) {
  const cv = cur(), m = cv && findMsg(cv.id, id);
  if (!m || m.from !== me() || m.del || !text.trim() || text === m.text) return;
  m.text = text;
  m.edit = now();
  await db.put('msgs', m);
  paint('feed');
  for (const pid of others(cv)) net.durable(pid, 'u:' + id, { t: 'upd', conv: cv.id, id, text, ts: m.edit });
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
  if (!cv || now() - typingSent < 2500 || !$('#text').value.trim() || S.edit) return;
  typingSent = now();
  for (const pid of others(cv)) net.send(pid, { t: 'typing', conv: cv.id });
}

/* ---------- friends & groups ---------- */

function addFriend(id, hint, key) {
  if (!ID_RE.test(id || '')) { toast('That does not look like a harmonie link'); return; }
  if (id === me()) { toast('That is your own link. Send it to a friend.'); return; }
  untoast('fr:' + id);
  S.blocked = S.blocked.filter(x => x !== id);
  save('blocked');
  const c = S.contacts[id] ||= { id, name: '', color: '#8a8f98', avatar: '', status: '', v: 0, friend: false, they: false, added: now() };
  // The name from their link shows until their own profile replaces it (v -1 loses to any real one).
  if (hint && !c.name) Object.assign(c, { name: hint, v: -1 });
  if (key && !c.they) c.key = key;
  const name = c.name || 'your friend';
  if (c.friend && c.they) { toast(`${cap(name)} is already in your friends`); openConv(ensureDm(id).id); return; }
  c.friend = true;
  save('contacts');
  if (net.isOnline(id)) net.send(id, relPkt(c));
  else net.poke(id);
  toast(c.they ? `You and ${name} are now friends` : c.key ? `Connecting you with ${name}…` : `Friend request sent to ${name}`, { key: 'fr:' + id });
  openConv(ensureDm(id).id);
}
const cap = t => t.charAt(0).toUpperCase() + t.slice(1);
// Until they have us as a friend too, we show them the key from their link.
const relPkt = c => (c.friend && !c.they && c.key ? { t: 'rel', f: true, k: c.key } : { t: 'rel', f: !!c.friend });

function acceptFriend(pid) {
  untoast('fr:' + pid);
  const c = S.contacts[pid];
  if (!c) return;
  c.friend = true;
  save('contacts');
  net.send(pid, { t: 'rel', f: true });
  closeSheet();
  openConv(ensureDm(pid).id);
  updateTitle();
}

function blockPerson(pid) {
  const c = S.contacts[pid];
  if (c) c.friend = false;
  net.send(pid, { t: 'rel', f: false });
  if (!S.blocked.includes(pid)) S.blocked.push(pid);
  save('contacts', 'blocked');
  net.hangUp(pid);
  closeSheet();
  if (S.conv === dmId(pid)) goHome(); else paint('all');
  updateTitle();
}

function removeFriend(pid) {
  const c = S.contacts[pid];
  if (!c) return;
  c.friend = false;
  save('contacts');
  net.send(pid, { t: 'rel', f: false });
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
  cv.ver = now();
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
  allowed: (pid, cid) => canPost(pid, cid) && net.isOnline(pid),
  saw(pid, cid) {
    const m = S.calls[cid] ||= new Map();
    if (!m.has(pid)) { m.set(pid, { m: {}, since: now() }); paint('banner', 'stage', 'dock'); }
  },
  announce: (cid, inCall) => announce(cid, inCall),
  changed: () => paint('stage', 'banner', 'dock', 'top'),
  warn: t => toast(t),
  talk: map => { for (const [pid, on] of Object.entries(map)) $(`#stage [data-tile="${pid}"]`)?.classList.toggle('talk', on); },
  needsTap: () => toast('Tap anywhere to turn on call sound', { action: 'Turn on', onAction: () => {} }),
};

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
  if (!inCall) clearTimeout(noAnswerT);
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

function callStarted(cid, pid, since) {
  const cv = S.convs[cid];
  if (!cv || rtc.call.conv === cid || cv.muted) return;
  const fresh = !since || now() - since < 60000;
  if (cv.kind === 'dm') { if (fresh) ring(cid, pid); return; }
  if (!fresh) return;
  // When this chat is open, the banner above it already offers Join.
  if (S.conv !== cid) toast(`${nameOf(pid)} started a call in ${convName(cv)}`, { action: 'Join', ms: 12000, onAction: () => joinCall(cid, false) });
  if (S.settings.sounds) sfx.join();
  notify(convName(cv), `${nameOf(pid)} started a call`, cid);
}

function gotDecline(pid, d) {
  const cv = S.convs[d.conv];
  if (!cv || cv.kind !== 'dm' || !canPost(pid, d.conv)) return;
  if (rtc.call.conv === d.conv && !S.calls[d.conv]?.size) {
    rtc.leave();
    toast(`${nameOf(pid)} can't talk right now`);
  }
}

function ring(cid, from) {
  if (S.ring) return;
  const c = contact(from);
  const el = sheet(`
    <div class="incoming">
      <div class="pulse">${avatar(c, 104)}</div>
      <h2>${esc(nameOf(from))}</h2>
      <p>is calling you</p>
      <div class="callrow">
        <button class="cbig red" data-x="no" aria-label="Decline">${icon('hangup')}</button>
        <button class="cbig green" data-x="yes" aria-label="Answer">${icon('phone')}</button>
        <button class="cbig green" data-x="video" aria-label="Answer with video">${icon('video')}</button>
      </div>
    </div>`, { cls: 'ringing', onClose: () => stopRing(false, false) });
  el.addEventListener('click', e => {
    const b = e.target.closest('[data-x]');
    if (!b) return;
    if (b.dataset.x === 'no') stopRing(false, true);
    else joinCall(cid, b.dataset.x === 'video');
  });
  S.ring = {
    conv: cid, from,
    timer: setInterval(() => S.settings.sounds && sfx.ring(), 2600),
    until: setTimeout(() => stopRing(true, false), 45000),
  };
  if (S.settings.sounds) sfx.ring();
  notify(`${nameOf(from)} is calling`, 'Open harmonie to answer', cid);
}

function stopRing(missed, declined) {
  const r = S.ring;
  if (!r) return;
  S.ring = null;
  clearInterval(r.timer);
  clearTimeout(r.until);
  if (declined) net.send(r.from, { t: 'decline', conv: r.conv });
  if (missed) {
    sysMsg(r.conv, `Missed call from ${nameOf(r.from)}`, 'missed');
    const cv = S.convs[r.conv];
    if (cv && S.conv !== r.conv) { cv.unread = (cv.unread || 0) + 1; save('convs'); updateTitle(); }
  }
  closeSheet();
}

async function startCall(video) {
  const cv = cur();
  if (!cv) return;
  if (callActive(cv.id)) { joinCall(cv.id, video); return; }
  if (cv.kind === 'dm') {
    const pid = others(cv)[0];
    if (!mutual(pid)) { toast('You can call once you are both friends'); return; }
    if (!net.isOnline(pid)) { toast(`${known(pid) || 'Your friend'} is offline right now`); return; }
  } else if (cv.left) return;
  await rtc.join(cv.id, { video });
  if (cv.kind === 'dm') {
    clearTimeout(noAnswerT);
    noAnswerT = setTimeout(() => {
      if (rtc.call.conv === cv.id && !S.calls[cv.id]?.size) { rtc.leave(); toast('No answer'); }
    }, 45000);
  }
}

async function joinCall(cid, video) {
  if (S.ring?.conv === cid) stopRing(false, false);
  if (S.conv !== cid) openConv(cid);
  await rtc.join(cid, { video });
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
    if (document.visibilityState === 'visible') { markReadSoon(); paint('all'); }
    else if (dirty.size) flushSave(); // the page may be closing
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
  if (changed) for (const pid of onlinePeers()) net.send(pid, { t: 'pres', s });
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
  const reqs = Object.values(S.contacts).filter(c => c.they && !c.friend && !S.blocked.includes(c.id)).length;
  const n = Object.values(S.convs).reduce((a, c) => a + (c.unread || 0), 0) + reqs;
  document.title = (n ? `(${n}) ` : '') + 'harmonie';
  try { (n ? navigator.setAppBadge?.(n) : navigator.clearAppBadge?.())?.catch?.(() => {}); } catch {}
}

const byPresence = (a, b) => {
  const o = { on: 0, idle: 1, off: 2 };
  return o[presence(a.id)] - o[presence(b.id)] || (S.convs[dmId(b.id)]?.last || 0) - (S.convs[dmId(a.id)]?.last || 0) || (a.name || '').localeCompare(b.name || '');
};
const isTyping = (cid, pid) => (S.typing[cid]?.get(pid) || 0) > now();

function renderDock() {
  const d = $('#dock');
  const scroll = $('#people')?.scrollLeft || 0;
  const st = net.status;
  const meGlow = st === 'online' ? 'on' : st === 'connecting' ? 'idle' : 'off';
  const reqs = Object.values(S.contacts).filter(c => c.they && !c.friend && !S.blocked.includes(c.id));
  const groups = Object.values(S.convs).filter(c => c.kind === 'group' && !c.left).sort((a, b) => (b.last || 0) - (a.last || 0));
  const friends = Object.values(S.contacts).filter(c => c.friend && !S.blocked.includes(c.id)).sort(byPresence);
  const label = (c, pres) => `${c.name || 'New friend'}: ${c.they ? (inCallAnywhere(c.id) ? 'in a call' : PRES_LABEL[pres].toLowerCase()) : 'request sent'}${c.status ? ' · ' + c.status : ''}`;

  const friend = c => {
    const pres = presence(c.id), cid = dmId(c.id), cv = S.convs[cid];
    const unread = cv?.unread || 0;
    return `<button class="f ${pres} ${S.conv === cid ? 'sel' : ''} ${c.they ? '' : 'pending'}" data-open="${c.id}" title="${esc(label(c, pres))}" aria-label="${esc(label(c, pres))}">
      <span class="ring">${avatar(c, 48)}</span>
      ${unread ? `<span class="badge">${unread > 99 ? '99+' : unread}</span>` : ''}
      ${inCallAnywhere(c.id) ? `<span class="incall">${icon('headset')}</span>` : ''}
      ${isTyping(cid, c.id) ? '<span class="tdots"><i></i><i></i><i></i></span>' : ''}
      <span class="dl">${esc(c.name ? firstName(c.name) : 'New friend')}</span>
    </button>`;
  };
  const group = cv => `<button class="f grp ${S.conv === cv.id ? 'sel' : ''}" data-conv="${cv.id}" title="${esc(convName(cv))}" aria-label="${esc(convName(cv))}, group">
      <span class="ring">${groupAv(cv, 48)}</span>
      ${cv.unread ? `<span class="badge">${cv.unread > 99 ? '99+' : cv.unread}</span>` : ''}
      ${S.calls[cv.id]?.size || rtc.call.conv === cv.id ? `<span class="incall">${icon('headset')}</span>` : ''}
      <span class="dl">${esc(convName(cv))}</span>
    </button>`;
  const req = c => `<button class="f req" data-req="${c.id}" title="${esc(c.name || 'Someone')} wants to be friends" aria-label="Friend request from ${esc(c.name || 'someone')}">
      <span class="ring">${avatar(c, 48)}</span><span class="badge new">${icon('plus')}</span>
      <span class="dl">${esc(firstName(c.name || 'Someone'))}</span>
    </button>`;

  const empty = !friends.length && !groups.length && !reqs.length;
  d.innerHTML = `<div class="dock-in">
    <button class="self ${meGlow}" data-act="me" title="You · ${esc(connText())}" aria-label="Your profile and settings">
      <span class="ring">${avatar(S.me, 40)}</span><span class="dl">You</span>
    </button>
    <span class="vr"></span>
    <div class="people" id="people">
      ${reqs.map(req).join('')}${groups.map(group).join('')}${friends.map(friend).join('')}
      ${empty ? '<p class="empty">Friends show up here. A teal glow means they are on harmonie, amber means their computer is on.</p>' : ''}
    </div>
    <button class="add" data-act="add" aria-label="Add friends or start a group"><span class="plus">${icon('plus')}</span><span class="dl">Add</span></button>
  </div>`;
  $('#people').scrollLeft = scroll;
}

function connText() {
  return {
    online: 'connected', connecting: 'connecting…', offline: 'offline', off: 'starting…',
    elsewhere: 'open in another tab', taken: 'could not sign in', unsupported: 'this browser cannot connect directly',
  }[net.status] || net.status;
}

function connPill() {
  const s = net.status;
  if (s === 'online' || s === 'off') return '';
  if (s === 'elsewhere') return `<button class="conn" data-act="takeover">Open in another tab · <b>Use here</b></button>`;
  if (s === 'taken') return `<button class="conn" data-act="retry">Could not connect · <b>Retry</b></button>`;
  if (s === 'unsupported') return `<span class="conn">This browser cannot connect directly</span>`;
  return `<span class="conn">${s === 'offline' ? 'Offline' : 'Connecting…'}</span>`;
}

function subtitle(cv) {
  const typers = [...(S.typing[cv.id] || [])].filter(([, t]) => t > now()).map(([p]) => p);
  if (cv.kind === 'dm') {
    const pid = others(cv)[0], c = S.contacts[pid];
    if (typers.length) return { t: 'typing…', cls: 'live' };
    const st = statusText(pid);
    return { t: st + (c?.status && presence(pid) !== 'off' ? ' · ' + c.status : ''), cls: presence(pid) };
  }
  if (cv.left) return { t: 'You left this group', cls: '' };
  if (typers.length) return { t: `${typers.map(p => firstName(nameOf(p))).join(', ')} ${typers.length > 1 ? 'are' : 'is'} typing…`, cls: 'live' };
  const on = others(cv).filter(net.isOnline).length;
  return { t: `${cv.members.length} members · ${on} online`, cls: '' };
}

function renderTop() {
  const t = $('#top'), cv = cur();
  if (!cv) {
    t.innerHTML = `<button class="brand" data-home>harmonie<i>.</i></button><span class="grow"></span>${connPill()}
      <button class="ib" data-act="search" aria-label="Search messages">${icon('search')}</button>
      <button class="ib" data-act="add" aria-label="Add friends">${icon('userPlus')}</button>`;
    return;
  }
  const sub = subtitle(cv);
  const callable = cv.kind === 'dm' ? mutual(others(cv)[0]) : !cv.left;
  t.innerHTML = `
    <button class="ib back" data-home aria-label="Back">${icon('back')}</button>
    <button class="brand wide-only" data-home>harmonie<i>.</i></button>
    <span class="vr wide-only"></span>
    <button class="who" data-act="info" aria-label="Details">
      ${convAv(cv, 38)}
      <span class="tt"><b>${esc(convName(cv))}</b><small class="${sub.cls}">${esc(sub.t)}</small></span>
    </button>
    <span class="grow"></span>
    ${connPill()}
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

function bestCols(n, W, H) {
  let best = 1, score = 0;
  for (let c = 1; c <= n; c++) {
    const r = Math.ceil(n / c), w = W / c, h = H / r;
    const s = Math.min(w, (h * 16) / 9);
    if (s > score + 0.5) { score = s; best = c; }
  }
  return best;
}

function renderStage() {
  const st = $('#stage'), cid = rtc.call.conv, show = !!cid && cid === S.conv;
  st.hidden = !show;
  $('#main').classList.toggle('full', show && S.stageFull);
  if (!show) { if (st.firstChild) st.innerHTML = ''; return; }
  if (!st.querySelector('.tiles')) st.innerHTML = '<div class="stage-top"></div><div class="tiles"></div><div class="controls"></div>';
  const tiles = st.querySelector('.tiles');
  const ids = [me(), ...rtc.call.peers.keys()];
  for (const p of S.calls[cid]?.keys() || []) if (!ids.includes(p)) ids.push(p);
  for (const t of [...tiles.children]) if (!ids.includes(t.dataset.tile)) t.remove();
  let sharer = null;
  for (const pid of ids) {
    let t = tiles.querySelector(`[data-tile="${pid}"]`);
    if (!t) {
      t = document.createElement('div');
      t.className = 'tile';
      t.dataset.tile = pid;
      t.innerHTML = '<video autoplay playsinline muted></video><div class="who"></div><div class="name"></div><div class="badges"></div>';
      tiles.append(t);
    }
    const mine = pid === me();
    const m = mine ? rtc.media() : S.calls[cid]?.get(pid)?.m || {};
    const stream = rtc.streamOf(pid);
    const v = t.querySelector('video');
    const vid = !!(stream && (m.cam || m.scr));
    if (v.srcObject !== stream) v.srcObject = stream;
    if (vid && v.paused) v.play().catch(() => {});
    t.classList.toggle('vid', vid);
    t.classList.toggle('scr', !!m.scr);
    t.classList.toggle('mirror', mine && !!m.cam && !m.scr);
    t.classList.toggle('wait', !mine && !stream);
    if (m.scr && !sharer) sharer = pid;
    const c = contact(pid), key = `${c?.name}|${c?.color}|${c?.avatar?.length}`;
    const who = t.querySelector('.who');
    if (who.dataset.k !== key) { who.innerHTML = avatar(c, 96); who.dataset.k = key; }
    t.querySelector('.name').textContent = mine ? 'You' : nameOf(pid) + (stream ? '' : ' · connecting…');
    t.querySelector('.badges').innerHTML = m.mic === false ? icon('micOff') : '';
  }
  tiles.classList.toggle('spot', !!sharer);
  for (const t of tiles.children) t.classList.toggle('lead', t.dataset.tile === sharer);
  const W = tiles.clientWidth || 600, H = tiles.clientHeight || 300, n = ids.length;
  // Each tile spans two half-columns, so a short last row can sit centred.
  const cols = sharer ? Math.max(1, n - 1) : bestCols(n, W, H), rem = sharer ? 0 : n % cols;
  tiles.style.setProperty('--cols', cols * 2);
  [...tiles.children].forEach((t, i) => { t.style.gridColumn = rem && i === n - rem ? `${cols - rem + 1} / span 2` : ''; });
  st.querySelector('.stage-top').innerHTML = `<span class="dot live"></span><span>${esc(convName(S.convs[cid]))}</span><span class="tm" data-since="${callSince(cid)}"></span><span>· ${n} ${n === 1 ? 'person' : 'people'}</span>`;
  const md = rtc.media();
  st.querySelector('.controls').innerHTML = `
    <button class="cb ${md.mic ? '' : 'off'}" data-call="mic" aria-label="${md.mic ? 'Mute microphone' : 'Unmute microphone'}">${icon(md.mic ? 'mic' : 'micOff')}</button>
    <button class="cb ${md.cam ? 'on' : ''}" data-call="cam" aria-label="${md.cam ? 'Turn camera off' : 'Turn camera on'}">${icon(md.cam ? 'video' : 'videoOff')}</button>
    ${rtc.canShare() ? `<button class="cb ${md.scr ? 'on' : ''}" data-call="screen" aria-label="${md.scr ? 'Stop sharing' : 'Share your screen'}">${icon('screen')}</button>` : ''}
    <button class="cb" data-call="react" aria-label="Send a reaction">${icon('smile')}</button>
    <button class="cb" data-call="full" aria-label="${S.stageFull ? 'Show messages' : 'Make the call bigger'}">${icon(S.stageFull ? 'shrink' : 'expand')}</button>
    <button class="cb end" data-call="leave" aria-label="Leave call">${icon('hangup')}</button>`;
  tickClocks();
}

function renderView() {
  const cv = cur();
  $('#home').hidden = !!cv;
  $('#feed').hidden = !cv;
  $('#main').classList.toggle('chat', !!cv);
  if (cv) renderFeed(true); else { renderHome(); $('#jump').hidden = true; }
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
  const h = $('#home');
  const hr = new Date().getHours();
  const greet = hr < 5 ? 'Good night' : hr < 12 ? 'Good morning' : hr < 18 ? 'Good afternoon' : 'Good evening';
  const friends = Object.values(S.contacts).filter(c => c.friend && c.they);
  const on = friends.filter(c => presence(c.id) === 'on').length, idle = friends.filter(c => presence(c.id) === 'idle').length;
  const line = !friends.length ? 'Add a friend to get started.' :
    on || idle ? [on && `${on} ${on === 1 ? 'friend is' : 'friends are'} on harmonie`, idle && `${idle} at the computer`].filter(Boolean).join(' · ') :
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
    ${friends.length ? '' : invite}
    ${convs.length ? `<section class="recent"><h2>Conversations</h2><div class="rows">${convs.map(row).join('')}</div></section>` : ''}
    ${friends.length ? invite : ''}
    <section class="legend" aria-label="What the glows mean">
      <span><i class="g on"></i>Teal glow: on harmonie now</span>
      <span><i class="g idle"></i>Amber glow: computer on, harmonie in the background</span>
      <span><i class="g off"></i>No glow: offline</span>
    </section>
    <p class="fine">${icon('lock')}Messages, files and calls travel directly between devices, encrypted, and are kept only on the devices in the conversation.</p>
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

function renderFeed(fresh) {
  const cv = cur();
  if (!cv) return;
  const el = $('#feed');
  const stick = fresh || nearBottom();
  const top = el.scrollTop;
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
  el.innerHTML = h;
  if (stick) el.scrollTop = el.scrollHeight; else el.scrollTop = top;
  $('#jump').hidden = stick;
  voiceUi();
}

function intro(cv) {
  if (cv.kind === 'group') {
    return `<div class="intro">${groupAv(cv, 76)}<h2>${esc(convName(cv))}</h2>
      <span class="stack">${cv.members.slice(0, 6).map(p => avatar(contact(p), 30)).join('')}</span>
      <p>${cv.members.length} members. Everything here goes straight between your devices.</p></div>`;
  }
  const pid = others(cv)[0], c = S.contacts[pid] || {};
  const n = known(pid) || 'your friend';
  const note = !c.friend ? 'You are not friends.' :
    !c.they ? (c.key ? `You opened ${n}’s link, so you are friends as soon as you are both online. You can write already.` : c.name ? `Waiting for ${n} to accept your request. You can write already: messages are delivered once they accept.` : 'Waiting for your friend to open harmonie for the first time.') :
      `This chat is just you and ${n}. Messages and calls go directly between your devices.`;
  return `<div class="intro"><span class="ring ${presence(pid)}">${avatar(c, 76)}</span><h2>${esc(c.name || 'New friend')}</h2><p>${esc(note)}</p></div>`;
}

function bubble(cv, m, first, last) {
  const mine = m.from === me(), grp = cv.kind === 'group', c = contact(m.from);
  let inner = '';
  let media = false;
  if (m.del) {
    inner = mine ? 'You deleted this message' : 'This message was deleted';
  } else {
    if (m.reply) inner += quote(cv, m.reply);
    if (m.file) { inner += fileHtml(m); media = /^(image|video)\//.test(m.file.type) && !m.file.voice; }
    if (m.text) inner += `<div class="txt">${markup(m.text)}${m.edit ? '<span class="edited">edited</span>' : ''}</div>`;
  }
  const big = !m.del && !m.file && !m.reply && bigEmoji(m.text);
  const cls = ['bub', big && 'big', m.del && 'del', media && (m.text || m.reply ? 'withmedia' : 'media'), m.file?.voice && 'voicebub'].filter(Boolean).join(' ');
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

function fileHtml(m) {
  const f = m.file, url = fileUrl(f.id), p = S.progress[f.id];
  const dir = m.from === me() ? 'out' : 'in';
  const wait = p ? `${dir === 'in' ? 'Receiving' : 'Sending'} ${Math.round(p * 100)}%` : dir === 'in' ? 'Arrives when the sender is online' : 'Preparing…';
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
  if (/^video\//.test(f.type) && url) return `<video class="clip" src="${url}" controls playsinline preload="metadata"></video>`;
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
    t = read.length ? 'Seen' : dl.length ? 'Delivered' : !mutual(p) ? (contact(p)?.key ? `Delivered once ${n} is online` : `Delivered once ${n} accepts your request`) : net.isOnline(p) ? 'Sending…' : `Waiting for ${n} to come online`;
  } else {
    t = read.length === oth.length ? 'Seen by everyone' : read.length ? `Seen by ${read.map(p => firstName(nameOf(p))).join(', ')}` :
      dl.length === oth.length ? 'Delivered' : dl.length ? `Delivered to ${dl.length} of ${oth.length}` : 'Waiting for the group to come online';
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

function syncSend() {
  const has = !!($('#text').value.trim() || S.tray.length || S.edit);
  $('#sendBtn').hidden = !has;
  $('#micBtn').hidden = has;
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
    S.tray.push({ file, url: /^image\//.test(file.type) ? URL.createObjectURL(file) : '' });
  }
  paint('composer');
  $('#text').focus({ preventScroll: true });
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
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
  catch { toast('No microphone access'); return; }
  const type = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/webm'].find(t => MediaRecorder.isTypeSupported?.(t)) || '';
  let mr;
  try { mr = new MediaRecorder(stream, type ? { mimeType: type } : undefined); } catch { stream.getTracks().forEach(t => t.stop()); toast('Could not start recording'); return; }
  const r = rec = { mr, stream, chunks: [], t0: now(), send: false, conv: cv.id };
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
    if (target) await sendFile(target, new File(r.chunks, `voice-message.${ext}`, { type: btype }), { voice: true, dur, reply: S.reply?.id || null });
    S.reply = null;
    paint('composer');
    scrollBottom();
  };
  r.timer = setInterval(() => {
    const s = (now() - r.t0) / 1000;
    $('#recTime').textContent = fmtDur(s);
    if (s > 300) stopRec(true);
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
  if (S.conv !== cid) {
    if (S.conv && !S.edit) { S.drafts[S.conv] = $('#text').value; saveDrafts(); }
    S.conv = cid;
    S.limit = 120;
    S.reply = null;
    S.edit = null;
    S.tray.forEach(t => t.url && URL.revokeObjectURL(t.url));
    S.tray = [];
    S.stageFull = false;
    const theirs = msgsOf(cid).filter(m => m.from !== me() && !m.sys);
    S.newFrom = cv.unread ? theirs[Math.max(0, theirs.length - cv.unread)]?.ts || 0 : 0;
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
  paint('all');
}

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
    { label: cv.kind === 'group' ? 'Group details' : 'Profile', icon: cv.kind === 'group' ? 'users' : 'userPlus', on: infoSheet },
    { label: 'Search messages', icon: 'search', on: searchSheet },
    { label: cv.muted ? 'Unmute notifications' : 'Mute notifications', icon: cv.muted ? 'bell' : 'bellOff', on: () => { cv.muted = !cv.muted; save('convs'); toast(cv.muted ? 'Notifications muted' : 'Notifications on'); } },
    cv.kind === 'group' && !cv.left && { label: 'Leave group', icon: 'leave', danger: true, on: () => leaveGroup(cv) },
  ];
  menu(anchor, items, { align: 'right' });
}

function infoSheet() {
  const cv = cur();
  if (!cv) return;
  if (cv.kind === 'group') { groupSheet(cv); return; }
  const pid = others(cv)[0], c = S.contacts[pid] || {};
  const el = sheet(`<div class="profile">
      <span class="ring ${presence(pid)}">${avatar(c, 92)}</span>
      <h2>${esc(c.name || 'New friend')}</h2>
      <p class="sub">${esc(statusText(pid))}</p>
      ${c.status ? `<p class="status-q">${esc(c.status)}</p>` : ''}
    </div>
    ${mutual(pid) ? `<div class="actions"><button class="btn" data-x="call">${icon('phone')}Call</button><button class="btn" data-x="video">${icon('video')}Video</button></div>` : ''}
    <div class="list">
      <button data-x="mute">${icon(cv.muted ? 'bell' : 'bellOff')}<span>${cv.muted ? 'Unmute notifications' : 'Mute notifications'}</span></button>
      ${c.friend ? `<button data-x="remove">${icon('x')}<span>Remove friend</span></button>` : ''}
      <button data-x="block" class="danger">${icon('block')}<span>Block</span></button>
    </div>
    <p class="fine mono">ID ${esc(pid)}</p>`);
  el.addEventListener('click', e => {
    const x = e.target.closest('[data-x]')?.dataset.x;
    if (x === 'call' || x === 'video') { closeSheet(); startCall(x === 'video'); }
    else if (x === 'mute') { cv.muted = !cv.muted; save('convs'); closeSheet(); toast(cv.muted ? 'Notifications muted' : 'Notifications on'); }
    else if (x === 'remove') removeFriend(pid);
    else if (x === 'block') blockPerson(pid);
  });
}

function groupSheet(cv) {
  const addable = Object.values(S.contacts).filter(c => mutual(c.id) && !cv.members.includes(c.id));
  const el = sheet(`<h2>${esc(convName(cv))}</h2><p class="sub">${cv.members.length} members</p>
    ${cv.left ? '' : `<div class="field"><label for="gname">Group name</label><div class="rowx"><input class="input" id="gname" maxlength="60" value="${esc(cv.name || '')}" placeholder="Name this group"><button class="btn" data-x="rename">Save</button></div></div>`}
    <h3>Members</h3>
    <div class="plist">${cv.members.map(p => `<div class="pick">${p === me() ? avatar(S.me, 38) : ringAv(p, 38)}<span class="tx"><b>${esc(p === me() ? S.me.name + ' (you)' : nameOf(p))}</b><small>${esc(p === me() ? 'That is you' : statusText(p))}</small></span></div>`).join('')}</div>
    ${!cv.left && addable.length ? `<h3>Add friends</h3><div class="plist">${addable.map(c => `<label class="pick">${ringAv(c.id, 38)}<span class="tx"><b>${esc(c.name)}</b><small>${esc(statusText(c.id))}</small></span><input type="checkbox" value="${c.id}"></label>`).join('')}</div>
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
    } else if (x === 'mute') { cv.muted = !cv.muted; save('convs'); closeSheet(); toast(cv.muted ? 'Notifications muted' : 'Notifications on'); }
    else if (x === 'leave') leaveGroup(cv);
  });
}

let addSheetEl = null;
function addSheet() {
  let link = myLink();
  const el = addSheetEl = sheet(`<h2>Add friends</h2>
    <p class="sub">Send your link to a friend, or let them scan this code with their phone's camera. Whoever opens it becomes your friend straight away.</p>
    <div class="invite small"><div class="qr">${qrSvg(link)}</div>
      <div class="inv-t"><div class="linkbox"><input class="input" readonly value="${esc(link)}" aria-label="Your link"><button class="btn primary" data-x="copy">${icon('copy')}Copy</button></div>
      ${navigator.share ? `<button class="btn" data-x="share">${icon('share')}Share link</button>` : ''}
      <button class="link reset" data-x="reset">Shared it with the wrong person? Get a new link</button></div></div>
    <div class="field"><label for="code">Got a friend's link?</label><div class="rowx"><input class="input" id="code" placeholder="Paste it here" autocomplete="off"><button class="btn primary" data-x="addcode">Add</button></div></div>
    <button class="crow" data-x="group"><span class="av sq ico" style="--s:44px;--c:#2a2c31">${icon('users')}</span><span class="tx"><b>Start a group</b><small>Chat and call with several friends at once</small></span></button>`);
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
    <div class="plist">${fr.map(c => `<label class="pick">${ringAv(c.id, 38)}<span class="tx"><b>${esc(c.name)}</b><small>${esc(statusText(c.id))}</small></span><input type="checkbox" value="${c.id}"></label>`).join('')}</div>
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
  const el = sheet(`<div class="profile">${avatar(c, 92)}<h2>${esc(c.name || 'Someone')}</h2>
      <p class="sub">wants to be friends on harmonie</p>${c.status ? `<p class="status-q">${esc(c.status)}</p>` : ''}</div>
    <div class="actions"><button class="btn" data-x="no">Decline</button><button class="btn primary" data-x="yes">Accept</button></div>
    <p class="fine mono">ID ${esc(pid)}</p>`);
  el.addEventListener('click', e => {
    const x = e.target.closest('[data-x]')?.dataset.x;
    if (x === 'yes') acceptFriend(pid);
    else if (x === 'no') blockPerson(pid);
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
    <div class="rowx"><span class="grow name">${esc(m.file.name)}</span><a class="btn" href="${url}" download="${esc(m.file.name)}">${icon('download')}Save</a><button class="btn" data-close>Close</button></div>`, { cls: 'viewer' });
}

let installPrompt = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installPrompt = e; });

async function resizeAvatar(file) {
  const bmp = await createImageBitmap(file), s = 160;
  const c = Object.assign(document.createElement('canvas'), { width: s, height: s });
  const k = Math.max(s / bmp.width, s / bmp.height), w = bmp.width * k, h = bmp.height * k;
  c.getContext('2d').drawImage(bmp, (s - w) / 2, (s - h) / 2, w, h);
  bmp.close?.();
  return c.toDataURL('image/jpeg', 0.82);
}

function broadcastProfile() {
  S.me.v = now();
  save('me');
  updateHint();
  for (const pid of onlinePeers()) net.send(pid, { t: 'prof', p: profile() });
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
  q('#pwForm').addEventListener('submit', async e => {
    e.preventDefault();
    const old = q('#pwOld').value, pw = q('#pwNew').value;
    const bad = pwProblem(pw, q('#pwNew2').value) || (pw === old ? 'That is the password you have now.' : '');
    showErr(q('#pwErr'), bad);
    if (bad) return;
    q('#pwGo').disabled = true;
    q('#pwGo').textContent = 'Changing…';
    const next = await changePassword(await db.get('kv', 'vault'), old, pw);
    q('#pwGo').disabled = false;
    q('#pwGo').textContent = 'Change password';
    if (!next) { showErr(q('#pwErr'), 'The current password is not right.'); q('#pwOld').select(); return; }
    await db.put('kv', next, 'vault');
    closeSheet();
    toast('Password changed');
  });
}

async function lockNow() {
  rtc.leave();
  await flushSave();
  await forget();
  location.reload();
}

function settingsSheet() {
  const s = S.settings;
  const notifOk = 'Notification' in window;
  const el = sheet(`
    <div class="profile">
      <button class="avpick" data-x="photo" aria-label="Change your photo">${avatar(S.me, 92)}<span class="cam">${icon('image')}</span></button>
      <input type="file" accept="image/*" id="photoIn" hidden>
      ${S.me.avatar ? '<button class="link" data-x="nophoto">Remove photo</button>' : ''}
    </div>
    <div class="field"><label for="sName">Name</label><input class="input" id="sName" maxlength="40" value="${esc(S.me.name)}"></div>
    <div class="field"><label for="sStatus">Status</label><input class="input" id="sStatus" maxlength="80" value="${esc(S.me.status || '')}" placeholder="What are you up to?"></div>
    <div class="field"><span class="lbl">Colour</span><div class="swatches" role="radiogroup" aria-label="Colour">${COLORS.map(c => `<button type="button" role="radio" aria-checked="${c === S.me.color}" aria-label="Colour" style="--c:${c}" data-col="${c}"></button>`).join('')}</div></div>
    <h3>Your link</h3>
    <div class="linkbox"><input class="input" readonly value="${esc(myLink())}" aria-label="Your link"><button class="btn" data-x="copy">${icon('copy')}Copy</button></div>
    <h3>Preferences</h3>
    <label class="sw"><span>Sounds</span><input type="checkbox" id="sSounds" ${s.sounds ? 'checked' : ''}><i></i></label>
    ${notifOk ? `<label class="sw"><span>Notifications while harmonie is in the background</span><input type="checkbox" id="sNotify" ${s.notify && Notification.permission === 'granted' ? 'checked' : ''}><i></i></label>` : ''}
    <label class="sw"><span>Read receipts</span><input type="checkbox" id="sReceipts" ${s.receipts ? 'checked' : ''}><i></i></label>
    <h3>Security</h3>
    <p class="sub">Your password encrypts everything harmonie keeps on this device.</p>
    <label class="sw"><span>Stay signed in on this device</span><input type="checkbox" id="sStay" ${staySignedIn ? 'checked' : ''}><i></i></label>
    <div class="rowx sec"><button class="btn" data-x="pw">${icon('lock')}Change password</button><button class="btn" data-x="lock">${icon('leave')}Lock now</button></div>
    <details class="adv"><summary>Connection</summary>
      <p class="sub">Status: ${esc(connText())}. Devices find each other through an introduction server, then talk directly.</p>
      <div class="field"><label for="sServer">Introduction server</label><input class="input" id="sServer" placeholder="Default: the free PeerJS server" value="${esc(serverUrl())}"><small>Friends must use the same one. Your invite link carries it.</small></div>
      <div class="field"><label for="sTurn">Relay (TURN) server, for strict networks</label><input class="input" id="sTurn" placeholder="turn:turn.example.com:3478" value="${esc(s.turn?.urls || '')}"></div>
      <div class="rowx"><input class="input" id="sTurnU" placeholder="Username" aria-label="Relay username" value="${esc(s.turn?.username || '')}"><input class="input" id="sTurnP" placeholder="Password" aria-label="Relay password" type="password" value="${esc(s.turn?.credential || '')}"></div>
      <button class="btn" data-x="reconnect">Save and reconnect</button>
    </details>
    ${installPrompt ? `<button class="btn wide" data-x="install">${icon('download')}Install harmonie as an app</button>` : ''}
    <div class="danger-zone"><button class="btn danger" data-x="erase">Erase harmonie from this device</button></div>
    <p class="fine mono">Your ID ${esc(me())}</p>`, { cls: 'settings' });

  let t = 0;
  const later = () => { clearTimeout(t); t = setTimeout(() => {
    const name = el.querySelector('#sName').value.trim().slice(0, 40);
    S.me.name = name || S.me.name;
    S.me.status = el.querySelector('#sStatus').value.trim().slice(0, 80);
    broadcastProfile();
  }, 500); };
  el.querySelector('#sName').addEventListener('input', later);
  el.querySelector('#sStatus').addEventListener('input', later);
  const redrawAv = () => { el.querySelector('.avpick').innerHTML = avatar(S.me, 92) + `<span class="cam">${icon('image')}</span>`; };
  el.querySelector('#photoIn').addEventListener('change', async e => {
    const f = e.target.files[0];
    if (!f) return;
    try { S.me.avatar = await resizeAvatar(f); broadcastProfile(); redrawAv(); } catch { toast('Could not read that picture'); }
  });
  el.querySelector('#sSounds').addEventListener('change', e => { s.sounds = e.target.checked; save('settings'); });
  el.querySelector('#sReceipts').addEventListener('change', e => { s.receipts = e.target.checked; save('settings'); });
  el.querySelector('#sStay').addEventListener('change', async e => {
    staySignedIn = e.target.checked;
    await (staySignedIn ? remember() : forget());
  });
  el.querySelector('#sNotify')?.addEventListener('change', async e => {
    if (!e.target.checked) { s.notify = false; save('settings'); return; }
    const p = await Notification.requestPermission().catch(() => 'denied');
    s.notify = p === 'granted';
    e.target.checked = s.notify;
    save('settings');
    if (!s.notify) toast('Notifications are blocked for this site in your browser settings');
  });
  let armed = false;
  el.addEventListener('click', async e => {
    const sw = e.target.closest('[data-col]');
    if (sw) {
      S.me.color = sw.dataset.col;
      el.querySelectorAll('[data-col]').forEach(b => b.setAttribute('aria-checked', b === sw));
      broadcastProfile();
      redrawAv();
      return;
    }
    const x = e.target.closest('[data-x]')?.dataset.x;
    if (x === 'photo') el.querySelector('#photoIn').click();
    else if (x === 'nophoto') { S.me.avatar = ''; broadcastProfile(); redrawAv(); e.target.remove(); }
    else if (x === 'copy') copy(myLink(), 'Link copied');
    else if (x === 'install') { installPrompt?.prompt(); installPrompt = null; }
    else if (x === 'pw') passwordSheet();
    else if (x === 'lock') lockNow();
    else if (x === 'reconnect') {
      const srv = el.querySelector('#sServer').value.trim();
      const parsed = srv ? parseServer(srv) : null;
      if (srv && !parsed) { toast('That server address is not a valid http(s) URL'); return; }
      s.server = parsed;
      const urls_ = el.querySelector('#sTurn').value.trim();
      s.turn = urls_ ? { urls: urls_, username: el.querySelector('#sTurnU').value.trim(), credential: el.querySelector('#sTurnP').value } : null;
      save('settings');
      net.boot();
      toast('Reconnecting…');
    } else if (x === 'erase') {
      if (!armed) { armed = true; e.target.closest('button').textContent = 'Tap again to erase everything'; return; }
      rtc.leave();
      await db.wipe();
      try { localStorage.removeItem('harmonie.drafts'); } catch {}
      location.reload();
    }
  });
}

/* ---------- events ---------- */

function bind() {
  document.addEventListener('click', onClick);
  $('#composer').addEventListener('submit', e => { e.preventDefault(); submit(); });
  const ta = $('#text');
  ta.addEventListener('input', () => { afterType(); typed(); if (S.conv && !S.edit) { S.drafts[S.conv] = ta.value; saveDrafts(); } });
  ta.addEventListener('blur', saveDrafts);
  ta.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !coarse()) { e.preventDefault(); submit(); }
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

  addEventListener('harmonie:open', e => openFromTag(e.detail));
  navigator.serviceWorker?.addEventListener('message', e => openFromTag(e.data?.open));
  setInterval(tickClocks, 1000);
  setInterval(() => paint('top', 'home'), 30000);
  addEventListener('resize', () => paint('stage'));
}

function tickClocks() {
  for (const el of $$('[data-since]')) el.textContent = fmtClock(now() - +el.dataset.since);
}

function onClick(e) {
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
  else if (a === 'cam') rtc.toggleCam();
  else if (a === 'screen') rtc.toggleScreen();
  else if (a === 'leave') rtc.leave();
  else if (a === 'full') { S.stageFull = !S.stageFull; paint('stage'); }
  else if (a === 'react') menu(el, [], reactRow(sendCallReact, false));
}

function act(a, el) {
  switch (a) {
    case 'me': return settingsSheet();
    case 'add': return addSheet();
    case 'search': return searchSheet();
    case 'info': return infoSheet();
    case 'more': return convMenu(el);
    case 'call': return startCall(false);
    case 'video': return startCall(true);
    case 'copylink': return copy(myLink(), 'Link copied');
    case 'sharelink': return navigator.share?.({ title: 'harmonie', text: `Add me on harmonie, ${S.me.name}`, url: myLink() }).catch(() => {});
    case 'takeover': return net.takeover();
    case 'retry': return net.boot();
    case 'attach': return $('#fileIn').click();
    case 'emoji': return emojiPicker(el, insertEmoji);
    case 'mic': return startRec();
    case 'recCancel': return stopRec(false);
    case 'recSend': return stopRec(true);
    case 'cancelcx': return cancelCx();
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

function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

main().catch(e => {
  console.error(e);
  const b = $('#boot');
  b.hidden = false;
  $('#bootMsg').textContent = 'Something went wrong while starting harmonie. Reload the page to try again.';
});
