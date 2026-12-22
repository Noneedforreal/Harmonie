// Calls: every participant connects directly to every other one (a mesh).
// Anyone in a conversation can join a call that is already running; the
// people inside connect to the newcomer one by one.

import * as net from './net.js';
import * as M from './media.js';
import { audioCtx } from './ui.js';
import { sleep } from './store.js';
import { pack, unpack } from './relay.js';

export const call = {
  conv: null, since: 0, local: null,
  mic: true, cam: false, scr: false, silent: false, facing: 'user',
  speaker: true, // phones: the loudspeaker (louder), or the earpiece or a headset
  micTrack: null, blank: null, camTrack: null, scrTrack: null,
  peers: new Map(),   // pid -> { mc, stream, audio, an, t }: the direct media connections
  relayed: new Map(), // pid -> M.Player: their sound and picture through the server
};

/* ---------- devices ----------
   Your choices from Settings. An empty id means the system default, and a
   device that has gone (unplugged headset) falls back to the default too.
   Some browsers give a device a new id on a later visit, so the name of the
   chosen one is kept as well and used to find it again. */

const prefs = { mic: '', cam: '', spk: '', micName: '', camName: '', noise: true, agc: true };
export function setPrefs(p) {
  Object.assign(prefs, p);
  for (const q of call.peers.values()) sink(q.audio);
  if (ear.el) sink(ear.el, outId());
}
export const sinkOk = () => typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype;
export function sink(el, id = prefs.spk) {
  if (el && sinkOk() && el.sinkId !== (id || '')) el.setSinkId(id || '').catch(() => {});
}
// Phones and tablets (iPads say they are Macs, but have a touch screen).
export const isPhone = () => /Android|iPhone|iPad|iPod|Mobi/i.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

const audioOpts = () => ({ echoCancellation: true, noiseSuppression: prefs.noise, autoGainControl: prefs.agc });
const camSize = { width: { ideal: 1280 }, height: { ideal: 720 } };
async function open(kind, id, base, name = '') {
  const md = navigator.mediaDevices;
  const first = t => t[kind === 'audio' ? 'getAudioTracks' : 'getVideoTracks']()[0];
  const exact = async d => first(await md.getUserMedia({ [kind]: { ...base, deviceId: { exact: d } } }));
  if (id) {
    try { return await exact(id); } catch (e) { if (e.name === 'NotAllowedError') throw e; }
  }
  const t = first(await md.getUserMedia({ [kind]: base }));
  // Device names can be read once access is given: look for the chosen one by name.
  if (id && name) {
    const want = (await md.enumerateDevices().catch(() => [])).find(d => d.kind === kind + 'input' && d.label === name)?.deviceId;
    if (want && want !== id && want !== t.getSettings?.().deviceId) {
      t.stop();
      try { return await exact(want); } catch (e) { if (e.name === 'NotAllowedError') throw e; }
      return first(await md.getUserMedia({ [kind]: base }));
    }
  }
  return t;
}
export const openMic = (id = prefs.mic) => open('audio', id, audioOpts(), id && id === prefs.mic ? prefs.micName : '');
export const openCam = (id = prefs.cam, facing = '') =>
  open('video', facing ? '' : id, facing ? { ...camSize, facingMode: { ideal: facing } } : { ...camSize, ...(id ? {} : { facingMode: 'user' }) },
    !facing && id && id === prefs.cam ? prefs.camName : '');

const VERIFY_MS = 15000;
const senderOf = (p, kind) => p.mc.peerConnection?.getTransceivers?.().find(t => t.receiver?.track?.kind === kind)?.sender;

