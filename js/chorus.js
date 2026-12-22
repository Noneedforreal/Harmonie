// Chorus: ask anything. The question goes straight from this device to a few
// open sources at once: Wikipedia, Wikidata, Wiktionary, research papers (through
// OpenAlex) and readers' comments on Hacker News. Chorus picks the clearest
// answer, checks how many of the sources that talk about it say the same thing,
// and shows which of them you can trust most. Sums are worked out right here.
//
// How it checks: for numbers and dates, whether a source gives the same one
// (allowing for rounding and for feet or metres). For names, whether it names
// the same person or place. Otherwise, whether it uses the same key words.
// That is a quick check, not a fact-checker, and the page says so.

import { $, esc, icon, toast, sheet } from './ui.js';

let A = null; // what the app lends (see app.js)
const C = { n: 0, q: '', res: null, ctl: null, recent: [] };
const WIKI = 'https://en.wikipedia.org/w/api.php', WD = 'https://www.wikidata.org/w/api.php';
const TIMEOUT = 8000;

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

const EXAMPLES = ['How tall is Mount Everest?', 'What is a black hole?', 'Who painted the Mona Lisa?', 'When did the Titanic sink?', 'Define serendipity', '15% of 80'];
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
  const ctl = C.ctl = new AbortController();
  C.q = q;
  const inp = $('#chQ');
  if (inp) { inp.value = q; inp.blur(); $('#chX').hidden = false; }
  remember(q);
  const done = res => { if (n !== C.n) return; C.ctl = null; C.res = res; render(res); };
  const sum = calc(q);
  if (sum) return done(sum);
  const site = asSite(q);
  if (site) return done({ kind: 'site', q, url: site });
  if (navigator.onLine === false) return done({ kind: 'offline', q });
  const qa = analyze(q);
  const wp = wikipedia(qa, ctl.signal);
  const jobs = [
    { k: 'wikipedia', name: 'Wikipedia', p: wp },
    { k: 'wikidata', name: 'Wikidata', p: wp.then(r => wikidata(qa, r, ctl.signal)) },
    qa.word && { k: 'wiktionary', name: 'Wiktionary', p: wiktionary(qa, ctl.signal) },
    { k: 'research', name: 'Research', p: research(qa, ctl.signal) },
    { k: 'hn', name: 'Hacker News', p: hackerNews(qa, ctl.signal) },
  ].filter(Boolean);
  waiting(q, jobs);
  const got = await Promise.all(jobs.map(j => j.p.then(r => { tick(j.k, r.length); return r; }, () => { tick(j.k, false); return []; })));
  if (n !== C.n) return;
  const docs = got.flat();
  if (!docs.length) return done({ kind: navigator.onLine === false ? 'offline' : 'none', q });
  done(solve(qa, docs));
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
  const d = parser.parseFromString(`<body>${html}</body>`, 'text/html');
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
};
// Wikidata properties that answer an aspect.
const PROPS = [
  [/^(tall|high|height|elevation)$/, ['P2044', 'P2048']], [/^(long|length)$/, ['P2043']], [/^(wide|width)$/, ['P2049']], [/^(deep|depth)$/, ['P4511']],
  [/^(big|large|area|size)$/, ['P2046']], [/^(heavy|weigh|weight|mass)$/, ['P2067']], [/^(fast|speed)$/, ['P2052']], [/^(far|distance)$/, ['P2583']],
  [/^(people|population|inhabitants|live)$/, ['P1082']], [/^capital$/, ['P36']], [/^(currency|money)$/, ['P38']], [/^(language|languages)$/, ['P37']],
  [/^(born|birthday|birth)$/, ['P569', 'P19']], [/^(die|died|death)$/, ['P570', 'P20']], [/^old$/, ['P569', 'P571']],
  [/^(found|founded|established|formed|created|opened)$/, ['P571', 'P112']], [/^(invent|invented|discover|discovered)$/, ['P61', 'P575']],
  [/^(wrote|write|written|author)$/, ['P50']], [/^(paint|painted|painter|sculpted|designed)$/, ['P170']], [/^(directed|director)$/, ['P57']],
  [/^(composed|composer)$/, ['P86']], [/^(sang|sing|singer|performed)$/, ['P175']], [/^(built|build|architect)$/, ['P84', 'P571']],
  [/^(president|leader|head|king|queen|ruler)$/, ['P35', 'P6']], [/^(released|published|out)$/, ['P577']], [/^(married|wife|husband|spouse)$/, ['P26']],
  [/^(sink|sank|sunk|end|ended|destroyed|closed)$/, ['P576', 'P582', 'P585']], [/^(begin|began|start|started)$/, ['P580', 'P571']],
  [/^(where|located|location)$/, ['P131', 'P17']],
];
const VERBS = new Set('sink sank end ended start started begin began die died happen happened occur occurred open opened close closed launch launched release released come came invent invented discover discovered found founded form formed build built finish finished win won born marry married start begin live lived become became land landed fall fell collapse collapsed explode exploded erupt erupted'.split(' '));
const ARTICLE = /^(the|a|an)\s+/;

