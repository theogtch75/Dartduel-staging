// Automatic dart scoring from one phone camera (prototype).
// Calibration: 4 taps on the outer edge of the double ring, where the wires 20|1, 6|10, 3|19 and 11|14 meet it.
// That gives a homography image -> board (mm, centre 0,0, y down). Detection: when the image is still, compare it with
// the last still image; a new thin object = a dart. Its tip is the lowest end of the dart along its axis (flights sit
// higher than the point). A big change (hand, darts pulled out) resets the visit.

export const CAL_POINTS = [ // angle clockwise from the top of the board, label shown to the player
  { a: 9, label: '20 | 1' }, { a: 99, label: '6 | 10' }, { a: 189, label: '3 | 19' }, { a: 279, label: '11 | 14' },
];
const R_DOUBLE = 170, R_DOUBLE_IN = 162, R_TRIPLE = 107, R_TRIPLE_IN = 99, R_BULL = 15.9, R_EYE = 6.35;
const ORDER = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5];
const boardPt = (deg) => { const r = (deg * Math.PI) / 180; return [R_DOUBLE * Math.sin(r), -R_DOUBLE * Math.cos(r)]; };

// ---------- geometry ----------
// 3x3 homography (row-major, 9 numbers) mapping 4 points src -> dst.
export function homography(src, dst) {
  const A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i], [u, v] = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  const n = 8; // Gaussian elimination with partial pivoting
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]]; [b[c], b[p]] = [b[p], b[c]];
    if (Math.abs(A[c][c]) < 1e-12) return null;
    for (let r = 0; r < n; r++) if (r !== c) {
      const f = A[r][c] / A[c][c];
      for (let k = c; k < n; k++) A[r][k] -= f * A[c][k];
      b[r] -= f * b[c];
    }
  }
  return [...b.map((v, i) => v / A[i][i]), 1];
}
export function apply(H, x, y) {
  const w = H[6] * x + H[7] * y + H[8];
  return [(H[0] * x + H[1] * y + H[2]) / w, (H[3] * x + H[4] * y + H[5]) / w];
}
// Calibration from 4 image points (any pixel space): image->board and board->image.
export function calibrate(pts) {
  const dst = CAL_POINTS.map((p) => boardPt(p.a));
  const toBoard = homography(pts, dst), toImage = homography(dst, pts);
  return toBoard && toImage ? { toBoard, toImage } : null;
}

// Score of a point in board millimetres: { s, m, label }. s = 0 is a miss, 25 = bull.
export function scoreAt(x, y) {
  const r = Math.hypot(x, y);
  if (r <= R_EYE) return { s: 25, m: 2, label: 'BULL' };
  if (r <= R_BULL) return { s: 25, m: 1, label: '25' };
  if (r > R_DOUBLE) return { s: 0, m: 1, label: 'MISS' };
  const a = ((Math.atan2(x, -y) * 180) / Math.PI + 9 + 360) % 360;
  const s = ORDER[Math.floor(a / 18) % 20];
  const m = r >= R_DOUBLE_IN ? 2 : r >= R_TRIPLE_IN && r <= R_TRIPLE ? 3 : 1;
  return { s, m, label: (m === 3 ? 'T' : m === 2 ? 'D' : '') + s };
}

// Lines of the board (rings and wires) in board mm, for drawing the calibration check.
export function boardLines() {
  const rings = [R_EYE, R_BULL, R_TRIPLE_IN, R_TRIPLE, R_DOUBLE_IN, R_DOUBLE].map((r) =>
    Array.from({ length: 73 }, (_, i) => [r * Math.cos((i * Math.PI) / 36), r * Math.sin((i * Math.PI) / 36)]));
  const wires = Array.from({ length: 20 }, (_, i) => { const [x, y] = boardPt(9 + i * 18); return [[x * R_BULL / R_DOUBLE, y * R_BULL / R_DOUBLE], [x, y]]; });
  return [...rings, ...wires];
}

