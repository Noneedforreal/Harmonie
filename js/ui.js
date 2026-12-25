// UI helpers: icons, avatars, text formatting, toasts, sheets, menus, sounds.

export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ---------- icons (24px grid, stroked) ---------- */

const P = d => `<path d="${d}"/>`;
const PHONE = 'M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z';
const ICONS = {
  phone: P(PHONE),
  hangup: `<g transform="rotate(135 12 12)">${P(PHONE)}</g>`,
  video: '<rect x="2" y="6" width="14" height="12" rx="2.5"/>' + P('M16 10.5l6-3.5v10l-6-3.5'),
  videoOff: '<rect x="2" y="6" width="14" height="12" rx="2.5"/>' + P('M16 10.5l6-3.5v10l-6-3.5M2 2l20 20'),
  mic: P('M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3zM19 10v2a7 7 0 0 1-14 0v-2M12 19v3'),
  micOff: P('M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3zM19 10v2a7 7 0 0 1-14 0v-2M12 19v3M3 3l18 18'),
  screen: '<rect x="2" y="3" width="20" height="14" rx="2"/>' + P('M8 21h8M12 17v4'),
  plus: P('M12 5v14M5 12h14'),
  clip: P('M21.4 11.1l-9.2 9.2a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5'),
  smile: '<circle cx="12" cy="12" r="10"/>' + P('M8 14s1.5 2 4 2 4-2 4-2M9 9h.01M15 9h.01'),
  send: P('M5 12h14M13 6l6 6-6 6'),
  reply: P('M9 17l-5-5 5-5M20 18v-2a4 4 0 0 0-4-4H4'),
  edit: P('M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z'),
  trash: P('M3 6h18M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2'),
  x: P('M18 6L6 18M6 6l12 12'),
  check: P('M20 6L9 17l-5-5'),
  search: '<circle cx="11" cy="11" r="7"/>' + P('M21 21l-4.3-4.3'),
  sliders: P('M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6'),
  users: P('M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M23 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8') + '<circle cx="9" cy="7" r="4"/>',
  userPlus: P('M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M20 8v6M23 11h-6') + '<circle cx="8.5" cy="7" r="4"/>',
  copy: '<rect x="9" y="9" width="13" height="13" rx="2"/>' + P('M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1'),
  share: P('M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8M16 6l-4-4-4 4M12 2v13'),
  more: '<circle cx="5" cy="12" r="1.6" class="fl"/><circle cx="12" cy="12" r="1.6" class="fl"/><circle cx="19" cy="12" r="1.6" class="fl"/>',
  back: P('M15 18l-6-6 6-6'),
  expand: P('M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7'),
  shrink: P('M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7'),
  headset: P('M3 18v-6a9 9 0 0 1 18 0v6M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z'),
  bell: P('M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0'),
  chat: P('M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8z'),
  bellOff: P('M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0M3 3l18 18'),
  file: P('M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6'),
  image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/>' + P('M21 15l-5-5L5 21'),
  play: '<path class="fl" d="M7 4.5v15a1 1 0 0 0 1.5.9l12-7.5a1 1 0 0 0 0-1.8l-12-7.5A1 1 0 0 0 7 4.5z"/>',
  pause: '<rect class="fl" x="6" y="4" width="4" height="16" rx="1"/><rect class="fl" x="14" y="4" width="4" height="16" rx="1"/>',
  down: P('M12 5v14M19 12l-7 7-7-7'),
  download: P('M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3'),
  leave: P('M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9'),
  qr: P('M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h3v3h-3zM18 18h3v3h-3zM21 14v.01M14 21v.01'),
  lock: '<rect x="4" y="11" width="16" height="10" rx="2"/>' + P('M8 11V7a4 4 0 0 1 8 0v4'),
  link: P('M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7'),
  block: '<circle cx="12" cy="12" r="10"/>' + P('M4.9 4.9l14.2 14.2'),
  wave: P('M2 12h2M6 8v8M10 5v14M14 9v6M18 7v10M22 12h-2'),
  user: P('M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2') + '<circle cx="12" cy="7" r="4"/>',
  userMinus: P('M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M23 11h-6') + '<circle cx="8.5" cy="7" r="4"/>',
  camera: P('M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z') + '<circle cx="12" cy="13" r="4"/>',
  flip: P('M1 4v6h6M23 20v-6h-6M20.5 9A9 9 0 0 0 5.6 5.6L1 10m22 4l-4.6 4.4A9 9 0 0 1 3.5 15'),
  speaker: P('M11 5L6 9H2v6h4l5 4V5zM15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14'),
  speakerOff: P('M11 5L6 9H2v6h4l5 4V5zM15.5 8.5a5 5 0 0 1 0 7'),
  settings: '<circle cx="12" cy="12" r="3"/>' + P('M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z'),
  sun: '<circle cx="12" cy="12" r="4.5"/>' + P('M12 1.5v2M12 20.5v2M4.6 4.6L6 6M18 18l1.4 1.4M1.5 12h2M20.5 12h2M4.6 19.4L6 18M18 6l1.4-1.4'),
  moon: P('M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z'),
  minus: P('M5 12h14'),
  fwd: P('M9 18l6-6-6-6'),
  heart: P('M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 0 0 0-7.8z'),
  heartFill: '<path class="fl" d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 0 0 0-7.8z"/>',
  sparkle: P('M11 3l1.8 4.9L17.7 9.7l-4.9 1.8L11 16.4l-1.8-4.9L4.3 9.7l4.9-1.8zM18.5 14.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z'),
  posts: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.8"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.8"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.8"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.8"/>',
  eyeOff: P('M17.9 17.9A10 10 0 0 1 12 20c-7 0-11-8-11-8a18.5 18.5 0 0 1 5.1-5.9M9.9 4.2A9.1 9.1 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.2 3.2M14.1 14.1a3 3 0 1 1-4.2-4.2M1 1l22 22'),
  mobile: '<rect x="6.5" y="2.5" width="11" height="19" rx="2.5"/>' + P('M10.5 18.5h3'),
  tablet: '<rect x="4" y="2.5" width="16" height="19" rx="2.5"/>' + P('M10.5 18.5h3'),
  laptop: '<rect x="4.5" y="5" width="15" height="10.5" rx="1.5"/>' + P('M2 19h20'),
  wifi: P('M2.5 8.8a14 14 0 0 1 19 0M5.5 12.2a9.5 9.5 0 0 1 13 0M8.6 15.5a5 5 0 0 1 6.8 0M12 19h.01'),
  wifiOff: P('M3 3l18 18M8.6 15.5a5 5 0 0 1 6.8 0M12 19h.01M5.5 12.2a9.5 9.5 0 0 1 4-2.2M2.5 8.8a14 14 0 0 1 4.3-2.7M13.8 9.6a9.5 9.5 0 0 1 4.7 2.6M10.2 5.1a14 14 0 0 1 11.3 3.7'),
  balloon: '<path d="M12 3.5c3.3 0 5.8 2.7 5.8 6.1 0 3.7-2.9 7.1-5.8 7.1S6.2 13.3 6.2 9.6c0-3.4 2.5-6.1 5.8-6.1z"/>' + P('M11 16.6l1 1.4 1-1.4M12 18c-.8 1.4.8 2.2 0 3.5'),
  bolt: P('M13 2 3 14h8l-1 8 10-12h-8l1-8z'),
  flame: P('M12 2.6c.9 3.1 3.4 4.9 4.9 7.3 1.1 1.7 1.6 3.3 1.6 5A6.5 6.5 0 0 1 5.5 15c0-2.3 1-4.2 2.5-5.6.2 1.6.9 2.7 2 3.2C9.6 8.9 10.4 5.5 12 2.6z') + P('M12 20.4a2.5 2.5 0 0 1-2.5-2.4c0-1.4 1-2.4 2.5-4.1 1.5 1.7 2.5 2.7 2.5 4.1a2.5 2.5 0 0 1-2.5 2.4z'),
  globe: '<circle cx="12" cy="12" r="9"/>' + P('M3 12h18M12 3c2.5 2.6 3.7 5.6 3.7 9s-1.2 6.4-3.7 9c-2.5-2.6-3.7-5.6-3.7-9S9.5 5.6 12 3z'),
  external: P('M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5'),
  refresh: P('M20 11a8 8 0 0 0-14.7-4.3L4 8M4 4v4h4M4 13a8 8 0 0 0 14.7 4.3L20 16M20 20v-4h-4'),
  shield: P('M12 3l7 3v5c0 4.5-3 8.3-7 10-4-1.7-7-5.5-7-10V6zM9 12l2 2 4-4'),
  clock: '<circle cx="12" cy="12" r="9"/>' + P('M12 7v5l3 2'),
  infinity: P('M12 12c-2-2.6-3.6-4-5.6-4a4 4 0 0 0 0 8c2 0 3.6-1.4 5.6-4zm0 0c2 2.6 3.6 4 5.6 4a4 4 0 0 0 0-8c-2 0-3.6 1.4-5.6 4z'),
  gift: '<rect x="3.5" y="8" width="17" height="4.5" rx="1.2"/><path d="M5 12.5V19a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 19v-6.5M12 8v12.5M12 8c-1-2.7-2.7-4.5-4.5-4.5a2.25 2.25 0 0 0 0 4.5M12 8c1-2.7 2.7-4.5 4.5-4.5a2.25 2.25 0 0 1 0 4.5"/>',
};
export const icon = (n, cls = '') => `<svg class="i ${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[n] || ''}</svg>`;

