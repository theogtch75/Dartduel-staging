// Phone side of auto-scoring: the detection loop and what the phone shows.
// The calibration is done on the computer (mouse on the phone video) and sent here with setCal(), or on the phone itself.
import { calibrate, Detector, toGray, boardLines, apply, snapCalibration } from './autoscore.js';
import { calibrateModal } from './calib.js';
import { h, esc } from './ui.js';

const KEY = 'dd.autocal';
export const validCal = (pts) => Array.isArray(pts) && pts.length === 4 && pts.every((p) => Array.isArray(p) && p.length === 2 && p.every((v) => Number.isFinite(v) && v >= -0.5 && v <= 1.5));

export function mountAuto(camEl, video, { onDart, onClear, onState, onDebug, lab = false } = {}) {
  const ui = h(`<div class="auto">
    <canvas class="auto-ov"></canvas>
    <div class="auto-top" hidden><div class="auto-chips"><span></span><span></span><span></span></div><small class="auto-st"></small></div>
    ${lab ? '<div class="auto-log"></div>' : ''}
  </div>`);
  camEl.append(ui);
  const bar = camEl.querySelector('.cam-bar');
  const btn = h('<button class="ghost" id="autoBtn">Auto score</button>');
  const calBtn = h('<button class="ghost" id="calBtn">Calibrate here</button>');
  bar.prepend(calBtn); bar.prepend(btn);
  const ov = ui.querySelector('.auto-ov'), ctx = ov.getContext('2d');
  const top = ui.querySelector('.auto-top'), chips = [...ui.querySelectorAll('.auto-chips span')], stEl = ui.querySelector('.auto-st');
  const log = ui.querySelector('.auto-log');

  // Video pixel -> screen pixel (object-fit: contain, never zoomed while auto is on).
  const fit = () => {
    const r = camEl.getBoundingClientRect(), vw = video.videoWidth, vh = video.videoHeight;
    const s = Math.min(r.width / vw, r.height / vh);
    return { s, ox: (r.width - vw * s) / 2, oy: (r.height - vh * s) / 2, w: r.width, h: r.height };
  };
  const sizeOv = () => { const f = fit(), d = devicePixelRatio || 1; ov.width = f.w * d; ov.height = f.h * d; ov.style.width = f.w + 'px'; ov.style.height = f.h + 'px'; ctx.setTransform(d, 0, 0, d, 0, 0); return f; };
  const toScr = (f, [x, y]) => [f.ox + x * f.s, f.oy + y * f.s];

  let lastDbg = 0, cal = null, running = false, det = null, timer = null, darts = [], C = null;
  try { const c = JSON.parse(localStorage.getItem(KEY) || 'null'); if (validCal(c?.pts)) cal = c; } catch {}
  const calFor = () => cal && video.videoWidth && calibrate(cal.pts.map(([x, y]) => [x * video.videoWidth, y * video.videoHeight]));

  const drawBoard = (f) => {
    ctx.strokeStyle = 'rgba(190,150,255,.35)'; ctx.lineWidth = 1;
    for (const line of boardLines()) {
      ctx.beginPath();
      line.forEach((p, i) => { const [x, y] = toScr(f, apply(C.toImage, p[0], p[1])); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
      ctx.stroke();
    }
  };
  const redraw = () => {
    const f = sizeOv(); ctx.clearRect(0, 0, f.w, f.h);
    if (!running || !C) return;
    drawBoard(f);
    darts.forEach((d) => {
      const [sx, sy] = toScr(f, apply(C.toImage, d.x, d.y));
      ctx.fillStyle = '#ff3b6b'; ctx.beginPath(); ctx.arc(sx, sy, 5, 0, 7); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.font = '600 14px sans-serif'; ctx.fillText(d.label, sx + 8, sy + 4);
    });
  };

  const work = document.createElement('canvas');
  const wctx = work.getContext('2d', { willReadFrequently: true });
  const setChips = () => chips.forEach((c, i) => { const d = darts[i]; c.textContent = d ? d.label : '·'; c.classList.toggle('on', !!d); });
  const status = (s) => { stEl.textContent = s; onState?.({ on: running, text: s }); };
  const start = () => {
    C = calFor();
    top.hidden = false;
    if (!C) { status('Calibrate first (on the computer, or here)'); return; }
    video.style.transform = '';
    det = new Detector(C, video.videoWidth, video.videoHeight);
    const { W, H } = det.crop; work.width = W; work.height = H;
    running = true; darts = []; setChips();
    btn.textContent = 'Stop auto';
    status('Watching the board');
    redraw();
    const tick = () => {
      if (!running) return;
      const c = det.crop;
      if (video.readyState >= 2) {
        wctx.drawImage(video, c.x, c.y, c.w, c.h, 0, 0, c.W, c.H);
        const ev = det.push(toGray(wctx.getImageData(0, 0, c.W, c.H).data, c.W, c.H));
        if (ev) handle(ev);
        // Once a second, what the detector sees (for the test page on the computer).
        if (Date.now() - lastDbg > 1000) { lastDbg = Date.now(); onDebug?.(`${ev?.type === 'motion' ? 'moving' : 'still'} · motion ${det.moving} · noise ${Math.round(det.noise ?? 0)} · ${c.W}×${c.H}`); }
      }
      timer = setTimeout(tick, 90);
    };
    tick();
  };
  const handle = (ev) => {
    if (ev.type === 'motion') { stEl.textContent = 'Movement…'; return; }
    if (ev.type === 'noise') { status('Ignored a change (not a dart)'); return; }
    if (ev.type === 'clear') { darts = []; setChips(); redraw(); status('Board cleared'); onClear?.(); return; }
    if (ev.type === 'dart') {
      if (darts.length >= 3) { status('Pull the darts out'); return; }
      darts.push(ev); setChips(); redraw();
      status(`Dart ${darts.length}: ${ev.label}`);
      const img = thumb();
      onDart?.(ev, img);
      if (log) addLog(ev, img);
    }
  };
  // What was seen around the tip (changed pixels in red, tip as a green ring), to check misses.
  const thumb = () => {
    const { mask, tip, W, H } = det.lastDiff;
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const x = c.getContext('2d'); x.drawImage(work, 0, 0);
    const id = x.getImageData(0, 0, W, H);
    for (let i = 0; i < mask.length; i++) if (mask[i]) { id.data[i * 4] = 255; id.data[i * 4 + 1] = 40; id.data[i * 4 + 2] = 80; }
    x.putImageData(id, 0, 0);
    x.strokeStyle = '#3cff8a'; x.lineWidth = 2; x.beginPath(); x.arc(tip.x, tip.y, 6, 0, 7); x.stroke();
    const s = 160, cx = Math.max(0, Math.min(W - s, tip.x - s / 2)), cy = Math.max(0, Math.min(H - s, tip.y - s / 2));
    const t = document.createElement('canvas'); t.width = s; t.height = s; t.getContext('2d').drawImage(c, cx, cy, s, s, 0, 0, s, s);
    return t.toDataURL('image/jpeg', 0.75);
  };
  const addLog = (ev, img) => {
    const row = h(`<div class="auto-row"><img alt=""><span><b>${esc(ev.label)}</b><small>${ev.px}px</small></span></div>`);
    row.querySelector('img').src = img;
    log.prepend(row);
    while (log.children.length > 12) log.lastChild.remove();
  };
  const stop = () => {
    running = false; clearTimeout(timer); det = null;
    top.hidden = true; btn.textContent = 'Auto score';
    redraw(); onState?.({ on: false, text: 'Off' });
  };
  // A calibration placed on the computer's (smaller) copy of the video: fine-tune it here on the full-size frame.
  const setCal = (pts, fine = true) => {
    if (!validCal(pts)) return;
    let fit = null;
    const vw = video.videoWidth, vh = video.videoHeight;
    if (fine && vw) {
      const c = document.createElement('canvas'); c.width = vw; c.height = vh;
      const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(video, 0, 0);
      const r = snapCalibration(x.getImageData(0, 0, vw, vh).data, vw, vh, pts.map(([a, b]) => [a * vw, b * vh]), { maxStep: 4 });
      if (r.score >= r.before) { pts = r.pts.map(([a, b]) => [a / vw, b / vh]); fit = r.score; }
    }
    cal = { pts }; localStorage.setItem(KEY, JSON.stringify(cal));
    stop(); start();
    if (fit != null && running) status(`Watching the board · fit ${Math.round(fit * 100)} %`);
  };
  btn.onclick = () => (running ? stop() : start());
  calBtn.onclick = async () => { const was = running; stop(); const pts = await calibrateModal(video); if (pts) setCal(pts); else if (was) start(); };
  addEventListener('resize', redraw);
  return { get running() { return running; }, start, stop, setCal };
}
