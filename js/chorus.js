// Chorus: ask anything. The question goes straight from this device to a few
// open sources at once: Wikipedia, Wikidata, Wiktionary, research papers (through
// OpenAlex) and readers' comments on Hacker News. It also searches the whole web
// through harmonie's search helper, which reads the top pages (see pages.js).
// Chorus works out what kind of answer the question wants (a number, a date, a
// name, a list, steps, a comparison), lets every source vote for an answer,
// shows how many of them agree, and which of them you can trust most. Sums are
// worked out right here.
//
// How it checks: for numbers and dates, whether a source gives the same one
// (allowing for rounding and for feet or metres). For names, whether it names
// the same person or place. For lists, whether pages list the same things.
// Otherwise, whether it uses the same key words. That is a quick check, not a
// fact-checker, and the page says so.

import { $, esc, icon, toast, sheet } from './ui.js';
import { search as helperSearch, read as readPage, decode as decodePage, hostOf, whyOf, noHandlers } from './pages.js';
import { creditPics, creditHtml, WIKI_TEXT } from './credits.js';

let A = null; // what the app lends (see app.js)
const C = { n: 0, q: '', res: null, ctl: null, recent: [], webOff: 0 };
const WIKI = 'https://en.wikipedia.org/w/api.php', WD = 'https://www.wikidata.org/w/api.php';
const TIMEOUT = 8000;
// Wikipedia's pictures are shown only with their author and license, from
// Commons (credits.js), asked alongside Wikidata. A picture whose credit isn't
// back in this time is left out, so the answer never waits long for it.
const PIC_MS = 2500;

export function init(hooks) {
  A = hooks;
  const root = $('#chorus');
  root.addEventListener('submit', e => { e.preventDefault(); if (e.target.id === 'chForm') ask($('#chQ').value); });
  root.addEventListener('click', onClick);
  root.addEventListener('input', e => { if (e.target.id === 'chQ') $('#chX').hidden = !e.target.value; });
  A.load().then(v => { if (Array.isArray(v?.recent)) C.recent = v.recent.filter(x => typeof x === 'string').slice(0, 8); if (!C.res && !C.ctl) idle(); }).catch(() => {});
}

export function show(o = {}) {
  const root = $('#chorus');
  if (!root.firstElementChild) {
    root.innerHTML = `<div class="ch-in">
      <form id="chForm" class="ch-form" role="search" autocomplete="off">
        <span class="ch-gl">${icon('search')}</span>
        <input id="chQ" class="ch-q" type="search" enterkeyhint="search" placeholder="Ask anything" aria-label="Ask Chorus anything" maxlength="200">
        <button type="button" id="chX" class="ib sm" aria-label="Clear" hidden>${icon('x')}</button>
        <button type="submit" class="btn primary ch-go">Ask</button>
      </form>
      <div id="chOut" class="ch-out" aria-live="polite"></div>
    </div>`;
    idle();
  }
  if (o.q) ask(o.q);
  else if (!C.res && !C.ctl) requestAnimationFrame(() => $('#chQ')?.focus({ preventScroll: true }));
}
export function hidden() {}
export function shown() {}

/* ---------- the page ---------- */

const EXAMPLES = ['How tall is Mount Everest?', 'What is a black hole?', 'Who painted the Mona Lisa?', 'When did the Titanic sink?', 'Which is bigger, Canada or Russia?', 'How to boil an egg', 'Define serendipity', '15% of 80'];
export const mark = () => `<svg class="ch-mark" viewBox="0 0 48 48" aria-hidden="true"><circle cx="17" cy="20" r="11"/><circle cx="31" cy="20" r="11"/><circle cx="24" cy="31" r="11"/></svg>`;

function idle() {
  const out = $('#chOut');
  if (!out) return;
  C.res = null;
  out.innerHTML = `<section class="ch-hello">
    ${mark()}
    <h2>Ask anything</h2>
    <p>Chorus asks several sources at once, gives you the answer, and shows how many of them agree and which you can trust most.</p>
    <div class="ch-ex">${EXAMPLES.map(x => `<button type="button" class="chip" data-ask="${esc(x)}">${esc(x)}</button>`).join('')}</div>
    ${C.recent.length ? `<div class="ch-recent"><h3><span>Recent</span><button type="button" class="link" data-clear>Clear</button></h3>
      ${C.recent.map(x => `<button type="button" class="ch-r" data-ask="${esc(x)}">${icon('clock')}<span>${esc(x)}</span></button>`).join('')}</div>` : ''}
    <button type="button" class="link ch-howl" data-how>How Chorus works</button>
  </section>`;
}

function waiting(q, jobs) {
  $('#chOut').innerHTML = `<section class="ch-wait">
    <p class="ch-asked">${esc(q)}</p>
    <div class="ch-srcs">${jobs.map(j => `<span class="ch-s" data-s="${j.k}"><i></i>${esc(j.name)}</span>`).join('')}</div>
    <div class="skel"></div><div class="skel"></div><div class="skel short"></div>
  </section>`;
}
const tick = (k, ok) => { const el = $(`#chOut .ch-s[data-s="${k}"]`); if (el) el.classList.add(ok ? 'ok' : 'no'); };

function onClick(e) {
  const b = e.target.closest('button');
  if (!b) return;
  const d = b.dataset;
  if (b.id === 'chX') { $('#chQ').value = ''; b.hidden = true; $('#chQ').focus(); if (!C.ctl) idle(); return; }
  if (d.ask) { $('#chQ').value = d.ask; return ask(d.ask); }
  if ('again' in d) return ask(C.q);
  if ('how' in d) return how();
  if ('clear' in d) { C.recent = []; A.save({ recent: [] }); idle(); return; }
  if ('share' in d && C.res) return A.share(shareText(C.res), 'Send this answer');
  if ('copy' in d && C.res) { navigator.clipboard?.writeText(shareText(C.res)).then(() => toast('Copied'), () => toast('Couldn’t copy')); return; }
  if ('home' in d) return idle();
}

function remember(q) {
  C.recent = [q, ...C.recent.filter(x => x.toLowerCase() !== q.toLowerCase())].slice(0, 8);
  A.save({ recent: C.recent });
}

/* ---------- asking ---------- */

export async function ask(raw) {
  const q = String(raw || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  if (!q) return;
  const n = ++C.n;
  C.ctl?.abort();
  const ctl = C.ctl = new AbortController(), sig = ctl.signal;
  C.q = q;
  const inp = $('#chQ');
  if (inp) { inp.value = q; inp.blur(); $('#chX').hidden = false; }
  remember(q);
  const done = (res, extra) => { if (n !== C.n) return; if (!extra?.pending) C.ctl = null; C.res = res; render(res, extra); };
  const sum = calc(q);
  if (sum) return done(sum);
  const site = asSite(q);
  if (site) return done({ kind: 'site', q, url: site });
  if (navigator.onLine === false) return done({ kind: 'offline', q });
  const qa = analyze(q);
  const jobs = [];
  if (qa.type === 'compare') {
    // Each side looked up on its own.
    const side = t => ({ ...qa, topic: t, tStems: [...stems(t)], full: '', loose: false });
    const tag = k => r => r.map(d => ({ ...d, side: k }));
    const wa = wikipedia(side(qa.a), sig), wb = wikipedia(side(qa.b), sig);
    jobs.push({ k: 'wikipedia', name: 'Wikipedia', p: Promise.all([wa.then(tag('a'), () => []), wb.then(tag('b'), () => [])]).then(([x, y]) => { if (!x.length && !y.length) throw new Error('none'); return creditPics([...x.slice(0, 2), ...y.slice(0, 2)], sig, PIC_MS); }) });
    jobs.push({ k: 'wikidata', name: 'Wikidata', p: Promise.all([
      wa.then(r => wikidata(side(qa.a), r, sig)).then(tag('a'), () => []), wb.then(r => wikidata(side(qa.b), r, sig)).then(tag('b'), () => []),
    ]).then(([x, y]) => [...x, ...y]) });
  } else {
    const wp = wikipedia(qa, sig);
    jobs.push({ k: 'wikipedia', name: 'Wikipedia', p: wp.then(r => creditPics(r, sig, PIC_MS)) }, { k: 'wikidata', name: 'Wikidata', p: wp.then(r => wikidata(qa, r, sig)) });
  }
  if (qa.word) jobs.push({ k: 'wiktionary', name: 'Wiktionary', p: wiktionary(qa, sig) });
  jobs.push({ k: 'research', name: 'Research', p: research(qa, sig) }, { k: 'hn', name: 'Hacker News', p: hackerNews(qa, sig) });
  const web = A.helper && C.webOff < Date.now() ? { k: 'web', name: 'The web', p: webDocs(qa, sig) } : null;
  if (web) jobs.push(web);
  waiting(q, jobs);
  const settle = j => j.p.then(r => { tick(j.k, r.length); return r; }, () => { tick(j.k, false); return []; });
  const webP = web && settle(web);
  const base = (await Promise.all(jobs.filter(j => j !== web).map(settle))).flat();
  if (n !== C.n) return;
  const none = () => done({ kind: navigator.onLine === false ? 'offline' : 'none', q, fixed: qa.fixed || '', links: [] });
  if (!web) return base.length ? done(solve(qa, base)) : none();
  // The web takes a few seconds: if it isn't back soon, show what the others say meanwhile.
  let pagesGot = await Promise.race([webP, new Promise(r => setTimeout(() => r(null), 1800))]);
  if (n !== C.n) return;
  if (pagesGot === null) {
    if (base.length) done(solve(qa, base), { pending: true });
    pagesGot = await webP;
    if (n !== C.n) return;
  }
  const docs = [...base, ...pagesGot];
  return docs.length ? done(solve(qa, docs)) : none();
}

// The web: harmonie's search helper searches, and brings back the top pages,
// which are read here (see pages.js). If the helper isn't set up or doesn't
// answer, Chorus leaves the web out for a while and uses its other sources.
const BLOCKED_PAGE = /^(just a moment|attention required|access denied|forbidden|403\b|404\b|page not found|not found|are you a (robot|human)|verify(ing)? you are (a )?human|security check|one more step|captcha|please enable (javascript|cookies)|enable javascript|robot check|request blocked|too many requests)/i;
async function webDocs(qa, signal) {
  let r;
  try { r = await helperSearch(A.helper, qa.web, { signal, n: 6, skip: 'wikipedia.org,wikidata.org,wiktionary.org' }); }
  catch (e) {
    if (!signal.aborted) C.webOff = Date.now() + (e.status === 429 ? 60e3 : 10 * 60e3);
    throw e;
  }
  const docs = [];
  for (const p of r.pages) {
    await new Promise(res => setTimeout(res, 0)); // a breath between pages, so the screen stays smooth
    if (signal.aborted) return [];
    let pg = null;
    try { pg = readPage(decodePage(p.bytes, p.type), p.url); } catch {}
    // Pages with next to nothing on them (they need JavaScript, or are a robot check).
    if (!pg || pg.textLen < 120 || BLOCKED_PAGE.test(pg.title)) continue;
    const res = r.results.find(x => x.url === p.url) || r.results[p.i] || {};
    const host = hostOf(p.url);
    docs.push({
      src: 'web', site: pg.site || host, kind: pg.kind, title: pg.title || res.title || host, desc: pg.desc, url: p.url, date: pg.date, host,
      text: pg.parts.map(x => x.t).join(' '), parts: pg.parts, lists: pg.lists, steps: pg.steps,
      trust: pg.trust, why: whyOf(pg.kind), rank: p.i, by: r.engine,
    });
  }
  // The rest of the results, to look at yourself.
  const read = new Set(docs.map(d => d.url));
  for (const x of r.results) {
    if (read.has(x.url) || /(^|\.)wikipedia\.org$/.test(hostOf(x.url))) continue;
    docs.push({ src: 'link', web: true, site: hostOf(x.url), kind: 'Search result', title: x.title, url: x.url, text: '', snippet: x.snippet, trust: 0, by: r.engine });
  }
  return docs;
}

async function getJson(url, signal, ms = TIMEOUT) {
  const ctl = new AbortController(), stop = () => ctl.abort();
  const t = setTimeout(stop, ms);
  signal?.addEventListener('abort', stop, { once: true });
  try {
    const r = await fetch(url, { signal: ctl.signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } finally {
    clearTimeout(t);
    signal?.removeEventListener('abort', stop);
  }
}
const qs = o => new URLSearchParams(o).toString();

// Text from a bit of HTML, without running or loading any of it.
const parser = typeof DOMParser !== 'undefined' ? new DOMParser() : null;
export function strip(html) {
  if (!html) return '';
  if (!/[<&]/.test(html)) return String(html).replace(/\s+/g, ' ').trim();
  const d = parser.parseFromString(`<body>${noHandlers(html)}</body>`, 'text/html');
  d.querySelectorAll('br,p,li,div,dd,dt').forEach(x => x.append(' '));
  return (d.body.textContent || '').replace(/\s+/g, ' ').trim();
}
export const safeUrl = u => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.href : ''; } catch { return ''; } };
const host = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };

/* ---------- words, numbers and sentences ---------- */