// Switch the microphone in the middle of a call: everyone keeps hearing you.
export async function switchMic(id = prefs.mic) {
  prefs.mic = id;
  if (!call.conv || !call.local) return;
  let t;
  try { t = await openMic(id); } catch (e) { H.noMedia('mic', e, false, () => switchMic(id)); return; }
  useMic(t);
}
function useMic(t) {
  if (!call.local) { t.stop(); return; }
  const old = call.micTrack;
  if (call.silent) call.mic = true;
  t.enabled = call.mic;
  for (const x of call.local.getAudioTracks()) call.local.removeTrack(x);
  call.local.addTrack(t);
  for (const p of call.peers.values()) if (p.verified) senderOf(p, 'audio')?.replaceTrack(t).catch(() => {});
  call.micTrack = t;
  call.silent = false;
  session();
  if (old && old !== t) old.stop();
  startMeter();
  H.announce(call.conv, true);
  H.changed();
}

// Phones only allow one camera at a time, so the old one stops first.
async function swapCam(get) {
  if (!call.local || !call.cam) return;
  call.camTrack?.stop();
  let t;
  try { t = await get(); } catch (e) {
    H.noMedia('cam', e);
    call.camTrack = null;
    call.cam = false;
    if (!call.scr) setVideo(call.blank);
    if (call.conv) H.announce(call.conv, true);
    H.changed();
    return;
  }
  if (!call.local || !call.cam) { t.stop(); return; }
  call.camTrack = t;
  if (!call.scr) setVideo(t);
  H.changed();
}
export async function switchCam(id = prefs.cam) {
  prefs.cam = id;
  call.facing = 'user';
  await swapCam(() => openCam(id));
}
export async function flipCam() {
  call.facing = call.facing === 'environment' ? 'user' : 'environment';
  await swapCam(() => openCam('', call.facing));
}

let H = {};
export const init = hooks => {
  H = hooks;
  setInterval(mesh, 2500);
  setInterval(relayTick, 100);
  // Phones only let sound start after a touch: any touch during a call will do.
  addEventListener('pointerdown', () => { if (call.conv) { try { audioCtx(); } catch {} earOn(); } }, { capture: true });
  navigator.mediaDevices?.addEventListener?.('devicechange', () => headsetCheck(false));
};
export const media = () => ({ mic: call.mic && !call.silent, cam: call.cam, scr: call.scr });
export const canShare = () => !!navigator.mediaDevices?.getDisplayMedia && !/Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);
// Someone's sound and picture, once the connection to them actually carries
// media: the stream object turns up as soon as the call is negotiated, even
// when no route between the devices is ever found.
export const streamOf = pid => {
  if (pid === H.me) return call.local;
  const p = call.peers.get(pid);
  return p?.up ? p.stream : null;
};

function blankTrack() {
  try {
    const c = Object.assign(document.createElement('canvas'), { width: 32, height: 18 });
    c.getContext('2d').fillRect(0, 0, 32, 18);
    return c.captureStream?.(1).getVideoTracks()[0] || null;
  } catch { return null; }
}
function silentTrack() {
  try { return audioCtx().createMediaStreamDestination().stream.getAudioTracks()[0] || null; } catch { return null; }
}

let joining = null;
export async function join(conv, { video = false } = {}) {
  if (call.conv === conv || joining === conv) return;
  if (call.conv) leave();
  joining = conv;
  try { audioCtx(); } catch {}
  earOn();
  let mic = null;
  try { mic = (await openMic()) || null; } catch (e) { H.noMedia('mic', e, true, () => toggleMic()); }
  if (joining !== conv) { mic?.stop(); return; }
  joining = null;
  const local = new MediaStream();
  call.silent = !mic;
  session();
  mic ||= silentTrack();
  if (mic) local.addTrack(mic);
  const blank = blankTrack();
  if (blank) local.addTrack(blank);
  Object.assign(call, { conv, since: Date.now(), local, micTrack: mic, blank, mic: true, cam: false, scr: false, camTrack: null, scrTrack: null, facing: 'user', speaker: true });
  call.peers.clear();
  for (const rx of call.relayed.values()) rx.close();
  call.relayed.clear();
  earpieceOut = '';
  headsetIn = false;
  loudness();
  earOn();
  headsetCheck(true);
  if (isPhone()) H.phoneCall?.();
  if (video) await toggleCam(true, true);
  startMeter();
  H.announce(conv, true);
  H.changed();
  mesh();
}

