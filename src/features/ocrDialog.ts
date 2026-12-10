// The "Recognize text" dialog: languages, pages, progress with a Stop button. The
// recognizing itself is in ocr.ts (kept free of the interface so it can be tested).
import type { DocPage } from '../model';
import { store } from '../store';
import { busy, dialog, dismissTopDialog, h, toast } from '../ui/dom';
import { t } from '../i18n';
import { pdfPage, shownPage, totalRotation } from '../pages';
import { buildViews, isTranslated } from './cropPages';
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
  let engine: Engine | null = null;
  const bar = h('div.ocr-bar', {}, h('div.ocr-fill'));
  const fill = bar.firstElementChild as HTMLElement;
  const label = h('p.ocr-status', { role: 'status', 'aria-live': 'polite' }, t('ocrLoading'));
  const stopped = dialog<boolean>({
    title: t('ocrTitle'),
    body: h('div.ocr-body', {}, label, bar),
    dismissValue: true,
    actions: [{ label: t('ocrStop'), value: true, danger: true }],
  }).then((v) => {
    if (v) {
      ctl.abort();
      // Cut off the page being recognized right now; pages already done are kept.
      void engine?.terminate().catch(() => {});
    }
  });
  let report: OcrReport | null = null;
  try {
    engine = await createEngine(langs);
    report = await recognizePages(list, engine, {
      render: renderForOcr,
      existingText,
      signal: ctl.signal,
      onProgress: (done, count, no) => {
        fill.style.width = `${(done / count) * 100}%`;
        label.textContent = done >= count ? t('ocrSaving') : t('ocrProgress', { page: no, done: done + 1, n: count });
      },
    });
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
