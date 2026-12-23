// Posts: what friends share, passed from friend to friend.
//
// No server keeps posts. Like messages, they travel from device to device: your
// post goes to your friends, and each friend passes it on to their own friends,
// and they to theirs, up to 7 steps away from you (the default). Or only as far
// as friends of friends (2 steps), or only your friends (1 step): you choose
// for each post. Every device counts the steps: a post comes with the number of
// the step it's on, and a device passes it on only while that's under the
// post's reach. A post is signed with its author's key and names each photo by
// its SHA-256, so nobody along the way can change a word or swap a picture, and
// its reach is signed too, so nobody can send it further than its author chose.
// (Version 17 and older know only friends of friends: they get a 7-step post as
// one that goes 2 steps.) When two friends connect, they compare the posts they
// hold and fill each other's gaps, so a post keeps spreading while its author
// is offline.
//
// Likes and comments are signed too, and go to everyone who holds the post.
// Deleting a post sends a signed note that takes it off every device it reached.
//
// The order of the feed is worked out on this device, and what it learns stays
// here. It learns whose posts you like, comment on, open and stop to read, who
// you chat with, the words and #tags in the posts you care about, and whether
// you go more for photos or for words. New posts come first; friends' likes and
// comments lift a post; no one person fills the feed; posts from further away
// count a little less for each step; and now and then someone who isn't your
// friend gets a turn.

import { db, uid, sign, verify, idFromPub } from './store.js';

const MIN = 6e4, HOUR = 36e5, DAY = 864e5;
const KEEP = 30 * DAY;        // others' posts are kept this long
const KEEP_FOF = 14 * DAY;    // posts by people who aren't your friends, this long
export const REACH = 7;       // the furthest a post goes: 7 steps from its author
const DEAD_KEEP = 45 * DAY;   // what's left of a deleted post, this long
const MAX_POSTS = 1500, PER_DAY = 30, MAX_ACTS = 300, PER_ACTOR = 50;
// What any one friend can fill this device with, in posts and photo bytes: their
// own posts, and (apart) the posts they pass you by people you don't know.
const ROOM = { own: [900, 200 * 1024 * 1024], passed: [300, 100 * 1024 * 1024] };
export const LIMITS = { text: 2000, comment: 500, pics: 4 };
const PIC_MAX = 3 * 1024 * 1024, VID_MAX = 20 * 1024 * 1024;
export const isVideo = type => /^video\//.test(type || '');
// The biggest a photo or video in a post can be.
export const maxPost = type => (isVideo(type) ? VID_MAX : PIC_MAX);
const ID = /^[a-z2-7]{16}$/, PID = /^h[a-z2-7]{25}$/, KEY = /^[A-Za-z0-9_-]{20,200}$/, SHA = /^[A-Za-z0-9_-]{43}$/;
const PIC_TYPE = /^(image\/(jpeg|png|webp|gif)|video\/(mp4|webm|quicktime))$/, COLOR = /^#[0-9a-f]{6}$/i;
const KINDS = ['like', 'unlike', 'c', 'cdel', 'del'];

let H = null; // what the app lends this module (see load)
const P = { v: 1, posts: {}, dead: {}, mute: [], gone: {}, skip: {} };
let T = null; // what the feed has learned
const picOf = new Map(); // photo id -> post id
const busy = new Set(), refused = new Set(); // being checked; failed the check (this session)
let ver = 0; // goes up with every change the feed shows

const now = () => Date.now();
const me = () => H.me();
const changed = (what, ids = [], extra) => { ver++; H.changed?.(what, ids, extra); };

/* ---------- keeping it ---------- */

let saveT = 0, saveAt = 0;
// Soon after a post or a comment; within a few seconds after smaller things.
function save(soon = true) {
  const at = now() + (soon ? 800 : 5000);
  if (saveT && saveAt <= at) return;
  clearTimeout(saveT);
  saveAt = at;
  saveT = setTimeout(flush, at - now());
}
// Now, if anything waits to be written (or always, with force).
export function flush(force) {
  if (!H || (!saveT && !force)) return Promise.resolve();
  clearTimeout(saveT);
  saveT = 0;
  return Promise.all([db.put('kv', P, 'posts'), db.put('kv', T, 'taste')]).catch(e => console.error(e));
}

// hooks: me, pub, name, color, isFriend, blocked, friends, online, send,
// durable, chat (how much you talk to someone, 0..1), pref, changed, heard.
export async function load(hooks) {
  H = hooks;
  const p = await db.get('kv', 'posts'), t = await db.get('kv', 'taste');
  if (p?.v === 1) {
    P.posts = p.posts && typeof p.posts === 'object' ? p.posts : {};
    P.dead = p.dead && typeof p.dead === 'object' ? p.dead : {};
    P.mute = Array.isArray(p.mute) ? p.mute : [];
    P.gone = p.gone && typeof p.gone === 'object' ? p.gone : {};
    P.skip = p.skip && typeof p.skip === 'object' ? p.skip : {};
  }
  T = t?.v === 1 ? t : freshTaste();
  for (const rec of Object.values(P.posts)) for (const x of rec.p.pics) picOf.set(x.id, rec.p.id);
  tidy();
  setInterval(tidy, HOUR);
  // Friends who stay connected compare again now and then.
  setInterval(() => { for (const pid of H.friends()) if (H.online(pid)) connected(pid); }, 10 * MIN);
}