export function leave() {
  joining = null;
  if (!call.conv) return;
  const conv = call.conv;
  call.conv = null;
  for (const p of [...call.peers.values()]) closePeer(p);
  call.peers.clear();
  stopSending();
  for (const rx of call.relayed.values()) rx.close();
  call.relayed.clear();
  metAt.clear();
  flowing.clear();
  for (const t of [call.micTrack, call.blank, call.camTrack, call.scrTrack]) t?.stop();
  Object.assign(call, { local: null, micTrack: null, blank: null, camTrack: null, scrTrack: null, cam: false, scr: false, mic: true, speaker: true });
  earpieceOut = '';
  ear.el?.pause();
  loudness();
  stopMeter();
  session();
  H.announce(conv, false);
  H.changed();
}

// iPhones mute web sound with the silent switch unless the microphone is on.
// Someone who only listens to a call should still hear it (Safari 16.4+).
function session() {
  try { if (navigator.audioSession) navigator.audioSession.type = call.conv && call.silent ? 'playback' : 'auto'; } catch {}
}

export async function toggleMic() {
  if (!call.conv) return;
  // No microphone yet (refused, or none): ask again, it may be allowed now.
  if (call.silent) {
    let t;
    try { t = await openMic(); } catch (e) { H.noMedia('mic', e, false, () => toggleMic()); return; }
    if (call.conv) useMic(t); else t.stop();
    return;
  }
  call.mic = !call.mic;
  if (call.micTrack) call.micTrack.enabled = call.mic;
  H.announce(call.conv, true);
  H.changed();
}

function setVideo(track) {
  const ls = call.local;
  if (!ls) return;
  for (const t of ls.getVideoTracks()) ls.removeTrack(t);
  if (track) ls.addTrack(track);
  for (const p of call.peers.values()) if (p.verified) senderOf(p, 'video')?.replaceTrack(track || null).catch(() => {});
}

export async function toggleCam(force, quiet) {
  if (!call.local) return;
  const on = force ?? !call.cam;
  if (on === call.cam) return;
  if (on) {
    let t;
    try { t = await openCam(); } catch (e) { H.noMedia('cam', e, false, () => toggleCam(true)); return; }
    call.facing = 'user';
    if (!call.local) { t.stop(); return; }
    call.camTrack = t;
    call.cam = true;
    if (!call.scr) setVideo(t);
  } else {
    call.camTrack?.stop();
    call.camTrack = null;
    call.cam = false;
    if (!call.scr) setVideo(call.blank);
  }
  if (!quiet && call.conv) { H.announce(call.conv, true); H.changed(); }
}

export async function toggleScreen() {
  if (!call.conv) return;
  if (call.scr) { stopScreen(); return; }
  let t;
  try { t = (await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false })).getVideoTracks()[0]; } catch { return; }
  if (!call.local) { t.stop(); return; }
  t.contentHint = 'detail';
  t.addEventListener('ended', stopScreen);
  call.scrTrack = t;
  call.scr = true;
  setVideo(t);
  H.announce(call.conv, true);
  H.changed();
}
function stopScreen() {
  if (!call.scr) return;
  call.scrTrack?.stop();
  call.scrTrack = null;
  call.scr = false;
  setVideo(call.cam ? call.camTrack : call.blank);
  if (call.conv) { H.announce(call.conv, true); H.changed(); }
}

/* ---------- what you hear ----------
   On a phone, everyone's voice plays through a leveller (worklet.js). It
   raises a quiet voice slowly, up to 17 dB, and leaves a voice that's already
   loud almost as it is (about 2 dB more), so shouting doesn't come out choppy.
   It only listens while someone talks, so the room between words isn't turned
   up, and a limiter that looks 5 ms ahead keeps the loudest moments from
   distorting. (Version 13 used the browser's compressors here: they pumped a
   loud voice up and down by 20 dB, which sounded choppy.) It plays from a
   single audio element fed by a MediaStream, the way phones expect call
   sound: an iPhone plays that with the call's echo cancellation, and turns
   down sound played any other way while the microphone is on (which made calls
   through the server faint there). The Speaker button switches between the
   loudspeaker, with the leveller, and the earpiece (or a headset), with the
   voice as it comes. Computers play as before. */

