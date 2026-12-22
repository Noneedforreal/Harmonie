// Encore: the rest of the internet, one card after another, for as long as you
// like. What the world is reading on Wikipedia and its picture of the day, links
// and posts people are sharing on Mastodon, Hacker News, and wildlife photos from
// iNaturalist. It learns what you like from what you stop on, open, like and
// send (all on this device), and it never runs out. A break reminder, which you
// can change or turn off, says when you have been scrolling for a long time.

import { $, esc, icon, toast, sheet, menu } from './ui.js';
import { strip, safeUrl } from './chorus.js';

let A = null; // what the app lends (see app.js)
const E = {
  list: [], pool: new Map(), byId: new Map(), src: {}, taste: {}, seen: new Set(), liked: new Set(),
  off: [], brk: 60, filter: '', on: false, used: 0, nextBreak: 0, leftAt: 0, filling: false, dirty: false, failed: 0,
};
let io = null, more = null, vio = null, saveT = 0;
const vis = new Map(); // card id -> since when 60% of it has been on screen

const SOURCES = {
  wiki: { name: 'Wikipedia', note: 'What the world is reading, and pictures of the day', more: wikiMore },
  news: { name: 'News', note: 'Links people are sharing on Mastodon', more: newsMore },
  social: { name: 'Posts', note: 'Popular posts on Mastodon', more: socialMore },
  tech: { name: 'Tech', note: 'Stories from Hacker News', more: techMore },
  nature: { name: 'Nature', note: 'Wildlife photos from iNaturalist', more: natureMore },
};
const POP = { wiki: 1e6, news: 3000, social: 4000, tech: 1500, nature: 60 }; // a lot, for each

export function init(hooks) {
  A = hooks;
  const root = $('#encore');
  root.addEventListener('click', onClick);
  root.addEventListener('pointerup', onTap);
  io = new IntersectionObserver(onSee, { root, threshold: [0, 0.6] });
  more = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) fill(); }, { root, rootMargin: '0px 0px 1600px 0px' });
  vio = new IntersectionObserver(onVideo, { root, threshold: 0.6 });
  setInterval(tick, 1000);
  document.addEventListener('visibilitychange', () => { if (document.hidden) { pauseAll(); leaveAll(); } });
  A.load().then(v => {
    if (!v || typeof v !== 'object') return;
    if (v.taste && typeof v.taste === 'object') for (const [k, w] of Object.entries(v.taste)) if (typeof w === 'number' && Number.isFinite(w)) E.taste[k] = Math.max(-3, Math.min(3, w));
    if (Array.isArray(v.seen)) E.seen = new Set(v.seen.filter(x => typeof x === 'string').slice(-1500));
    if (Array.isArray(v.liked)) E.liked = new Set(v.liked.filter(x => typeof x === 'string').slice(-500));
    if (Array.isArray(v.off)) E.off = v.off.filter(k => k in SOURCES);
    if ([0, 30, 60, 120].includes(v.brk)) E.brk = v.brk;
  }).catch(() => {});
}

/* ---------- the page ---------- */

const CHIPS = [['', 'For you'], ['wiki', 'Wikipedia'], ['news', 'News'], ['social', 'Posts'], ['tech', 'Tech'], ['nature', 'Nature']];

export function show() {
  const root = $('#encore');
  if (!root.firstElementChild) {
    root.innerHTML = `<div class="en-in">
      <div class="en-chips" role="toolbar" aria-label="What to show">${chips()}</div>
      <div class="en-list" id="enList"></div>
      <div class="en-end" id="enEnd"><span class="en-spin" aria-hidden="true"></span><span class="sr">Loading more</span></div>
    </div>`;
    start();
  } else if (E.list.length && E.leftAt && Date.now() - E.leftAt > 30 * 60e3) start(); // been away: start over, fresh
}
const chips = () => CHIPS.filter(([k]) => !k || !E.off.includes(k)).map(([k, t]) => `<button type="button" class="chip${E.filter === k ? ' on' : ''}" data-efilter="${k}" aria-pressed="${E.filter === k}">${esc(t)}</button>`).join('');

export function shown() {
  E.on = true;
  if (!E.nextBreak && E.brk) E.nextBreak = E.used + E.brk * 60;
  playVisible();
}
export function hidden() {
  E.on = false;
  E.leftAt = Date.now();
  pauseAll();
  leaveAll();
  save(true);
}

function start() {
  const list = $('#enList');
  if (!list) return;
  io.disconnect();
  vio.disconnect();
  vis.clear();
  for (const it of E.list) if (!E.seen.has(it.id)) E.pool.set(it.id, it); // not seen: may come back
  E.list = [];
  E.byId.clear();
  list.innerHTML = '';
  $('#encore').scrollTop = 0;
  fill(true);
}