// Old posts go, and so does anything from someone you blocked.
export function tidy() {
  const t = now(), others = [];
  let n = 0;
  for (const [id, d] of Object.entries(P.dead)) if (t - d.at > DEAD_KEEP) { delete P.dead[id]; n++; }
  for (const [id, at] of Object.entries(P.gone)) if (t - at > DEAD_KEEP) delete P.gone[id];
  for (const [id, at] of Object.entries(P.skip)) if (t - at > KEEP) delete P.skip[id];
  for (const rec of Object.values(P.posts)) {
    const p = rec.p;
    if (p.by === me()) continue;
    const age = t - p.at;
    if (H.blocked(p.by) || age > KEEP || (age > KEEP_FOF && !H.isFriend(p.by))) { drop(p.id); n++; } else others.push(rec);
  }
  if (others.length > MAX_POSTS) {
    others.sort((a, b) => a.p.at - b.p.at);
    for (const rec of others.slice(0, others.length - MAX_POSTS)) { drop(rec.p.id); n++; }
  }
  if (n) { save(false); changed('tidy'); }
}

function drop(id) {
  const rec = P.posts[id];
  if (!rec) return;
  delete P.posts[id];
  for (const x of rec.p.pics) {
    picOf.delete(x.id);
    P.gone[x.id] = now();
    db.get('files', x.id).then(f => (f?.post === id ? db.del('files', x.id) : null)).catch(() => {});
    H.unpic?.(x.id);
  }
}

function kill(id, act) {
  const rec = P.posts[id];
  P.dead[id] = { at: now(), act: act || null, by: rec?.p.by || act?.by || '', has: rec ? rec.has.slice() : [] };
  drop(id);
}

/* ---------- what a post and a like or comment look like ---------- */