/* ---------- avatars ---------- */

export const COLORS = ['#ff5a4e', '#ff8a3d', '#f2b134', '#3fbf7f', '#19b9a8', '#3f9cff', '#6c6cff', '#b45fe0', '#e85aa0', '#8a8f98'];
export const safeColor = c => (/^#[0-9a-f]{6}$/i.test(c || '') ? c : '#8a8f98');
export const safeImg = s => (typeof s === 'string' && s.length < 90000 && /^data:image\/(jpeg|png|webp);base64,[a-z0-9+/=]+$/i.test(s) ? s : '');
// "Mila Laurent" → ML, "Theo" → TH. Emoji and symbols are left out ("Mimi 🌊"
// → MI), unless there is nothing else: then the first one is shown whole.
const LETTER = /[\p{L}\p{N}]/u;
export const initials = name => {
  const s = String(name || '').normalize('NFC').trim();
  const w = s.split(/\s+/).map(x => [...x].filter(c => LETTER.test(c))).filter(x => x.length);
  const t = w.length > 1 ? w[0][0] + w[1][0] : w.length ? w[0].slice(0, 2).join('') : '';
  if (t) return [...t.toUpperCase()].slice(0, 2).join('');
  const first = globalThis.Intl?.Segmenter ? [...new Intl.Segmenter().segment(s)][0]?.segment : [...s][0];
  return first || '?';
};
export function avatar(p, size = 40, cls = '') {
  const img = safeImg(p?.avatar);
  const st = `--s:${size}px;--c:${safeColor(p?.color)}`;
  return img
    ? `<span class="av ${cls}" style="${st}" aria-hidden="true"><img src="${img}" alt=""></span>`
    : `<span class="av ${cls}" style="${st}" data-i="${esc(initials(p?.nick || p?.name))}" aria-hidden="true"></span>`;
}

/* ---------- formatting ---------- */

export const fmtTime = ts => new Date(ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
export function fmtDay(ts) {
  const d = new Date(ts), n = new Date();
  const day = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(n) - day(d)) / 864e5);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  if (diff < 7) return d.toLocaleDateString([], { weekday: 'long' });
  return d.toLocaleDateString([], { day: 'numeric', month: 'long', year: d.getFullYear() === n.getFullYear() ? undefined : 'numeric' });
}
export function ago(ts) {
  const s = (Date.now() - ts) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return Math.floor(s / 60) + ' min ago';
  if (s < 86400) return Math.floor(s / 3600) + ' h ago';
  return fmtDay(ts).toLowerCase();
}
export const fmtDur = s => { s = Math.max(0, Math.round(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
export const fmtClock = ms => {
  const s = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(s / 3600);
  return (h ? h + ':' + String(Math.floor(s / 60) % 60).padStart(2, '0') : Math.floor(s / 60)) + ':' + String(s % 60).padStart(2, '0');
};
export const fmtSize = n => n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(0) + ' KB' : (n / 1048576).toFixed(1) + ' MB';

const URL_RE = /\bhttps?:\/\/[^\s<]+[^\s<.,:;"')\]!?]/g;
function inline(s) {
  return s
    .replace(/`([^`\n]+)`/g, '<code>$1</code>')
    .replace(/(^|[\s(])\*([^*\n]+)\*(?=$|[\s).,!?])/g, '$1<b>$2</b>')
    .replace(/(^|[\s(])_([^_\n]+)_(?=$|[\s).,!?])/g, '$1<i>$2</i>')
    .replace(/(^|[\s(])~([^~\n]+)~(?=$|[\s).,!?])/g, '$1<s>$2</s>');
}
// Escapes first, then adds links and light formatting (*bold* _italic_ ~strike~ `code`).
export function markup(text) {
  const t = esc(text);
  let out = '', last = 0;
  for (const m of t.matchAll(URL_RE)) {
    out += inline(t.slice(last, m.index)) + `<a href="${m[0]}" target="_blank" rel="noopener noreferrer">${m[0]}</a>`;
    last = m.index + m[0].length;
  }
  return (out + inline(t.slice(last))).replace(/\n/g, '<br>');
}
const seg = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter() : null;
export function bigEmoji(text) {
  const t = (text || '').trim();
  if (!t || t.length > 40 || !/^[\p{Extended_Pictographic}\p{Emoji_Component}\u200d\ufe0f\s]+$/u.test(t) || !/\p{Extended_Pictographic}/u.test(t)) return false;
  const n = seg ? [...seg.segment(t.replace(/\s/g, ''))].length : [...t].length;
  return n <= 3;
}

/* ---------- toasts ---------- */

// opt.key: a newer notice with the same key replaces it, and untoast(key) clears it.
const keyed = new Map();
export function toast(text, opt = {}) {
  const host = $('#toasts');
  const el = document.createElement('div');
  el.className = 'toast';
  el.innerHTML = `<span>${esc(text)}</span>` + (opt.action ? `<button>${esc(opt.action)}</button>` : '');
  const done = () => { el.remove(); if (opt.key && keyed.get(opt.key) === el) keyed.delete(opt.key); };
  el.addEventListener('click', e => { if (e.target.closest('button')) opt.onAction?.(); done(); });
  if (opt.key) { keyed.get(opt.key)?.remove(); keyed.set(opt.key, el); }
  host.append(el);
  setTimeout(() => el.classList.add('out'), opt.ms || 4200);
  setTimeout(done, (opt.ms || 4200) + 400);
  return el;
}
export function untoast(key) {
  keyed.get(key)?.remove();
  keyed.delete(key);
}

/* ---------- sheets (dialogs) ---------- */

let sheetClose = null;
let sheetN = 0;
export function sheet(html, opt = {}) {
  closeSheet();
  const wrap = document.createElement('div');
  wrap.className = 'scrim';
  wrap.innerHTML = `<div class="sheet ${opt.cls || ''}" role="dialog" aria-modal="true">${html}</div>`;
  $('#layer').append(wrap);
  const el = wrap.firstElementChild;
  // Its name, for screen readers: a label, or else its heading.
  const h = opt.label ? null : el.querySelector('h2') || el.querySelector('h1, h3');
  if (opt.label) el.setAttribute('aria-label', opt.label);
  else if (h) { h.id ||= 'sheet-h' + ++sheetN; el.setAttribute('aria-labelledby', h.id); }
  const close = () => {
    if (!wrap.isConnected) return;
    wrap.classList.add('out');
    setTimeout(() => wrap.remove(), 160);
    sheetClose = null;
    stopPreview();
    opt.onClose?.();
  };
  sheetClose = close;
  wrap.addEventListener('pointerdown', e => { if (e.target === wrap) wrap.dataset.down = '1'; });
  wrap.addEventListener('click', e => {
    if (e.target === wrap && wrap.dataset.down) close();
    delete wrap.dataset.down;
    if (e.target.closest('[data-close]')) close();
  });
  // Unless they already went to a field (a fast typist, or a slow phone).
  requestAnimationFrame(() => {
    if (el.contains(document.activeElement) && document.activeElement !== el) return;
    (el.querySelector('[autofocus]') || el.querySelector('input,button:not([data-close])'))?.focus({ preventScroll: true });
  });
  return el;
}
export function closeSheet() { sheetClose?.(); }
export const sheetOpen = () => !!sheetClose;

/* ---------- popover menus ---------- */

let menuEl = null;
export function closeMenu() { menuEl?.remove(); menuEl = null; }
export function menu(anchor, items, opt = {}) {
  closeMenu();
  const el = menuEl = document.createElement('div');
  el.className = 'menu ' + (opt.cls || '');
  el.setAttribute('role', 'menu');
  el.innerHTML = (opt.head || '') + items.filter(Boolean).map((it, i) =>
    `<button role="menuitem" data-i="${i}" class="${it.danger ? 'danger' : ''}" ${it.disabled ? 'disabled' : ''}>${it.icon ? icon(it.icon) : ''}<span>${esc(it.label)}</span></button>`).join('');
  const list = items.filter(Boolean);
  el.addEventListener('click', e => {
    const b = e.target.closest('[data-i]');
    if (b) { closeMenu(); list[+b.dataset.i].on?.(); }
  });
  document.body.append(el);
  // The size before the pop-in animation scales it, so the menu stays on screen.
  const r = anchor.getBoundingClientRect(), m = { width: el.offsetWidth, height: el.offsetHeight };
  let x = opt.align === 'right' ? r.right - m.width : r.left;
  let y = r.bottom + 6;
  if (y + m.height > innerHeight - 8) y = r.top - m.height - 6;
  el.style.left = Math.max(8, Math.min(x, innerWidth - m.width - 8)) + 'px';
  el.style.top = Math.max(8, y) + 'px';
  el.querySelector('button:not(:disabled)')?.focus({ preventScroll: true });
  opt.onMount?.(el);
  return el;
}
addEventListener('pointerdown', e => { if (menuEl && !menuEl.contains(e.target)) closeMenu(); }, true);
addEventListener('keydown', e => { if (e.key === 'Escape') { if (menuEl) closeMenu(); else closeSheet(); } });

/* ---------- sound ---------- */

let ac = null, sinkId = '';
const snd = { vol: 0.8, ring: 'harmonie', ping: 'chime', on: true };
export const setSounds = p => {
  Object.assign(snd, p);
  // The band takes a moment to get ready: before the first call, not during it.
  // Only the one chosen then: a quick look through them in Settings changes it.
  if (snd.on && RINGS[snd.ring]?.band && !pcms.has(snd.ring)) setTimeout(() => { if (snd.on && RINGS[snd.ring]?.band) bandReady(snd.ring).catch(() => {}); }, 3000);
};
export const audioCtx = () => {
  if (!ac) {
    ac = new (window.AudioContext || window.webkitAudioContext)();
    if (sinkId) ac.setSinkId?.(sinkId).catch(() => {});
  }
  // Safari says 'interrupted' after a phone call or another app took the sound.
  if (ac.state === 'suspended' || ac.state === 'interrupted') ac.resume().catch(() => {});
  return ac;
};
// Sounds follow the speaker chosen in Settings, where the browser allows it.
export function setSoundSink(id) {
  sinkId = id || '';
  if (ac?.setSinkId && ac.sinkId !== sinkId) ac.setSinkId(sinkId).catch(() => {});
}
// at: when to start, on the sound clock (default now). hold: seconds at full
// volume before fading. force: lay it out even while sound is still locked, to
// start with the first tap (sounds that only make sense now leave it off).
export function tone(freqs, { dur = 0.14, gap = 0.08, vol = 0.05, type = 'sine', dest = null, at = 0, hold = 0, force = false } = {}) {
  try {
    const a = audioCtx();
    if ((a.state !== 'running' && !force) || !snd.vol) return;
    let t = (at || a.currentTime) + 0.02;
    const peak = vol * snd.vol * 1.25;
    for (const f of freqs) {
      const o = a.createOscillator(), g = a.createGain();
      o.type = type;
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(peak, t + 0.015);
      if (hold) g.gain.setValueAtTime(peak, t + 0.015 + hold);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g).connect(dest || a.destination);
      o.start(t);
      o.stop(t + dur + 0.05);
      t += gap;
    }
  } catch {}
}
// A major chord runs through every sound: it is called harmonie, after all.
// Ringtones: harmonie's own tunes, each a whole little band played into memory
// by tunes.js (band), and three that are a few plain notes (tones: the notes,
// how they sound, and seconds from one ring to the next). desc: what each
// sounds like, for Settings.
export const RINGS = {
  harmonie: { name: 'Harmonie', desc: 'Big beat', band: true },
  pixel: { name: 'Pixel', desc: '8-bit game', band: true },
  sunny: { name: 'Sunny', desc: 'Marimba groove', band: true },
  bounce: { name: 'Bounce', desc: 'Club, with voices', band: true },
  strum: { name: 'Strum', desc: 'Guitar and whistle', band: true },
  daydream: { name: 'Daydream', desc: 'Lo-fi, calm', band: true },
  oldphone: { name: 'Old phone', desc: 'Desk phone bell', band: true },
  bright: { name: 'Bright', desc: 'Quick chime', tones: [[784, 987.8, 1174.7, 1568, 1174.7, 1568], { dur: 0.22, gap: 0.11, vol: 0.42, hold: 0.05 }, 2.2] },
  soft: { name: 'Soft', desc: 'Gentle chime', tones: [[392, 493.9, 587.3, 784], { dur: 0.8, gap: 0.3, vol: 0.42, hold: 0.12 }, 3] },
  classic: { name: 'Classic', desc: 'Electronic trill', tones: [[1318.5, 1046.5, 1318.5, 1046.5, 1318.5, 1046.5, 1318.5, 1046.5], { dur: 0.07, gap: 0.06, vol: 0.25, hold: 0.03, type: 'square' }, 2.4] },
};
export const PINGS = {
  chime: ['Chime', [987.8, 1318.5], { dur: 0.16, gap: 0.07, vol: 0.04 }],
  pop: ['Pop', [523.3, 1046.5], { dur: 0.06, gap: 0.045, vol: 0.06, type: 'triangle' }],
  drop: ['Drop', [1568, 1174.7, 784], { dur: 0.12, gap: 0.06, vol: 0.04 }],
  bell: ['Bell', [1318.5], { dur: 0.6, vol: 0.05 }],
};
// Where the band can't play: its chord, as plain tones.
const BAND_TONES = [[523.3, 659.3, 784, 1046.5, 784, 659.3], { dur: 0.42, gap: 0.14, vol: 0.42, hold: 0.08, type: 'triangle' }, 2.6];
const play = (set, k) => { const [, f, o] = set[k] || Object.values(set)[0]; tone(f, o); };
export const sfx = {
  msg: () => play(PINGS, snd.ping),
  join: () => tone([523.3, 659.3, 784], { dur: 0.22, gap: 0.08 }),
  leave: () => tone([784, 659.3, 523.3], { dur: 0.22, gap: 0.08 }),
  out: () => tone([659.3], { dur: 0.08, vol: 0.025 }),
  // A camera's click: a short burst of noise.
  shutter: () => {
    try {
      const a = audioCtx();
      if (a.state !== 'running' || !snd.vol) return;
      const n = Math.floor(a.sampleRate * 0.08), b = a.createBuffer(1, n, a.sampleRate), d = b.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n) ** 3;
      const s = a.createBufferSource(), f = a.createBiquadFilter(), g = a.createGain();
      f.type = 'bandpass'; f.frequency.value = 2600; f.Q.value = 0.7;
      g.gain.value = 0.3 * snd.vol;
      s.buffer = b;
      s.connect(f).connect(g).connect(a.destination);
      s.start();
    } catch {}
  },
};

/* ---------- the band ---------- */

// A band plays its tune (6 to 17 seconds) into memory once, in a worker so the
// page doesn't stall (here, where there's no worker), and then it goes round. A
// slow phone can take a few seconds: the chosen one starts soon after harmonie
// does. Two are kept: the chosen one, and the last one heard.
const pcms = new Map(), bufs = new WeakMap();
export function bandReady(k = RINGS[snd.ring]?.band ? snd.ring : 'harmonie') {
  if (!RINGS[k]?.band) k = 'harmonie';
  let p = pcms.get(k);
  if (p) { pcms.delete(k); pcms.set(k, p); return p; }
  p = new Promise((res, rej) => {
    const here = () => import('./tunes.js').then(m => res(m.TUNES[k](44100)), rej);
    let w;
    try { w = new Worker(new URL('./tunes.js', import.meta.url), { type: 'module' }); } catch { return here(); }
    const late = setTimeout(() => { w.terminate(); here(); }, 20000);
    w.onmessage = e => { clearTimeout(late); w.terminate(); if (e.data?.L) res(e.data); else here(); };
    w.onerror = e => { e.preventDefault?.(); clearTimeout(late); w.terminate(); here(); };
    w.postMessage({ tune: k, sr: 44100 });
  });
  p.catch(() => { if (pcms.get(k) === p) pcms.delete(k); });
  pcms.set(k, p);
  for (const o of pcms.keys()) if (pcms.size > 2 && o !== k && o !== snd.ring) pcms.delete(o);
  return p;
}
// A band from `at` on the sound clock, round and round for `secs`, fading out
// over the last `fade` seconds.
function band(a, pcm, dest, at, secs, fade = 1) {
  let buf = bufs.get(pcm);
  if (buf?.ctx !== a) {
    const b = a.createBuffer(2, pcm.L.length, pcm.sr);
    b.getChannelData(0).set(pcm.L);
    b.getChannelData(1).set(pcm.R);
    bufs.set(pcm, buf = { ctx: a, b });
  }
  const src = a.createBufferSource(), g = a.createGain(), v = snd.vol * 1.1;
  src.buffer = buf.b;
  src.loop = true;
  g.gain.setValueAtTime(v, at);
  g.gain.setValueAtTime(v, at + secs - fade);
  g.gain.linearRampToValueAtTime(0.0001, at + secs);
  src.connect(g).connect(dest);
  src.start(at);
  src.stop(at + secs + 0.05);
  return src;
}
// A ringtone or message sound, once, to hear it. A band's comes back round to
// its start, and fades. on(what) hears how it goes: 'wait' while a band is
// played into memory, 'play', and 'end' once it's over or stopped.
let pre = null;
const over = (me, ms) => { me.t = setTimeout(() => { if (pre === me) { pre = null; me.on('end'); } }, ms); };
export function preview(set, k, on = () => {}) {
  stopPreview();
  const me = pre = { on }, ring = set === 'ring' ? RINGS[k] : null;
  if (!ring?.band) {
    const [f, o] = ring ? ring.tones : (PINGS[k] || []).slice(1);
    if (!f) { pre = null; return on('end'); }
    tone(f, o);
    on('play');
    return over(me, ((f.length - 1) * (o.gap ?? 0.08) + (o.dur ?? 0.14)) * 1000 + 150);
  }
  // The tap that asked for it may still be waking the sound up.
  const a = audioCtx();
  const up = a.state === 'running' || Promise.race([a.resume(), new Promise(r => setTimeout(r, 1000))]).catch(() => {});
  on('wait');
  Promise.all([bandReady(k), up]).then(([pcm]) => {
    if (pre !== me) return;
    if (a.state !== 'running' || !snd.vol) { pre = null; return on('end'); }
    const secs = pcm.L.length / pcm.sr + 1.5;
    me.bus = a.createGain();
    me.bus.connect(a.destination);
    me.src = band(a, pcm, me.bus, a.currentTime + 0.03, secs, 1.5);
    on('play');
    over(me, secs * 1000 + 100);
  }, () => { if (pre === me) { pre = null; tone(BAND_TONES[0], BAND_TONES[1]); on('end'); } });
}
export function stopPreview() {
  const p = pre;
  pre = null;
  if (!p) return;
  clearTimeout(p.t);
  p.on('end');
  if (!p.bus) return;
  try {
    const t = p.bus.context.currentTime;
    p.bus.gain.setTargetAtTime(0, t, 0.03);
    p.src.stop(t + 0.25);
    setTimeout(() => p.bus.disconnect(), 300);
  } catch {}
}
// A short chord through one particular speaker, to check it is the right one.
export async function testSpeaker(id) {
  const a = audioCtx();
  await a.resume().catch(() => {});
  const dest = a.createMediaStreamDestination(), el = new Audio();
  el.srcObject = dest.stream;
  if (id && el.setSinkId) await el.setSinkId(id).catch(() => {});
  await el.play().catch(() => {});
  tone([523.3, 659.3, 784, 1046.5], { dur: 0.5, gap: 0.16, vol: 0.07, dest });
  setTimeout(() => { el.pause(); el.srcObject = null; }, 1600);
}
// Browsers allow sound only after a tap or a key press. Wake it on each one,
// because iPhones don't count every kind of touch, and they pause sound again
// after a phone call or when harmonie goes to the background.
let warm = false;
const wake = () => {
  try {
    const a = audioCtx();
    // Older iPhones also want something actually played during the tap.
    if (!warm && a.state !== 'running') {
      const b = a.createBufferSource();
      b.buffer = a.createBuffer(1, 1, 22050);
      b.connect(a.destination);
      b.start(0);
    }
    if (a.state === 'running') warm = true;
  } catch {}
};
for (const ev of ['pointerdown', 'touchend', 'click', 'keydown']) addEventListener(ev, wake, { capture: true, passive: true });
export const soundReady = () => ac?.state === 'running';

/* ---------- ringing ---------- */

// The ringtone, the ringback while calling, and the call-waiting beep are laid
// out on the sound card's own clock for the next minute, so they keep their
// rhythm when the browser slows the timers of a page in the background. If
// sound is still locked, they start with the first tap.
const LOOPS = {
  back: [[440, 554.4], { dur: 1.2, gap: 0, vol: 0.03, hold: 0.7 }, 4],
  wait: [[784, 784], { dur: 0.18, gap: 0.3, vol: 0.08, hold: 0.08 }, 5],
};
let loop = null;
const tones = ([f, o, every], bus, t0) => { for (let k = 0; k * every < 60; k++) tone(f, { ...o, dest: bus, at: t0 + k * every, force: true }); };
export function startLoop(kind) {
  stopLoop();
  stopPreview();
  try {
    const a = audioCtx(), bus = a.createGain(), t0 = a.currentTime + 0.05;
    bus.connect(a.destination);
    const lp = loop = { kind, bus }, ring = kind === 'ring' ? RINGS[snd.ring] || RINGS.harmonie : null;
    if (!ring?.band) return tones(ring ? ring.tones : LOOPS[kind], bus, t0);
    // The band, as soon as it's ready (usually it already is).
    bandReady().then(pcm => {
      if (loop === lp && snd.vol) lp.src = band(a, pcm, bus, Math.max(t0, a.currentTime + 0.03), 60);
    }, () => { if (loop === lp) tones(BAND_TONES, bus, t0); });
  } catch {}
}
// Stops the sound that is looping, or only a sound of one kind.
export function stopLoop(kind) {
  if (!loop || (kind && loop.kind !== kind)) return;
  const { bus, src } = loop;
  loop = null;
  try {
    const t = bus.context.currentTime;
    bus.gain.setTargetAtTime(0, t, 0.02);
    src?.stop(t + 0.25);
    setTimeout(() => bus.disconnect(), 250);
  } catch {}
}
export const looping = () => loop?.kind || '';

/* ---------- system notifications ---------- */

// o: body, tag, icon, silent, sticky (stays until answered), actions, renotify.
// Returns whether one was shown.
const shown = new Set();
export async function showNote(title, o = {}) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return false;
  const opts = {
    body: o.body || '', tag: o.tag || '', renotify: !!o.tag && o.renotify !== false, silent: !!o.silent,
    requireInteraction: !!o.sticky, icon: o.icon || 'icons/icon-192.png', badge: 'icons/badge-96.png',
    timestamp: Date.now(), data: { tag: o.tag || '' },
  };
  if (o.vibrate && !o.silent) opts.vibrate = o.vibrate;
  try {
    const reg = await navigator.serviceWorker?.getRegistration?.();
    if (reg?.active) {
      await reg.showNotification(title, o.actions ? { ...opts, actions: o.actions } : opts);
      return true;
    }
  } catch {}
  try {
    const n = new Notification(title, opts);
    shown.add(n);
    n.onclose = () => shown.delete(n);
    n.onclick = () => { window.focus(); dispatchEvent(new CustomEvent('harmonie:open', { detail: o.tag })); n.close(); };
    return true;
  } catch { return false; }
}
// Takes away the notifications with this tag (all of harmonie's without one).
export async function clearNotes(tag) {
  if (!('Notification' in window)) return;
  for (const n of shown) if (!tag || n.tag === tag) n.close();
  try {
    const reg = await navigator.serviceWorker?.getRegistration?.();
    for (const n of (await reg?.getNotifications?.(tag ? { tag } : {})) || []) n.close();
  } catch {}
}