async function fill(first) {
  if (E.filling || !$('#enList')) return;
  E.filling = true;
  let added = 0;
  try {
    if (pooled() < 18) await fetchMore(first);
    added = append(first ? 6 : 8);
    if (!added && !E.list.length) stuck();
  } finally {
    E.filling = false;
  }
  if (added) $('#encore .en-stuck')?.remove();
  const end = $('#enEnd');
  if (!end) return;
  more.disconnect();
  more.observe(end);
  // Still close to the end (a tall screen, or only a few cards): keep going.
  if (added && E.on && !$('#encore').hidden) requestAnimationFrame(() => { if (end.getBoundingClientRect().top < innerHeight + 1200) fill(); });
}
const pooled = () => [...E.pool.values()].filter(x => !E.filter || x.src === E.filter).length;

function stuck() {
  const list = $('#enList');
  if (!list || $('#encore .en-stuck')) return;
  const off = navigator.onLine === false;
  list.insertAdjacentHTML('beforeend', `<div class="en-stuck">${icon(off ? 'wifiOff' : 'refresh')}<b>${off ? 'You’re offline' : 'Encore couldn’t load anything'}</b>
    <small>${off ? 'Encore needs the internet. Your chats still work.' : 'The sites it loads from didn’t answer. Try again in a moment.'}</small>
    <button type="button" class="btn primary sm" data-eretry>${icon('refresh')}Try again</button></div>`);
}

async function fetchMore(first) {
  const ks = Object.keys(SOURCES).filter(k => !E.off.includes(k) && (!E.filter || E.filter === k) && !E.src[k]?.done && !E.src[k]?.busy);
  const count = k => [...E.pool.values()].filter(x => x.src === k).length;
  const pick = first ? ks : ks.sort((a, b) => count(a) - count(b)).slice(0, 3);
  await Promise.all(pick.map(pull));
}

async function pull(k) {
  const st = E.src[k] ||= { cur: 0, busy: false, done: false, fails: 0 };
  st.busy = true;
  try {
    const items = await SOURCES[k].more(st);
    for (const it of items) {
      if (!it || !it.url || E.byId.has(it.id) || E.pool.has(it.id) || !safe(it)) continue;
      it.rnd = Math.random() * 0.45;
      E.pool.set(it.id, it);
    }
    st.fails = 0;
  } catch {
    if (++st.fails >= 3) { st.done = true; setTimeout(() => { st.done = false; st.fails = 0; }, 5 * 60e3); }
  } finally {
    st.busy = false;
  }
}

// The next card: the best for you, but not the same kind of thing again and
// again: never three from one place in a row while there's anything else.
function next(recent) {
  let best = null, top = -Infinity, any = null, anyTop = -Infinity;
  const last = recent.slice(-3), lately = recent.slice(-6);
  for (const it of E.pool.values()) {
    if (E.filter && it.src !== E.filter) continue;
    const same = last.filter(x => x.src === it.src).length;
    let s = score(it) - 0.3 * same;
    if (last.at(-1)?.kind === it.kind) s -= 0.2;
    if (!lately.some(x => x.src === it.src)) s += 0.25;
    if (s > anyTop) { anyTop = s; any = it; }
    if (same < 2 && s > top) { top = s; best = it; }
  }
  return best || any;
}
const feats = it => [`s:${it.src}`, `k:${it.kind}`, ...(it.topics || []).map(t => 't:' + t)];
function score(it) {
  let s = 0.8 * Math.min(1, Math.log10(1 + (it.pop || 0)) / Math.log10(1 + POP[it.src]));
  for (const f of feats(it)) s += (E.taste[f] || 0) * 0.45;
  if (it.img) s += 0.25;
  if (E.seen.has(it.id)) s -= 1.2;
  return s + (it.rnd || 0);
}
function learn(it, w) {
  if (!it || !w) return;
  for (const f of feats(it)) E.taste[f] = Math.max(-3, Math.min(3, (E.taste[f] || 0) * 0.995 + w));
  E.dirty = true;
  save();
}

