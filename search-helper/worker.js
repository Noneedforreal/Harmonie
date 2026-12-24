// harmonie search helper: a Cloudflare Worker that lets Chorus search the
// whole web and read the pages it finds.
//
// Browsers don't let one website read another's pages, so harmonie can't
// search the web or open a page by itself. This Worker can. For each question
// it asks Marginalia Search's API (an independent search engine that lets
// programs search it, free for non-commercial use, no card needed), reads the
// top pages, and hands them to harmonie, which picks out the answer on your
// device. It keeps nothing. Before it reads a page, it asks the site's
// robots.txt, and leaves the page alone if the site says no.
//
// Setting it up: in the Cloudflare dashboard, go to Workers & Pages → Create
// application → Start with Hello World!, name it harmonie-search (on the same
// account as harmonie-push: harmonie finds it from the push relay's address)
// and deploy. Then Edit code, replace everything with this file, and Deploy.
// Open https://harmonie-search.<your-subdomain>.workers.dev/check to see it work.
//
// It works without a key: it then uses Marginalia's shared key, "public",
// which everyone shares, so it's often busy. Your own key is free: email
// contact@marginalia-search.com, say it's for harmonie, a free messaging app
// with no ads, and ask for a non-commercial key. Then in Cloudflare open
// harmonie-search → Settings → Variables and Secrets → Add: type Secret, name
// MARGINALIA_KEY, and the key as the value. Deploy.
//
// Marginalia's results are CC BY-NC-SA 4.0: harmonie names Marginalia Search
// wherever it shows them, and uses them without making money from them.
//
// A Brave Search key (BRAVE_KEY) still works if you ever have one: Brave goes
// first, and Marginalia steps in when Brave doesn't answer.

// Pages that may use the helper: harmonie on GitHub Pages, and copies running
// on your own computer for testing.
const PAGES = ['https://noneedforreal.github.io'];
const LOCAL = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

const UA = 'Mozilla/5.0 (compatible; harmonie-search/1.0; +https://noneedforreal.github.io/Harmonie/)';
const CAP = 180 * 1024; // the most of each page it reads
const MAX_PAGES = 8;
const SEARCH_MS = 3500; // per search engine
const ALL_MS = 7500; // the whole answer, pages included
const PER_MINUTE = 30; // searches from one internet address

// The name it goes by, for robots.txt (it's in UA too).
const AGENT = 'harmonie-search';
const ROBOTS_MS = 1500; // to fetch a site's robots.txt

// Not worth reading: search engines, and sites that show a login wall or
// little text to a program. They still appear in the results.
const NO_READ = /(^|\.)(duckduckgo\.com|bing\.com|google\.[a-z.]+|youtube\.com|youtu\.be|facebook\.com|instagram\.com|tiktok\.com|x\.com|twitter\.com|threads\.net|pinterest\.[a-z.]+|linkedin\.com|amazon\.[a-z.]+|ebay\.[a-z.]+|apps\.apple\.com|play\.google\.com)$/i;
const NOT_PAGES = /\.(pdf|docx?|xlsx?|pptx?|zip|rar|7z|gz|mp[34]|m4a|mov|avi|wmv|jpe?g|png|gif|webp|svg|exe|dmg|apk|iso)$/i;

