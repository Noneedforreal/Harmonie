// Posts streak: how many days in a row you've posted, the pop-ups that cheer
// you on, and what grows with your streak: the emojis and words a post can
// have, and the texts and minutes of calls each post gives you. Sending a
// message uses a text and calls use call time, so when they run out, a post
// gets you more. Every post earns pop-ups too: the more it shares (more words,
// a photo, a video), the more of them. It all stays on this device, in your
// settings, so it goes with your backups and when you move to another device.
// Friends don't see it.
//
// To change the rewards: LEVELS (the limits and gifts at each streak length),
// WELCOME (what a new account starts with) and rewards() (the pop-ups a post
// earns).

import { esc, icon, sheet, closeSheet, tone } from './ui.js';

let A = { get: () => null, set: () => {}, compose: () => {}, post: () => {}, fx: () => true, play: () => {}, sounds: () => false, mine: () => [] };
export function init(hooks) { A = { ...A, ...hooks }; }

/* ---------- the limits, growing with the streak ---------- */

// From each streak length on: the most emojis and words in a post, and the
// texts and minutes of calls each post gives you (0: no limit, nothing counted).
export const LEVELS = [
  { at: 0, name: 'Spark', emojis: 10, words: 50, texts: 25, mins: 10 },
  { at: 3, name: 'Flame', emojis: 15, words: 80, texts: 40, mins: 15 },
  { at: 7, name: 'Blaze', emojis: 25, words: 120, texts: 60, mins: 25 },
  { at: 14, name: 'Bonfire', emojis: 40, words: 200, texts: 100, mins: 40 },
  { at: 30, name: 'Wildfire', emojis: 60, words: 300, texts: 150, mins: 60 },
  { at: 100, name: 'Legend', emojis: 0, words: 0, texts: 0, mins: 0 },
];
// What a new account starts with, before its first post, and how many posts a
// day give texts and call time (more posts than that are fine, they just don't).
export const WELCOME = { texts: 50, mins: 20 };
export const GIFTS_A_DAY = 10;
export const levelOf = n => LEVELS.filter(l => l.at <= n).at(-1);
const nextOf = n => LEVELS.find(l => l.at > n) || null;
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const limitText = l => (!l.emojis && !l.words ? 'no limits on emojis or words'
  : `${l.emojis ? `${l.emojis} emojis` : 'any number of emojis'} and ${l.words ? `${l.words} words` : 'any number of words'}`);
const limitShort = l => (!l.emojis && !l.words ? 'No limits' : `${l.emojis ? `${l.emojis} emojis` : 'Any emojis'} · ${l.words ? `${l.words} words` : 'any words'}`);
// What each post gives at a level: "25 texts and 10 minutes of calls".
const giftText = l => (l.texts ? `${l.texts} texts and ${plural(l.mins, 'minute')} of calls` : 'unlimited texts and calls');
const giftShort = l => (l.texts ? `+${l.texts} texts · +${l.mins} min` : 'Unlimited texts and calls');

/* ---------- counting ---------- */

const EMOJI = /\p{Extended_Pictographic}|\p{Regional_Indicator}/u;
const seg = g => (typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: g }) : null);
const letters = seg('grapheme'), wordy = seg('word');

// Emojis in a text: 👍🏽, 👨‍👩‍👧 and 🇫🇷 count as one each.
export function emojis(text) {
  const t = String(text || '');
  if (letters) { let n = 0; for (const { segment } of letters.segment(t)) if (EMOJI.test(segment)) n++; return n; }
  return (t.match(/\p{Regional_Indicator}{2}|\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?)*/gu) || []).length;
}
// Words in a text, in any language (emojis aren't words).
export function words(text) {
  const t = String(text || '');
  if (wordy) { let n = 0; for (const s of wordy.segment(t)) if (s.isWordLike) n++; return n; }
  return (t.match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}'’-]*/gu) || []).length;
}
// A text against the limits of a streak of n days: how many of each, and how many too many.
export function over(text, n = current().n) {
  const lv = levelOf(n), e = emojis(text), w = words(text);
  const oe = lv.emojis ? Math.max(0, e - lv.emojis) : 0, ow = lv.words ? Math.max(0, w - lv.words) : 0;
  return { e, w, lv, oe, ow, any: oe > 0 || ow > 0 };
}
// What's too much, in words: "3 words and 1 emoji".
export const extra = o => [o.ow && plural(o.ow, 'word'), o.oe && plural(o.oe, 'emoji')].filter(Boolean).join(' and ');
// What to take out: "Remove 3 words and 1 emoji to post."
export const fix = o => (o.any ? `Remove ${extra(o)} to post.` : '');

