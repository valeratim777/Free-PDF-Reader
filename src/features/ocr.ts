// OCR: turns scanned pages into searchable ones. Pages are drawn at about 250 dpi,
// recognized by tesseract.js, and the words are kept in the page state; saving writes
// them under the page as invisible text (see export/exporter.ts). The recognizer, its
// engine and the language data all come with the app (public/ocr, copied by
// scripts/copy-assets.mjs): nothing is fetched from the internet, and nothing is loaded
// until the user asks to recognize.
import type { CropInsets, DocPage, OcrLayer, OcrWord } from '../model';
import { prepareImage } from './ocrImage';
import { isNativeApp } from './native';

export type OcrLang = 'rus' | 'eng' | 'spa';
export const OCR_LANGS: OcrLang[] = ['rus', 'eng', 'spa'];

/** What the recognizer returns for one image (words in image pixels). */
export interface RawWord {
  text: string;
  bbox: { x0: number; y0: number; x1: number; y1: number };
  confidence?: number;
  line?: number;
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
export function toLayer(raw: RawResult, width: number, height: number, rot = 0, crop?: CropInsets): OcrLayer {
  // The rendered canvas covers only the visible crop. Export writes in the full page space.
  const { l, t: top, r, b } = crop ?? { l: 0, t: 0, r: 0, b: 0 };
  const x = (px: number) => l + (1 - l - r) * Math.max(0, Math.min(1, px / width));
  const y = (px: number) => top + (1 - top - b) * Math.max(0, Math.min(1, px / height));
  const words: OcrWord[] = [];
  const anchors = new Map<number, number>();
  for (const w of raw.words) {
    if (w.line !== undefined && (w.confidence ?? 0) >= 75 && /[\p{L}\p{N}]/u.test(w.text)) {
      anchors.set(w.line, 1 + (anchors.get(w.line) ?? 0));
    }
  }
  for (const w of raw.words) {
    const t = w.text.replace(/\s+/g, ' ').trim();
    const score = w.confidence ?? 100;
    // A speck can depress the score of an entire neighbouring word. Retain
    // plausible long words in otherwise clear lines for explicit review.
    const inText = w.line !== undefined && (anchors.get(w.line) ?? 0) >= 2 && /^\p{L}{5,}[.,!?]?$/u.test(t);
    if (!t || !Number.isFinite(score) || score < (inText ? 10 : 30)) continue;
    // Keep ordinary punctuation, currency and arithmetic, but not isolated
    // borders and runs of symbols that commonly come from ruled forms.
    if (!/[\p{L}\p{N}]/u.test(t) && (!/^[°№%€£₽$¥±=+×÷—–/.,:;!?¿¡()«»−-]{1,2}$/u.test(t) || score < 55)) continue;
    const { x0, y0, x1, y1 } = w.bbox;
    if (!(x1 > x0 && y1 > y0)) continue;
    if (!(x(x1) > x(x0) && y(y1) > y(y0))) continue;
    words.push({ t, confidence: w.confidence, line: w.line, x0: x(x0), y0: y(y0), x1: x(x1), y1: y(y1) });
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
  layerCrop?(page: DocPage): CropInsets | undefined;
}

export interface OcrReport {
  layers: Map<string, OcrLayer>;
  skipped: number;
  stopped: boolean;
}

// Tesseract terminates the worker without settling pending recognition promises.
// Detach the listener on every exit, including a failed page and synchronous abort.
async function recognizeOne(engine: Engine, canvas: HTMLCanvasElement, signal?: AbortSignal): Promise<RawResult | null> {
  if (!signal) return engine.recognize(canvas);
  if (signal.aborted) return null;
  let stop!: () => void;
  const stopped = new Promise<null>((resolve) => { stop = () => resolve(null); });
  signal.addEventListener('abort', stop, { once: true });
  try {
    return await Promise.race([engine.recognize(canvas), stopped]);
  } catch (error) {
    if (signal.aborted) return null;
    throw error;
  } finally {
    signal.removeEventListener('abort', stop);
  }
}

/** Recognizes the given pages one by one; skips pages with text; stops cleanly on abort. */
export async function recognizePages(pages: { page: DocPage; no: number }[], engine: Engine, hooks: OcrHooks): Promise<OcrReport> {
  const layers = new Map<string, OcrLayer>();
  let skipped = 0;
  let done = 0;
  for (const { page, no } of pages) {
    if (hooks.signal?.aborted) return { layers, skipped, stopped: true };
    hooks.onProgress?.(done, pages.length, no);
    const length = await hooks.existingText(page);
    if (hooks.signal?.aborted) return { layers, skipped, stopped: true };
    if (length >= HAS_TEXT_MIN) {
      skipped++;
    } else {
      const c = await hooks.render(page);
      try {
        const raw = await recognizeOne(engine, c, hooks.signal);
        if (!raw || hooks.signal?.aborted) return { layers, skipped, stopped: true };
        const layer = toLayer(raw, c.width, c.height, page.rot, hooks.layerCrop?.(page) ?? page.crop);
        if (layer.words.length) layers.set(page.id, layer);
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
export async function createEngine(langs: OcrLang[], onStatus?: (s: string, progress: number) => void, enhance = true): Promise<Engine> {
  const { createWorker } = await import('tesseract.js');
  const root = base();
  const core = root + ((await simdOk()) ? 'tesseract-core-simd-lstm.wasm.js' : 'tesseract-core-lstm.wasm.js');
  const worker = await createWorker(langString(langs), 1, {
    workerPath: root + 'worker.min.js',
    corePath: core,
    langPath: root + 'lang',
    workerBlobURL: false,
    // Android's asset packager expands .gz files and strips the suffix.
    // Web and Electron ship the original compressed language packs.
    gzip: !isNativeApp(),
    cacheMethod: 'none',
    logger: (m: { status: string; progress: number }) => onStatus?.(m.status, m.progress),
  });
  return {
    async recognize(image) {
      const adjust = enhance && image instanceof HTMLCanvasElement;
      const prepared = adjust ? prepareImage(image) : null;
      if (adjust && !prepared) return { words: [] };
      try {
        const r = await worker.recognize(prepared?.canvas ?? image, {}, { blocks: true });
        const words: RawWord[] = [];
        let line = 0;
        for (const b of r.data.blocks ?? []) for (const p of b.paragraphs) for (const l of p.lines) {
          line++;
          for (const w of l.words) {
            words.push({ text: w.text, bbox: prepared?.map(w.bbox) ?? w.bbox, confidence: w.confidence, line });
          }
        }
        return { words };
      } finally {
        if (prepared) prepared.canvas.width = 0;
      }
    },
    terminate: async () => {
      await worker.terminate();
    },
  };
}
