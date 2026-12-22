// Encore: the rest of the internet, one card after another, for as long as you
// like. What the world is reading on Wikipedia and its picture of the day, links
// and posts people are sharing on Mastodon, Hacker News, and wildlife photos from
// iNaturalist. It learns what you like from what you stop on, open, like and
// send (all on this device), and it never runs out. A break reminder, which you
// can change or turn off, says when you have been scrolling for a long time.
// You can search it too: the same sites, asked about your words. How it picks
// what you see is explained in the app (how(), and "Why this card?").

import { $, esc, icon, toast, sheet, menu } from './ui.js';
import { strip, safeUrl } from './chorus.js';
import { creditPics, creditHtml, INAT_OK, WIKI_TEXT } from './credits.js';

let A = null; // what the app lends (see app.js)
const E = {
  list: [], pool: new Map(), byId: new Map(), src: {}, taste: {}, seen: new Set(), liked: new Set(),
  off: [], brk: 60, filter: '', on: false, used: 0, nextBreak: 0, leftAt: 0, filling: false, dirty: false, failed: 0,
  q: '', qw: [], feed: null, // a search: its words, and the feed set aside meanwhile
};
let io = null, more = null, vio = null, saveT = 0;
const vis = new Map(); // card id -> since when 60% of it has been on screen

const SOURCES = {
  wiki: { name: 'Wikipedia', note: 'What the world is reading, and pictures of the day', more: wikiMore, find: wikiFind },
  news: { name: 'News', note: 'Links people are sharing on Mastodon', more: newsMore, find: newsFind },
  social: { name: 'Posts', note: 'Popular posts on Mastodon', more: socialMore, find: socialFind },
  tech: { name: 'Tech', note: 'Stories from Hacker News', more: techMore, find: techFind },
  nature: { name: 'Nature', note: 'Wildlife photos from iNaturalist', more: natureMore, find: natureFind },
};
const POP = { wiki: 1e6, news: 3000, social: 4000, tech: 1500, nature: 60 }; // a lot, for each

