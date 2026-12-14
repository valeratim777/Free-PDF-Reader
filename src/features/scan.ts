// "Scan document": photos of paper pages taken with the phone's camera become a PDF.
// Each photo can be turned or removed, and a filter makes the paper white and the
// text crisp ("Document"), just grey, or keeps the colors brighter.
import { Camera, Crop, ImagePlus, RotateCw, Trash2 } from 'lucide';
import { busy, dialog, h, icon, pickFiles, toast } from '../ui/dom';
import { imageToAsset } from './documents';
import type { Asset } from '../model';
import { t } from '../i18n';
import { DETECT_SIDE, detectSheet, moveCorner, quadSize, warpPerspective, wholeFrame, type Quad } from './scanEdges';

type Filter = 'document' | 'gray' | 'color' | 'original';
type Picture = Omit<Asset, 'id' | 'url'>;

interface Shot {
  pic: Picture;
  /** Extra clockwise quarter turns. */
  turns: number;
  url: string;
  /** Corners of the sheet (fractions of the photo); null = use the whole photo. */
  quad: Quad | null;
}

/** Longest side of a scanned page (about 250 dpi on A4). */
const PAGE_SIDE = 2400;

async function toShots(files: File[]): Promise<Shot[]> {
  const out: Shot[] = [];
  for (const f of files) {
    try {
      const pic = await imageToAsset(f);
      out.push({ pic, turns: 0, quad: await findSheet(pic), url: URL.createObjectURL(new Blob([pic.bytes.slice()], { type: pic.mime })) });
    } catch (e) {
      toast(String((e as Error).message), 'error');
    }
  }
  return out;
}

/** Looks for the sheet of paper in a photo; null (whole photo) when none is found or anything goes wrong. */
async function findSheet(pic: Picture): Promise<Quad | null> {
  try {
    const bmp = await createImageBitmap(new Blob([pic.bytes.slice()], { type: pic.mime }));
    const k = Math.min(1, DETECT_SIDE / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(bmp.width * k));
    c.height = Math.max(1, Math.round(bmp.height * k));
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close();
    const q = detectSheet(ctx.getImageData(0, 0, c.width, c.height));
    c.width = 0;
    return q;
  } catch {
    return null;
  }
}

/** Dialog with the photo and four corners to drag; returns the new corners (null = whole photo) or undefined when cancelled. */
async function editEdges(s: Shot): Promise<Quad | null | undefined> {
  let quad: Quad = s.quad ?? wholeFrame();
  let whole = !s.quad;
  const stage = h('div.crop-stage', { style: 'position:relative' });
  const img = h('img', { src: s.url, alt: '', style: 'display:block;width:100%;height:100%;object-fit:fill' });
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'scan-edges');
  svg.setAttribute('viewBox', '0 0 100 100');
  svg.setAttribute('preserveAspectRatio', 'none');
  const poly = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
  poly.setAttribute('fill', 'rgba(37,99,235,0.15)');
  poly.setAttribute('stroke', '#2563eb');
  poly.setAttribute('stroke-width', '0.8');
  poly.setAttribute('vector-effect', 'non-scaling-stroke');
  svg.append(poly);
  const dots = [0, 1, 2, 3].map((i) => h('div.scan-corner', { role: 'slider', 'aria-label': `${t('scanCorner')} ${i + 1}`, 'data-i': String(i) }));
  stage.append(img, svg, ...dots);
  const bmpInfo = { w: s.pic.width, h: s.pic.height };
  stage.style.aspectRatio = `${bmpInfo.w} / ${bmpInfo.h}`;
  const draw = () => {
    poly.setAttribute('points', quad.map((p) => `${p.x * 100},${p.y * 100}`).join(' '));
    dots.forEach((d, i) => {
      d.style.left = `${quad[i].x * 100}%`;
      d.style.top = `${quad[i].y * 100}%`;
    });
    wholeBtn.classList.toggle('active', whole);
  };
  stage.addEventListener('pointerdown', (e) => {
    const d = (e.target as HTMLElement).closest<HTMLElement>('.scan-corner');
    if (!d) return;
    e.preventDefault();
    const i = Number(d.dataset.i);
    const r = stage.getBoundingClientRect();
    const move = (ev: PointerEvent) => {
      quad = moveCorner(quad, i, { x: (ev.clientX - r.left) / r.width, y: (ev.clientY - r.top) / r.height });
      whole = false;
      draw();
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  });
  const wholeBtn = h(
    'button.btn',
    {
      type: 'button',
      onclick: () => {
        quad = wholeFrame();
        whole = true;
        draw();
      },
    },
    t('scanWholeFrame'),
  );
  const findBtn = h(
    'button.btn',
    {
      type: 'button',
      onclick: async () => {
        const q = await findSheet(s.pic);
        quad = q ?? wholeFrame();
        whole = !q;
        toast(q ? t('scanEdgesAuto') : t('scanEdgesNone'), q ? 'success' : 'info');
        draw();
      },
    },
    t('scanFitEdges'),
  );
  draw();
  const ok = await dialog<boolean>({
    title: t('scanTitle'),
    wide: true,
    body: h('div.crop-body', {}, h('p.hint', {}, t('scanEdgesAuto')), stage, h('div.row', {}, wholeBtn, findBtn)),
    dismissValue: false,
    actions: [
      { label: t('cancel'), value: false },
      { label: t('ok'), value: true, primary: true },
    ],
  });
  if (!ok) return undefined;
  return whole ? null : quad;
}