export default {
  async fetch(request, env = {}) {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin') || '';
    const allowed = PAGES.includes(origin) || LOCAL.test(origin);
    const cors = {
      'Access-Control-Allow-Origin': allowed ? origin : PAGES[0],
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Max-Age': '86400',
      'Vary': 'Origin',
    };
    const say = (status, text, extra = {}) => new Response(request.method === 'HEAD' ? null : text, {
      status,
      headers: { ...cors, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra },
    });

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (request.method !== 'GET' && request.method !== 'HEAD') return say(405, 'Use GET');
    if (url.pathname === '/') return say(200, 'harmonie search helper: ready. Open /check to try a search.');
    if (url.pathname !== '/search' && url.pathname !== '/check') return say(404, 'Nothing here');
    if (limited(request.headers.get('CF-Connecting-IP') || '')) return say(429, 'Too many searches. Try again in a minute.', { 'Retry-After': '30' });
    if (url.pathname === '/check') return say(200, await check(url.searchParams.get('q'), env));
    if (!allowed) return say(403, 'Only harmonie can use this helper');

    const q = (url.searchParams.get('q') || '').replace(/\s+/g, ' ').trim().slice(0, 300);
    if (!q) return say(400, 'Add a question: /search?q=...');
    const n = Math.max(0, Math.min(MAX_PAGES, parseInt(url.searchParams.get('n') || '6', 10) || 0));
    // Sites harmonie asks by themselves (Wikipedia, say): no need to read them here.
    const skip = (url.searchParams.get('skip') || '').toLowerCase().split(',').map(s => s.trim()).filter(s => /^[a-z0-9.-]+\.[a-z]{2,}$/.test(s)).slice(0, 10);
    const lang = (request.headers.get('Accept-Language') || 'en').slice(0, 100);

    const t0 = Date.now();
    const found = await search(q, lang, env);
    if (!found.results.length && (found.status === 429 || found.status === 503)) return say(429, `${NAME[found.last] || 'The search engine'} asks to slow down. Try again in a minute.`, { 'Retry-After': '60' });
    if (!found.results.length && found.status >= 400 && found.status < 500) return say(503, `${NAME[found.last] || 'The search engine'} said ${found.status}: check its key (see the notes at the top of this Worker).`);
    const pages = await readTop(found.results, n, skip, t0 + ALL_MS);

    // The answer: one line of JSON, then each page as it came, one after the
    // other (their sizes are in the JSON). harmonie decodes and reads them.
    const head = {
      v: 1, q, engine: found.engine, tried: found.tried, took: Date.now() - t0,
      results: found.results.slice(0, 10),
      pages: pages.map(p => ({ i: p.i, url: p.url, status: p.status || 0, type: p.type || '', size: p.bytes ? p.bytes.length : 0, ms: p.ms, error: p.error || '' })),
    };
    const parts = [new TextEncoder().encode(JSON.stringify(head) + '\n'), ...pages.filter(p => p.bytes).map(p => p.bytes)];
    const body = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
    let at = 0;
    for (const p of parts) { body.set(p, at); at += p.length; }
    return new Response(request.method === 'HEAD' ? null : body, {
      status: 200,
      headers: {
        ...cors, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
      },
    });
  },
};

/* ---------- searching ---------- */

const NAME = { marginalia: 'Marginalia Search', brave: 'Brave Search' };

// Search engines don't allow programs to read their result pages, so the
// helper asks one through its API: Brave if you have its key, then Marginalia,
// with your own free key (MARGINALIA_KEY) or the shared one.
async function search(q, lang, env) {
  const tried = [];
  let last = '', status = 0;
  for (const [engine, ask] of [
    env.BRAVE_KEY ? ['brave', () => brave(q, lang, env.BRAVE_KEY)] : null,
    ['marginalia', () => marginalia(q, env.MARGINALIA_KEY || 'public')],
  ].filter(Boolean)) {
    const t = Date.now();
    let r;
    try { r = await within(ask(), SEARCH_MS); } catch (e) { r = { status: 0, results: [], error: e?.message === 'timeout' ? 'took too long' : 'could not connect' }; }
    const results = dedupe(r.results.filter(x => okUrl(x.url) && x.title));
    tried.push({ engine, status: r.status, n: results.length, ms: Date.now() - t, ...(engine === 'marginalia' && !env.MARGINALIA_KEY ? { shared: true } : {}), ...(r.error ? { error: r.error } : {}) });
    last = engine; status = r.status;
    if (results.length) return { engine, results, status, tried, last };
  }
  return { engine: '', results: [], status, tried, last };
}

// Marginalia Search: https://about.marginalia-search.com/article/api
async function marginalia(q, key) {
  const r = await fetch('https://api2.marginalia-search.com/search?' + new URLSearchParams({ query: q, count: '10' }), {
    headers: { 'Accept': 'application/json', 'API-Key': key },
  });
  if (!r.ok) { r.body?.cancel(); return { status: r.status, results: [] }; }
  const j = await r.json();
  return { status: r.status, results: (Array.isArray(j?.results) ? j.results : []).map(x => ({ url: String(x?.url || ''), title: clean(x?.title), snippet: clean(x?.description || x?.snippet || '') })) };
}

