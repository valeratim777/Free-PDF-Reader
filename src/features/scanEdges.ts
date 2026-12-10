// Finds the sheet of paper in a photo and flattens its perspective. No OpenCV: the photo
// is shrunk, turned to grey, the light sheet is separated from its darker surroundings
// (Otsu threshold), the biggest connected light area is taken, and its four corners are
// its extreme points along the two diagonals. A Sobel edge check along the found border
// tells a real sheet from a patch of light. Corners are given as fractions (0..1) of the photo.

export interface Pt {
  x: number;
  y: number;
}
/** Corners in the order top-left, top-right, bottom-right, bottom-left. */
export type Quad = [Pt, Pt, Pt, Pt];
export interface Pixels {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/** Longest side the detector works at. */
export const DETECT_SIDE = 240;
const MIN_AREA = 0.2;

export function wholeFrame(): Quad {
  return [
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 1, y: 1 },
    { x: 0, y: 1 },
  ];
}

function gray(img: Pixels): Float32Array {
  const g = new Float32Array(img.width * img.height);
  for (let i = 0; i < g.length; i++) g[i] = 0.299 * img.data[i * 4] + 0.587 * img.data[i * 4 + 1] + 0.114 * img.data[i * 4 + 2];
  return g;
}

function blur3(src: Float32Array, w: number, h: number): Float32Array {
  const out = new Float32Array(src.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0;
      let n = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx >= 0 && xx < w) {
            s += src[yy * w + xx];
            n++;
          }
        }
      }
      out[y * w + x] = s / n;
    }
  }
  return out;
}

/** Otsu's threshold and how well it separates the two groups (0..1). */
export function otsu(g: Float32Array): { level: number; separation: number } {
  const hist = new Float64Array(256);
  for (const v of g) hist[Math.max(0, Math.min(255, Math.round(v)))]++;
  const total = g.length;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let wb = 0;
  let sb = 0;
  let best = 0;
  let level = 128;
  for (let i = 0; i < 256; i++) {
    wb += hist[i];
    if (!wb) continue;
    const wf = total - wb;
    if (!wf) break;
    sb += i * hist[i];
    const mb = sb / wb;
    const mf = (sum - sb) / wf;
    const between = wb * wf * (mb - mf) * (mb - mf);
    if (between > best) {
      best = between;
      level = i;
    }
  }
  const mean = sum / total;
  let varTotal = 0;
  for (let i = 0; i < 256; i++) varTotal += hist[i] * (i - mean) * (i - mean);
  // Between-class variance over total variance (both per pixel): 1 = perfectly two-toned.
  return { level, separation: varTotal > 0 ? best / total / (varTotal / total) / total : 0 };
}

/** Mean Sobel gradient magnitude. */
function sobel(g: Float32Array, w: number, h: number): Float32Array {
  const m = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const gx = -g[i - w - 1] - 2 * g[i - 1] - g[i + w - 1] + g[i - w + 1] + 2 * g[i + 1] + g[i + w + 1];
      const gy = -g[i - w - 1] - 2 * g[i - w] - g[i - w + 1] + g[i + w - 1] + 2 * g[i + w] + g[i + w + 1];
      m[i] = Math.hypot(gx, gy);
    }
  }
  return m;
}

/** Largest 4-connected area of `mask`; returns its pixel indexes. */
function biggestArea(mask: Uint8Array, w: number, h: number): number[] {
  const seen = new Uint8Array(mask.length);
  let best: number[] = [];
  const stack: number[] = [];
  for (let s = 0; s < mask.length; s++) {
    if (!mask[s] || seen[s]) continue;
    const area: number[] = [];
    stack.push(s);
    seen[s] = 1;
    while (stack.length) {
      const i = stack.pop()!;
      area.push(i);
      const x = i % w;
      const y = (i - x) / w;
      if (x > 0 && mask[i - 1] && !seen[i - 1]) (seen[i - 1] = 1), stack.push(i - 1);
      if (x < w - 1 && mask[i + 1] && !seen[i + 1]) (seen[i + 1] = 1), stack.push(i + 1);
      if (y > 0 && mask[i - w] && !seen[i - w]) (seen[i - w] = 1), stack.push(i - w);
      if (y < h - 1 && mask[i + w] && !seen[i + w]) (seen[i + w] = 1), stack.push(i + w);
    }
    if (area.length > best.length) best = area;
  }
  return best;
}

function polygonArea(q: Quad): number {
  let a = 0;
  for (let i = 0; i < 4; i++) {
    const p = q[i];
    const n = q[(i + 1) % 4];
    a += p.x * n.y - n.x * p.y;
  }
  return Math.abs(a) / 2;
}

function isConvex(q: Quad): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i];
    const b = q[(i + 1) % 4];
    const c = q[(i + 2) % 4];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(cross) < 1e-9) return false;
    const s = Math.sign(cross);
    if (sign && s !== sign) return false;
    sign = s;
  }
  return true;
}

/**
 * The sheet's four corners in `img`, or null when there is no clear sheet (then the whole
 * photo should be used). Works on any size; shrink big photos first (see `shrinkTo`).
 */
