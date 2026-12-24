// The Posts screen: the feed, each post's card, writing a post, and the
// preview on the home screen. What posts are and how they travel: js/posts.js.

import { $, $$, esc, icon, avatar, markup, ago, toast, sheet, closeSheet, menu } from './ui.js';
import * as posts from './posts.js';
import * as streak from './streak.js';

let A = null; // what the app lends this screen (see app.js)
const W = { list: null, shown: 0, pending: 0, ai: 0, open: new Set(), more: new Set(), draft: '' };
const urls = new Map(), loading = new Set(); // photo id -> object URL
let io = null, more = null, ticks = 0;
const vis = new Map(); // post id -> since when it has been on screen

export function init(hooks) {
  A = hooks;
  const root = $('#posts');
  root.addEventListener('click', onClick);
  root.addEventListener('submit', onSubmit);
  root.addEventListener('input', e => {
    const inp = e.target.closest('.pcin');
    if (inp) inp.parentElement.querySelector('button').hidden = !inp.value.trim();
  });
  io = new IntersectionObserver(onSee, { root, threshold: [0, 0.3, 0.6, 1] });
  more = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) grow(); }, { root, rootMargin: '0px 0px 900px 0px' });
  setInterval(tick, 1000);
  document.addEventListener('visibilitychange', () => (document.hidden ? stopAll() : resume()));
}

/* ---------- the page ---------- */

const steps = () => `<ol class="steps3">
    <li><b>Tap New post</b></li>
    <li><b>Write something or add a photo</b></li>
    <li><b>Tap Post</b></li>
  </ol>`;
// How far a post goes: 1 step (only your friends), 2 (and their friends), and
// on, up to 7 steps away. Next to a name it's a small icon (words don't fit on phones).
export const reachIcon = n => (n === 1 ? 'user' : n === 2 ? 'users' : 'globe');
export const reachName = n => (n === 1 ? 'only your friends' : n === 2 ? 'friends of friends' : n === posts.REACH ? 'as far as posts go' : `up to ${n} steps away`);
export const reachLine = n => (n === 1 ? 'Only your friends can see this post.'
  : n === 2 ? 'Your friends and their friends can see this post.'
  : `Your friends pass it on to their friends, and they to theirs, up to ${n} steps away from you${n === posts.REACH ? ': as far as a post goes' : ''}.`);
const audIcon = p => {
  const r = posts.reach(p), t = r === 1 ? 'Only friends can see it' : r === 2 ? 'Friends of friends can see it' : `People up to ${r} steps away can see it`;
  return `<span class="paud" role="img" aria-label="${t}" title="${t}">${icon(reachIcon(r))}</span>`;
};
const whoSees = 'You choose how far each post goes: 1 step is only your friends, 2 is their friends too, and so on, up to 7 steps away.';
// How far a new post goes: as far as the last one, 7 steps if you never chose.
const audPref = () => posts.stepsOf(A.pref('postAud'));

// Opens the page, or starts it over: the feed in a new order, from the top.
// o.first: a post to put first (yours, just posted). o.keep: stay where you were.
export function show(o = {}) {
  const root = $('#posts'), y = root.scrollTop, had = W.shown;
  stopAll();
  io.disconnect();
  const f = posts.feed();
  let list = [...f.top, ...(f.top.length && f.earlier.length ? ['|'] : []), ...f.earlier];
  if (o.first) list = [o.first, ...list.filter(x => x !== o.first)];
  Object.assign(W, { list, shown: 0, pending: 0, ai: f.ai });
  const tip = !A.pref('postTip');
  root.innerHTML = `<div class="posts-in">
    <button type="button" class="pnew" data-pnew>${avatar(A.meC(), 38)}<span>What’s new, ${esc(A.first())}?</span><span class="pnew-i">${icon('image')}</span></button>
    ${streak.bar()}
    ${tip && list.length ? `<section class="howto"><div><b>How to post</b>${steps()}<p>${esc(whoSees)}</p></div><button type="button" class="ib sm" data-ptip aria-label="Got it, hide these steps">${icon('x')}</button></section>` : ''}
    <button type="button" class="ppill" id="ppill" data-prefresh hidden></button>
    <div class="pl" id="pl">${list.length ? '' : empty()}</div>
    <div class="pend" id="pend"></div>
  </div>`;
  grow(o.keep ? Math.max(12, had) : 12);
  root.scrollTop = o.keep ? y : 0;
  if (o.focus) requestAnimationFrame(() => $(`#posts .post[data-post="${o.focus}"]`)?.scrollIntoView({ block: 'start' }));
}

