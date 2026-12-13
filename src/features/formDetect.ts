// Fields are detected in rendered page coordinates (origin at the top left).
// Only the approved text marks are mapped back to PDF points and saved.
import { OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { normRect, normTurn } from '../geometry';
import { uid, type TextAnn } from '../model';
import { store } from '../store';

export interface Area {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface Printed extends Area {
  text: string;
}
export interface Candidate extends Area {
  check: boolean;
  label: string;
}
interface Ops {
  fnArray: ArrayLike<number>;
  argsArray: ArrayLike<unknown>;
}

export function labelFor(box: Area, words: Printed[]): string {
  let nearest = '';
  let distance = Infinity;
  for (const word of words) {
    const gap = box.x - word.x - word.w;
    const dy = Math.abs(word.y + word.h / 2 - box.y - box.h / 2);
    const above = box.y - word.y - word.h;
    const leftScore = gap >= -4 && gap <= 180 && dy <= Math.max(box.h, word.h) ? gap + dy : Infinity;
    const topScore =
      above >= -5 && above < 45 && word.x >= box.x - 12 && word.x < box.x + box.w
        ? 65 + Math.abs(word.x - box.x) + above
        : Infinity;
    const score = Math.min(leftScore, topScore);
    if (score < distance && word.text.trim()) {
      nearest = word.text.trim();
      distance = score;
    }
  }
  return nearest;
}

// PDF.js 6 emits constructPath [paintOp, paths, bounds] in the current transform.
// Treat only straight, stroked rules and rectangular frames as candidates.
export function vectorBoxes(ops: Ops, point: (x: number, y: number) => number[]): Area[] {
  let m = [1, 0, 0, 1, 0, 0];
  const stack: number[][] = [];
  const boxes: Area[] = [];
  for (let i = 0; i < ops.fnArray.length && boxes.length < 500; i++) {
    const op = ops.fnArray[i];
    if (op === OPS.save) stack.push(m);
    if (op === OPS.restore) m = stack.pop() ?? m;
    if (op === OPS.transform) {
      const [a, b, c, d, e, f] = m;
      const [u, v, w, x, y, z] = ops.argsArray[i] as number[];
      m = [a * u + c * v, b * u + d * v, a * w + c * x, b * w + d * x, a * y + c * z + e, b * y + d * z + f];
    }
    if (op !== OPS.constructPath) continue;
    const [paint, , bounds] = ops.argsArray[i] as [number, unknown, number[]];
    if (!bounds || paint < OPS.stroke || paint > OPS.closeEOFillStroke) continue;
    const [a, b, c, d, e, f] = m;
    const map = (x: number, y: number) => point(a * x + c * y + e, b * x + d * y + f);
    const [x, y] = map(bounds[0], bounds[1]);
    const [r, t] = map(bounds[2], bounds[3]);
    boxes.push({ x: Math.min(x, r), y: Math.min(y, t), w: Math.abs(x - r), h: Math.abs(y - t) });
  }
  return boxes;
}

/** Find horizontal runs, grouping thick strokes. Join only pairs with two vertical sides. */
export function detectFields(image: ImageData, paths: Area[] = [], text: Printed[] = []): Candidate[] {
  const { width: W, height: H, data } = image;
  const dark = (x: number, y: number) => {
    const i = (Math.round(y) * W + Math.round(x)) * 4;
    return data[i] + data[i + 1] + data[i + 2] < 570;
  };
  const rules: Area[] = [];
  const min = Math.max(8, W * 0.018);
  for (let y = 0; y < H && rules.length < 1500; y++) {
    for (let x = 0; x < W; x++) {
      if (!dark(x, y)) continue;
      const start = x;
      while (x < W && dark(x, y)) x++;
      if (x - start < min) continue;
      const prev = rules.findLast((r) => y - r.y - r.h <= 1 && Math.abs(start - r.x) <= 2 && Math.abs(x - start - r.w) <= 3);
      if (prev) prev.h = y - prev.y + 1;
      else rules.push({ x: start, w: x - start, y, h: 1 });
    }
  }
  const edge = (x: number, y: number, h: number) => {
    let n = 0;
    for (let i = 0; i < h; i++) if (dark(x, y + i) || dark(x + 1, y + i) || dark(x - 1, y + i)) n++;
    return n >= h * 0.75;
  };
  const merged = new Set<Area>();
  const frames: Area[] = [];
  for (let i = 0; i < rules.length; i++) {
    const a = rules[i];
    for (let j = i + 1; j < rules.length; j++) {
      const b = rules[j];
      const h = b.y - a.y;
      if (h > W * 0.09) break;
      if (h < min || Math.abs(a.x - b.x) > 3 || Math.abs(a.w - b.w) > 4) continue;
      if (edge(a.x, a.y, h) && edge(a.x + a.w - 1, a.y, h)) {
        frames.push({ ...a, h });
        merged.add(a);
        merged.add(b);
        break;
      }
    }
  }
  const fields: Candidate[] = [];
  for (const box of [...frames, ...paths, ...rules.filter((r) => !merged.has(r))]) {
    const { x, y, w, h } = box;
    if (x < 0 || y < 0 || x + w > W || y + h > H || w > 0.86 * W || w < min) continue;
    const line = h <= Math.max(3, W * 0.005);
    const check = !line && h >= min && h <= 0.055 * W && w / h > 0.73 && w / h < 1.34;
    if (!check && (w < 0.085 * W || (!line && (h < min || h > W * 0.09 || w / h < 2)))) continue;
    const height = line ? Math.min(y, W * 0.033) : h;
    if (height < min) continue;
    const top = line ? y - height : y;
    if (
      fields.some(
        (b) =>
          Math.abs(x - b.x) < 6 &&
          Math.abs(w - b.w) < 8 &&
          (Math.abs(b.y - top) < 6 || (line && (Math.abs(b.y - y) < 5 || Math.abs(b.y + b.h - y) < 5)))
      )
    )
      continue;
    // Exclude filled areas and printed text lines.
    const inset = Math.min(5, height * 0.28);
    let ink = 0;
    for (let yy = Math.ceil(top + inset); yy < top + height - inset; yy++)
      for (let xx = Math.ceil(x + inset); xx < x + w - inset; xx++) if (dark(xx, yy)) ink++;
    if (ink > 0.014 * w * height) continue;
    const field = { x, y: top, w, h: height, check, label: '' };
    field.label = labelFor(field, text);
    fields.push(field);
    if (fields.length === 100) break;
  }
  return fields.sort((a, b) => (Math.abs(a.y - b.y) < min / 2 ? a.x - b.x : a.y - b.y));
}

interface View {
  rotation: number;
  convertToPdfPoint(x: number, y: number): number[];
}

export function fieldMark(pageId: string, area: Area, viewport: View, value: string, unitWidth: number): TextAnn {
  const [x, y] = viewport.convertToPdfPoint(area.x + 1, area.y + 1);
  const [r, b] = viewport.convertToPdfPoint(area.x + area.w - 1, area.y + area.h - 1);
  const rot = normTurn(viewport.rotation);
  const [w, h] = rot % 180 ? [Math.abs(y - b), Math.abs(x - r)] : [Math.abs(x - r), Math.abs(y - b)];
  return {
    id: uid('field'),
    type: 'text',
    pageId,
    created: Date.now(),
    opacity: 1,
    color: '#193c87',
    rect: normRect(x, y, r, b),
    rot,
    text: value,
    font: 'sans',
    size: Math.min(16, h * 0.76, w / Math.max(1, unitWidth)),
    pad: 0,
    bold: false,
    bg: null,
  };
}

export function applyMarks(pageId: string, marks: TextAnn[]): void {
  if (!marks.length || !store.state.pages.some((p) => p.id === pageId)) return;
  store.commit('anns', (state) => state.anns.push(...marks), [pageId]);
}
