// How long a password would hold on a stolen device.
//
// What harmonie keeps is locked with a key made from your password (PBKDF2,
// 600 000 rounds). Someone who copies the device's data, or a backup file, can
// try passwords on a fast computer: about 10 000 a second, starting with the
// ones people use most. This counts how many tries yours would take, the way
// such a search goes (after zxcvbn): common passwords, words and names, with
// capitals or with numbers for letters (p4ssw0rd), years and dates, runs like
// 1234 or qwerty, repeats, and whatever is left letter by letter.
//
// The lists (js/pwlists.txt) are loaded only when a password is chosen.

const RATE = 1e4;  // tries a second
export const BLOCK = 1e5; // fewer tries than this (ten seconds): not allowed

let lists = null, loading = null;
export function load() {
  if (lists) return Promise.resolve(lists);
  return loading ||= fetch(new URL('./pwlists.txt', import.meta.url))
    .then(r => (r.ok ? r.text() : Promise.reject(new Error(r.status))))
    .then(t => (lists = parse(t)))
    .catch(() => { loading = null; return null; });
}
export const ready = () => !!lists;

function parse(t) {
  const l = { pw: new Map(), words: new Map(), names: new Map(), phrase: [] };
  let into = l.pw;
  for (const line of t.split('\n')) {
    if (!line || line.startsWith('# ')) continue;
    if (line === '--words--') { into = l.words; continue; }
    if (line === '--names--') { into = l.names; continue; }
    if (line === '--phrase--') { into = null; continue; }
    if (into) { if (!into.has(line)) into.set(line, into.size + 1); } else l.phrase.push(line);
  }
  return l;
}

/* ---------- counting the tries ---------- */

const LEET = { 4: 'a', '@': 'a', 8: 'b', '(': 'c', 3: 'e', 6: 'g', 9: 'g', 1: 'i', '!': 'i', '|': 'i', 0: 'o', 5: 's', $: 's', 7: 't', '+': 't', 2: 'z' };
const ROWS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm', '1234567890', 'qwertzuiop', 'azertyuiop', 'qsdfghjklm', 'wxcvbn', '1qaz2wsx3edc4rfv5tgb6yhn7ujm', 'zaq1xsw2cde3vfr4bgt5nhy6mju7'];
const YEAR = new Date().getFullYear();

const cls = c => (/[a-z]/.test(c) ? 26 : /[A-Z]/.test(c) ? 26 : /[0-9]/.test(c) ? 10 : /[\x20-\x7e]/.test(c) ? 33 : 100);
// Letter by letter: every kind of character in the part counts.
function brute(s) {
  const kinds = new Map();
  for (const c of s) kinds.set(cls(c) === 26 ? (/[a-z]/.test(c) ? 'a' : 'A') : cls(c), cls(c));
  const card = [...kinds.values()].reduce((a, b) => a + b, 0);
  return Math.max(card ** [...s].length, 10);
}
// Capitals add a few tries: First, ALL, or a handful of others.
function capitals(s) {
  const up = (s.match(/[A-Z]/g) || []).length, low = (s.match(/[a-z]/g) || []).length;
  if (!up) return 1;
  if (/^[A-Z][^A-Z]*$/.test(s) || /^[^A-Z]*[A-Z]$/.test(s) || !low) return 2;
  let n = 0;
  for (let i = 1; i <= Math.min(up, low); i++) n += choose(up + low, i);
  return Math.max(n, 2);
}
function choose(n, k) { let r = 1; for (let i = 1; i <= k; i++) r = r * (n - k + i) / i; return r; }