function append(n, at) {
  const list = $('#enList');
  const add = [], recent = at ? E.list.slice(0, E.list.indexOf(at) + 1).slice(-6) : E.list.slice(-6);
  for (let i = 0; i < n; i++) {
    const it = next(recent);
    if (!it) break;
    E.pool.delete(it.id);
    E.byId.set(it.id, it);
    add.push(it);
    recent.push(it); // the cards just picked count too
  }
  if (!add.length) return 0;
  if (at) { const i = E.list.indexOf(at); E.list.splice(i + 1, 0, ...add); } else E.list.push(...add);
  const html = add.map(it => card(it, !!at)).join('');
  if (at) $(`#enList [data-eid="${CSS.escape(at.id)}"]`)?.insertAdjacentHTML('afterend', html);
  else list.insertAdjacentHTML('beforeend', html);
  for (const it of add) {
    const el = $(`#enList [data-eid="${CSS.escape(it.id)}"]`);
    if (!el) continue;
    io.observe(el);
    const v = el.querySelector('video');
    if (v) vio.observe(v);
  }
  return add.length;
}

/* ---------- a card ---------- */

const LABEL = { wiki: 'Wikipedia', news: 'News', social: 'Mastodon', tech: 'Hacker News', nature: 'iNaturalist' };
const KIND = { tfa: 'Featured article', potd: 'Picture of the day', onthisday: 'On this day', article: 'Trending', link: 'Trending link', post: 'Popular post', story: 'Top story', photo: 'Wildlife' };

function card(it, because) {
  const liked = E.liked.has(it.id);
  const ar = it.w && it.h ? Math.max(0.56, Math.min(1.6, it.w / it.h)).toFixed(3) : '';
  const media = it.video
    ? `<div class="en-media vid"${ar ? ` style="--ar:${ar}"` : ''}><video muted playsinline loop preload="none" ${it.img ? `poster="${esc(it.img)}"` : ''} src="${esc(it.video)}" aria-label="${esc(it.alt || 'Video')}"></video><span class="en-mute">${icon('speakerOff')}</span></div>`
    : it.img ? `<div class="en-media"${ar ? ` style="--ar:${ar}"` : ''}><img src="${esc(it.img)}" alt="${esc(it.alt || '')}" loading="lazy" decoding="async" referrerpolicy="no-referrer"></div>` : '';
  const who = it.kind === 'post' ? `<header class="en-who">${it.av ? `<img class="en-av" src="${esc(it.av)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="en-av"></span>`}
      <span><b>${esc(it.by || '')}</b><small>${esc(it.handle || '')}</small></span><span class="en-tag">${esc(LABEL[it.src])}</span></header>` : '';
  return `<article class="en-card k-${it.kind} s-${it.src}${because ? ' because' : ''}" data-eid="${esc(it.id)}">
    ${because ? `<p class="en-why">${icon('sparkle')}Because you liked that</p>` : ''}
    ${who}
    ${it.kind !== 'post' ? media : ''}
    <div class="en-body">
      ${it.kind !== 'post' ? `<p class="en-src"><span class="en-dot"></span>${esc(KIND[it.kind] || LABEL[it.src])}<span class="en-site">${esc(it.site || LABEL[it.src])}</span></p>` : ''}
      ${it.title ? `<h3>${esc(it.title)}</h3>` : ''}
      ${it.sub ? `<p class="en-sub">${esc(it.sub)}</p>` : ''}
      ${it.text ? `<p class="en-text" data-etext>${esc(it.text)}</p>` : ''}
      ${it.kind === 'post' ? media : ''}
      ${it.meta ? `<p class="en-meta">${icon(it.metaIcon || 'bolt')}<span>${esc(it.meta)}</span></p>` : ''}
    </div>
    <footer class="en-bar">
      <button type="button" class="en-b like" data-elike aria-pressed="${liked}">${icon(liked ? 'heartFill' : 'heart')}<span>Like</span></button>
      <button type="button" class="en-b" data-esend>${icon('send')}<span>Send</span></button>
      <a class="en-b" data-eopen href="${esc(it.url)}" target="_blank" rel="noopener noreferrer">${icon('external')}<span>Open</span></a>
      <button type="button" class="en-b more" data-emenu aria-label="More options">${icon('more')}</button>
    </footer>
  </article>`;
}

const itemOf = el => E.byId.get(el?.closest('[data-eid]')?.dataset.eid);

function onClick(e) {
  const t = e.target, it = itemOf(t);
  const f = t.closest('[data-efilter]');
  if (f) { setFilter(f.dataset.efilter); return; }
  if (t.closest('[data-eretry]')) { for (const st of Object.values(E.src)) { st.done = false; st.fails = 0; } $('#encore .en-stuck')?.remove(); fill(true); return; }
  if (t.closest('[data-ego]')) { t.closest('.en-break')?.remove(); E.nextBreak = E.used + Math.max(15, E.brk) * 60; return; }
  if (t.closest('[data-edone]')) { A.home(); return; }
  if (!it) return;
  if (t.closest('[data-elike]')) return like(it, t.closest('[data-elike]'));
  if (t.closest('[data-esend]')) { learn(it, 1.2); A.share(`${it.title || it.by || 'Look at this'}\n${it.url}`, 'Send to a friend'); return; }
  if (t.closest('[data-eopen]')) { learn(it, 0.6); return; }
  if (t.closest('[data-emenu]')) return cardMenu(it, t.closest('[data-emenu]'));
  const tx = t.closest('[data-etext]');
  if (tx && !tx.classList.contains('open')) { tx.classList.add('open'); learn(it, 0.3); }
}

// Two quick taps on a picture: like it.
let lastTap = { at: 0, x: 0, y: 0 };
function onTap(e) {
  const m = e.target.closest('.en-media');
  if (!m) return;
  const now = Date.now();
  if (now - lastTap.at < 320 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 30) {
    lastTap.at = 0;
    const it = itemOf(m);
    if (it && !E.liked.has(it.id)) like(it, m.closest('.en-card').querySelector('[data-elike]'));
    burst(m, e);
    return;
  }
  lastTap = { at: now, x: e.clientX, y: e.clientY };
}
function burst(m, e) {
  const r = m.getBoundingClientRect(), h = document.createElement('span');
  h.className = 'en-burst';
  h.innerHTML = icon('heartFill');
  h.style.left = e.clientX - r.left + 'px';
  h.style.top = e.clientY - r.top + 'px';
  m.append(h);
  setTimeout(() => h.remove(), 900);
}

function like(it, b) {
  const on = !E.liked.has(it.id);
  if (on) E.liked.add(it.id); else E.liked.delete(it.id);
  if (b) { b.setAttribute('aria-pressed', String(on)); b.innerHTML = `${icon(on ? 'heartFill' : 'heart')}<span>Like</span>`; }
  learn(it, on ? 1 : -1);
  if (on) {
    // More like it, right away.
    const same = [...E.pool.values()].filter(x => x.src === it.src || x.topics?.some(t => it.topics?.includes(t)));
    if (same.length) {
      const keep = E.filter;
      E.filter = '';
      const saved = new Map(E.pool);
      E.pool = new Map(same.map(x => [x.id, x]));
      append(Math.min(2, same.length), it);
      for (const [k, v] of saved) if (!E.byId.has(k)) E.pool.set(k, v);
      E.filter = keep;
    }
  }
}

function cardMenu(it, anchor) {
  menu(anchor, [
    { label: 'Show less like this', icon: 'eyeOff', on: () => { learn(it, -1.5); hide(it); toast('You’ll see less like that.'); } },
    { label: `Ask Chorus about it`, icon: 'search', on: () => A.chorus(it.title && it.kind !== 'potd' && it.kind !== 'onthisday' ? `Tell me about ${it.title}` : it.sub || it.title || '') },
    { label: 'Copy link', icon: 'link', on: () => navigator.clipboard?.writeText(it.url).then(() => toast('Link copied'), () => toast('Couldn’t copy')) },
    { label: `Turn off ${SOURCES[it.src].name}`, icon: 'x', on: () => setSource(it.src, false) },
  ], { align: 'right' });
}

function hide(it) {
  const el = $(`#enList [data-eid="${CSS.escape(it.id)}"]`);
  if (!el) return;
  el.classList.add('gone');
  setTimeout(() => el.remove(), 260);
  E.list = E.list.filter(x => x !== it);
}