async function brave(q, lang, key) {
  const r = await fetch('https://api.search.brave.com/res/v1/web/search?' + new URLSearchParams({ q, count: '10' }), {
    headers: { 'Accept': 'application/json', 'X-Subscription-Token': key, 'Accept-Language': lang },
  });
  if (!r.ok) { r.body?.cancel(); return { status: r.status, results: [] }; }
  const j = await r.json();
  return { status: r.status, results: (j?.web?.results || []).map(x => ({ url: String(x.url || ''), title: clean(x.title), snippet: clean(x.description) })) };
}

/* ---------- reading the pages ---------- */

// The top results, one page per site, all at once.
async function readTop(results, n, skip, deadline) {
  const pick = [], hosts = new Set();
  results.forEach((r, i) => {
    if (pick.length >= n) return;
    let u;
    try { u = new URL(r.url); } catch { return; }
    const h = u.hostname.replace(/^www\./, '').toLowerCase();
    if (hosts.has(h) || NO_READ.test(h) || NOT_PAGES.test(u.pathname) || skip.some(s => h === s || h.endsWith('.' + s))) return;
    hosts.add(h);
    pick.push({ i, url: u.href });
  });
  return Promise.all(pick.map(p => read(p, deadline)));
}

async function read(p, deadline) {
  const t = Date.now(), ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), Math.max(800, Math.min(5000, deadline - t)));
  try {
    // Each address on the way (a page can move): only where robots.txt allows.
    let url = p.url, r;
    for (let hop = 0; ; hop++) {
      const u = new URL(url);
      if (!mayRead(await robotsOf(u, deadline), u.pathname + u.search)) return { ...p, url, ms: Date.now() - t, error: 'the site’s robots.txt says no' };
      r = await fetch(url, {
        headers: { 'User-Agent': UA, 'Accept': 'text/html,application/xhtml+xml;q=0.9,text/plain;q=0.5', 'Accept-Language': 'en;q=0.8' },
        redirect: 'manual', signal: ctl.signal,
      });
      const to = r.status >= 300 && r.status < 400 ? r.headers.get('Location') : '';
      if (!to) break;
      r.body?.cancel();
      let next = '';
      try { next = new URL(to, url).href; } catch {}
      if (hop >= 4 || !okUrl(next)) return { ...p, url, status: r.status, ms: Date.now() - t, error: 'moved too often, or somewhere it can’t go' };
      url = next;
    }
    const type = (r.headers.get('Content-Type') || '').slice(0, 100);
    const done = extra => ({ ...p, url, status: r.status, type, ms: Date.now() - t, ...extra });
    if (!r.ok) { r.body?.cancel(); return done({ error: `the site said ${r.status}` }); }
    if (!/text\/html|application\/xhtml|text\/plain/i.test(type)) { r.body?.cancel(); return done({ error: 'not a web page' }); }
    const reader = r.body.getReader(), got = [];
    let size = 0;
    while (size < CAP) {
      const { done: end, value } = await reader.read();
      if (end) break;
      got.push(value);
      size += value.length;
    }
    reader.cancel().catch(() => {});
    const bytes = new Uint8Array(Math.min(size, CAP));
    let at = 0;
    for (const g of got) { const k = Math.min(g.length, bytes.length - at); if (k <= 0) break; bytes.set(k === g.length ? g : g.subarray(0, k), at); at += k; }
    return done({ bytes });
  } catch (e) {
    return { ...p, ms: Date.now() - t, error: e?.name === 'AbortError' ? 'took too long' : 'could not load' };
  } finally {
    clearTimeout(timer);
  }
}

/* ---------- robots.txt ---------- */

