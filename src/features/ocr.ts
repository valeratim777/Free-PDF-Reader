// OCR: turns scanned pages into searchable ones. Pages are drawn at about 250 dpi,
// recognized by tesseract.js, and the words are kept in the page state; saving writes
// them under the page as invisible text (see export/exporter.ts). The recognizer, its
// engine and the language data all come with the app (public/ocr, copied by
// scripts/copy-assets.mjs): nothing is fetched from the internet, and nothing is loaded
// until the user asks to recognize.
import type { DocPage, OcrLayer, OcrWord } from '../model';
import { store } from '../store';
import { busy, dialog, dismissTopDialog, h, toast } from '../ui/dom';
import { t } from '../i18n';
import { pdfPage, shownPage, totalRotation } from '../pages';
import { buildViews, isTranslated } from './cropPages';

export type OcrLang = 'rus' | 'eng' | 'spa';
export const OCR_LANGS: OcrLang[] = ['rus', 'eng', 'spa'];

/** What the recognizer returns for one image (words in image pixels). */
export interface RawWord {
  text: string;
  bbox: { x0: number; y0: number; x1: number; y1: number };
  confidence?: number;
}
export interface RawResult {
  words: RawWord[];
}
export interface Engine {
  recognize(image: HTMLCanvasElement | Blob): Promise<RawResult>;
  terminate(): Promise<void>;
}

/** Tesseract language string, e.g. "rus+eng"; never empty. */
export function langString(langs: OcrLang[]): string {
  const set = OCR_LANGS.filter((l) => langs.includes(l));
  return (set.length ? set : (['rus', 'eng'] as OcrLang[])).join('+');
}

/** Words of one recognized image as fractions of the image. Empty or junk words are dropped. */
export function toLayer(raw: RawResult, width: number, height: number, rot = 0): OcrLayer {
  const words: OcrWord[] = [];
  for (const w of raw.words) {
    const t = w.text.replace(/\s+/g, ' ').trim();
    if (!t || (w.confidence !== undefined && w.confidence < 10)) continue;
    const { x0, y0, x1, y1 } = w.bbox;
    if (!(x1 > x0 && y1 > y0)) continue;
    const c = (v: number) => Math.min(1, Math.max(0, v));
    words.push({ t, x0: c(x0 / width), y0: c(y0 / height), x1: c(x1 / width), y1: c(y1 / height) });
  }
  return { rot, words };
}

/** A page that already has real text needs no recognition. */
export function textLength(items: { str: string }[]): number {
  let n = 0;
  for (const i of items) n += i.str.replace(/\s/g, '').length;
  return n;
}
export const HAS_TEXT_MIN = 8;

export interface OcrHooks {
  /** Draws page `i` of the document to a canvas (about 250 dpi). */
  render(page: DocPage): Promise<HTMLCanvasElement>;
  /** Number of text characters the page already has. */
  existingText(page: DocPage): Promise<number>;
  onProgress?(done: number, total: number, pageNo: number): void;
  signal?: AbortSignal;
}

export interface OcrReport {
  layers: Map<string, OcrLayer>;
  skipped: number;
  stopped: boolean;
}

/** Recognizes the given pages one by one; skips pages with text; stops cleanly on abort. */
export async function recognizePages(pages: { page: DocPage; no: number }[], engine: Engine, hooks: OcrHooks): Promise<OcrReport> {
  const layers = new Map<string, OcrLayer>();
  let skipped = 0;
  let done = 0;
  for (const { page, no } of pages) {
    if (hooks.signal?.aborted) return { layers, skipped, stopped: true };
    hooks.onProgress?.(done, pages.length, no);
    if ((await hooks.existingText(page)) >= HAS_TEXT_MIN) {
      skipped++;
    } else {
      const c = await hooks.render(page);
      try {
        const raw = await engine.recognize(c);
        if (hooks.signal?.aborted) return { layers, skipped, stopped: true };
        layers.set(page.id, toLayer(raw, c.width, c.height, page.rot));
      } finally {
        c.width = 0;
      }
    }
    done++;
  }
  hooks.onProgress?.(done, pages.length, 0);
  return { layers, skipped, stopped: false };
}

const base = () => new URL('ocr/', document.baseURI).href;

async function simdOk(): Promise<boolean> {
  // A tiny module using a SIMD instruction.
  const probe = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]);
  try {
    return WebAssembly.validate(probe);
  } catch {
    return false;
  }
}