export function detectSheet(img: Pixels): Quad | null {
  const { width: w, height: h } = img;
  if (w < 16 || h < 16) return null;
  const g = blur3(gray(img), w, h);
  const { level, separation } = otsu(g);
  if (separation < 0.45) return null; // flat or noisy picture: no sheet to separate
  // The sheet is the lighter side. A border that is mostly light means the sheet is the dark side: give up.
  const mask = new Uint8Array(w * h);
  let lightBorder = 0;
  let border = 0;
  for (let i = 0; i < mask.length; i++) {
    mask[i] = g[i] > level ? 1 : 0;
    const x = i % w;
    const y = (i - x) / w;
    if (x === 0 || y === 0 || x === w - 1 || y === h - 1) {
      border++;
      lightBorder += mask[i];
    }
  }
  if (lightBorder / border > 0.6) return null;
  const area = biggestArea(mask, w, h);
  if (area.length < MIN_AREA * w * h) return null;
  // Extreme points along the diagonals.
  let tl = Infinity;
  let br = -Infinity;
  let tr = -Infinity;
  let bl = Infinity;
  const q: Quad = [
    { x: 0, y: 0 },
    { x: 0, y: 0 },
    { x: 0, y: 0 },
    { x: 0, y: 0 },
  ];
  for (const i of area) {
    const x = i % w;
    const y = (i - x) / w;
    if (x + y < tl) ((tl = x + y), (q[0] = { x, y }));
    if (x - y > tr) ((tr = x - y), (q[1] = { x, y }));
    if (x + y > br) ((br = x + y), (q[2] = { x, y }));
    if (x - y < bl) ((bl = x - y), (q[3] = { x, y }));
  }
  // Pixel centers → fractions of the picture.
  const out = q.map((p) => ({ x: (p.x + 0.5) / w, y: (p.y + 0.5) / h })) as Quad;
  if (!isConvex(out) || polygonArea(out) < MIN_AREA * 0.8) return null;
  // The border must be a real edge: compare with the mean gradient of the whole picture.
  const grad = sobel(g, w, h);
  let gm = 0;
  for (const v of grad) gm += v;
  gm /= grad.length;
  let on = 0;
  let n = 0;
  for (let e = 0; e < 4; e++) {
    const a = q[e];
    const b = q[(e + 1) % 4];
    const steps = Math.max(8, Math.round(Math.hypot(b.x - a.x, b.y - a.y)));
    for (let s = 1; s < steps; s++) {
      const x = Math.round(a.x + ((b.x - a.x) * s) / steps);
      const y = Math.round(a.y + ((b.y - a.y) * s) / steps);
      let m = 0;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) m = Math.max(m, grad[Math.min(h - 1, Math.max(0, y + dy)) * w + Math.min(w - 1, Math.max(0, x + dx))]);
      on += m;
      n++;
    }
  }
  if (!n || on / n < gm * 1.5) return null;
  // A sheet that fills the picture already needs no cut.
  const full = polygonArea(out) > 0.97;
  return full ? null : out;
}

/** Output size (pixels) of the flattened sheet for corners `q` in a `w`×`h` picture. */
export function quadSize(q: Quad, w: number, h: number): { w: number; h: number } {
  const d = (a: Pt, b: Pt) => Math.hypot((a.x - b.x) * w, (a.y - b.y) * h);
  return { w: Math.max(1, Math.round((d(q[0], q[1]) + d(q[3], q[2])) / 2)), h: Math.max(1, Math.round((d(q[0], q[3]) + d(q[1], q[2])) / 2)) };
}

/** Solves for the 3×3 homography taking the unit square to the quad `q` (pixels). */
function squareToQuad(q: [number, number][]): number[] {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q;
  const dx1 = x1 - x2;
  const dx2 = x3 - x2;
  const dx3 = x0 - x1 + x2 - x3;
  const dy1 = y1 - y2;
  const dy2 = y3 - y2;
  const dy3 = y0 - y1 + y2 - y3;
  const det = dx1 * dy2 - dx2 * dy1;
  const gg = det ? (dx3 * dy2 - dx2 * dy3) / det : 0;
  const hh = det ? (dx1 * dy3 - dx3 * dy1) / det : 0;
  return [x1 - x0 + gg * x1, x3 - x0 + hh * x3, x0, y1 - y0 + gg * y1, y3 - y0 + hh * y3, y0, gg, hh, 1];
}

/**
 * Cuts the quad (fractions of `src`) out of `src` and stretches it to `outW`×`outH`
 * pixels, undoing the perspective. Bilinear sampling.
 */
export function warpPerspective(src: Pixels, quad: Quad, outW: number, outH: number): Pixels {
  const m = squareToQuad(quad.map((p) => [p.x * src.width, p.y * src.height]));
  const out = new Uint8ClampedArray(outW * outH * 4);
  const { width: W, height: H, data } = src;
  for (let y = 0; y < outH; y++) {
    const v = (y + 0.5) / outH;
    for (let x = 0; x < outW; x++) {
      const u = (x + 0.5) / outW;
      const den = m[6] * u + m[7] * v + m[8];
      const sx = (m[0] * u + m[1] * v + m[2]) / den - 0.5;
      const sy = (m[3] * u + m[4] * v + m[5]) / den - 0.5;
      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const fx = sx - x0;
      const fy = sy - y0;
      const o = (y * outW + x) * 4;
      for (let c = 0; c < 4; c++) {
        const px = (xx: number, yy: number) => data[(Math.min(H - 1, Math.max(0, yy)) * W + Math.min(W - 1, Math.max(0, xx))) * 4 + c];
        const top = px(x0, y0) * (1 - fx) + px(x0 + 1, y0) * fx;
        const bot = px(x0, y0 + 1) * (1 - fx) + px(x0 + 1, y0 + 1) * fx;
        out[o + c] = top * (1 - fy) + bot * fy;
      }
    }
  }
  return { data: out, width: outW, height: outH };
}

/** Moves one corner, keeping it inside the picture and the quad convex-ish (never crossing). */
export function moveCorner(q: Quad, i: number, p: Pt): Quad {
  const c = (v: number) => Math.min(1, Math.max(0, v));
  const next = q.map((x) => ({ ...x })) as Quad;
  next[i] = { x: c(p.x), y: c(p.y) };
  return isConvex(next) ? next : q;
}