function setFilter(k) {
  if (E.filter === k) return;
  E.filter = k;
  $('#encore .en-chips').innerHTML = chips();
  start();
}
function setSource(k, on) {
  E.off = on ? E.off.filter(x => x !== k) : [...new Set([...E.off, k])];
  if (!on) { for (const [id, x] of E.pool) if (x.src === k) E.pool.delete(id); if (E.filter === k) E.filter = ''; }
  E.dirty = true;
  save();
  const c = $('#encore .en-chips');
  if (c) c.innerHTML = chips();
  start();
}

/* ---------- watching what you look at ---------- */

function onSee(entries) {
  const now = Date.now();
  for (const e of entries) {
    const id = e.target.dataset.eid;
    if (e.isIntersecting && e.intersectionRatio >= 0.6) { if (!vis.has(id)) vis.set(id, now); }
    else leave(id, now);
  }
}
function leave(id, now = Date.now()) {
  const t0 = vis.get(id);
  if (t0 === undefined) return;
  vis.delete(id);
  const it = E.byId.get(id), s = (now - t0) / 1000;
  if (!it) return;
  if (s >= 0.6 && !E.seen.has(id)) { E.seen.add(id); E.dirty = true; }
  // Stopping on something means you like it; flying past means you don't.
  if (s >= 2.5) learn(it, 0.12 * Math.min(3, s / 4));
  else if (s < 0.8) learn(it, -0.04);
}
const leaveAll = () => { for (const id of [...vis.keys()]) leave(id); };