// ---------- detection ----------
// Works on a grey crop around the board, about 2*W pixels wide. Feed it frames with push(); it returns events.
export class Detector {
  constructor(cal, frameW, frameH, opts = {}) {
    this.o = { motion: 24, diff: 30, still: 4, bigStill: 10, inl: 0.8, minPx: 25, maxPx: 0.06, ...opts };
    // Crop: board + 15 % margin, scaled so the double ring radius is ~ 230 px.
    const ring = Array.from({ length: 36 }, (_, i) => apply(cal.toImage, 195 * Math.cos(i * Math.PI / 18), 195 * Math.sin(i * Math.PI / 18)));
    const xs = ring.map((p) => p[0]), ys = ring.map((p) => p[1]);
    const x0 = Math.max(0, Math.min(...xs)), y0 = Math.max(0, Math.min(...ys));
    const x1 = Math.min(frameW, Math.max(...xs)), y1 = Math.min(frameH, Math.max(...ys));
    const k = Math.min(1, 520 / Math.max(x1 - x0, y1 - y0));
    this.crop = { x: x0, y: y0, w: x1 - x0, h: y1 - y0, k, W: Math.round((x1 - x0) * k), H: Math.round((y1 - y0) * k) };
    this.cal = cal;
    const { W, H } = this.crop;
    this.mask = new Uint8Array(W * H);
    this.maskN = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const [bx, by] = apply(cal.toBoard, x0 + x / k, y0 + y / k);
      if (Math.hypot(bx, by) < 185) { this.mask[y * W + x] = 1; this.maskN++; }
    }
    this.base = null; this.prev = null; this.stillN = 0; this.darts = 0; this.lastDiff = null;
  }
  // Pixel of the crop -> board mm.
  toBoard(x, y) { const c = this.crop; return apply(this.cal.toBoard, c.x + x / c.k, c.y + y / c.k); }
  reset() { this.base = null; this.darts = 0; }

  // gray: Uint8Array of the crop (W*H), already blurred. Returns null or an event.
  push(gray) {
    const { W, H } = this.crop, M = this.mask, o = this.o;
    if (!this.base) { this.base = gray.slice(); this.prev = gray; return null; }
    // Movement between two frames, on every other pixel. The limit follows the image noise (a digital zoom in dim
    // light is grainy): typical still-frame count, kept as a slow running value.
    let moving = 0;
    for (let i = 0; i < M.length; i += 2) if (M[i] && Math.abs(gray[i] - this.prev[i]) > o.motion) moving++;
    this.prev = gray;
    this.moving = moving;
    const lim = Math.max(8, 0.0015 * this.maskN, 3 * (this.noise ?? 0));
    if (moving > lim) { this.stillN = 0; return { type: 'motion' }; }
    this.noise = this.noise == null ? moving : this.noise * 0.95 + moving * 0.05;
    this.stillN++;
    if (this.stillN < o.still) return null;
    // Still: what changed since the last still image? Small knocks of the phone shift the image a few pixels:
    // compare with the base shifted by the offset that matches best.
    const [sx, sy] = bestShift(this.base, gray, M, W, H, 3);
    const d = new Uint8Array(W * H), B = this.base, off = sy * W + sx;
    for (let y = 3; y < H - 3; y++) for (let x = 3; x < W - 3; x++) {
      const i = y * W + x;
      if (M[i] && Math.abs(gray[i] - B[i - off]) > o.diff) d[i] = 1;
    }
    const clean = open3(d, W, H);
    let m = 0; for (let i = 0; i < clean.length; i++) m += clean[i];
    if (m < o.minPx) { if (this.stillN > 20) this.base = gray.slice(); return null; } // nothing new: follow slow light changes
    if (m > o.maxPx * this.maskN) {
      // Big change (hand still in view, darts pulled out, phone moved): wait until it settles, then start afresh.
      if (this.stillN < o.bigStill) return null;
      this.base = gray.slice(); const had = this.darts; this.darts = 0;
      return { type: 'clear', had };
    }
    const tip = findTip(clean, W, H);
    this.base = gray.slice();
    if (!tip || tip.inliers < this.o.inl || tip.len > 0.75 * W) return { type: 'noise', tip, px: m }; // not one straight object: ignore
    this.darts++;
    const [bx, by] = this.toBoard(tip.x, tip.y);
    this.lastDiff = { mask: clean, tip, W, H };
    return { type: 'dart', n: this.darts, ...scoreAt(bx, by), x: bx, y: by, tipPx: tip, px: m };
  }
}

