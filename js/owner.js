// harmonie's owner, and the unlimited the owner gives.
//
// The owner's account has no limits on words, calls or posts (js/streak.js),
// and can give the same to friends, and take it back: hold a friend, then
// "Give unlimited". A gift is signed with the owner's account key and names
// the one person it's for, so nobody else can make one, change one, or use
// someone else's. Whoever gets it checks all that, and keeps the newest:
// taking it back is a newer gift that says "off".
//
// The owner is named here only by a fingerprint of their ID, not the ID
// itself: SHA-256 of "harmonie-owner:" followed by the ID, in hex. To add an
// owner, put the fingerprint of their ID in OWNERS. In a browser's console:
//   crypto.subtle.digest('SHA-256', new TextEncoder().encode('harmonie-owner:' + ID))
//     .then(b => console.log([...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('')))
// (Settings, Profile: "Your ID" under "Your link" is the ID.)

import { sign, verify, idFromPub } from './store.js';

export const OWNERS = [
  '4597ed3f383db8885125776bb447552ded96e4e5095f93628915b0d54d9c8fbc', // harmonie's owner, since version 22
];

const ID_RE = /^h[a-z2-7]{25}$/, HEX = /^[0-9a-f]{64}$/;
const DAY = 864e5, SINCE = Date.UTC(2026, 0, 1);
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');

export async function fingerprint(id) {
  return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('harmonie-owner:' + id)));
}
export async function isOwner(id) {
  if (typeof id !== 'string' || !ID_RE.test(id)) return false;
  const f = await fingerprint(id);
  return owners.some(x => HEX.test(x) && x === f);
}

// A harmonie left open since before an owner was added still has the older
// list. Before it calls a gift fake, it reads the website's list again (at
// most every 10 minutes): true if the list changed.
let owners = OWNERS, freshAt = 0, freshN = 0;
export async function fresh() {
  if (Date.now() - freshAt < 10 * 60e3) return false;
  freshAt = Date.now();
  try {
    const list = (await import(`./owner.js?fresh=${++freshN}`)).OWNERS;
    if (!Array.isArray(list)) return false;
    const was = owners.join();
    owners = list.filter(x => HEX.test(x));
    return owners.join() !== was;
  } catch { return false; }
}

// What's signed: who it's for, on or off, and when.
const signed = g => ['harmonie-unlimited', 1, g.to, g.on ? 1 : 0, g.at].join('|');

// A gift from you (you must be an owner, or nobody will take it): { to, on, at, pub, sig }.
export async function make(to, on, pub) {
  const g = { to, on: !!on, at: Date.now(), pub };
  return { ...g, sig: await sign(signed(g)) };
}

// Whether a gift is real and for `to`: the owner's ID if it is, '' if not.
// Only what's checked is kept: { to, on, at, pub, sig, by }.
export async function check(g, to) {
  if (!g || typeof g !== 'object' || g.to !== to || !ID_RE.test(to) || typeof g.on !== 'boolean') return null;
  if (!Number.isSafeInteger(g.at) || g.at < SINCE || g.at > Date.now() + DAY) return null;
  if (typeof g.pub !== 'string' || g.pub.length > 200 || typeof g.sig !== 'string' || g.sig.length > 200) return null;
  const by = await idFromPub(g.pub);
  if (!by || !(await isOwner(by))) return null;
  if (!(await verify(g.pub, signed(g), g.sig))) return null;
  return { to, on: g.on, at: g.at, pub: g.pub, sig: g.sig, by };
}