function onVideo(entries) {
  for (const e of entries) {
    const v = e.target;
    if (e.isIntersecting && E.on && !document.hidden) v.play().catch(() => {}); else v.pause();
  }
}
const pauseAll = () => { for (const v of document.querySelectorAll('#encore video')) v.pause(); };
function playVisible() {
  for (const v of document.querySelectorAll('#encore video')) {
    const r = v.getBoundingClientRect();
    if (r.top < innerHeight * 0.8 && r.bottom > innerHeight * 0.2) v.play().catch(() => {});
  }
}

// Time spent here, for the break reminder.
function tick() {
  if (!E.on || document.hidden) return;
  E.used++;
  if (E.brk && E.nextBreak && E.used >= E.nextBreak && !$('#encore .en-break')) {
    E.nextBreak = 0;
    const mins = Math.round(E.used / 60), span = mins >= 90 ? `${Math.round(mins / 60)} hours` : mins >= 55 ? 'an hour' : `${mins} minutes`;
    const near_ = [...document.querySelectorAll('#enList .en-card')].find(el => el.getBoundingClientRect().top > innerHeight * 0.5);
    const html = `<article class="en-card en-break" role="status"><div class="en-body">
      <span class="en-bigi">${icon('clock')}</span>
      <h3>You’ve been on Encore for ${span}</h3>
      <p>Maybe stretch, get some water, or send a friend a message?</p>
      <div class="actions"><button type="button" class="btn" data-ego>Keep scrolling</button><button type="button" class="btn primary" data-edone>I’m done for now</button></div>
      <p class="fine">You can change this reminder in Encore’s settings.</p>
    </div></article>`;
    if (near_) near_.insertAdjacentHTML('beforebegin', html); else $('#enList')?.insertAdjacentHTML('beforeend', html);
  }
}

/* ---------- settings ---------- */

export function prefs() {
  const el = sheet(`<h2>Encore</h2>
    <p class="sub">Choose what shows up. Encore learns the rest from what you like, open and send.</p>
    <div class="sws">${Object.entries(SOURCES).map(([k, s]) => `<label class="sw"><span>${esc(s.name)}<small>${esc(s.note)}</small></span><input type="checkbox" data-esrc="${k}" ${E.off.includes(k) ? '' : 'checked'}><i></i></label>`).join('')}</div>
    <div class="field"><label class="lbl" for="enBrk">Break reminder</label><div class="selwrap"><select class="select" id="enBrk">${[[0, 'Never'], [30, 'After 30 minutes'], [60, 'After an hour'], [120, 'After two hours']].map(([v, t]) => `<option value="${v}" ${E.brk === v ? 'selected' : ''}>${t}</option>`).join('')}</select></div></div>
    <button type="button" class="btn" id="enReset">${icon('refresh')}Forget what Encore learned</button>
    <p class="fine">${icon('lock')}Encore loads straight from these sites. What it learns about you stays on this device.</p>
    <div class="actions"><button type="button" class="btn primary" data-close>Done</button></div>`, { cls: 'enprefs' });
  el.addEventListener('change', e => {
    const k = e.target.dataset.esrc;
    if (k) {
      if (!e.target.checked && Object.keys(SOURCES).filter(x => !E.off.includes(x)).length <= 1) { e.target.checked = true; toast('Keep at least one on.'); return; }
      setSource(k, e.target.checked);
    }
    if (e.target.id === 'enBrk') { E.brk = +e.target.value; E.nextBreak = E.brk ? E.used + E.brk * 60 : 0; E.dirty = true; save(); }
  });
  el.querySelector('#enReset').addEventListener('click', () => {
    E.taste = {};
    E.seen.clear();
    E.liked.clear();
    E.dirty = true;
    save(true);
    toast('Encore starts fresh.');
    start();
  });
}

function save(now) {
  if (!E.dirty) return;
  clearTimeout(saveT);
  const go = () => {
    E.dirty = false;
    A.save({ taste: E.taste, seen: [...E.seen].slice(-1500), liked: [...E.liked].slice(-500), off: E.off, brk: E.brk });
  };
  if (now) go(); else saveT = setTimeout(go, 3000);
}

/* ---------- where the cards come from ---------- */