const b64u = buf => {
  const a = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode(...a.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const sha = async buf => b64u(await crypto.subtle.digest('SHA-256', buf));

// Exactly what the author signs.
const postText = p => JSON.stringify(['harmonie post', 1, p.id, p.by, p.name, p.color, p.at, p.aud, p.ai, p.text,
  p.pics.map(x => [x.id, x.sha, x.size, x.w, x.h, x.type])]);
const actText = a => JSON.stringify(['harmonie act', 1, a.id, a.p, a.by, a.name, a.at, a.k, a.text, a.ref]);
// A post that goes further than friends of friends: its reach, signed apart
// (so version 17, which doesn't know it, still checks the post itself).
const reachText = p => JSON.stringify(['harmonie post reach', 1, p.id, p.by, p.at, p.reach]);
// How many steps from its author a post may go: 1 (only friends), 2 (friends of friends), up to 7.
const reachOf = p => (p.aud === 'friends' ? 1 : p.reach || 2);
// How many steps from its author this device is: 0 (yours), 1 (a friend's), or
// the smallest number it came with (2 when it came without one, from version 17).
const hopOf = rec => (rec.p.by === me() ? 0 : H.isFriend(rec.p.by) ? 1 : Math.max(2, rec.hop || 2));
// The step a post comes with: 1 from its author, else what the friend said (2
// to 8), or 2 when they said nothing (version 17 passes on only its friends'
// posts). Anything else counts as too far.
const stepIn = (p, from, n) => (from === p.by ? 1 : n === undefined ? 2 : Number.isSafeInteger(n) && n >= 2 && n <= REACH + 1 ? n : Infinity);

const picOk = x => !!x && typeof x === 'object' && ID.test(x.id) && SHA.test(x.sha) && Number.isSafeInteger(x.size) && x.size > 0 && x.size <= maxPost(x.type)
  && Number.isSafeInteger(x.w) && Number.isSafeInteger(x.h) && x.w >= 0 && x.h >= 0 && x.w <= 20000 && x.h <= 20000 && PIC_TYPE.test(x.type);

// A post as it came, or null: only the fields harmonie knows, each checked.
function cleanPost(p) {
  if (!p || typeof p !== 'object' || !ID.test(p.id) || !PID.test(p.by) || !KEY.test(p.pub) || !KEY.test(p.sig)) return null;
  if (typeof p.name !== 'string' || p.name.length > 40 || typeof p.color !== 'string' || !COLOR.test(p.color) || !Number.isSafeInteger(p.at)) return null;
  if ((p.aud !== 'fof' && p.aud !== 'friends') || typeof p.ai !== 'boolean' || typeof p.text !== 'string' || p.text.length > LIMITS.text) return null;
  if (!Array.isArray(p.pics) || p.pics.length > LIMITS.pics || !p.pics.every(picOk) || new Set(p.pics.map(x => x.id)).size !== p.pics.length) return null;
  if (!p.text.trim() && !p.pics.length) return null;
  const out = {
    id: p.id, by: p.by, pub: p.pub, name: p.name, color: p.color, at: p.at, aud: p.aud, ai: p.ai, text: p.text,
    pics: p.pics.map(x => ({ id: x.id, sha: x.sha, size: x.size, w: x.w, h: x.h, type: x.type })), sig: p.sig,
  };
  // A reach this version doesn't know (or a broken one) is left out: the post goes 2 steps.
  if (p.aud === 'fof' && Number.isSafeInteger(p.reach) && p.reach >= 3 && p.reach <= REACH && KEY.test(p.rsig)) Object.assign(out, { reach: p.reach, rsig: p.rsig });
  return out;
}

function cleanAct(a) {
  if (!a || typeof a !== 'object' || !ID.test(a.id) || !ID.test(a.p) || !PID.test(a.by) || !KEY.test(a.pub) || !KEY.test(a.sig)) return null;
  if (typeof a.name !== 'string' || a.name.length > 40 || !Number.isSafeInteger(a.at) || !KINDS.includes(a.k)) return null;
  if (typeof a.text !== 'string' || typeof a.ref !== 'string') return null;
  if (a.k === 'c' ? !a.text.trim() || a.text.length > LIMITS.comment : a.text !== '') return null;
  if (a.k === 'cdel' ? !ID.test(a.ref) : a.ref !== '') return null;
  return { id: a.id, p: a.p, by: a.by, pub: a.pub, name: a.name, at: a.at, k: a.k, text: a.text, ref: a.ref, sig: a.sig };
}

const owners = new Map();
async function owner(pub) {
  let id = owners.get(pub);
  if (id === undefined) {
    id = await idFromPub(pub);
    if (owners.size > 3000) owners.clear();
    owners.set(pub, id);
  }
  return id;
}
const validPost = async p => (await owner(p.pub)) === p.by && verify(p.pub, postText(p), p.sig);
const validReach = p => verify(p.pub, reachText(p), p.rsig);
// A reach that its author didn't sign: someone along the way tried to send the
// post further. It's said, and the post goes only as far as friends of friends.
async function checkReach(p, from) {
  if (!p.reach) return p;
  if (await validReach(p)) return p;
  H.alert?.('forged', from, { what: 'reach' });
  const { reach, rsig, ...plain } = p;
  return plain;
}
const validAct = async a => (await owner(a.pub)) === a.by && verify(a.pub, actText(a), a.sig);

/* ---------- who may have what ---------- */

// Whether this device passes a post on to a friend: your own posts go to all
// your friends; anyone else's goes on to your friends while the next step is
// within its reach (an "Only friends" post: never; friends of friends: from its
// author's friends; up to 7 steps: from anyone 6 steps away or nearer).
function canShare(rec, to) {
  const p = rec.p;
  if (to === p.by || !H.isFriend(to) || H.blocked(p.by)) return false;
  if (p.by === me()) return true;
  return p.aud !== 'friends' && hopOf(rec) < reachOf(p);
}
// Who may ask this device about a post: whoever it may go to, and whoever has it already.
const entitled = (rec, pid) => canShare(rec, pid) || rec.has.includes(pid) || rec.p.by === pid;

// Sending a post to a friend in a chat: only to a friend it may go to anyway
// (or who has it already), so "Only friends" posts stay with the author's friends.
export function canSend(id, pid) {
  const rec = P.posts[id];
  return !!rec && pid !== rec.p.by && H.isFriend(pid) && (canShare(rec, pid) || rec.has.includes(pid));
}
// ...and the post goes along, so it opens for them.
export function give(pid, id) {
  const rec = P.posts[id];
  if (!rec || !canSend(id, pid)) return false;
  if (canShare(rec, pid) && H.online(pid)) sendPost(pid, rec);
  learnFrom(rec, 'send');
  save();
  return true;
}
// A post a friend sent you in a chat that isn't here yet: ask them for it.
export function ask(pid, id) {
  if (P.posts[id] || typeof id !== 'string' || !ID.test(id) || !H.isFriend(pid)) return false;
  return H.send(pid, { t: 'pget', ids: [id], acts: [id] });
}

// A post from a friend: their own, yours, or someone else's that may come this far.
function mayTake(p, from, step) {
  if (p.by === from || p.by === me()) return true;
  return p.aud !== 'friends' && step <= reachOf(p);
}

function hold(rec, pid) {
  if (!pid || pid === me() || rec.has.includes(pid)) return;
  rec.has.push(pid);
  if (rec.has.length > 60) rec.has.shift();
  save(false);
}

// Over a friend's room, their oldest posts make way (and aren't fetched again).
// False when the new post is the oldest: then it's the one left out.
const picBytes = p => p.pics.reduce((n, x) => n + x.size, 0);
const unknown = p => p.by !== me() && !H.isFriend(p.by);
function makeRoom(p, from) {
  if (p.by === me()) return true;
  const passed = unknown(p), [most, bytes] = passed ? ROOM.passed : ROOM.own;
  const same = passed ? rec => rec.from === from && unknown(rec.p) : rec => rec.p.by === p.by;
  const list = Object.values(P.posts).filter(same).map(rec => rec.p).concat(p).sort((a, b) => a.at - b.at);
  let n = list.length, b = list.reduce((sum, q) => sum + picBytes(q), 0), made = false;
  for (const q of list) {
    if (n <= most && b <= bytes) break;
    n--;
    b -= picBytes(q);
    P.skip[q.id] = now();
    if (q === p) break;
    drop(q.id);
    made = true;
  }
  if (made) changed('tidy');
  return !P.skip[p.id];
}

function tooMany(by, at) {
  let n = 0;
  for (const rec of Object.values(P.posts)) if (rec.p.by === by && Math.abs(rec.p.at - at) < DAY) n++;
  return n >= PER_DAY;
}

// A short fingerprint of the likes and comments a post has, to see whether two devices differ.
function actHash(rec) {
  const ids = Object.keys(rec.acts);
  if (!ids.length) return '0';
  ids.sort();
  let h = 0x811c9dc5;
  for (const id of ids) for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 0x01000193);
  return ids.length + '.' + (h >>> 0).toString(36);
}

/* ---------- talking to friends ---------- */

function sendActs(to, list) {
  for (let i = 0; i < list.length; i += 40) H.send(to, { t: 'pacts', acts: list.slice(i, i + 40) });
}
function sendPost(to, rec) {
  const acts = Object.values(rec.acts);
  if (!H.send(to, { t: 'post', p: rec.p, acts: acts.slice(0, 40), hop: hopOf(rec) + 1 })) return;
  sendActs(to, acts.slice(40));
  hold(rec, to);
}

// A friend connected: tell them which posts you could give them, and which of
// theirs you hold, with a fingerprint of each one's likes and comments.
// (Once per connection: a friend can connect both directly and through the server.)
const lastSync = new Map();
export const disconnected = pid => lastSync.delete(pid);
export function connected(pid) {
  if (!H?.isFriend(pid)) return;
  const t = now();
  if (t - (lastSync.get(pid) || 0) < 5000) return;
  lastSync.set(pid, t);
  const list = Object.values(P.posts).filter(rec => t - rec.p.at < KEEP && entitled(rec, pid)).sort((a, b) => b.p.at - a.p.at);
  const have = list.slice(0, 400).map(rec => [rec.p.id, actHash(rec), rec.p.by]);
  for (const [id, d] of Object.entries(P.dead)) if (d.has.includes(pid) && have.length < 500) have.push([id, 'x', d.by]);
  if (have.length) H.send(pid, { t: 'psync', have });
}

// Packets from a friend: post, pacts, psync, pget, ppic.
export async function got(pid, d) {
  if (!H || !H.isFriend(pid)) return;
  switch (d.t) {
    case 'post': return gotPost(pid, d);
    case 'pacts': return takeActs(pid, d.acts);
    case 'psync': return gotSync(pid, d);
    case 'pget': return gotGet(pid, d);
    case 'ppic': return gotPicAsk(pid, d);
  }
}

async function gotPost(from, d) {
  let p = cleanPost(d.p);
  if (!p) return;
  const t = now(), dead = P.dead[p.id], step = stepIn(p, from, d.hop);
  if (dead) { if (dead.act) H.send(from, { t: 'pacts', acts: [dead.act] }); return; }
  let rec = P.posts[p.id], fresh = false, further = false;
  if (!rec) {
    // (The reach it says it has goes first: checking signatures costs more.)
    if (busy.has(p.id) || refused.has(p.id) || P.skip[p.id] || H.blocked(p.by) || !mayTake(p, from, step)) return;
    if (p.at < t - KEEP || p.at > t + 10 * MIN || (p.by !== me() && tooMany(p.by, p.at))) { refused.add(p.id); return; }
    busy.add(p.id);
    let ok = false;
    try { ok = await validPost(p); if (ok) p = await checkReach(p, from); } finally { busy.delete(p.id); }
    if (!ok) { refused.add(p.id); H.alert?.('forged', from, { what: 'post' }); return; }
    if (!mayTake(p, from, step)) return; // further than its author signed for
    if (P.dead[p.id]) return;
    rec = P.posts[p.id];
    if (!rec && !makeRoom(p, from)) { save(false); return; }
    if (!rec) {
      rec = P.posts[p.id] = { p, acts: {}, has: [], from, got: t, seen: p.by === me() ? t : 0, seenN: 0, pics: {}, hop: Math.min(step, REACH + 1) };
      for (const x of p.pics) picOf.set(x.id, p.id);
      fresh = true;
    }
  } else if (rec.p.sig !== p.sig) return; // the same id with other content: the first one stays
  else {
    // The same post again: maybe nearer than before, or with the reach that an
    // older version along the first way left out. Either can send it further.
    // (A post kept before version 18 has no step: it came from 2 steps away at most.)
    if (step < (rec.hop || 2) && mayTake(rec.p, from, step)) { further = hopOf(rec) > 1 && step < hopOf(rec); rec.hop = step; }
    if (p.reach && !rec.p.reach && !busy.has(p.id)) {
      busy.add(p.id);
      let q = p;
      try { q = await checkReach(p, from); } finally { busy.delete(p.id); }
      if (q.reach && P.posts[p.id] === rec && !rec.p.reach) { rec.p = { ...rec.p, reach: q.reach, rsig: q.rsig }; further = true; }
    }
  }
  hold(rec, from);
  if (Array.isArray(d.acts) && d.acts.length) await takeActs(from, d.acts);
  if (further) { save(false); spread(rec, from); }
  if (!fresh) return;
  save();
  changed('new', [p.id]);
  spread(rec, from);
  askPics(from, [rec]);
}

// A post just arrived: offer it to the friends it may go to.
function spread(rec, except) {
  const entry = [[rec.p.id, actHash(rec), rec.p.by]];
  for (const pid of H.friends()) {
    if (pid === except || rec.has.includes(pid) || !H.online(pid) || !canShare(rec, pid)) continue;
    H.send(pid, { t: 'psync', have: entry });
  }
}

async function gotSync(from, d) {
  const want = [], acts = [], back = [], both = [];
  for (const e of Array.isArray(d.have) ? d.have.slice(0, 600) : []) {
    if (!Array.isArray(e) || typeof e[0] !== 'string' || !ID.test(e[0]) || typeof e[1] !== 'string' || e[1].length > 24) continue;
    const [id, h, by] = e, dead = P.dead[id], rec = P.posts[id];
    if (dead) { if (h !== 'x' && dead.act) back.push(dead.act); continue; }
    if (!rec) {
      if (h !== 'x' && !refused.has(id) && !P.skip[id] && !(typeof by === 'string' && H.blocked(by))) want.push(id);
      continue;
    }
    hold(rec, from);
    both.push(rec);
    if (h !== actHash(rec)) acts.push(id);
  }
  if (back.length) sendActs(from, back);
  if (want.length || acts.length) H.send(from, { t: 'pget', ids: want.slice(0, 300), acts: acts.slice(0, 300) });
  askPics(from, both);
}

function gotGet(from, d) {
  for (const id of Array.isArray(d.ids) ? d.ids.slice(0, 300) : []) {
    const rec = typeof id === 'string' && P.posts[id];
    if (rec && canShare(rec, from)) sendPost(from, rec);
  }
  const out = [];
  for (const id of Array.isArray(d.acts) ? d.acts.slice(0, 300) : []) {
    if (typeof id !== 'string') continue;
    if (P.dead[id]) { if (P.dead[id].act) out.push(P.dead[id].act); continue; }
    const rec = P.posts[id];
    if (rec && entitled(rec, from)) out.push(...Object.values(rec.acts));
  }
  if (out.length) sendActs(from, out);
}

async function takeActs(from, list) {
  if (!Array.isArray(list)) return;
  const fresh = [];
  for (const raw of list.slice(0, 400)) {
    const a = cleanAct(raw);
    if (!a) continue;
    const rec = P.posts[a.p];
    if (!rec || rec.acts[a.id] || busy.has(a.id) || refused.has(a.id) || a.at > now() + 10 * MIN) continue;
    if (a.k === 'del' && a.by !== rec.p.by) continue;
    if (a.k !== 'del' && a.k !== 'cdel') {
      const all = Object.values(rec.acts);
      if (all.length >= MAX_ACTS || all.filter(x => x.by === a.by).length >= PER_ACTOR) continue;
    }
    busy.add(a.id);
    let ok = false;
    try { ok = await validAct(a); } finally { busy.delete(a.id); }
    if (!ok) { refused.add(a.id); H.alert?.('forged', from, { what: 'act' }); continue; }
    const r = P.posts[a.p];
    if (!r || r.acts[a.id]) continue;
    if (a.k === 'del') kill(a.p, a); else r.acts[a.id] = a;
    fresh.push(a);
  }
  if (!fresh.length) return;
  save();
  forward(fresh, from);
  changed('acts', [...new Set(fresh.map(a => a.p))]);
  const mine = fresh.filter(a => a.by !== me() && P.posts[a.p]?.p.by === me() && (a.k === 'like' || a.k === 'c'));
  if (mine.length) H.heard?.(mine);
}

// New likes and comments go on to everyone else known to hold the post.
function forward(acts, except) {
  const per = new Map();
  for (const a of acts) {
    const rec = P.posts[a.p], dead = P.dead[a.p];
    const who = new Set(rec ? rec.has : dead ? dead.has : []);
    const by = rec ? rec.p.by : dead?.by;
    if (by) who.add(by);
    for (const pid of who) {
      if (pid === me() || pid === except || pid === a.by || !H.isFriend(pid) || !H.online(pid)) continue;
      if (!per.has(pid)) per.set(pid, []);
      per.get(pid).push(a);
    }
  }
  for (const [pid, list] of per) sendActs(pid, list);
}

/* ---------- photos ---------- */

const asked = new Map(); // `${pid}|${photo id}` -> when
function askPics(from, recs) {
  const ids = [], t = now();
  for (const rec of recs) {
    for (const x of rec.p.pics) {
      const k = from + '|' + x.id;
      if (rec.pics[x.id] || t - (asked.get(k) || 0) < 10 * MIN) continue;
      asked.set(k, t);
      ids.push(x.id);
    }
  }
  for (let i = 0; i < ids.length; i += 40) H.send(from, { t: 'ppic', ids: ids.slice(i, i + 40) });
}

// Asked for a photo this device is still waiting for itself (a post passed on
// the moment it arrived): it goes to them as soon as it's here.
const later = new Map(); // photo id -> friends waiting for it
async function gotPicAsk(from, d) {
  for (const fid of Array.isArray(d.ids) ? d.ids.slice(0, 40) : []) {
    if (typeof fid !== 'string' || !ID.test(fid)) continue;
    const rec = P.posts[picOf.get(fid)];
    if (!rec || !entitled(rec, from)) continue;
    if (!rec.pics[fid]) {
      if (!later.has(fid)) later.set(fid, new Set());
      if (later.get(fid).size < 50) later.get(fid).add(from);
      continue;
    }
    await givePic(from, rec, fid);
  }
}
async function givePic(to, rec, fid) {
  const f = await db.get('files', fid);
  if (f?.post === rec.p.id) await H.durable(to, 'pf:' + fid, { t: 'file', id: fid });
}

// A photo arrived. True when it belongs to a post (or did: it's acknowledged
// either way, so it isn't sent again).
export async function gotPhoto(from, d) {
  const fid = d.id;
  if (P.gone[fid]) return true;
  const rec = P.posts[picOf.get(fid)], x = rec?.p.pics.find(q => q.id === fid);
  if (!x) return false;
  if (rec.pics[fid] || !(d.blob instanceof Blob) || d.blob.size !== x.size) return true;
  const buf = await d.blob.arrayBuffer();
  if ((await sha(buf)) !== x.sha) return true;
  if (await db.get('files', fid)) return true; // the same id as a file in a chat: that one stays
  if (P.posts[rec.p.id] !== rec) return true;
  await db.put('files', { id: fid, blob: new Blob([buf], { type: x.type }), name: 'photo', type: x.type, post: rec.p.id });
  rec.pics[fid] = 1;
  save(false);
  changed('pic', [rec.p.id], fid);
  const waiting = later.get(fid);
  later.delete(fid);
  for (const pid of waiting || []) if (pid !== from && H.isFriend(pid) && entitled(rec, pid)) await givePic(pid, rec, fid);
  return true;
}

export async function photo(rec, x) {
  if (!rec.pics[x.id]) return null;
  const f = await db.get('files', x.id);
  return f?.post === rec.p.id ? f.blob : null;
}

// AI tools write their name, or the IPTC "trained algorithmic media" code, into
// the pictures they make. A camera's or phone's own Content Credentials (C2PA)
// alone don't count: plenty of ordinary photos carry those.
const AI_MARKS = [
  ['trainedalgorithmicmedia', 'an AI tool'], ['midjourney', 'Midjourney'], ['dall-e', 'DALL·E'], ['dall\u00c2\u00b7e', 'DALL·E'],
  ['stable diffusion', 'Stable Diffusion'], ['stablediffusion', 'Stable Diffusion'], ['stable-diffusion', 'Stable Diffusion'],
  ['novelai', 'NovelAI'], ['comfyui', 'ComfyUI'], ['invokeai', 'InvokeAI'], ['automatic1111', 'Stable Diffusion'],
  ['adobe firefly', 'Adobe Firefly'], ['leonardo.ai', 'Leonardo'], ['ideogram', 'Ideogram'], ['openai', 'OpenAI'],
  ['chatgpt', 'ChatGPT'], ['black forest labs', 'FLUX'], ['nightcafe', 'NightCafe'], ['craiyon', 'Craiyon'],
  ['dreamstudio', 'DreamStudio'], ['made with google ai', 'Google AI'], ['ai-generated', 'an AI tool'],
  ['ai generated', 'an AI tool'], ['generated by ai', 'an AI tool'], ['cfg scale:', 'Stable Diffusion'],
];
export async function aiMark(file) {
  try {
    const parts = [file.slice(0, 1 << 20)];
    if (file.size > 1 << 20) parts.push(file.slice(Math.max(1 << 20, file.size - (1 << 18))));
    const dec = new TextDecoder('latin1'), STEP = 1 << 18, OVER = 64; // marks are shorter than OVER
    for (const b of parts) {
      const buf = new Uint8Array(await b.arrayBuffer());
      // A quarter of a megabyte at a time, with a breath between, so the screen stays smooth.
      for (let at = 0; at < buf.length; at += STEP) {
        if (at) await new Promise(r => setTimeout(r, 0));
        const s = dec.decode(buf.subarray(at, Math.min(buf.length, at + STEP + OVER))).toLowerCase();
        for (const [m, name] of AI_MARKS) if (s.includes(m)) return name;
      }
    }
  } catch {}
  return '';
}

// A photo for a post: at most 1600 pixels across, as JPEG (a small GIF stays
// as it is, to keep moving). Checked for AI marks first, while they're there.
export async function prepPic(file) {
  const type = (file.type || '').split(';')[0];
  const ai = await aiMark(file);
  let bmp, url = '';
  try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch {
    try { bmp = await createImageBitmap(file); } catch {
      // Older Safari: through an <img>.
      url = URL.createObjectURL(file);
      const img = new Image();
      img.src = url;
      try { await img.decode(); } catch { URL.revokeObjectURL(url); throw new Error('That picture couldn’t be read'); }
      bmp = { width: img.naturalWidth, height: img.naturalHeight, img };
    }
  }
  if (type === 'image/gif' && file.size <= 2.5e6) {
    const r = { blob: file, w: bmp.width, h: bmp.height, type, ai };
    bmp.close?.();
    if (url) URL.revokeObjectURL(url);
    return r;
  }
  const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width * k)), h = Math.max(1, Math.round(bmp.height * k));
  const c = Object.assign(document.createElement('canvas'), { width: w, height: h });
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, w, h);
  g.drawImage(bmp.img || bmp, 0, 0, w, h);
  bmp.close?.();
  if (url) URL.revokeObjectURL(url);
  const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.82));
  if (!blob) throw new Error('That picture couldn’t be read');
  return { blob, w, h, type: 'image/jpeg', ai };
}