export function analyze(q) {
  const l = q.toLowerCase().replace(/[?!.。]+$/, '').replace(/\s+/g, ' ').trim();
  let type = 'topic', topic = l, aspect = '', m;
  const cut = s => s.replace(ARTICLE, '').trim();
  if ((m = l.match(/^(?:define|definition of|meaning of|what(?:'s| is) the meaning of|what does)\s+(.+?)(?:\s+mean)?$/))) { type = 'define'; topic = cut(m[1].replace(/^(?:the word|the term)\s+/, '').replace(/^["“']|["”']$/g, '')); }
  else if ((m = l.match(/^how (tall|high|big|large|long|far|deep|old|heavy|fast|hot|cold|wide|small)\s+(?:is|are|was|were|do|does|did)?\s*(.+)$/))) { type = 'measure'; aspect = m[1]; topic = cut(m[2]); }
  else if ((m = l.match(/^how (many|much)\s+(.+)$/))) {
    type = 'count';
    const p = m[2].match(/^(.+?)\s+(?:do|does|did|are|is|was|were|has|have|had|live in|lived in|live on|in|on|of|at|there in|there are in)\s+(.+)$/);
    if (p) { aspect = p[1].split(' ').pop(); topic = cut(p[2].replace(/\s+(have|has|had|there|exist|live|contain)$/, '')); } else topic = cut(m[2]);
  }
  else if ((m = l.match(/^(?:what|which) (?:year|date|day|time)\s+(?:is|was|did|does|do|will)\s+(.+)$/)) || (m = l.match(/^when\s+(?:is|was|are|were|did|does|do|will)?\s*(.+)$/))) {
    type = 'when';
    const w = m[1].split(' ');
    if (w.length > 1 && VERBS.has(w.at(-1))) { aspect = w.pop(); }
    topic = cut(w.join(' '));
  }
  else if ((m = l.match(/^who\s+(?:is|was|are|were)\s+(.+)$/))) { type = 'whois'; topic = cut(m[1]); }
  else if ((m = l.match(/^who\s+(\w+)\s+(.+)$/))) { type = 'who'; aspect = m[1]; topic = cut(m[2]); }
  else if ((m = l.match(/^where\s+(?:is|are|was|were|do|does|did|can)?\s*(.+)$/))) { type = 'where'; aspect = 'where'; topic = cut(m[1].replace(/\s+(located|found|from|live|come from)$/, '')); }
  else if ((m = l.match(/^why\s+(.+)$/))) { type = 'why'; topic = m[1]; }
  else if ((m = l.match(/^how\s+(?:do|does|did|can|could|to|should|is|are)\s+(.+)$/))) { type = 'how'; topic = m[1]; }
  else if ((m = l.match(/^(?:what|which)(?:'s|\s+is|\s+are|\s+was|\s+were)?\s+(.+)$/))) {
    const rest = cut(m[1]), of = rest.match(/^(\w+)\s+(?:of|in)\s+(.+)$/);
    if (of && PROPS.some(p => p[0].test(of[1]))) { type = 'what'; aspect = of[1]; topic = cut(of[2]); } else { type = 'whatis'; topic = rest; }
  }
  else if ((m = l.match(/^(?:is|are|was|were|do|does|did|can|could|will|would|should|has|have|had)\s+(.+)$/))) { type = 'yesno'; topic = m[1]; }
  else if ((m = l.match(/^(?:tell me about|explain|search for|search|look up|find)\s+(.+)$/))) topic = cut(m[1]);
  const loose = ['why', 'how', 'yesno'].includes(type);
  const content = s => words(s).filter(w => !STOP.has(w)).join(' ');
  if (loose) topic = content(topic) || topic;
  const syn = aspect ? (SYN[aspect] || [stem(aspect)]) : [];
  const props = aspect ? (PROPS.find(p => p[0].test(aspect))?.[1] || []) : type === 'when' ? ['P585', 'P571', 'P577'] : type === 'where' ? ['P131', 'P17'] : [];
  const single = /^[\p{L}][\p{L}' -]{1,40}$/u.test(topic) && topic.split(' ').length <= 2;
  return {
    q, l, type, topic, aspect, syn, props,
    loose, crisp: ['measure', 'count', 'when', 'who', 'where', 'what'].includes(type),
    word: type === 'define' || (type === 'topic' && single && !topic.includes(' ')) || (type === 'whatis' && single) ? topic : '',
    keys: [topic, aspect && !['where'].includes(aspect) ? ({ tall: 'height', high: 'height', big: 'area', large: 'area', old: 'age', heavy: 'mass', fast: 'speed', far: 'distance', deep: 'depth', long: 'length', wide: 'width' }[aspect] || aspect) : ''].filter(Boolean).join(' '),
    tStems: [...stems(topic)], full: content(l),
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

async function wikipedia(qa, signal) {
  const runs = [qa.topic];
  if ((qa.loose || qa.type === 'whatis') && qa.full && qa.full !== qa.topic) runs.push(qa.full);
  const lists = await Promise.all(runs.map(s => getJson(WIKI + '?' + qs({
    action: 'query', format: 'json', formatversion: 2, origin: '*', redirects: 1,
    generator: 'search', gsrsearch: s, gsrlimit: 5, gsrnamespace: 0,
    prop: 'extracts|pageprops|description|pageimages', exintro: 1, explaintext: 1, exlimit: 5,
    ppprop: 'wikibase_item|disambiguation', piprop: 'thumbnail', pithumbsize: 240,
  }), signal).then(r => (r.query?.pages || []).sort((a, b) => a.index - b.index), () => [])));
  const seen = new Set(), pages = [];
  for (let i = 0; i < 5; i++) for (const l of lists) { const p = l[i]; if (p && !seen.has(p.pageid)) { seen.add(p.pageid); pages.push(p); } }
  return pages.filter(p => !p.pageprops || !('disambiguation' in p.pageprops)).map((p, i) => ({
    src: 'wikipedia', site: 'Wikipedia', kind: 'Encyclopedia', title: p.title, desc: p.description || '',
    url: 'https://en.wikipedia.org/wiki/' + encodeURIComponent(p.title.replace(/ /g, '_')),
    text: (p.extract || '').replace(/\s*\n+\s*/g, ' '), qid: p.pageprops?.wikibase_item || '', img: safeUrl(p.thumbnail?.source || ''),
    rank: i, trust: TRUST.wikipedia[0], why: TRUST.wikipedia[1],
  })).filter(d => d.text.length > 30);
}

const PROP_NAME = { P2044: 'Elevation', P2048: 'Height', P2043: 'Length', P2049: 'Width', P4511: 'Depth', P2046: 'Area', P2067: 'Mass', P2052: 'Speed', P2583: 'Distance from Earth',
  P1082: 'Population', P36: 'Capital', P38: 'Currency', P37: 'Official language', P569: 'Born', P19: 'Place of birth', P570: 'Died', P20: 'Place of death', P571: 'Started',
  P112: 'Founded by', P61: 'Discovered or invented by', P575: 'Discovered or invented', P50: 'Author', P170: 'Made by', P57: 'Director', P86: 'Composer', P175: 'Performer', P84: 'Architect',
  P35: 'Head of state', P6: 'Head of government', P577: 'Released', P26: 'Spouse', P576: 'Ended', P582: 'Ended', P585: 'Date', P580: 'Began', P131: 'Located in', P17: 'Country' };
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
    ...qa.props.slice(0, 3).map(p => getJson(WD + '?' + qs({ action: 'wbgetclaims', entity: id, property: p, format: 'json', origin: '*' }), signal).then(r => [p, r.claims?.[p] || []], () => [p, []])),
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
        nums.push({ v: u?.[1] === 'temp' ? amt : v, n: amt, raw: String(amt), kind: u?.[1] || '', sig: String(dv.value.amount).replace(/^[+-]/, '').replace('.', '').replace(/^0+/, '').length || 1, year: false });
      } else if (dv.type === 'time') { const s = wdTime(dv.value); if (s) { vals.push(s); nums.push(...numbers(s)); } }
      else if (dv.type === 'wikibase-entityid') { const n = names[dv.value.id]; if (n) vals.push(n); }
      else if (dv.type === 'string' || dv.type === 'monolingualtext') vals.push(String(dv.value.text || dv.value));
    }
    if (vals.length) facts.push({ p, name: PROP_NAME[p] || 'Fact', value: [...new Set(vals)].join(', '), nums });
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

export function solve(qa, all) {
  const docs = all.filter(d => d.src !== 'link' && d.text);
  const links = all.filter(d => d.src === 'link');
  const qStems = new Set([...qa.tStems, ...qa.syn]);
  for (const d of docs) {
    const head = stems(d.title + ' ' + (d.desc || ''));
    d.about = cover(qa.tStems, head);
    d.sents = sentences(d.text).slice(0, 60).map((t, i) => {
      const st = stems(t), topicIn = d.about >= 0.6 ? 1 : cover(qa.tStems, new Set([...st, ...head]));
      const asp = qa.syn.length ? (hasAny(qa.syn, st) ? 1 : 0) : 1;
      return { t, i, st, nums: numbers(t, qa.type === 'count'), rel: qa.syn.length ? topicIn * 0.6 + asp * 0.4 : topicIn };
    });
    d.rel = Math.max(0, ...d.sents.map(s => s.rel));
  }
  // Which sentence answers best.
  const fit = (s, d) => {
    const t = s.t;
    switch (qa.type) {
      case 'measure': return s.nums.some(n => !n.year && (n.kind || n.v > 1)) ? 1 : 0.3;
      case 'count': return s.nums.some(n => !n.year) ? 1 : 0.3;
      case 'when': return s.nums.some(n => n.year) || /\b(\d{3,4} (BC|AD)|century)\b/i.test(t) ? 1 : 0.3;
      case 'who': case 'where': case 'what': return caps(t).some(c => !qStems.has(stem(c.toLowerCase().split(/\s+/)[0]))) ? 1 : 0.5;
      case 'define': return d.src === 'wiktionary' ? 1.3 : s.i === 0 ? 0.9 : 0.6;
      case 'whatis': case 'whois': case 'topic': return s.i === 0 ? 1 : / (is|are|was|were|refers to|means) /.test(t) ? 0.75 : 0.55;
      default: return 1;
    }
  };
  let best = null;
  for (const d of docs) {
    if (d.rel < 0.5 && !(d.src === 'wiktionary' && qa.type === 'define')) continue;
    for (const s of d.sents) {
      if (s.t.length < 20 || s.t.length > 600) continue;
      const pos = s.i === 0 ? 1.12 : 1 - Math.min(0.35, s.i * 0.04);
      const fact = d.src === 'wikidata' && d.facts?.length && qa.crisp ? 1.15 : d.src === 'wikidata' ? 0.7 : 1;
      const kind = d.src === 'hn' ? 0.6 : d.src === 'research' && !['why', 'how', 'yesno'].includes(qa.type) ? 0.75 : 1;
      const score = s.rel * fit(s, d) * (d.trust / 100) * pos * fact * kind;
      if (!best || score > best.score) best = { d, s, score };
    }
  }
  if (!best) return { kind: 'none', q: qa.q, links: [...docs, ...links].filter(d => d.url).slice(0, 10) };

  let ad = best.d, text = tidy(best.s.t);
  const fact = docs.find(d => d.src === 'wikidata')?.facts?.[0];
  if (ad.src === 'wikidata' && qa.crisp) {
    // A bare fact reads better with Wikipedia's sentence beside it: the sentence is
    // the answer, from Wikipedia, and the fact goes on top.
    const wpd = docs.filter(d => d.src === 'wikipedia' && d.rel >= 0.5).sort((a, b) => b.rel - a.rel || a.rank - b.rank)[0];
    const alt = wpd?.sents.filter(s => s.rel >= 0.5 && fit(s, wpd) >= 1).sort((a, b) => b.rel - a.rel || a.i - b.i)[0];
    if (alt) { ad = wpd; text = tidy(alt.t); }
  } else if (text.length < 90) {
    const next = ad.sents[best.s.i + 1];
    if (next && next.rel >= 0.3 && next.t.length < 300) text += ' ' + tidy(next.t);
  }
  // A short answer on top, for questions that have one.
  let head = '';
  if (qa.crisp && fact && (fact.nums.length || ['who', 'what', 'where'].includes(qa.type))) head = fact.value;
  else if (qa.type === 'when') head = (text.match(new RegExp(`\\b\\d{1,2} (?:${MONTHS.join('|')}) \\d{3,4}\\b|\\b(?:${MONTHS.join('|')}) \\d{1,2},? \\d{3,4}\\b`, 'i')) || [])[0] || numbers(text).find(n => n.year)?.raw || '';
  else if (qa.type === 'measure' || qa.type === 'count') {
    const ns = numbers(text, qa.type === 'count').filter(n => !n.year);
    head = (ns.find(n => n.kind) || ns[0])?.raw || '';
  } else if (qa.type === 'define' && ad.src === 'wiktionary') head = '';
  head = head.slice(0, 80);

  // What a source must say to agree.
  const key = { nums: [], names: [], concepts: [], neg: NEG.test(text) };
  if (qa.type === 'when') key.nums = (head ? numbers(head) : numbers(text)).filter(n => n.year);
  else if (qa.type === 'measure' || qa.type === 'count') key.nums = (fact?.nums.length ? fact.nums : numbers(head || text, qa.type === 'count').filter(n => !n.year)).slice(0, 4);
  if (['who', 'what', 'where'].includes(qa.type)) {
    const from = head || caps(text).filter(c => !qStems.has(stem(c.toLowerCase().split(/\s+/)[0]))).slice(0, 2).join(' ');
    key.names = [...new Set(words(from).filter(w => w.length > 2 && !STOP.has(w) && !qStems.has(stem(w))))].slice(0, 4);
  }
  if (!key.nums.length && !key.names.length) key.concepts = keyStems(text).filter(s => !qStems.has(s)).slice(0, 12);

  const verdict = d => {
    if (d === ad) return 'agrees';
    if (d.rel < 0.5) return 'off';
    const near_ = d.sents.filter(s => s.rel >= 0.45).sort((a, b) => b.rel - a.rel).slice(0, 6);
    if (!near_.length) return 'off';
    if (key.nums.length) {
      const ns = d.src === 'wikidata' && d.facts?.length ? d.facts.flatMap(f => f.nums) : near_.flatMap(s => s.nums);
      if (ns.some(n => key.nums.some(k => near(k, n)))) return 'agrees';
      const same = ns.filter(n => qa.type === 'when' ? n.year : !n.year && (!key.nums[0].kind || n.kind === key.nums[0].kind));
      return same.length && (d.src === 'wikidata' || near_.some(s => s.rel >= 0.8)) ? 'differs' : 'silent';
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
    // "Is it...?": yes and no use the same words, so a "not" on one side only is a different answer.
    if (v === 'agrees' && qa.type === 'yesno' && NEG.test(near_[0].t) !== key.neg) v = 'partly';
    return v;
  };
  // One voice per source: Wikipedia's best page, every paper, two readers at most.
  const wpMain = ad.src === 'wikipedia' ? ad : docs.filter(d => d.src === 'wikipedia').sort((a, b) => b.rel - a.rel || a.rank - b.rank)[0];
  let hn = 0;
  const voices = [];
  for (const d of docs) {
    if (d.src === 'wikipedia' && d !== wpMain) continue;
    const v = verdict(d);
    if (v === 'off') continue;
    if (d.src === 'hn' && (d !== ad) && ++hn > 2) continue;
    if (d.src === 'research' && voices.filter(x => x.d.src === 'research').length >= 4) continue;
    const quote = d === ad ? text : d.src === 'wikidata' ? d.text : tidy(d.sents.filter(s => s.rel >= 0.45).sort((a, b) => b.rel - a.rel || a.i - b.i)[0]?.t || d.sents[0]?.t || '');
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
  const used = new Set(voices.map(x => x.d));
  const more = [...docs.filter(d => !used.has(d) && d.src !== 'hn' && d.url), ...links].slice(0, 10);
  return { kind: 'answer', q: qa.q, type: qa.type, head, text, from: ad, img: ad.img || wpMain?.img || '', voices, counted: counted.length, agree, partly, pct, note, more, silent: voices.length - counted.length };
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

function render(res) {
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
  if (res.kind === 'none') {
    o.innerHTML = `<section class="ch-ans none"><p class="ch-asked">${q}</p><h2>No clear answer</h2>
      <p>None of Chorus’s sources answer this directly${res.links?.length ? ', but these might help' : ''}. Try asking it another way, or search the whole web.</p>
      <div class="ch-acts">${web}</div></section>${moreHtml(res.links || [])}`;
    return;
  }
  const pct = res.pct;
  o.innerHTML = `<section class="ch-ans">
    <p class="ch-asked">${q}</p>
    <div class="ch-top">
      <div class="ch-tx">
        ${res.head ? `<p class="ch-head${res.head.length > 14 ? ' long' : ''}">${esc(res.head)}</p>` : ''}
        <p class="ch-text">${esc(res.text)}</p>
        <p class="ch-from">From ${out(res.from.url, `${esc(res.from.site)}${res.from.title && res.from.site !== res.from.title ? `: ${esc(res.from.title)}` : ''}${icon('external')}`)}</p>
      </div>
      ${res.img ? `<img class="ch-img" src="${esc(res.img)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}
    </div>
    <div class="ch-agree${pct === null ? ' solo' : ''}">
      ${meter(pct)}
      <div><b>${pct === null ? 'Only one source' : `${res.agree}${res.partly ? ` (+${res.partly} partly)` : ''} of ${res.counted} sources say the same`}</b><small>${esc(res.note)}</small></div>
    </div>
    <div class="ch-acts">
      <button type="button" class="btn sm" data-share>${icon('send')}Send to a friend</button>
      <button type="button" class="btn sm" data-copy>${icon('copy')}Copy</button>
      ${web}
    </div>
  </section>
  <section class="ch-list">
    <h3>${icon('shield')}Sources, most trusted first</h3>
    ${res.voices.map(x => voiceHtml(x, res)).join('')}
    ${res.silent ? `<p class="fine">Sources marked “Doesn’t say” talk about this but don’t give an answer, so they aren’t counted.</p>` : ''}
  </section>
  ${moreHtml(res.more)}
  <p class="fine ch-foot">${icon('lock')}Your question went straight from this device to these sites. <button type="button" class="link" data-how>How Chorus works</button></p>`;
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
      <span class="ch-who"><b>${esc(d.site)}</b><small>${esc(d.kind)}${d.by ? ` · ${esc(d.by)}` : ''}</small></span>
      <span class="ch-v">${icon(vi)}${vw}</span>
    </header>
    <div class="ch-trust t-${trustWord(d.trust).replace(' ', '').toLowerCase()}" title="${esc(d.why || '')}"><span class="bar"><i style="width:${d.trust}%"></i></span><span>${trustWord(d.trust)} trust</span></div>
    <p class="ch-why">${esc(d.why || '')}</p>
    ${x.quote ? `<blockquote>${mark_(x.quote, want)}</blockquote>` : ''}
    ${out(d.url, `${esc(d.title || d.site)}${icon('external')}`, 'ch-link')}
  </article>`;
}

function moreHtml(list) {
  if (!list.length) return '';
  return `<section class="ch-more"><h3>${icon('globe')}More results</h3>
    ${list.map(d => `<a class="ch-res" href="${esc(d.url)}" target="_blank" rel="noopener noreferrer">
      <small>${esc(host(d.url))}</small><b>${esc(d.title || d.site)}</b>
      ${d.text ? `<span>${esc(tidy(sentences(d.text)[0] || '').slice(0, 180))}</span>` : `<span>${esc(d.kind || '')}</span>`}
    </a>`).join('')}
  </section>`;
}

function shareText(res) {
  if (res.kind === 'calc') return `${res.q} = ${res.answer}`;
  if (res.kind !== 'answer') return res.q;
  const agree = res.pct === null ? `from ${res.from.site}` : `${res.pct}% of sources agree`;
  return `${res.q}\n${res.head ? res.head + ' – ' : ''}${res.text}\n(${agree}, via Chorus) ${res.from.url}`;
}

function how() {
  sheet(`<h2>${mark()}How Chorus works</h2>
    <ol class="ch-how">
      <li><b>It asks several sources at once.</b> Your question goes straight from this device to Wikipedia, Wikidata, Wiktionary, OpenAlex (a catalogue of research papers) and Hacker News. harmonie has no server in between, and your questions are kept only on this device.</li>
      <li><b>It picks the clearest answer,</b> giving more weight to sources that are usually more reliable.</li>
      <li><b>It checks who agrees.</b> For every source that talks about your question, it looks for the same numbers, dates and names, or the same key words. That gives the % that agree. Sources that don’t say either way aren’t counted.</li>
      <li><b>Trust is a rough guide</b> from the kind of source: encyclopedias, fact databases and research that other research cites a lot score high; readers’ comments score low. It doesn’t prove a source right or wrong.</li>
    </ol>
    <p class="fine">Chorus is a quick check, not a fact-checker. It can miss a source that says the opposite in other words, so for anything important, open the sources. Sums are worked out on this device.</p>
    <div class="actions"><button type="button" class="btn primary" data-close>Got it</button></div>`, { cls: 'chhow' });
}