export function init(hooks) {
  A = hooks;
  const root = $('#encore');
  root.addEventListener('click', onClick);
  root.addEventListener('pointerup', onTap);
  root.addEventListener('submit', e => { e.preventDefault(); const q = $('#enQ'); q?.blur(); search(q?.value); });
  root.addEventListener('input', e => { if (e.target.id === 'enQ') $('#encore .en-x').hidden = !e.target.value && !E.q; });
  root.addEventListener('keydown', e => { if (e.key === 'Escape' && e.target.id === 'enQ') { e.target.value = ''; leaveSearch(); } });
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
      <form class="en-find" role="search" action="#">${icon('search')}<input id="enQ" class="en-q" type="search" enterkeyhint="search" placeholder="Search Encore" aria-label="Search Encore" maxlength="100" autocomplete="off"><button type="button" class="en-x" data-eclear aria-label="Clear the search" hidden>${icon('x')}</button></form>
      <div class="en-chips" role="toolbar" aria-label="What to show">${chips()}</div>
      <p class="en-for" id="enFor" hidden></p>
      <div class="en-list" id="enList"></div>
      <div class="en-end" id="enEnd"><span class="en-spin" aria-hidden="true"></span><span class="sr">Loading more</span></div>
    </div>`;
    start();
  } else if (E.list.length && E.leftAt && Date.now() - E.leftAt > 30 * 60e3) start(); // been away: start over, fresh
}
const chips = () => CHIPS.filter(([k]) => !k || !E.off.includes(k)).map(([k, t]) => `<button type="button" class="chip${E.filter === k ? ' on' : ''}" data-efilter="${k}" aria-pressed="${E.filter === k}">${esc(!k && E.q ? 'All results' : t)}</button>`).join('');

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
  for (const it of E.list) { // not seen: may come back, to the feed or the search they came from
    if (E.seen.has(it.id)) continue;
    if (it.q) { if (it.q === E.q) E.pool.set(it.id, it); } else (E.q ? E.feed?.pool : E.pool)?.set(it.id, it);
  }
  E.list = [];
  E.byId.clear();
  list.innerHTML = '';
  const end = $('#enEnd');
  if (end?.classList.contains('over')) { end.classList.remove('over'); end.innerHTML = '<span class="en-spin" aria-hidden="true"></span><span class="sr">Loading more</span>'; }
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
    if (added && E.q && E.qlearn) {
      // What you search for says what you like: the topics most of the first results share.
      E.qlearn = false;
      const n = new Map();
      for (const it of E.list.slice(0, 6)) for (const t of it.topics || []) n.set(t, (n.get(t) || 0) + 1);
      for (const [t, c] of n) if (c >= 2) nudge('t:' + t, 0.1);
    }
  } finally {
    E.filling = false;
  }
  if (added) $('#encore .en-stuck')?.remove();
  const end = $('#enEnd');
  if (!end) return;
  // A search can run out: then say so, instead of a spinner that never stops.
  const over = !!E.q && !pooled() && Object.keys(SOURCES).filter(k => !E.off.includes(k) && (!E.filter || E.filter === k)).every(k => E.src[k]?.done);
  if (over !== end.classList.contains('over')) {
    end.classList.toggle('over', over);
    end.innerHTML = over ? (E.list.length ? `<p class="fine">That’s everything for “${esc(E.q)}”.</p>` : '') : '<span class="en-spin" aria-hidden="true"></span><span class="sr">Loading more</span>';
  }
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
  if (E.q && !off) {
    const failed = Object.values(E.src).some(st => st.fails);
    list.insertAdjacentHTML('beforeend', `<div class="en-stuck">${icon('search')}<b>${failed ? 'Encore couldn’t search everywhere' : `Nothing found for “${esc(E.q)}”`}</b>
      <small>${failed ? 'Some of the sites it searches didn’t answer. Try again in a moment.' : 'Try other words, or fewer of them. Or ask Chorus, which searches the whole web.'}</small>
      <span class="actions"><button type="button" class="btn sm" data-eask>${icon('search')}Ask Chorus</button><button type="button" class="btn primary sm" data-eclear>Back to For you</button></span></div>`);
    return;
  }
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
  // The pool and the place it reads from as they are now: a search may start or
  // end before the site answers, and then these cards belong to the old one.
  const pool = E.pool, q = E.q, qw = E.qw, st = E.src[k] ||= { cur: 0, busy: false, done: false, fails: 0 };
  st.busy = true;
  try {
    const items = await (q ? SOURCES[k].find(st, q) : SOURCES[k].more(st));
    for (const it of items) {
      if (!it || !it.url || (pool === E.pool && E.byId.has(it.id)) || pool.has(it.id) || !safe(it)) continue;
      it.rnd = Math.random() * (q ? 0.15 : 0.45);
      if (q) { it.q = q; it.rel = relevance(it, qw); }
      pool.set(it.id, it);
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
    let adj = -0.3 * same;
    if (last.at(-1)?.kind === it.kind) adj -= 0.2;
    if (!lately.some(x => x.src === it.src)) adj += 0.25;
    const s = (Number.isFinite(score(it)) ? score(it) : -9) + adj; // an odd number from a site never hides a card for good
    if (s > anyTop) { anyTop = s; any = [it, adj]; }
    if (same < 2 && s > top) { top = s; best = [it, adj]; }
  }
  return best || any;
}
const feats = it => [`s:${it.src}`, `k:${it.kind}`, ...(it.topics || []).map(t => 't:' + t)];
// A card's points, part by part (the same numbers "Why this card?" shows).
function parts(it) {
  const pop = 0.8 * Math.min(1, Math.log10(1 + Math.max(0, +it.pop || 0)) / Math.log10(1 + POP[it.src]));
  const taste = feats(it).map(f => [f, (E.taste[f] || 0) * 0.45]);
  const img = it.img ? 0.25 : 0, seen = E.seen.has(it.id) ? (it.q ? -0.3 : -1.2) : 0;
  const rel = it.q && it.q === E.q ? 1.6 * (it.rel || 0) : 0, rnd = it.rnd || 0;
  return { pop, taste, img, seen, rel, rnd, total: pop + taste.reduce((n, x) => n + x[1], 0) + img + seen + rel + rnd };
}
const score = it => parts(it).total;
const clamp = w => Math.max(-3, Math.min(3, w));
function learn(it, w) {
  if (!it || !w) return;
  for (const f of feats(it)) E.taste[f] = clamp((E.taste[f] || 0) * 0.995 + w);
  E.dirty = true;
  save();
}
function nudge(f, w) { E.taste[f] = clamp((E.taste[f] || 0) * 0.995 + w); E.dirty = true; save(); }

function append(n, at) {
  const list = $('#enList');
  const add = [], recent = at ? E.list.slice(0, E.list.indexOf(at) + 1).slice(-6) : E.list.slice(-6);
  for (let i = 0; i < n; i++) {
    const [it, adj] = next(recent) || [];
    if (!it) break;
    it.pick = { ...parts(it), adj }; // why it came now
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
      ${it.kind !== 'post' ? `<p class="en-src"><span class="en-dot"></span>${esc(it.label || KIND[it.kind] || LABEL[it.src])}<span class="en-site">${esc(it.site || LABEL[it.src])}</span></p>` : ''}
      ${it.title ? `<h2>${esc(it.title)}</h2>` : ''}
      ${it.sub ? `<p class="en-sub">${esc(it.sub)}</p>` : ''}
      ${it.text ? `<p class="en-text" data-etext>${esc(it.text)}</p>` : ''}
      ${it.kind === 'post' ? media : ''}
      ${it.meta ? `<p class="en-meta">${icon(it.metaIcon || 'bolt')}<span>${esc(it.meta)}</span></p>` : ''}
      ${creditsOf(it)}
    </div>
    <footer class="en-bar">
      <button type="button" class="en-b like" data-elike aria-pressed="${liked}">${icon(liked ? 'heartFill' : 'heart')}<span>Like</span></button>
      <button type="button" class="en-b" data-esend>${icon('send')}<span>Send</span></button>
      <a class="en-b" data-eopen href="${esc(it.url)}" target="_blank" rel="noopener noreferrer">${icon('external')}<span>Open</span></a>
      <button type="button" class="en-b more" data-emenu aria-label="More options">${icon('more')}</button>
    </footer>
  </article>`;
}

