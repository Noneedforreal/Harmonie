// Posts streak: how many days in a row you've posted, the pop-ups that cheer
// you on, and the limits that grow with your streak (emojis and words in a
// post). Every post earns pop-ups: the more it shares (more words, a photo, a
// video), the more of them. It all stays on this device, in your settings, so
// it goes with your backups and when you move to another device. Friends
// don't see it.
//
// To change the rewards: LEVELS (the limits at each streak length) and
// rewards() (the pop-ups a post earns).

import { esc, icon, sheet, closeSheet, tone } from './ui.js';

let A = { get: () => null, set: () => {}, compose: () => {}, fx: () => true, play: () => {}, sounds: () => false, mine: () => [] };
export function init(hooks) { A = { ...A, ...hooks }; }

/* ---------- the limits, growing with the streak ---------- */

// From each streak length on: the most emojis and words in a post (0: no limit).
export const LEVELS = [
  { at: 0, name: 'Spark', emojis: 10, words: 50 },
  { at: 3, name: 'Flame', emojis: 15, words: 80 },
  { at: 7, name: 'Blaze', emojis: 25, words: 120 },
  { at: 14, name: 'Bonfire', emojis: 40, words: 200 },
  { at: 30, name: 'Wildfire', emojis: 60, words: 300 },
  { at: 100, name: 'Legend', emojis: 0, words: 0 },
];
export const levelOf = n => LEVELS.filter(l => l.at <= n).at(-1);
const nextOf = n => LEVELS.find(l => l.at > n) || null;
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const limitText = l => (!l.emojis && !l.words ? 'no limits on emojis or words'
  : `${l.emojis ? `${l.emojis} emojis` : 'any number of emojis'} and ${l.words ? `${l.words} words` : 'any number of words'}`);
const limitShort = l => (!l.emojis && !l.words ? 'No limits' : `${l.emojis ? `${l.emojis} emojis` : 'Any emojis'} · ${l.words ? `${l.words} words` : 'any words'}`);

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
// days you posted lately (for the calendar), and which reminders were shown.
const int = x => (Number.isSafeInteger(x) && x > 0 ? Math.min(x, 1e6) : 0);
const day = x => (typeof x === 'string' && DAY.test(x) ? x : '');
function load() {
  const o = A.get();
  const s = o && typeof o === 'object' ? o : {};
  return {
    n: int(s.n), best: int(s.best), last: day(s.last), told: day(s.told), late: day(s.late), ended: day(s.ended),
    days: Array.isArray(s.days) ? [...new Set(s.days.filter(day))].sort().slice(-60) : [],
  };
}
const store = s => A.set({ ...s });

// The first time: the days you already posted count.
export function start() {
  if (A.get()) return;
  const days = [...new Set((A.mine() || []).filter(Number.isFinite).map(t => dayOf(t)))].sort().slice(-60);
  const s = { n: 0, best: 0, last: '', told: '', late: '', ended: '', days };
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
  return `<button type="button" class="pstreak ${state(c)}" data-pstreak>${flame(state(c))}<span class="tx">${words}</span>${icon('fwd')}</button>`;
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
  el.className = `spop ${o.size || 'mid'}${o.where === 'top' ? ' at-top' : ''}`;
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

// After a post: the day's streak pop-up (the first post of the day), then the
// post's own: the more it shares, the more pop-ups.
export function posted({ text = '', pics = 0, video = false } = {}) {
  const r = record();
  const list = [...(r.first ? [streakPop(r)] : []), ...rewards({ w: words(text), pics, video })];
  pops(list);
  return { ...r, pops: list.length };
}
function streakPop(r) {
  const n = r.n, big = `<span class="spop-fl">${flame('on', true)}<b>${n}</b></span>`;
  if (r.up) return { size: 'big', big, title: `${n} days in a row! 🎉`, text: `You unlocked ${limitText(r.up)} in a post. You’re a ${r.up.name} now!`, fx: 'confetti', ding: 'up', ms: 4600 };
  const nx = nextOf(n), to = nx ? ` ${plural(nx.at - n, 'more day')} to unlock ${limitText(nx)}.` : '';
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
      text: `Posts are back to ${limitText(LEVELS[0])}. Post today to start a new one!`, action: 'New post', onAction: A.compose, ms: 7000 });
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
    <h3>Your limits grow with your streak</h3>
    <ol class="st-levels">${LEVELS.map(l => `<li class="${l.at <= c.n ? 'got' : ''}${l === lv ? ' now' : ''}">
      <span class="st-at">${l.at ? `Day ${l.at}` : 'Start'}</span><b>${l.name}</b><span class="st-lim">${limitShort(l)}</span>${icon(l.at <= c.n ? 'check' : 'lock')}</li>`).join('')}</ol>
    <h3>Bonus pop-ups</h3>
    <p class="st-p">Every post gets a pop-up. Share more and you get more: a photo or a video, a post with the details (10 words or more, the most with 25), and both together.</p>
    <p class="fine block">Post at least once a day (words, a photo or a video) to keep your streak. Miss a day and it starts again from 1, and so do your limits. Your streak stays on this device and in your backups. Friends don’t see it.</p>
    <div class="actions">${c.done ? '' : '<button type="button" class="btn" data-snew>New post</button>'}<button type="button" class="btn primary" data-close>Done</button></div>`, { cls: 'streaksheet' });
  el.querySelector('[data-snew]')?.addEventListener('click', () => { closeSheet(); A.compose(); });
  return el;
}
