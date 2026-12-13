// Réseau : WebRTC via PeerJS (serveur de mise en relation public 0.peerjs.com + STUN/TURN de PeerJS).
// 4 appareils par partie : ordi A (hôte), ordi B, téléphone A, téléphone B.
//
// Sécurité :
// - La salle est un secret aléatoire de ~131 bits, transmis uniquement dans le lien (après le #,
//   donc jamais envoyé au serveur web). Les identifiants PeerJS sont des empreintes SHA-256 de ce
//   secret : le serveur de mise en relation ne voit pas le secret et personne ne peut deviner les ids.
// - Chaque connexion WebRTC (données et vidéo) est authentifiée : chaque appareil envoie
//   HMAC(clé de salle, ids + empreinte du certificat de SON côté de la connexion). Le receveur vérifie
//   le HMAC et que l'empreinte correspond à celle qu'il voit vraiment dans la connexion chiffrée.
//   Un intermédiaire (même le serveur de mise en relation) aurait une autre empreinte : il est rejeté.
// - Un appel vidéo entrant n'est décroché qu'après cette preuve ; un appel sortant part pistes coupées
//   et ne s'allume qu'une fois la réponse vérifiée.
// - Tout ce qui arrive du réseau est validé avant usage (voir app.js).
import { t } from './i18n.js';
/* global Peer, peerjs */

const enc = new TextEncoder();
const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
const sha256 = async (s) => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));

export function newRoomSecret() {
  const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const out = [];
  const buf = new Uint8Array(64);
  crypto.getRandomValues(buf);
  for (const b of buf) { if (b < 248 && out.length < 22) out.push(abc[b % 62]); } // pas de biais modulo
  return out.join('');
}
export const validSecret = (s) => typeof s === 'string' && /^[A-Za-z0-9]{22}$/.test(s);
export const validKey = (s) => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s);

// Clé de salle = PBKDF2(mot de passe, secret du lien). Sans le mot de passe, le lien seul ne permet
// ni de trouver les appareils de la salle, ni de s'y authentifier. 310 000 itérations ralentissent
// les essais de mots de passe.
export async function deriveRoomKey(linkSecret, password) {
  const base = await crypto.subtle.importKey('raw', enc.encode(password.normalize('NFC')), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode('dartduel-room|' + linkSecret), iterations: 310000 }, base, 256);
  return hex(bits);
}

async function roomIds(secret) {
  const ids = {};
  for (const slot of ['A', 'B']) for (const role of ['pc', 'cam']) ids[slot + role] = 'dd' + (await sha256(`dartduel-id|${secret}|${slot}${role}`)).slice(0, 40);
  return ids;
}

async function hmacKey(secret) {
  return crypto.subtle.importKey('raw', enc.encode('dartduel-auth|' + secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}
const fromHex = (h) => new Uint8Array((h.match(/../g) || []).map((x) => parseInt(x, 16)));

// Empreinte SHA-256 du certificat DTLS, lue dans une description SDP.
const sdpFp = (sdp) => (sdp || '').match(/a=fingerprint:sha-256 ([0-9A-Fa-f:]+)/)?.[1]?.toUpperCase() || null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 15000, step = 150) { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = fn(); if (v) return v; await sleep(step); } return fn(); }

const alive = (pc) => pc && !['failed', 'closed', 'disconnected'].includes(pc.connectionState) && !['failed', 'closed'].includes(pc.iceConnectionState);
// Connexion à refaire : morte, ou pas établie après 10 s (l'autre n'était pas en ligne).
const stale = (c) => !c || (c.peerConnection && !alive(c.peerConnection)) || (c.peerConnection?.connectionState !== 'connected' && Date.now() - (c.__t || 0) > 10000);
const stamp = (c) => { c.__t = Date.now(); return c; };
const localFp = (c) => sdpFp(c.peerConnection?.localDescription?.sdp);
const remoteFp = (c) => sdpFp(c.peerConnection?.remoteDescription?.sdp) || sdpFp(c.options?._payload?.sdp?.sdp);

// Serveur de mise en relation local, uniquement pour les tests en local : ?peerhost=localhost:9000
function peerOpts() {
  const ph = new URLSearchParams(location.search).get('peerhost');
  if (!ph || !['localhost', '127.0.0.1'].includes(location.hostname)) return {};
  const [host, port] = ph.split(':');
  if (!['localhost', '127.0.0.1'].includes(host)) return {};
  return { host, port: +(port || 9000), path: '/', secure: false };
}

