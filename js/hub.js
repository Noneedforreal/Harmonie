// The social button: tap it for the camera. Hold it, and it splits into three:
// Chorus (ask anything), Posts (friends and their friends) and Encore (the
// whole internet, endlessly). Slide onto one and let go, or let go first and
// tap one. With a keyboard: Enter for the camera, the arrow keys for the three.

import { esc, icon } from './ui.js';

let A = null; // what the app lends (see app.js)
const HOLD_MS = 380;
const ITEMS = [
  { k: 'chorus', name: 'Chorus', sub: 'Ask anything', icon: 'search' },
  { k: 'posts', name: 'Posts', sub: 'Your friends', icon: 'posts' },
  { k: 'encore', name: 'Encore', sub: 'Everything', icon: 'infinity' },
];

let press = null; // the button being held: { el, id, timer, x, y }
let swallow = 0, swallowAt = null; // until when, and where, a click is the end of a press already handled
let fan = null; // the three, when out: { el, from, hot, held }

export function init(hooks) {
  A = hooks;
  document.addEventListener('pointerdown', onDown, true);
  document.addEventListener('pointermove', onMove, true);
  document.addEventListener('pointerup', onUp, true);
  document.addEventListener('pointercancel', onCancel, true);
  document.addEventListener('click', onClick, true);
  document.addEventListener('contextmenu', e => { const b = e.target.closest?.('[data-hub]'); if (b) { e.preventDefault(); if (!fan) open(b, false); } }, true);
  document.addEventListener('keydown', onKey, true);
  // Once the three are out, a finger sliding to one must not scroll the page.
  document.addEventListener('touchmove', e => { if (fan?.held) e.preventDefault(); }, { passive: false });
}

export const isOpen = () => !!fan;

// The button: 'big' on the home screen, 'pill' in the home screen's top bar, and
// 'top' (round) in the top bar of Posts, Chorus and Encore. n: new posts.
export function button(kind, n = 0) {
  const badge = n ? `<span class="badge" aria-hidden="true">${n > 99 ? '99+' : n}</span>` : '';
  const label = `Camera. Tap to snap, hold for Chorus, Posts and Encore${n ? `. ${n} new post${n === 1 ? '' : 's'}` : ''}`;
  const dots = `<span class="hub-dots" aria-hidden="true"><i></i><i></i><i></i></span>`;
  if (kind === 'big') {
    return `<button type="button" class="hub big" data-hub aria-haspopup="menu" aria-label="${esc(label)}">
      <span class="hub-i">${icon('camera')}</span>
      <span class="hub-t"><b>Camera</b> <small>Tap to snap, hold for Chorus, Posts and Encore</small></span>
      ${dots}${badge}
    </button>`;
  }
  if (kind === 'pill') return `<button type="button" class="hub pill" data-hub aria-haspopup="menu" aria-label="${esc(label)}" title="Tap for the camera, hold for more">${icon('camera')}<span>Camera</span>${dots}${badge}</button>`;
  return `<button type="button" class="hub ib" data-hub aria-haspopup="menu" aria-label="${esc(label)}" title="Tap for the camera, hold for more">${icon('camera')}${badge}</button>`;
}

// Shows the three without a hold (the tip's "Show me").
export function reveal(from) {
  open(from, false);
  fan?.el.querySelector('[data-fan]')?.focus({ preventScroll: true });
}

function onDown(e) {
  if (fan && !fan.held) return; // the three are out: a tap chooses, or closes them (onClick)
  const b = e.target.closest?.('[data-hub]');
  if (!b || e.button > 0) return;
  press = { el: b, id: e.pointerId, x: e.clientX, y: e.clientY, timer: setTimeout(() => { if (press?.el === b) { open(b, true); navigator.vibrate?.(12); } }, HOLD_MS) };
  b.classList.add('pressing');
}

function onMove(e) {
  if (press && !fan && e.pointerId === press.id && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 14 && e.pointerType !== 'mouse') {
    // A scroll, not a press.
    clearTimeout(press.timer);
    press.el.classList.remove('pressing');
    press = null;
    return;
  }
  if (!fan?.held || !press || e.pointerId !== press.id) return;
  hot(itemAt(e.clientX, e.clientY));
}

function onUp(e) {
  if (!press || e.pointerId !== press.id) return;
  const p = press;
  press = null;
  clearTimeout(p.timer);
  p.el.classList.remove('pressing');
  swallow = performance.now() + 450; // the click that follows is this press…
  swallowAt = { x: e.clientX, y: e.clientY }; // …where the finger lifted (a phone sends none after a long press: a quick tap elsewhere is a new one)
  if (!fan) { A.camera(); return; }
  const it = itemAt(e.clientX, e.clientY);
  if (it) return choose(it.dataset.fan);
  fan.held = false; // let go elsewhere (or still on the button): the three stay out, to tap
  fan.el.classList.add('still');
  hot(null);
}