function empty() {
  if (!A.hasFriends()) return `<div class="pempty"><h2>Posts from your friends show up here</h2>
    <p>What you post goes to your friends, and from them on to their friends. Add a friend to get started.</p>
    <button type="button" class="btn primary" data-act="add">${icon('userPlus')}Add a friend</button></div>`;
  return `<div class="pempty"><h2>No posts yet</h2><p>Be the first! It takes three taps:</p>${steps()}
    <p class="fine">${esc(whoSees)}</p>
    <button type="button" class="btn primary" data-pnew>${icon('plus')}New post</button></div>`;
}

// The next few cards, as you scroll.
function grow(n = 10) {
  const pl = $('#pl');
  if (!pl || !W.list) return;
  const end = Math.min(W.list.length, W.shown + n), html = [];
  for (; W.shown < end; W.shown++) {
    const id = W.list[W.shown];
    if (id === '|') { html.push(`<div class="pdiv"><span>${icon('check')}You’re all caught up</span><small>Earlier posts</small></div>`); continue; }
    const rec = posts.get(id);
    if (rec && posts.visible(id)) html.push(card(rec));
  }
  pl.insertAdjacentHTML('beforeend', html.join(''));
  for (const el of pl.querySelectorAll('.post:not([data-w])')) { el.dataset.w = '1'; io.observe(el); }
  more.disconnect();
  const pend = $('#pend');
  if (W.shown < W.list.length) { pend.innerHTML = ''; more.observe(pend); }
  else pend.innerHTML = (W.ai ? `<p class="fine">${icon('sparkle')}${W.ai} post${W.ai > 1 ? 's' : ''} made with AI ${W.ai > 1 ? 'are' : 'is'} hidden. <button type="button" class="link" data-pai>Change</button></p>` : '')
    + (W.list.length ? `<div class="pinv">${icon('userPlus')}<span><b>That’s everything for now</b><small>Invite friends to see more posts here.</small></span><button type="button" class="btn sm primary" data-act="invite">Invite</button></div>` : '');
}

/* ---------- a post ---------- */

function card(rec) {
  const p = rec.p, mine = p.by === A.me(), w = A.who(p.by, p.name, p.color);
  const via = !mine && !w.friend ? posts.via(rec) : '', far = via ? posts.steps(rec) : 0;
  const long = p.text.length > 360 || (p.text.match(/\n/g) || []).length > 6, clip = long && !W.more.has(p.id);
  return `<article class="post" data-post="${p.id}">
    <header class="ph">
      ${avatar(w.c, 42)}
      <div class="pwho"><b>${esc(w.name)}</b>
        <small>${via ? (far > 2 ? `${far} steps away, via ${esc(A.who(via).first)} · ` : `Friend of ${esc(A.who(via).first)} · `) : ''}<time data-at="${p.at}">${esc(ago(p.at))}</time> · ${audIcon(p)}</small></div>
      ${p.ai ? `<span class="aitag" title="Made with AI">${icon('sparkle')}AI</span>` : ''}
      <button type="button" class="ib sm" data-pm="${p.id}" aria-label="More for this post">${icon('more')}</button>
    </header>
    ${p.text ? `<div class="ptext${clip ? ' clip' : ''}">${markup(p.text)}</div>${clip ? `<button type="button" class="link pmore" data-pmore="${p.id}">See more</button>` : ''}` : ''}
    ${p.pics.length ? `<div class="ppics n${p.pics.length}">${pics(rec)}</div>` : ''}
    <div class="pfoot">${foot(rec)}</div>
    <form class="pcbox" data-pc="${p.id}" autocomplete="off">
      ${avatar(A.meC(), 30)}
      <input class="input pcin" maxlength="${posts.LIMITS.comment}" placeholder="Write a comment…" aria-label="Write a comment" enterkeyhint="send">
      <button class="ib sm go" aria-label="Send comment" hidden>${icon('send')}</button>
    </form>
  </article>`;
}

function pics(rec) {
  const list = rec.p.pics, n = list.length;
  return list.map((x, i) => {
    const url = picUrl(rec, x), vid = posts.isVideo(x.type);
    const ar = n === 1 && x.w && x.h ? ` style="aspect-ratio:${Math.min(1.9, Math.max(vid ? 0.56 : 0.62, x.w / x.h)).toFixed(3)}"` : '';
    return `<button type="button" class="ppic${vid ? ' vid' : ''}" data-pic="${rec.p.id}" data-i="${i}" data-fid="${x.id}"${ar} aria-label="${vid ? 'Video' : 'Photo'} ${i + 1} of ${n}">${url ? media(x, url) : `<span class="ppend">${icon(vid ? 'video' : 'image')}</span>`}</button>`;
  }).join('');
}