function makePeer(id, onStatus) {
  return new Promise((resolve, reject) => {
    let tries = 0;
    const attempt = () => {
      const p = new Peer(id, { debug: 0, ...peerOpts() });
      p.on('open', () => resolve(p));
      p.on('error', (e) => {
        if (e.type === 'unavailable-id' && tries++ < 10) { onStatus?.(t('ID still in use, retrying…')); p.destroy(); setTimeout(attempt, 2500); }
        else if (e.type === 'peer-unavailable') { /* l'autre n'est pas encore là : les boucles de reconnexion s'en chargent */ }
        else if (!p.open) reject(e);
        else onStatus?.(t('Network error: ') + e.type);
      });
      p.on('disconnected', () => { if (!p.destroyed) setTimeout(() => { if (!p.destroyed) p.reconnect(); }, 1000); });
    };
    attempt();
  });
}

// Base commune : identité, authentification des canaux de données, vérification des appels vidéo.
// Chaque connexion WebRTC a son propre certificat (empreinte visible dans la SDP). Chaque appareil prouve,
// par un HMAC calculé avec la clé de salle, l'empreinte de SON côté de chaque connexion. L'autre compare
// avec l'empreinte qu'il voit réellement : un intermédiaire aurait forcément une autre empreinte.
async function secureNode(secret, myKey, allowed, onStatus) {
  const ids = await roomIds(secret);
  const key = await hmacKey(secret);
  const myId = ids[myKey];
  const keyOf = Object.fromEntries(Object.entries(ids).map(([k, v]) => [v, k]));
  const peer = await makePeer(myId, onStatus);
  const verified = {}; // peerId -> canal de données vérifié
  const mediaFps = {}; // peerId -> empreintes d'appels vidéo prouvées par l'autre
  const sign = async (s) => hex(await crypto.subtle.sign('HMAC', key, enc.encode(s)));
  const check = async (mac, s) => typeof mac === 'string' && /^[0-9a-f]{64}$/.test(mac) && crypto.subtle.verify('HMAC', key, fromHex(mac), enc.encode(s));

  const wireData = (c, onVerified, onMsg) => {
    c.on('open', async () => {
      const fp = await until(() => localFp(c), 5000);
      c.send({ type: 'auth', id: myId, fp, mac: await sign(`d|${myId}|${c.peer}|${fp}`) });
    });
    c.on('data', async (msg) => {
      if (msg?.type === 'mfp') { // preuve d'empreinte d'un appel vidéo (gardée de côté tant que le canal n'est pas vérifié)
        if (!c.__ok) { (c.__mq ||= []).length < 10 && c.__mq.push(msg); return; }
        if (typeof msg.fp === 'string' && await check(msg.mac, `m|${c.peer}|${myId}|${msg.fp}`)) (mediaFps[c.peer] ||= new Set()).add(msg.fp);
        return;
      }
      if (c.__ok) { onMsg?.(msg); return; }
      if (!msg || msg.type !== 'auth') { (c.__q ||= []).length < 50 && c.__q.push(msg); return; }
      const fp = await until(() => remoteFp(c), 5000);
      const good = msg.id === c.peer && typeof msg.fp === 'string' && fp === msg.fp && await check(msg.mac, `d|${c.peer}|${myId}|${msg.fp}`);
      if (!good) { onStatus?.(t('Connection refused: device not authenticated')); c.close(); return; }
      c.__ok = true;
      verified[c.peer] = c;
      onVerified?.(c);
      for (const m of (c.__mq || []).splice(0)) if (typeof m.fp === 'string' && await check(m.mac, `m|${c.peer}|${myId}|${m.fp}`)) (mediaFps[c.peer] ||= new Set()).add(m.fp);
      (c.__q || []).splice(0).forEach((m) => onMsg?.(m));
    });
    c.on('close', () => { if (verified[c.peer] === c) delete verified[c.peer]; });
  };
  // Envoie la preuve de l'empreinte de notre côté d'un appel vidéo, via le canal vérifié.
  const proveMedia = async (call) => {
    const fp = await until(() => localFp(call));
    const d = verified[call.peer];
    if (fp && d?.open) d.send({ type: 'mfp', fp, mac: await sign(`m|${myId}|${call.peer}|${fp}`) });
  };
  const mediaProven = (pid, fp) => until(() => fp && mediaFps[pid]?.has(fp), 10000);
  const isAllowed = (pid) => allowed.includes(keyOf[pid]);
  const whenVerified = (pid, ms = 10000) => until(() => verified[pid]?.open, ms);

  // Appel entrant : on ne décroche que si l'appelant a prouvé l'empreinte vue dans son offre.
  const acceptCall = async (call) => {
    if (!(await whenVerified(call.peer))) return false;
    if (!(await mediaProven(call.peer, remoteFp(call)))) return false;
    return true;
  };
  // Appel sortant : la vidéo part avec les pistes coupées, rallumées seulement après vérification de la réponse.
  const secureCall = (target, stream) => {
    const clone = stream.clone();
    clone.getTracks().forEach((t) => { t.enabled = false; });
    const call = stamp(peer.call(target, clone));
    call.__clone = clone;
    proveMedia(call);
    (async () => {
      const rfp = await until(() => remoteFp(call), 20000);
      if (rfp && await mediaProven(target, rfp)) { call.__ok = true; clone.getTracks().forEach((t) => { t.enabled = true; }); }
      else if (rfp) { onStatus?.(t('Video call dropped: device not authenticated')); call.close(); }
    })();
    call.on('close', () => clone.getTracks().forEach((t) => t.stop()));
    return call;
  };
  return { peer, ids, keyOf, verified, wireData, isAllowed, acceptCall, proveMedia, secureCall, myId };
}