// Integer shift (dx, dy) within ±r that best maps a onto b (b[i] ~ a[i - dy*W - dx]), on a sparse grid.
function bestShift(a, b, M, W, H, r) {
  let best = [0, 0], bv = Infinity;
  for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
    let sum = 0; const off = dy * W + dx;
    for (let y = r + 2; y < H - r - 2; y += 4) for (let x = r + 2; x < W - r - 2; x += 4) {
      const i = y * W + x; if (M[i]) sum += Math.abs(b[i] - a[i - off]);
    }
    if (sum < bv) { bv = sum; best = [dx, dy]; }
  }
  return best;
}

// 3x3 erosion then dilation (removes speckle).
function open3(a, W, H) {
  const e = new Uint8Array(W * H), out = new Uint8Array(W * H);
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const i = y * W + x;
    e[i] = a[i] & a[i - 1] & a[i + 1] & a[i - W] & a[i + W] & a[i - W - 1] & a[i - W + 1] & a[i + W - 1] & a[i + W + 1];
  }
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const i = y * W + x;
    out[i] = e[i] | e[i - 1] | e[i + 1] | e[i - W] | e[i + W] | e[i - W - 1] | e[i - W + 1] | e[i + W - 1] | e[i + W + 1];
  }
  return out;
}

// Robust line through the changed pixels, then the furthest supported point down that line = the tip.
export function findTip(m, W, H) {
  let P = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (m[y * W + x]) P.push([x, y]);
  if (P.length < 10) return null;
  let w = P.map(() => 1), cx = 0, cy = 0, ax = 0, ay = 1;
  for (let it = 0; it < 5; it++) {
    let sw = 0; cx = 0; cy = 0;
    for (let i = 0; i < P.length; i++) { sw += w[i]; cx += w[i] * P[i][0]; cy += w[i] * P[i][1]; }
    cx /= sw; cy /= sw;
    let sxx = 0, sxy = 0, syy = 0;
    for (let i = 0; i < P.length; i++) { const dx = P[i][0] - cx, dy = P[i][1] - cy; sxx += w[i] * dx * dx; sxy += w[i] * dx * dy; syy += w[i] * dy * dy; }
    const th = 0.5 * Math.atan2(2 * sxy, sxx - syy);
    ax = Math.cos(th); ay = Math.sin(th);
    // Huber-like weights on distance to the line
    w = P.map(([x, y]) => { const d = Math.abs(-(x - cx) * ay + (y - cy) * ax); return d < 4 ? 1 : 4 / d; });
  }
  if (ay < 0) { ax = -ax; ay = -ay; }
  const bins = new Map();
  for (const [x, y] of P) {
    const dx = x - cx, dy = y - cy;
    if (Math.abs(-dx * ay + dy * ax) > 4) continue;
    const b = Math.floor((dx * ax + dy * ay) / 3);
    bins.set(b, (bins.get(b) || 0) + 1);
  }
  let end = 0, beg = 0;
  for (const [b, c] of bins) { if (c >= 2 && b > end) end = b; if (c >= 2 && b < beg) beg = b; }
  // Share of the changed pixels inside a 22 px band around the dart (flight included): one dart ~ 0.9+,
  // a camera knock (edges all over the board) much less.
  let inl = 0;
  for (const [x, y] of P) {
    const dx = x - cx, dy = y - cy, u = dx * ax + dy * ay;
    if (Math.abs(-dx * ay + dy * ax) < 22 && u > beg * 3 - 30 && u < end * 3 + 30) inl++;
  }
  const t = end * 3 + 3;
  return { x: cx + ax * t, y: cy + ay * t, cx, cy, ax, ay, inliers: inl / P.length, len: (end - beg) * 3 };
}

// Grey + 3x3 box blur of an RGBA crop.
export function toGray(rgba, W, H) {
  const g = new Uint8Array(W * H), o = new Uint8Array(W * H);
  for (let i = 0, j = 0; i < g.length; i++, j += 4) g[i] = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8;
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const i = y * W + x;
    o[i] = (g[i - W - 1] + g[i - W] + g[i - W + 1] + g[i - 1] + g[i] + g[i + 1] + g[i + W - 1] + g[i + W] + g[i + W + 1]) / 9;
  }
  return o;
}