// A photo, or a video: in the feed it plays without sound, over and over (tap
// it for the sound); as a small picture it shows its first moment.
function media(x, url, small = false) {
  if (!posts.isVideo(x.type)) return `<img src="${url}" alt="" decoding="async">`;
  return small ? `<video src="${url}#t=0.1" muted playsinline preload="metadata"></video><span class="pvid sm">${icon('play')}</span>`
    : `<video src="${url}" muted loop playsinline autoplay preload="metadata"></video><span class="pvid">${icon('play')}</span>`;
}

function picUrl(rec, x) {
  const u = urls.get(x.id);
  if (u || !rec.pics[x.id] || loading.has(x.id)) return u || '';
  loading.add(x.id);
  posts.photo(rec, x).then(b => {
    if (!b) return;
    const url = URL.createObjectURL(b);
    urls.set(x.id, url);
    for (const el of $$(`[data-fid="${x.id}"]`)) el.innerHTML = media(x, url, el.matches('.hp-thumb, .pcard-pic'));
  }).catch(() => {}).finally(() => loading.delete(x.id));
  return '';
}
export function unpic(fid) {
  const u = urls.get(fid);
  if (u) URL.revokeObjectURL(u);
  urls.delete(fid);
}

function likedBy(v) {
  const others = v.likers.filter(a => a.by !== A.me()), n = others.length;
  if (v.liked) return !n ? 'Liked by you' : n === 1 ? `Liked by you and ${A.who(others[0].by, others[0].name).first}` : `Liked by you and ${n} others`;
  const top = others.find(a => A.isFriend(a.by)) || others[0];
  const name = A.who(top.by, top.name).first;
  return n === 1 ? `Liked by ${name}` : `Liked by ${name} and ${n - 1} other${n > 2 ? 's' : ''}`;
}

function foot(rec) {
  const v = posts.view(rec), id = rec.p.id, n = posts.news(rec);
  const list = W.open.has(id) ? v.comments : v.comments.slice(-2);
  return `${v.likes || n ? `<div class="pstat">${v.likes ? `<button type="button" class="link plikers" data-plikers="${id}">${esc(likedBy(v))}</button>` : ''}<span class="grow"></span>${n ? `<span class="pnews">${n} new</span>` : ''}</div>` : ''}
    <div class="pbar">
      <button type="button" class="pbtn like${v.liked ? ' on' : ''}" data-plike="${id}" aria-pressed="${v.liked}">${icon(v.liked ? 'heartFill' : 'heart')}<span>${v.likes || 'Like'}</span></button>
      <button type="button" class="pbtn" data-pcom="${id}">${icon('chat')}<span>${v.comments.length || 'Comment'}</span></button>
      ${A.hasFriends() ? `<button type="button" class="pbtn send" data-psend="${id}">${icon('send')}<span>Send</span></button>` : ''}
    </div>
    ${v.comments.length > list.length ? `<button type="button" class="link pall" data-pall="${id}">View all ${v.comments.length} comments</button>` : ''}
    ${list.length ? `<ul class="pcoms">${list.map(c => comment(rec, c)).join('')}</ul>` : ''}`;
}

function comment(rec, c) {
  const w = A.who(c.by, c.name), mine = c.by === A.me(), close = mine || w.friend;
  return `<li><b class="${close ? '' : 'fof'}"${close ? '' : ' title="Not your friend yet"'}>${esc(w.name)}</b> <span class="ct">${markup(c.text)}</span>
    <small><time data-at="${c.at}">${esc(ago(c.at))}</time>${mine || rec.p.by === A.me() ? ` · <button type="button" class="link" data-pcdel="${rec.p.id}" data-c="${c.id}">Delete</button>` : ''}</small></li>`;
}

/* ---------- what you do on the page ---------- */