const ear = { ctx: null, in: null, node: null, el: null };

function earChain() {
  if (!isPhone()) return null;
  let a;
  try { a = audioCtx(); } catch { return null; }
  if (ear.ctx !== a) {
    try {
      // Everyone's voice in one channel, straight out until the leveller has loaded.
      const mix = a.createGain(), dest = a.createMediaStreamDestination();
      mix.channelCount = 1;
      mix.channelCountMode = 'explicit';
      mix.connect(dest);
      const el = new Audio();
      el.srcObject = dest.stream;
      for (const e of ['play', 'pause']) el.addEventListener(e, reroute);
      a.addEventListener?.('statechange', reroute);
      Object.assign(ear, { ctx: a, in: mix, node: null, el });
      if (a.audioWorklet && window.AudioWorkletNode) {
        M.loadWorklet(a).then(() => {
          if (ear.ctx !== a || ear.node) return;
          const node = new AudioWorkletNode(a, 'harmonie-louder', {
            numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 1, channelCountMode: 'explicit',
            processorOptions: { on: call.speaker },
          });
          mix.disconnect(dest);
          mix.connect(node);
          node.connect(dest);
          ear.node = node;
        }).catch(() => {});
      }
    } catch { ear.ctx = null; return null; }
  }
  return ear;
}
// Start the chain's sound (a touch may be needed first).
function earOn() {
  const e = earChain();
  if (!e) return;
  sink(e.el, outId());
  if (e.el.paused) e.el.play().then(reroute, () => H.needsTap?.());
}
// Whether the chain is playing; until then, everyone plays straight out.
const earLive = () => !!(call.conv && ear.el && ear.ctx?.state === 'running' && !ear.el.paused);
function reroute() {
  const on = earLive();
  for (const p of call.peers.values()) wire(p, on);
  for (const rx of call.relayed.values()) rx.to(on ? ear.in : null);
}
function wire(p, on = earLive()) {
  if (!p?.audio) return;
  const via = on && !!p.src;
  if (via !== !!p.viaEar) {
    try { if (via) p.src.connect(ear.in); else p.src.disconnect(ear.in); } catch {}
    p.viaEar = via;
  }
  p.audio.muted = via;
}
// The loudspeaker gets the leveller; the earpiece and headsets the voice as it comes.
function loudness() {
  ear.node?.port.postMessage({ on: call.speaker });
}

/* The ways a phone's call sound can go. Chrome on Android lists them as
   microphones ("Speakerphone", "Headset earpiece"...): opening one moves the
   call's sound there too. Safari on an iPhone may list the earpiece as an
   output ("Receiver"). Names show once the microphone is allowed. */
async function routes() {
  const ds = await navigator.mediaDevices?.enumerateDevices?.().catch(() => []) || [];
  const mic = re => ds.find(d => d.kind === 'audioinput' && re.test(d.label))?.deviceId || '';
  return {
    speaker: mic(/^speakerphone$/i),
    earpiece: mic(/^headset earpiece$/i),
    headset: mic(/^(wired headset|bluetooth headset|usb audio)$/i),
    receiver: ds.find(d => d.kind === 'audiooutput' && /receiver|earpiece/i.test(d.label))?.deviceId || '',
  };
}
let earpieceOut = '';
const outId = () => (!call.speaker && earpieceOut) || prefs.spk;

// What the Speaker button shows: only on phones.
export const speaker = () => ({ show: isPhone(), on: call.speaker });
// For the connection check's report: how the call's sound plays here.
export function hearing() {
  if (!call.conv) return null;
  const on = earLive(), up = [...call.peers.values()].filter(p => p.up);
  return {
    phone: isPhone(), chain: on, speaker: call.speaker, leveller: !!ear.node, louder: on && call.speaker && !!ear.node,
    sound: ear.ctx?.state || 'none', out: ear.el ? (ear.el.paused ? 'paused' : 'playing') : 'none',
    direct: up.length, viaChain: up.filter(p => p.viaEar).length, relayed: call.relayed.size,
  };
}