/* ---------- what you do ---------- */

// How far a new post goes, from a choice: 1 step (only friends) to 7. Until
// version 20 the choice was a word: 'friends' (1), 'fof' (2) or 'far' (7).
// Anything else: the furthest.
export const stepsOf = v => (v === 'friends' ? 1 : v === 'fof' ? 2 : Number.isSafeInteger(v) && v >= 1 && v <= REACH ? v : REACH);
// aud: how many steps away it goes, 1 to 7 (or one of the old words, as stepsOf reads them).
export async function create({ text, pics = [], aud, ai }) {
  const id = uid(16), list = [], n = stepsOf(aud);
  for (const x of pics.slice(0, LIMITS.pics)) {
    const buf = await x.blob.arrayBuffer(), fid = uid(16);
    await db.put('files', { id: fid, blob: new Blob([buf], { type: x.type }), name: 'photo', type: x.type, post: id, own: true });
    list.push({ id: fid, sha: await sha(buf), size: buf.byteLength, w: x.w | 0, h: x.h | 0, type: x.type });
  }
  const color = H.color();
  const p = {
    id, by: me(), pub: H.pub(), name: String(H.name() || '').slice(0, 40), color: COLOR.test(color) ? color : '#8a8f98', at: now(),
    aud: n === 1 ? 'friends' : 'fof', ai: !!ai, text: String(text || '').slice(0, LIMITS.text), pics: list,
  };
  p.sig = await sign(postText(p));
  // 3 steps or more: the reach is signed apart, so older versions still read the post (as 2 steps).
  if (n >= 3) { p.reach = n; p.rsig = await sign(reachText(p)); }
  // Not "seen" yet: it shows among the new posts until you scroll past it.
  const rec = P.posts[id] = { p, acts: {}, has: [], from: '', got: p.at, seen: 0, seenN: 0, pics: Object.fromEntries(list.map(x => [x.id, 1])) };
  for (const x of list) picOf.set(x.id, id);
  for (const pid of H.friends()) if (H.online(pid)) sendPost(pid, rec);
  await flush(true);
  changed('new', [id], 'mine');
  return rec;
}