function onClick(e) {
  const el = e.target.closest('button');
  if (!el) return;
  const d = el.dataset;
  if ('pnew' in d) return compose();
  if ('pstreak' in d) return streak.open();
  if ('prefresh' in d) return show();
  if ('ptip' in d) { A.setPref('postTip', true); el.closest('.howto')?.remove(); return; }
  if ('pai' in d) return A.settings();
  if (d.pm) return postMenu(d.pm, el);
  if (d.plike) {
    const rec = posts.get(d.plike);
    if (rec && !posts.view(rec).liked) { el.classList.add('pop'); navigator.vibrate?.(6); }
    return posts.like(d.plike);
  }
  if (d.pcom) {
    const inp = el.closest('.post')?.querySelector('.pcin');
    inp?.focus();
    inp?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    return;
  }
  if (d.plikers) return likers(d.plikers);
  if (d.psend) return sendSheet(d.psend);
  if (d.pall) { W.open.add(d.pall); return update(d.pall); }
  if (d.pmore) {
    W.more.add(d.pmore);
    posts.learn(d.pmore, 'open');
    el.closest('.post')?.querySelector('.ptext')?.classList.remove('clip');
    el.remove();
    return;
  }
  if (d.pic) return viewer(d.pic, +d.i || 0);
  if (d.pcdel) return A.confirm('Delete this comment?', 'It goes from everyone’s copy of the post.', 'Delete', () => posts.uncomment(d.pcdel, d.c));
}

function onSubmit(e) {
  const f = e.target.closest('form[data-pc]');
  if (!f) return;
  e.preventDefault();
  const inp = f.querySelector('.pcin'), text = inp.value.trim();
  if (!text) return;
  // A comment uses its words, like a message: otherwise comments under a
  // friend's post would be a way to chat with no limit.
  const need = A.cost(text);
  if (!A.canSend(need)) return A.noWords(need, { comment: true });
  inp.value = '';
  f.querySelector('button').hidden = true;
  posts.comment(f.dataset.pc, text);
  A.spend(need);
}

function postMenu(id, anchor) {
  const rec = posts.get(id);
  if (!rec) return;
  const by = rec.p.by, w = A.who(by, rec.p.name);
  if (by === A.me()) {
    return menu(anchor, [{
      label: 'Delete post', icon: 'trash', danger: true,
      on: () => A.confirm('Delete this post?', 'It goes from your friends’ feeds too, as soon as their devices hear about it. The words and call time it gave you go too, and messages wait until you post again.', 'Delete', () => { posts.remove(id); A.deleted(id); }),
    }], { align: 'right' });
  }
  menu(anchor, [
    w.friend && { label: `Message ${w.first}`, icon: 'chat', on: () => A.openChat(by) },
    { label: 'Hide this post', icon: 'eyeOff', on: () => { posts.hide(id); toast('Post hidden', { action: 'Undo', onAction: () => { posts.hide(id, false); show({ keep: true }); } }); } },
    { label: `Hide posts from ${w.first}`, icon: 'bellOff', on: () => { posts.mute(by); toast(`You won’t see posts from ${w.first}`, { action: 'Undo', onAction: () => { posts.mute(by, false); show({ keep: true }); } }); } },
  ], { align: 'right' });
}

function likers(id) {
  const rec = posts.get(id);
  if (!rec) return;
  const v = posts.view(rec);
  sheet(`<h2>Liked by</h2><div class="plikes">${v.likers.map(a => {
    const w = A.who(a.by, a.name);
    return `<div class="pick">${avatar(w.c, 38)}<span class="tx"><b>${esc(w.name)}</b><small>${a.by === A.me() ? 'You' : w.friend ? 'Your friend' : 'Not your friend yet'}</small></span></div>`;
  }).join('')}</div><div class="actions"><button class="btn" data-close>Close</button></div>`, { cls: 'likers' });
}