/** Asks for photos and returns the finished PDF, or null when cancelled. */
export async function scanDocument(fromPictures = false): Promise<{ bytes: Uint8Array; recognize: boolean } | null> {
  if (fromPictures) {
    // Preserve screenshot pixels, dark backgrounds and layout. The camera
    // pipeline can otherwise detect a sheet edge inside a screenshot.
    const files = await pickFiles('image/*', true);
    if (!files.length) return null;
    busy(true, t('scanWorking'));
    try {
      const images: Picture[] = [];
      for (const file of files) images.push(await imageToAsset(file));
      const { imagesToPdf } = await import('../export/exporter');
      return { bytes: await imagesToPdf(images), recognize: true };
    } finally {
      busy(false);
    }
  }
  const shots = await toShots(await pickFiles('image/*', false, true));
  if (!shots.length) return null;
  let filter: Filter = 'document';
  const recognize = h('input', { type: 'checkbox' });
  const grid = h('div.scan-grid');
  const render = () => {
    grid.replaceChildren(
      ...shots.map((s, i) =>
        h(
          'div.scan-item',
          {},
          h('img', { src: s.url, alt: `${t('page')} ${i + 1}`, style: `transform: rotate(${s.turns * 90}deg)` }),
          h('span.scan-num', {}, String(i + 1)),
          h(
            'div.scan-tools',
            {},
            h(
              'button.icon-btn',
              {
                type: 'button',
                title: t('scanFitEdges'),
                'aria-label': t('scanFitEdges'),
                class: s.quad ? 'active' : '',
                onclick: async () => {
                  const q = await editEdges(s);
                  if (q !== undefined) {
                    s.quad = q;
                    render();
                  }
                },
              },
              icon(Crop, 16),
            ),
            h(
              'button.icon-btn',
              { type: 'button', title: t('rotate'), 'aria-label': t('rotate'), onclick: () => ((s.turns = (s.turns + 1) % 4), render()) },
              icon(RotateCw, 16),
            ),
            h(
              'button.icon-btn',
              {
                type: 'button',
                title: t('delete'),
                'aria-label': t('delete'),
                onclick: () => {
                  URL.revokeObjectURL(s.url);
                  shots.splice(i, 1);
                  render();
                },
              },
              icon(Trash2, 16),
            ),
          ),
        ),
      ),
    );
  };
  const add = async (camera: boolean) => {
    const more = await toShots(await pickFiles('image/*', !camera, camera));
    shots.push(...more);
    render();
  };
  const filters = h('div.seg', { role: 'radiogroup', 'aria-label': t('scanFilter') });
  const renderFilters = () =>
    filters.replaceChildren(
      ...(['document', 'gray', 'color', 'original'] as Filter[]).map((f) =>
        h(
          'button',
          {
            type: 'button',
            role: 'radio',
            'aria-checked': String(f === filter),
            class: f === filter ? 'active' : '',
            onclick: () => ((filter = f), renderFilters()),
          },
          t(f === 'document' ? 'scanDocumentFilter' : f === 'gray' ? 'scanGray' : f === 'color' ? 'scanColor' : 'scanOriginal'),
        ),
      ),
    );
  renderFilters();
  render();
  const ok = await dialog<boolean>({
    title: t('scanTitle'),
    wide: true,
    body: h(
      'div',
      {},
      grid,
      h(
        'div.row.scan-add',
        {},
        h('button.btn', { type: 'button', onclick: () => void add(true) }, icon(Camera, 18), t('scanMore')),
        h('button.btn', { type: 'button', onclick: () => void add(false) }, icon(ImagePlus, 18), t('scanFromGallery')),
      ),
      h('div.field', {}, h('span', {}, t('scanFilter')), filters),
      h('label.ocr-enhance', {}, recognize, t('ocrScanAfter')),
    ),
    dismissValue: false,
    actions: [
      { label: t('cancel'), value: false },
      { label: t('scanCreate'), value: () => (shots.length ? true : undefined), primary: true },
    ],
  });
  try {
    if (!ok || !shots.length) return null;
    busy(true, t('scanWorking'));
    const pages: (Picture & { pt: { w: number; h: number } })[] = [];
    for (const s of shots) pages.push(await finishPage(s, filter));
    const { imagesToPdf } = await import('../export/exporter');
    return { bytes: await imagesToPdf(pages, 'a4'), recognize: recognize.checked };
  } finally {
    busy(false);
    for (const s of shots) URL.revokeObjectURL(s.url);
  }
}