/* ---------- days ---------- */

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const pad = n => String(n).padStart(2, '0');
// A day on this device's calendar, like 2026-12-22.
export const dayOf = (t = Date.now()) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const dateOf = k => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
// Whole days from one day to another (summer time doesn't matter).
export const between = (a, b) => Math.round((dateOf(b) - dateOf(a)) / 864e5);

// What's kept: n days in a row up to the last day you posted, your best, the
// days you posted lately (for the calendar), which reminders were shown, and
// the bank: texts and seconds of calls left (below 0 after a deleted post
// took back more than was left), what each recent post of yours gave, to
// take it back if you delete the post, and when you last deleted one (d:
// texting waits for your next post).
const int = x => (Number.isSafeInteger(x) && x > 0 ? Math.min(x, 1e6) : 0);
const day = x => (typeof x === 'string' && DAY.test(x) ? x : '');
const whole = x => (Number.isFinite(x) ? Math.max(-1e7, Math.min(1e7, Math.round(x))) : 0);
const POST_ID = /^[a-z2-7]{16}$/, GIFTS = 300;
function cleanBank(b) {
  if (!b || typeof b !== 'object') return { t: WELCOME.texts, s: WELCOME.mins * 60, g: {}, hi: 0 };
  const g = {};
  if (b.g && typeof b.g === 'object') {
    for (const [id, v] of Object.entries(b.g).slice(-GIFTS)) {
      if (POST_ID.test(id) && Array.isArray(v)) g[id] = [Math.max(0, whole(v[0])), Math.max(0, whole(v[1])), Number.isFinite(v[2]) && v[2] > 0 ? Math.round(v[2]) : 0];
    }
  }
  return { t: whole(b.t), s: whole(b.s), g, hi: b.hi ? 1 : 0, d: Number.isFinite(b.d) && b.d > 0 ? Math.round(b.d) : 0 };
}
function load() {
  const o = A.get();
  const s = o && typeof o === 'object' ? o : {};
  return {
    n: int(s.n), best: int(s.best), last: day(s.last), told: day(s.told), late: day(s.late), ended: day(s.ended),
    days: Array.isArray(s.days) ? [...new Set(s.days.filter(day))].sort().slice(-60) : [],
    bank: cleanBank(s.bank),
  };
}
const store = s => A.set({ ...s });

// The first time: the days you already posted count.
export function start() {
  if (A.get()) return;
  const days = [...new Set((A.mine() || []).filter(Number.isFinite).map(t => dayOf(t)))].sort().slice(-60);
  const s = { n: 0, best: 0, last: '', told: '', late: '', ended: '', days, bank: cleanBank(null) };
  let run = 0;
  days.forEach((d, i) => { run = i && between(days[i - 1], d) === 1 ? run + 1 : 1; s.best = Math.max(s.best, run); });
  if (days.length) Object.assign(s, { n: run, last: days.at(-1), ended: days.at(-1) }); // an old streak doesn't "end" today
  store(s);
}

// Your streak now: n days (0 once a day went by without a post), whether
// you've posted today, and whether it ends tonight.
export function current(t = Date.now()) {
  const s = load(), today = dayOf(t), gap = s.last ? between(s.last, today) : Infinity;
  const alive = gap <= 1; // below 0: the clock went back, so it counts as today
  const n = alive ? s.n : 0;
  return { n, best: Math.max(s.best, n), done: gap <= 0, risk: gap === 1 && n > 0, gone: !alive && s.n >= 2 && s.ended !== s.last ? s.n : 0, days: s.days, today, level: levelOf(n), next: nextOf(n) };
}