// Ordinateur d'un joueur
// approve(k) : appelé (côté hôte) avant d'accepter la vidéo d'un appareil adverse ('Bpc' ou 'Bcam').
export async function startComputer({ secret, slot, localStream, onVideo, onData, onStatus, onConn, approve, onView, onAuto }) {
  const other = slot === 'A' ? 'B' : 'A';
  const allowed = [other + 'pc', 'Acam', 'Bcam'];
  const n = await secureNode(secret, slot + 'pc', allowed, onStatus);
  const { peer: me, ids, keyOf } = n;
  let dataConn = null; // canal avec l'autre ordi
  let faceCall = null;
  const camData = {};
  const camCalls = {};

  const setData = (c) => {
    dataConn = c;
    n.wireData(c, () => onConn?.(true), (d) => onData?.(d));
    c.on('close', () => { if (dataConn === c) { dataConn = null; onConn?.(false); } });
  };

  me.on('connection', (c) => {
    if (!n.isAllowed(c.peer)) { c.close(); return; }
    const k = keyOf[c.peer];
    if (k.endsWith('pc')) { dataConn?.close(); setData(c); }
    else {
      camData[k]?.close(); camData[k] = c;
      // Messages a phone may send: its zoom (z) and zoom centre (x, y), mirrored on this screen, and auto-scored darts.
      n.wireData(c, null, (m) => {
        if (m?.type === 'auto') {
          const s = Number(m.s), mul = Number(m.m);
          const img = k[0] === slot && typeof m.img === 'string' && m.img.length < 80000 && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(m.img) ? m.img : null;
          if (m.e === 'clear') onAuto?.(k[0] === slot, { e: 'clear' });
          else if (m.e === 'zoom') { const z = Number(m.z), lo = Number(m.min), hi = Number(m.max); onAuto?.(k[0] === slot, { e: 'zoom', ok: !!m.ok && [z, lo, hi].every(Number.isFinite), z, min: lo, max: hi }); }
          else if (m.e === 'dbg') onAuto?.(k[0] === slot, { e: 'dbg', text: String(m.text || '').slice(0, 120) });
          else if (m.e === 'state') onAuto?.(k[0] === slot, { e: 'state', on: !!m.on, text: String(m.text || '').slice(0, 80) });
          else if (m.e === 'dart' && Number.isInteger(s) && ((s >= 0 && s <= 20) || s === 25) && [1, 2, 3].includes(mul) && !(s === 25 && mul === 3)) onAuto?.(k[0] === slot, { e: 'dart', s, m: mul, img });
          return;
        }
        if (m?.type !== 'view') return;
        const z = Number(m.z), x = Number(m.x), y = Number(m.y);
        if (![z, x, y].every(Number.isFinite)) return;
        onView?.(k[0] === slot ? 'myBoard' : 'oppBoard', { z: Math.min(4, Math.max(1, z)), x: Math.min(1, Math.max(0, x)), y: Math.min(1, Math.max(0, y)) });
      });
    }
  });

  me.on('call', async (call) => {
    if (!n.isAllowed(call.peer)) { call.close(); return; }
    // On attend que l'appareil se soit authentifié et ait prouvé l'empreinte de son appel.
    if (!(await n.acceptCall(call))) { onStatus?.(t('Video call refused: device not authenticated')); call.close(); return; }
    const k = keyOf[call.peer];
    if (approve && k[0] !== slot && !(await approve(k))) { call.close(); return; }
    const kind = k.endsWith('cam') ? (k[0] === slot ? 'myBoard' : 'oppBoard') : 'oppFace';
    if (k.endsWith('pc')) { faceCall?.close(); faceCall = call; call.answer(localStream || undefined); }
    else { camCalls[k]?.close(); camCalls[k] = call; call.answer(); }
    n.proveMedia(call);
    call.on('stream', (s) => onVideo?.(kind, s));
    call.on('close', () => onVideo?.(kind, null));
  });

  // B est l'initiateur vers A ; il relance tant que la connexion n'est pas établie.
  if (slot === 'B') {
    const target = ids.Apc;
    const tick = () => {
      if (me.destroyed) return;
      if (!dataConn?.open && stale(dataConn)) { dataConn?.close(); setData(stamp(me.connect(target, { reliable: true }))); }
      if (dataConn?.__ok && localStream && stale(faceCall)) {
        faceCall?.close();
        faceCall = n.secureCall(target, localStream);
        faceCall.on('stream', (s) => onVideo?.('oppFace', s));
        faceCall.on('close', () => onVideo?.('oppFace', null));
      }
    };
    tick();
    setInterval(tick, 3000);
  }

  return {
    send: (msg) => { if (dataConn?.open && dataConn.__ok) dataConn.send(msg); },
    // To my own phone (auto-score calibration / on-off).
    sendCam: (msg) => { const c = camData[slot + 'cam']; if (c?.open && c.__ok) { c.send(msg); return true; } return false; },
    get connected() { return !!(dataConn?.open && dataConn.__ok); },
    kick: () => { dataConn?.close(); dataConn = null; faceCall?.close(); faceCall = null; for (const k of Object.keys(camCalls)) if (k[0] !== slot) { camCalls[k].close(); delete camCalls[k]; } },
  };
}

