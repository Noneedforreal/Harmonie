// harmonie credits: who made the pictures and words that Encore and Chorus
// show from other sites, and under which license.
//
// Pictures from Wikipedia live on Wikimedia Commons. They're free to use when
// their author and license are named, so before one is shown, harmonie asks
// Commons for both (25 pictures a question). A picture it can't credit isn't
// shown. Pictures kept on Wikipedia itself, not on Commons, are never shown:
// many are only allowed there ("fair use").

import { esc } from './ui.js';

export const WIKI_TEXT = { lic: 'CC BY-SA 4.0', licUrl: 'https://creativecommons.org/licenses/by-sa/4.0/' };

// iNaturalist's licenses that allow showing a photo here: free ones that
// allow changes (a photo is cut to fit its card) and any use.
export const INAT_OK = {
  cc0: { lic: 'CC0', licUrl: 'https://creativecommons.org/publicdomain/zero/1.0/' },
  'cc-by': { lic: 'CC BY 4.0', licUrl: 'https://creativecommons.org/licenses/by/4.0/' },
  'cc-by-sa': { lic: 'CC BY-SA 4.0', licUrl: 'https://creativecommons.org/licenses/by-sa/4.0/' },
};

const API = 'https://commons.wikimedia.org/w/api.php';
const known = new Map(); // file name → credit, or null: no license given

const strip = s => String(s || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
const key = f => f.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase());
const okUrl = u => { try { const x = new URL(u, 'https://commons.wikimedia.org/'); return /^https?:$/.test(x.protocol) && !x.username && !x.password ? x.href : ''; } catch { return ''; } };

// The file a picture comes from, if it's on Commons: '' otherwise.
export function commonsFile(src) {
  const m = /^https:\/\/upload\.wikimedia\.org\/wikipedia\/commons\/(?:thumb\/)?[0-9a-f]\/[0-9a-f]{2}\/([^/?#]+)/.exec(String(src || ''));
  if (!m) return '';
  try { return decodeURIComponent(m[1]); } catch { return ''; }
}
export const filePage = f => 'https://commons.wikimedia.org/wiki/File:' + encodeURIComponent(f.replace(/ /g, '_'));

// Credits for these files, from Commons: a Map of file → credit (or null).
// ms: how long to wait for Commons.
export async function commonsCredits(files, signal, ms = 8000) {
  const want = [...new Set(files.filter(f => f && !known.has(key(f))))];
  for (let i = 0; i < want.length; i += 25) {
    const batch = want.slice(i, i + 25);
    const q = new URLSearchParams({
      action: 'query', format: 'json', formatversion: 2, origin: '*', prop: 'imageinfo', iiprop: 'extmetadata',
      iiextmetadatafilter: 'Artist|Attribution|LicenseShortName|LicenseUrl|NonFree', titles: batch.map(f => 'File:' + f).join('|'),
    });
    const ctl = new AbortController(), stop = () => ctl.abort(), t = setTimeout(stop, ms);
    signal?.addEventListener('abort', stop, { once: true });
    try {
      const r = await fetch(API + '?' + q, { signal: ctl.signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
      const j = r.ok ? await r.json() : null;
      for (const p of j?.query?.pages || []) {
        const f = String(p.title || '').replace(/^File:/, '');
        const m = p.imageinfo?.[0]?.extmetadata;
        if (!f) continue;
        if (!m) { if (p.missing || p.invalid) known.set(key(f), null); continue; }
        const lic = strip(m.LicenseShortName?.value).slice(0, 40);
        const nonfree = /^true$/i.test(String(m.NonFree?.value || ''));
        // The author's own wording for the credit, if they gave one; else the author.
        const by = strip(m.Attribution?.value || m.Artist?.value).slice(0, 90);
        known.set(key(f), lic && !nonfree ? { by, lic, licUrl: okUrl(strip(m.LicenseUrl?.value)), page: filePage(key(f)) } : null);
      }
    } catch {} finally { clearTimeout(t); signal?.removeEventListener('abort', stop); }
  }
  return new Map(files.map(f => [f, known.get(key(f || '')) || null]));
}

// Give each thing with a picture (x.img) its credit (x.credit), or take the
// picture away if it can't be credited. Ones that have a credit keep it.
export async function creditPics(list, signal, ms) {
  const todo = list.filter(x => x?.img && !x.credit);
  for (const x of todo) if (!commonsFile(x.img)) x.img = '';
  const files = todo.filter(x => x.img).map(x => commonsFile(x.img));
  if (!files.length) return list;
  const got = await commonsCredits(files, signal, ms);
  for (const x of todo) {
    if (!x.img) continue;
    const c = got.get(commonsFile(x.img));
    if (c) x.credit = c; else x.img = '';
  }
  return list;
}

// "Photo: Jane Doe · CC BY-SA 4.0", with links to the picture's page and the license.
export function creditHtml(c, what = 'Photo') {
  if (!c) return '';
  const a = (u, t) => u ? `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${t}</a>` : t;
  const by = c.by ? a(c.page, esc(c.by)) : a(c.page, 'Wikimedia Commons');
  return `${esc(what)}: ${by} · ${a(c.licUrl, esc(c.lic))}`;
}