async function act(postId, k, text = '', ref = '') {
  if (!P.posts[postId]) return null;
  const a = { id: uid(16), p: postId, by: me(), pub: H.pub(), name: String(H.name() || '').slice(0, 40), at: now(), k, text, ref };
  a.sig = await sign(actText(a));
  const rec = P.posts[postId];
  if (!rec) return null;
  if (k === 'del') kill(postId, a); else rec.acts[a.id] = a;
  forward([a], null);
  if (k === 'like' || k === 'unlike' || k === 'c') learnFrom(rec, k);
  save();
  changed('acts', [postId]);
  return a;
}
export const like = id => P.posts[id] && act(id, view(P.posts[id]).liked ? 'unlike' : 'like');
export const comment = (id, text) => (String(text).trim() ? act(id, 'c', String(text).trim().slice(0, LIMITS.comment)) : null);
export const uncomment = (id, cid) => act(id, 'cdel', '', cid);
export const remove = id => act(id, 'del');

export function hide(id, on = true) {
  const rec = P.posts[id];
  if (!rec) return;
  rec.hide = on;
  if (on) learnFrom(rec, 'hide');
  save();
  changed('hide', [id]);
}
export function mute(pid, on = true) {
  P.mute = P.mute.filter(x => x !== pid);
  if (on) P.mute.push(pid);
  save();
  changed('mute');
}
export const muted = () => P.mute.slice();
// The name someone signed their latest post or comment with (for people who aren't your contacts).
export function nameOf(pid) {
  let at = -1, name = '';
  for (const rec of Object.values(P.posts)) {
    if (rec.p.by === pid && rec.p.at > at) ({ at, name } = rec.p);
    for (const a of Object.values(rec.acts)) if (a.by === pid && a.at > at) ({ at, name } = a);
  }
  return name || 'Someone';
}
export const get = id => P.posts[id] || null;
// When you posted the posts of yours this device has (for the streak's first count).
export const mine = () => Object.values(P.posts).filter(r => r.p.by === me()).map(r => r.p.at);