async function getJson(url, ms = 9000) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctl.signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } finally { clearTimeout(t); }
}
const qs = o => new URLSearchParams(o).toString();
const host = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
const pad = n => String(n).padStart(2, '0');
export const count = n => n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace(/\.0$/, '')}M` : n >= 1e4 ? `${Math.round(n / 1e3)}K` : n >= 1e3 ? `${(n / 1e3).toFixed(1).replace(/\.0$/, '')}K` : String(n);
const lang = (navigator.language || 'en').slice(0, 2).toLowerCase();
const langOk = l => !l || l === 'en' || l === lang;
// Kept out, always: Encore is for everyone, including younger people.
const ADULT = /\b(porn\w*|sex|sexual\w*|sexy|nude\w*|nudity|naked|erotic\w*|onlyfans|xxx|fetish\w*|hentai|escort\w*|prostitut\w*|stripper\w*|playboy|nsfw|incest|rape\w*|suicide\w*|self-harm|gore|behead\w*|massacre\w*|genocide\w*|murder\w*|killing\w*|shooting\w*|serial killer)\b/i;
const safe = it => !ADULT.test(`${it.title || ''} ${it.sub || ''} ${it.text || ''} ${it.by || ''}`) && !/^(Deaths in|List of|Lists of)\b/.test(it.title || '');

const TOPICS = [
  ['space', /\b(nasa|space\w*|planet\w*|mars|moon|stars?|galax\w*|astronom\w*|rocket\w*|spacex|orbit\w*|asteroid\w*|comet\w*|telescope\w*|universe|solar)\b/i],
  ['science', /\b(scien\w*|research\w*|physic\w*|chemi\w*|biolog\w*|experiment\w*|quantum|evolution\w*|fossil\w*|dinosaur\w*|study|studies)\b/i],
  ['tech', /\b(software|computer\w*|ai|artificial intelligence|openai|google|apple|microsoft|programming|code|coding|startup\w*|internet|app|apps|robot\w*|chips?|linux|crypto\w*|bitcoin|hack\w*|developer\w*|open source)\b/i],
  ['games', /\b(video games?|gam(e|es|ing)|nintendo|playstation|xbox|minecraft|esports|steam)\b/i],
  ['sports', /\b(football\w*|soccer|nba|nfl|basketball|baseball|tennis|cricket\w*|olympic\w*|athlete\w*|tournament\w*|championship\w*|league|world cup|formula one|boxing|ufc|wrestl\w*|golf\w*|hockey)\b/i],
  ['music', /\b(singer\w*|band|album\w*|songs?|music\w*|rapper\w*|concert\w*|grammy|songwriter\w*|guitar\w*)\b/i],
  ['film', /\b(films?|movies?|actor|actress|television|tv series|series|netflix|disney|marvel|oscar\w*|sitcom|anime|season)\b/i],
  ['history', /\b(histor\w*|war|wars|empire\w*|ancient|century|centuries|king|queen|emperor\w*|battle\w*|revolution\w*|dynasty|medieval)\b/i],
  ['nature', /\b(animals?|birds?|species|wildlife|plants?|trees?|flowers?|ocean\w*|forest\w*|insects?|mammals?|fish|nature|climate|weather|volcano\w*|earthquake\w*)\b/i],
  ['politics', /\b(election\w*|president\w*|prime minister|minister\w*|government\w*|parliament\w*|senate|congress\w*|politic\w*|vote\w*|policy|court)\b/i],
  ['health', /\b(health\w*|disease\w*|medic\w*|doctor\w*|hospital\w*|virus\w*|vaccin\w*|cancer|mental|diet\w*|fitness|sleep)\b/i],
  ['food', /\b(food\w*|recipe\w*|cook\w*|restaurant\w*|chef\w*|dish|cuisine|coffee|tea|baking|chocolate)\b/i],
  ['art', /\b(art|artist\w*|painting\w*|painter\w*|museum\w*|sculpture\w*|design\w*|photograph\w*|architect\w*)\b/i],
  ['places', /\b(country|city|cities|travel\w*|island\w*|capital|village|mountain\w*|river\w*|lake\w*)\b/i],
];
const topicsOf = text => TOPICS.filter(([, re]) => re.test(text || '')).map(([t]) => t).slice(0, 3);

// A Wikipedia picture, big enough for a phone (Wikimedia's own standard sizes).
function wimg(p) {
  const th = p?.thumbnail, or = p?.originalimage;
  if (!th?.source) return null;
  const w = or?.width || th.width, h = or?.height || th.height;
  let src = th.source;
  if (w > 960 && /\/\d+px-/.test(src)) src = src.replace(/\/\d+px-/, '/960px-');
  else if (or?.source && /\.(jpe?g|png|webp|gif)$/i.test(or.source) && w <= 960) src = or.source;
  return { src: safeUrl(src), w, h };
}
const textOf = html => strip(String(html || '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>\s*<p>/gi, '\n\n')).replace(/ ?\n ?/g, '\n');

async function wikiMore(st) {
  const d = new Date(Date.now() - (st.cur || 0) * 864e5);
  st.cur = (st.cur || 0) + 1;
  if (st.cur > 365) st.done = true;
  const path = `${d.getUTCFullYear()}/${pad(d.getUTCMonth() + 1)}/${pad(d.getUTCDate())}`;
  const r = await getJson(`https://en.wikipedia.org/api/rest_v1/feed/featured/${path}`).catch(() => getJson(`https://api.wikimedia.org/feed/v1/wikipedia/en/featured/${path}`));
  const out = [];
  const day = r.mostread?.date ? new Date(r.mostread.date.replace(/Z$/, '') + 'T12:00:00Z') : null;
  const when = day ? (Date.now() - day < 2 * 864e5 ? 'yesterday' : `on ${day.toLocaleDateString('en', { weekday: 'long' })}`) : '';
  const page = (p, kind, extra) => {
    if (!p?.extract) return null;
    const im = wimg(p), title = p.titles?.normalized || p.normalizedtitle || String(p.title || '').replace(/_/g, ' ');
    return {
      id: 'w:' + title, src: 'wiki', kind, title, sub: p.description || '', text: p.extract,
      img: im?.src || '', w: im?.w, h: im?.h, alt: title,
      url: safeUrl(p.content_urls?.mobile?.page || p.content_urls?.desktop?.page || `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`),
      topics: topicsOf(`${p.description || ''} ${p.extract}`), pop: p.views || 0, ...extra,
    };
  };
  if (r.tfa) out.push(page(r.tfa, 'tfa', { meta: 'Wikipedia’s featured article', metaIcon: 'sparkle', pop: 3e5 }));
  if (r.image?.thumbnail?.source) {
    const im = r.image, w = im.image?.width || im.thumbnail.width, h = im.image?.height || im.thumbnail.height;
    out.push({
      id: 'wp:' + im.title, src: 'wiki', kind: 'potd', title: 'Picture of the day', text: strip(im.description?.text || im.description?.html || ''),
      img: safeUrl(w > 960 ? im.thumbnail.source.replace(/\/\d+px-/, '/960px-') : im.image?.source || im.thumbnail.source), w, h, alt: strip(im.description?.text || 'Picture of the day'),
      url: safeUrl(im.file_page || ''), meta: im.artist?.text ? `By ${strip(im.artist.text).slice(0, 80)}` : '', metaIcon: 'image', topics: ['art', ...topicsOf(im.description?.text)], pop: 4e5,
    });
  }
  for (const a of (r.mostread?.articles || []).slice(0, 30)) out.push(page(a, 'article', { meta: `${count(a.views || 0)} people read this ${when}`.trim() }));
  for (const ev of (r.onthisday || []).slice(0, 10)) {
    const p = ev.pages?.find(x => x.thumbnail) || ev.pages?.[0];
    if (!p || !ev.text) continue;
    const im = wimg(p), t = p.titles?.normalized || String(p.title || '').replace(/_/g, ' ');
    out.push({
      id: `otd:${ev.year}:${t}`, src: 'wiki', kind: 'onthisday', title: `${ev.year}: ${t}`, text: ev.text, img: im?.src || '', w: im?.w, h: im?.h, alt: t,
      url: safeUrl(p.content_urls?.mobile?.page || p.content_urls?.desktop?.page || ''), meta: `On this day, ${new Date().getFullYear() - ev.year} years ago`, metaIcon: 'clock',
      topics: ['history', ...topicsOf(ev.text)].slice(0, 3), pop: 6e4,
    });
  }
  return out.filter(Boolean);
}