/** Starts the recognizer for the languages. Loads tesseract.js (and its files) only now. */
export async function createEngine(langs: OcrLang[], onStatus?: (s: string, progress: number) => void): Promise<Engine> {
  const { createWorker } = await import('tesseract.js');
  const root = base();
  const core = root + ((await simdOk()) ? 'tesseract-core-simd-lstm.wasm.js' : 'tesseract-core-lstm.wasm.js');
  const worker = await createWorker(langString(langs), 1, {
    workerPath: root + 'worker.min.js',
    corePath: core,
    langPath: root + 'lang',
    workerBlobURL: false,
    gzip: true,
    cacheMethod: 'none',
    logger: (m: { status: string; progress: number }) => onStatus?.(m.status, m.progress),
  });
  return {
    async recognize(image) {
      const r = await worker.recognize(image, {}, { blocks: true });
      const words: RawWord[] = [];
      for (const b of r.data.blocks ?? []) for (const p of b.paragraphs) for (const l of p.lines) for (const w of l.words) words.push({ text: w.text, bbox: w.bbox, confidence: w.confidence });
      return { words };
    },
    terminate: async () => {
      await worker.terminate();
    },
  };
}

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

/** About 250 dpi, but never more than 3600 px on the long side (phone memory). */
async function renderForOcr(page: DocPage): Promise<HTMLCanvasElement> {
  const shown = shownPage(page);
  const p = await pdfPage(shown.src, shown.index);
  const rot = totalRotation(page);
  const base = p.getViewport({ scale: 1, rotation: rot });
  const scale = Math.min(250 / 72, 3600 / Math.max(base.width, base.height));
  const vp = p.getViewport({ scale, rotation: rot });
  const c = document.createElement('canvas');
  c.width = Math.round(vp.width);
  c.height = Math.round(vp.height);
  await p.render({ canvas: c, viewport: vp, background: '#ffffff' }).promise;
  return c;
}

async function existingText(page: DocPage): Promise<number> {
  const shown = shownPage(page);
  const p = await pdfPage(shown.src, shown.index);
  const tc = await p.getTextContent();
  return textLength(tc.items.filter((i): i is typeof i & { str: string } => 'str' in i));
}

/** Asks what to recognize, then recognizes with progress and a Stop button; one undo step. */
export async function ocrDialog(pageIndex: number): Promise<void> {
  const total = store.state.pages.length;
  let langs = savedLangs();
  let scope: 'this' | 'all' = 'this';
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
      ...(['this', 'all'] as const).map((s) =>
        h(
          'button',
          {
            type: 'button',
            role: 'radio',
            'aria-checked': String(s === scope),
            class: s === scope ? 'active' : '',
            onclick: () => ((scope = s), renderSeg()),
          },
          s === 'this' ? t('ocrThisPage') : t('ocrAllPages', { n: total }),
        ),
      ),
    );
  renderSeg();
  const ok = await dialog<boolean>({
    title: t('ocrTitle'),
    body: h(
      'div.ocr-body',
      {},
      h('p.hint', {}, t('ocrHint')),
      h('div.field', {}, h('span', {}, t('ocrLanguages')), langBox),
      h('div.field', {}, h('span', {}, t('ocrPages')), seg),
    ),
    dismissValue: false,
    actions: [
      { label: t('cancel'), value: false },
      {
        label: t('ocrStart'),
        primary: true,
        value: () => {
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
  const idx = scope === 'this' ? [pageIndex] : Array.from({ length: total }, (_, i) => i);
  const list = idx.map((i) => ({ page: store.state.pages[i], no: i + 1 })).filter((x) => x.page && !isTranslated(x.page));
  if (!list.length) {
    toast(t('ocrNothing'), 'info');
    return;
  }
  await runOcr(list, langs);
}

async function runOcr(list: { page: DocPage; no: number }[], langs: OcrLang[]): Promise<void> {
  const ctl = new AbortController();
  const bar = h('div.ocr-bar', {}, h('div.ocr-fill'));
  const fill = bar.firstElementChild as HTMLElement;
  const label = h('p.ocr-status', { role: 'status', 'aria-live': 'polite' }, t('ocrLoading'));
  const stopped = dialog<boolean>({
    title: t('ocrTitle'),
    body: h('div.ocr-body', {}, label, bar),
    dismissValue: true,
    actions: [{ label: t('ocrStop'), value: true, danger: true }],
  }).then((v) => {
    if (v) ctl.abort();
  });
  let engine: Engine | null = null;
  let report: OcrReport | null = null;
  try {
    engine = await createEngine(langs);
    const started = Date.now();
    report = await recognizePages(list, engine, {
      render: renderForOcr,
      existingText,
      signal: ctl.signal,
      onProgress: (done, count, no) => {
        fill.style.width = `${(done / count) * 100}%`;
        label.textContent = done >= count ? t('ocrSaving') : t('ocrProgress', { page: no, done: done + 1, n: count });
      },
    });
    void started;
  } catch (e) {
    dismissTopDialog();
    toast(t('ocrFailed', { msg: String((e as Error).message ?? e) }), 'error', 8000);
    return;
  } finally {
    await engine?.terminate().catch(() => {});
  }
  dismissTopDialog();
  await stopped;
  if (!report || !report.layers.size) {
    toast(report?.skipped ? t('ocrAllHaveText') : report?.stopped ? t('ocrStopped', { n: 0 }) : t('ocrNoText'), 'info', 5000);
    return;
  }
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