// A post went out: today counts.
export function record(t = Date.now()) {
  const s = load(), today = dayOf(t), gap = s.last ? between(s.last, today) : Infinity;
  if (gap <= 0) {
    if (!s.n) { s.n = 1; s.best = Math.max(1, s.best); store(s); }
    return { first: false, n: s.n, up: null };
  }
  const was = gap === 1 ? s.n : 0, n = was + 1;
  Object.assign(s, { n, last: today, best: Math.max(s.best, n), days: [...s.days.filter(d => d !== today), today].slice(-60) });
  store(s);
  const a = levelOf(was), b = levelOf(n);
  return { first: true, n, up: b.at > a.at ? b : null, again: !was && gap !== Infinity }; // again: you had posted before
}

/* ---------- texts and call time ---------- */

// Every message you send uses a text, and every second you're in a call with
// someone uses call time. Each post gives more of both: how much depends on
// your streak (LEVELS), and a Legend has no limits at all. Deleting a post
// takes back what it gave, even if it's been used: then you're behind until
// your next post. And after you delete a post, texting waits for your next
// one (posting anything opens it again; calls carry on; erasing harmonie from
// the device clears it all). Call time is written down every few seconds.
export const unlimited = (n = current().n) => !levelOf(n).texts;
// What a post gives you now: { texts, mins } (0 for a Legend: there's no limit).
export const earn = (n = current().n) => { const l = levelOf(n); return { texts: l.texts, mins: l.mins }; };
let owed = 0, owedT = 0;
// Texts and seconds of calls left, or Infinity for both (a Legend).
export function left() {
  if (unlimited()) return { texts: Infinity, secs: Infinity };
  const b = load().bank;
  return { texts: b.t, secs: b.s - owed };
}
// What the next post gives: { texts, mins }, all 0 once today's posts have given all they can.
export const nextGift = () => (giftsToday() >= GIFTS_A_DAY ? { texts: 0, mins: 0 } : earn());
// Whether you deleted a post and haven't posted since: texting waits.
export const locked = () => !!load().bank.d;
// Whether there are n texts to send (posting: with what a post about to go out
// gives; a post about to go out also ends the wait after a deleted one).
export const canText = (n = 1, posting = false) => (posting || !locked()) && (unlimited() || load().bank.t + (posting ? nextGift().texts : 0) >= n);
export function spendTexts(n = 1) {
  if (unlimited() || n <= 0) return;
  const s = load();
  s.bank.t -= n;
  const first = !s.bank.hi;
  s.bank.hi = 1;
  store(s);
  if (first) hello();
}
export const canCall = () => left().secs > 0;
// A second (or more) in a call: what's left after it.
export function spendCall(secs = 1) {
  if (unlimited()) return Infinity;
  owed += secs;
  if (!owedT) owedT = setTimeout(flushCall, 5000);
  return left().secs;
}
export function flushCall() {
  clearTimeout(owedT);
  owedT = 0;
  if (!owed) return;
  const s = load();
  s.bank.s -= owed;
  owed = 0;
  store(s);
}
// How many of today's posts gave texts and call time.
export function giftsToday(t = Date.now()) {
  const today = dayOf(t);
  return Object.values(load().bank.g).filter(g => g[2] && dayOf(g[2]) === today).length;
}
// A post went out: what it gives goes in the bank (and is noted, to take back).
// Null for a Legend (no limits), 0 once today's posts have given all they can.
function give(id, n) {
  const l = levelOf(n);
  if (!l.texts) return null;
  if (giftsToday() >= GIFTS_A_DAY) return 0;
  flushCall();
  const s = load();
  s.bank.t += l.texts;
  s.bank.s += l.mins * 60;
  if (id && POST_ID.test(id)) {
    s.bank.g[id] = [l.texts, l.mins * 60, Date.now()];
    const ids = Object.keys(s.bank.g);
    for (const old of ids.slice(0, Math.max(0, ids.length - GIFTS))) delete s.bank.g[old];
  }
  store(s);
  return l;
}
// A post of yours was deleted: what it gave goes back. Null if it gave nothing.
export function takeBack(id, quiet = false) {
  flushCall();
  const s = load(), g = s.bank.g[id];
  if (!g) return null;
  delete s.bank.g[id];
  s.bank.t -= g[0];
  s.bank.s -= g[1];
  store(s);
  if (!quiet) pop({ size: 'small', big: emo('↩️'), title: `−${g[0]} texts · −${Math.round(g[1] / 60)} min`, text: 'Deleting a post takes back the texts and call time it gave.', ms: 4200 });
  return { texts: g[0], mins: Math.round(g[1] / 60) };
}
// You deleted a post of yours: what it gave goes back, and texting waits
// until you post again.
export function deletedPost(id) {
  const back = takeBack(id, true), s = load();
  s.bank.d = Date.now();
  store(s);
  pop({ big: emo('🗑️'), title: 'Post deleted', text: `${back ? `It took back ${back.texts} texts and ${back.mins} min of calls. ` : ''}Post again to keep texting: messages wait for your next post.`, action: 'New post', onAction: A.post, ms: 7000, ding: 'pop' });
  return back;
}
// A post went out: texting is open again. Whether it had been waiting.
function unlock() {
  const s = load();
  if (!s.bank.d) return false;
  s.bank.d = 0;
  store(s);
  return true;
}
// "24 texts · 18 min of calls", for the Posts page and the streak sheet.
export function bankText() {
  const l = left();
  if (locked()) return `Texting waits for your next post · ${l.secs === Infinity ? 'unlimited calls' : `${Math.max(0, Math.floor(l.secs / 60))} min of calls`}`;
  if (l.texts === Infinity) return 'Unlimited texts and calls';
  return `${plural(Math.max(0, l.texts), 'text')} · ${Math.max(0, Math.floor(l.secs / 60))} min of calls`;
}
// "4:05": minutes and seconds.
export const clock = secs => { const t = Math.max(0, Math.ceil(secs)); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; };