async function newsMore(st) {
  const off = st.cur || 0;
  const r = await getJson(`https://mastodon.social/api/v1/trends/links?limit=20&offset=${off}`);
  st.cur = off + 20;
  if (!Array.isArray(r) || r.length < 20 || st.cur >= 120) st.done = true;
  return (Array.isArray(r) ? r : []).filter(l => langOk(l.language) && l.title).map(l => {
    const shared = (l.history || []).reduce((n, h) => n + (+h.accounts || 0), 0), today = +l.history?.[0]?.accounts || 0;
    const title = strip(l.title);
    return {
      id: 'l:' + l.url, src: 'news', kind: 'link', title, text: strip(l.description || '').slice(0, 500),
      img: safeUrl(l.image || ''), w: l.width, h: l.height, alt: strip(l.image_description || ''),
      url: safeUrl(l.url), site: strip(l.provider_name || '') || host(l.url), pop: shared,
      meta: today ? `${count(today)} ${today === 1 ? 'person' : 'people'} shared this today` : `${count(shared)} people shared this this week`, metaIcon: 'bolt',
      topics: topicsOf(`${title} ${l.description || ''}`),
    };
  });
}

async function socialMore(st) {
  const off = st.cur || 0;
  const r = await getJson(`https://mastodon.social/api/v1/trends/statuses?limit=20&offset=${off}`);
  st.cur = off + 20;
  if (!Array.isArray(r) || r.length < 20 || st.cur >= 120) st.done = true;
  return (Array.isArray(r) ? r : []).filter(s => s && !s.sensitive && !s.spoiler_text && langOk(s.language) && !s.account?.bot && !s.reblog).map(s => {
    const m = (s.media_attachments || []).find(x => ['image', 'gifv', 'video'].includes(x.type));
    const text = textOf(s.content).slice(0, 700), a = s.account || {};
    const meta = m?.meta?.small || m?.meta?.original;
    return {
      id: 's:' + s.uri, src: 'social', kind: 'post', by: strip(a.display_name || '') || a.username || '', handle: '@' + (a.acct || a.username || ''),
      av: safeUrl(a.avatar_static || a.avatar || ''), text, img: m ? safeUrl(m.preview_url || m.url || '') : '', video: m && m.type !== 'image' ? safeUrl(m.url || '') : '',
      w: meta?.width, h: meta?.height, alt: strip(m?.description || ''), url: safeUrl(s.url || s.uri || ''),
      pop: (s.favourites_count || 0) + 2 * (s.reblogs_count || 0), meta: `${count(s.favourites_count || 0)} likes · ${count(s.reblogs_count || 0)} boosts`, metaIcon: 'heart',
      topics: topicsOf(text),
    };
  }).filter(x => x.text || x.img);
}