// What a site's robots.txt lets harmonie-search read (RFC 9309): its own
// rules if the site has some for it, otherwise the ones for every program.
// Kept for a day; a site that can't answer (an error, or too slow) is left
// alone for ten minutes, as the standard asks.
const ROBOTS = new Map(), NONE = 'none';
async function robotsOf(u, deadline) {
  const hit = ROBOTS.get(u.origin);
  if (hit && Date.now() < hit.until) return hit.rules;
  let rules = NONE, keep = 10 * 60e3;
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), Math.max(400, Math.min(ROBOTS_MS, deadline - Date.now())));
  try {
    const r = await fetch(u.origin + '/robots.txt', { headers: { 'User-Agent': UA, 'Accept': 'text/plain' }, redirect: 'follow', signal: ctl.signal });
    if (r.ok) { rules = robotsRules(await textUpTo(r, 500 * 1024)); keep = 864e5; }
    else if (r.status >= 400 && r.status < 500) { r.body?.cancel(); rules = []; keep = 864e5; } // no robots.txt: nothing is off limits
    else r.body?.cancel();
  } catch {} finally { clearTimeout(timer); }
  if (ROBOTS.size > 2000) ROBOTS.clear();
  ROBOTS.set(u.origin, { rules, until: Date.now() + keep });
  return rules;
}
function robotsRules(text) {
  const groups = [];
  let cur = null, agentLine = false;
  for (const raw of String(text).split(/\r\n|\r|\n/)) {
    const m = /^\s*([A-Za-z-]+)\s*:\s*([^#]*)/.exec(raw);
    if (!m) continue;
    const k = m[1].toLowerCase(), v = m[2].trim();
    if (k === 'user-agent') {
      if (!cur || !agentLine) { cur = { agents: [], rules: [] }; groups.push(cur); }
      cur.agents.push(v.toLowerCase());
      agentLine = true;
    } else if (k === 'allow' || k === 'disallow') {
      if (cur && v && cur.rules.length < 1000) cur.rules.push({ allow: k === 'allow', path: v.slice(0, 500) });
      if (cur) agentLine = false;
    }
  }
  const mine = groups.filter(g => g.agents.some(a => a === AGENT || a === 'harmonie'));
  return (mine.length ? mine : groups.filter(g => g.agents.includes('*'))).flatMap(g => g.rules);
}
// The longest rule that matches wins; between equal ones, Allow.
function mayRead(rules, path) {
  if (rules === NONE) return false;
  let best = null;
  for (const r of rules) {
    if (!robotsMatch(r.path, path)) continue;
    if (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow)) best = r;
  }
  return !best || best.allow;
}
// * is any run of characters, and $ at the end means the path ends there
// (without it, the path only has to start like the pattern). Matched by hand,
// not with a regular expression: a site could write a rule with many *s that
// takes a regular expression practically forever, and stop every search that
// finds it. This takes at most (path length × pattern length) steps.
function robotsMatch(pattern, path) {
  const end = pattern.endsWith('$'), p = end ? pattern.slice(0, -1) : pattern + '*';
  let i = 0, j = 0, star = -1, from = 0;
  while (i < path.length) {
    if (j < p.length && p[j] === '*') { star = j++; from = i; }
    else if (j < p.length && p[j] === path[i]) { i++; j++; }
    else if (star >= 0) { j = star + 1; i = ++from; }
    else return false;
  }
  while (j < p.length && p[j] === '*') j++;
  return j === p.length;
}
async function textUpTo(r, cap) {
  const reader = r.body.getReader(), got = [];
  let size = 0;
  while (size < cap) { const { done, value } = await reader.read(); if (done) break; got.push(value); size += value.length; }
  reader.cancel().catch(() => {});
  const all = new Uint8Array(Math.min(size, cap));
  let at = 0;
  for (const g of got) { const k = Math.min(g.length, all.length - at); if (k <= 0) break; all.set(k === g.length ? g : g.subarray(0, k), at); at += k; }
  return new TextDecoder().decode(all);
}

/* ---------- small helpers ---------- */

// Ordinary web addresses only: no other ports, no names and passwords, no
// addresses inside a home or office network.
function okUrl(s) {
  let u;
  try { u = new URL(s); } catch { return false; }
  if (!/^https?:$/.test(u.protocol) || u.username || u.password || u.port || s.length > 2000) return false;
  const h = u.hostname.toLowerCase();
  if (!h.includes('.') || /^(localhost|.*\.local|.*\.internal|.*\.lan)$/.test(h)) return false;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h)) {
    const [a, b] = h.split('.').map(Number);
    if (a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224) return false;
  }
  if (h.startsWith('[')) return false;
  return true;
}
function dedupe(list) {
  const seen = new Set();
  return list.filter(x => { const k = x.url.replace(/#.*$/, '').replace(/\/$/, ''); if (seen.has(k)) return false; seen.add(k); return true; });
}
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', mdash: '—', ndash: '–', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', middot: '·', copy: '©', reg: '®', deg: '°' };
function decode(s) {
  return String(s || '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] !== '#') return ENT[e.toLowerCase()] ?? m;
    const c = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return c > 0 && c < 0x110000 ? String.fromCodePoint(c) : m;
  });
}
const clean = s => decode(String(s || '').replace(/<[^>]*>/g, '')).replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim().slice(0, 400);

function within(p, ms) {
  let t;
  return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(new Error('timeout')), ms); })]).finally(() => clearTimeout(t));
}