// You saw a post (for a second or more): it stops counting as new.
export function seen(id) {
  const rec = P.posts[id];
  if (!rec) return;
  const first = !rec.seen, n = activity(rec);
  if (!first && rec.seenN === n) return;
  rec.seen ||= now();
  rec.seenN = n;
  if (first) learnFrom(rec, 'seen');
  save(false);
  changed('seen', [id]);
}
// Stopping to read, a long read, opening a photo or the whole text.
export function learn(id, k) { const rec = P.posts[id]; if (rec) learnFrom(rec, k); }

/* ---------- reading a post ---------- */

// Likes (each person's latest like or unlike counts), and comments not taken back.
export function view(rec) {
  const latest = new Map(), dels = new Map(), comments = [];
  for (const a of Object.values(rec.acts)) {
    if (a.k === 'like' || a.k === 'unlike') {
      const l = latest.get(a.by);
      if (!l || a.at > l.at || (a.at === l.at && a.id > l.id)) latest.set(a.by, a);
    } else if (a.k === 'cdel') {
      if (!dels.has(a.ref)) dels.set(a.ref, new Set());
      dels.get(a.ref).add(a.by);
    } else if (a.k === 'c') comments.push(a);
  }
  const likers = [...latest.values()].filter(a => a.k === 'like').sort((a, b) => b.at - a.at);
  const live = comments.filter(c => !dels.get(c.id)?.has(c.by) && !dels.get(c.id)?.has(rec.p.by)).sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
  return { likers, likes: likers.length, liked: likers.some(a => a.by === me()), comments: live };
}
// What counts as news on a post you've seen: comments from others, and on your
// own posts their likes too.
function activity(rec) {
  const v = view(rec), mine = rec.p.by === me();
  return v.comments.filter(c => c.by !== me()).length + (mine ? v.likers.filter(a => a.by !== me()).length : 0);
}
export const news = rec => (rec.seen ? Math.max(0, activity(rec) - (rec.seenN || 0)) : 0);