async function techMore(st) {
  const p = st.cur || 0;
  st.cur = p + 1;
  if (p >= 30) st.done = true;
  const base = 'https://hn.algolia.com/api/v1/search?';
  const r = await getJson(base + (p === 0 ? qs({ tags: 'front_page', hitsPerPage: 30 }) : qs({ tags: 'story', numericFilters: 'points>300', hitsPerPage: 30, page: p - 1 })));
  return (r.hits || []).filter(h => h.title).map(h => {
    const item = `https://news.ycombinator.com/item?id=${encodeURIComponent(h.objectID)}`;
    return {
      id: 'hn:' + h.objectID, src: 'tech', kind: 'story', title: strip(h.title), text: h.story_text ? strip(h.story_text).slice(0, 400) : '',
      url: safeUrl(h.url || '') || item, site: host(h.url || '') || 'news.ycombinator.com', pop: h.points || 0,
      meta: `${count(h.points || 0)} points · ${count(h.num_comments || 0)} comments`, metaIcon: 'bolt', topics: ['tech', ...topicsOf(h.title)].slice(0, 3),
    };
  });
}

async function natureMore(st) {
  const page = (st.cur || 0) + 1;
  st.cur = page;
  if (page > 50) st.done = true;
  const d1 = new Date(Date.now() - 60 * 864e5).toISOString().slice(0, 10);
  const r = await getJson('https://api.inaturalist.org/v1/observations?' + qs({
    photos: true, quality_grade: 'research', order_by: 'votes', order: 'desc', per_page: 20, page, d1, term_id: 17, term_value_id: 18, locale: lang,
  }));
  return (r.results || []).filter(o => o.photos?.length && o.taxon).map(o => {
    const ph = o.photos[0], dim = ph.original_dimensions, common = o.taxon.preferred_common_name || '';
    const title = (common || o.taxon.name || '').replace(/^./, c => c.toUpperCase());
    return {
      id: 'n:' + o.id, src: 'nature', kind: 'photo', title, sub: common ? o.taxon.name : '', text: '',
      img: safeUrl(String(ph.url || '').replace(/\/square\./, '/large.')), w: dim?.width, h: dim?.height, alt: title,
      url: safeUrl(o.uri || `https://www.inaturalist.org/observations/${o.id}`), site: strip(o.place_guess || '').slice(0, 60),
      pop: o.faves_count || 0, meta: `Photo by ${o.user?.login || 'someone'}${o.faves_count ? ` · ${count(o.faves_count)} faves` : ''}`, metaIcon: 'camera',
      topics: ['nature', ({ Aves: 'birds', Mammalia: 'mammals', Insecta: 'insects', Plantae: 'plants', Reptilia: 'reptiles', Amphibia: 'amphibians', Fungi: 'fungi', Actinopterygii: 'fish', Mollusca: 'sea life', Arachnida: 'spiders' })[o.taxon.iconic_taxon_name] || 'wildlife'],
    };
  }).filter(x => x.img);
}