// Searches in the last minute, by internet address (in this copy of the Worker).
const hits = new Map();
function limited(ip) {
  const now = Date.now(), list = (hits.get(ip) || []).filter(t => now - t < 60000);
  list.push(now);
  if (hits.size > 5000) hits.clear();
  hits.set(ip, list);
  return list.length > PER_MINUTE;
}

// A test anyone can open in a browser: one search, and three pages read.
async function check(q, env) {
  const question = (q || 'How tall is Mount Everest?').replace(/\s+/g, ' ').trim().slice(0, 100);
  const t0 = Date.now();
  const found = await search(question, 'en', env);
  const lines = [`harmonie search helper`, ``, `Searched for: ${question}`];
  for (const t of found.tried) lines.push(`  ${NAME[t.engine]}${t.shared ? ' (the shared key)' : ''}: ${t.n} results${t.status ? ` (it answered ${t.status})` : ''}${t.error ? `, ${t.error}` : ''}, ${(t.ms / 1000).toFixed(1)} s`);
  const shared = found.tried.some(t => t.shared);
  const ownKey = shared ? ['', 'Tip: your own Marginalia key is free and keeps searches from waiting for others. Email contact@marginalia-search.com for a non-commercial key, then add it as a Secret named MARGINALIA_KEY (see the notes at the top of this Worker).'] : [];
  if (!found.results.length) {
    const why = found.status === 429 || found.status === 503 ? `${NAME[found.last]} is busy right now${shared ? ': the shared key is used by everyone' : ''}.`
      : found.status === 401 || found.status === 403 ? `${NAME[found.last]} refused the key (${found.status}): check ${found.last === 'brave' ? 'BRAVE_KEY' : 'MARGINALIA_KEY'}.`
      : found.status >= 400 ? `${NAME[found.last]} answered ${found.status}.`
      : found.tried.some(t => t.error) ? 'The search engine couldn’t be reached.' : 'No results for this question.';
    lines.push('', why, 'Until it answers, Chorus answers from Wikipedia and its other sources.', ...ownKey);
    return lines.join('\n');
  }
  const pages = await readTop(found.results, 3, [], t0 + ALL_MS);
  lines.push('', `Read ${pages.filter(p => p.bytes).length} of ${pages.length} pages:`);
  const size = n => n < 1024 ? `${n} bytes` : `${Math.round(n / 1024)} KB`;
  for (const p of pages) lines.push(`  ${new URL(p.url).hostname}: ${p.bytes ? size(p.bytes.length) : p.error}, ${(p.ms / 1000).toFixed(1)} s`);
  lines.push('', `Top results from ${NAME[found.engine]}:`);
  found.results.slice(0, 5).forEach((r, i) => lines.push(`  ${i + 1}. ${r.title} (${new URL(r.url).hostname})`));
  lines.push('', pages.some(p => p.bytes) ? 'It works: Chorus can search the web.' : 'The search works, but no page could be read.', ...ownKey);
  return lines.join('\n');
}
