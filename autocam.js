// Phone side of auto-scoring: calibration taps, the detection loop and what the phone shows.
// mount(camEl, video, { onDart, onClear, lab }) adds an "Auto" button to the camera bar.
import { calibrate, Detector, toGray, boardLines, apply, CAL_POINTS } from './autoscore.js';
import { h, esc } from './ui.js';

const KEY = 'dd.autocal';

export function mountAuto(camEl, video, { onDart, onClear, lab = false } = {}) {
  const ui = h(`<div class="auto">
    <canvas class="auto-ov"></canvas>
    <div class="auto-top" hidden><div class="auto-chips"><span></span><span></span><span></span></div><small class="auto-st"></small></div>
    <div class="auto-cal" hidden><p class="auto-q"></p><div class="auto-btns"><button class="ghost" data-a="back">Back</button><button class="ghost" data-a="redo" hidden>Redo</button><button class="primary" data-a="use" hidden>Start</button></div></div>
    <canvas class="auto-loupe" width="150" height="150" hidden></canvas>
    ${lab ? '<div class="auto-log"></div>' : ''}
  </div>`);
  camEl.append(ui);
  const bar = camEl.querySelector('.cam-bar');
  const btn = h('<button class="ghost" id="autoBtn">Auto score</button>');
  const calBtn = h('<button class="ghost" id="calBtn" hidden>Calibrate</button>');
  bar.prepend(calBtn); bar.prepend(btn);
  const ov = ui.querySelector('.auto-ov'), ctx = ov.getContext('2d');
  const top = ui.querySelector('.auto-top'), chips = [...ui.querySelectorAll('.auto-chips span')], stEl = ui.querySelector('.auto-st');
  const calBox = ui.querySelector('.auto-cal'), q = ui.querySelector('.auto-q'), loupe = ui.querySelector('.auto-loupe'), lctx = loupe.getContext('2d');
  const log = ui.querySelector('.auto-log');

  // Video pixel <-> screen pixel (video is object-fit: contain, never zoomed while auto is on).
  const fit = () => {
    const r = camEl.getBoundingClientRect(), vw = video.videoWidth, vh = video.videoHeight;
    const s = Math.min(r.width / vw, r.height / vh);
    return { s, ox: (r.width - vw * s) / 2, oy: (r.height - vh * s) / 2, w: r.width, h: r.height };
  };
  const sizeOv = () => { const f = fit(), d = devicePixelRatio || 1; ov.width = f.w * d; ov.height = f.h * d; ov.style.width = f.w + 'px'; ov.style.height = f.h + 'px'; ctx.setTransform(d, 0, 0, d, 0, 0); return f; };
  const toScr = (f, [x, y]) => [f.ox + x * f.s, f.oy + y * f.s];

  let cal = null, running = false, det = null, timer = null, frozen = null, pts = [], darts = [];
  try {
    const c = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (c?.pts?.length === 4) cal = c;
  } catch {}
  const calFor = () => {
    if (!cal) return null;
    const vw = video.videoWidth, vh = video.videoHeight;
    return calibrate(cal.pts.map(([x, y]) => [x * vw, y * vh]));
  };

  const drawBoard = (f, C, alpha = 0.55) => {
    ctx.strokeStyle = `rgba(190,150,255,${alpha})`; ctx.lineWidth = 1;
    for (const line of boardLines()) {
      ctx.beginPath();
      line.forEach((p, i) => { const [x, y] = toScr(f, apply(C.toImage, p[0], p[1])); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
      ctx.stroke();
    }
  };

  // ---------- calibration ----------
  const snap = document.createElement('canvas');
  const startCal = () => {
    stop();
    video.style.transform = ''; // no digital zoom while calibrating
    snap.width = video.videoWidth; snap.height = video.videoHeight;
    snap.getContext('2d').drawImage(video, 0, 0);
    frozen = true; pts = [];
    calBox.hidden = false; ov.classList.add('on');
    showCal();
  };
  const showCal = () => {
    const f = sizeOv();
    ctx.clearRect(0, 0, f.w, f.h);
    ctx.drawImage(snap, f.ox, f.oy, snap.width * f.s, snap.height * f.s);
    pts.forEach((p, i) => { const [x, y] = toScr(f, p); ctx.fillStyle = '#b58cff'; ctx.beginPath(); ctx.arc(x, y, 5, 0, 7); ctx.fill(); ctx.fillStyle = '#fff'; ctx.font = '12px sans-serif'; ctx.fillText(CAL_POINTS[i].label, x + 8, y - 8); });
    const done = pts.length === 4;
    ui.querySelector('[data-a=redo]').hidden = !pts.length;
    ui.querySelector('[data-a=use]').hidden = !done;
    if (done) {
      const C = calibrate(pts);
      if (C) drawBoard(f, C, 0.9);
      q.textContent = C ? 'The purple lines should sit on the wires and rings. Start, or Redo.' : 'These points do not make a board. Redo.';
    } else {
      q.innerHTML = `Point ${pts.length + 1}/4: tap where the wire <b>${esc(CAL_POINTS[pts.length].label)}</b> meets the <b>outer edge of the double ring</b>. Hold and slide to aim, lift to set.`;
    }
  };
  const vidPt = (e) => { const f = fit(), r = camEl.getBoundingClientRect(), t = e.changedTouches?.[0] || e; return [(t.clientX - r.left - f.ox) / f.s, (t.clientY - r.top - f.oy) / f.s, t.clientX - r.left, t.clientY - r.top]; };
  // Loupe above the finger: the aim point is the centre of the cross, offset so the finger does not hide it.
  const OFF = 70;
  const aim = (e) => { const [x, y, sx, sy] = vidPt(e); const f = fit(); return [x, y - OFF / f.s, sx, sy - OFF]; };
  const showLoupe = (e) => {
    const [x, y, sx, sy] = aim(e);
    loupe.hidden = false; loupe.style.left = (sx - 75) + 'px'; loupe.style.top = (sy - 170) + 'px';
    const src = 150 / (4 * fit().s); // 4x what the screen shows
    lctx.imageSmoothingEnabled = false;
    lctx.clearRect(0, 0, 150, 150);
    lctx.drawImage(snap, x - src / 2, y - src / 2, src, src, 0, 0, 150, 150);
    lctx.strokeStyle = '#ff3b6b'; lctx.beginPath(); lctx.moveTo(75, 60); lctx.lineTo(75, 90); lctx.moveTo(60, 75); lctx.lineTo(90, 75); lctx.stroke();
    showCal();
    const f = fit(); ctx.strokeStyle = '#ff3b6b'; ctx.beginPath(); ctx.arc(f.ox + x * f.s, f.oy + y * f.s, 6, 0, 7); ctx.stroke();
  };
  ov.addEventListener('touchstart', (e) => { if (frozen && pts.length < 4) { e.preventDefault(); showLoupe(e); } }, { passive: false });
  ov.addEventListener('touchmove', (e) => { if (frozen && pts.length < 4) { e.preventDefault(); showLoupe(e); } }, { passive: false });
  ov.addEventListener('touchend', (e) => { if (frozen && pts.length < 4) { e.preventDefault(); const [x, y] = aim(e); loupe.hidden = true; pts.push([x, y]); showCal(); } }, { passive: false });
  ov.addEventListener('click', (e) => { if (frozen && pts.length < 4 && !('ontouchstart' in window)) { const [x, y] = vidPt(e); pts.push([x, y]); showCal(); } });
  calBox.addEventListener('click', (e) => {
    const a = e.target.closest('button')?.dataset.a;
    if (a === 'redo') { pts = []; showCal(); }
    if (a === 'back') { endCal(); }
    if (a === 'use' && calibrate(pts)) {
      cal = { pts: pts.map(([x, y]) => [x / snap.width, y / snap.height]) };
      localStorage.setItem(KEY, JSON.stringify(cal));
      endCal(); start();
    }
  });
  const endCal = () => { frozen = null; calBox.hidden = true; loupe.hidden = true; ov.classList.remove('on'); sizeOv(); ctx.clearRect(0, 0, ov.width, ov.height); };

  // ---------- detection ----------
  const work = document.createElement('canvas');
  const wctx = work.getContext('2d', { willReadFrequently: true });
  const setChips = () => chips.forEach((c, i) => { const d = darts[i]; c.textContent = d ? d.label : '·'; c.classList.toggle('on', !!d); });
  const start = () => {
    const C = calFor();
    if (!C) { startCal(); return; }
    video.style.transform = '';
    det = new Detector(C, video.videoWidth, video.videoHeight);
    const { W, H } = det.crop; work.width = W; work.height = H;
    running = true; darts = []; setChips();
    top.hidden = false; btn.textContent = 'Stop auto'; calBtn.hidden = false;
    stEl.textContent = 'Watching the board';
    const f = sizeOv(); ctx.clearRect(0, 0, f.w, f.h); drawBoard(f, C, 0.35);
    const tick = () => {
      if (!running) return;
      const c = det.crop;
      if (video.readyState >= 2) {
        wctx.drawImage(video, c.x, c.y, c.w, c.h, 0, 0, c.W, c.H);
        const ev = det.push(toGray(wctx.getImageData(0, 0, c.W, c.H).data, c.W, c.H));
        if (ev) handle(ev, C);
      }
      timer = setTimeout(tick, 90);
    };
    tick();
  };
  const handle = (ev, C) => {
    if (ev.type === 'motion') { stEl.textContent = 'Movement…'; return; }
    if (ev.type === 'noise') { stEl.textContent = 'Ignored a change (not a dart)'; console.log('noise', ev.tip?.inliers?.toFixed(2), ev.tip?.len, ev.px); return; }
    if (ev.type === 'clear') {
      darts = []; setChips(); stEl.textContent = 'Board cleared';
      const f = sizeOv(); ctx.clearRect(0, 0, f.w, f.h); drawBoard(f, C, 0.35);
      onClear?.();
      return;
    }
    if (ev.type === 'dart') {
      if (darts.length >= 3) { stEl.textContent = 'Pull the darts out'; return; }
      darts.push(ev); setChips();
      stEl.textContent = `Dart ${darts.length}: ${ev.label}`;
      const f = fit(); const [sx, sy] = toScr(f, apply(C.toImage, ev.x, ev.y));
      ctx.fillStyle = '#ff3b6b'; ctx.beginPath(); ctx.arc(sx, sy, 5, 0, 7); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.font = '600 14px sans-serif'; ctx.fillText(ev.label, sx + 8, sy + 4);
      console.log('dart', ev.label, ev.tipPx.inliers.toFixed(2), ev.tipPx.len, ev.px);
      onDart?.(ev);
      if (log) addLog(ev);
    }
  };
  // Lab: a thumbnail of what was seen (changed pixels in red, the tip as a ring), to report misses.
  const addLog = (ev) => {
    const { mask, tip, W, H } = det.lastDiff;
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const x = c.getContext('2d'); x.drawImage(work, 0, 0);
    const id = x.getImageData(0, 0, W, H);
    for (let i = 0; i < mask.length; i++) if (mask[i]) { id.data[i * 4] = 255; id.data[i * 4 + 1] = 40; id.data[i * 4 + 2] = 80; }
    x.putImageData(id, 0, 0);
    x.strokeStyle = '#3cff8a'; x.lineWidth = 2; x.beginPath(); x.arc(tip.x, tip.y, 6, 0, 7); x.stroke();
    const s = 160, cx = Math.max(0, Math.min(W - s, tip.x - s / 2)), cy = Math.max(0, Math.min(H - s, tip.y - s / 2));
    const t = document.createElement('canvas'); t.width = s; t.height = s; t.getContext('2d').drawImage(c, cx, cy, s, s, 0, 0, s, s);
    const row = h(`<div class="auto-row"><img alt=""><span><b>${esc(ev.label)}</b><small>${ev.x.toFixed(0)}, ${ev.y.toFixed(0)} mm · ${ev.px}px</small></span></div>`);
    row.querySelector('img').src = t.toDataURL('image/jpeg', 0.8);
    log.prepend(row);
    while (log.children.length > 12) log.lastChild.remove();
  };
  const stop = () => {
    running = false; clearTimeout(timer); det = null;
    top.hidden = true; btn.textContent = 'Auto score'; calBtn.hidden = true;
    ctx.clearRect(0, 0, ov.width, ov.height);
  };
  btn.onclick = () => (running ? stop() : start());
  calBtn.onclick = startCal;
  addEventListener('resize', () => { if (frozen) showCal(); else if (running) { const C = calFor(); const f = sizeOv(); if (C) drawBoard(f, C, 0.35); } });
  return { get running() { return running; }, stop };
}