export async function toggleSpeaker() {
  if (!call.conv || !call.local) return;
  const r = await routes();
  if (!(await setSpeaker(!call.speaker, r))) {
    H.warn(call.silent ? 'Allow the microphone to choose between the speaker and the earpiece'
      : /iPhone|iPod/.test(navigator.userAgent) ? 'Safari on iPhone keeps calls on the loudspeaker (or your headphones)'
        : 'This device has no earpiece to switch to');
  }
}
// Switch; false when this device has no other way to send the sound.
async function setSpeaker(on, r) {
  if (r.speaker && (r.earpiece || r.headset) && !call.silent) {
    const id = on ? r.speaker : r.headset || r.earpiece;
    let t;
    try { t = await open('audio', id, audioOpts()); } catch (e) { H.noMedia('mic', e); return true; }
    if (!call.conv) { t.stop(); return true; }
    call.speaker = on;
    useMic(t);
  } else if (r.receiver && sinkOk() && ear.el) {
    earpieceOut = r.receiver;
    call.speaker = on;
    sink(ear.el, outId());
  } else return false;
  loudness();
  H.changed();
  return true;
}
// A headset that's plugged in takes the sound, without the boost; unplugged,
// the sound goes back to the loudspeaker (as on an ordinary phone call).
let headsetIn = false;
async function headsetCheck(first) {
  if (!call.conv || !isPhone() || call.silent) return;
  const r = await routes(), has = !!r.headset;
  if (!call.conv || (has === headsetIn && !first)) return;
  headsetIn = has;
  if (first) {
    if (has && call.speaker) { call.speaker = false; loudness(); H.changed(); }
  } else if (has !== !call.speaker) await setSpeaker(!has, r);
}

/* ---------- media connections ---------- */

export async function incoming(mc) {
  const conv = mc.metadata?.conv, pid = mc.peer;
  for (let i = 0; i < 50 && joining && joining === conv; i++) await sleep(100);
  if (!call.conv || call.conv !== conv || !call.local || !H.allowed(pid, conv)) { try { mc.close(); } catch {} return; }
  H.saw(pid, conv);
  hook(pid, mc);
  try { mc.answer(call.local); } catch { const p = call.peers.get(pid); call.peers.delete(pid); closePeer(p); return; }
  const p = call.peers.get(pid);
  if (p?.mc === mc) { silence(p); track(p); }
}

function dial(pid) {
  const peer = net.getPeer();
  if (!peer) return;
  let mc;
  try { mc = peer.call(pid, call.local, { metadata: { conv: call.conv } }); } catch { return; }
  if (!mc) return;
  hook(pid, mc);
  silence(call.peers.get(pid));
  track(call.peers.get(pid));
}

function hook(pid, mc) {
  const old = call.peers.get(pid);
  if (old && old.mc !== mc) closePeer(old);
  const p = { pid, mc, t: Date.now(), stream: null, audio: null, an: null, verified: false };
  call.peers.set(pid, p);
  // The connection was set up through the connection server, which could have put
  // itself in the middle. Until the two ends have compared its keys over your
  // verified channel, nothing is sent or played on it; if they can't, it closes.
  p.ft = setInterval(() => sendFp(p), 2000);
  p.vt = setTimeout(() => {
    if (call.peers.get(pid) !== p || p.verified) return;
    call.peers.delete(pid);
    closePeer(p);
    H.warn('A call connection could not be verified, so it was closed');
    H.changed();
  }, VERIFY_MS);
  mc.on('stream', s => {
    if (call.peers.get(pid) !== p) return;
    p.stream = s;
    play(p);
    track(p);
    sendFp(p);
    H.changed();
  });
  mc.on('close', () => {
    if (call.peers.get(pid) !== p) return;
    call.peers.delete(pid);
    closePeer(p);
    H.changed();
  });
  mc.on('error', () => { try { mc.close(); } catch {} });
}