// Who made the picture and the words, and their license: Wikipedia's text is
// CC BY-SA, and pictures are shown only with a free license and their author.
function creditsOf(it) {
  const a = (u, t) => `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${t}</a>`;
  const lines = [];
  if (it.credit && it.img) lines.push(creditHtml(it.credit, it.src === 'nature' || it.kind === 'potd' ? 'Photo' : 'Picture'));
  if (it.src === 'wiki' && it.text) lines.push(`Text: ${a(it.url, it.kind === 'potd' ? 'Wikimedia Commons' : 'Wikipedia')} · ${a(WIKI_TEXT.licUrl, WIKI_TEXT.lic)}`);
  return lines.length ? `<p class="en-credit">${lines.map(l => `<span>${l}</span>`).join('')}</p>` : '';
}

const itemOf = el => E.byId.get(el?.closest('[data-eid]')?.dataset.eid);

function onClick(e) {
  const t = e.target, it = itemOf(t);
  const f = t.closest('[data-efilter]');
  if (f) { setFilter(f.dataset.efilter); return; }
  if (t.closest('[data-eretry]')) { for (const st of Object.values(E.src)) { st.done = false; st.fails = 0; } $('#encore .en-stuck')?.remove(); fill(true); return; }
  if (t.closest('[data-ego]')) { t.closest('.en-break')?.remove(); E.nextBreak = E.used + Math.max(15, E.brk) * 60; return; }
  if (t.closest('[data-edone]')) { A.home(); return; }
  if (t.closest('[data-eclear]')) { $('#enQ').value = ''; leaveSearch(); return; }
  if (t.closest('[data-eask]')) { A.chorus(E.q); return; }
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
    { label: 'Why this card?', icon: 'sparkle', on: () => why(it) },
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
  if (!on) { for (const pool of [E.pool, E.feed?.pool]) for (const [id, x] of pool || []) if (x.src === k) pool.delete(id); if (E.filter === k) E.filter = ''; }
  E.dirty = true;
  save();
  const c = $('#encore .en-chips');
  if (c) c.innerHTML = chips();
  start();
}

/* ---------- searching ---------- */