/* ---------- the flame ---------- */

const OUTER = 'M12 2c.9 3.2 3.6 5.1 5.2 7.6 1.2 1.8 1.8 3.5 1.8 5.3A7 7 0 0 1 5 14.9c0-2.5 1.1-4.5 2.7-6 .2 1.7.9 2.9 2.1 3.5C9.4 8.6 10.3 5.1 12 2z';
const INNER = 'M12 21a3 3 0 0 1-3-2.9c0-1.7 1.2-2.9 3-4.9 1.8 2 3 3.2 3 4.9a3 3 0 0 1-3 2.9z';
let fid = 0;
// on: posted today. risk: not yet today. off: no streak. big: in colour, for pop-ups.
export function flame(st = 'on', big = false) {
  if (!big) return `<svg class="i flame ${st}" viewBox="0 0 24 24" aria-hidden="true"><path d="${OUTER}"/><path class="in" d="${INNER}"/></svg>`;
  const id = `sfl${++fid}`;
  return `<svg class="bigflame ${st}" viewBox="0 0 24 24" aria-hidden="true"><defs>`
    + `<linearGradient id="${id}a" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#ff4d1f"/><stop offset="1" stop-color="#ffb347"/></linearGradient>`
    + `<linearGradient id="${id}b" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#ffd23f"/><stop offset="1" stop-color="#fff3c4"/></linearGradient>`
    + `</defs><path d="${OUTER}" fill="url(#${id}a)"/><path d="${INNER}" fill="url(#${id}b)"/></svg>`;
}
const state = c => (!c.n ? 'off' : c.done ? 'on' : 'risk');

// On the Posts page: your streak, and what to do today. Tap: the streak sheet.
export function bar() {
  const c = current();
  const words = c.n ? `<b>${c.n}-day streak</b><span>${c.done ? 'You posted today. See you tomorrow!' : 'Post today to keep it going.'}</span>`
    : '<b>Start a streak</b><span>Post today, then every day: your limits grow with it.</span>';
  return `<button type="button" class="pstreak ${state(c)}" data-pstreak>${flame(state(c))}<span class="tx">${words}<small class="pbank">${icon('chat')}${esc(bankText())}</small></span>${icon('fwd')}</button>`;
}
// A small flame with the number (on the home screen and when writing a post).
export function chip() {
  const c = current();
  return c.n ? `<span class="schip ${state(c)}" title="${c.n}-day streak${c.done ? '' : ': post today to keep it'}">${flame(state(c))}${c.n}</span>` : '';
}