// Follow the connection's state: up once media can flow and it is verified.
const isUp = pc => ['connected', 'completed'].includes(pc?.iceConnectionState) || pc?.connectionState === 'connected';
function track(p) {
  const pc = p?.mc.peerConnection;
  if (!pc || p.pc === pc) return;
  p.pc = pc;
  const upd = p.upd = () => {
    sendFp(p);
    const up = isUp(pc) && p.verified;
    if (up === !!p.up) return;
    p.up = up;
    if (!up) p.downAt = Date.now();
    if (call.peers.get(p.pid) === p) H.changed();
  };
  pc.addEventListener('iceconnectionstatechange', upd);
  pc.addEventListener('connectionstatechange', upd);
  pc.addEventListener('signalingstatechange', upd);
  upd();
}

// Sends nothing on a connection until it is verified.
function silence(p) {
  for (const t of p?.mc.peerConnection?.getTransceivers?.() || []) t.sender.replaceTrack(null).catch(() => {});
}
function release(p) {
  senderOf(p, 'audio')?.replaceTrack(call.local?.getAudioTracks()[0] || null).catch(() => {});
  senderOf(p, 'video')?.replaceTrack(call.local?.getVideoTracks()[0] || null).catch(() => {});
}
// Their sound plays from an audio element of its own; on a phone, that one is
// kept muted (Chrome only hands a call's sound to the page's audio while an
// element plays it) and the sound goes through the leveller instead.
function play(p) {
  const s = p.stream;
  if (!s || !p.verified) return;
  p.audio ||= new Audio();
  sink(p.audio);
  if (p.audio.srcObject !== s) {
    p.audio.srcObject = s;
    p.audio.play().catch(() => H.needsTap?.());
  }
  if (p.srcOf !== s && s.getAudioTracks().length) {
    unhear(p);
    try {
      const a = audioCtx();
      p.src = a.createMediaStreamSource(s);
      p.an = a.createAnalyser();
      p.an.fftSize = 512;
      p.src.connect(p.an);
      p.srcOf = s;
    } catch { p.src = p.an = null; }
  }
  wire(p);
}
function unhear(p) {
  try { p.src?.disconnect(); } catch {}
  p.src = p.an = p.srcOf = null;
  p.viaEar = false;
}

function closePeer(p) {
  if (!p || p.closed) return;
  p.closed = true;
  clearTimeout(p.vt);
  clearInterval(p.ft);
  try { p.mc.close(); } catch {}
  if (p.audio) { p.audio.pause(); p.audio.srcObject = null; }
  unhear(p);
}

// Keep the mesh complete: the participant with the smaller ID dials.
export function mesh() {
  if (!call.conv || !call.local) return;
  const parts = H.parts(call.conv), now = Date.now();
  for (const pid of parts) {
    const p = call.peers.get(pid);
    if (p) {
      // Give a new connection 20 s to come up, and one that dropped 12 s to recover.
      if (p.up || now - p.t < 20000 || (p.downAt && now - p.downAt < 12000)) continue;
      call.peers.delete(pid);
      closePeer(p);
      H.changed();
    }
    if (H.me < pid && net.isOnline(pid)) dial(pid);
  }
  for (const [pid, p] of [...call.peers]) {
    if (!parts.has(pid) && now - p.t > 8000) { call.peers.delete(pid); closePeer(p); H.changed(); }
  }
}

/* ---------- through the server ----------
   Without a direct connection between two devices, the call's sound and
   picture go through the server instead (media.js), until a direct media
   connection comes up. */

let cap = null, grab = null, sentAt = 0, outQ = 0, busy = false, wantedAt = 0;
const theirOpus = new Map(); // pid -> whether their browser decodes Opus
const metAt = new Map();     // pid -> when they turned up in this call
const flowing = new Set();   // pids the sound and picture go to now, not through a call connection

