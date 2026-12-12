// Page-crop geometry shared by the exporter, the page sizes shown on screen and the crop tool.
import type { CropInsets, DocPage } from '../model';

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
  const c = pageEdges(clampInsets(crop), rotation);
  const { l: left, t: top, r: right, b: bottom } = c;
  const x1 = Math.min(view[0], view[2]);
  const x2 = Math.max(view[0], view[2]);
  const y1 = Math.min(view[1], view[3]);
  const y2 = Math.max(view[1], view[3]);
  const w = x2 - x1;
  const h = y2 - y1;
  return [x1 + w * left, y1 + h * bottom, x2 - w * right, y2 - h * top];
}

/** Quarter turn (0, 90, 180, 270) of any angle. */
function quarter(rotation: number): number {
  return (((Math.round(rotation / 90) * 90) % 360) + 360) % 360;
}

/** Visual margins → margins of the unrotated page (l/t/r/b of the page as stored). */
export function pageEdges(c: CropInsets, rotation: number): CropInsets {
  const turn = quarter(rotation);
  if (turn === 90) return { l: c.t, t: c.r, r: c.b, b: c.l };
  if (turn === 180) return { l: c.r, t: c.b, r: c.l, b: c.t };
  if (turn === 270) return { l: c.b, t: c.l, r: c.t, b: c.r };
  return { ...c };
}

/**
 * The same cut, seen on the page before the user turned it by `turn` degrees:
 * margins of a page shown upright with its own rotation only.
 */
export function unturnInsets(c: CropInsets, turn: number): CropInsets {
  return pageEdges(c, turn);
}

/** Keep the same physical CropBox when rotating an already cropped page. */
export function rotatePage(page: DocPage, delta: number): DocPage {
  const rot = quarter(page.rot + delta) as DocPage['rot'];
  return page.crop ? { ...page, rot, crop: pageEdges(page.crop, -delta) } : { ...page, rot };
}