/* ---------- pop-ups ---------- */

let popEl = null, popT = 0;
const queue = [];
const emo = e => `<span class="spop-e">${e}</span>`;
const pick = a => a[Math.floor(Math.random() * a.length)];

// One pop-up: { title, text, big (a picture), size small|mid|big, where top|mid, action, onAction, ms, fx, ding }.
export function pop(o) { queue.length = 0; show(o); }
// Pop-ups one after another. A tap shows the next one sooner.
export function pops(list) { queue.length = 0; queue.push(...list.slice(1)); show(list[0]); }
export const popping = () => !!popEl;

function show(o) {
  if (!o) return;
  hide(true);
  const el = document.createElement('div');
  el.className = `spop ${o.size || 'mid'}${o.where === 'top' ? ' at-top' : ''}${o.thru ? ' thru' : ''}`;
  el.setAttribute('role', 'status');
  el.innerHTML = `<div class="spop-c">${o.big ? `<div class="spop-big">${o.big}</div>` : ''}<div class="spop-t"><b>${esc(o.title)}</b>${o.text ? `<span>${esc(o.text)}</span>` : ''}</div>`
    + `${o.action ? `<button type="button" class="btn sm primary">${esc(o.action)}</button>` : ''}</div>`;
  el.addEventListener('click', e => {
    if (e.target.closest('button')) { queue.length = 0; hide(true); o.onAction?.(); return; }
    hide();
  });
  document.body.append(el);
  popEl = el;
  if (o.fx && A.fx()) A.play(o.fx);
  if (o.ding && A.sounds()) ding(o.ding);
  popT = setTimeout(hide, o.ms || 2600);
}
function hide(now) {
  clearTimeout(popT);
  const el = popEl;
  popEl = null;
  if (el) { if (now) el.remove(); else { el.classList.add('out'); setTimeout(() => el.remove(), 240); } }
  if (!now && queue.length) popT = setTimeout(() => show(queue.shift()), 180);
}
function ding(kind) {
  try {
    if (kind === 'up') tone([523, 659, 784, 1047], { dur: 0.1, gap: 0.06, vol: 0.05, type: 'triangle' });
    else if (kind === 'day') tone([587, 784, 988], { dur: 0.09, gap: 0.06, vol: 0.045, type: 'triangle' });
    else tone([880, 1175], { dur: 0.06, gap: 0.04, vol: 0.03, type: 'sine' });
  } catch {}
}

