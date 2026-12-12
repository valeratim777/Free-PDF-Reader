import { describe, expect, it } from 'vitest';
import { detectSheet, moveCorner, quadSize, warpPerspective, wholeFrame, type Pixels, type Pt, type Quad } from '../src/features/scanEdges';

/** A dark table with a light sheet (corners given in pixels) and a few dark "text" dots on it. */
function photo(w: number, h: number, sheet: Pt[] | null, noise = 0): Pixels {
  const data = new Uint8ClampedArray(w * h * 4);
  const inside = (x: number, y: number) => {
    if (!sheet) return false;
    let sign = 0;
    for (let i = 0; i < 4; i++) {
      const a = sheet[i];
      const b = sheet[(i + 1) % 4];
      const s = Math.sign((b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x));
      if (s === 0) continue;
      if (sign && s !== sign) return false;
      sign = s;
    }
    return true;
  };
  let seed = 7;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = inside(x, y) ? 225 : 50;
      if (inside(x, y) && (x * 7 + y * 13) % 41 === 0) v = 90; // text-like specks
      v += (rnd() - 0.5) * noise;
      const o = (y * w + x) * 4;
      data[o] = data[o + 1] = data[o + 2] = v;
      data[o + 3] = 255;
    }
  }
  return { data, width: w, height: h };
}

const near = (a: Pt, x: number, y: number, tol = 0.04) => {
  expect(Math.abs(a.x - x)).toBeLessThan(tol);
  expect(Math.abs(a.y - y)).toBeLessThan(tol);
};

describe('detectSheet', () => {
  it('finds the four corners of a turned light sheet on a dark table', () => {
    const w = 240;
    const h = 180;
    // Sheet corners (pixels): top-left, top-right, bottom-right, bottom-left, turned a little.
    const s: Pt[] = [
      { x: 50, y: 25 },
      { x: 200, y: 40 },
      { x: 185, y: 160 },
      { x: 35, y: 140 },
    ];
    const q = detectSheet(photo(w, h, s, 12))!;
    expect(q).not.toBeNull();
    s.forEach((p, i) => near(q[i], p.x / w, p.y / h));
  });

  it('returns null (whole frame) when there is no sheet, without throwing', () => {
    expect(detectSheet(photo(160, 120, null, 10))).toBeNull();
    expect(detectSheet({ data: new Uint8ClampedArray(4), width: 1, height: 1 })).toBeNull();
    // Flat grey picture.
    const flat = photo(100, 100, null, 0);
    flat.data.fill(128);
    expect(detectSheet(flat)).toBeNull();
  });

  it('gives up on a tiny light patch', () => {
    const s: Pt[] = [
      { x: 90, y: 60 },
      { x: 120, y: 60 },
      { x: 120, y: 80 },
      { x: 90, y: 80 },
    ];
    expect(detectSheet(photo(240, 180, s, 6))).toBeNull();
  });
});

describe('warpPerspective', () => {
  it('flattens the sheet: a corner of the sheet lands on the corner of the output', () => {
    const w = 240;
    const h = 180;
    const s: Pt[] = [
      { x: 50, y: 25 },
      { x: 200, y: 40 },
      { x: 185, y: 160 },
      { x: 35, y: 140 },
    ];
    const p = photo(w, h, s, 0);
    const quad = s.map((c) => ({ x: c.x / w, y: c.y / h })) as Quad;
    const size = quadSize(quad, w, h);
    expect(size.w).toBeGreaterThan(130);
    expect(size.h).toBeGreaterThan(100);
    const out = warpPerspective(p, quad, size.w, size.h);
    // All four output corners are paper (light), none is table (dark).
    for (const [x, y] of [
      [3, 3],
      [size.w - 4, 3],
      [size.w - 4, size.h - 4],
      [3, size.h - 4],
    ]) expect(out.data[(y * size.w + x) * 4]).toBeGreaterThan(150);
  });

  it('keeps the whole frame as is', () => {
    const p = photo(40, 30, null, 0);
    const out = warpPerspective(p, wholeFrame(), 40, 30);
    expect(out.data[0]).toBe(p.data[0]);
  });
});

describe('moveCorner', () => {
  it('moves a corner inside the picture and refuses a move that folds the shape', () => {
    const q = wholeFrame();
    expect(moveCorner(q, 0, { x: 0.2, y: 0.1 })[0]).toEqual({ x: 0.2, y: 0.1 });
    expect(moveCorner(q, 0, { x: -5, y: 0.1 })[0].x).toBe(0);
    // Dragging the top-left corner far past the bottom-right one folds the quad: unchanged.
    expect(moveCorner(q, 0, { x: 2, y: 2 })).toBe(q);
  });
});
