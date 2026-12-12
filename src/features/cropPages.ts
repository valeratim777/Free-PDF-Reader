// "Crop pages": a frame with handles on the current page; the margins outside it are
// cut from this page, from all pages or from a range. The cut is kept in the page
// state (undoable) and written as the page's /CropBox on save. On screen the page is
// shown from a small PDF of its own (like a translated page), so the viewer needs no
// special case.
import type { CropInsets, DocPage } from '../model';
import { emptyState } from '../model';
import { store } from '../store';
import { busy, dialog, h, toast } from '../ui/dom';
import { t } from '../i18n';
import { pageInfo, pdfPage, totalRotation } from '../pages';
import { clampInsets, isEmptyCrop, unturnInsets } from '../export/cropMath';
import { addSource } from './documents';

type View = { src: string; index: number };

/** A translated page is shown from its translation; it is left alone here. */
export function isTranslated(p: DocPage): boolean {
  return store.state.anns.some((a) => a.pageId === p.id && a.generated === 'translation');
}

/**
 * Writes each page (with its crop and recognized text) as a PDF of its own and returns
 * where to show it from. Pages with neither get no view (null).
 */
export async function buildViews(pages: DocPage[]): Promise<Map<string, View | null>> {
  const out = new Map<string, View | null>();
  const need = pages.filter((p) => (p.crop && !isEmptyCrop(p.crop)) || p.ocr?.words.length);
  for (const p of pages) if (!need.includes(p)) out.set(p.id, null);
  if (!need.length) return out;
  const { buildPdf } = await import('../export/exporter');
  const items = need.map((p) => ({
    id: p.id,
    src: p.src,
    index: p.index,
    rot: 0 as const,
    ocr: p.ocr,
    crop: p.crop && !isEmptyCrop(p.crop) ? unturnInsets(p.crop, p.rot) : undefined,
  }));
  const bytes = await buildPdf({ state: { ...emptyState(), pages: items }, sources: store.sources, primary: null, assets: store.assets, pageInfo: (p) => pageInfo(p) });
  const src = await addSource(bytes, 'view');
  if (!src) throw new Error('view');
  need.forEach((p, i) => out.set(p.id, { src: src.id, index: i }));
  return out;
}

/** Page numbers from "1-3, 5" (1-based, within 1..total). */
export function parseRange(text: string, total: number): number[] {
  const set = new Set<number>();
  for (const part of text.split(/[,;\s]+/)) {
    const m = /^(\d+)(?:\s*[-–]\s*(\d+))?$/.exec(part.trim());
    if (!m) continue;
    const a = Math.min(+m[1], m[2] ? +m[2] : +m[1]);
    const b = Math.max(+m[1], m[2] ? +m[2] : +m[1]);
    for (let n = Math.max(1, a); n <= Math.min(total, b); n++) set.add(n);
  }
  return [...set].sort((x, y) => x - y);
}

/** Cuts `insets` from the pages (indexes); one undo step. Returns the number of pages changed. */
export async function applyCrop(indexes: number[], insets: CropInsets | null): Promise<number> {
  const crop = insets && !isEmptyCrop(insets) ? clampInsets(insets) : undefined;
  const targets = indexes.map((i) => store.state.pages[i]).filter((p): p is DocPage => !!p && !isTranslated(p));
  if (!targets.length) return 0;
  const next = targets.map((p) => ({ ...p, crop }));
  busy(true);
  let views: Map<string, View | null>;
  try {
    views = await buildViews(next);
  } finally {
    busy(false);
  }
  const ids = new Set(targets.map((p) => p.id));
  store.commit('pages', (s) => {
    s.pages = s.pages.map((p) => {
      if (!ids.has(p.id)) return p;
      const { crop: _c, view: _v, ...rest } = p;
      void _c;
      void _v;
      const v = views.get(p.id);
      return { ...rest, ...(crop ? { crop } : {}), ...(v ? { view: v } : {}) };
    });
  });
  return targets.length;
}