// Téléphone posé près de la cible : s'authentifie auprès des deux ordis puis leur envoie la vidéo.
export async function startCamera({ secret, slot, stream, onStatus, onCtl }) {
  let lastMsg = '';
  const n = await secureNode(secret, slot + 'cam', ['Apc', 'Bpc'], (m) => { lastMsg = m; });
  const { peer: me, ids } = n;
  const data = {};
  const calls = {};
  let current = stream;
  me.on('connection', (c) => c.close());
  me.on('call', (c) => c.close());
  const tick = () => {
    if (me.destroyed) return;
    const st = [];
    for (const s of ['A', 'B']) {
      const target = ids[s + 'pc'];
      let d = data[s];
      // Only my own computer may send the phone something: the auto-score calibration and on/off.
      if (!d?.open && stale(d)) { d?.close(); d = data[s] = stamp(me.connect(target, { reliable: true })); n.wireData(d, null, s === slot ? (m) => onCtl?.(m) : null); }
      const c = calls[s];
      if (d.__ok && (stale(c) || c.__stream !== current)) {
        c?.close();
        const call = n.secureCall(target, current);
        call.__stream = current;
        calls[s] = call;
      }
      const ok = calls[s]?.peerConnection?.connectionState === 'connected' && calls[s].__ok;
      st.push(`${s === slot ? t('My computer') : t('Opponent computer')}: ${ok ? t('connected, verified') : t('waiting')}`);
    }
    onStatus?.(st.join(' · ') + (/refused|dropped/i.test(lastMsg) ? ' · ' + lastMsg : ''));
  };
  tick();
  setInterval(tick, 3000);
  return {
    setStream: (s) => { current = s; tick(); },
    // Zoom shown on the phone, sent to both computers so they display the same framing.
    // Auto-scoring: a dart seen by this phone, or the board cleared.
    // The picture of what was seen (img) only goes to my own computer.
    auto: (msg, img) => { for (const s of ['A', 'B']) { const d = data[s]; if (d?.open && d.__ok) d.send({ type: 'auto', ...msg, ...(s === slot && img ? { img } : {}) }); } },
    view: (v) => { for (const s of ['A', 'B']) { const d = data[s]; if (d?.open && d.__ok) d.send({ type: 'view', z: v.z, x: v.x, y: v.y }); } },
  };
}