/** Cuts the sheet out of the photo and undoes the perspective. */
async function flatten(bmp: ImageBitmap, quad: Quad): Promise<ImageBitmap> {
  const k = Math.min(1, PAGE_SIDE / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k);
  c.height = Math.round(bmp.height * k);
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  const size = quadSize(quad, c.width, c.height);
  const src = ctx.getImageData(0, 0, c.width, c.height);
  const out = warpPerspective(src, quad, size.w, size.h);
  const oc = document.createElement('canvas');
  oc.width = out.width;
  oc.height = out.height;
  oc.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(out.data), out.width, out.height), 0, 0);
  const res = await createImageBitmap(oc);
  oc.width = 0;
  c.width = 0;
  return res;
}

/** Turns, scales and cleans up one photo, returning it as a JPEG. */
async function finishPage(s: Shot, filter: Filter): Promise<Picture & { pt: { w: number; h: number } }> {
  let bmp: ImageBitmap = await createImageBitmap(new Blob([s.pic.bytes.slice()], { type: s.pic.mime }));
  if (s.quad) bmp = await flatten(bmp, s.quad);
  const k = Math.min(1, PAGE_SIDE / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * k);
  const hh = Math.round(bmp.height * k);
  const side = s.turns % 2 === 1;
  const c = document.createElement('canvas');
  c.width = side ? hh : w;
  c.height = side ? w : hh;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate((s.turns * Math.PI) / 2);
  ctx.drawImage(bmp, -w / 2, -hh / 2, w, hh);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  bmp.close();
  if (filter !== 'original') {
    const img = ctx.getImageData(0, 0, c.width, c.height);
    cleanUp(img, filter);
    ctx.putImageData(img, 0, 0);
  }
  const blob = await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('encode failed'))), 'image/jpeg', 0.85));
  // Page size larger than A4, so the photo is scaled to fill the A4 page (minus a small margin).
  const pt = 1000 / Math.max(c.width, c.height);
  const out = {
    mime: 'image/jpeg' as const,
    bytes: new Uint8Array(await blob.arrayBuffer()),
    width: c.width,
    height: c.height,
    pt: { w: c.width * pt, h: c.height * pt },
  };
  c.width = 0;
  return out;
}

