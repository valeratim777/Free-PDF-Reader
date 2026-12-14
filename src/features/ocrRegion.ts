import type { CropInsets } from '../model';
import { t } from '../i18n';
import { dialog, h } from '../ui/dom';

/** The selection is relative to the visible crop, not to the underlying PDF. */
export function combineCrops(page?: CropInsets, area?: CropInsets): CropInsets | undefined {
  if (!page || !area) return page ?? area;
  const w = 1 - page.l - page.r, h = 1 - page.t - page.b;
  return { l: page.l + area.l * w, r: page.r + area.r * w, t: page.t + area.t * h, b: page.b + area.b * h };
}

export async function selectRegion(canvas: HTMLCanvasElement): Promise<CropInsets | undefined> {
  const box = { l: 0.1, t: 0.1, r: 0.1, b: 0.1 };
  const frame = h('div.crop-frame');
  const stage = h('div.ocr-region', {}, canvas, frame);
  const ratio = canvas.width / canvas.height;
  stage.style.width = 'min(100%, ' + (54 * ratio) + 'vh)';
  const clamp = (v: number, max = 1) => Math.min(max, Math.max(0, v));
  const draw = () => {
    frame.style.inset = [box.t, box.r, box.b, box.l].map(n => n * 100 + '%').join(' ');
  };
  const moveCorner = (key: string, x: number, y: number) => {
    if (key.includes('w')) box.l = clamp(x, 0.95 - box.r);
    else box.r = clamp(1 - x, 0.95 - box.l);
    if (key.includes('n')) box.t = clamp(y, 0.95 - box.b);
    else box.b = clamp(1 - y, 0.95 - box.t);
    draw();
  };
  for (const [i, key] of ['nw','ne','se','sw'].entries()) {
    const handle = h('button', { type: 'button', class: 'crop-handle ch-' + key, 'data-corner': key, 'aria-label': t('scanCorner') + ' ' + (i + 1) });
    handle.addEventListener('keydown', e => {
      if (!e.key.startsWith('Arrow')) return;
      e.preventDefault();
      moveCorner(key, (key.includes('w') ? box.l : 1 - box.r) + (e.key === 'ArrowRight' ? 0.01 : e.key === 'ArrowLeft' ? -0.01 : 0),
        (key.includes('n') ? box.t : 1 - box.b) + (e.key === 'ArrowDown' ? 0.01 : e.key === 'ArrowUp' ? -0.01 : 0));
    });
    frame.append(handle);
  }
  stage.addEventListener('pointerdown', e => {
    if (!e.isPrimary || e.button !== 0) return;
    const rect = stage.getBoundingClientRect();
    const corner = (e.target as HTMLElement).dataset.corner;
    const x0 = clamp((e.clientX - rect.left) / rect.width), y0 = clamp((e.clientY - rect.top) / rect.height);
    stage.setPointerCapture(e.pointerId);
    stage.onpointermove = ev => {
      if (ev.pointerId !== e.pointerId) return;
      const x = clamp((ev.clientX - rect.left) / rect.width), y = clamp((ev.clientY - rect.top) / rect.height);
      if (corner) moveCorner(corner, x, y);
      else if (Math.abs(x - x0) >= 0.05 && Math.abs(y - y0) >= 0.05) {
        box.l = Math.min(x, x0);
        box.r = 1 - Math.max(x, x0);
        box.t = Math.min(y, y0);
        box.b = 1 - Math.max(y, y0);
        draw();
      }
    };
    stage.onlostpointercapture = () => { stage.onpointermove = null; };
  });
  draw();
  const ok = await dialog<boolean>({
    title: t('ocrRegionTitle'), wide: true, dismissValue: false,
    body: h('div.ocr-body', {}, h('p.hint', {}, t('ocrRegionHint')), stage),
    actions: [{ label: t('cancel'), value: false }, { label: t('ocrStart'), value: true, primary: true }],
  });
  canvas.width = 0;
  if (ok) return box;
}
