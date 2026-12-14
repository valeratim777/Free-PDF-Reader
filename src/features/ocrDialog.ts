// The "Recognize text" dialog: languages, pages, progress with a Stop button. The
// recognizing itself is in ocr.ts (kept free of the interface so it can be tested).
import type { CropInsets, DocPage } from '../model';
import { store } from '../store';
import { busy, dialog, h, toast } from '../ui/dom';
import { t } from '../i18n';
import { pdfPage, shownPage, totalRotation } from '../pages';
import { hiddenPages } from '../viewer/reflow';
import { combineCrops, selectRegion } from './ocrRegion';
import { reviewOcr } from './ocrReview';
import { buildViews, isTranslated, parseRange } from './cropPages';
import { OCR_LANGS, createEngine, recognizePages, textLength, type Engine, type OcrLang, type OcrReport } from './ocr';

// ---------------- the "Recognize text" dialog ----------------

const LANG_KEY = 'pr.ocrLangs';
const LANG_NAME: Record<OcrLang, () => string> = { rus: () => t('ocrLangRu'), eng: () => t('ocrLangEn'), spa: () => t('ocrLangEs') };

function savedLangs(): OcrLang[] {
  try {
    const v = JSON.parse(localStorage.getItem(LANG_KEY) ?? '[]') as OcrLang[];
    const ok = v.filter((l) => OCR_LANGS.includes(l));
    if (ok.length) return ok;
  } catch {
    /* default */
  }
  return ['rus', 'eng'];
}

/** Render only the selected rectangle. Cap total pixels as well as either side
 * to bound memory when processing large or square pages on a phone. */
async function renderForOcr(page: DocPage, maxSide = 3200, area?: CropInsets): Promise<HTMLCanvasElement> {
  const shown = shownPage(page);
  const p = await pdfPage(shown.src, shown.index);
  const rot = totalRotation(page);
  const base = p.getViewport({ scale: 1, rotation: rot });
  const { l, t: top, r, b } = area ?? { l: 0, t: 0, r: 0, b: 0 };
  const w = base.width * (1 - l - r), h = base.height * (1 - top - b);
  const scale = Math.min(300 / 72, maxSide / Math.max(w, h), Math.sqrt(7_500_000 / (w*h)));
  const vp = p.getViewport({ scale, rotation: rot });
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * scale));
  c.height = Math.max(1, Math.round(h * scale));
  await p.render({ canvas: c, viewport: vp, background: '#ffffff',
    transform: area ? [1, 0, 0, 1, -l * vp.width, -top * vp.height] : undefined }).promise;
  return c;
}

async function existingText(page: DocPage): Promise<number> {
  // Our own generated layer is replaced, never stacked on itself.
  if (page.ocr) return 0;
  const shown = shownPage(page);
  const p = await pdfPage(shown.src, shown.index);
  const tc = await p.getTextContent();
  return textLength(tc.items.filter((i): i is typeof i & { str: string } => 'str' in i));
}

/** Asks what to recognize, then recognizes with progress and a Stop button; one undo step. */
export async function ocrDialog(pageIndex: number, all = false): Promise<void> {
  const total = store.state.pages.length;
  let langs = savedLangs();
  type Scope = 'this' | 'all' | 'range' | 'area';
  const options = { scope: (all && total > 1 ? 'all' : 'this') as Scope };
  const enhance = h('input', { type: 'checkbox', checked: true });
  const range = h('input.ocr-range', { type: 'text', placeholder: '1–3, 5', 'aria-label': t('ocrRange'), hidden: true });
  const rangeError = h('span.ocr-range-error', { role: 'alert', hidden: true }, t('cropRangeBad'));
  range.oninput = () => { rangeError.hidden = true; };
  const langBox = h('div.ocr-langs', { role: 'group', 'aria-label': t('ocrLanguages') });
  const renderLangs = () =>
    langBox.replaceChildren(
      ...OCR_LANGS.map((l) =>
        h(
          'label.ocr-lang',
          {},
          h('input', {
            type: 'checkbox',
            checked: langs.includes(l),
            onchange: (e: Event) => {
              langs = (e.target as HTMLInputElement).checked ? [...langs, l] : langs.filter((x) => x !== l);
            },
          }),
          LANG_NAME[l](),
        ),
      ),
    );
  renderLangs();
  const seg = h('div.seg', { role: 'radiogroup', 'aria-label': t('ocrPages') });
  const renderSeg = () =>
    seg.replaceChildren(
      ...((total > 1 ? ['this', 'all', 'range', 'area'] : ['this', 'area']) as Scope[]).map((s) =>
        h(
          'button',
          {
            type: 'button',
            role: 'radio',
            'aria-checked': String(s === options.scope),
            class: s === options.scope ? 'active' : '',
            onclick: () => {
              options.scope = s;
              range.hidden = s !== 'range';
              rangeError.hidden = true;
              renderSeg();
              if (!range.hidden) range.focus();
            },
          },
          s === 'this' ? t('ocrThisPage') : s === 'range' ? t('ocrRange') : s === 'area' ? t('ocrRegion') : t('ocrAllPages', { n: total }),
        ),
      ),
    );
  renderSeg();
  const hidden = hiddenPages();
  const ok = await dialog<boolean>({
    title: t('ocrTitle'),
    body: h(
      'div.ocr-body',
      {},
      h('p.hint', {}, t('ocrHint')),
      h('div.field', {}, h('span', {}, t('ocrLanguages')), langBox),
      h('div.field', {}, h('span', {}, t('ocrPages')), seg, range, rangeError),
      h('label.ocr-enhance', {}, enhance, t('ocrEnhance')),
      store.state.pages[pageIndex]?.ocr && h('p.hint', {}, t('ocrExisting')),
      hidden.size > 0 && h('p.hint', {}, t('ocrProtected')),
    ),
    dismissValue: false,
    actions: [
      { label: t('cancel'), value: false },
      {
        label: t('ocrStart'),
        primary: true,
        value: () => {
          if (options.scope === 'range' && !parseRange(range.value, total).length) {
            range.focus();
            rangeError.hidden = false;
            return undefined;
          }
          if (!langs.length) {
            toast(t('ocrPickLang'), 'error');
            return undefined;
          }
          return true;
        },
      },
    ],
  });
  if (!ok) return;
  try {
    localStorage.setItem(LANG_KEY, JSON.stringify(langs));
  } catch {
    /* not saved */
  }
  const idx = options.scope === 'all' ? Array.from({ length: total }, (_, i) => i)
    : options.scope === 'range' ? parseRange(range.value, total).map(n => n - 1) : [pageIndex];
  const list = idx.map(i => ({ page: store.state.pages[i], no: i + 1 }))
    .filter(x => x.page && !isTranslated(x.page) && !hidden.has(x.page.id));
  if (!list.length) {
    toast(hidden.has(store.state.pages[pageIndex]?.id) ? t('ocrProtected') : t('ocrNothing'), 'info');
    return;
  }
  let area: CropInsets | undefined;
  if (options.scope === 'area') {
    try {
      area = await selectRegion(await renderForOcr(list[0].page, 1200));
    } catch { toast(t('ocrNoPreview'), 'error'); }
    if (!area) return;
  }
  await runOcr(list, langs, enhance.checked, area);
  if (list.length < idx.length) toast(t('ocrSkipped', { n: idx.length - list.length }), 'info');
}