// Everyone in the call without a media connection of their own: those we reach
// only through the server, and, after a few seconds, those whose call
// connection doesn't come up even though messages go directly (then the
// sound and picture go along with the messages). Someone they already go to
// keeps getting them until the call's own connection is up: when the network
// opens in the middle of a call, the sound doesn't stop while it switches.
function viaServer() {
  if (!call.conv || !call.local) return [];
  const now = Date.now();
  const to = [...H.parts(call.conv)].filter(pid => {
    if (pid === H.me || call.peers.get(pid)?.up) return false;
    if (!metAt.has(pid)) metAt.set(pid, now);
    const r = net.route(pid);
    return r === 'relay' || (r === 'direct' && (flowing.has(pid) || now - metAt.get(pid) > 8000));
  });
  flowing.clear();
  for (const pid of to) flowing.add(pid);
  return to;
}

// Messages found a direct way to them: try the call's own connection now too.
export function routeChanged(pid) {
  const p = call.peers.get(pid);
  if (!call.conv || !call.local || p?.up || net.route(pid) !== 'direct' || !H.parts(call.conv).has(pid)) return;
  if (p && Date.now() - p.t < 3000) return;
  if (p) { call.peers.delete(pid); closePeer(p); }
  if (H.me < pid) dial(pid);
}

async function relayTick() {
  if (busy) return;
  if (!call.conv) { if (cap || grab) stopSending(); return; }
  busy = true;
  try { await relayStep(); } catch (e) { console.warn('harmonie: call through the server', e); } finally { busy = false; }
}

async function relayStep() {
  const now = Date.now();
  // Their side: sound or picture that started or stopped changes their tile.
  for (const [pid, rx] of call.relayed) {
    const shown = rx.live() && !call.peers.get(pid)?.up, pic = shown && rx.picture();
    if (shown !== rx.shown || pic !== rx.pic) { rx.shown = shown; rx.pic = pic; H.changed(); }
    if (now - rx.at > 20000) { rx.close(); call.relayed.delete(pid); }
  }
  // Our side.
  const to = viaServer();
  if (!to.length) { if (now - wantedAt > 4000) stopSending(); return; }
  wantedAt = now;
  if (!cap && call.micTrack && !call.silent) { cap = new M.Capture(); cap.start(call.micTrack).catch(() => {}); }
  cap?.use(call.micTrack);
  cap?.mute(!call.mic || call.silent);
  const vt = call.scr ? call.scrTrack : call.cam ? call.camTrack : null;
  if (vt && !grab) grab = new M.Grabber();
  grab?.use(vt);
  const can = await M.opus();
  if (!call.conv) return; // the call ended while that was being checked
  cap?.codec(can.enc && to.every(pid => theirOpus.get(pid)));
  // A packet every 200 ms, less often with more people to send to (the
  // server takes about ten messages a second), and once a second with
  // nothing to say (so they know we're there).
  const quiet = !vt && (!cap || !call.mic || call.silent);
  const every = quiet ? 1000 : Math.min(600, 200 * to.length);
  if (now - sentAt < every - 30) return;
  sentAt = now;
  const a = cap?.take() || null;
  const room = net.mediaRoom() - 400 - (a ? a.d.length + 8 * (a.l?.length || 0) : 0);
  const p = vt && room > 2000 && grab ? await grab.grab(Math.min(room, 7000), !!call.scr) : null;
  if (!call.conv) return;
  const bytes = pack({ v: 1, cv: call.conv, q: ++outQ, o: can.dec ? 1 : 0, a, p });
  for (const pid of to) net.sendMedia(pid, bytes);
}

function stopSending() {
  cap?.stop();
  cap = null;
  grab?.stop();
  grab = null;
}