// Send a post to friends: it arrives in your chat with each of them.
function sendSheet(id) {
  const rec = posts.get(id);
  if (!rec) return;
  const all = A.friendList(), can = all.filter(f => posts.canSend(id, f.id)), pick = new Set();
  const el = sheet(`<h2>Send to a friend</h2>
    ${can.length ? `<p class="sub">It goes to your chat with them, and they can open the post.</p>
      <div class="sendto">${can.map(f => `<button type="button" class="sto" data-sto="${f.id}" aria-pressed="false">${f.av}<span class="nm">${esc(f.name)}</span><span class="ck">${icon('check')}</span></button>`).join('')}</div>
      <input class="input" id="psNote" maxlength="500" placeholder="Add a message (if you like)" aria-label="Message" enterkeyhint="send">
      <div class="actions"><button type="button" class="btn" data-close>Cancel</button><button type="button" class="btn primary" id="psGo" disabled>${icon('send')}<span>Send</span></button></div>`
    : `<p>${!all.length ? 'Add a friend first, then you can send them posts.' : all.every(f => f.id === rec.p.by) ? 'Add another friend, then you can send them posts.' : rec.p.aud === 'friends' ? `${esc(A.who(rec.p.by, rec.p.name).first)} shares this post only with their own friends, so it can’t be sent on.`
      : `This post has gone as far as ${esc(A.who(rec.p.by, rec.p.name).first)} chose (${posts.reach(rec.p) === 2 ? 'friends of friends' : `${posts.reach(rec.p)} steps`}), so it can’t be sent on.`}</p>
      <div class="actions"><button type="button" class="btn primary" data-close>OK</button></div>`}`, { cls: 'psend' });
  const go = el.querySelector('#psGo');
  const send = () => {
    if (!pick.size) return;
    const note = el.querySelector('#psNote').value.trim();
    // Sending a post is free; a message with it uses its words in each chat.
    const need = note ? A.cost(note) * pick.size : 0;
    if (need && !A.canSend(need)) return A.noWords(need);
    closeSheet();
    A.sharePost([...pick], id, note);
  };
  el.addEventListener('click', e => {
    const b = e.target.closest('[data-sto]');
    if (b) {
      const pid = b.dataset.sto;
      if (pick.has(pid)) pick.delete(pid); else pick.add(pid);
      b.setAttribute('aria-pressed', String(pick.has(pid)));
      go.disabled = !pick.size;
      go.querySelector('span').textContent = pick.size > 1 ? `Send to ${pick.size}` : 'Send';
      return;
    }
    if (e.target.closest('#psGo')) send();
  });
  el.querySelector('#psNote')?.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); send(); } });
}

// A post sent in a chat: a small card that opens it (app.js draws the message around it).
export function chatCard(ref) {
  const rec = posts.get(ref.id), p = rec?.p, w = A.who(ref.by, p?.name || ref.name);
  const x = p?.pics[0], url = x ? picUrl(rec, x) : '';
  const kind = x ? (posts.isVideo(x.type) ? 'video' : 'photo') : p ? 'text' : ref.kind;
  const text = (p ? p.text : ref.snip).replace(/\s+/g, ' ').trim().slice(0, 160);
  const pic = x ? `<span class="pcard-pic" data-fid="${x.id}">${url ? media(x, url, true) : icon(kind === 'video' ? 'video' : 'image')}</span>`
    : kind !== 'text' ? `<span class="pcard-pic">${icon(kind === 'video' ? 'video' : 'image')}</span>` : '';
  return `<button type="button" class="pcard" data-postlink="${esc(ref.id)}" aria-label="Open ${esc(w.name)}’s post">
    <span class="pcard-h">${avatar(w.c, 28)}<b>${esc(w.name)}</b><small>${icon('posts')}Post</small></span>
    ${pic}${text ? `<span class="pcard-t">${esc(text)}</span>` : ''}
    <span class="pcard-go">Open post${icon('fwd')}</span>
  </button>`;
}

function viewer(id, i) {
  const rec = posts.get(id);
  if (!rec) return;
  posts.learn(id, 'open');
  const list = rec.p.pics, n = list.length;
  const el = sheet(`<div id="pvBox" class="pv-box"></div>
    <div class="rowx">${n > 1 ? `<button class="btn" data-v="-1" aria-label="Previous photo">${icon('back')}</button><span class="grow name" id="pvN"></span><button class="btn" data-v="1" aria-label="Next photo">${icon('fwd')}</button>` : '<span class="grow"></span>'}<button class="btn" data-close>Close</button></div>`, { cls: 'viewer', label: 'Photos' });
  const go = async k => {
    i = (k + n) % n;
    const x = list[i], at = i;
    const nEl = el.querySelector('#pvN');
    if (nEl) nEl.textContent = `${i + 1} of ${n}`;
    let url = urls.get(x.id);
    if (!url) {
      const b = await posts.photo(rec, x);
      if (b && !urls.get(x.id)) urls.set(x.id, URL.createObjectURL(b));
      url = urls.get(x.id);
    }
    if (at !== i) return;
    el.querySelector('#pvBox').innerHTML = !url ? '' : posts.isVideo(x.type)
      ? `<video src="${url}" controls autoplay playsinline loop aria-label="Video"></video>` : `<img alt="" src="${url}">`;
  };
  el.addEventListener('click', e => { const v = e.target.closest('[data-v]')?.dataset.v; if (v) go(i + +v); });
  el.addEventListener('keydown', e => { if (e.key === 'ArrowRight') go(i + 1); else if (e.key === 'ArrowLeft') go(i - 1); });
  go(i);
}