// Texts and calls. Each pop-up's button writes a post right there (A.post).
const behind = n => `You’re ${plural(-n, 'text')} behind: a deleted post took them back.`;
// o.note: a post or an answer is free to send, the message with it isn't.
// o.camera: 'off' (Post is off: posting it too gives more) or 'on' (it's on, still short).
// o.action: the button (null: none), with o.onAction; by default, New post.
export function outOfTexts(need = 1, o = {}) {
  // After a deleted post: any post opens texting again (camera 'on' is posting already).
  if (locked() && o.camera !== 'on') {
    const why = o.note ? 'Sending it is free, but a message with it waits: you deleted a post, so texting waits for your next one. Send it without a message, or post something first.'
      : o.camera === 'off' ? 'You deleted a post, so texting waits for your next one. Post this too, and it can go to your chats.'
      : 'You deleted a post, so messages wait for your next one. Post something, and you can text again.';
    const act = o.action === null ? {} : { action: o.action || 'New post', onAction: o.onAction || A.post };
    return pop({ big: emo('🗑️'), title: 'Post again to keep texting', text: why, ...act, ms: 7000, ding: 'pop' });
  }
  const l = left(), e = nextGift(), has = Math.max(0, l.texts);
  const title = has > 0 ? `Only ${plural(has, 'text')} left` : 'Out of texts!';
  const more = e.texts ? `post something to get ${e.texts} more` : `posts give more again tomorrow (that’s ${GIFTS_A_DAY} today)`;
  const why = o.note ? `Sending is free, but a message with it uses a text for each chat (${need}). Send it without one, or ${more}.`
    : o.camera === 'off' && e.texts ? `Sending it to ${plural(need, 'chat')} uses ${plural(need, 'text')}. Post it too, and you get ${e.texts} more.`
    : o.camera ? `Sending it to ${plural(need, 'chat')} uses ${plural(need, 'text')}. ${e.texts ? `Posting it gives ${e.texts}, so that’s ${plural(has + e.texts, 'chat')} at most.` : `You can send it to ${plural(has, 'chat')} today.`}`
    : `${l.texts < 0 ? behind(l.texts) + ' ' : has > 0 ? `This needs ${need}. ` : ''}${e.texts ? `Post something to get ${e.texts} more texts and ${e.mins} more minutes of calls.` : `Posts give more again tomorrow: that’s ${GIFTS_A_DAY} posts today.`}`;
  const act = o.action === null || (!e.texts && !o.onAction) || (o.camera === 'off' && !e.texts) ? {} : { action: o.action || 'New post', onAction: o.onAction || A.post };
  pop({ big: emo('💬'), title, text: why, ...act, ms: 7000, ding: 'pop' });
}
// With today's gifts used up, there's no button: posts give more again tomorrow.
const postFor = what => { const e = nextGift(); return e.texts ? { line: `Post something ${what(e)}.`, action: 'New post', onAction: A.post } : { line: `Posts give more again tomorrow (that’s ${GIFTS_A_DAY} today).` }; };
export function outOfCalls() {
  const p = postFor(e => `to get ${e.mins} more minutes of calls and ${e.texts} texts`);
  pop({ big: emo('📞'), title: 'Out of call time!', text: p.line, action: p.action, onAction: p.onAction, ms: 7000, ding: 'pop' });
}
// During a call: a word near the end, at the end (a minute to post or say goodbye), and after.
export function callLow(secs) {
  const p = postFor(e => `to keep talking: ${e.mins} more minutes`);
  pop({ where: 'top', big: emo('⏳'), title: `${clock(secs)} of call time left`, text: p.line, action: p.action, onAction: p.onAction, ms: 6000, ding: 'pop' });
}
export function callOut(grace) {
  const p = postFor(() => 'to keep talking');
  pop({ where: 'top', big: emo('⏰'), title: 'Out of call time!', text: `The call ends for you in ${plural(Math.round(grace / 60), 'minute')}. ${p.line}`, action: p.action, onAction: p.onAction, ms: 8000, ding: 'pop' });
}
export function callEnded() {
  const p = postFor(e => `to get ${e.mins} more minutes, then call back`);
  pop({ big: emo('📞'), title: 'Your call time ran out', text: p.line, action: p.action, onAction: p.onAction, ms: 8000, ding: 'pop' });
}
// The first message you send: how texts work now.
function hello() {
  const l = left(), e = earn();
  pop({ where: 'top', thru: true, big: emo('💬'), title: 'Each message uses a text', text: `You have ${plural(Math.max(0, l.texts), 'text')} left. Each post gives you ${e.texts} more, and minutes of calls too.`, ms: 6500 });
}

// Writing a post, and over a limit: a friendly word about it.
const FUN = {
  emojis: [['🎉', 'Emoji party!'], ['🌈', 'So colorful!'], ['😄', 'So many feelings!']],
  words: [['✍️', 'Wordsmith alert!'], ['📖', 'That’s a whole story!'], ['🗣️', 'So much to say!']],
};
export function limitPop(kind, n = current().n) {
  const lv = levelOf(n), nx = nextOf(n), [e, title] = pick(FUN[kind]);
  const most = kind === 'emojis' ? `${lv.emojis} emojis` : `${lv.words} words`;
  const then = nx ? (kind === 'emojis' ? nx.emojis : nx.words) : 0;
  const more = nx ? ` Keep your streak going to get ${then ? `${then} ${kind}` : `no limit on ${kind}`} at day ${nx.at}.` : '';
  pop({ where: 'top', big: emo(e), title, text: `${most} is the most in a post for now.${more}`, ms: 4600, ding: 'pop' });
}