// The same sites, asked about your words. The feed waits, just as it was.
function search(raw) {
  const q = String(raw || '').replace(/\s+/g, ' ').trim().slice(0, 100);
  if (!q) return leaveSearch();
  if (!E.q) E.feed = { pool: E.pool, src: E.src, filter: E.filter };
  E.q = q;
  E.qw = qwords(q);
  E.pool = new Map();
  E.src = {};
  E.filter = '';
  E.qlearn = true;
  once.clear();
  for (const t of topicsOf(q)) nudge('t:' + t, 0.2); // searching for it says you like it, a little
  paintTop();
  start();
}
function leaveSearch() {
  const x = $('#encore .en-x');
  if (!E.q) { if (x) x.hidden = true; return; }
  E.q = '';
  E.qw = [];
  ({ pool: E.pool, src: E.src, filter: E.filter } = E.feed || { pool: new Map(), src: {}, filter: '' });
  E.feed = null;
  paintTop();
  start();
}
function paintTop() {
  const c = $('#encore .en-chips'), f = $('#enFor'), x = $('#encore .en-x'), q = $('#enQ');
  if (c) c.innerHTML = chips();
  if (q && E.q) q.value = E.q;
  if (x) x.hidden = !E.q;
  if (f) {
    f.hidden = !E.q;
    f.innerHTML = E.q ? `<span>Results for <b>“${esc(E.q)}”</b></span><button type="button" class="link" data-eclear>${icon('back')}Back to For you</button>` : '';
  }
}

