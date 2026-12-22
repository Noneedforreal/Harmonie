// Web pages for Chorus: what harmonie's search helper found, read on this
// device. Each page is parsed as inert data (nothing on it runs or loads),
// cut down to its main text, and given a rough trust score from the kind of
// site it is on.

/* ---------- asking the search helper ---------- */

// The helper's answer is a line of JSON, then each page's bytes as the site
// sent them (their sizes are in the JSON), so each can be decoded in its own
// character set.
export async function search(base, q, { signal, n = 6, skip = '', ms = 10000 } = {}) {
  const ctl = new AbortController(), stop = () => ctl.abort();
  const t = setTimeout(stop, ms);
  signal?.addEventListener('abort', stop, { once: true });
  try {
    const r = await fetch(base + '/search?' + new URLSearchParams({ q, n, skip }), { signal: ctl.signal, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' });
    if (!r.ok) { const e = new Error('HTTP ' + r.status); e.status = r.status; throw e; }
    const buf = new Uint8Array(await r.arrayBuffer());
    const nl = buf.indexOf(10);
    if (nl < 0 || nl > 200000) throw new Error('Not a search helper answer');
    const head = JSON.parse(new TextDecoder().decode(buf.subarray(0, nl)));
    if (head?.v !== 1 || !Array.isArray(head.results) || !Array.isArray(head.pages)) throw new Error('Not a search helper answer');
    const results = head.results.slice(0, 10).map((x, i) => ({ i, url: webUrl(x?.url), title: text(x?.title, 300), snippet: text(x?.snippet, 400) })).filter(x => x.url && x.title);
    const pages = [];
    let at = nl + 1;
    for (const p of head.pages.slice(0, 10)) {
      const size = Math.max(0, Math.min(400000, Number(p?.size) | 0));
      if (!size) continue;
      if (at + size > buf.length) break;
      const url = webUrl(p.url);
      if (url) pages.push({ i: Number(p.i) | 0, url, type: text(p.type, 100), bytes: buf.subarray(at, at + size) });
      at += size;
    }
    return { engine: text(head.engine, 30), results, pages };
  } finally {
    clearTimeout(t);
    signal?.removeEventListener('abort', stop);
  }
}
const text = (s, max) => (typeof s === 'string' ? s : '').replace(/\s+/g, ' ').trim().slice(0, max);
export function webUrl(u) {
  try { const x = new URL(u); return /^https?:$/.test(x.protocol) && !x.username && !x.password ? x.href : ''; } catch { return ''; }
}
export const hostOf = u => { try { return new URL(u).hostname.replace(/^www\./, '').toLowerCase(); } catch { return ''; } };

/* ---------- reading a page ---------- */

// In the character set the site says (in its headers or the page itself).
export function decode(bytes, type = '') {
  let cs = (/charset=["']?([\w:.-]+)/i.exec(type) || [])[1];
  if (!cs) {
    const start = new TextDecoder('windows-1252').decode(bytes.subarray(0, 4096));
    cs = (/<meta[^>]+charset=["']?([\w:.-]+)/i.exec(start) || [])[1];
  }
  let d;
  try { d = new TextDecoder(cs || 'utf-8'); } catch { d = new TextDecoder('utf-8'); }
  return d.decode(bytes);
}

const parser = typeof DOMParser !== 'undefined' ? new DOMParser() : null;
const ONE = s => String(s || '').replace(/\s+/g, ' ').trim();
// Elements that are never the page's text.
const DROP = 'script,style,noscript,template,svg,canvas,iframe,object,embed,form,button,input,select,textarea,nav,aside,dialog,menu,img,picture,video,audio,map,figure,'
  + '[hidden],[aria-hidden="true"],[role="navigation"],[role="banner"],[role="contentinfo"],[role="complementary"],[role="dialog"],[role="alert"],[role="search"],[role="menu"],[role="menubar"],[role="tablist"]';
// Class and id names of the rest of a page: menus, adverts, sharing buttons and so on.
const JUNK = /(^|[\s_-])(nav|navbar|navigation|menu|footer|sidebar|side-?bar|rail|widget|cookies?|consent|gdpr|banner|advert|advertisement|ads?|adslot|sponsor(ed)?|promo|promotion|related|recommended|recirc|more-stories|read-?more|share|sharing|social|follow|subscribe|subscription|newsletter|sign-?up|login|paywall|popup|modal|overlay|breadcrumbs?|pagination|pager|comments?|disqus|outbrain|taboola|toolbar|tag-?list|author-?bio|byline|credits?|sr-only|visually-hidden|screen-reader-text|skip-?link|print-only|toc|infobox-?nav|navbox|hatnote|reflist|references|mw-editsection)([\s_-]|$)/i;
const BOILER = /(cookies?|subscribe|newsletter|sign up|log ?in|javascript|ad ?blocker|terms of (use|service)|privacy policy|all rights reserved|©|advertisement|sponsored|share (this|on)|follow us|click here|read more|related (articles|stories)|you may also like|recommended for you)/i;
const MEAN = /^(H[1-6]|P|LI|DT|DD|BLOCKQUOTE|PRE|FIGCAPTION|CAPTION|SUMMARY)$/;
const BLOCK = new Set(['P', 'DIV', 'SECTION', 'ARTICLE', 'MAIN', 'LI', 'UL', 'OL', 'DL', 'DT', 'DD', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'PRE', 'TABLE', 'THEAD', 'TBODY', 'TFOOT', 'TR', 'TD', 'TH', 'CAPTION', 'FIGCAPTION', 'HR', 'DETAILS', 'SUMMARY', 'ADDRESS', 'HEADER', 'CENTER']);

// A page as { title, site, desc, date, parts: [{ t, h }], lists: [{ ordered, items, h }], steps }.
// parts are the page's paragraphs, each with the heading it sits under.
// Event handlers ("onclick=") renamed before parsing: a parsed page never runs
// them, but the browser would still check each one against harmonie's security
// policy, and say so in the console.
export const noHandlers = html => String(html).replace(/<[a-zA-Z][^\s>\/]*(?:[^>"']|"[^"]{0,4000}"|'[^']{0,4000}')*>/g, t => t.replace(/(\s|\/|"|')on([a-z]+\s*=)/gi, '$1data-on$2'));

export function read(html, url) {
  if (!parser) return null;
  const doc = parser.parseFromString(noHandlers(html), 'text/html');
  const meta = (...names) => {
    for (const n of names) {
      const el = doc.querySelector(`meta[property="${n}"],meta[name="${n}"],meta[itemprop="${n}"]`);
      const v = ONE(el?.getAttribute('content'));
      if (v) return v;
    }
    return '';
  };
  const ld = linkedData(doc);
  const host = hostOf(url);
  const known = site(host);
  const ogSite = meta('og:site_name');
  const siteName = known.name || (ogSite && ogSite.length <= 40 ? ogSite : host);
  let title = meta('og:title', 'twitter:title') || ld.headline || ONE(doc.querySelector('title')?.textContent) || ONE(doc.querySelector('h1')?.textContent);
  title = cleanTitle(title, siteName, host).slice(0, 200);
  const desc = (meta('description', 'og:description', 'twitter:description') || ld.description).slice(0, 400);
  const date = pickDate([ld.modified, meta('article:modified_time', 'og:updated_time', 'dateModified', 'last-modified'), ld.published,
    meta('article:published_time', 'datePublished', 'date', 'pubdate', 'publish-date', 'dc.date', 'DC.date.issued'), doc.querySelector('time[datetime]')?.getAttribute('datetime')]);

  const body = doc.body;
  if (!body) return null;
  body.querySelectorAll(DROP).forEach(e => e.remove());
  body.querySelectorAll('header,footer').forEach(e => { if (!e.closest('article,main,[role="main"]')) e.remove(); });
  const root = mainOf(body);
  const all = ONE(root.textContent).length;
  // Inside the main part, menus and the like, but never something holding most of the text.
  for (const e of [...root.querySelectorAll('[class],[id]')]) {
    if (!e.isConnected || e === root) continue;
    const name = `${typeof e.className === 'string' ? e.className : ''} ${e.id || ''}`;
    if (JUNK.test(name) && ONE(e.textContent).length < all * 0.4) e.remove();
  }
  const blocks = blocksOf(root);
  const parts = [], lists = new Map(), numbered = new Map();
  let h = '';
  for (const b of blocks) {
    if (/^H[1-6]$/.test(b.tag)) {
      // "1. Solar energy", "2. Wind energy"…: numbered headings are a list too.
      const m = b.t.match(/^#?(\d{1,2})\s*[.):]\s*(\S.{1,118})$/);
      if (m) { const l = numbered.get(b.tag) || []; l.push({ n: +m[1], t: m[2] }); numbered.set(b.tag, l); }
      h = b.t.slice(0, 160); continue;
    }
    if (b.item) {
      const l = lists.get(b.list) || { ordered: b.ordered, items: new Map(), h, link: 0, n: 0 };
      l.items.set(b.item, ((l.items.get(b.item) || '') + ' ' + b.t).trim());
      l.link += b.link * b.t.length; l.n += b.t.length;
      lists.set(b.list, l);
      // Long items are paragraphs too (answers are often written as lists).
      if (b.t.length >= 60 && b.link < 0.5) parts.push({ t: b.t, h });
      continue;
    }
    if (b.tag === 'TR') { parts.push({ t: b.t, h, fact: true }); continue; }
    if (b.t.length < 40 || b.link > 0.6) continue;
    if (b.t.length < 220 && BOILER.test(b.t)) continue;
    parts.push({ t: b.t, h });
  }
  // What the site says about itself in data (questions and answers, steps, lists).
  for (const f of ld.faq) parts.push({ t: f.a, h: f.q });
  const outLists = [...lists.values()]
    .map(l => ({ ordered: l.ordered, h: l.h, link: l.n ? l.link / l.n : 0, items: [...l.items.values()].map(ONE).filter(x => x && x.length < 300) }))
    .filter(l => l.items.length >= 2 && l.items.length <= 60 && l.items.filter(x => x.length < 140).length >= l.items.length * 0.6)
    .slice(0, 12);
  for (const l of numbered.values()) {
    const step = l.length > 1 ? l[1].n - l[0].n : 0;
    if (l.length >= 3 && Math.abs(step) === 1 && l.every((x, i) => !i || x.n - l[i - 1].n === step)) outLists.unshift({ ordered: true, h: title, link: 0, items: l.map(x => x.t).slice(0, 60) });
  }
  if (ld.items.length >= 2) outLists.unshift({ ordered: true, h: 'List', link: 0, items: ld.items.slice(0, 60) });
  const steps = ld.steps.length >= 2 ? ld.steps.slice(0, 20) : null;
  if (ld.ingredients.length) outLists.unshift({ ordered: false, h: 'Ingredients', link: 0, items: ld.ingredients.slice(0, 40) });
  // How much the page says: its paragraphs, lists and steps.
  const textLen = parts.reduce((s, p) => s + p.t.length, 0) + outLists.reduce((s, l) => s + l.items.join(' ').length, 0) + (steps || []).join(' ').length;
  return { title, site: siteName, desc, date, parts: parts.slice(0, 220), lists: outLists, steps, textLen, kind: known.kind, trust: known.trust };
}

// The part of the page that holds its text: the smallest one with most of the paragraphs.
function mainOf(body) {
  const held = new Map(), score = new Map();
  for (const p of body.querySelectorAll('p,pre,blockquote,dd,li')) {
    const len = ONE(p.textContent).length, n = len * (p.tagName === 'LI' ? 0.5 : 1);
    if (!n) continue;
    for (let e = p.parentElement; e; e = e.parentElement) held.set(e, (held.get(e) || 0) + n);
    if (p.tagName !== 'P' || len < 25) continue;
    const a = p.parentElement, b = a?.parentElement;
    if (a) score.set(a, (score.get(a) || 0) + len);
    if (b) score.set(b, (score.get(b) || 0) + len / 2);
  }
  const total = held.get(body) || 0;
  if (!total) return body;
  const cands = new Set();
  for (const sel of ['[itemprop="articleBody"]', 'article', 'main', '[role="main"]', '#mw-content-text', '.mw-parser-output', '#content', '#main-content', '#main', '.post-content', '.entry-content', '.article-body', '.article__body', '.story-body', '.post-body', '.content', '.answer', '#answers'])
    body.querySelectorAll(sel).forEach((e, i) => { if (i < 6) cands.add(e); });
  // The parent holding the most paragraph text, and its ancestors.
  let top = null, topN = 0;
  for (const [e, n] of score) if (n > topN) { top = e; topN = n; }
  for (let e = top, i = 0; e && e !== body && i < 6; e = e.parentElement, i++) cands.add(e);
  let best = body, bestLen = Infinity;
  for (const c of cands) {
    if ((held.get(c) || 0) < total * 0.6) continue;
    const len = ONE(c.textContent).length;
    if (len < bestLen) { best = c; bestLen = len; }
  }
  return best;
}

// The text of each block (paragraph, heading, list item, table row), in order.
function blocksOf(root) {
  const out = [], stack = [];
  let buf = [], linkLen = 0, listN = 0, itemN = 0;
  const top = () => stack[stack.length - 1] || {};
  const flush = () => {
    const t = ONE(buf.join(''));
    const ln = linkLen;
    buf = []; linkLen = 0;
    if (!t) return;
    const c = top();
    out.push({ tag: c.tag || 'DIV', t: t.slice(0, 2000), link: Math.min(1, ln / t.length), list: c.list || 0, item: c.item || 0, ordered: !!c.ordered });
  };
  let n = 0;
  const visit = (node, inLink) => {
    for (let el = node.firstChild; el; el = el.nextSibling) {
      if (++n > 60000) return;
      if (el.nodeType === 3) { buf.push(el.data); if (inLink) linkLen += ONE(el.data).length; continue; }
      if (el.nodeType !== 1) continue;
      const tag = el.tagName;
      if (tag === 'BR') { buf.push(' '); continue; }
      if (tag === 'DL') {
        // "Height: 8,849 m" as a term and its description.
        flush();
        let term = '';
        for (const c of el.children) {
          const t = ONE(c.textContent);
          if (c.tagName === 'DT') term = t.slice(0, 80);
          else if (c.tagName === 'DD' && t) {
            if (term && t.length < 240) out.push({ tag: 'TR', t: `${term.replace(/[:：]\s*$/, '')}: ${t.replace(/\.?$/, '.')}`, link: 0 });
            else { if (term) out.push({ tag: 'H6', t: term, link: 0 }); out.push({ tag: 'DD', t: t.slice(0, 2000), link: 0 }); }
          }
        }
        continue;
      }
      if (tag === 'TR') {
        flush();
        const cells = [...el.children].filter(c => c.tagName === 'TD' || c.tagName === 'TH').map(c => ONE(c.textContent));
        if (cells.length === 2 && cells[0] && cells[1] && cells[0].length < 60 && cells[1].length < 240) out.push({ tag: 'TR', t: `${cells[0].replace(/[:：]\s*$/, '')}: ${cells[1].replace(/\.?$/, '.')}`, link: 0 });
        continue;
      }
      if (!BLOCK.has(tag)) { visit(el, inLink || tag === 'A'); continue; }
      flush();
      // Each block is named after its nearest meaningful element (a heading, a
      // paragraph, a list item), and remembers which list and item it is in.
      const c = top(), ctx = { tag: MEAN.test(tag) ? tag : c.tag || 'DIV', list: c.list, item: c.item, ordered: c.ordered };
      if (tag === 'UL' || tag === 'OL') { ctx.list = ++listN; ctx.ordered = tag === 'OL'; ctx.item = 0; }
      if (tag === 'LI') ctx.item = ++itemN;
      stack.push(ctx);
      visit(el, inLink);
      flush();
      stack.pop();
    }
  };
  visit(root, false);
  flush();
  return out;
}

// Facts the page gives as data for search engines (schema.org JSON-LD).
function linkedData(doc) {
  const o = { headline: '', description: '', published: '', modified: '', faq: [], steps: [], items: [], ingredients: [] };
  let seen = 0;
  const str = v => typeof v === 'string' ? ONE(v.replace(/<[^>]*>/g, ' ')) : '';
  const walk = (x, depth) => {
    if (!x || typeof x !== 'object' || depth > 8 || ++seen > 3000) return;
    if (Array.isArray(x)) { x.forEach(y => walk(y, depth + 1)); return; }
    const type = [].concat(x['@type'] || []).join(' ');
    if (!o.headline && typeof x.headline === 'string') o.headline = str(x.headline);
    if (!o.description && typeof x.description === 'string' && /Article|WebPage|Report|Blog/i.test(type)) o.description = str(x.description);
    if (typeof x.datePublished === 'string' && !o.published) o.published = x.datePublished;
    if (typeof x.dateModified === 'string' && !o.modified) o.modified = x.dateModified;
    if (/\bQuestion\b/.test(type) && x.acceptedAnswer) {
      const a = [].concat(x.acceptedAnswer)[0];
      const q = str(x.name), t = str(a?.text);
      if (q && t && o.faq.length < 20) o.faq.push({ q: q.slice(0, 200), a: t.slice(0, 1500) });
    }
    if (/\b(HowTo|Recipe)\b/.test(type)) {
      const steps = x.step || x.recipeInstructions;
      const add = s => {
        if (typeof s === 'string') { if (str(s)) o.steps.push(str(s).slice(0, 400)); return; }
        if (Array.isArray(s)) { s.forEach(add); return; }
        if (s && typeof s === 'object') { if (s.itemListElement) add(s.itemListElement); else { const t = str(s.text) || str(s.name); if (t) o.steps.push(t.slice(0, 400)); } }
      };
      if (!o.steps.length) add(steps);
      if (Array.isArray(x.recipeIngredient) && !o.ingredients.length) o.ingredients = x.recipeIngredient.map(str).filter(Boolean).slice(0, 40);
    }
    if (/\bItemList\b/.test(type) && Array.isArray(x.itemListElement) && !o.items.length)
      o.items = x.itemListElement.map(e => str(e?.name) || str(e?.item?.name)).filter(Boolean).slice(0, 60);
    for (const k of Object.keys(x)) if (k !== '@context' && typeof x[k] === 'object') walk(x[k], depth + 1);
  };
  for (const s of doc.querySelectorAll('script[type="application/ld+json"]')) {
    try { walk(JSON.parse(s.textContent.slice(0, 200000)), 0); } catch {}
  }
  return o;
}

// "Mount Everest | Height, Facts | Britannica" → "Mount Everest | Height, Facts".
function cleanTitle(t, siteName, host) {
  t = ONE(t);
  const core = host.split('.').slice(-2, -1)[0] || '';
  const parts = t.split(/\s+[|–—·•:-]\s+/);
  if (parts.length > 1) {
    const isSite = p => { const x = p.toLowerCase().replace(/[^a-z0-9]/g, ''); return x === siteName.toLowerCase().replace(/[^a-z0-9]/g, '') || (core.length > 2 && x.includes(core)) || x === host.replace(/[^a-z0-9]/g, ''); };
    while (parts.length > 1 && isSite(parts.at(-1))) parts.pop();
    while (parts.length > 1 && isSite(parts[0])) parts.shift();
    // "Mount Everest | Height, Location, Map, Facts…": search words after the title.
    while (parts.length > 1 && parts[0].length >= 3 && /,.*,/.test(parts.at(-1))) parts.pop();
    return parts.join(' | ');
  }
  return t;
}

function pickDate(list) {
  for (const s of list) {
    if (!s) continue;
    const t = Date.parse(String(s).trim());
    if (Number.isFinite(t) && t > Date.UTC(1990, 0, 1) && t < Date.now() + 864e5) return new Date(t).toISOString().slice(0, 10);
  }
  return '';
}

/* ---------- how far to trust a site ---------- */

// Known sites: [trust out of 100, what kind of site it is, its name].
const KNOWN = `britannica.com 86 Encyclopedia Britannica|wikipedia.org 80 Encyclopedia Wikipedia|worldhistory.org 72 Encyclopedia|newworldencyclopedia.org 60 Encyclopedia|infoplease.com 62 Reference site
nationalgeographic.com 80 Magazine National Geographic|smithsonianmag.com 80 Magazine Smithsonian|history.com 66 Magazine History.com|scientificamerican.com 82 Science magazine Scientific American|newscientist.com 76 Science magazine New Scientist
quantamagazine.org 80 Science magazine Quanta|discovermagazine.com 70 Science magazine Discover|sciencenews.org 78 Science news Science News|livescience.com 68 Science news Live Science|space.com 68 Science news Space.com|phys.org 66 Science news Phys.org
sciencedaily.com 66 Science news ScienceDaily|howstuffworks.com 58 Explainer site HowStuffWorks|wikihow.com 55 How-to wiki wikiHow|khanacademy.org 80 Learning site Khan Academy|ted.com 64 Talks TED
merriam-webster.com 86 Dictionary Merriam-Webster|dictionary.cambridge.org 86 Dictionary Cambridge Dictionary|oed.com 88 Dictionary Oxford English Dictionary|oxfordlearnersdictionaries.com 84 Dictionary Oxford Learner’s Dictionaries|collinsdictionary.com 82 Dictionary Collins
dictionary.com 74 Dictionary Dictionary.com|vocabulary.com 72 Dictionary Vocabulary.com|thefreedictionary.com 62 Dictionary|etymonline.com 78 Dictionary Etymonline|wiktionary.org 78 Dictionary Wiktionary|thesaurus.com 70 Dictionary Thesaurus.com|urbandictionary.com 30 Slang dictionary Urban Dictionary
nature.com 90 Science journal Nature|science.org 90 Science journal Science|cell.com 88 Science journal Cell|pnas.org 88 Science journal PNAS|plos.org 80 Science journal PLOS|frontiersin.org 72 Science journal Frontiers
thelancet.com 90 Medical journal The Lancet|nejm.org 90 Medical journal NEJM|bmj.com 88 Medical journal The BMJ|jamanetwork.com 88 Medical journal JAMA
sciencedirect.com 80 Research publisher ScienceDirect|springer.com 80 Research publisher Springer|wiley.com 80 Research publisher Wiley|tandfonline.com 78 Research publisher Taylor & Francis|mdpi.com 64 Research publisher MDPI
arxiv.org 66 Research archive arXiv|researchgate.net 55 Research site ResearchGate|jstor.org 82 Research library JSTOR|semanticscholar.org 70 Research site Semantic Scholar|pewresearch.org 84 Research centre Pew Research Center|ourworldindata.org 86 Research site Our World in Data
nhs.uk 90 Health service NHS|mayoclinic.org 88 Hospital Mayo Clinic|clevelandclinic.org 84 Hospital Cleveland Clinic|hopkinsmedicine.org 84 Hospital Johns Hopkins Medicine|msdmanuals.com 86 Medical manual MSD Manual|merckmanuals.com 86 Medical manual Merck Manual
webmd.com 66 Health site WebMD|healthline.com 64 Health site Healthline|medicalnewstoday.com 64 Health site Medical News Today|verywellhealth.com 62 Health site Verywell Health|everydayhealth.com 60 Health site|drugs.com 72 Medicine guide Drugs.com|cancer.org 82 Charity American Cancer Society|heart.org 82 Charity American Heart Association
reuters.com 84 News agency Reuters|apnews.com 84 News agency AP News|afp.com 82 News agency AFP|bbc.co.uk 82 Public broadcaster BBC|bbc.com 82 Public broadcaster BBC|npr.org 80 Public broadcaster NPR|pbs.org 80 Public broadcaster PBS
cbc.ca 78 Public broadcaster CBC|abc.net.au 78 Public broadcaster ABC|dw.com 78 Public broadcaster DW|rfi.fr 74 Public broadcaster RFI|france24.com 72 News channel France 24|euronews.com 70 News channel Euronews|aljazeera.com 70 News channel Al Jazeera
nytimes.com 78 Newspaper The New York Times|washingtonpost.com 76 Newspaper The Washington Post|wsj.com 76 Newspaper The Wall Street Journal|ft.com 78 Newspaper Financial Times|theguardian.com 76 Newspaper The Guardian|latimes.com 72 Newspaper Los Angeles Times
usatoday.com 66 Newspaper USA Today|independent.co.uk 66 Newspaper The Independent|telegraph.co.uk 70 Newspaper The Telegraph|thetimes.co.uk 72 Newspaper The Times|irishtimes.com 70 Newspaper The Irish Times|scmp.com 66 Newspaper South China Morning Post
japantimes.co.jp 68 Newspaper The Japan Times|smh.com.au 68 Newspaper The Sydney Morning Herald|hindustantimes.com 60 Newspaper Hindustan Times|economist.com 78 Magazine The Economist|theatlantic.com 72 Magazine The Atlantic|newyorker.com 74 Magazine The New Yorker
time.com 70 Magazine TIME|newsweek.com 56 Magazine Newsweek|forbes.com 58 Magazine Forbes|bloomberg.com 76 News site Bloomberg|politico.com 72 News site Politico|axios.com 70 News site Axios|thehill.com 64 News site The Hill|vox.com 64 News site Vox
huffpost.com 56 News site HuffPost|businessinsider.com 58 News site Business Insider|yahoo.com 55 News site Yahoo|msn.com 55 News site MSN|cnbc.com 68 News channel CNBC|cnn.com 70 News channel CNN|nbcnews.com 70 News channel NBC News|cbsnews.com 70 News channel CBS News
abcnews.go.com 70 News channel ABC News|foxnews.com 58 News channel Fox News|dailymail.co.uk 40 Tabloid Daily Mail|thesun.co.uk 36 Tabloid The Sun|nypost.com 48 Tabloid New York Post|mirror.co.uk 40 Tabloid The Mirror|express.co.uk 38 Tabloid Express|buzzfeed.com 45 Entertainment site BuzzFeed
snopes.com 76 Fact-checker Snopes|politifact.com 76 Fact-checker PolitiFact|factcheck.org 78 Fact-checker FactCheck.org|fullfact.org 78 Fact-checker Full Fact
developer.mozilla.org 88 Documentation MDN|docs.python.org 88 Documentation Python docs|learn.microsoft.com 84 Documentation Microsoft Learn|developer.apple.com 86 Documentation Apple Developer|developers.google.com 84 Documentation Google for Developers
support.microsoft.com 82 Official help Microsoft Support|support.apple.com 86 Official help Apple Support|support.google.com 84 Official help Google Help|w3.org 88 Standards body W3C|whatwg.org 88 Standards body WHATWG|ietf.org 88 Standards body IETF|iso.org 86 Standards body ISO
stackoverflow.com 64 Q&A site Stack Overflow|stackexchange.com 62 Q&A site Stack Exchange|superuser.com 62 Q&A site Super User|askubuntu.com 62 Q&A site Ask Ubuntu|github.com 58 Code site GitHub|w3schools.com 62 Tutorial site W3Schools|geeksforgeeks.org 56 Tutorial site GeeksforGeeks
freecodecamp.org 64 Tutorial site freeCodeCamp|digitalocean.com 66 Tutorial site DigitalOcean|arstechnica.com 72 Tech news Ars Technica|theverge.com 66 Tech news The Verge|wired.com 70 Tech news WIRED|techcrunch.com 64 Tech news TechCrunch|engadget.com 62 Tech news Engadget
cnet.com 62 Tech news CNET|zdnet.com 60 Tech news ZDNET|tomshardware.com 62 Tech news Tom’s Hardware|pcmag.com 62 Tech news PCMag
un.org 86 International organisation United Nations|worldbank.org 86 International organisation World Bank|imf.org 86 International organisation IMF|oecd.org 86 International organisation OECD|europa.eu 86 International organisation European Union
unesco.org 84 International organisation UNESCO|unicef.org 82 Charity UNICEF|redcross.org 78 Charity Red Cross|amnesty.org 72 Charity Amnesty International|greenpeace.org 60 Campaign group Greenpeace
statista.com 68 Statistics site Statista|worldometers.info 60 Statistics site Worldometer|gallup.com 78 Polling company Gallup|timeanddate.com 74 Reference site timeanddate.com|worldatlas.com 60 Reference site WorldAtlas
weather.com 66 Weather site The Weather Channel|accuweather.com 64 Weather site AccuWeather|imdb.com 70 Film database IMDb|rottentomatoes.com 62 Review site Rotten Tomatoes|goodreads.com 56 Book site Goodreads|allmusic.com 70 Music database AllMusic|discogs.com 66 Music database Discogs
espn.com 70 Sports news ESPN|olympics.com 84 Official site Olympics|fifa.com 82 Official site FIFA|uefa.com 82 Official site UEFA|nba.com 82 Official site NBA|nfl.com 82 Official site NFL|mlb.com 82 Official site MLB|transfermarkt.com 62 Sports database Transfermarkt
basketball-reference.com 76 Sports database Basketball Reference|baseball-reference.com 76 Sports database Baseball Reference|pro-football-reference.com 76 Sports database Pro Football Reference
allrecipes.com 58 Recipe site Allrecipes|bbcgoodfood.com 70 Recipe site BBC Good Food|seriouseats.com 72 Recipe site Serious Eats|foodnetwork.com 62 Recipe site Food Network|epicurious.com 66 Recipe site Epicurious|simplyrecipes.com 62 Recipe site Simply Recipes
tripadvisor.com 50 Review site Tripadvisor|lonelyplanet.com 70 Travel guide Lonely Planet|wikivoyage.org 70 Travel guide Wikivoyage
reddit.com 40 Forum Reddit|quora.com 34 Q&A site Quora|answers.com 26 Q&A site Answers.com|answers.yahoo.com 24 Q&A site Yahoo Answers|medium.com 45 Blog Medium|substack.com 46 Blog Substack|blogspot.com 40 Blog Blogger|wordpress.com 40 Blog WordPress.com|tumblr.com 30 Blog Tumblr
fandom.com 50 Fan wiki Fandom|quizlet.com 35 Study cards Quizlet|chegg.com 45 Homework site Chegg|coursehero.com 40 Homework site Course Hero|brainly.com 32 Homework site Brainly|scribd.com 40 Document site Scribd|slideshare.net 40 Document site SlideShare|github.io 45 Personal site`
  .split(/[|\n]/).map(s => s.trim()).filter(Boolean);
const KINDS = ('Encyclopedia|Reference site|Magazine|Science magazine|Science news|Explainer site|How-to wiki|Learning site|Talks|Dictionary|Slang dictionary|Science journal|Medical journal|'
  + 'Research publisher|Research archive|Research site|Research centre|Research library|Health service|Hospital|Medical manual|Health site|Medicine guide|Charity|News agency|Public broadcaster|'
  + 'News channel|Newspaper|News site|Tabloid|Entertainment site|Fact-checker|Documentation|Official help|Standards body|Q&A site|Code site|Tutorial site|Tech news|International organisation|'
  + 'Campaign group|Statistics site|Polling company|Weather site|Film database|Review site|Book site|Music database|Sports news|Official site|Sports database|Recipe site|Travel guide|Forum|Blog|'
  + 'Fan wiki|Study cards|Homework site|Document site|Personal site').split('|');
// "britannica.com 86 Encyclopedia Britannica": the kind is the longest one the rest starts with.
const KNOWN_MAP = new Map(KNOWN.map(s => {
  const m = s.match(/^(\S+) (\d+) (.+)$/);
  const kind = KINDS.filter(k => m[3] === k || m[3].startsWith(k + ' ')).sort((a, b) => b.length - a.length)[0] || 'Website';
  return [m[1], { trust: +m[2], kind, name: m[3].slice(kind.length).trim() }];
}));
const KINDS_WHY = {
  'Government site': 'An official government site.',
  'University site': 'A university’s site, usually written or checked by experts.',
  'International organisation': 'An international organisation’s official site.',
  'Encyclopedia': 'An encyclopedia. Editors check what it says, and it lists its sources.',
  'Dictionary': 'A dictionary, written by language experts.',
  'Slang dictionary': 'A slang dictionary: anyone can add to it, and nobody checks.',
  'Magazine': 'A magazine with editors who check facts.',
  'Science magazine': 'A science magazine. Journalists write it, and editors check it.',
  'Science news': 'A science news site. It reports on research, but quickly.',
  'Science journal': 'A science journal. Other experts check every article before it’s published.',
  'Medical journal': 'A medical journal. Doctors and scientists check every article before it’s published.',
  'Research publisher': 'Publishes research papers that other experts have checked.',
  'Research archive': 'Research shared before other scientists have checked it.',
  'Research site': 'A research site that shows where its numbers come from.',
  'Research centre': 'A research centre that shows where its numbers come from.',
  'Research library': 'A library of research papers.',
  'Health service': 'A national health service, written by doctors and nurses.',
  'Hospital': 'A hospital’s site, written or checked by doctors.',
  'Medical manual': 'A medical guide written by doctors.',
  'Medicine guide': 'A guide to medicines, from official information.',
  'Health site': 'A health website. Medical writers check it, but it isn’t your doctor.',
  'News agency': 'A news agency. Its reporters check facts, and other news sites rely on it.',
  'Public broadcaster': 'A public broadcaster with editors who check facts.',
  'Newspaper': 'A newspaper with editors who check facts.',
  'Tabloid': 'A tabloid. It often gets things wrong, or makes them sound bigger.',
  'Fact-checker': 'A fact-checking site. It shows where its facts come from.',
  'Documentation': 'The official documentation.',
  'Official help': 'The company’s own help pages.',
  'Official site': 'The official site.',
  'Standards body': 'The group that writes the standard.',
  'Q&A site': 'Anyone can answer here, and nobody checks the answers first.',
  'Forum': 'Anyone can post here, and nobody checks it first.',
  'Blog': 'A blog: one person’s writing, not checked by anyone else.',
  'Fan wiki': 'A wiki written by fans.',
  'Homework site': 'Answers shared by students and tutors, often unchecked.',
  'Study cards': 'Flashcards made by students, often unchecked.',
  'Personal site': 'Someone’s own site.',
  'Website': 'A site Chorus doesn’t know. Check who wrote it.',
};
export const whyOf = kind => KINDS_WHY[kind] || `A ${kind.toLowerCase()}.`;

// How far to trust a site, from what kind of site it is.
export function site(host) {
  host = String(host || '').toLowerCase().replace(/^www\./, '');
  for (let h = host; h.includes('.'); h = h.slice(h.indexOf('.') + 1)) {
    const k = KNOWN_MAP.get(h);
    if (k) return { ...k };
  }
  if (/(^|\.)(gov|mil|gouv\.fr|gob\.[a-z]{2}|go\.(jp|kr|th|id)|gc\.ca|canada\.ca|govt\.nz|admin\.ch|bund\.de|gv\.at|overheid\.nl|gov\.[a-z]{2,3})$/.test(host)) return { trust: 88, kind: 'Government site', name: '' };
  if (/(^|\.)int$/.test(host)) return { trust: 86, kind: 'International organisation', name: '' };
  if (/(^|\.)(edu|edu\.[a-z]{2}|ac\.[a-z]{2})$/.test(host)) return { trust: 80, kind: 'University site', name: '' };
  if (/(^|\.)museum$/.test(host)) return { trust: 74, kind: 'Museum', name: '' };
  if (/\.org$/.test(host)) return { trust: 55, kind: 'Website', name: '' };
  return { trust: 50, kind: 'Website', name: '' };
}