// After a post: the day's streak pop-up (the first post of the day), what the
// post gave (texts and call time), then the post's own: the more it shares,
// the more pop-ups.
export function posted({ id = '', text = '', pics = 0, video = false } = {}) {
  const open = unlock(), r = record(), got = give(id, r.n), again = open ? 'Texting is back on! ' : '';
  const gift = got ? [{ size: 'mid', ms: 2600, ding: 'pop', big: emo('🎁'), title: giftShort(got), text: `${again}For messages and calls. ${nextOf(r.n)?.texts ? 'A longer streak gives more for each post.' : ''}`.trim() }]
    : got === 0 ? [{ size: 'small', ms: 3200, big: emo('🎁'), title: `That’s ${GIFTS_A_DAY} posts today`, text: `${again}Posts give texts and call time again tomorrow.` }]
    : open ? [{ size: 'small', ms: 2600, ding: 'pop', big: emo('💬'), title: 'Texting is back on', text: 'Thanks for posting.' }] : [];
  const list = [...(r.first ? [streakPop(r)] : []), ...gift, ...rewards({ w: words(text), pics, video })];
  pops(list);
  return { ...r, gift: got ? { texts: got.texts, mins: got.mins } : null, pops: list.length };
}
function streakPop(r) {
  const n = r.n, big = `<span class="spop-fl">${flame('on', true)}<b>${n}</b></span>`;
  if (r.up) {
    const what = r.up.texts ? `You unlocked ${limitText(r.up)} in a post, and each post gives ${giftText(r.up)}.` : 'You unlocked no limits at all: posts, texts and calls.';
    return { size: 'big', big, title: `${n} days in a row! 🎉`, text: `${what} You’re a ${r.up.name} now!`, fx: 'confetti', ding: 'up', ms: 5200 };
  }
  const nx = nextOf(n), to = nx ? ` ${plural(nx.at - n, 'more day')} to unlock ${nx.texts ? `${limitText(nx)}, and ${nx.texts} texts a post` : 'no limits at all'}.` : '';
  if (n === 1) return { size: 'big', big, title: r.again ? 'A new streak begins!' : 'Your streak begins!', text: `Post again tomorrow to make it 2.${to}`, fx: 'streak', ding: 'day', ms: 4200 };
  return { size: 'big', big, title: `Day ${n}! Your streak is on 🔥`, text: `Come back tomorrow to make it ${n + 1}.${to}`, fx: 'streak', ding: 'day', ms: 4200 };
}
// What a post earns: a photo or video and the details you share each add one,
// and both together one more. A quick line still gets a small one.
export function rewards({ w = 0, pics = 0, video = false }) {
  const out = [], media = video || pics >= 2 ? 2 : pics, detail = w >= 25 ? 2 : w >= 10 ? 1 : 0;
  if (video) out.push({ big: emo('🎬'), title: 'Video bonus!', text: 'Your friends get to see it move.' });
  else if (pics >= 2) out.push({ big: emo('🖼️'), title: 'Album bonus!', text: `${pics} photos in one post.` });
  else if (pics === 1) out.push({ big: emo('📸'), title: 'Photo bonus!', text: 'A picture says a lot.' });
  if (detail === 2) out.push({ big: emo('✍️'), title: 'Storyteller bonus!', text: `${w} words: you shared the details.` });
  else if (detail === 1) out.push({ big: emo('✨'), title: 'Detail bonus!', text: 'A few words more make a better post.' });
  if (media + detail >= 3) out.push({ size: 'big', big: emo('🌟'), title: 'Super post!', text: 'Pictures and the story: the best kind of post.', fx: 'confetti', ding: 'up', ms: 3200 });
  if (!out.length) out.push({ size: 'small', big: emo('✨'), title: 'Posted!', text: 'A photo or a few more words earn bonus pop-ups.' });
  return out.map(x => ({ size: 'mid', ms: 2400, ding: 'pop', ...x }));
}