// ---------- automatic fine-tuning of the calibration ("Snap") ----------
// Moves the 4 points so that the board model lands on the board colours: red/green doubles and trebles alternating,
// black/cream singles, red/green bull, dark ring outside the doubles. rgba = frame pixels (w*h*4), pts in frame px.
const SAMPLES = (() => {
  const out = []; // [x_mm, y_mm, class]  class: 'r' red, 'g' green, 'd' dark, 'l' light, 'o' outside (dark-ish)
  for (let i = 0; i < 20; i++) {
    const red = i % 2 === 0;
    for (let da = -7.5; da <= 7.51; da += 1.5) {
      const a = ((i * 18 + da) * Math.PI) / 180, sx = Math.sin(a), sy = -Math.cos(a);
      const add = (r, c) => out.push([r * sx, r * sy, c]);
      for (let r = 163; r <= 169; r++) add(r, red ? 'r' : 'g');
      for (let r = 100; r <= 106; r++) add(r, red ? 'r' : 'g');
      for (const r of [160, 161, 158, 150, 135, 120, 109, 110, 97, 98, 90, 70, 50, 30]) add(r, red ? 'd' : 'l');
      for (const r of [172, 174, 178]) add(r, 'o');
    }
  }
  for (let k = 0; k < 8; k++) { const a = (k * Math.PI) / 4; out.push([3 * Math.cos(a), 3 * Math.sin(a), 'r'], [11 * Math.cos(a), 11 * Math.sin(a), 'g']); }
  return out;
})();
function colourScore(rgba, w, h, H) {
  // Exposure-independent thresholds from the frame's own brightness at the sample points.
  let score = 0;
  for (const [bx, by, c] of SAMPLES) {
    const [x, y] = apply(H, bx, by);
    const xi = x | 0, yi = y | 0;
    if (xi < 0 || yi < 0 || xi >= w || yi >= h) continue;
    const j = (yi * w + xi) * 4, r = rgba[j], g = rgba[j + 1], b = rgba[j + 2];
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), lum = (r * 3 + g * 6 + b) / 10;
    const isRed = r - Math.max(g, b) > 30, isGreen = g - r > 15 && g >= b - 10;
    if (c === 'r') score += isRed ? 1 : 0;
    else if (c === 'g') score += isGreen ? 1 : 0;
    else if (c === 'd') score += !isRed && !isGreen && lum < 75 ? 1 : 0;
    else if (c === 'l') score += !isRed && !isGreen && lum > 95 && mx - mn < 110 ? 1 : 0;
    else score += lum < 90 || (mx - mn < 30 && lum > 150) ? 0.5 : 0; // dark surround or white number/wire
  }
  return score;
}
export function snapCalibration(rgba, w, h, pts, { minStep = 0.5, maxStep = null } = {}) {
  const P = pts.map((p) => p.slice());
  const ev = () => { const C = calibrate(P); return C ? colourScore(rgba, w, h, C.toImage) : -1; };
  let best = ev();
  const start = best;
  let step = maxStep ?? Math.max(4, Math.round(Math.min(w, h) / 60));
  for (; step >= minStep; step /= 2) {
    for (let pass = 0; pass < 6; pass++) {
      let improved = false;
      for (let i = 0; i < 4; i++) for (let k = 0; k < 2; k++) for (const d of [step, -step]) {
        P[i][k] += d;
        const s = ev();
        if (s > best) { best = s; improved = true; } else P[i][k] -= d;
      }
      // also move all 4 together (the outline as a whole)
      for (let k = 0; k < 2; k++) for (const d of [step, -step]) {
        P.forEach((p) => { p[k] += d; });
        const s = ev();
        if (s > best) { best = s; improved = true; } else P.forEach((p) => { p[k] -= d; });
      }
      if (!improved) break;
    }
  }
  return { pts: P, score: best / SAMPLES.length, before: start / SAMPLES.length };
}
