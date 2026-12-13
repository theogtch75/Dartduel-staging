// Calibration for auto-scoring, on any screen: freeze a frame of the board video, then place the 4 points with the
// mouse (or a finger). Returns the points normalised to the frame (0..1), or null if cancelled.
import { calibrate, boardLines, apply, CAL_POINTS } from './autoscore.js';
import { h, esc } from './ui.js';

export function calibrateModal(video, { title = 'Calibrate auto score' } = {}) {
  return new Promise((resolve) => {
    const vw = video.videoWidth, vh = video.videoHeight;
    if (!vw || !vh) { resolve(null); return; }
    const snap = document.createElement('canvas');
    snap.width = vw; snap.height = vh;
    snap.getContext('2d').drawImage(video, 0, 0);
    const el = h(`<div class="calm-modal" role="dialog" aria-label="${esc(title)}">
      <div class="calm-head"><p class="calm-q"></p><div class="calm-btns"><button class="ghost" data-a="x">Cancel</button><button class="ghost" data-a="refresh">New frame</button><button class="ghost" data-a="undo" hidden>Undo point</button><button class="primary" data-a="ok" hidden>Use</button></div></div>
      <div class="calm-stage"><canvas class="calm-c"></canvas><canvas class="calm-loupe" width="180" height="180"></canvas></div></div>`);
    document.body.append(el);
    const stage = el.querySelector('.calm-stage'), c = el.querySelector('.calm-c'), ctx = c.getContext('2d');
    const loupe = el.querySelector('.calm-loupe'), lctx = loupe.getContext('2d'), q = el.querySelector('.calm-q');
    let pts = [], hover = null, f = null;
    const touch = matchMedia('(pointer: coarse)').matches;
    const OFF = touch ? 80 : 0; // on a touch screen the aim point sits above the finger

    const layout = () => {
      const r = stage.getBoundingClientRect(), d = devicePixelRatio || 1;
      c.width = r.width * d; c.height = r.height * d; c.style.width = r.width + 'px'; c.style.height = r.height + 'px';
      ctx.setTransform(d, 0, 0, d, 0, 0);
      const s = Math.min(r.width / vw, r.height / vh);
      f = { s, ox: (r.width - vw * s) / 2, oy: (r.height - vh * s) / 2, w: r.width, h: r.height };
      draw();
    };
    const scr = ([x, y]) => [f.ox + x * f.s, f.oy + y * f.s];
    const draw = () => {
      ctx.clearRect(0, 0, f.w, f.h);
      ctx.drawImage(snap, f.ox, f.oy, vw * f.s, vh * f.s);
      const done = pts.length === 4, C = done ? calibrate(pts) : null;
      if (C) {
        ctx.strokeStyle = 'rgba(190,150,255,.95)'; ctx.lineWidth = 1;
        for (const line of boardLines()) { ctx.beginPath(); line.forEach((p, i) => { const [x, y] = scr(apply(C.toImage, p[0], p[1])); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); ctx.stroke(); }
      }
      pts.forEach((p, i) => { const [x, y] = scr(p); ctx.fillStyle = '#b58cff'; ctx.beginPath(); ctx.arc(x, y, 4, 0, 7); ctx.fill(); ctx.fillStyle = '#fff'; ctx.font = '600 12px sans-serif'; ctx.fillText(CAL_POINTS[i].label, x + 8, y - 8); });
      if (hover && !done) { const [x, y] = scr(hover); ctx.strokeStyle = '#ff3b6b'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(x, y, 7, 0, 7); ctx.stroke(); }
      el.querySelector('[data-a=undo]').hidden = !pts.length;
      el.querySelector('[data-a=ok]').hidden = !C;
      q.innerHTML = done
        ? (C ? 'The purple lines should sit on the wires and rings. <b>Use</b>, or Undo point.' : 'These 4 points do not make a board. Undo and place them again.')
        : `Point ${pts.length + 1} of 4: ${touch ? 'tap' : 'click'} where the wire <b>${esc(CAL_POINTS[pts.length].label)}</b> meets the <b>outer edge of the double ring</b>.`;
    };
    const toVid = (e) => { const r = stage.getBoundingClientRect(); return [(e.clientX - r.left - f.ox) / f.s, (e.clientY - r.top - OFF - f.oy) / f.s, e.clientX - r.left, e.clientY - r.top - OFF]; };
    const showLoupe = (e) => {
      if (pts.length >= 4) { loupe.hidden = true; return; }
      const [x, y, sx, sy] = toVid(e);
      hover = [x, y];
      const zoom = 5 * f.s, src = 180 / zoom; // 5x what the screen shows
      lctx.imageSmoothingEnabled = false;
      lctx.fillStyle = '#000'; lctx.fillRect(0, 0, 180, 180);
      lctx.drawImage(snap, x - src / 2, y - src / 2, src, src, 0, 0, 180, 180);
      lctx.strokeStyle = '#ff3b6b'; lctx.lineWidth = 1; lctx.beginPath(); lctx.moveTo(90, 70); lctx.lineTo(90, 110); lctx.moveTo(70, 90); lctx.lineTo(110, 90); lctx.stroke();
      loupe.hidden = false;
      const r = stage.getBoundingClientRect();
      loupe.style.left = Math.min(r.width - 190, Math.max(10, sx + 30)) + 'px';
      loupe.style.top = Math.max(10, sy - 210) + 'px';
      draw();
    };
    c.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse' || e.buttons) showLoupe(e); });
    c.addEventListener('pointerdown', (e) => { e.preventDefault(); showLoupe(e); });
    c.addEventListener('pointerup', (e) => {
      if (pts.length >= 4) return;
      const [x, y] = toVid(e);
      if (x < 0 || y < 0 || x > vw || y > vh) return;
      pts.push([x, y]); hover = null; if (e.pointerType !== 'mouse') loupe.hidden = true; draw();
    });
    c.addEventListener('pointerleave', () => { loupe.hidden = true; hover = null; draw(); });
    const close = (v) => { removeEventListener('resize', layout); removeEventListener('keydown', key); el.remove(); resolve(v); };
    const key = (e) => { if (e.key === 'Escape') close(null); if ((e.key === 'Backspace' || (e.key === 'z' && (e.metaKey || e.ctrlKey))) && pts.length) { pts.pop(); draw(); } };
    el.querySelector('.calm-btns').addEventListener('click', (e) => {
      const a = e.target.closest('button')?.dataset.a;
      if (a === 'x') close(null);
      if (a === 'undo') { pts.pop(); draw(); }
      if (a === 'refresh') { snap.getContext('2d').drawImage(video, 0, 0); draw(); }
      if (a === 'ok' && calibrate(pts)) close(pts.map(([x, y]) => [x / vw, y / vh]));
    });
    addEventListener('resize', layout); addEventListener('keydown', key);
    loupe.hidden = true;
    requestAnimationFrame(layout);
  });
}
