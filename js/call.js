// Calls: every participant connects directly to every other one (a mesh).
// Anyone in a conversation can join a call that is already running; the
// people inside connect to the newcomer one by one.

import * as net from './net.js';
import { audioCtx } from './ui.js';
import { sleep } from './store.js';

export const call = {
  conv: null, since: 0, local: null,
  mic: true, cam: false, scr: false, silent: false, facing: 'user',
  micTrack: null, blank: null, camTrack: null, scrTrack: null,
  peers: new Map(), // pid -> { mc, stream, audio, an, t }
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
}
export const sinkOk = () => typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype;
export function sink(el, id = prefs.spk) {
  if (el && sinkOk() && el.sinkId !== (id || '')) el.setSinkId(id || '').catch(() => {});
}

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

const senderOf = (p, kind) => p.mc.peerConnection?.getTransceivers?.().find(t => t.receiver?.track?.kind === kind)?.sender;

// Switch the microphone in the middle of a call: everyone keeps hearing you.
export async function switchMic(id = prefs.mic) {
  prefs.mic = id;
  if (!call.conv || !call.local) return;
  let t;
  try { t = await openMic(id); } catch { H.warn('Could not use that microphone'); return; }
  if (!call.local) { t.stop(); return; }
  const old = call.micTrack;
  t.enabled = call.mic;
  for (const x of call.local.getAudioTracks()) call.local.removeTrack(x);
  call.local.addTrack(t);
  for (const p of call.peers.values()) senderOf(p, 'audio')?.replaceTrack(t).catch(() => {});
  call.micTrack = t;
  call.silent = false;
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
  try { t = await get(); } catch {
    H.warn('Could not use that camera');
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
export const init = hooks => { H = hooks; setInterval(mesh, 2500); };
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
  let mic = null;
  try { mic = (await openMic()) || null; } catch { H.warn('No microphone access, so you joined to listen only'); }
  if (joining !== conv) { mic?.stop(); return; }
  joining = null;
  const local = new MediaStream();
  call.silent = !mic;
  mic ||= silentTrack();
  if (mic) local.addTrack(mic);
  const blank = blankTrack();
  if (blank) local.addTrack(blank);
  Object.assign(call, { conv, since: Date.now(), local, micTrack: mic, blank, mic: true, cam: false, scr: false, camTrack: null, scrTrack: null, facing: 'user' });
  call.peers.clear();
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
  for (const t of [call.micTrack, call.blank, call.camTrack, call.scrTrack]) t?.stop();
  Object.assign(call, { local: null, micTrack: null, blank: null, camTrack: null, scrTrack: null, cam: false, scr: false, mic: true });
  stopMeter();
  H.announce(conv, false);
  H.changed();
}

export function toggleMic() {
  if (!call.conv) return;
  if (call.silent) { H.warn('No microphone available'); return; }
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
  for (const p of call.peers.values()) {
    const tr = p.mc.peerConnection?.getTransceivers?.().find(t => t.receiver?.track?.kind === 'video');
    tr?.sender.replaceTrack(track || null).catch(() => {});
  }
}

export async function toggleCam(force, quiet) {
  if (!call.local) return;
  const on = force ?? !call.cam;
  if (on === call.cam) return;
  if (on) {
    let t;
    try { t = await openCam(); } catch { H.warn('No camera access'); return; }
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

/* ---------- media connections ---------- */

export async function incoming(mc) {
  const conv = mc.metadata?.conv, pid = mc.peer;
  for (let i = 0; i < 50 && joining && joining === conv; i++) await sleep(100);
  if (!call.conv || call.conv !== conv || !call.local || !H.allowed(pid, conv)) { try { mc.close(); } catch {} return; }
  H.saw(pid, conv);
  hook(pid, mc);
  try { mc.answer(call.local); } catch { const p = call.peers.get(pid); call.peers.delete(pid); closePeer(p); return; }
  const p = call.peers.get(pid);
  if (p?.mc === mc) track(p);
}

function dial(pid) {
  const peer = net.getPeer();
  if (!peer) return;
  let mc;
  try { mc = peer.call(pid, call.local, { metadata: { conv: call.conv } }); } catch { return; }
  if (!mc) return;
  hook(pid, mc);
  track(call.peers.get(pid));
}

function hook(pid, mc) {
  const old = call.peers.get(pid);
  if (old && old.mc !== mc) closePeer(old);
  const p = { pid, mc, t: Date.now(), stream: null, audio: null, an: null };
  call.peers.set(pid, p);
  mc.on('stream', s => {
    if (call.peers.get(pid) !== p) return;
    p.stream = s;
    p.audio ||= new Audio();
    sink(p.audio);
    if (p.audio.srcObject !== s) {
      p.audio.srcObject = s;
      p.audio.play().catch(() => H.needsTap?.());
    }
    if (!p.an && s.getAudioTracks().length) p.an = analyser(s);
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

// Follow the connection's state: up once media can flow.
const isUp = pc => ['connected', 'completed'].includes(pc?.iceConnectionState) || pc?.connectionState === 'connected';
function track(p) {
  const pc = p?.mc.peerConnection;
  if (!pc || p.pc === pc) return;
  p.pc = pc;
  const upd = () => {
    const up = isUp(pc);
    if (up === !!p.up) return;
    p.up = up;
    if (!up) p.downAt = Date.now();
    if (call.peers.get(p.pid) === p) H.changed();
  };
  pc.addEventListener('iceconnectionstatechange', upd);
  pc.addEventListener('connectionstatechange', upd);
  upd();
}

function closePeer(p) {
  if (!p || p.closed) return;
  p.closed = true;
  try { p.mc.close(); } catch {}
  if (p.audio) { p.audio.pause(); p.audio.srcObject = null; }
  try { p.an?._src.disconnect(); } catch {}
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

/* ---------- verifying media connections ----------
   The data channel to each friend is already authenticated. Over it, both
   sides compare the DTLS fingerprints of their media connection; a mismatch
   means someone is in the middle, so the connection is dropped. */

function sendFp(p) {
  if (p.fpSent) return;
  const [l, r] = net.fps(p.mc.peerConnection);
  if (!l || !r) return;
  p.fpSent = true;
  net.send(p.pid, { t: 'mfp', id: p.mc.connectionId, l, r });
  if (p.fpIn) checkFp(p.pid, p.fpIn);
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
    H.changed();
    return;
  }
  p.verified = true;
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
    H.talk?.(talk);
  }, 120);
}
function stopMeter() {
  clearInterval(meterT);
  try { localAn?._src.disconnect(); } catch {}
  localAn = null;
  hold.clear();
}
