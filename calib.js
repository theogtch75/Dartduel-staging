// Calibration for auto-scoring, on any screen: a frozen frame of the board video with the board outline drawn in
// perspective on it. Drag the 4 handles (on the outer edge of the double ring, at the wires 20|1, 6|10, 3|19, 11|14)
// until the outline sits on the board; drag elsewhere to move it all. Mouse wheel zooms, a loupe follows the handle.
// Returns the 4 points normalised to the frame (0..1), or null if cancelled.
import { calibrate, boardLines, apply, CAL_POINTS, snapCalibration } from './autoscore.js';
import { h, esc } from './ui.js';

const ORDER = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5];

export function calibrateModal(video, { initial = null } = {}) {
  return new Promise((resolve) => {
    const vw = video.videoWidth, vh = video.videoHeight;
    if (!vw || !vh) { resolve(null); return; }
    const snap = document.createElement('canvas');
    snap.width = vw; snap.height = vh;
    snap.getContext('2d').drawImage(video, 0, 0);
    const el = h(`<div class="calm-modal" role="dialog" aria-label="Calibrate auto score">
      <div class="calm-head"><p class="calm-q">Drag the 4 purple handles onto the <b>outer edge of the double ring</b>, where the wires meet it. Drag anywhere else to move the whole outline. Scroll to zoom. Then <b>Snap to board</b> fits it on the colours.</p>
      <div class="calm-btns"><button class="ghost" data-a="x">Cancel</button><button class="ghost" data-a="refresh">New frame</button><button class="ghost" data-a="view">Reset zoom</button><button class="ghost" data-a="snap">Snap to board</button><span class="calm-fit"></span><button class="primary" data-a="ok">Use</button></div></div>
      <div class="calm-stage"><canvas class="calm-c"></canvas><canvas class="calm-loupe" width="180" height="180"></canvas></div></div>`);
    document.body.append(el);
    const stage = el.querySelector('.calm-stage'), c = el.querySelector('.calm-c'), ctx = c.getContext('2d');
    const loupe = el.querySelector('.calm-loupe'), lctx = loupe.getContext('2d');
    loupe.hidden = true;

    // Starting outline: the last calibration, or a centred guess.
    let pts;
    if (initial?.length === 4) pts = initial.map(([x, y]) => [x * vw, y * vh]);
    else {
      const r = 0.33 * Math.min(vw, vh), cx = vw / 2, cy = vh * 0.42;
      pts = CAL_POINTS.map((p) => { const a = p.a * Math.PI / 180; return [cx + r * Math.sin(a), cy - r * Math.cos(a)]; });
    }
    let f = null, Z = 1, T = [0, 0], drag = null;

    const layout = () => {
      const r = stage.getBoundingClientRect(), d = devicePixelRatio || 1;
      c.width = r.width * d; c.height = r.height * d; c.style.width = r.width + 'px'; c.style.height = r.height + 'px';
      ctx.setTransform(d, 0, 0, d, 0, 0);
      const s = Math.min(r.width / vw, r.height / vh);
      f = { s, ox: (r.width - vw * s) / 2, oy: (r.height - vh * s) / 2, w: r.width, h: r.height };
      draw();
    };
    // frame pixel <-> stage pixel
    const scr = ([x, y]) => [T[0] + Z * (f.ox + x * f.s), T[1] + Z * (f.oy + y * f.s)];
    const vid = ([sx, sy]) => [((sx - T[0]) / Z - f.ox) / f.s, ((sy - T[1]) / Z - f.oy) / f.s];
    const draw = () => {
      ctx.clearRect(0, 0, f.w, f.h);
      ctx.save(); ctx.translate(T[0], T[1]); ctx.scale(Z, Z);
      ctx.drawImage(snap, f.ox, f.oy, vw * f.s, vh * f.s);
      ctx.restore();
      const C = calibrate(pts);
      if (C) {
        ctx.strokeStyle = 'rgba(190,150,255,.9)'; ctx.lineWidth = 1;
        for (const line of boardLines()) { ctx.beginPath(); line.forEach((p, i) => { const [x, y] = scr(apply(C.toImage, p[0], p[1])); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); ctx.stroke(); }
        ctx.fillStyle = 'rgba(220,200,255,.95)'; ctx.font = '600 13px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ORDER.forEach((n, i) => { const a = i * 18 * Math.PI / 180; const [x, y] = scr(apply(C.toImage, 190 * Math.sin(a), -190 * Math.cos(a))); ctx.fillText(String(n), x, y); });
      }
      pts.forEach((p, i) => {
        const [x, y] = scr(p);
        ctx.fillStyle = drag?.i === i ? '#ff3b6b' : '#a070ff'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(x, y, 8, 0, 7); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#fff'; ctx.font = '600 12px sans-serif'; ctx.textAlign = 'left'; ctx.fillText(CAL_POINTS[i].label, x + 12, y - 12);
      });
      el.querySelector('[data-a=ok]').disabled = !C;
    };
    const showLoupe = (p) => {
      const zoom = 5 * f.s * Z, src = 180 / zoom;
      lctx.imageSmoothingEnabled = false;
      lctx.fillStyle = '#000'; lctx.fillRect(0, 0, 180, 180);
      lctx.drawImage(snap, p[0] - src / 2, p[1] - src / 2, src, src, 0, 0, 180, 180);
      lctx.strokeStyle = '#ff3b6b'; lctx.lineWidth = 1; lctx.beginPath(); lctx.moveTo(90, 70); lctx.lineTo(90, 110); lctx.moveTo(70, 90); lctx.lineTo(110, 90); lctx.stroke();
      const [sx, sy] = scr(p);
      loupe.hidden = false;
      loupe.style.left = (sx > f.w - 230 ? sx - 210 : sx + 30) + 'px';
      loupe.style.top = Math.max(10, sy - 210) + 'px';
    };
    const pos = (e) => { const r = stage.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    c.addEventListener('pointerdown', (e) => {
      e.preventDefault(); c.setPointerCapture(e.pointerId);
      const sp = pos(e);
      let best = -1, bd = e.pointerType === 'mouse' ? 16 : 30;
      pts.forEach((p, i) => { const [x, y] = scr(p), d = Math.hypot(x - sp[0], y - sp[1]); if (d < bd) { bd = d; best = i; } });
      drag = best >= 0 ? { i: best, start: sp, orig: pts[best].slice() } : { i: -1, start: sp, orig: pts.map((p) => p.slice()) };
      if (best >= 0) showLoupe(pts[best]);
      draw();
    });
    c.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const sp = pos(e), dx = (sp[0] - drag.start[0]) / (Z * f.s), dy = (sp[1] - drag.start[1]) / (Z * f.s);
      if (drag.i >= 0) { pts[drag.i] = [drag.orig[0] + dx, drag.orig[1] + dy]; showLoupe(pts[drag.i]); }
      else pts = drag.orig.map(([x, y]) => [x + dx, y + dy]);
      draw();
    });
    const end = () => { drag = null; loupe.hidden = true; draw(); };
    c.addEventListener('pointerup', end); c.addEventListener('pointercancel', end);
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      const sp = pos(e), nz = Math.min(8, Math.max(1, Z * Math.exp(-e.deltaY * 0.0015)));
      T = [sp[0] - (sp[0] - T[0]) * nz / Z, sp[1] - (sp[1] - T[1]) * nz / Z]; Z = nz;
      if (Z === 1) T = [0, 0];
      draw();
    }, { passive: false });
    const close = (v) => { removeEventListener('resize', layout); removeEventListener('keydown', key); el.remove(); resolve(v); };
    const key = (e) => { if (e.key === 'Escape') close(null); };
    el.querySelector('.calm-btns').addEventListener('click', (e) => {
      const a = e.target.closest('button')?.dataset.a;
      if (a === 'x') close(null);
      if (a === 'view') { Z = 1; T = [0, 0]; draw(); }
      if (a === 'refresh') { snap.getContext('2d').drawImage(video, 0, 0); draw(); }
      if (a === 'snap') {
        const r = snapCalibration(snap.getContext('2d').getImageData(0, 0, vw, vh).data, vw, vh, pts);
        pts = r.pts; draw();
        el.querySelector('.calm-fit').textContent = `Fit ${Math.round(r.score * 100)} %`;
      }
      if (a === 'ok' && calibrate(pts)) close(pts.map(([x, y]) => [x / vw, y / vh]));
    });
    addEventListener('resize', layout); addEventListener('keydown', key);
    requestAnimationFrame(layout);
  });
}
