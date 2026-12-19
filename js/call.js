// Calls: every participant connects directly to every other one (a mesh).
// Anyone in a conversation can join a call that is already running; the
// people inside connect to the newcomer one by one.

import * as net from './net.js';
import { audioCtx } from './ui.js';
import { sleep } from './store.js';

export const call = {
  conv: null, since: 0, local: null,
  mic: true, cam: false, scr: false, silent: false,
  micTrack: null, blank: null, camTrack: null, scrTrack: null,
  peers: new Map(), // pid -> { mc, stream, audio, an, t }
};

let H = {};
export const init = hooks => { H = hooks; setInterval(mesh, 2500); };
export const media = () => ({ mic: call.mic && !call.silent, cam: call.cam, scr: call.scr });
export const canShare = () => !!navigator.mediaDevices?.getDisplayMedia && !/Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);
export const streamOf = pid => (pid === H.me ? call.local : call.peers.get(pid)?.stream || null);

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
  try {
    const s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    mic = s.getAudioTracks()[0] || null;
  } catch { H.warn('No microphone access, so you joined to listen only'); }
  if (joining !== conv) { mic?.stop(); return; }
  joining = null;
  const local = new MediaStream();
  call.silent = !mic;
  mic ||= silentTrack();
  if (mic) local.addTrack(mic);
  const blank = blankTrack();
  if (blank) local.addTrack(blank);
  Object.assign(call, { conv, since: Date.now(), local, micTrack: mic, blank, mic: true, cam: false, scr: false, camTrack: null, scrTrack: null });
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
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' } });
      t = s.getVideoTracks()[0];
    } catch { H.warn('No camera access'); return; }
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
  try { mc.answer(call.local); } catch { const p = call.peers.get(pid); call.peers.delete(pid); closePeer(p); }
}

function dial(pid) {
  const peer = net.getPeer();
  if (!peer) return;
  let mc;
  try { mc = peer.call(pid, call.local, { metadata: { conv: call.conv } }); } catch { return; }
  if (mc) hook(pid, mc);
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
    if (p.audio.srcObject !== s) {
      p.audio.srcObject = s;
      p.audio.play().catch(() => H.needsTap?.());
    }
    if (!p.an && s.getAudioTracks().length) p.an = analyser(s);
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
      if (p.stream || now - p.t < 20000) continue;
      call.peers.delete(pid);
      closePeer(p);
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