// Whether a post shows in the feed: true, false, or 'ai' (hidden for being made with AI).
// Posts by people who aren't your friends show when you let them (Settings).
function shows(rec) {
  const p = rec.p, by = p.by;
  if (by === me()) return true;
  if (rec.hide || H.blocked(by) || P.mute.includes(by)) return false;
  if (!H.isFriend(by) && (p.aud === 'friends' || !H.pref('fof') || !rec.has.some(H.isFriend) || hopOf(rec) > reachOf(p))) return false;
  if (p.ai && !H.pref('ai')) return 'ai';
  return true;
}
export const visible = id => !!P.posts[id] && shows(P.posts[id]) === true;
// Who brought a post by someone who isn't your friend: the friend shown as "Friend of …" or "Via …".
export const via = rec => rec.has.find(H.isFriend) || '';
// How many steps away its author is (0: yours, 1: a friend's), and how far the post may go.
export const steps = rec => hopOf(rec);
export const reach = p => reachOf(p);

// New posts (and your own with new likes or comments): the number on the Posts button.
export function unseen() {
  let n = 0;
  for (const rec of Object.values(P.posts)) if (shows(rec) === true && (rec.p.by === me() ? news(rec) > 0 : !rec.seen)) n++;
  return n;
}

/* ---------- what the feed learns ---------- */

const freshTaste = () => ({ v: 1, ppl: {}, words: {}, kind: { pic: [0, 0], text: [0, 0] } });
const HALF = 21 * DAY; // what you liked three weeks ago counts half
const weight = (e, t) => (Array.isArray(e) && Number.isFinite(e[0]) ? e[0] * Math.pow(0.5, (t - e[1]) / HALF) : 0);
// A word in a post is a key here: "constructor" isn't one of this map's own.
const own = (map, k) => (Object.hasOwn(map, k) ? map[k] : undefined);
function bump(map, k, dw, cap) {
  const t = now();
  if (k === '__proto__') return;
  map[k] = [Math.max(0, weight(own(map, k), t) + dw), t];
  const keys = Object.keys(map);
  if (keys.length > cap * 1.2) keys.sort((a, b) => weight(map[b], t) - weight(map[a], t)).slice(cap).forEach(x => delete map[x]);
}

const STOP = new Set(('the and for you your with this that have are was were not but all any can had her his him its our out who how what when where why will just '
  + 'from they them then than there their about would could should into over also some very been more most much many make made like get got one two '
  + 'it’s i’m don’t dont im its les des une est que qui pour pas sur avec dans mais vous nous elle ils sont ont tout plus comme fait cette ces son ses aux par '
  + 'today really here now').split(' '));