const STOP = new Set('a an the of and or in on at to for from with by about is are was were be what which who whom how why when where do does did i me my you your it its this that these those some any'.split(' '));
const wordsOf = t => String(t || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').match(/[\p{L}\p{N}]+/gu) || [];
const root = w => w.length > 4 ? w.replace(/(ies|es|s)$/, '') : w.length > 3 ? w.replace(/s$/, '') : w;
const qwords = q => { const w = wordsOf(q).filter(x => !STOP.has(x)); return (w.length ? w : wordsOf(q)).map(root).slice(0, 8); };
// How well a card matches your words: the title counts most (all the more if it
// is just your words), then the text, then how high the site itself ranked it. From 0 to 1.
function relevance(it, qw) {
  if (!qw.length) return 0;
  const cover = t => {
    const ws = wordsOf(t).map(root);
    return qw.filter(w => ws.some(x => x === w || (w.length >= 4 && x.startsWith(w)))).length / qw.length;
  };
  const title = Math.max(cover(`${it.title || ''} ${it.sub || ''}`), it.tagged ? 0.6 : 0);
  const text = Math.max(cover(it.text || ''), it.tagged ? 1 : 0);
  // The title is just your words ("Dog" for "dogs"): the thing itself, so it comes first.
  const exact = it.title && wordsOf(it.title).map(root).join(' ') === qw.join(' ') ? 0.2 : 0;
  return Math.min(1, 0.45 * title + exact + 0.2 * text + 0.15 / (1 + (it.rank || 0) / 8));
}

/* ---------- why: one card, and the whole thing ---------- */

const FEAT = {
  s: { wiki: 'Wikipedia', news: 'News links', social: 'Mastodon posts', tech: 'Hacker News', nature: 'Wildlife photos' },
  k: { tfa: 'Featured articles', potd: 'Pictures of the day', onthisday: 'On this day', article: 'Wikipedia articles', link: 'Shared links', post: 'Popular posts', story: 'Tech stories', photo: 'Wildlife' },
  t: { tech: 'Technology', film: 'Film and TV', sports: 'Sport' },
};
const featName = f => { const [t, k] = [f.slice(0, 1), f.slice(2)]; return FEAT[t]?.[k] || k.replace(/^./, c => c.toUpperCase()); };
const pts = n => `${n >= 0 ? '+' : '−'}${Math.abs(n).toFixed(2)}`;

function why(it) {
  const p = it.pick || { ...parts(it), adj: 0 };
  const rows = [];
  if (p.rel) rows.push(['search', `It matches “${it.q}”`, p.rel]);
  rows.push(['bolt', p.pop >= 0.6 ? 'Very popular' : p.pop >= 0.3 ? 'Popular' : 'Not many people have seen it yet', p.pop, it.meta || '']);
  for (const [f, w] of p.taste) {
    if (Math.abs(w) < 0.04) continue;
    rows.push([w > 0 ? 'heart' : 'eyeOff', `${w > 0 ? 'You like' : 'You often skip'} ${featName(f)}`, w, 'From what you’ve liked, opened, sent and stopped on']);
  }
  if (p.img) rows.push(['image', 'It has a picture', p.img]);
  if (p.seen) rows.push(['clock', 'You’ve seen it before', p.seen]);
  if (p.adj) rows.push(['infinity', p.adj > 0 ? 'Something different from the last few cards' : 'Like the last few cards, so a little lower', p.adj]);
  if (p.rnd) rows.push(['sparkle', 'A little chance, so Encore isn’t always the same', p.rnd]);
  const el = sheet(`<h2>Why this card?</h2>
    <p class="sub">Encore gives every card points and shows the one with the most next. This one had ${(p.total + (p.adj || 0)).toFixed(2)}:</p>
    <ul class="en-whys">${rows.map(([i, t, n, small]) => `<li>${icon(i)}<span>${esc(t)}${small ? `<small>${esc(small)}</small>` : ''}</span><b class="${n < 0 ? 'neg' : ''}">${pts(n)}</b></li>`).join('')}</ul>
    <p class="fine">${icon('lock')}All of this is worked out on this device.</p>
    <div class="actions"><button type="button" class="btn" data-ehow>How Encore works</button><button type="button" class="btn primary" data-close>Done</button></div>`, { cls: 'enwhy' });
  el.querySelector('[data-ehow]').addEventListener('click', () => how());
}

// The rules, in full, and what Encore has learned about you.
export function how() {
  const learned = Object.entries(E.taste).filter(([, w]) => Math.abs(w) >= 0.1).sort((a, b) => b[1] - a[1]);
  const likes = learned.filter(x => x[1] > 0).slice(0, 6), less = learned.filter(x => x[1] < 0).slice(-4).reverse();
  const bar = ([f, w]) => `<li><span>${esc(featName(f))}</span><i class="${w < 0 ? 'neg' : ''}"><i style="width:${Math.round(Math.abs(w) / 3 * 100)}%"></i></i><b>${w > 0 ? '+' : '−'}${Math.abs(w).toFixed(1)}</b></li>`;
  const el = sheet(`<h2>${icon('sparkle')}How Encore picks what you see</h2>
    <ol class="ch-how en-how">
      <li><b>Where the cards come from.</b> Wikipedia (what most people are reading, the featured article, the picture of the day, and on this day), Mastodon (the links and posts people share most), Hacker News (top stories) and iNaturalist (the most-liked wildlife photos of the last two months). Encore loads them straight from those sites.</li>
      <li><b>Every card gets points.</b> Up to 0.8 for how popular it is, compared with what’s a lot on that site. For what you like: the site, the kind of card and up to three topics (space, music, food…) each add what Encore has learned about them × 0.45. A picture adds 0.25. Having seen it already takes away 1.2. And a little chance, up to 0.45, so it isn’t always the same.</li>
      <li><b>Then some variety.</b> The card with the most points comes next, but it loses 0.3 for each of the last three cards from the same site, and 0.2 if the last card was the same kind. A site not shown in the last six cards gets 0.25 more. And at most two of any four cards in a row come from one site, while others have cards.</li>
      <li><b>What teaches it.</b> Like: +1 (unlike: −1), and up to two cards like it come straight after. Send to a friend: +1.2. Open: +0.6. Tap the text to read it all: +0.3. Stop on a card for 2.5 seconds or more: up to +0.36, more the longer you stay. Scroll past in under 0.8 seconds: −0.04. Show less like this: −1.5. Searching for something: +0.2 for its topics, and +0.1 for each topic that at least two of the first six results share. Each lesson counts for the card’s site, kind and topics, older lessons fade a little each time it learns, and nothing goes past −3 or +3.</li>
      <li><b>Searching.</b> Your words go to Wikipedia, Hacker News and iNaturalist, and to Mastodon as a hashtag. Each result gets up to 1.6 more points for how well it matches: your words in the title count most (a title that is just your words, most of all), then in the text, then how high the site ranked it.</li>
      <li><b>Kept out.</b> Adult and violent things, posts marked sensitive, posts in other languages, and posts from bots.</li>
      <li><b>Breaks.</b> After an hour (you can change it, or turn it off) Encore suggests a break. Come back after 30 minutes and it starts fresh.</li>
      <li><b>What it keeps, on this device only.</b> The numbers it has learned, the last 1,500 cards you’ve seen and 500 you’ve liked, which sites are off, and the reminder. “Forget what Encore learned” clears it.</li>
    </ol>
    <h3 class="en-lh">What Encore has learned about you</h3>
    ${likes.length || less.length ? `${likes.length ? `<p class="en-lsub">More of</p><ul class="en-learn">${likes.map(bar).join('')}</ul>` : ''}${less.length ? `<p class="en-lsub">Less of</p><ul class="en-learn">${less.map(bar).join('')}</ul>` : ''}`
      : '<p class="fine">Nothing yet. Like, open or stop on a few cards and it will show here.</p>'}
    <div class="actions"><button type="button" class="btn primary" data-close>Done</button></div>`, { cls: 'enhow chhow' });
  return el;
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
      <h2>You’ve been on Encore for ${span}</h2>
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
    <button type="button" class="btn" id="enHow">${icon('sparkle')}How Encore picks what you see</button>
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
  el.querySelector('#enHow').addEventListener('click', () => how());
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
// A card's own topic first, then what its words are about: three at most, each once.
const withTopic = (t, text) => [...new Set([t, ...topicsOf(text)])].slice(0, 3);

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
      url: safeUrl(im.file_page || ''), metaIcon: 'image', topics: withTopic('art', im.description?.text), pop: 4e5,
      credit: im.license?.type ? { by: strip(im.artist?.text || im.credit?.text || '').slice(0, 90), lic: strip(im.license.type).slice(0, 40), licUrl: safeUrl(im.license.url || ''), page: safeUrl(im.file_page || '') } : null,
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
      topics: withTopic('history', ev.text), pop: 6e4,
    });
  }
  return creditPics(out.filter(Boolean));
}