/* ---------- keeping the page current ---------- */

function update(id) {
  const el = $(`#posts .post[data-post="${id}"]`);
  if (!el) return;
  const rec = posts.get(id);
  if (!rec || !posts.visible(id)) return away(el);
  el.querySelector('.pfoot').innerHTML = foot(rec);
}
function away(el) {
  io.unobserve(el);
  vis.delete(el.dataset.post);
  el.classList.add('out');
  setTimeout(() => el.remove(), 200);
}

// What changed (from js/posts.js): new posts, likes and comments, a photo
// arriving, posts hidden or gone.
export function changed(what, ids = [], extra) {
  if (what === 'pic') {
    for (const id of ids) { const rec = posts.get(id), x = rec?.p.pics.find(q => q.id === extra); if (x) picUrl(rec, x); }
    return;
  }
  if (!A.showing()) return;
  if (what === 'acts') ids.forEach(update);
  else if (what === 'hide' || what === 'mute' || what === 'tidy') { for (const el of $$('#posts .post')) if (!posts.visible(el.dataset.post)) away(el); }
  else if (what === 'new') {
    if (extra === 'mine') return show({ first: ids[0] });
    const fresh = ids.filter(id => posts.visible(id) && !W.list?.includes(id));
    if (!fresh.length) return;
    const root = $('#posts');
    if (!W.list?.length || (root.scrollTop < 40 && !root.contains(document.activeElement))) return show();
    W.pending += fresh.length;
    const b = $('#ppill');
    b.hidden = false;
    b.innerHTML = `${icon('down', 'up')}${W.pending} new post${W.pending > 1 ? 's' : ''}`;
  }
}

/* ---------- what you look at ---------- */

// A post counts as seen after a second on screen; a few seconds, or a long
// look, teaches the feed what you like.
function onSee(entries) {
  const t = performance.now();
  for (const e of entries) {
    const id = e.target.dataset.post, rb = e.rootBounds;
    const on = e.isIntersecting && !document.hidden && (e.intersectionRatio >= 0.6 || (!!rb && e.intersectionRect.height >= rb.height * 0.5));
    if (on && !vis.has(id)) vis.set(id, t);
    else if (!on && vis.has(id)) { leave(id, t - vis.get(id)); vis.delete(id); }
  }
}
function leave(id, ms) {
  if (ms >= 10000) posts.learn(id, 'long');
  else if (ms >= 2500) posts.learn(id, 'dwell');
}
function stopAll() {
  const t = performance.now();
  for (const [id, since] of vis) leave(id, t - since);
  vis.clear();
}
// Looking again (back in the app, or back on the page): start the clocks again.
function resume() {
  if (!A?.showing()) return;
  io.disconnect();
  for (const el of $$('#posts .post')) io.observe(el);
}
export function hidden() { stopAll(); }
// The streak bar, again (after a post, or when the day changes).
export function streakChanged() { const el = $('#posts .pstreak'); if (el) el.outerHTML = streak.bar(); }
export function shown() { resume(); }

function tick() {
  if (!A?.showing() || document.hidden) return;
  const t = performance.now();
  for (const [id, since] of vis) if (t - since >= 1000) posts.seen(id);
  if (++ticks % 30 === 0) for (const el of $$('#posts time[data-at]')) el.textContent = ago(+el.dataset.at);
}

/* ---------- writing a post ---------- */

const swHtml = (id, label, note) => `<label class="sw"><span>${label}<small>${esc(note)}</small></span><input type="checkbox" id="${id}"><i></i></label>`;