/**
 * Evens out the lighting: the brightness of the paper around each point is estimated
 * (a blurred map of the brightest nearby pixels) and every pixel is divided by it, so
 * shadows and yellowish light turn into white paper. Then the contrast is raised.
 */
export function cleanUp(img: ImageData, filter: Exclude<Filter, 'original'>): void {
  const { width: W, height: H, data } = img;
  const bg = paperMap(img);
  const step = 16;
  const bw = Math.ceil(W / step);
  const bh = Math.ceil(H / step);
  for (let y = 0; y < H; y++) {
    // Bilinear sample of the coarse map.
    const fy = Math.min(bh - 1, Math.max(0, y / step - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(bh - 1, y0 + 1);
    const ty = fy - y0;
    for (let x = 0; x < W; x++) {
      const fx = Math.min(bw - 1, Math.max(0, x / step - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(bw - 1, x0 + 1);
      const tx = fx - x0;
      const top = bg[y0 * bw + x0] * (1 - tx) + bg[y0 * bw + x1] * tx;
      const bot = bg[y1 * bw + x0] * (1 - tx) + bg[y1 * bw + x1] * tx;
      const paper = Math.max(40, top * (1 - ty) + bot * ty);
      const i = (y * W + x) * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      if (filter === 'color') {
        const kf = 245 / paper;
        data[i] = boost(r * kf);
        data[i + 1] = boost(g * kf);
        data[i + 2] = boost(b * kf);
        continue;
      }
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      let v = (lum / paper) * 255;
      if (filter === 'document') {
        // Paper to white, ink to near black, a soft edge in between.
        v = ((v - 95) / (225 - 95)) * 255;
        v = v < 0 ? 0 : v > 255 ? 255 : v;
        v = 255 * Math.pow(v / 255, 1.6);
      } else v = boost(v);
      const q = v < 0 ? 0 : v > 255 ? 255 : v;
      data[i] = data[i + 1] = data[i + 2] = q;
    }
  }
}

function boost(v: number): number {
  const o = (v - 20) * (255 / 225);
  return o < 0 ? 0 : o > 255 ? 255 : o;
}

/** Coarse map (one value per 16×16 block) of how bright the paper is around each block. */
function paperMap(img: ImageData): Float32Array {
  const { width: W, height: H, data } = img;
  const step = 16;
  const bw = Math.ceil(W / step);
  const bh = Math.ceil(H / step);
  let map: Float32Array = new Float32Array(bw * bh);
  // The brightest pixels of each block are paper (text is darker).
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      let best = 0;
      for (let y = by * step; y < Math.min(H, by * step + step); y += 2) {
        for (let x = bx * step; x < Math.min(W, bx * step + step); x += 2) {
          const i = (y * W + x) * 4;
          const l = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
          if (l > best) best = l;
        }
      }
      map[by * bw + bx] = best;
    }
  }
  // Spread the bright values (blocks full of text) and smooth the result.
  for (let pass = 0; pass < 2; pass++) map = filter3(map, bw, bh, Math.max);
  for (let pass = 0; pass < 3; pass++) map = filter3(map, bw, bh, (...v: number[]) => v.reduce((a, b) => a + b, 0) / v.length);
  return map;
}

function filter3(src: Float32Array, w: number, hh: number, f: (...v: number[]) => number): Float32Array {
  const out = new Float32Array(src.length);
  for (let y = 0; y < hh; y++) {
    for (let x = 0; x < w; x++) {
      const v: number[] = [];
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= hh) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx >= 0 && xx < w) v.push(src[yy * w + xx]);
        }
      }
      out[y * w + x] = f(...v);
    }
  }
  return out;
}