// A news site's own words: only a short bit, to tempt you to read it there.
const short = s => s.length > 160 ? s.slice(0, 160).replace(/\s+\S*$/, '') + '…' : s;

async function newsMore(st) {
  const off = st.cur || 0;
  const r = await getJson(`https://mastodon.social/api/v1/trends/links?limit=20&offset=${off}`);
  st.cur = off + 20;
  if (!Array.isArray(r) || r.length < 20 || st.cur >= 120) st.done = true;
  return (Array.isArray(r) ? r : []).filter(l => langOk(l.language) && l.title).map(l => {
    const shared = (l.history || []).reduce((n, h) => n + (+h.accounts || 0), 0), today = +l.history?.[0]?.accounts || 0;
    const title = strip(l.title);
    return {
      id: 'l:' + l.url, src: 'news', kind: 'link', title, text: short(strip(l.description || '')),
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
  return (Array.isArray(r) ? r : []).filter(okPost).map(postItem).filter(x => x.text || x.img);
}
const okPost = s => s && !s.sensitive && !s.spoiler_text && langOk(s.language) && !s.account?.bot && !s.reblog;
function postItem(s) {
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
}

async function techMore(st) {
  const p = st.cur || 0;
  st.cur = p + 1;
  if (p >= 30) st.done = true;
  const base = 'https://hn.algolia.com/api/v1/search?';
  const r = await getJson(base + (p === 0 ? qs({ tags: 'front_page', hitsPerPage: 30 }) : qs({ tags: 'story', numericFilters: 'points>300', hitsPerPage: 30, page: p - 1 })));
  return (r.hits || []).filter(h => h.title).map(hnItem);
}
function hnItem(h) {
  const item = `https://news.ycombinator.com/item?id=${encodeURIComponent(h.objectID)}`;
  return {
    id: 'hn:' + h.objectID, src: 'tech', kind: 'story', title: strip(h.title), text: h.story_text ? strip(h.story_text).slice(0, 400) : '',
    url: safeUrl(h.url || '') || item, site: host(h.url || '') || 'news.ycombinator.com', pop: h.points || 0,
    meta: `${count(h.points || 0)} points · ${count(h.num_comments || 0)} comments`, metaIcon: 'bolt', topics: withTopic('tech', h.title),
  };
}

async function natureMore(st) {
  const page = (st.cur || 0) + 1;
  st.cur = page;
  if (page > 50) st.done = true;
  const d1 = new Date(Date.now() - 60 * 864e5).toISOString().slice(0, 10);
  const r = await getJson('https://api.inaturalist.org/v1/observations?' + qs({
    photos: true, photo_license: INAT_LICENSES, quality_grade: 'research', order_by: 'votes', order: 'desc', per_page: 20, page, d1, term_id: 17, term_value_id: 18, locale: lang,
  }));
  return (r.results || []).filter(o => o.photos?.length && o.taxon).map(natureItem).filter(x => x.img);
}
const INAT_LICENSES = Object.keys(INAT_OK).join(',');
function natureItem(o) {
  // The first photo whose license allows showing it here; none: no card.
  const ph = o.photos.find(p => INAT_OK[String(p.license_code || '').toLowerCase()]) || { url: '' };
  const dim = ph.original_dimensions, common = o.taxon.preferred_common_name || '';
  const title = (common || o.taxon.name || '').replace(/^./, c => c.toUpperCase());
  const url = safeUrl(o.uri || `https://www.inaturalist.org/observations/${o.id}`);
  const lic = INAT_OK[String(ph.license_code || '').toLowerCase()];
  const by = strip(ph.attribution || '').replace(/\s*\((?:cc[^)]*|public domain)\)\s*$/i, '').replace(/^\(c\)\s*/i, '© ').slice(0, 90) || strip(o.user?.name || '') || o.user?.login || '';
  return {
    id: 'n:' + o.id, src: 'nature', kind: 'photo', title, sub: common ? o.taxon.name : '', text: '',
    img: safeUrl(String(ph.url || '').replace(/\/square\./, '/large.')), w: dim?.width, h: dim?.height, alt: title,
    url, site: strip(o.place_guess || '').slice(0, 60), credit: lic ? { by, ...lic, page: url } : null,
    pop: o.faves_count || 0, meta: o.faves_count ? `${count(o.faves_count)} faves on iNaturalist` : '', metaIcon: 'heart',
    topics: ['nature', ({ Aves: 'birds', Mammalia: 'mammals', Insecta: 'insects', Plantae: 'plants', Reptilia: 'reptiles', Amphibia: 'amphibians', Fungi: 'fungi', Actinopterygii: 'fish', Mollusca: 'sea life', Arachnida: 'spiders' })[o.taxon.iconic_taxon_name] || 'wildlife'],
  };
}

/* ---------- searching each site ---------- */

// Wikipedia's own search, most relevant first, with how many people read each page last week.
async function wikiFind(st, q) {
  const off = st.cur || 0;
  const r = await getJson('https://en.wikipedia.org/w/api.php?' + qs({
    action: 'query', format: 'json', formatversion: 2, origin: '*', generator: 'search', gsrsearch: q, gsrlimit: 20, gsroffset: off, gsrenablerewrites: 1,
    prop: 'extracts|pageimages|description|info|pageviews', exintro: 1, explaintext: 1, exsentences: 4, exlimit: 20, piprop: 'thumbnail|original', pithumbsize: 960, pilimit: 20, inprop: 'url', pvipdays: 7,
  }));
  st.cur = off + 20;
  if (!r?.continue?.gsroffset || st.cur >= 200) st.done = true;
  const pages = (r?.query?.pages || []).filter(p => p && p.ns === 0 && p.extract && !/\b(may|might) (also )?refer to\b/.test(p.extract)).sort((a, b) => (a.index || 0) - (b.index || 0));
  return creditPics(pages.map((p, i) => {
    const th = p.thumbnail, or = p.original, views = Object.values(p.pageviews || {}).reduce((n, v) => n + (+v || 0), 0);
    return {
      id: 'w:' + p.title, src: 'wiki', kind: 'article', label: 'Wikipedia article', title: p.title, sub: p.description || '', text: p.extract,
      img: safeUrl(th?.source || ''), w: or?.width || th?.width, h: or?.height || th?.height, alt: p.title,
      url: safeUrl(p.fullurl || `https://en.wikipedia.org/wiki/${encodeURIComponent(p.title.replace(/ /g, '_'))}`),
      topics: topicsOf(`${p.description || ''} ${p.extract}`), pop: views, rank: off + i,
      meta: views ? `${count(views)} people read this last week` : '', metaIcon: 'bolt',
    };
  }));
}

// Mastodon: the hashtag (“black holes” is #blackholes). Its links are News, the rest Posts;
// both read the same pages of it, fetched once.
const once = new Map();
const fetchOnce = url => { if (!once.has(url)) once.set(url, getJson(url).catch(e => { once.delete(url); throw e; })); return once.get(url); };
async function tagged(st, q) {
  const tag = wordsOf(q).join('').slice(0, 60);
  if (!tag) { st.done = true; return []; }
  const r = await fetchOnce(`https://mastodon.social/api/v1/timelines/tag/${encodeURIComponent(tag)}?` + qs({ limit: 40, ...(st.max ? { max_id: st.max } : {}) }));
  st.cur = (st.cur || 0) + 1;
  if (!Array.isArray(r) || !r.length) { st.done = true; return []; }
  st.max = r.at(-1).id;
  if (r.length < 40 || st.cur >= 5) st.done = true;
  const base = (st.cur - 1) * 40;
  return r.map((x, i) => ({ s: x, rank: base + i }));
}
async function newsFind(st, q) {
  return (await tagged(st, q)).filter(({ s }) => okPost(s) && s.card?.url && s.card?.title).map(({ s, rank }) => {
    const c = s.card, title = strip(c.title), a = s.account || {};
    return {
      id: 'l:' + c.url, src: 'news', kind: 'link', label: 'Shared link', title, text: short(strip(c.description || '')),
      url: safeUrl(c.url), site: strip(c.provider_name || '') || host(c.url), pop: (s.favourites_count || 0) + 2 * (s.reblogs_count || 0),
      meta: `Shared on Mastodon by ${strip(a.display_name || '') || a.username || 'someone'} · ${count(s.favourites_count || 0)} likes · ${count(s.reblogs_count || 0)} boosts`, metaIcon: 'bolt',
      topics: topicsOf(`${title} ${c.description || ''}`), tagged: true, rank,
    };
  });
}
async function socialFind(st, q) {
  return (await tagged(st, q)).filter(({ s }) => okPost(s) && !(s.card?.url && s.card?.title)).map(({ s, rank }) => ({ ...postItem(s), tagged: true, rank })).filter(x => x.text || x.img);
}

// Hacker News: stories that match, as Hacker News's search ranks them.
async function techFind(st, q) {
  const p = st.cur || 0;
  st.cur = p + 1;
  const r = await getJson('https://hn.algolia.com/api/v1/search?' + qs({ query: q, tags: 'story', hitsPerPage: 20, page: p }));
  if (!r.hits?.length || st.cur >= Math.min(r.nbPages || 1, 10)) st.done = true;
  return (r.hits || []).filter(h => h.title).map((h, i) => ({ ...hnItem(h), label: 'Hacker News story', rank: p * 20 + i }));
}

// iNaturalist: the animal or plant your words name, then its most-liked photos.
async function natureFind(st, q) {
  if (st.taxon === undefined) {
    const t = await getJson('https://api.inaturalist.org/v1/taxa/autocomplete?' + qs({ q, per_page: 5, locale: lang, is_active: true }));
    const qw = qwords(q);
    const named = x => { const ws = wordsOf(`${x.matched_term || ''} ${x.preferred_common_name || ''} ${x.name || ''}`).map(root); return qw.every(w => ws.some(y => y === w || (w.length >= 4 && y.startsWith(w)))); };
    st.taxon = (t.results || []).find(x => x && x.observations_count > 0 && qw.length && named(x))?.id || 0;
  }
  if (!st.taxon) { st.done = true; return []; }
  const page = (st.cur || 0) + 1;
  st.cur = page;
  const r = await getJson('https://api.inaturalist.org/v1/observations?' + qs({ taxon_id: st.taxon, photos: true, photo_license: INAT_LICENSES, quality_grade: 'research', order_by: 'votes', order: 'desc', per_page: 20, page, term_id: 17, term_value_id: 18, locale: lang }));
  if (!r.results?.length || page >= 10 || page * 20 >= (r.total_results || 0)) st.done = true;
  return (r.results || []).filter(o => o.photos?.length && o.taxon).map((o, i) => ({ ...natureItem(o), label: 'Wildlife photo', rank: (page - 1) * 20 + i })).filter(x => x.img);
}