// o.stay: written from a chat or a call, so after posting you stay there.
export function compose(o = {}) {
  const st = { pics: [], aud: audPref(), busy: false, done: false };
  const el = sheet(`
    <div class="pc-h"><h2>New post</h2>${streak.chip()}</div>
    <div class="pc-who">${avatar(A.meC(), 40)}
      <div class="pc-reach"><span class="pc-reach-h" id="pcReachH">How far it goes</span>
        <div class="reach" role="radiogroup" aria-labelledby="pcReachH" data-seg="aud">
          ${Array.from({ length: posts.REACH }, (_, i) => i + 1).map(n => `<button type="button" role="radio" data-v="${n}" aria-checked="${st.aud === n}" tabindex="${st.aud === n ? 0 : -1}" aria-label="${n} ${n === 1 ? 'step' : 'steps'}: ${reachName(n)}">${n}</button>`).join('')}
        </div>
      </div>
    </div>
    <textarea class="input pc-text" id="pcText" maxlength="${posts.LIMITS.text}" rows="4" placeholder="What’s new? Write something, or add a photo." aria-label="Your post">${esc(W.draft)}</textarea>
    <div class="pc-meta" id="pcMeta" hidden><p class="pc-over" id="pcOver" role="status" hidden></p><small id="pcCount" class="pc-count"></small></div>
    <div class="pc-pics" id="pcPics" hidden></div>
    <div class="pc-tools" id="pcTools"><button type="button" class="btn sm" data-x="pic" id="pcAddPics">${icon('image')}Add photos</button><button type="button" class="btn sm" data-x="cam" id="pcCam">${icon('camera')}Camera</button></div>
    ${swHtml('pcAi', `${icon('sparkle')}Made with AI`, 'Turn this on if AI made the pictures or the words.')}
    <p class="note" id="pcAiNote" hidden></p>
    <p class="fine pc-aud" id="pcAud"></p>
    <div class="actions"><button type="button" class="btn" data-close>Cancel</button><button type="button" class="btn primary" data-x="post" id="pcGo" disabled>Post</button></div>
    <input type="file" id="pcFile" accept="image/*" multiple hidden>`,
  { cls: 'compose', onClose: () => { W.draft = st.done ? '' : ta.value; for (const x of st.pics) URL.revokeObjectURL(x.url); } });
  const $in = q => el.querySelector(q), ta = $in('#pcText'), ai = $in('#pcAi');

  // The streak's limits: words and emojis, counted as you write (js/streak.js).
  const lim = () => streak.over(ta.value);
  const meter = (n, most) => `<span class="${most && n > most ? 'bad' : most && n >= most * 0.8 ? 'near' : ''}">${n}${most ? `/${most}` : ''}</span>`;
  const sync = () => {
    const text = ta.value.trim(), o = lim();
    $in('#pcGo').disabled = st.busy || (!text && !st.pics.length) || o.any;
    const left = ta.value.length > posts.LIMITS.text - 200 ? `${posts.LIMITS.text - ta.value.length} left` : '';
    const unit = (n, most, one) => most || n !== 1 ? one + 's' : one; // "1/50 words", but "1 word" with no limit
    const count = text ? `${meter(o.w, o.lv.words)} ${unit(o.w, o.lv.words, 'word')} · ${meter(o.e, o.lv.emojis)} ${unit(o.e, o.lv.emojis, 'emoji')}${left ? ` · ${left}` : ''}` : '';
    $in('#pcCount').innerHTML = count;
    $in('#pcMeta').hidden = !count && !o.any;
    $in('#pcOver').hidden = !o.any;
    $in('#pcOver').textContent = streak.fix(o);
    // Going over a limit: a friendly pop-up, once each time.
    if (o.oe && !st.oe) streak.limitPop('emojis');
    else if (o.ow && !st.ow) streak.limitPop('words');
    st.oe = o.oe > 0; st.ow = o.ow > 0;
    // With photos in, the + tile adds more.
    $in('#pcAddPics').hidden = st.pics.length > 0;
    $in('#pcCam').hidden = st.pics.length > 0;
    $in('#pcTools').hidden = st.pics.length > 0;
    $in('#pcAud').innerHTML = `${icon(reachIcon(st.aud))}${reachLine(st.aud)}`;
    for (const r of el.querySelectorAll('[data-seg="aud"] button')) {
      const n = +r.dataset.v;
      r.setAttribute('aria-checked', n === st.aud);
      r.tabIndex = n === st.aud ? 0 : -1;
      r.classList.toggle('in', n < st.aud); // the steps it reaches on the way
    }
    const marked = st.pics.find(x => x.ai);
    if (marked) ai.checked = true;
    ai.disabled = !!marked;
    $in('#pcAiNote').hidden = !marked;
    $in('#pcAiNote').textContent = marked ? `This photo says it was made with ${marked.ai}, so the post is marked Made with AI.` : '';
    const box = $in('#pcPics');
    box.hidden = !st.pics.length;
    box.innerHTML = st.pics.map((x, i) => `<div class="pc-pic"><img src="${x.url}" alt=""><button type="button" class="ib sm" data-rm="${i}" aria-label="Remove photo">${icon('x')}</button></div>`).join('')
      + (st.pics.length && st.pics.length < posts.LIMITS.pics ? `<button type="button" class="pc-add" data-x="pic" aria-label="Add another photo">${icon('plus')}</button>` : '');
  };
  const add = async files => {
    for (const f of files) {
      if (st.pics.length >= posts.LIMITS.pics) { toast(`Up to ${posts.LIMITS.pics} photos in a post`); break; }
      if (!/^image\//.test(f.type)) { toast('Posts can have photos and words'); continue; }
      try {
        const x = await posts.prepPic(f);
        st.pics.push({ ...x, url: URL.createObjectURL(x.blob) });
      } catch { toast('That picture couldn’t be opened'); }
      sync();
    }
  };
  ta.addEventListener('input', sync);
  // The arrow keys go along the steps, as in any group of radio buttons.
  $in('[data-seg="aud"]').addEventListener('keydown', e => {
    const d = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, Home: -posts.REACH, End: posts.REACH }[e.key];
    if (!d) return;
    e.preventDefault();
    st.aud = Math.max(1, Math.min(posts.REACH, st.aud + d));
    sync();
    $in(`[data-seg="aud"] [data-v="${st.aud}"]`).focus();
  });
  ta.addEventListener('paste', e => { const f = [...(e.clipboardData?.files || [])]; if (f.length) { e.preventDefault(); add(f); } });
  $in('#pcFile').addEventListener('change', e => { add([...e.target.files]); e.target.value = ''; });
  el.addEventListener('click', async e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.v) { st.aud = +b.dataset.v; return sync(); }
    if (b.dataset.rm) { const [x] = st.pics.splice(+b.dataset.rm, 1); URL.revokeObjectURL(x.url); return sync(); }
    if (b.dataset.x === 'pic') return $in('#pcFile').click();
    if (b.dataset.x === 'cam') { W.draft = ta.value; closeSheet(); return A.camera({ stay: o.stay }); }
    if (b.dataset.x === 'post') {
      if (lim().any) return sync();
      st.busy = true;
      b.textContent = 'Posting…';
      sync();
      try {
        const rec = await posts.create({ text: ta.value.trim(), pics: st.pics, aud: st.aud, ai: ai.checked });
        st.done = true;
        A.setPref('postAud', st.aud);
        A.setPref('postTip', true);
        closeSheet();
        A.posted(rec.p.id, { stay: o.stay });
      } catch (err) {
        console.error(err);
        st.busy = false;
        b.textContent = 'Post';
        sync();
        toast('That didn’t work. Try again?');
      }
    }
  });
  { const o = lim(); st.oe = o.oe > 0; st.ow = o.ow > 0; } // a draft already over: said below it, without a pop-up
  sync();
  setTimeout(() => ta.focus({ preventScroll: true }), 60);
}