// What a part could be, as a number of tries (the smallest that fits).
function part(s, l, extra) {
  const low = s.toLowerCase(), n = [...s].length;
  let g = Infinity, why = '';
  const take = (x, w) => { if (x < g) { g = x; why = w; } };
  const look = (word, factor, w) => {
    if (extra.has(word)) take(factor * 1, 'yours');
    if (!l) return;
    const r = Math.min(word.length >= 4 ? l.pw.get(word) || Infinity : Infinity, l.words.get(word) || Infinity, l.names.get(word) || Infinity);
    if (r < Infinity) take(r * factor, l.pw.get(word) === r ? 'common' : w);
  };
  if (n >= 3) {
    const cap = capitals(s);
    look(low, cap, 'word');
    look([...low].reverse().join(''), cap * 2, 'word');
    if (/[0-9@!|$+(]/.test(low)) {
      const subs = [...low].filter(c => LEET[c]).length;
      for (const one of ['i', 'l']) {
        const plain = [...low].map(c => (c === '1' ? one : LEET[c] || c)).join('');
        if (plain !== low) look(plain, cap * 2 ** Math.min(subs, 4), 'word');
      }
    }
  }
  // Repeats: aaaa, abcabc.
  for (let k = 1; k <= n / 2; k++) {
    if (n % k) continue;
    const base = s.slice(0, k);
    if (base.repeat(n / k) === s) { take(Math.min(part(base, l, extra).g, brute(base)) * (n / k), 'repeat'); break; }
  }
  if (n >= 3) {
    // Runs: abcd, 9876.
    const d = s.charCodeAt(1) - s.charCodeAt(0);
    if (Math.abs(d) === 1 && [...s].every((c, i) => !i || s.charCodeAt(i) - s.charCodeAt(i - 1) === d)) {
      take((/^[a0z19]/i.test(s) ? 4 : /\d/.test(s[0]) ? 10 : 26) * n * (d < 0 ? 2 : 1), 'run');
    }
    // Along the keyboard: qwerty, asdf, 1qaz2wsx.
    if (n >= 4 && ROWS.some(r => r.includes(low) || [...r].reverse().join('').includes(low))) take(40 * n, 'keys');
  }
  // Years and dates.
  if (/^(19|20)\d\d$/.test(s)) take(Math.max(Math.abs(+s - YEAR), 20), 'year');
  if (/^\d{1,2}[-/.]?\d{1,2}[-/.]?(\d{2}|\d{4})$/.test(s) && n >= 4) take(36500 * (/[-/.]/.test(s) ? 4 : 1), 'date');
  if (/^\d+$/.test(s)) take(10 ** n, 'digits');
  take(brute(s), 'random');
  return { g, why };
}

// The fewest tries over every way to cut the password into parts. Each part
// multiplies the tries; so does the order they come in (k parts: k!).
function estimate(pw, extra) {
  const l = lists, ch = [...pw], n = ch.length;
  const best = [{ lg: 0, k: 0, why: [] }];
  for (let j = 1; j <= n; j++) {
    let b = null;
    for (let i = Math.max(0, j - 30); i < j; i++) {
      const prev = best[i];
      if (!prev) continue;
      const m = part(ch.slice(i, j).join(''), l, extra);
      const lg = prev.lg + Math.log10(m.g) + Math.log10(prev.k + 1);
      if (!b || lg < b.lg) b = { lg, k: prev.k + 1, why: [...prev.why, m.why] };
    }
    best[j] = b;
  }
  const r = best[n] || { lg: 0, why: [] };
  return { lg: r.lg, why: r.why };
}

const SPAN = [[60, 'second'], [60, 'minute'], [24, 'hour'], [30.4, 'day'], [12, 'month'], [100, 'year'], [Infinity, 'century']];
export function span(secs) {
  if (secs < 1) return 'less than a second';
  let v = secs;
  for (const [n, unit] of SPAN) {
    if (v < n || unit === 'century') {
      const x = Math.round(v);
      if (unit === 'century') return x >= 10 ? 'centuries' : x <= 1 ? 'about a century' : `about ${x} centuries`;
      return x <= 1 ? `about a${unit === 'hour' ? 'n' : ''} ${unit}` : `about ${x} ${unit}s`;
    }
    v /= n;
  }
  return 'centuries';
}

// { tries (log10), level 0..4, block, text, hint }. extra: words that are
// yours (your name), which a search would try first.
export function check(pw, extra = []) {
  const words = new Set(['harmonie', 'harmony', ...extra.map(w => String(w).toLowerCase()).flatMap(w => [w, ...w.split(/[^\p{L}\p{N}]+/u)]).filter(w => w.length >= 3)]);
  const { lg, why } = estimate(pw, words);
  const secs = 10 ** lg / RATE;
  const level = lg < 5 ? 0 : lg < 8 ? 1 : lg < 10 ? 2 : lg < 13 ? 3 : 4;
  const t = span(secs), has = w => why.includes(w), wordy = why.filter(w => w === 'word' || w === 'common').length;
  const reason = why.length === 1 && has('common') ? 'It’s one of the passwords people use most.'
    : has('yours') ? 'It’s built on your name or harmonie’s, which a search tries first.'
      : has('keys') || has('run') ? 'Runs like 1234 or qwerty are tried early.'
        : has('repeat') ? 'Repeats are tried early.'
          : wordy && wordy <= 2 ? 'Common words and passwords, with a few extras, are tried early.'
            : has('year') || has('date') ? 'Years and dates are tried early.' : '';
  const text = [
    `Too easy to guess: on a stolen phone it would hold for ${t}.`,
    `Weak: on a stolen phone it would hold for ${t}.`,
    `Fair: on a stolen phone it would hold for ${t}.`,
    `Good: on a stolen phone it would hold for ${t}.`,
    `Strong: on a stolen phone it would hold for ${t}.`,
  ][level];
  return { lg, level, block: lg < Math.log10(BLOCK), text, hint: level <= 2 ? `${reason ? reason + ' ' : ''}Three or four random words make a strong password that’s easy to remember.`.trim() : '' };
}

// Four random words from 2048: 2^44 tries, decades of searching at 10 000 a second.
export function suggest() {
  const w = lists?.phrase || [];
  if (w.length < 2048) return '';
  const r = crypto.getRandomValues(new Uint32Array(4));
  return [...r].map(x => w[x % 2048]).join(' ');
}