// While harmonie is open: a word before the streak runs out, and once when it has.
export function check(t = Date.now()) {
  const c = current(t), s = load(), h = new Date(t).getHours();
  if (c.gone) {
    store({ ...s, ended: s.last });
    return pop({ big: `<span class="spop-fl">${flame('off', true)}</span>`, title: `Your ${c.gone}-day streak ended`,
      text: `Posts are back to ${limitText(LEVELS[0])}, and each gives ${giftText(LEVELS[0])}. Post today to start a new one!`, action: 'New post', onAction: A.compose, ms: 7000 });
  }
  if (!c.risk) return;
  const left = Math.max(1, Math.ceil((dateOf(c.today).setDate(dateOf(c.today).getDate() + 1) - t) / 36e5));
  if (h >= 21 && s.late !== c.today) {
    store({ ...s, late: c.today, told: c.today });
    return pop({ big: emo('⏳'), title: `Under ${plural(left, 'hour')} left!`, text: `Post before midnight to keep your ${c.n}-day streak.`, action: 'New post', onAction: A.compose, ms: 7000, ding: 'pop' });
  }
  if (h >= 17 && s.told !== c.today) {
    store({ ...s, told: c.today });
    return pop({ big: `<span class="spop-fl">${flame('risk', true)}<b>${c.n}</b></span>`, title: `Keep your ${c.n}-day streak going!`, text: 'Post something today: a photo, a thought, anything.', action: 'New post', onAction: A.compose, ms: 7000, ding: 'pop' });
  }
}

/* ---------- the streak sheet ---------- */

export function open() {
  const c = current(), lv = c.level, from = dateOf(c.today);
  const strip = Array.from({ length: 14 }, (_, i) => {
    const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() - 13 + i), k = dayOf(d.getTime()), on = c.days.includes(k);
    const name = d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
    return `<li class="${on ? 'on' : ''}${k === c.today ? ' now' : ''}" title="${esc(name)}${on ? ': you posted' : ''}"><i>${esc(d.toLocaleDateString(undefined, { weekday: 'narrow' }))}</i><b>${on ? flame('on') : ''}</b></li>`;
  }).join('');
  const status = c.done ? `You posted today. Come back tomorrow to make it ${c.n + 1}.`
    : c.n ? 'Post today to keep it. It ends at midnight.' : 'Post today to start one. Your limits grow as your streak does.';
  const el = sheet(`
    <div class="st-top"><span class="spop-fl">${flame(state(c), true)}${c.n ? `<b>${c.n}</b>` : ''}</span>
      <div><h2>${c.n ? `${c.n}-day streak` : 'No streak yet'}</h2><p>${esc(status)}</p></div></div>
    <ol class="st-days" aria-label="The last two weeks">${strip}</ol>
    <p class="fine st-best">Best streak: ${plural(c.best, 'day')}. You’re a ${lv.name}${c.next ? `: ${plural(c.next.at - c.n, 'more day')} to ${c.next.name}` : ''}.</p>
    <h3>Texts and calls</h3>
    <div class="st-bank">${icon('chat')}<span><b>${esc(bankText())}</b><small>${lv.texts ? `Each message uses a text, and calls use call time. Each post gives you ${esc(giftText(lv))} (up to ${GIFTS_A_DAY} posts a day). Deleting a post takes them back, and texting waits until you post again.` : 'You’re a Legend: no limits on texts or calls. Deleting a post still means posting again before you text.'}</small></span></div>
    <h3>What grows with your streak</h3>
    <ol class="st-levels">${LEVELS.map(l => `<li class="${l.at <= c.n ? 'got' : ''}${l === lv ? ' now' : ''}">
      <span class="st-at">${l.at ? `Day ${l.at}` : 'Start'}</span><b>${l.name}</b><span class="st-lim">${limitShort(l)}<small>${esc(giftShort(l))}${l.texts ? ' a post' : ''}</small></span>${icon(l.at <= c.n ? 'check' : 'lock')}</li>`).join('')}</ol>
    <h3>Bonus pop-ups</h3>
    <p class="st-p">Every post gets a pop-up. Share more and you get more: a photo or a video, a post with the details (10 words or more, the most with 25), and both together.</p>
    <p class="fine block">Post at least once a day (words, a photo or a video) to keep your streak. Miss a day and it starts again from 1, and so do your limits and what each post gives. Texts and call time you have stay yours. Your streak stays on this device and in your backups. Friends don’t see it.</p>
    <div class="actions">${c.done ? '' : '<button type="button" class="btn" data-snew>New post</button>'}<button type="button" class="btn primary" data-close>Done</button></div>`, { cls: 'streaksheet' });
  el.querySelector('[data-snew]')?.addEventListener('click', () => { closeSheet(); A.compose(); });
  return el;
}