async function runOcr(list: { page: DocPage; no: number }[], langs: OcrLang[], enhance: boolean, area?: CropInsets): Promise<void> {
  const ctl = new AbortController();
  let engine: Engine | null = null;
  const bar = h('div.ocr-bar', {}, h('div.ocr-fill'));
  const fill = bar.firstElementChild as HTMLElement;
  const label = h('p.ocr-status', { role: 'status', 'aria-live': 'polite' }, t('ocrLoading'));
  let finish!: () => void;
  const stopped = dialog<boolean>({
    onOpen: (_, close) => { finish = () => close(false); },
    title: t('ocrTitle'),
    body: h('div.ocr-body', {}, label, bar),
    dismissValue: true,
    actions: [{ label: t('ocrStop'), value: true, danger: true }],
  }).then((v) => {
    if (v) ctl.abort();
  });
  let report: OcrReport | null = null;
  try {
    engine = await createEngine(langs, undefined, enhance);
    report = await recognizePages(list, engine, {
      render: page => renderForOcr(page, 3200, area),
      layerCrop: page => combineCrops(page.crop, area),
      existingText,
      signal: ctl.signal,
      onProgress: (done, count, no) => {
        fill.style.width = `${(done / count) * 100}%`;
        label.textContent = done >= count ? t('ocrSaving') : t('ocrProgress', { page: no, done: done + 1, n: count });
      },
    });
  } catch (e) {
    if (ctl.signal.aborted) return;
    toast(t('ocrFailed', { msg: String((e as Error).message ?? e) }), 'error', 8000);
    return;
  } finally {
    finish();
    await engine?.terminate().catch(() => {});
  }
  await stopped;
  if (!report || !report.layers.size) {
    toast(report?.stopped ? t('ocrStopped', { n: 0 }) : report?.skipped === list.length ? t('ocrAllHaveText') : t('ocrNoText'), 'info', 5000);
    return;
  }
  if (!await reviewOcr(list, report.layers, page => renderForOcr(page, 2000))) return;
  busy(true, t('ocrSaving'));
  try {
    const ids = new Set(report.layers.keys());
    const next = store.state.pages.filter((p) => ids.has(p.id)).map((p) => ({ ...p, ocr: report!.layers.get(p.id) }));
    const views = await buildViews(next);
    store.commit('pages', (s) => {
      s.pages = s.pages.map((p) => {
        const layer = report!.layers.get(p.id);
        if (!layer) return p;
        const v = views.get(p.id);
        return { ...p, ocr: layer, ...(v ? { view: v } : {}) };
      });
    });
    const words = [...report.layers.values()].reduce((n, l) => n + l.words.length, 0);
    toast(report.stopped ? t('ocrStopped', { n: report.layers.size }) : t('ocrDone', { n: report.layers.size, w: words }), 'success', 6000);
  } catch (e) {
    toast(t('ocrFailed', { msg: String((e as Error).message ?? e) }), 'error', 8000);
  } finally {
    busy(false);
  }
}