/** The dialog: frame on the current page, scope, apply. */
export async function cropDialog(pageIndex: number): Promise<void> {
  const page = store.state.pages[pageIndex];
  if (!page) return;
  if (isTranslated(page)) {
    toast(t('cropTranslated'), 'error');
    return;
  }
  const total = store.state.pages.length;
  const cur: CropInsets = page.crop ? { ...page.crop } : { l: 0.06, t: 0.06, r: 0.06, b: 0.06 };

  // Preview of the whole page (not cropped), drawn small.
  const canvas = h('canvas.crop-canvas');
  const stage = h('div.crop-stage', {}, canvas);
  const shade = (cls: string) => h('div', { class: `crop-shade ${cls}` });
  const shades = { t: shade('st'), b: shade('sb'), l: shade('sl'), r: shade('sr') };
  const frame = h('div.crop-frame');
  const handles: Record<string, HTMLElement> = {};
  for (const k of ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']) {
    const el = h('div', { class: `crop-handle ch-${k}`, 'data-h': k, role: 'slider', 'aria-label': t('cropHandle') });
    handles[k] = el;
    frame.append(el);
  }
  stage.append(...Object.values(shades), frame);

  const draw = () => {
    const c = clampInsets(cur);
    Object.assign(cur, c);
    frame.style.left = `${c.l * 100}%`;
    frame.style.top = `${c.t * 100}%`;
    frame.style.right = `${c.r * 100}%`;
    frame.style.bottom = `${c.b * 100}%`;
    shades.t.style.height = `${c.t * 100}%`;
    shades.b.style.height = `${c.b * 100}%`;
    shades.l.style.cssText = `top:${c.t * 100}%;bottom:${c.b * 100}%;width:${c.l * 100}%`;
    shades.r.style.cssText = `top:${c.t * 100}%;bottom:${c.b * 100}%;width:${c.r * 100}%`;
  };
  stage.addEventListener('pointerdown', (e) => {
    const k = (e.target as HTMLElement).dataset?.h;
    if (!k) return;
    e.preventDefault();
    const r = stage.getBoundingClientRect();
    const start = { ...cur };
    const x0 = e.clientX;
    const y0 = e.clientY;
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - x0) / r.width;
      const dy = (ev.clientY - y0) / r.height;
      if (k.includes('w')) cur.l = Math.max(0, start.l + dx);
      if (k.includes('e')) cur.r = Math.max(0, start.r - dx);
      if (k.includes('n')) cur.t = Math.max(0, start.t + dy);
      if (k.includes('s')) cur.b = Math.max(0, start.b - dy);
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

  let scope: 'this' | 'all' | 'range' = 'this';
  const range = h('input.crop-range', { type: 'text', inputmode: 'numeric', placeholder: `1-${total}`, 'aria-label': t('cropRange'), disabled: true });
  const seg = h('div.seg', { role: 'radiogroup', 'aria-label': t('cropApplyTo') });
  const renderSeg = () => {
    seg.replaceChildren(
      ...(['this', 'all', 'range'] as const).map((s) =>
        h(
          'button',
          {
            type: 'button',
            role: 'radio',
            'aria-checked': String(s === scope),
            class: s === scope ? 'active' : '',
            onclick: () => {
              scope = s;
              range.disabled = s !== 'range';
              renderSeg();
              if (s === 'range') range.focus();
            },
          },
          t(s === 'this' ? 'cropThis' : s === 'all' ? 'cropAll' : 'cropRange'),
        ),
      ),
    );
  };
  renderSeg();
  const reset = h(
    'button.btn',
    {
      type: 'button',
      onclick: () => {
        Object.assign(cur, { l: 0, t: 0, r: 0, b: 0 });
        draw();
      },
    },
    t('cropReset'),
  );

  void (async () => {
    try {
      const p = await pdfPage(page.src, page.index);
      const rot = totalRotation(page);
      const base = p.getViewport({ scale: 1, rotation: rot });
      const scale = Math.min(2, 560 / Math.max(base.width, base.height)) * Math.min(2, window.devicePixelRatio || 1);
      const vp = p.getViewport({ scale, rotation: rot });
      canvas.width = Math.round(vp.width);
      canvas.height = Math.round(vp.height);
      stage.style.aspectRatio = `${vp.width} / ${vp.height}`;
      await p.render({ canvas, viewport: vp, background: '#ffffff' }).promise;
    } catch {
      /* the frame still works without a preview */
    }
  })();
  draw();

  const ok = await dialog<boolean>({
    title: t('cropTitle'),
    wide: true,
    body: h('div.crop-body', {}, h('p.hint', {}, t('cropHint')), stage, h('div.field', {}, h('span', {}, t('cropApplyTo')), seg, range), h('div.row', {}, reset)),
    dismissValue: false,
    actions: [
      { label: t('cancel'), value: false },
      {
        label: t('cropApply'),
        primary: true,
        value: () => {
          if (scope === 'range' && !parseRange(range.value, total).length) {
            range.focus();
            toast(t('cropRangeBad'), 'error');
            return undefined;
          }
          return true;
        },
      },
    ],
  });
  if (!ok) return;
  const idx = scope === 'this' ? [pageIndex] : scope === 'all' ? Array.from({ length: total }, (_, i) => i) : parseRange(range.value, total).map((n) => n - 1);
  try {
    const n = await applyCrop(idx, cur);
    toast(n ? t('cropDone', { n }) : t('cropNothing'), n ? 'success' : 'info');
  } catch (e) {
    toast(String((e as Error).message), 'error');
  }
}