// Words and #tags (a tag counts double), lower case, without the small words every post has.
export function tokens(text) {
  const out = new Map();
  for (const m of String(text).toLowerCase().matchAll(/#?[\p{L}\p{N}][\p{L}\p{N}_'’-]{2,}/gu)) {
    const tag = m[0][0] === '#', w = m[0].replace(/^#/, '').replace(/['’-]+$/, '');
    if (w.length < 3 || STOP.has(w)) continue;
    out.set(w, Math.max(out.get(w) || 0, tag ? 2 : 1));
    if (out.size >= 16) break;
  }
  return [...out];
}

// [person, words, photos-or-words]
const SIGNAL = {
  like: [3, 1, 1], unlike: [-2, -0.6, -0.5], c: [5, 1.5, 1.5], open: [2, 0.6, 1], send: [4, 1.2, 1.2],
  dwell: [0.6, 0.3, 0.4], long: [1, 0.5, 0.6], hide: [-6, -2, -1], seen: [0, 0, 0],
};
function learnFrom(rec, k) {
  const s = SIGNAL[k], p = rec.p;
  if (!s) return;
  if (p.by !== me()) {
    if (s[0]) bump(T.ppl, p.by, s[0], 400);
    if (s[1]) for (const [w, m] of tokens(p.text)) bump(T.words, w, s[1] * m, 600);
    const kd = T.kind[p.pics.length ? 'pic' : 'text'];
    if (k === 'seen') kd[1] += 1;
    else kd[0] = Math.max(0, kd[0] + s[2]);
    if (kd[1] > 300) { kd[0] /= 2; kd[1] /= 2; } // so tastes can change
  }
  save(false);
  ver++;
}
export function forget() { T = freshTaste(); save(); changed('taste'); }

function score(rec, t, rate) {
  const p = rec.p, by = p.by, mine = by === me(), friend = !mine && H.isFriend(by);
  const pw = Math.log1p(weight(own(T.ppl, by), t));
  // Someone you don't know: a little less for each step past friends of friends.
  const close = mine ? 0.9
    : friend ? 1 + 0.45 * pw + 1.1 * H.chat(by)
      : (0.55 + 0.3 * pw + 0.25 * Math.max(0, ...rec.has.filter(H.isFriend).map(H.chat))) * Math.pow(0.85, hopOf(rec) - 2);
  let iw = 0;
  for (const [w, m] of tokens(p.text)) iw += m * Math.log1p(weight(own(T.words, w), t));
  const interest = 1 + Math.min(1.5, 0.35 * iw);
  const kind = Math.min(1.6, Math.max(0.6, rate[p.pics.length ? 'pic' : 'text'] / rate.avg));
  const v = view(rec), close2 = pid => pid === me() || H.isFriend(pid);
  const fl = v.likers.filter(a => close2(a.by)).length, fc = new Set(v.comments.filter(c => close2(c.by)).map(c => c.by)).size;
  const social = 1 + 0.3 * Math.log1p(fl) + 0.45 * Math.log1p(fc) + 0.1 * Math.log1p(v.likes - fl + v.comments.length - fc);
  const fresh = 0.12 + Math.pow(0.5, Math.max(0, t - p.at) / HOUR / 18);
  const n = news(rec);
  const seenK = !rec.seen ? 1 : n ? 0.8 * (1 + 0.15 * Math.min(n, 4)) : 0.3;
  return close * interest * kind * social * fresh * seenK;
}

// Top first, but never three in a row from one person, and every fifth place
// goes to a new post by someone who isn't your friend yet, when there is one.
const newFace = r => r.p.by !== me() && !H.isFriend(r.p.by) && !r.seen;
function mix(items) {
  items.sort((a, b) => b.s - a.s);
  const out = [], pool = items.slice(0, 400);
  while (pool.length) {
    const n = out.length, a = out[n - 1]?.rec.p.by, b = out[n - 2]?.rec.p.by;
    let best = n % 5 === 4 ? pool.findIndex(x => newFace(x.rec)) : -1;
    if (best < 0) {
      let bs = -1;
      for (let i = 0; i < pool.length && i < 80; i++) {
        const by = pool[i].rec.p.by, s = pool[i].s * (by === a ? (by === b ? 0.2 : 0.55) : 1);
        if (s > bs) { bs = s; best = i; }
      }
    }
    out.push(pool.splice(best, 1)[0]);
  }
  return out.concat(items.slice(400));
}

// The feed: { top (new posts and fresh comments, best first), earlier (seen
// ones), ai (how many are hidden for being made with AI) }.
let memo = null;
export function feed() {
  const t = now();
  if (memo && memo.ver === ver && t - memo.t < 60e3) return memo.f;
  const rk = k => (T.kind[k][0] + 1) / (T.kind[k][1] + 3);
  const rate = { pic: rk('pic'), text: rk('text') };
  rate.avg = (rate.pic + rate.text) / 2;
  const top = [], earlier = [];
  let ai = 0;
  for (const rec of Object.values(P.posts)) {
    const s = shows(rec);
    if (s === 'ai') ai++;
    if (s !== true) continue;
    const item = { rec, s: score(rec, t, rate) };
    if (!rec.seen || news(rec)) top.push(item); else earlier.push(item);
  }
  earlier.sort((a, b) => b.s - a.s);
  const f = { top: mix(top).map(x => x.rec.p.id), earlier: earlier.map(x => x.rec.p.id), ai };
  memo = { ver, t, f };
  return f;
}
export const changedSince = v => v !== ver;
export const version = () => ver;
export const prefsChanged = () => { ver++; };
