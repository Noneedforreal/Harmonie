// harmonie search helper: a Cloudflare Worker that lets Chorus search the
// whole web and read the pages it finds.
//
// Browsers don't let one website read another's pages, so harmonie can't
// search the web or open a page by itself. This Worker can. For each question
// it asks a search engine (DuckDuckGo, or Bing if DuckDuckGo doesn't answer),
// reads the top pages, and hands them to harmonie, which picks out the
// answer on your device. It keeps nothing, and needs no keys or settings.
//
// Setting it up: in the Cloudflare dashboard, go to Workers & Pages → Create
// application → Start with Hello World!, name it harmonie-search (on the same
// account as harmonie-push: harmonie finds it from the push relay's address)
// and deploy. Then Edit code, replace everything with this file, and Deploy.
// Open https://harmonie-search.<your-subdomain>.workers.dev/check to see it work.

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

// The first search engine that gives at least three results.
async function search(q, lang, env) {
  const engines = [
    env.BRAVE_KEY && ['brave', () => brave(q, lang, env.BRAVE_KEY)],
    ['duckduckgo', () => duckduckgo(q, lang)],
    ['bing', () => bing(q, lang)],
  ].filter(Boolean);
  const tried = [];
  let best = { engine: '', results: [] };
  for (const [engine, go] of engines) {
    const t = Date.now();
    let r;
    try { r = await within(go(), SEARCH_MS); } catch (e) { r = { status: 0, results: [], error: e?.message === 'timeout' ? 'took too long' : 'could not connect' }; }
    const results = dedupe(r.results.filter(x => okUrl(x.url) && x.title));
    tried.push({ engine, status: r.status, n: results.length, ms: Date.now() - t, ...(r.error ? { error: r.error } : {}) });
    if (results.length > best.results.length) best = { engine, results };
    if (results.length >= 3) break;
  }
  return { ...best, tried };
}

async function duckduckgo(q, lang) {
  const r = await fetch('https://html.duckduckgo.com/html/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': UA, 'Accept': 'text/html', 'Accept-Language': lang, 'Referer': 'https://html.duckduckgo.com/' },
    body: new URLSearchParams({ q, kl: 'wt-wt' }).toString(),
  });
  if (!r.ok) { r.body?.cancel(); return { status: r.status, results: [] }; }
  const out = [];
  let cur = null, ad = 0, field = '';
  await new HTMLRewriter()
    .on('.result--ad', { element(e) { ad++; e.onEndTag(() => { ad--; }); } })
    .on('a.result__a', {
      element(e) {
        cur = null;
        const u = unwrap(e.getAttribute('href') || '');
        if (ad || !u) return;
        cur = { url: u, title: '', snippet: '' };
        out.push(cur);
        field = 'title';
        e.onEndTag(() => { field = ''; });
      },
      text(t) { if (cur && field === 'title') cur.title += t.text; },
    })
    .on('.result__snippet', {
      element(e) { if (cur && !ad) { field = 'snippet'; e.onEndTag(() => { field = ''; }); } },
      text(t) { if (cur && field === 'snippet') cur.snippet += t.text; },
    })
    .transform(r).arrayBuffer();
  return { status: r.status, results: out.map(x => ({ url: x.url, title: clean(x.title), snippet: clean(x.snippet) })) };
}
// DuckDuckGo's links go through duckduckgo.com/l/?uddg=<the real address>.
function unwrap(href) {
  try {
    const u = new URL(decode(href), 'https://duckduckgo.com/');
    if (/(^|\.)duckduckgo\.com$/.test(u.hostname)) return u.pathname === '/l/' ? u.searchParams.get('uddg') || '' : '';
    return u.href;
  } catch { return ''; }
}

async function bing(q, lang) {
  const r = await fetch('https://www.bing.com/search?' + new URLSearchParams({ format: 'rss', q, count: '10' }), {
    headers: { 'User-Agent': UA, 'Accept': 'application/rss+xml, application/xml, text/xml', 'Accept-Language': lang },
  });
  if (!r.ok) { r.body?.cancel(); return { status: r.status, results: [] }; }
  const xml = (await r.text()).slice(0, 400000), out = [];
  for (const m of xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)) {
    const get = tag => (m[1].match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, 'i')) || [])[1] || '';
    const cdata = s => s.replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, '$1');
    // The feed's text is HTML written inside XML: decoded once for each.
    const text = tag => clean(decode(cdata(get(tag))));
    out.push({ url: decode(cdata(get('link'))).trim(), title: text('title'), snippet: text('description') });
  }
  return { status: r.status, results: out };
}

// Brave's search API, if you add a key (a variable named BRAVE_KEY). Optional.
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
    const r = await fetch(p.url, {
      headers: { 'User-Agent': UA, 'Accept': 'text/html,application/xhtml+xml;q=0.9,text/plain;q=0.5', 'Accept-Language': 'en;q=0.8' },
      redirect: 'follow', signal: ctl.signal,
    });
    const type = (r.headers.get('Content-Type') || '').slice(0, 100);
    const done = extra => ({ ...p, url: okUrl(r.url) ? r.url : p.url, status: r.status, type, ms: Date.now() - t, ...extra });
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
  for (const t of found.tried) lines.push(`  ${t.engine}: ${t.n} results${t.status ? ` (it answered ${t.status})` : ''}${t.error ? `, ${t.error}` : ''}, ${(t.ms / 1000).toFixed(1)} s`);
  if (!found.results.length) {
    lines.push('', 'No search engine gave results, so Chorus will answer from Wikipedia and its other sources for now.');
    return lines.join('\n');
  }
  const pages = await readTop(found.results, 3, [], t0 + ALL_MS);
  lines.push('', `Read ${pages.filter(p => p.bytes).length} of ${pages.length} pages:`);
  const size = n => n < 1024 ? `${n} bytes` : `${Math.round(n / 1024)} KB`;
  for (const p of pages) lines.push(`  ${new URL(p.url).hostname}: ${p.bytes ? size(p.bytes.length) : p.error}, ${(p.ms / 1000).toFixed(1)} s`);
  lines.push('', `Top results from ${found.engine}:`);
  found.results.slice(0, 5).forEach((r, i) => lines.push(`  ${i + 1}. ${r.title} (${new URL(r.url).hostname})`));
  lines.push('', pages.some(p => p.bytes) ? 'It works: Chorus can search the web.' : 'The search works, but no page could be read.');
  return lines.join('\n');
}