/* ---------- on the home screen ---------- */

const mini = rec => {
  const p = rec.p, w = A.who(p.by, p.name, p.color), v = posts.view(rec), x = p.pics[0];
  const url = x ? picUrl(rec, x) : '';
  return `<button type="button" class="hp-post" data-act="posts" data-post="${p.id}">
    ${avatar(w.c, 36)}
    <span class="tx"><span class="hp-who"><b>${esc(w.name)}</b><small>${esc(ago(p.at))}</small>${p.ai ? `<span class="aitag">${icon('sparkle')}AI</span>` : ''}</span>
      <span class="hp-text">${esc(p.text.slice(0, 200) || (p.pics.length > 1 ? `${p.pics.length} photos` : posts.isVideo(x?.type) ? 'A video' : 'A photo'))}</span>
      <span class="hp-stats">${icon('heart')}${v.likes} ${icon('chat')}${v.comments.length}</span></span>
    ${x ? `<span class="hp-thumb" data-fid="${x.id}">${url ? media(x, url, true) : icon(posts.isVideo(x.type) ? 'video' : 'image')}</span>` : ''}
  </button>`;
};

export function homeHtml() {
  const f = posts.feed(), n = posts.unseen(), ids = [...f.top, ...f.earlier].slice(0, 2);
  if (!ids.length && !A.hasFriends()) return '';
  return `<section class="hposts" aria-label="Posts">
    <div class="hp-h"><h2>Posts</h2>${streak.chip()}${n ? `<span class="hp-n">${n} new</span>` : ''}<span class="grow"></span>${ids.length ? `<button type="button" class="link" data-act="posts">See all</button>` : ''}</div>
    ${ids.length ? `<div class="hp-list">${ids.map(id => mini(posts.get(id))).join('')}</div>`
      : `<div class="hp-empty"><p>Share a moment with your friends. It takes three taps:</p>${steps()}</div>`}
    <button type="button" class="btn sm hp-new" data-act="newpost">${icon('plus')}New post</button>
  </section>`;
}
