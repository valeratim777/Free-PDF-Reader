// Page-crop geometry shared by the exporter, the page sizes shown on screen and the crop tool.
import type { CropInsets } from '../model';

export type Box = [number, number, number, number];

export const MAX_CROP = 0.9;

/** Insets clamped so that at least 10 % of the page is left in each direction. */
export function clampInsets(c: CropInsets): CropInsets {
  const k = (v: number) => (Number.isFinite(v) ? Math.min(MAX_CROP, Math.max(0, v)) : 0);
  let { l, t, r, b } = { l: k(c.l), t: k(c.t), r: k(c.r), b: k(c.b) };
  if (l + r > MAX_CROP) {
    const s = MAX_CROP / (l + r);
    l *= s;
    r *= s;
  }
  if (t + b > MAX_CROP) {
    const s = MAX_CROP / (t + b);
    t *= s;
    b *= s;
  }
  return { l, t, r, b };
}

export function isEmptyCrop(c: CropInsets | undefined): boolean {
  return !c || (c.l <= 0.0005 && c.t <= 0.0005 && c.r <= 0.0005 && c.b <= 0.0005);
}

/**
 * The page's box after cutting `crop` (margins of the visual page, i.e. as the reader
 * sees it with `rotation` clockwise) from `view` (the unrotated box, y up, as pdf.js
 * reports it). Returned in the same coordinates, ready for /CropBox.
 */
export function croppedBox(view: Box, rotation: number, crop: CropInsets): Box {
  const c = clampInsets(crop);
  const turn = (((Math.round(rotation / 90) * 90) % 360) + 360) % 360;
  // Visual edge → page edge (left/top/right/bottom of the unrotated page).
  let left: number, top: number, right: number, bottom: number;
  if (turn === 90) [left, top, right, bottom] = [c.t, c.r, c.b, c.l];
  else if (turn === 180) [left, top, right, bottom] = [c.r, c.b, c.l, c.t];
  else if (turn === 270) [left, top, right, bottom] = [c.b, c.l, c.t, c.r];
  else [left, top, right, bottom] = [c.l, c.t, c.r, c.b];
  const x1 = Math.min(view[0], view[2]);
  const x2 = Math.max(view[0], view[2]);
  const y1 = Math.min(view[1], view[3]);
  const y2 = Math.max(view[1], view[3]);
  const w = x2 - x1;
  const h = y2 - y1;
  return [x1 + w * left, y1 + h * bottom, x2 - w * right, y2 - h * top];
}