const STOP = new Set(`a an the of in on at to for from by with about as is are was were be been being am do does did done doing have has had having i me my mine you your yours he him his she her hers it its we us our they them their theirs this that these those what which who whom whose when where why how there here can could should would will shall may might must not no nor yes and or but if then so than too very just also into onto over under up down out off again more most some any each other such only own same both few all much many please tell explain define definition meaning mean means does did whats who's what's it's that's let's get got gets make made makes go goes went gone come came say says said like one ones lot lots really actually`.split(/\s+/));
// Words that say little about what a sentence claims.
const FILLER = new Set(`known called used use uses using often usually include includes including included part parts many several various large small high low new old first second third last world time times year years number numbers way ways form forms type types kind kinds state states area areas group groups system systems people person thing things place places set became become becomes based well since however although though within without around among between during after before early late later according even still less least another different every either neither nothing something anything everything able capable possible possess possessing enough often generally typically commonly main major known name named names term terms refer refers referred considered regarded described describe describes also around about approximately roughly nearly almost largest smallest highest lowest`.split(/\s+/));
const NEG = /\b(no|not|never|none|cannot|can't|cant|isn't|aren't|wasn't|weren't|doesn't|don't|didn't|won't|without|neither|nor|false|myth|untrue)\b/i;

const WORD = /[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu;
export const words = t => (String(t).toLowerCase().match(WORD) || []).map(w => w.replace(/['’]s$/, '').replace(/['’]/g, ''));
// A crude stem: plurals off, then the first five letters ("vaccines" and "vaccination" meet).
export function stem(w) {
  if (w.length > 4 && w.endsWith('ies')) w = w.slice(0, -3) + 'y';
  else if (w.length > 3 && w.endsWith('s') && !/(ss|us|is)$/.test(w)) w = w.slice(0, -1);
  return w.length > 5 ? w.slice(0, 5) : w;
}
const stems = t => new Set(words(t).filter(w => !STOP.has(w)).map(stem));
const keyStems = t => [...new Set(words(t).filter(w => !STOP.has(w) && !FILLER.has(w) && w.length > 2 && !/^\d/.test(w)).map(stem))];

// Splits text into sentences, without breaking at "Mt." or "U.S." or "J. R. R.".
const ABBR = /(?:^|[\s(])(?:[A-Z]|Mr|Mrs|Ms|Dr|St|Mt|Jr|Sr|vs|etc|e\.g|i\.e|approx|ca|c|no|vol|U\.S|U\.K|Inc|Ltd|Co|Gen|Sen|Rev|Fig|al|Ft|Lt|Col|Gov|Pres|Prof|Sgt|Capt)\.$/;
export function sentences(text) {
  const t = String(text || '').replace(/\s+/g, ' ').trim(), out = [];
  const re = /[.!?]["”’')\]]*\s+(?=["“'(\[]?[\p{Lu}\p{N}])/gu;
  let start = 0, m;
  while ((m = re.exec(t))) {
    const piece = t.slice(start, m.index + 1);
    if (ABBR.test(piece)) continue;
    out.push(t.slice(start, m.index + m[0].length).trim());
    start = m.index + m[0].length;
  }
  out.push(t.slice(start).trim());
  return out.filter(s => s.length > 1);
}
// Wikipedia's first sentences carry pronunciations and other names in brackets.
export function tidy(s) {
  let t = s, prev;
  do {
    prev = t;
    t = t.replace(/\s*\((?:[^()]*?(?:[:;]|listen|pronounc|romani[sz]ed|IPA|\/[^/]+\/|[^\x00-\u024f\u1e00-\u1eff\u2000-\u206f\u2190-\u23ff°′″±×–—’‘“”…]))[^()]*?\)/gu, '');
  } while (t !== prev);
  return t.replace(/\(\s*[;,]?\s*\)/g, '').replace(/\s+([,.;:])/g, '$1').replace(/\s{2,}/g, ' ').trim();
}

const NUMW = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100, dozen: 12 };
const SCALE = { thousand: 1e3, million: 1e6, billion: 1e9, trillion: 1e12 };
// Units, in one measure per kind: metres, square kilometres, kilograms, km/h, °C.
const UNITS = [
  [/^(km²|km2|sq\.? ?km|square kilomet(?:re|er)s?)$/i, 'area', 1], [/^(sq\.? ?mi|square miles?|mi²)$/i, 'area', 2.58999],
  [/^(m²|square met(?:re|er)s?)$/i, 'area', 1e-6], [/^(km\/h|kph|kilomet(?:re|er)s per hour)$/i, 'speed', 1], [/^(mph|miles per hour)$/i, 'speed', 1.609344],
  [/^(m\/s|met(?:re|er)s per second)$/i, 'speed', 3.6], [/^(km|kilomet(?:re|er)s?)$/i, 'len', 1000], [/^(mi|miles?)$/i, 'len', 1609.344],
  [/^(m|met(?:re|er)s?)$/i, 'len', 1], [/^(ft|feet|foot)$/i, 'len', 0.3048], [/^(cm|centimet(?:re|er)s?)$/i, 'len', 0.01], [/^(mm|millimet(?:re|er)s?)$/i, 'len', 0.001],
  [/^(in|inch(?:es)?)$/i, 'len', 0.0254], [/^(kg|kilograms?)$/i, 'mass', 1], [/^(t|tonnes?|metric tons?)$/i, 'mass', 1000], [/^(lb|lbs|pounds?)$/i, 'mass', 0.453592],
  [/^(g|grams?)$/i, 'mass', 0.001], [/^(°C|degrees? Celsius|celsius)$/i, 'temp', 1], [/^(°F|degrees? Fahrenheit|fahrenheit)$/i, 'temp', 'F'],
  [/^(years?|yrs?)$/i, 'age', 1], [/^(%|percent|per cent)$/i, 'pct', 1], [/^(light[- ]years?)$/i, 'len', 9.4607e15], [/^(au|astronomical units?)$/i, 'len', 1.495978707e11],
];
const NUM_RE = /(^|[^\w.,])(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?(?:\s*(thousand|million|billion|trillion))?(?:\s*(km²|km2|sq\.? ?km|square kilomet(?:re|er)s?|sq\.? ?mi|square miles?|mi²|m²|square met(?:re|er)s?|km\/h|kph|mph|m\/s|kilomet(?:re|er)s?|km|miles?|mi|met(?:re|er)s?|m|ft|feet|foot|cm|mm|inch(?:es)?|in|kg|kilograms?|tonnes?|lbs?|pounds?|grams?|g|°C|°F|degrees? (?:Celsius|Fahrenheit)|years?|yrs?|%|percent|per cent|light[- ]years?|au)(?![\p{L}\d]))?/giu;
const MONTHS = 'january february march april may june july august september october november december'.split(' ');

// Numbers in a bit of text: { v (in its measure's unit), raw, kind, sig, year }.
export function numbers(text, wordsToo = false) {
  const out = [], t = String(text || '');
  for (const m of t.matchAll(NUM_RE)) {
    const digits = m[2].replace(/,/g, ''), frac = m[3] || '';
    let v = parseFloat(digits + frac);
    if (m[4]) v *= SCALE[m[4].toLowerCase()];
    const sig = (digits.replace(/^0+/, '') + frac.slice(1)).replace(/0+$/, '').length || 1;
    let kind = '', unit = m[5] || '';
    if (unit) {
      const u = UNITS.find(x => x[0].test(unit));
      if (u) { kind = u[1]; v = u[2] === 'F' ? (v - 32) * 5 / 9 : v * u[2]; }
    }
    const year = !unit && !m[4] && !frac && !m[2].includes(',') && digits.length === 4 && +digits >= 1000 && +digits <= 2100;
    const n = parseFloat(digits + frac) * (m[4] ? SCALE[m[4].toLowerCase()] : 1);
    out.push({ v, n, raw: m[0].slice(m[1].length).trim(), kind, sig: m[4] ? Math.min(sig, 3) : sig, year });
  }
  if (wordsToo) for (const w of words(t)) if (NUMW[w]) out.push({ v: NUMW[w], raw: w, kind: '', sig: 2, year: false });
  return out;
}
// The same number, allowing for how precisely each was written: "8,849 m" and
// "29,032 ft" both match 8,848.86 m, but 8,844.43 m does not.
export function near(a, b) {
  if (a.year || b.year) return a.year && b.year && a.v === b.v;
  if (a.kind && b.kind && a.kind !== b.kind) return false;
  if (!a.v || !b.v) return a.v === b.v;
  // One step in the last digit written (so a number cut short still matches).
  const tol = x => { const n = Math.abs(x.n ?? x.v); return n ? Math.pow(10, Math.floor(Math.log10(n)) - x.sig + 1) / n : 0; };
  return Math.abs(a.v - b.v) / Math.max(Math.abs(a.v), Math.abs(b.v)) <= Math.max(1e-4, tol(a), tol(b));
}

/* ---------- what is being asked ---------- */

const SYN = {
  tall: ['tall', 'heigh', 'high', 'eleva'], high: ['high', 'heigh', 'eleva', 'tall'], big: ['big', 'area', 'size', 'large'], large: ['large', 'area', 'size', 'big'],
  long: ['long', 'lengt'], far: ['far', 'dista', 'away'], deep: ['deep', 'depth'], old: ['old', 'age', 'born', 'found', 'built', 'aged'], heavy: ['heavy', 'weigh', 'mass'],
  fast: ['fast', 'speed'], hot: ['hot', 'tempe', 'heat'], cold: ['cold', 'tempe'], wide: ['wide', 'width'], small: ['small', 'size'],
  sink: ['sink', 'sank', 'sunk'], die: ['die', 'died', 'death', 'dead'], born: ['born', 'birth'], begin: ['begin', 'began', 'start'], start: ['start', 'began', 'begin'],
  win: ['win', 'won', 'winne'], write: ['write', 'wrote', 'writt', 'autho'], wrote: ['wrote', 'write', 'writt', 'autho'], build: ['build', 'built', 'const'], built: ['built', 'build', 'const'],
  found: ['found', 'estab'], end: ['end', 'ended', 'ende'], paint: ['paint'], painted: ['paint'], invent: ['inven'], invented: ['inven'], discover: ['disco'], discovered: ['disco'],
  people: ['peopl', 'popul', 'inhab'], population: ['popul', 'peopl', 'inhab'], live: ['live', 'popul', 'inhab'], capital: ['capit'], currency: ['curre'], language: ['langu', 'spoke'],
  height: ['heigh', 'tall', 'high', 'eleva'], elevation: ['eleva', 'heigh', 'high'], length: ['lengt', 'long'], width: ['width', 'wide'], depth: ['depth', 'deep'], weight: ['weigh', 'mass', 'heavy'],
  president: ['presi', 'head', 'leade'], ceo: ['ceo', 'chief', 'execu', 'head'], 'prime minister': ['prime', 'minis', 'premi', 'head'], founder: ['found', 'creat', 'start'],
  age: ['age', 'old', 'born', 'aged'], birthday: ['born', 'birth'], speed: ['speed', 'fast'], temperature: ['tempe', 'hot', 'cold', 'degre'], distance: ['dista', 'far', 'away'],
};
// Wikidata properties that answer an aspect.
const PROPS = [
  [/^(tall|high|height|elevation)$/, ['P2044', 'P2048']], [/^(long|length)$/, ['P2043']], [/^(wide|width)$/, ['P2049']], [/^(deep|depth)$/, ['P4511']],
  [/^(big|large|area|size)$/, ['P2046']], [/^(heavy|weigh|weight|mass)$/, ['P2067']], [/^(fast|speed)$/, ['P2052']], [/^(far|distance)$/, ['P2583']],
  [/^(people|population|inhabitants|live)$/, ['P1082']], [/^capital$/, ['P36']], [/^(currency|money)$/, ['P38']], [/^(language|languages)$/, ['P37']],
  [/^(born|birthday|birth|birthdate|date of birth)$/, ['P569', 'P19']], [/^(die|died|death)$/, ['P570', 'P20']], [/^(old|age)$/, ['P569', 'P571']],
  [/^(found|founded|established|formed|created|opened)$/, ['P571', 'P112']], [/^(invent|invented|discover|discovered|inventor)$/, ['P61', 'P575']],
  [/^(wrote|write|written|author|writer)$/, ['P50']], [/^(paint|painted|painter|sculpted|designed|creator|made)$/, ['P170']], [/^(directed|director)$/, ['P57']],
  [/^(composed|composer)$/, ['P86']], [/^(sang|sing|singer|performed|performer)$/, ['P175']], [/^(built|build|architect)$/, ['P84', 'P571']],
  [/^(president|leader|head|king|queen|ruler|monarch|emperor|head of state)$/, ['P35', 'P6']], [/^(prime minister|premier|chancellor|mayor|governor|head of government)$/, ['P6']],
  [/^(ceo|chief executive|boss)$/, ['P169']], [/^(founder|founders)$/, ['P112']], [/^(owner|owns|owned)$/, ['P127']], [/^(headquarters|hq|based)$/, ['P159']],
  [/^(coach|head coach|manager)$/, ['P286']], [/^(father|dad)$/, ['P22']], [/^(mother|mom|mum)$/, ['P25']], [/^(children|kids)$/, ['P40']],
  [/^(released|published|out)$/, ['P577']], [/^(married|wife|husband|spouse)$/, ['P26']], [/^(temperature|temp)$/, ['P2076']], [/^continent$/, ['P30']],
  [/^(time ?zone)$/, ['P421']], [/^(motto)$/, ['P1451']], [/^(anthem)$/, ['P85']], [/^(religion)$/, ['P140']], [/^(genre)$/, ['P136']], [/^(occupation|job)$/, ['P106']], [/^(nationality|citizenship)$/, ['P27']],
  [/^(sink|sank|sunk|end|ended|destroyed|closed)$/, ['P576', 'P582', 'P585']], [/^(begin|began|start|started)$/, ['P580', 'P571']],
  [/^(where|located|location)$/, ['P131', 'P17']],
];
const VERBS = new Set('sink sank end ended start started begin began die died happen happened occur occurred open opened close closed launch launched release released come came invent invented discover discovered found founded form formed build built finish finished win won born marry married start begin live lived become became land landed fall fell collapse collapsed explode exploded erupt erupted'.split(' '));
const ARTICLE = /^(the|a|an)\s+/;

// The words around a question that don't change it: "hey, can you tell me…", "…please?"
const LEAD = [
  /^(?:hey|hi|hello|yo|um+|uh+|hmm+)\b[\s,!.]*/, /^(?:ok|okay|so|well|right|alright|dear)\s*[,!.]+\s*/,
  /^(?:so|and|but|also|well|ok|okay|then)\s+(?=(?:what|who|where|when|why|how|which|is|are|was|were|can|could|do|does|did)\b)/,
  /^(?:chorus|harmonie)\b[\s,!:]*/,
  /^(?:please|pls|plz|kindly)\b[\s,]*/,
  /^(?:quick|random|simple|serious|dumb|stupid|silly) question\b[\s,:-]*/, /^question\s*[:,-]\s*/,
  /^(?:can|could|would|will) (?:you|u)(?: please| pls| plz| kindly)?(?: (?:tell|show|give|let)(?: me)?| look up| search(?: for)?| explain(?: to me)?| help me (?:understand|find(?: out)?|know|with)| find(?: out)?)\b[\s,]*/,
  /^(?:do|does) (?:you|u|anyone|anybody|somebody|someone) know\b[\s,]*/,
  /^(?:i (?:want|wanna|need|would like|'d like|d like) to (?:know|find out|learn|understand)|i(?:'m| am) (?:wondering|curious(?: about)?)|i wonder(?:ed)?|i was wondering|any ?(?:one|body) know|any idea|i have a question)\b[\s,:]*/,
  /^(?:tell me|show me|explain(?: to me)?|let me know|help me (?:understand|find out|know)|give me|search(?: for)?|look up|find out|google)\b[\s,:]*/,
];
const TAIL = /[\s,]*(?:please|pls|plz|thanks|thank you|thx|if you (?:can|know)|lol|haha|asap|\?+|!+|\.+)$/;
const CONTRACT = [
  [/\b(what|who|where|when|why|how|that|there|here)'?s\b/g, '$1 is'], [/\b(it|he|she)'s\b/g, '$1 is'],
  [/\bcan'?t\b/g, 'cannot'], [/\bwon'?t\b/g, 'will not'], [/\b(is|are|was|were|does|do|did|has|have|had|could|would|should|must|need)n'?t\b/g, '$1 not'],
  [/\b(i|you|we|they)'re\b/g, '$1 are'], [/\b(i|you|we|they)'ve\b/g, '$1 have'], [/\bi'm\b/g, 'i am'], [/\b(i|you|he|she|we|they)'ll\b/g, '$1 will'],
];

// The question as a plain question: "Hey, can you tell me what a black hole is?" → "what is a black hole".
export function clean(q) {
  let l = String(q).toLowerCase().replace(/[’‘`´]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim();
  for (const [re, to] of CONTRACT) l = l.replace(re, to);
  let prev, lead = false;
  do {
    prev = l;
    l = l.replace(TAIL, '').trim();
    for (const re of LEAD) { const x = l.replace(re, '').trim(); if (x && x !== l) { l = x; lead = true; } }
  } while (l !== prev);
  if (lead) l = l.replace(/^about\s+/, '');
  l = l.replace(/^(?:in|on|at|from|by|during) (what|which) /, '$1 ').replace(/^how come\b/, 'why');
  // "what a black hole is" → "what is a black hole".
  l = l.replace(/^what (time|day|year|date|month) it is\b/, 'what $1 is it');
  let m = l.match(/^(what|who|where|which \w+) (.+?) (is|are|was|were)$/);
  if (m && !/^(is|are|was|were)\b/.test(m[2]) && m[2].split(' ').length <= 8) l = `${m[1]} ${m[3]} ${m[2]}`;
  m = l.match(/^how (tall|high|big|large|long|far|deep|old|heavy|fast|hot|cold|wide|small|much|many) (.+?) (is|are|was|were)$/);
  if (m) l = `how ${m[1]} ${m[3]} ${m[2]}`;
  return l;
}

const COMPARE = { taller: ['tall', 1], higher: ['high', 1], bigger: ['big', 1], larger: ['large', 1], longer: ['long', 1], older: ['old', 1], heavier: ['heavy', 1], faster: ['fast', 1],
  deeper: ['deep', 1], wider: ['wide', 1], hotter: ['hot', 1], warmer: ['hot', 1], colder: ['hot', -1], smaller: ['big', -1], shorter: ['tall', -1], younger: ['old', -1], lighter: ['heavy', -1],
  slower: ['fast', -1], shallower: ['deep', -1], narrower: ['wide', -1], further: ['far', 1], farther: ['far', 1], closer: ['far', -1], nearer: ['far', -1],
  'more populous': ['people', 1], 'less populous': ['people', -1] };
const isComp = w => !!COMPARE[w] || /^(more|less) \w+$/.test(w) || /^(better|worse|best)$/.test(w);
const KIND_OF = { tall: 'len', high: 'len', height: 'len', elevation: 'len', long: 'len', length: 'len', far: 'len', distance: 'len', deep: 'len', depth: 'len', wide: 'len', width: 'len',
  heavy: 'mass', weight: 'mass', mass: 'mass', fast: 'speed', speed: 'speed', hot: 'temp', cold: 'temp', temperature: 'temp', old: 'age', age: 'age', area: 'area' };
const NUMERIC = /^(height|elevation|length|width|depth|area|size|weight|mass|speed|population|people|inhabitants|distance|temperature|tall|high|long|wide|deep|big|large|heavy|fast|far|live)$/;
const DATEISH = /^(born|birthday|birthdate|date of birth|died|death|founded|established|formed|created|opened|released|published|built|began|started|ended|sank|sink)$/;
const ROLE = /^(president|ceo|prime minister|mayor|governor|chancellor|king|queen|leader|head coach|coach|manager|captain|chairman|chair|owner|founder|founders|director|author|writer|chief executive|head|ruler|monarch|emperor|pope|premier|speaker|inventor|creator|architect|composer|painter|father|mother|wife|husband|spouse|capital)$/;
const OFFICE = /^(president|ceo|prime minister|mayor|governor|chancellor|king|queen|leader|head coach|coach|manager|captain|chairman|chair|owner|chief executive|head|ruler|monarch|emperor|pope|premier|speaker)$/;
const ASPECT_NOUN = /^(height|elevation|length|width|depth|area|size|weight|mass|speed|population|capital|currency|languages?|age|birthday|president|ceo|founder|author|director|distance|temperature|headquarters|mayor|coach|owner|motto|anthem|continent|religion|nationality|genre|prime minister)$/;
const FRESH = /\b(latest|current(?:ly)?|now|today|tonight|right now|at the moment|these days|this (?:year|month|week|season)|recent(?:ly)?|newest|most recent|so far|upcoming|score|weather|forecast|price|stock|20[2-9]\d)\b/;
const WANTS = [[/^(feet|foot|ft)$/, 'len', 0.3048, 'ft'], [/^(metres|meters|m)$/, 'len', 1, 'm'], [/^(kilometres|kilometers|km)$/, 'len', 1000, 'km'], [/^(miles|mi)$/, 'len', 1609.344, 'miles'],
  [/^(inches|inch)$/, 'len', 0.0254, 'in'], [/^(centimetres|centimeters|cm)$/, 'len', 0.01, 'cm'], [/^(kilograms|kilos|kg)$/, 'mass', 1, 'kg'], [/^(pounds|lbs?)$/, 'mass', 0.453592, 'lb'],
  [/^(tonnes|tons)$/, 'mass', 1000, 'tonnes'], [/^(celsius|°?c)$/, 'temp', 'C', '°C'], [/^(fahrenheit|°?f)$/, 'temp', 'F', '°F'], [/^mph$/, 'speed', 1.609344, 'mph'], [/^(km\/h|kph)$/, 'speed', 1, 'km/h'],
  [/^(square miles|sq mi)$/, 'area', 2.58999, 'sq mi'], [/^(square kilometres|square kilometers|km2|km²)$/, 'area', 1, 'km²']];

export function analyze(q) {
  const lw = clean(q);
  let l = lw.replace(/[?!.。]+$/, '').trim() || String(q).toLowerCase().trim();
  // "…in feet": the unit you want the answer in.
  let want = null;
  const wm = l.match(/\s+in (feet|foot|ft|metres|meters|m|kilometres|kilometers|km|miles|mi|inches|inch|centimetres|centimeters|cm|kilograms|kilos|kg|pounds|lbs?|tonnes|tons|celsius|fahrenheit|°?c|°?f|mph|km\/h|kph|square miles|sq mi|square kilometres|square kilometers|km2|km²)$/);
  if (wm && /^(how|what|which)\b/.test(l)) { const w = WANTS.find(x => x[0].test(wm[1])); if (w) { want = { kind: w[1], f: w[2], unit: w[3] }; l = l.slice(0, wm.index); } }
  let type = 'topic', topic = l, aspect = '', m, a = '', b = '', dir = 1, task = '', first = false;
  const cut = s => s.replace(ARTICLE, '').trim();
  if ((m = l.match(/^(?:define|definition of|meaning of|what is the meaning of|what does)\s+(.+?)(?:\s+mean)?$/))) { type = 'define'; topic = cut(m[1].replace(/^(?:the word|the term)\s+/, '').replace(/^["“']|["”']$/g, '')); }
  // Comparisons: "X vs Y", "difference between X and Y", "which is taller, X or Y", "is X bigger than Y".
  else if ((m = l.match(/^(?:what(?: is| are)? (?:the )?)?differences? between (.+?) and (.+)$/)) || (m = l.match(/^(?:compare|comparing) (.+?) (?:and|with|to|vs\.?|versus) (.+)$/)) || (m = l.match(/^(.+?) (?:vs\.?|versus|v\.?|compared (?:to|with)) (.+)$/))) {
    type = 'compare'; a = m[1]; b = m[2];
    const w = b.match(/[,:]?\s*which (?:one )?(?:is|are) (\w+er|more \w+|less \w+|better|worse|best)$/);
    if (w) { b = b.slice(0, w.index); if (COMPARE[w[1]]) [aspect, dir] = COMPARE[w[1]]; }
  }
  else if ((m = l.match(/^(?:which|what|who)(?: one)? (?:is|are|was|were) (\w+er|more \w+|less \w+|better|worse)[,:]? (.+?),? or (.+)$/)) && isComp(m[1])) { type = 'compare'; a = m[2]; b = m[3]; [aspect, dir] = COMPARE[m[1]] || ['', 1]; }
  else if ((m = l.match(/^(.+?),? or (.+?)[,:]? which (?:one )?(?:is|are|was|were) (\w+er|more \w+|less \w+|better|worse)$/)) && isComp(m[3])) { type = 'compare'; a = m[1]; b = m[2]; [aspect, dir] = COMPARE[m[3]] || ['', 1]; }
  else if ((m = l.match(/^(?:is|are|was|were) (.+?) (\w+er|more \w+|less \w+) than (.+)$/)) && isComp(m[2])) { type = 'compare'; a = m[1]; b = m[3]; [aspect, dir] = COMPARE[m[2]] || ['', 1]; }
  // How to do something: steps.
  else if ((m = l.match(/^how (?:do|can|could|should|would|might|will|does) (?:i|you|we|one|u|someone|somebody|a person) (.+)$/)) || (m = l.match(/^how to (.+)$/))
    || (m = l.match(/^(?:what is |what are )?(?:the )?(?:best|easiest|fastest|quickest|right|proper|correct|safest|simplest|cheapest) (?:way|ways|method|methods) (?:to|of|for) (.+)$/))
    || (m = l.match(/^(?:an? |the )?(?:steps|ways|tips|instructions|guide|tutorial|recipe) (?:to|for|on|of) (.+)$/)) || (m = l.match(/^(?:i (?:want|need|have) to|help me(?: to)?) (.+)$/))) { type = 'howto'; task = m[1]; topic = task; }
  else if ((m = l.match(/^how (?:much|heavy) (?:does|do|did|is|are|was|were) (.+?) weigh$/))) { type = 'measure'; aspect = 'heavy'; topic = cut(m[1]); }
  else if ((m = l.match(/^how much (?:does|do|did|is|are|was|were) (.+?) cost$/))) { type = 'whatis'; aspect = 'cost'; topic = cut(m[1]) + ' price'; }
  else if ((m = l.match(/^how (tall|high|big|large|long|far|deep|old|heavy|fast|hot|cold|wide|small)\s+(?:is|are|was|were|do|does|did|can|could)?\s*(.+)$/))) { type = 'measure'; aspect = m[1]; topic = cut(m[2].replace(/\s+(?:get|go|grow|be|run|fly|swim|live)$/, '')); }
  else if ((m = l.match(/^how (many|much)\s+(.+)$/))) {
    type = 'count';
    const p = m[2].match(/^(.+?)\s+(?:do|does|did|are|is|was|were|has|have|had|live in|lived in|live on|in|on|of|at|there in|there are in)\s+(.+)$/);
    if (p) { aspect = p[1].split(' ').pop(); topic = cut(p[2].replace(/\s+(have|has|had|there|exist|live|contain|weigh|cost)$/, '')); } else topic = cut(m[2]);
  }
  else if ((m = l.match(/^(?:what|which) (?:year|date|day|time|century|decade)\s+(?:is|was|did|does|do|will)\s+(.+)$/)) || (m = l.match(/^when\s+(?:is|was|are|were|did|does|do|will)?\s*(.+)$/))) {
    type = 'when';
    const w = m[1].split(' ');
    if (w.length > 1 && VERBS.has(w.at(-1))) aspect = w.pop();
    topic = cut(w.join(' '));
  }
  // Lists: "examples of…", "name some…", "what are the planets…", "tallest buildings in the world".
  else if ((m = l.match(/^(?:list|name|enumerate)(?: (?:all|some|a few|several|the|every|\d+|ten|five|three|of))* (.+)$/))
    || (m = l.match(/^(?:what|which) (?:are|were) (?:some(?: of the)?|all(?: the)?|the (?:main|different|best|top|major|common|key|biggest|largest|most \w+|\d+))(?: of)?(?: the)? (.+)$/))
    || (m = l.match(/^(?:what|which) (?:are|were) the (\w+s (?:of|in|on|for) .+)$/))
    || (m = l.match(/^((?:examples|types|kinds|sorts|forms|varieties|categories|parts|symptoms|signs|causes|effects|benefits|advantages|disadvantages|pros and cons|uses|ingredients|members|features|characteristics|stages|phases) (?:of|for|in) .+)$/))
    || (m = l.match(/^(?:the )?(?:(?:best|top|most popular|famous|biggest|largest|tallest|longest|oldest|richest|fastest|greatest|highest|deepest|smallest)(?: \d+)? (\w+s(?: (?:in|of|for|on|to|ever|today|of all time|in the world)\b.*)?))$/))
    || (m = l.match(/^(?:\d+|ten|five|three|seven) (.+)$/))) { type = 'list'; topic = cut(m[1]); }
  // "Who is the president of France": a fact about France.
  else if ((m = l.match(/^(?:who|what)\s+(?:is|was|are|were)\s+(?:the\s+)?(?:(current|present|new|first|last|next|previous|former|founding)\s+)?(\w+(?:\s+\w+)?)\s+(?:of|in|at|for)\s+(?:the\s+)?(.+)$/)) && ROLE.test(m[2])) {
    type = 'what'; aspect = m[2]; topic = cut(m[3]); first = /^(first|last|next|previous|former|founding)$/.test(m[1] || '');
  }
  else if ((m = l.match(/^who\s+(?:is|was|are|were)\s+(.+)$/))) { type = 'whois'; topic = cut(m[1]); }
  else if ((m = l.match(/^who\s+(\w+)\s+(.+)$/))) { type = 'who'; aspect = m[1]; topic = cut(m[2]); }
  else if ((m = l.match(/^where\s+(?:is|are|was|were|do|does|did|can)?\s*(.+)$/))) { type = 'where'; aspect = 'where'; topic = cut(m[1].replace(/\s+(located|found|from|live|come from|made|born)$/, '')); }
  else if ((m = l.match(/^why\s+(.+)$/))) { type = 'why'; topic = m[1]; }
  else if ((m = l.match(/^how\s+(?:do|does|did|can|could|is|are|was|were|should|will|would)\s+(.+)$/)) || (m = l.match(/^how\s+(.+)$/))) { type = 'how'; topic = m[1]; }
  else if ((m = l.match(/^(?:what|which)(?:\s+is|\s+are|\s+was|\s+were)?\s+(.+)$/))) {
    const rest = cut(m[1]);
    const of = rest.match(/^(\w+ \w+)\s+(?:of|in|for)\s+(.+)$/), of1 = rest.match(/^(\w+)\s+(?:of|in|for)\s+(.+)$/), pos = rest.match(/^(.+?)'s? (\w+(?: \w+)?)$/);
    if (of && PROPS.some(p => p[0].test(of[1]))) { type = 'what'; aspect = of[1]; topic = cut(of[2]); }
    else if (of1 && PROPS.some(p => p[0].test(of1[1]))) { type = 'what'; aspect = of1[1]; topic = cut(of1[2]); }
    else if (pos && PROPS.some(p => p[0].test(pos[2]))) { type = 'what'; aspect = pos[2]; topic = cut(pos[1]); }
    else { type = 'whatis'; topic = rest; }
  }
  else if ((m = l.match(/^(?:is|are|was|were|do|does|did|can|could|will|would|should|has|have|had)\s+(.+)$/))) { type = 'yesno'; topic = m[1]; }
  else if ((m = l.match(/^(.+?)(?:'s)? (\w+(?: minister)?)$/)) && ASPECT_NOUN.test(m[2]) && m[1].split(' ').length <= 5 && PROPS.some(p => p[0].test(m[2]))) { type = 'what'; aspect = m[2]; topic = cut(m[1]); }
  if (type === 'compare') { a = cut(a.replace(/^(?:a|an|the)\s+/, '').replace(/[,;:]$/, '')); b = cut(b.replace(/[,;:]$/, '')); topic = a; }
  if (type === 'list') topic = topic.replace(/^(?:examples|types|kinds|sorts|forms|varieties|categories|list) (?:of|for|in) (?:the )?/, '');
  if (type === 'topic') topic = cut(topic);
  const loose = ['why', 'how', 'yesno', 'howto', 'list'].includes(type);
  const content = s => words(s).filter(w => !STOP.has(w)).join(' ');
  if (loose) topic = content(topic) || topic;
  const syn = aspect ? (SYN[aspect] || [stem(aspect)]) : [];
  const props = first ? [] : aspect ? (PROPS.find(p => p[0].test(aspect))?.[1] || []) : type === 'when' ? ['P585', 'P571', 'P577'] : type === 'where' ? ['P131', 'P17'] : [];
  const single = /^[\p{L}][\p{L}' -]{1,40}$/u.test(topic) && topic.split(' ').length <= 2;
  const expect = { measure: 'num', count: 'num', when: 'date', who: 'name', where: 'name', define: 'desc', whatis: 'desc', whois: 'desc', topic: 'desc', why: 'explain', how: 'explain',
    yesno: 'yesno', list: 'list', howto: 'steps', compare: 'compare' }[type] || (NUMERIC.test(aspect) ? 'num' : DATEISH.test(aspect) ? 'date' : 'name');
  const noun = { tall: 'height', high: 'height', big: 'area', large: 'area', old: 'age', heavy: 'mass', fast: 'speed', far: 'distance', deep: 'depth', long: 'length', wide: 'width' };
  return {
    q, l, type, topic, aspect, syn, props, a, b, dir, task, want, expect, first,
    kind: KIND_OF[aspect] || (type === 'count' ? '' : ''),
    fresh: FRESH.test(l) || (type === 'what' && OFFICE.test(aspect) && !first),
    loose, crisp: ['measure', 'count', 'when', 'who', 'where', 'what'].includes(type),
    word: type === 'define' || (type === 'topic' && single && !topic.includes(' ')) || (type === 'whatis' && single) ? topic : '',
    keys: type === 'compare' ? `${a} ${b}${aspect ? ' ' + (noun[aspect] || aspect) : ''}` : [topic, aspect && !['where'].includes(aspect) ? (noun[aspect] || aspect) : ''].filter(Boolean).join(' '),
    tStems: [...stems(type === 'compare' ? `${a} ${b}` : topic)], full: content(l),
    // What to ask a search engine: the question itself, without the filler.
    web: lw.replace(/[?!.。]+$/, '').trim() || String(q).trim(),
  };
}

/* ---------- sums ---------- */

export function calc(q) {
  let s = q.toLowerCase().trim().replace(/[?=]+$/, '').replace(/^(?:what(?:'s| is)|calculate|compute|work out|solve)\s+/, '').trim();
  s = s.replace(/(\d),(?=\d{3}\b)/g, '$1')
    .replace(/(\d+(?:\.\d+)?)\s*(?:%|percent)\s*of\s*/g, '($1/100)*')
    .replace(/(\d)\s*[x×]\s*(?=[\d(])/g, '$1*').replace(/\btimes\b/g, '*').replace(/÷|\bdivided by\b|\bover\b/g, '/')
    .replace(/\bplus\b/g, '+').replace(/\bminus\b|−/g, '-').replace(/\bsquared\b/g, '^2').replace(/\bcubed\b/g, '^3').replace(/\bto the power of\b|\*\*/g, '^')
    .replace(/\b(?:square root of|sqrt)\b|√/g, 'r').replace(/(\d+(?:\.\d+)?)\s*%/g, '($1/100)');
  if (!/^[\d\s.+\-*/^()r]+$/.test(s) || !/\d/.test(s) || !/[+\-*/^r]/.test(s.replace(/^\s*-/, ''))) return null;
  let i = 0;
  const peek = () => { while (s[i] === ' ') i++; return s[i]; };
  const num = () => { const m = s.slice(i).match(/^\d*\.?\d+/); if (!m) throw 0; i += m[0].length; return parseFloat(m[0]); };
  const atom = () => {
    const c = peek();
    if (c === '(') { i++; const v = sum(); if (peek() !== ')') throw 0; i++; return v; }
    if (c === '-') { i++; return -atom(); }
    if (c === '+') { i++; return atom(); }
    if (c === 'r') { i++; return Math.sqrt(atom()); }
    return num();
  };
  const pow = () => { const b = atom(); if (peek() === '^') { i++; return Math.pow(b, pow()); } return b; };
  const prod = () => { let v = pow(); for (let c = peek(); c === '*' || c === '/'; c = peek()) { i++; const r = pow(); v = c === '*' ? v * r : v / r; } return v; };
  const sum = () => { let v = prod(); for (let c = peek(); c === '+' || c === '-'; c = peek()) { i++; const r = prod(); v = c === '+' ? v + r : v - r; } return v; };
  try {
    const v = sum();
    if (peek() !== undefined || !Number.isFinite(v)) return null;
    const shown = Math.abs(v) >= 1e15 || (v !== 0 && Math.abs(v) < 1e-6) ? v.toExponential(6) : (+v.toPrecision(12)).toLocaleString('en', { maximumFractionDigits: 10 });
    return { kind: 'calc', q, answer: shown };
  } catch { return null; }
}

// "example.com" or a full address: open it, like a browser would.
function asSite(q) {
  if (/\s/.test(q) || !/^(https?:\/\/)?([a-z0-9-]+\.)+[a-z]{2,}(:\d+)?(\/\S*)?$/i.test(q) || /^\d+(\.\d+)+$/.test(q)) return '';
  return safeUrl(/^https?:\/\//i.test(q) ? q : 'https://' + q);
}

/* ---------- the sources ---------- */

const TRUST = {
  wikipedia: [80, 'An encyclopedia. Written by volunteers, with sources cited for most facts.'],
  wikidata: [82, 'A database of facts. Edited by volunteers, and many facts list where they come from.'],
  wiktionary: [78, 'A dictionary. Written by volunteers.'],
  hn: [38, 'A reader’s comment on a tech news site: an opinion, not checked by anyone.'],
  calc: [100, 'Worked out on this device.'],
};

async function wikipedia(qa, signal, again = false) {
  const runs = [qa.topic];
  if ((qa.loose || qa.type === 'whatis') && qa.full && qa.full !== qa.topic) runs.push(qa.full);
  const lists = await Promise.all(runs.map(s => getJson(WIKI + '?' + qs({
    action: 'query', format: 'json', formatversion: 2, origin: '*', redirects: 1,
    generator: 'search', gsrsearch: s, gsrlimit: 5, gsrnamespace: 0, gsrenablerewrites: 1,
    prop: 'extracts|pageprops|description|pageimages', exintro: 1, explaintext: 1, exlimit: 5,
    ppprop: 'wikibase_item|disambiguation', piprop: 'thumbnail', pithumbsize: 240,
  }), signal).then(r => (r.query?.pages || []).sort((a, b) => a.index - b.index), () => [])));
  const seen = new Set(), pages = [];
  for (let i = 0; i < 5; i++) for (const l of lists) { const p = l[i]; if (p && !seen.has(p.pageid)) { seen.add(p.pageid); pages.push(p); } }
  const docs = pages.filter(p => !p.pageprops || !('disambiguation' in p.pageprops)).map((p, i) => ({
    src: 'wikipedia', site: 'Wikipedia', kind: 'Encyclopedia', title: p.title, desc: p.description || '',
    url: 'https://en.wikipedia.org/wiki/' + encodeURIComponent(p.title.replace(/ /g, '_')),
    text: (p.extract || '').replace(/\s*\n+\s*/g, ' '), qid: p.pageprops?.wikibase_item || '', img: safeUrl(p.thumbnail?.source || ''),
    rank: i, trust: TRUST.wikipedia[0], why: TRUST.wikipedia[1],
  })).filter(d => d.text.length > 30);
  // Nothing about it: perhaps a spelling mistake. Wikipedia suggests a spelling.
  if (!again && qa.topic.length > 3 && !docs.some(d => cover(qa.tStems, stems(d.title + ' ' + d.desc)) >= 0.5)) {
    const r = await getJson(WIKI + '?' + qs({ action: 'query', format: 'json', formatversion: 2, origin: '*', list: 'search', srsearch: qa.topic, srinfo: 'suggestion', srlimit: 1, srprop: '' }), signal).catch(() => null);
    const fix = String(r?.query?.searchinfo?.suggestion || '').slice(0, 100);
    if (fix && fix.toLowerCase() !== qa.topic.toLowerCase()) {
      const tStems = [...stems(fix)];
      const got = await wikipedia({ ...qa, topic: fix, full: '', tStems }, signal, true).catch(() => []);
      if (got.length) { qa.fixed = fix; qa.topic = fix; qa.tStems = tStems; return got; }
    }
  }
  return docs;
}

const PROP_NAME = { P2044: 'Elevation', P2048: 'Height', P2043: 'Length', P2049: 'Width', P4511: 'Depth', P2046: 'Area', P2067: 'Mass', P2052: 'Speed', P2583: 'Distance from Earth',
  P1082: 'Population', P36: 'Capital', P38: 'Currency', P37: 'Official language', P569: 'Born', P19: 'Place of birth', P570: 'Died', P20: 'Place of death', P571: 'Started',
  P112: 'Founded by', P61: 'Discovered or invented by', P575: 'Discovered or invented', P50: 'Author', P170: 'Made by', P57: 'Director', P86: 'Composer', P175: 'Performer', P84: 'Architect',
  P35: 'Head of state', P6: 'Head of government', P577: 'Released', P26: 'Spouse', P576: 'Ended', P582: 'Ended', P585: 'Date', P580: 'Began', P131: 'Located in', P17: 'Country',
  P169: 'Chief executive', P127: 'Owned by', P159: 'Headquarters', P286: 'Head coach', P22: 'Father', P25: 'Mother', P40: 'Children', P2076: 'Temperature', P30: 'Continent',
  P421: 'Time zone', P1451: 'Motto', P85: 'Anthem', P140: 'Religion', P136: 'Genre', P106: 'Occupation', P27: 'Citizenship' };
const UNIT = { Q11573: ['m', 'len', 1], Q828224: ['km', 'len', 1000], Q3710: ['ft', 'len', 0.3048], Q253276: ['mi', 'len', 1609.344], Q174728: ['cm', 'len', 0.01], Q174789: ['mm', 'len', 0.001],
  Q712226: ['km²', 'area', 1], Q25343: ['m²', 'area', 1e-6], Q232291: ['sq mi', 'area', 2.58999], Q11570: ['kg', 'mass', 1], Q191118: ['t', 'mass', 1000], Q100995: ['lb', 'mass', 0.453592],
  Q180154: ['km/h', 'speed', 1], Q182429: ['m/s', 'speed', 3.6], Q211256: ['mph', 'speed', 1.609344], Q25267: ['°C', 'temp', 1], Q531: ['light-years', 'len', 9.4607e15], Q1811: ['AU', 'len', 1.495978707e11] };
const fmtN = (v, d = 2) => v.toLocaleString('en', { maximumFractionDigits: d });
// Also in the other system, as people in other countries would say it (heights in feet).
const TALL = new Set(['P2044', 'P2048', 'P4511', 'P2049']);
const other = (v, kind, p) => kind === 'len' ? (TALL.has(p) && v < 2e4 ? `${fmtN(v / 0.3048, 0)} ft` : v >= 1000 && v < 1e9 ? `${fmtN(v / 1609.344, v < 1e4 ? 1 : 0)} mi` : v < 1000 ? `${fmtN(v / 0.3048, 0)} ft` : '')
  : kind === 'area' ? `${fmtN(v / 2.58999, 0)} sq mi` : kind === 'mass' ? `${fmtN(v / 0.453592, 0)} lb` : kind === 'speed' ? `${fmtN(v / 1.609344, 0)} mph` : '';

function wdTime(t) {
  const m = /^([+-])(\d+)-(\d\d)-(\d\d)/.exec(t?.time || '');
  if (!m) return '';
  const y = +m[2], bc = m[1] === '-', yr = `${y}${bc ? ' BC' : ''}`, p = t.precision;
  if (p >= 11 && +m[4]) return `${+m[4]} ${MONTHS[+m[3] - 1][0].toUpperCase() + MONTHS[+m[3] - 1].slice(1)} ${yr}`;
  if (p === 10 && +m[3]) return `${MONTHS[+m[3] - 1][0].toUpperCase() + MONTHS[+m[3] - 1].slice(1)} ${yr}`;
  if (p === 8) return `${Math.floor(y / 10) * 10}s`;
  if (p === 7) return `${Math.floor(y / 100) + 1}th century${bc ? ' BC' : ''}`;
  return yr;
}

async function wikidata(qa, wp, signal) {
  const top = wp.slice(0, 3).map(d => ({ d, s: cover(qa.tStems, stems(d.title + ' ' + d.desc)) * 0.7 + (1 - d.rank / 5) * 0.3 })).sort((a, b) => b.s - a.s)[0]?.d;
  if (!top?.qid) return [];
  const id = top.qid;
  const [ent, ...claims] = await Promise.all([
    getJson(WD + '?' + qs({ action: 'wbgetentities', ids: id, props: 'labels|descriptions', languages: 'en', format: 'json', origin: '*' }), signal),
    ...[...qa.props.slice(0, 3), ...(qa.aspect === 'old' || qa.aspect === 'age' ? ['P570'] : [])].map(p => getJson(WD + '?' + qs({ action: 'wbgetclaims', entity: id, property: p, format: 'json', origin: '*' }), signal).then(r => [p, r.claims?.[p] || []], () => [p, []])),
  ]);
  const e = ent.entities?.[id];
  const label = e?.labels?.en?.value || top.title, desc = e?.descriptions?.en?.value || '';
  // The best statements: the preferred ones, else the newest, never the deprecated.
  const pick = list => {
    const ok = list.filter(c => c.rank !== 'deprecated' && c.mainsnak?.snaktype === 'value');
    const pref = ok.filter(c => c.rank === 'preferred');
    const when = c => c.qualifiers?.P585?.[0]?.datavalue?.value?.time || c.qualifiers?.P580?.[0]?.datavalue?.value?.time || '';
    const live = ok.filter(c => !c.qualifiers?.P582);
    return (pref.length ? pref : live.length ? live : ok).sort((a, b) => when(b).localeCompare(when(a))).slice(0, 3);
  };
  const items = new Set();
  const got = claims.map(([p, list]) => [p, pick(list)]).filter(([, l]) => l.length);
  for (const [, l] of got) for (const c of l) if (c.mainsnak.datavalue?.type === 'wikibase-entityid') items.add(c.mainsnak.datavalue.value.id);
  const names = {};
  if (items.size) {
    const r = await getJson(WD + '?' + qs({ action: 'wbgetentities', ids: [...items].slice(0, 30).join('|'), props: 'labels', languages: 'en', format: 'json', origin: '*' }), signal).catch(() => null);
    for (const [k, v] of Object.entries(r?.entities || {})) if (v.labels?.en) names[k] = v.labels.en.value;
  }
  const facts = [];
  for (const [p, l] of got) {
    const vals = [];
    let nums = [];
    for (const c of l) {
      const dv = c.mainsnak.datavalue;
      if (dv.type === 'quantity') {
        const u = UNIT[(dv.value.unit || '').split('/').pop()], amt = parseFloat(dv.value.amount);
        if (!Number.isFinite(amt)) continue;
        const v = u ? amt * u[2] : amt, o = u ? other(v, u[1], p) : '';
        vals.push(`${fmtN(amt)}${u ? ' ' + u[0] : ''}${o ? ` (${o})` : ''}`);
        nums.push({ v: u?.[1] === 'temp' ? amt : v, n: amt, raw: `${fmtN(amt)}${u ? ' ' + u[0] : ''}`, kind: u?.[1] || '', sig: String(dv.value.amount).replace(/^[+-]/, '').replace('.', '').replace(/^0+/, '').length || 1, year: false });
      } else if (dv.type === 'time') { const s = wdTime(dv.value); if (s) { vals.push(s); nums.push(...numbers(s)); } }
      else if (dv.type === 'wikibase-entityid') { const n = names[dv.value.id]; if (n) vals.push(n); }
      else if (dv.type === 'string' || dv.type === 'monolingualtext') vals.push(String(dv.value.text || dv.value));
    }
    if (vals.length) facts.push({ p, name: PROP_NAME[p] || 'Fact', value: [...new Set(vals)].join(', '), nums });
  }
  // "How old is…": the age, from the birth (or start) date.
  if (qa.aspect === 'old' || qa.aspect === 'age') {
    const f = facts.find(x => x.p === 'P569') || facts.find(x => x.p === 'P571'), died = facts.find(x => x.p === 'P570');
    const from = f && dates(f.value)[0], to = died ? dates(died.value)[0] : null;
    if (from && from.y > 0) {
      const now = new Date(), end = to ? { y: to.y, mo: to.mo || 12, d: to.d || 31 } : { y: now.getFullYear(), mo: now.getMonth() + 1, d: now.getDate() };
      const age = end.y - from.y - ((end.mo < (from.mo || 1) || (end.mo === (from.mo || 1) && end.d < (from.d || 1))) ? 1 : 0);
      if (age >= 0) {
        f.value = f.p === 'P569' ? (to ? `Died aged ${age} (born ${f.value}, died ${died.value})` : `${age} years old (born ${f.value})`) : `About ${age} years old (from ${f.value})`;
        f.nums = [{ v: age, n: age, raw: `${age} years`, kind: 'age', sig: 2, year: false }];
      }
    }
    if (died) facts.splice(facts.indexOf(died), 1);
  }
  if (!desc && !facts.length) return [];
  return [{
    src: 'wikidata', site: 'Wikidata', kind: 'Facts database', title: label, desc, facts,
    url: 'https://www.wikidata.org/wiki/' + id,
    text: [desc && `${label}: ${desc}.`, ...facts.map(f => `${f.name}: ${f.value}.`)].filter(Boolean).join(' '),
    trust: TRUST.wikidata[0], why: TRUST.wikidata[1],
  }];
}

async function wiktionary(qa, signal) {
  const w = /^[A-Z0-9]{2,}$/.test(qa.word) ? qa.word : qa.word.toLowerCase();
  const r = await getJson(`https://en.wiktionary.org/api/rest_v1/page/definition/${encodeURIComponent(w.replace(/ /g, '_'))}`, signal);
  const defs = [];
  for (const x of r.en || []) for (const d of x.definitions || []) {
    const t = strip(d.definition);
    if (t.length > 3 && !/^(plural|alternative|obsolete|archaic|misspelling|nonstandard|eye dialect|present participle|simple past|past participle|third-person)/i.test(t)) defs.push({ pos: String(x.partOfSpeech || '').toLowerCase(), t });
  }
  if (!defs.length) return [];
  const top = defs.slice(0, 3);
  return [{
    src: 'wiktionary', site: 'Wiktionary', kind: 'Dictionary', title: w, defs: top,
    url: 'https://en.wiktionary.org/wiki/' + encodeURIComponent(w.replace(/ /g, '_')),
    text: top.map(d => `${w[0].toUpperCase() + w.slice(1)} (${d.pos}): ${d.t.replace(/\.?$/, '.')}`).join(' '),
    trust: TRUST.wiktionary[0], why: TRUST.wiktionary[1],
  }];
}

// OpenAlex keeps abstracts as word -> places; this puts the words back in order.
function unInvert(ix) {
  if (!ix) return '';
  const out = [];
  for (const [w, at] of Object.entries(ix)) for (const i of at) if (i < 600) out[i] = w;
  return out.filter(Boolean).join(' ');
}

async function research(qa, signal) {
  const r = await getJson('https://api.openalex.org/works?' + qs({
    search: qa.keys || qa.topic, 'per-page': 6, filter: 'has_abstract:true',
    select: 'id,doi,display_name,publication_year,cited_by_count,abstract_inverted_index,primary_location,type',
  }), signal);
  return (r.results || []).map(w => {
    const src = w.primary_location?.source, journal = src?.type === 'journal', cites = w.cited_by_count || 0;
    const trust = Math.round(Math.min(92, (journal ? 66 : 56) + Math.min(22, 7 * Math.log10(1 + cites))));
    const year = w.publication_year || '';
    return {
      src: 'research', site: src?.display_name || 'Research paper', kind: `Research paper${year ? ', ' + year : ''}`, title: strip(w.display_name || ''),
      url: safeUrl(w.doi || '') || safeUrl(w.primary_location?.landing_page_url || '') || safeUrl(w.id || ''),
      text: strip(unInvert(w.abstract_inverted_index)).slice(0, 3000), trust, cites, year,
      why: `${journal ? 'Published in a journal' : 'A paper from a research archive'}${year ? ` in ${year}` : ''}, and cited ${cites.toLocaleString('en')} time${cites === 1 ? '' : 's'} by other research.`,
    };
  }).filter(d => d.text.length > 80 && d.url);
}

async function hackerNews(qa, signal) {
  const base = 'https://hn.algolia.com/api/v1/search?';
  const [c, s] = await Promise.all([
    getJson(base + qs({ query: qa.keys || qa.topic, tags: 'comment', hitsPerPage: 8 }), signal).catch(() => ({})),
    getJson(base + qs({ query: qa.keys || qa.topic, tags: 'story', hitsPerPage: 5 }), signal).catch(() => ({})),
  ]);
  const comments = (c.hits || []).map(h => ({
    src: 'hn', site: 'Hacker News', kind: 'Reader comment', title: strip(h.story_title || '') || 'A comment', by: h.author || '',
    url: `https://news.ycombinator.com/item?id=${encodeURIComponent(h.objectID)}`, text: strip(h.comment_text || '').slice(0, 1500),
    trust: TRUST.hn[0], why: TRUST.hn[1],
  })).filter(d => d.text.length > 40);
  const stories = (s.hits || []).filter(h => h.title).map(h => ({
    src: 'link', site: host(h.url || '') || 'Hacker News', kind: `${h.points || 0} points on Hacker News`, title: strip(h.title),
    url: safeUrl(h.url || '') || `https://news.ycombinator.com/item?id=${encodeURIComponent(h.objectID)}`, text: '', trust: 0,
  }));
  return [...comments, ...stories];
}

/* ---------- the answer, and who agrees ---------- */

const cover = (want, have) => { if (!want.length) return 0; let n = 0; for (const w of want) if (have.has(w)) n++; return n / want.length; };
const hasAny = (list, have) => list.some(w => have.has(w));
const caps = t => (String(t).match(/\b[\p{Lu}][\p{L}'’.-]+(?:\s+(?:da|de|di|van|von|der|la|le|del|bin|al)?\s*[\p{Lu}][\p{L}'’.-]+)*/gu) || []);

// Dates in a bit of text: "15 April 1912", "April 15, 1912", "April 1912", "1912", "300 BC".
const MON = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const DATE_RE = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)? (?:of )?(${MON})\\.?,? (\\d{3,4})\\b|\\b(${MON})\\.? (\\d{1,2})(?:st|nd|rd|th)?,? (\\d{3,4})\\b|\\b(${MON})\\.?,? (\\d{3,4})\\b|\\b(\\d{4})-(\\d\\d)-(\\d\\d)\\b|\\b(\\d{1,4}) ?(BC|BCE|AD|CE)\\b|\\b(1\\d{3}|20\\d\\d)\\b(?!\\s*(?:m|km|ft|feet|metres|meters|miles|kg|tonnes|people|%|times|years|°|kilomet|square)\\b)`, 'gi');
const monthN = s => MONTHS.findIndex(m => m.startsWith(s.toLowerCase().slice(0, 3))) + 1;
export function dates(t) {
  const out = [];
  for (const m of String(t).matchAll(DATE_RE)) {
    let y, mo = 0, d = 0;
    if (m[1]) { d = +m[1]; mo = monthN(m[2]); y = +m[3]; }
    else if (m[4]) { mo = monthN(m[4]); d = +m[5]; y = +m[6]; }
    else if (m[7]) { mo = monthN(m[7]); y = +m[8]; }
    else if (m[9]) { y = +m[9]; mo = +m[10]; d = +m[11]; }
    else if (m[12]) y = /^B/i.test(m[13]) ? -m[12] : +m[12];
    else y = +m[14];
    if (!y || d > 31 || mo > 12 || (!m[12] && y < 100)) continue;
    out.push({ y, mo, d, raw: m[0].replace(/[.,]+$/, ''), sig: d ? 3 : mo ? 2 : 1 });
  }
  return out;
}

// Names in a bit of text ("Leonardo da Vinci", "Paris"), leaving out the question's own words.
const PARTICLE = /^(da|de|di|du|van|von|der|den|la|le|del|della|bin|ibn|al|el|y|of|the)$/i;
const NOT_NAME = new Set(`the a an in on at it its this that these those he she they we you i his her their our my your there here what when where who why how which while after before during since until from by with for of and or but if as is was are were be been one two three first second last new old however although also today yesterday tomorrow according some many most all both each every other another such no not yes monday tuesday wednesday thursday friday saturday sunday image photo video getty source credit read more see ${MONTHS.join(' ')}`.split(' '));
const DEMONYM = /^(?:[\p{Lu}][\p{L}]+(?:an|ian|ese|ish|ic|i)|French|Dutch|Greek|Thai|Swiss|Welsh|Scots|Irish|Czech)$/u;
function names(t, skip) {
  const out = [];
  for (const m of String(t).matchAll(/[\p{Lu}][\p{L}'’.-]*(?:\s+(?:(?:da|de|di|du|van|von|der|den|la|le|del|della|bin|ibn|al|el|y|of|the)\s+)*[\p{Lu}][\p{L}'’.-]*)*/gu)) {
    const ws = m[0].replace(/['’]s$/, '').replace(/[.'’-]+$/, '').split(/\s+/);
    while (ws.length && (NOT_NAME.has(ws[0].toLowerCase()) || PARTICLE.test(ws[0]))) ws.shift();
    while (ws.length && (NOT_NAME.has(ws.at(-1).toLowerCase()) || PARTICLE.test(ws.at(-1)))) ws.pop();
    if (!ws.length) continue;
    const core = ws.filter(w => !PARTICLE.test(w)).map(w => w.toLowerCase().replace(/['’.]/g, ''));
    if (!core.length || core.some(w => skip.has(stem(w)))) continue;
    const name = ws.join(' '), at = m.index + m[0].indexOf(ws[0]);
    const before = t.slice(Math.max(0, at - 60), at), after = t.slice(at + name.length, at + name.length + 60);
    const start = !before.trim() || /[.!?:;]\s*["“(]?$/.test(before);
    if (start && ws.length === 1 && (STOP.has(core[0]) || FILLER.has(core[0]) || /(ed|ing|ly)$/.test(core[0]))) continue;
    out.push({ name, core, before, after, demonym: ws.length === 1 && DEMONYM.test(name) });
  }
  return out;
}
const sameName = (a, b) => { const B = new Set(b.core); let n = 0; for (const x of a.core) if (B.has(x)) n++; return n > 0 && (n === a.core.length || n === B.size); };

// How recent a page is matters for questions about now ("current", "latest").
function freshness(qa, d) {
  if (!qa.fresh) return 1;
  if (d.src === 'wikidata' || d.src === 'wikipedia') return 1.05;
  if (!d.date) return 0.95;
  const age = (Date.now() - Date.parse(d.date)) / (365.25 * 864e5);
  return age < 1 ? 1.2 : age < 3 ? 1 : age < 6 ? 0.85 : 0.7;
}
const kindW = (qa, d) => d.src === 'hn' ? 0.6 : d.src === 'research' && !['why', 'how', 'yesno'].includes(qa.type) ? 0.75 : 1;
const posW = (d, s) => s.i === 0 ? 1.12 : 1 - Math.min(0.35, s.i * (d.src === 'web' ? 0.006 : 0.04));

// Each source's sentences, and how much each is about the question. A page's
// sentences also count the heading they sit under ("Height" over "It is 8,849 m").
function prepare(qa, docs) {
  for (const d of docs) {
    const head = stems(d.title + ' ' + (d.desc || ''));
    d.about = cover(qa.tStems, head);
    const parts = d.parts || [{ t: d.text, h: '' }], max = d.src === 'web' ? 160 : 60;
    d.sents = [];
    for (const p of parts) {
      const hs = p.h ? stems(p.h) : null;
      for (const t of p.fact ? [p.t] : sentences(p.t)) {
        if (d.sents.length >= max) break;
        const st = stems(t);
        const topicIn = d.about >= 0.6 ? 1 : cover(qa.tStems, new Set([...st, ...head, ...(hs || [])]));
        const asp = qa.syn.length ? (hasAny(qa.syn, st) ? 1 : hs && hasAny(qa.syn, hs) ? 0.8 : 0) : 1;
        d.sents.push({ t, i: d.sents.length, st, h: p.h || '', fact: !!p.fact, nums: numbers(t, qa.type === 'count'), rel: qa.syn.length ? topicIn * 0.6 + asp * 0.4 : topicIn });
      }
    }
    d.rel = Math.max(0, ...d.sents.map(s => s.rel));
    d.fresh = freshness(qa, d);
  }
}

export function solve(qa, all) {
  const docs = all.filter(d => d.src !== 'link' && (d.text || d.parts?.length));
  const links = all.filter(d => d.src === 'link');
  prepare(qa, docs);
  return (qa.type === 'compare' && compareAnswer(qa, docs, links))
    || (qa.type === 'list' && listAnswer(qa, docs, links))
    || (qa.type === 'howto' && stepsAnswer(qa, docs, links))
    || (['num', 'date', 'name'].includes(qa.expect) && voteAnswer(qa, docs, links))
    || sentenceAnswer(qa, docs, links);
}

/* Numbers, dates and names: every source votes. Each source's strongest
   candidate counts once, weighted by how far the source is trusted, and the
   answer with the most weight wins. */

function candidates(qa, d, s) {
  const out = [];
  if (qa.expect === 'num') {
    const skip = new Set(qa.tStems);
    for (const n of s.nums) {
      if (n.year) continue;
      if (qa.kind && n.kind !== qa.kind) continue;
      if (!qa.kind && qa.type === 'measure' && !n.kind) continue;
      if ((qa.type === 'count' || qa.type === 'what') && !qa.kind && n.kind && n.kind !== 'pct') continue;
      let w = 1;
      // "eight legs", "68 million people": the number before the thing counted.
      if (qa.type === 'count' && qa.aspect) {
        const at = s.t.toLowerCase().indexOf(n.raw.toLowerCase());
        const next = words(s.t.slice(at + n.raw.length, at + n.raw.length + 40)).slice(0, 3).map(stem);
        if (next.some(w2 => w2 === stem(qa.aspect) || qa.syn.includes(w2))) w = 1.5;
        else if (next.some(w2 => skip.has(w2))) w = 0.5;
      }
      out.push({ n, w, key: n });
    }
  } else if (qa.expect === 'date') {
    for (const x of dates(s.t)) out.push({ dt: x, w: x.sig === 3 ? 1.1 : x.sig === 2 ? 1.05 : 1 });
  } else if (qa.expect === 'name') {
    const skip = new Set([...qa.tStems, ...qa.syn, ...(qa.aspect ? words(qa.aspect).map(stem) : [])]);
    for (const c of names(s.t, skip)) {
      let w = c.core.length >= 2 ? 1 : 0.55;
      if (c.demonym) w *= 0.4;
      if (/\bby\s+(?:the\s+)?(?:[\p{L}-]+\s+){0,3}$/u.test(c.before)) w *= 1.6;
      if (qa.syn.some(sy => words(c.after).slice(0, 3).some(x => stem(x) === sy))) w *= 1.4;
      if (qa.type === 'where' && /\b(?:in|at|near|on|from)\s+(?:the\s+)?(?:[\p{L}-]+\s+){0,2}$/u.test(c.before)) w *= 1.5;
      if (qa.type === 'what' && qa.aspect && (words(c.before).slice(-5).some(x => qa.syn.includes(stem(x)) || x === qa.aspect.split(' ')[0]) || new RegExp(`^,?\\s*(?:is |was |the )*(?:\\w+ )?${qa.aspect.split(' ')[0]}`).test(c.after))) w *= 1.5;
      out.push({ nm: c, w });
    }
  }
  return out;
}
const same = (qa, a, b) => qa.expect === 'num' ? near(a.n, b.n) : qa.expect === 'date' ? a.dt.y === b.dt.y : sameName(a.nm, b.nm);

function voteAnswer(qa, docs, links) {
  const ballots = [];
  for (const d of docs) {
    if (d.rel < 0.5) continue;
    const list = [];
    if (d.src === 'wikidata' && d.facts?.length) {
      for (const f of d.facts) {
        if (qa.props.length && !qa.props.includes(f.p)) continue;
        const s = { t: `${f.name}: ${f.value}.`, i: 0, rel: 1, nums: f.nums, fact: f };
        if (qa.expect === 'name') for (const v of f.value.split(/,\s*/)) list.push({ nm: { name: v, core: words(v).filter(w => !PARTICLE.test(w)), before: '', after: '' }, w: 1.4, s, d });
        else if (qa.expect === 'date') for (const x of dates(f.value)) list.push({ dt: x, w: 1.3, s, d });
        else for (const c of candidates(qa, d, s)) list.push({ ...c, w: c.w * 1.3, s, d });
      }
    } else {
      for (const s of d.sents) {
        if (s.rel < 0.5 || s.t.length > 600) continue;
        for (const c of candidates(qa, d, s)) list.push({ ...c, w: c.w * s.rel * posW(d, s), s, d });
      }
    }
    if (!list.length) { ballots.push({ d, list, best: null }); continue; }
    list.sort((a, b) => b.w - a.w);
    ballots.push({ d, list, best: list[0], weight: (d.trust / 100) * Math.min(1.5, list[0].w) * d.fresh * kindW(qa, d) });
  }
  const voting = ballots.filter(b => b.best);
  if (!voting.length) return null;
  const clusters = [];
  for (const b of [...voting].sort((x, y) => y.weight - x.weight)) {
    let c = clusters.find(c => same(qa, c.rep, b.best));
    if (!c) clusters.push(c = { rep: b.best, score: 0, ballots: [] });
    c.score += b.weight;
    c.ballots.push(b);
  }
  clusters.sort((a, b) => b.score - a.score);
  const win = clusters[0];
  const inWin = c => same(qa, win.rep, c);
  const verdicts = new Map();
  for (const b of ballots) {
    if (!b.best) { verdicts.set(b.d, 'silent'); continue; }
    if (b.list.some(c => c.w >= b.best.w * 0.5 && inWin(c))) { verdicts.set(b.d, 'agrees'); continue; }
    const strong = qa.expect === 'num' ? b.best.s.rel >= 0.8 : qa.expect === 'date' ? b.best.s.rel >= 0.8 : b.best.w >= 1.2;
    verdicts.set(b.d, strong ? 'differs' : 'silent');
  }
  // The answer: the strongest sentence that gives the winning answer (a real
  // sentence rather than a bare fact, if there is one), and the answer on top.
  const all = win.ballots.flatMap(b => b.list.filter(inWin).map(c => ({ c, score: (b.d.trust / 100) * c.w * b.d.fresh * kindW(qa, b.d) })));
  all.sort((a, b) => b.score - a.score);
  const real = all.find(x => !x.c.s.fact) || all[0];
  const ad = real.c.d;
  let text = tidy(real.c.s.t);
  if (text.length < 90 && !real.c.s.fact) {
    const next = ad.sents?.[real.c.s.i + 1];
    if (next && next.rel >= 0.3 && next.t.length < 300) text += ' ' + tidy(next.t);
  }
  const fact = all.find(x => x.c.s.fact)?.c.s.fact;
  let head = '';
  if (qa.want && qa.expect === 'num' && all[0].c.n?.kind === qa.want.kind) head = numHead(qa, all[0].c.n); // "…in feet"
  else if (fact) head = fact.value;
  else if (qa.expect === 'num') head = numHead(qa, all[0].c.n);
  else if (qa.expect === 'date') head = [...all].sort((a, b) => b.c.dt.sig - a.c.dt.sig || b.score - a.score)[0].c.dt.raw;
  else head = [...all].filter(x => x.score >= all[0].score * 0.4).sort((a, b) => b.c.nm.core.length - a.c.nm.core.length || b.score - a.score)[0].c.nm.name;
  return finish(qa, docs, links, { ad, text, head: head.slice(0, 80), verdicts, key: { nums: qa.expect === 'num' ? [win.rep.n] : [], names: [], concepts: [] } });
}

// "8,849 m (29,032 ft)", or in the unit asked for ("…in feet").
const IMPERIAL = /ft|feet|foot|\bmi\b|miles?|inch|\bin\b|lbs?|pounds?|mph|°F|fahrenheit|sq\.? ?mi|square miles?/i;
function numHead(qa, n) {
  if (qa.want && n.kind === qa.want.kind) {
    const x = qa.want.f === 'F' ? n.v * 9 / 5 + 32 : qa.want.f === 'C' ? n.v : n.v / qa.want.f;
    return `${fmtN(x, Math.abs(x) < 10 ? 2 : Math.abs(x) < 1000 ? 1 : 0)} ${qa.want.unit} (${n.raw})`;
  }
  if (!n.kind) return n.raw;
  let o = '';
  if (IMPERIAL.test(n.raw)) {
    o = n.kind === 'len' ? (n.v >= 1000 ? `${fmtN(n.v / 1000, 1)} km` : `${fmtN(n.v, n.v < 10 ? 2 : 0)} m`) : n.kind === 'area' ? `${fmtN(n.v, 0)} km²`
      : n.kind === 'mass' ? (n.v >= 1000 ? `${fmtN(n.v / 1000, 1)} tonnes` : `${fmtN(n.v, 1)} kg`) : n.kind === 'speed' ? `${fmtN(n.v, 0)} km/h` : n.kind === 'temp' ? `${fmtN(n.v, 1)} °C` : '';
  } else o = n.kind === 'temp' ? `${fmtN(n.v * 9 / 5 + 32, 0)} °F` : other(n.v, n.kind, ['tall', 'high', 'deep', 'wide', 'height', 'elevation', 'depth', 'width'].includes(qa.aspect) ? 'P2044' : '');
  return o ? `${n.raw} (${o})` : n.raw;
}

/* Lists ("examples of…", "the planets"): the items most pages list. */

function itemName(t) {
  let s = String(t).replace(/^\s*(?:#?\d+[.):]?|[-–•*·])\s+/, '').trim();
  const cut = s.match(/^(.{2,70}?)(?:\s*[:–—]\s|\s+-\s|\s*\(|\.\s)/);
  if (cut) s = cut[1];
  s = s.replace(/[.,;:!]+$/, '').trim();
  if (!s || s.length > 80 || s.split(/\s+/).length > 10 || /^(read more|learn more|see also|sources?|references|share|related|advertisement|click here)/i.test(s)) return '';
  return s;
}
function sameItem(a, b) {
  const B = new Set(b); let n = 0;
  for (const x of a) if (B.has(x)) n++;
  const small = Math.min(a.length, b.length), big = Math.max(a.length, b.length);
  return n > 0 && (n / (a.length + b.length - n) >= 0.5 || (n === small && big <= 4));
}

function listAnswer(qa, docs, links) {
  const qs_ = new Set(qa.tStems), ballots = [];
  for (const d of docs) {
    if (!d.lists?.length || d.rel < 0.4) continue;
    const scored = d.lists.map(l => ({ l, s: cover(qa.tStems, stems(l.h)) * 1.5 + Math.min(1, l.items.length / 6) - l.link * 0.6 + (l.h === 'List' ? 0.8 : 0) }))
      .filter(x => x.s > 0.6).sort((a, b) => b.s - a.s);
    const items = [];
    for (const { l } of scored.slice(0, 2)) for (const raw of l.items) {
      const name = itemName(raw);
      if (!name) continue;
      let st = keyStems(name).filter(x => !qs_.has(x));
      if (!st.length) st = keyStems(name);
      if (st.length && !items.some(x => sameItem(x.st, st))) items.push({ name, st });
    }
    if (items.length >= 2) ballots.push({ d, items: items.slice(0, 40) });
  }
  if (ballots.length < 2) return null;
  const clusters = [];
  for (const b of ballots) b.items.forEach((it, i) => {
    let c = clusters.find(c => sameItem(c.st, it.st));
    if (!c) clusters.push(c = { st: it.st, names: [], docs: new Map() });
    c.names.push([it.name, b.d.trust]);
    if (!c.docs.has(b.d)) c.docs.set(b.d, i);
  });
  const weight = c => [...c.docs.keys()].reduce((s, d) => s + d.trust / 100, 0) - 0.01 * [...c.docs.values()].reduce((s, i) => s + i, 0) / c.docs.size;
  const top = clusters.filter(c => c.docs.size >= 2).sort((a, b) => b.docs.size - a.docs.size || weight(b) - weight(a)).slice(0, 10);
  if (top.length < 3) return null;
  // Each thing by the name most pages use; if they differ, the most trusted pages' name.
  const nameOf = c => { const n = new Map(); for (const [x, t] of c.names) { const o = n.get(x) || [0, 0]; n.set(x, [o[0] + 1, o[1] + t]); } return [...n].sort((a, b) => b[1][0] - a[1][0] || b[1][1] - a[1][1] || a[0].length - b[0].length)[0][0]; };
  const five = top.slice(0, 5), verdicts = new Map();
  let ad = null, adScore = -1;
  for (const b of ballots) {
    const share = five.filter(c => c.docs.has(b.d)).length / five.length;
    verdicts.set(b.d, share >= 0.6 ? 'agrees' : share >= 0.2 ? 'partly' : 'silent');
    if (share * b.d.trust > adScore) { adScore = share * b.d.trust; ad = b.d; }
  }
  const items = top.map(c => ({ name: nameOf(c), n: c.docs.size }));
  return finish(qa, docs, links, { ad, text: `What ${ballots.length} pages list most often, with the number of pages that list each:`, head: '', verdicts, items, quoteOf: d => {
    const b = ballots.find(x => x.d === d);
    return b ? b.items.slice(0, 6).map(x => x.name).join(' · ') : '';
  } });
}

/* How to do something: the steps from the most trusted page that has them. */

function stepsAnswer(qa, docs, links) {
  const cands = [];
  for (const d of docs) {
    if (d.rel < 0.4) continue;
    if (d.steps?.length >= 2) cands.push({ d, steps: d.steps, s: 1.25 });
    for (const l of d.lists || []) if (l.ordered && l.items.length >= 2 && l.items.length <= 25 && l.link < 0.5 && l.h !== 'List' && l.h !== 'Ingredients')
      cands.push({ d, steps: l.items, s: 0.75 + cover(qa.tStems, stems(l.h)) * 0.5 });
  }
  if (!cands.length) return null;
  const best = cands.sort((a, b) => b.d.trust * b.s - a.d.trust * a.s)[0];
  const steps = best.steps.slice(0, 12).map(t => t.replace(/^\s*(?:step\s*)?\d+[.):]?\s*/i, '').slice(0, 320)).filter(Boolean);
  const key = [...new Set(keyStems(steps.join(' ')).filter(s => !qa.tStems.includes(s)))].slice(0, 24);
  const verdicts = new Map();
  for (const d of docs) {
    if (d === best.d || d.rel < 0.5) continue;
    const have = new Set([...d.sents.flatMap(s => [...s.st]), ...(d.steps || []).flatMap(t => keyStems(t)), ...(d.lists || []).flatMap(l => l.items.flatMap(t => keyStems(t)))]);
    const hit = key.filter(k => have.has(k)).length / (key.length || 1);
    verdicts.set(d, hit >= 0.4 ? 'agrees' : hit >= 0.2 ? 'partly' : 'silent');
  }
  const ing = best.d.lists?.find(l => l.h === 'Ingredients');
  return finish(qa, docs, links, { ad: best.d, text: best.d.desc && best.d.desc.length < 300 ? best.d.desc : `${steps.length} steps from ${best.d.site}:`, head: '', verdicts, steps, ingredients: ing?.items.slice(0, 20) || null });
}

/* Comparisons: each side from Wikipedia and Wikidata, and who comes out ahead. */

const COMP_WORD = { tall: ['taller', 'shorter'], high: ['higher', 'lower'], big: ['bigger', 'smaller'], large: ['larger', 'smaller'], long: ['longer', 'shorter'], old: ['older', 'younger'],
  heavy: ['heavier', 'lighter'], fast: ['faster', 'slower'], deep: ['deeper', 'shallower'], wide: ['wider', 'narrower'], hot: ['hotter', 'colder'], far: ['farther away', 'closer'], people: ['bigger by population', 'smaller by population'] };
function compareAnswer(qa, docs, links) {
  const side = k => {
    const wd = docs.find(d => d.src === 'wikidata' && d.side === k);
    const wp = docs.filter(d => d.src === 'wikipedia' && d.side === k).sort((x, y) => x.rank - y.rank)[0];
    const f = wd?.facts?.find(f => (!qa.props.length || qa.props.includes(f.p)) && f.nums.length);
    return { name: wd?.title || wp?.title || qa[k], wd, wp, f, desc: wp?.sents?.[0] ? tidy(wp.sents[0].t) : wd?.desc || '', img: wp?.img || '', credit: wp?.credit || null, url: wp?.url || wd?.url || '' };
  };
  const A = side('a'), B = side('b');
  if (!A.wp && !B.wp && !A.wd && !B.wd) return null;
  let head = '', text = '', nums = [];
  if (A.f && B.f && qa.aspect) {
    const na = A.f.nums.find(n => !n.year) || A.f.nums[0], nb = B.f.nums.find(n => !n.year) || B.f.nums[0];
    if (na && nb && na.kind === nb.kind && na.v !== nb.v) {
      // Older means the earlier date.
      const aMore = na.year ? na.v < nb.v : na.v > nb.v;
      const win = aMore === (qa.dir > 0) ? A : B, lose = win === A ? B : A;
      const word = (COMP_WORD[qa.aspect] || [`more ${qa.aspect}`, `less ${qa.aspect}`])[qa.dir > 0 ? 0 : 1];
      head = win.name;
      text = `${win.name} is ${word}: ${win.f.name.toLowerCase()} ${win.f.value}, against ${lose.f.value} for ${lose.name}.`;
      nums = [na, nb];
    }
  }
  // A sentence that compares the two, from any source.
  const aSt = [...stems(qa.a)], bSt = [...stems(qa.b)];
  let diff = null;
  for (const d of docs) for (const s of d.sents) {
    if (s.t.length > 400 || cover(aSt, s.st) < 0.5 || cover(bSt, s.st) < 0.5) continue;
    const score = (d.trust / 100) * (/\b(than|whereas|while|unlike|but|both|differ|difference|compared|however)\b/i.test(s.t) ? 1.3 : 1) * posW(d, s);
    if (!diff || score > diff.score) diff = { d, s, score };
  }
  if (!text) text = diff ? tidy(diff.s.t) : [A, B].filter(x => x.desc).map(x => x.desc).join(' ');
  if (!text) return null;
  const ad = head ? (A.wd || A.wp) : diff?.d || A.wp || B.wp || A.wd || B.wd;
  const key = nums.length ? { nums, names: [], concepts: [] } : null;
  return finish(qa, docs, links, { ad, text, head, key, sides: [A, B].map(x => ({ name: x.name, desc: x.desc, value: x.f ? `${x.f.name}: ${x.f.value}` : '', img: x.img, credit: x.credit, url: x.url })) });
}

/* Everything else (what is…, why…, how…): the clearest sentence, and which
   sources use the same key words. */

function sentenceAnswer(qa, docs, links) {
  const qStems = new Set([...qa.tStems, ...qa.syn]);
  const fit = (s, d) => {
    const t = s.t;
    switch (qa.type) {
      case 'measure': return s.nums.some(n => !n.year && (n.kind || n.v > 1)) ? 1 : 0.3;
      case 'count': return s.nums.some(n => !n.year) ? 1 : 0.3;
      case 'when': return s.nums.some(n => n.year) || /\b(\d{3,4} (BC|AD)|century)\b/i.test(t) ? 1 : 0.3;
      case 'who': case 'where': case 'what': return caps(t).some(c => !qStems.has(stem(c.toLowerCase().split(/\s+/)[0]))) ? 1 : 0.5;
      case 'define': return d.src === 'wiktionary' ? 1.3 : s.i === 0 ? 0.9 : 0.6;
      case 'whatis': case 'whois': case 'topic': return s.i === 0 ? 1 : / (is|are|was|were|refers to|means) /.test(t) ? 0.75 : 0.55;
      case 'why': return /\b(because|due to|caused|causes|since|so that|reason|result|leads? to|makes?)\b/i.test(t) ? 1.15 : 0.9;
      case 'how': return /\b(by|through|using|uses|works?|when|which)\b/i.test(t) ? 1.05 : 0.95;
      default: return 1;
    }
  };
  let best = null;
  for (const d of docs) {
    if (d.rel < 0.5 && !(d.src === 'wiktionary' && qa.type === 'define')) continue;
    for (const s of d.sents) {
      if (s.t.length < 20 || s.t.length > 600 || s.fact) continue;
      const fact = d.src === 'wikidata' && d.facts?.length && qa.crisp ? 1.15 : d.src === 'wikidata' ? 0.7 : 1;
      const score = s.rel * fit(s, d) * (d.trust / 100) * posW(d, s) * fact * kindW(qa, d) * d.fresh;
      if (!best || score > best.score) best = { d, s, score };
    }
  }
  if (!best) return { kind: 'none', q: qa.q, fixed: qa.fixed || '', links: [...docs, ...links].filter(d => d.url).slice(0, 10) };

  let ad = best.d, text = tidy(best.s.t);
  const fact = docs.find(d => d.src === 'wikidata')?.facts?.[0];
  if (ad.src === 'wikidata' && qa.crisp) {
    // A bare fact reads better with Wikipedia's sentence beside it.
    const wpd = docs.filter(d => d.src === 'wikipedia' && d.rel >= 0.5).sort((a, b) => b.rel - a.rel || a.rank - b.rank)[0];
    const alt = wpd?.sents.filter(s => s.rel >= 0.5 && fit(s, wpd) >= 1).sort((a, b) => b.rel - a.rel || a.i - b.i)[0];
    if (alt) { ad = wpd; text = tidy(alt.t); }
  } else if (text.length < 90) {
    const next = ad.sents[best.s.i + 1];
    if (next && next.rel >= 0.3 && next.t.length < 300) text += ' ' + tidy(next.t);
  }
  let head = '';
  if (qa.crisp && fact && (fact.nums.length || ['who', 'what', 'where'].includes(qa.type))) head = qa.want && fact.nums[0]?.kind === qa.want.kind ? numHead(qa, fact.nums[0]) : fact.value;
  else if (qa.type === 'when') head = dates(text).sort((a, b) => b.sig - a.sig)[0]?.raw || '';
  else if (qa.type === 'measure' || qa.type === 'count') {
    const ns = numbers(text, qa.type === 'count').filter(n => !n.year);
    head = (ns.find(n => n.kind) || ns[0])?.raw || '';
  }
  head = head.slice(0, 80);
  const key = { nums: [], names: [], concepts: [], neg: NEG.test(text) };
  if (qa.type === 'when') key.nums = (head ? numbers(head) : numbers(text)).filter(n => n.year);
  else if (qa.type === 'measure' || qa.type === 'count') key.nums = (fact?.nums.length ? fact.nums : numbers(head || text, qa.type === 'count').filter(n => !n.year)).slice(0, 4);
  if (['who', 'what', 'where'].includes(qa.type)) {
    const from = head || caps(text).filter(c => !qStems.has(stem(c.toLowerCase().split(/\s+/)[0]))).slice(0, 2).join(' ');
    key.names = [...new Set(words(from).filter(w => w.length > 2 && !STOP.has(w) && !qStems.has(stem(w))))].slice(0, 4);
  }
  if (!key.nums.length && !key.names.length) key.concepts = keyStems(text).filter(s => !qStems.has(s)).slice(0, 12);
  return finish(qa, docs, links, { ad, text, head, key });
}

// What a source must say to agree: the same numbers, names or key words.
function keyVerdict(qa, d, key) {
  if (d.rel < 0.5) return 'off';
  const near_ = d.sents.filter(s => s.rel >= 0.45).sort((a, b) => b.rel - a.rel).slice(0, 6);
  if (!near_.length) return 'off';
  if (key.nums.length) {
    const ns = d.src === 'wikidata' && d.facts?.length ? d.facts.flatMap(f => f.nums) : near_.flatMap(s => s.nums);
    if (ns.some(n => key.nums.some(k => near(k, n)))) return 'agrees';
    const same_ = ns.filter(n => key.nums[0].year ? n.year : !n.year && (!key.nums[0].kind || n.kind === key.nums[0].kind));
    return same_.length && (d.src === 'wikidata' || near_.some(s => s.rel >= 0.8)) ? 'differs' : 'silent';
  }
  if (key.names.length) {
    const have = new Set(near_.flatMap(s => words(s.t)));
    if (d.src === 'wikidata') for (const f of d.facts || []) for (const w of words(f.value)) have.add(w);
    const hit = key.names.filter(w => have.has(w)).length / key.names.length;
    return hit >= 0.5 ? 'agrees' : hit > 0 ? 'partly' : 'silent';
  }
  if (!key.concepts.length) return 'silent';
  const have = new Set(near_.slice(0, 3).flatMap(s => [...s.st]));
  for (const w of stems(d.title)) have.add(w);
  // Enough of the answer's key words: three (or half, for a short answer).
  const k = key.concepts.length, hits = key.concepts.filter(c => have.has(c)).length;
  let v = hits >= Math.min(3, Math.ceil(k / 2)) ? 'agrees' : hits >= Math.min(2, Math.ceil(k / 4)) ? 'partly' : 'silent';
  // "Is it…?": yes and no use the same words, so a "not" on one side only is a different answer.
  if (v === 'agrees' && qa.type === 'yesno' && NEG.test(near_[0].t) !== key.neg) v = 'partly';
  return v;
}

// The answer's sources, how many agree, and what to say about it.
function finish(qa, docs, links, o) {
  const { ad, text } = o;
  const key = o.key || { nums: [], names: [], concepts: keyStems(text).filter(s => !qa.tStems.includes(s)).slice(0, 12), neg: NEG.test(text) };
  const verdict = d => d === ad ? 'agrees' : o.verdicts?.has(d) ? o.verdicts.get(d) : keyVerdict(qa, d, key);
  // One voice per source: Wikipedia's best page (each side's, in a comparison),
  // each web page, every paper, two readers at most.
  const wpMain = new Set();
  for (const side of [undefined, 'a', 'b']) {
    const w = (ad.src === 'wikipedia' && ad.side === side) ? ad : docs.filter(d => d.src === 'wikipedia' && d.side === side).sort((a, b) => b.rel - a.rel || a.rank - b.rank)[0];
    if (w) wpMain.add(w);
  }
  let hn = 0;
  const voices = [];
  for (const d of docs) {
    if (d.src === 'wikipedia' && !wpMain.has(d)) continue;
    const v = verdict(d);
    if (v === 'off') continue;
    if (d.src === 'hn' && d !== ad && ++hn > 2) continue;
    if (d.src === 'research' && voices.filter(x => x.d.src === 'research').length >= 4) continue;
    if (d.src === 'web' && d !== ad && voices.filter(x => x.d.src === 'web').length >= 8) continue;
    const quote = d === ad ? text : o.quoteOf?.(d) || (d.src === 'wikidata' ? d.text : tidy(d.sents.filter(s => s.rel >= 0.45).sort((a, b) => b.rel - a.rel || a.i - b.i)[0]?.t || d.sents[0]?.t || ''));
    voices.push({ d, v, quote: quote.slice(0, 420) });
  }
  voices.sort((a, b) => (b.d === ad) - (a.d === ad) || b.d.trust - a.d.trust);
  const counted = voices.filter(x => x.v !== 'silent');
  const agree = counted.filter(x => x.v === 'agrees').length, partly = counted.filter(x => x.v === 'partly').length;
  const pct = counted.length > 1 ? Math.round(100 * (agree + partly / 2) / counted.length) : null;
  const byTrust = [...counted].sort((a, b) => b.d.trust - a.d.trust);
  const trusted = byTrust.filter(x => x.d.trust >= 70);
  let note = '';
  if (counted.length < 2) note = 'Only one source answers this, so there’s nothing to compare it with yet.';
  else if (byTrust[0].v === 'differs') note = `The most trusted source here, ${byTrust[0].d.site}, says something different. Have a look below.`;
  else if (trusted.length > 1 && trusted.every(x => x.v === 'agrees')) note = 'The most trusted sources agree.';
  else if (trusted.some(x => x.v === 'differs')) note = 'Some trusted sources say something different. Have a look below.';
  else if (pct >= 75) note = 'Most sources say the same.';
  else if (pct >= 40) note = 'The sources don’t all say the same thing.';
  else note = 'Most sources say something else. Have a look below.';
  if (qa.fresh && counted.length) note += ' This may change, so check the dates.';
  const used = new Set(voices.map(x => x.d));
  const more = [...docs.filter(d => !used.has(d) && d.src !== 'hn' && d.url), ...links].slice(0, 10);
  const pic = ad.img ? ad : [...wpMain][0];
  return {
    kind: 'answer', q: qa.q, type: qa.type, head: o.head || '', text, from: ad, img: pic?.img || '', credit: pic?.credit || null, voices, counted: counted.length, agree, partly, pct, note, more,
    silent: voices.length - counted.length, fixed: qa.fixed || '', items: o.items || null, steps: o.steps || null, ingredients: o.ingredients || null, sides: o.sides || null,
    web: docs.some(d => d.src === 'web') || links.some(d => d.web), engines: enginesOf([...docs, ...links]),
  };
}

/* ---------- showing it ---------- */

const VERDICT = { agrees: ['Says the same', 'check'], partly: ['Partly the same', 'minus'], differs: ['Says something different', 'x'], silent: ['Doesn’t say', 'minus'] };
const trustWord = t => t >= 85 ? 'Very high' : t >= 70 ? 'High' : t >= 50 ? 'Medium' : 'Low';
const mark_ = (text, want) => {
  const w = new Set(want);
  return esc(text).replace(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu, x => (w.has(stem(x.toLowerCase().replace(/['’]s$/, ''))) ? `<mark>${x}</mark>` : x));
};
const out = (url, label, cls = '') => `<a class="${cls}" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
const webSearch = q => 'https://duckduckgo.com/?q=' + encodeURIComponent(q);

// Who found the web results, named wherever they're shown. Marginalia's
// results are CC BY-NC-SA 4.0: harmonie credits it, and makes no money from them.
const ENGINES = {
  marginalia: { name: 'Marginalia Search', url: 'https://marginalia-search.com/', license: 'CC BY-NC-SA 4.0', licenseUrl: 'https://creativecommons.org/licenses/by-nc-sa/4.0/' },
  brave: { name: 'Brave Search', url: 'https://search.brave.com/' },
};
const enginesOf = list => [...new Set(list.filter(d => d.web || d.src === 'web').map(d => d.by || ''))];
const engineNames = list => list.map(e => ENGINES[e]?.name || 'a search engine').join(' and ') || 'a search engine';
const link_ = (url, label) => `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(label)}</a>`;
function webCreditHtml(engines) {
  if (!engines?.length) return '';
  const one = e => { const x = ENGINES[e]; return x ? link_(x.url, x.name) + (x.license ? ` (${link_(x.licenseUrl, x.license)})` : '') : 'a search engine'; };
  return `<p class="fine ch-by">Web results by ${engines.map(one).join(' and ')}</p>`;
}

function render(res, extra = {}) {
  const o = $('#chOut');
  if (!o) return;
  const q = esc(res.q);
  const again = `<button type="button" class="btn sm" data-again>${icon('refresh')}Try again</button>`;
  const web = out(webSearch(res.q), `${icon('globe')}<span>Search the whole web</span>`, 'btn sm');
  if (res.kind === 'calc') {
    o.innerHTML = `<section class="ch-ans calc"><p class="ch-asked">${q}</p><p class="ch-head">= ${esc(res.answer)}</p>
      <div class="ch-agree solo">${meter(100)}<div><b>Worked out on this device</b><small>A sum has one right answer, so there’s nothing to compare.</small></div></div>
      <div class="ch-acts"><button type="button" class="btn sm" data-copy>${icon('copy')}Copy</button><button type="button" class="btn sm" data-share>${icon('send')}Send to a friend</button></div></section>`;
    return;
  }
  if (res.kind === 'site') {
    o.innerHTML = `<section class="ch-ans site"><p class="ch-asked">That looks like a website</p>
      <div class="ch-acts">${out(res.url, `${icon('external')}<span>Open ${esc(host(res.url))}</span>`, 'btn primary')}
      <button type="button" class="btn" data-ask="${esc('Tell me about ' + host(res.url))}">${icon('search')}Ask about it</button></div>
      <p class="fine">It opens in a new tab.</p></section>`;
    return;
  }
  if (res.kind === 'offline') {
    o.innerHTML = `<section class="ch-ans none"><p class="ch-asked">${q}</p><h2>You’re offline</h2><p>Chorus needs the internet to ask its sources. Sums still work.</p><div class="ch-acts">${again}</div></section>`;
    return;
  }
  const fixed = res.fixed ? `<p class="ch-fixed">${icon('sparkle')}<span>Showing answers for <b>${esc(res.fixed)}</b></span></p>` : '';
  if (res.kind === 'none') {
    o.innerHTML = `<section class="ch-ans none"><p class="ch-asked">${q}</p>${fixed}<h2>No clear answer</h2>
      <p>None of Chorus’s sources answer this directly${res.links?.length ? ', but these might help' : ''}. Try asking it another way, or search the whole web.</p>
      <div class="ch-acts">${web}</div></section>${moreHtml(res.links || [])}`;
    return;
  }
  const pct = res.pct;
  o.innerHTML = `<section class="ch-ans">
    <p class="ch-asked">${q}</p>${fixed}
    ${extra.pending ? `<p class="ch-pending" role="status"><span class="ch-spin" aria-hidden="true"></span>Reading pages from the web…</p>` : ''}
    <div class="ch-top">
      <div class="ch-tx">
        ${res.head ? `<p class="ch-head${res.head.length > 14 ? ' long' : ''}">${esc(res.head)}</p>` : ''}
        <p class="ch-text">${esc(res.text)}</p>
        ${res.items ? `<ol class="ch-items">${res.items.map(x => `<li><span>${esc(x.name)}</span><small>${x.n} pages</small></li>`).join('')}</ol>` : ''}
        ${res.ingredients ? `<details class="ch-ing"><summary>Ingredients (${res.ingredients.length})</summary><ul>${res.ingredients.map(x => `<li>${esc(x)}</li>`).join('')}</ul></details>` : ''}
        ${res.steps ? `<ol class="ch-steps">${res.steps.map(x => `<li>${esc(x)}</li>`).join('')}</ol>` : ''}
        <p class="ch-from">From ${out(res.from.url, `${esc(res.from.site)}${res.from.title && res.from.site !== res.from.title ? `: ${esc(res.from.title)}` : ''}${icon('external')}`)}</p>
        ${res.img && res.credit && !res.sides ? `<p class="ch-credit">${creditHtml(res.credit, 'Picture')}</p>` : ''}
      </div>
      ${res.img && res.credit && !res.sides ? `<img class="ch-img" src="${esc(res.img)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}
    </div>
    ${res.sides ? `<div class="ch-sides">${res.sides.map(x => `<article class="ch-side">
      ${x.img && x.credit ? `<img src="${esc(x.img)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}
      <b>${esc(x.name)}</b>${x.value ? `<span class="ch-val">${esc(x.value)}</span>` : ''}
      ${x.desc ? `<p>${esc(x.desc.length > 220 ? x.desc.slice(0, 220) + '…' : x.desc)}</p>` : ''}
      ${x.img && x.credit ? `<p class="ch-credit">${creditHtml(x.credit, 'Picture')}</p>` : ''}
      ${x.url ? out(x.url, `Read more${icon('external')}`, 'ch-link') : ''}
    </article>`).join('')}</div>` : ''}
    <div class="ch-agree${pct === null ? ' solo' : ''}">
      ${meter(pct)}
      <div><b>${pct === null ? 'Only one source' : `${res.agree}${res.partly ? ` (+${res.partly} partly)` : ''} of ${res.counted} sources ${res.items ? 'list the same things' : res.steps ? 'give the same steps' : 'say the same'}`}</b><small>${esc(res.note)}</small></div>
    </div>
    <div class="ch-acts">
      <button type="button" class="btn sm" data-share>${icon('send')}Send to a friend</button>
      <button type="button" class="btn sm" data-copy>${icon('copy')}Copy</button>
      ${web}
    </div>
  </section>
  <section class="ch-list">
    <h2>${icon('shield')}Sources, most trusted first</h2>
    ${res.voices.map(x => voiceHtml(x, res)).join('')}
    ${res.silent ? `<p class="fine">Sources marked “Doesn’t say” talk about this but don’t give an answer, so they aren’t counted.</p>` : ''}
    ${wikiText(res) ? `<p class="fine ch-lic">Text from ${wikiText(res)} is shared under ${out(WIKI_TEXT.licUrl, WIKI_TEXT.lic)}. Follow a source’s link to see who wrote it.</p>` : ''}
  </section>
  ${moreHtml(res.more)}${enginesOf(res.more || []).length ? '' : webCreditHtml(res.engines)}
  <p class="fine ch-foot">${icon('lock')}${res.web ? `Your question went from this device to Wikipedia and the other sources, and through harmonie’s search helper to ${esc(engineNames(res.engines || []))}, which found the web pages.` : 'Your question went straight from this device to these sites.'} <button type="button" class="link" data-how>How Chorus works</button></p>`;
}

// Wikipedia and Wiktionary text is CC BY-SA: say so where it's quoted.
function wikiText(res) {
  const all = [res.from, ...(res.voices || []).map(x => x.d), ...(res.sides || [])].filter(Boolean);
  const n = [...new Set(all.map(d => d.src === 'wiktionary' ? 'Wiktionary' : d.src === 'wikipedia' || (!d.src && d.url && /\.wikipedia\.org\//.test(d.url)) ? 'Wikipedia' : '').filter(Boolean))];
  return n.join(' and ');
}

function meter(pct) {
  const p = pct ?? 0, c = pct === null ? 'none' : p >= 75 ? 'hi' : p >= 40 ? 'mid' : 'lo';
  return `<div class="ch-meter ${c}" style="--p:${p}" role="img" aria-label="${pct === null ? 'Nothing to compare' : `${p}% of sources agree`}"><b>${pct === null ? '–' : p + '%'}</b><small>${pct === null ? 'one source' : 'agree'}</small></div>`;
}

function voiceHtml(x, res) {
  const d = x.d, [vw, vi] = x.d === res.from ? ['Answer from here', 'check'] : VERDICT[x.v];
  const want = [...new Set([...keyStems(res.head || ''), ...keyStems(res.text).slice(0, 10)])];
  return `<article class="ch-src v-${x.d === res.from ? 'from' : x.v}">
    <header>
      <span class="ch-fav s-${d.src}" aria-hidden="true">${esc(d.site.trim()[0] || '?')}</span>
      <span class="ch-who"><b>${esc(d.site)}</b><small>${esc(d.kind)}${d.date ? ` · ${esc(day(d.date))}` : ''}${d.by ? ` · ${esc(d.by)}` : ''}</small></span>
      <span class="ch-v">${icon(vi)}${vw}</span>
    </header>
    <div class="ch-trust t-${trustWord(d.trust).replace(' ', '').toLowerCase()}" title="${esc(d.why || '')}"><span class="bar"><i style="width:${d.trust}%"></i></span><span>${trustWord(d.trust)} trust</span></div>
    <p class="ch-why">${esc(d.why || '')}</p>
    ${x.quote ? `<blockquote>${mark_(x.quote, want)}</blockquote>` : ''}
    ${out(d.url, `${esc(d.title || d.site)}${icon('external')}`, 'ch-link')}
  </article>`;
}

const day = iso => { const t = Date.parse(iso); return Number.isFinite(t) ? new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : ''; };

function moreHtml(list) {
  if (!list.length) return '';
  return `<section class="ch-more"><h2>${icon('globe')}More results</h2>
    ${list.map(d => `<a class="ch-res" href="${esc(d.url)}" target="_blank" rel="noopener noreferrer">
      <small>${esc(host(d.url))}</small><b>${esc(d.title || d.site)}</b>
      ${d.text ? `<span>${esc(tidy(sentences(d.text)[0] || '').slice(0, 180))}</span>` : d.snippet ? `<span>${esc(d.snippet.slice(0, 180))}</span>` : `<span>${esc(d.kind || '')}</span>`}
    </a>`).join('')}
    ${webCreditHtml(enginesOf(list))}
  </section>`;
}

function shareText(res) {
  if (res.kind === 'calc') return `${res.q} = ${res.answer}`;
  if (res.kind !== 'answer') return res.q;
  const agree = res.pct === null ? `from ${res.from.site}` : `${res.pct}% of sources agree`;
  const list = res.items ? '\n' + res.items.map((x, i) => `${i + 1}. ${x.name}`).join('\n') : res.steps ? '\n' + res.steps.map((x, i) => `${i + 1}. ${x}`).join('\n') : '';
  return `${res.q}\n${res.head ? res.head + ' – ' : ''}${res.text}${list}\n(${agree}, via Chorus) ${res.from.url}`;
}

function how() {
  const web = !!A?.helper;
  sheet(`<h2>${mark()}How Chorus works</h2>
    <ol class="ch-how">
      <li><b>It works out what you’re asking.</b> It leaves out words like “hey, can you tell me”, and works out what kind of answer you want: a number, a date, a name, a list, steps, or two things compared. It also fixes spelling mistakes it’s sure about.</li>
      <li><b>It asks several sources at once.</b> Your question goes straight from this device to Wikipedia, Wikidata, Wiktionary, OpenAlex (a catalogue of research papers) and Hacker News.</li>
      <li><b>It searches the whole web.</b> ${web ? 'harmonie’s search helper, a small program on Cloudflare, asks Marginalia Search, an independent search engine, through its official API (or Brave Search, if the helper has a Brave key), and fetches the top pages, except from sites whose robots.txt asks programs not to. Your device reads them, without running anything on them, and keeps only their text. The helper keeps nothing. The sites see the helper, not you.' : 'This needs harmonie’s search helper, which isn’t set up for this copy of harmonie, so Chorus uses the sources above.'}</li>
      <li><b>Every source votes.</b> For a number, a date or a name, each source’s answer counts once, and sources that are usually more reliable count for more. The answer with the most support wins. For a list, the things most pages list come first. For steps, they come from the most trusted page that gives them.</li>
      <li><b>It checks who agrees.</b> For every source that talks about your question, it looks for the same numbers, dates and names, or the same key words. That gives the % that agree. Sources that don’t say either way aren’t counted.</li>
      <li><b>Trust is a rough guide</b> from the kind of source: encyclopedias, government and university sites, fact databases, news agencies and research that other research cites a lot score high; forums, blogs and readers’ comments score low. It doesn’t prove a source right or wrong.</li>
    </ol>
    <p class="fine">Chorus is a quick check, not a fact-checker. It can miss a source that says the opposite in other words, so for anything important, open the sources. Your questions are kept only on this device. Sums are worked out on this device.</p>
    <div class="actions"><button type="button" class="btn primary" data-close>Got it</button></div>`, { cls: 'chhow' });
}