function onCancel(e) {
  if (!press || e.pointerId !== press.id) return;
  clearTimeout(press.timer);
  press.el.classList.remove('pressing');
  press = null;
  if (fan?.held) { fan.held = false; fan.el.classList.add('still'); }
}

function onClick(e) {
  if (performance.now() < swallow && (!swallowAt || Math.hypot(e.clientX - swallowAt.x, e.clientY - swallowAt.y) < 24)) {
    swallow = 0;
    if (e.target.closest?.('[data-hub], .fan')) { e.preventDefault(); e.stopPropagation(); }
    return;
  }
  if (fan && !fan.held) {
    const it = e.target.closest?.('[data-fan]');
    e.preventDefault();
    e.stopPropagation();
    if (it) choose(it.dataset.fan); else close();
    return;
  }
  const b = e.target.closest?.('[data-hub]');
  if (!b) return;
  e.preventDefault();
  e.stopPropagation();
  A.camera(); // a keyboard's Enter, or a screen reader's tap
}

function onKey(e) {
  if (fan) {
    const items = [...fan.el.querySelectorAll('[data-fan]')], i = items.indexOf(document.activeElement);
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); return; }
    if (['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'Tab'].includes(e.key)) {
      e.preventDefault();
      const back = e.key === 'ArrowLeft' || e.key === 'ArrowUp' || (e.key === 'Tab' && e.shiftKey);
      items[(i + (back ? -1 : 1) + items.length) % items.length].focus();
    }
    return;
  }
  const b = e.target.closest?.('[data-hub]');
  if (b && (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey))) {
    e.preventDefault();
    open(b, false);
    fan.el.querySelector('[data-fan]')?.focus();
  }
}

// The one under a finger: on its circle or close to it, never while still on the button.
function itemAt(x, y) {
  if (!fan) return null;
  const b = fan.box;
  if (x >= b.left && x <= b.right && y >= b.top && y <= b.bottom) return null;
  let best = null, d = 56;
  for (const it of fan.el.querySelectorAll('[data-fan]')) {
    const dd = Math.hypot(x - +it.dataset.x, y - +it.dataset.y);
    if (dd < d) { d = dd; best = it; }
  }
  return best;
}

function hot(it) {
  if (!fan || fan.hot === it) return;
  fan.hot?.classList.remove('hot');
  fan.hot = it;
  if (it) { it.classList.add('hot'); navigator.vibrate?.(6); }
}

// Out of the button: three circles on an arc that points to the middle of the
// screen, so they stay on it and clear of the button (read left to right).
function open(from, held) {
  close();
  const r = from.getBoundingClientRect(), W = innerWidth, H = innerHeight;
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const mid = Math.abs(cx - W / 2) < W * 0.18 ? (cy > H * 0.55 ? -Math.PI / 2 : Math.PI / 2) : Math.atan2(H / 2 - cy, W / 2 - cx);
  // Far enough to clear the button (a wide one too), close enough to reach with a thumb.
  const clear = Math.min(r.width, r.height) / 2 + 56;
  const R = Math.max(clear, Math.min(136, Math.max(108, W * 0.3)));
  let pts = [-1, 0, 1].map(k => { const a = mid + k * 0.9; return [cx + Math.cos(a) * R, cy + Math.sin(a) * R]; });
  pts = pts.map(([x, y]) => [Math.max(52, Math.min(W - 52, x)), Math.max(52, Math.min(H - 80, y))]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const n = A.unseen();
  const el = document.createElement('div');
  el.className = 'fan' + (held ? '' : ' still');
  el.setAttribute('role', 'menu');
  el.setAttribute('aria-label', 'Chorus, Posts and Encore');
  el.innerHTML = `<div class="fan-scrim"></div>` + ITEMS.map((it, i) => `
    <button type="button" class="fan-i ${it.k}" role="menuitem" data-fan="${it.k}" data-x="${Math.round(pts[i][0])}" data-y="${Math.round(pts[i][1])}" style="--cx:${cx}px;--cy:${cy}px;--x:${pts[i][0]}px;--y:${pts[i][1]}px;--d:${i * 40}ms">
      <span class="fan-c">${icon(it.icon)}${it.k === 'posts' && n ? `<span class="badge">${n > 99 ? '99+' : n}</span>` : ''}</span>
      <b>${esc(it.name)}</b><small>${esc(it.sub)}</small>
    </button>`).join('');
  document.body.append(el);
  fan = { el, from, hot: null, held, box: r };
  from.classList.add('split');
  requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('open')));
}

export function close(refocus) {
  if (!fan) return;
  const { el, from } = fan;
  fan = null;
  from.classList.remove('split');
  el.classList.remove('open');
  el.classList.add('gone');
  setTimeout(() => el.remove(), 220);
  if (refocus && from.isConnected) from.focus();
}

function choose(k) {
  close();
  navigator.vibrate?.(10);
  A.go(k);
}