// A packet of their sound and picture, through the server.
export function mediaIn(pid, bytes) {
  if (!call.conv || !call.local) return;
  let pkt;
  try { pkt = unpack(bytes); } catch { return; }
  if (!pkt || pkt.v !== 1 || pkt.cv !== call.conv || !H.allowed(pid, call.conv)) return;
  theirOpus.set(pid, pkt.o === 1);
  if (call.peers.get(pid)?.up) return; // the direct connection carries the call now
  H.saw(pid, call.conv);
  let rx = call.relayed.get(pid);
  if (!rx) {
    rx = new M.Player();
    call.relayed.set(pid, rx);
    rx.to(earLive() ? ear.in : null);
  }
  rx.push(pkt);
  if (!rx.shown) { rx.shown = true; H.changed(); }
  if (rx.ctx.state !== 'running' && !rx.asked) { rx.asked = true; H.needsTap?.(); }
}

// Their sound and picture through the server, while that's how they reach us.
export function viaServerOf(pid) {
  const rx = call.relayed.get(pid);
  if (!rx || !rx.live() || call.peers.get(pid)?.up) return null;
  return { canvas: rx.canvas, picture: rx.picture(), stats: rx.stats };
}
export const sending = () => ({ to: viaServer(), sound: !!cap && !cap.muted, opus: !!cap?.useOpus, picture: !!grab?.track, ...(grab ? { pictures: { ...grab.stats } } : {}) });

/* ---------- verifying media connections ----------
   The data channel to each friend is already authenticated. Over it, both
   sides compare the DTLS fingerprints of their media connection; a mismatch
   means someone is in the middle, so the connection is dropped. */

// Our view of the connection's keys, for the other end to compare. Sent again
// until they have checked it: the first can go out before they are ready for it.
function sendFp(p) {
  if (p.closed) return;
  const [l, r] = net.fps(p.mc.peerConnection);
  if (!l || !r) return;
  if (p.fpIn) checkFp(p.pid, p.fpIn);
  if (p.fpSent && Date.now() - p.fpSent < 1500) return;
  if (net.send(p.pid, { t: 'mfp', id: p.mc.connectionId, l, r })) p.fpSent = Date.now();
}

export function checkFp(pid, d) {
  const p = call.peers.get(pid);
  if (!p || d.id !== p.mc.connectionId) return;
  const [l, r] = net.fps(p.mc.peerConnection);
  if (!l || !r) { p.fpIn = d; return; }
  if (d.l !== r || d.r !== l) {
    call.peers.delete(pid);
    closePeer(p);
    H.warn('A call connection could not be verified, so it was closed');
    H.alert?.('mitm', pid, { what: 'call' });
    H.changed();
    return;
  }
  if (p.verified) return;
  p.verified = true;
  clearTimeout(p.vt);
  setTimeout(() => clearInterval(p.ft), 6000); // a few more, in case ours hadn't arrived
  release(p);
  play(p);
  p.upd?.();
  H.changed();
}

/* ---------- who is speaking ---------- */

function analyser(stream) {
  try {
    const a = audioCtx(), src = a.createMediaStreamSource(stream), an = a.createAnalyser();
    an.fftSize = 512;
    src.connect(an);
    an._src = src;
    return an;
  } catch { return null; }
}
const buf = new Float32Array(512);
function level(an) {
  an.getFloatTimeDomainData(buf);
  let s = 0;
  for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
  return Math.sqrt(s / buf.length);
}

let meterT = 0, localAn = null;
const hold = new Map();
function startMeter() {
  stopMeter();
  localAn = call.micTrack && !call.silent ? analyser(new MediaStream([call.micTrack])) : null;
  meterT = setInterval(() => {
    const now = Date.now(), talk = {};
    const feel = (id, an) => {
      if (an && level(an) > 0.025) hold.set(id, now + 350);
      talk[id] = (hold.get(id) || 0) > now;
    };
    feel(H.me, call.mic ? localAn : null);
    for (const p of call.peers.values()) feel(p.pid, p.an);
    for (const [pid, rx] of call.relayed) if (rx.live() && !call.peers.get(pid)?.up) feel(pid, rx.an);
    H.talk?.(talk);
  }, 120);
}
function stopMeter() {
  clearInterval(meterT);
  try { localAn?._src.disconnect(); } catch {}
  localAn = null;
  hold.clear();
}
