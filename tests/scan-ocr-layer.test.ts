import { beforeAll, describe, expect, it } from 'vitest';
import { PDFDocument } from '@cantoo/pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { buildPdf } from '../src/export/exporter';
import { HAS_TEXT_MIN, langString, recognizePages, textLength, toLayer, type Engine, type RawResult } from '../src/features/ocr';
import { inputFor, loadFonts, page, pdfOf, textOf } from './scan-ocr-helpers';

beforeAll(loadFonts);

const raw: RawResult = {
  words: [
    { text: 'Привет', bbox: { x0: 100, y0: 100, x1: 300, y1: 140 }, confidence: 90 },
    { text: 'world', bbox: { x0: 320, y0: 100, x1: 420, y1: 140 }, confidence: 95 },
    { text: 'mañana', bbox: { x0: 100, y0: 200, x1: 260, y1: 240 }, confidence: 80 },
    { text: '   ', bbox: { x0: 1, y0: 1, x1: 5, y1: 5 }, confidence: 99 },
    { text: 'junk', bbox: { x0: 1, y0: 1, x1: 5, y1: 5 }, confidence: 3 },
  ],
};

describe('OCR layer', () => {
  it('converts recognizer words to page fractions and drops empty / junk words', () => {
    const l = toLayer(raw, 1000, 2000, 90);
    expect(l.rot).toBe(90);
    expect(l.words.map((w) => w.t)).toEqual(['Привет', 'world', 'mañana']);
    expect(l.words[0]).toMatchObject({ x0: 0.1, y0: 0.05, x1: 0.3, y1: 0.07 });
  });

  it('writes invisible text (mode 3) that pdf.js finds, and keeps the page looking the same', async () => {
    const bytes = await pdfOf();
    const layer = toLayer(raw, 1000, 1000);
    const out = await buildPdf(await inputFor(bytes, [page({ ocr: layer })]));
    const text = (await textOf(out))[0];
    expect(text).toContain('Привет');
    expect(text).toContain('world');
    expect(text).toContain('mañana');
    const pdf = await pdfjs.getDocument({ data: out.slice(), useSystemFonts: false, disableFontFace: true }).promise;
    const ops = await (await pdf.getPage(1)).getOperatorList();
    const i = ops.fnArray.indexOf(pdfjs.OPS.setTextRenderingMode);
    expect(i).toBeGreaterThanOrEqual(0);
    expect(ops.argsArray[i][0]).toBe(3);
    await pdf.loadingTask.destroy();
    expect((await PDFDocument.load(out)).getPageCount()).toBe(1);
  });

  it('places the words where they were seen on an upright page', async () => {
    const t = await topLeftWord(0, 600, 800);
    // Top-left of an 800-high page: baseline near the top (y close to 800), x near 0.
    expect(t[4]).toBeLessThan(5);
    expect(t[5]).toBeGreaterThan(740);
    expect(Math.abs(t[1])).toBeLessThan(1e-6);
  });

  it('places the words where they were seen on a page turned by the user (90 and 270)', async () => {
    // The scan was recognized as seen on screen (800 wide x 600 high after the turn);
    // "Top" sits in the screen's top-left corner.
    const a = await topLeftWord(90, 800, 600);
    // Turned 90° clockwise, the screen's top-left is the page's bottom-left corner and the text runs upward.
    expect(a[0]).toBeCloseTo(0, 5);
    expect(a[1]).toBeGreaterThan(0);
    expect(a[4]).toBeGreaterThan(0);
    expect(a[4]).toBeLessThan(60);
    expect(a[5]).toBeLessThan(5);
    const b = await topLeftWord(270, 800, 600);
    // Turned 270°, the top-left is the page's top-right corner and the text runs downward.
    expect(b[0]).toBeCloseTo(0, 5);
    expect(b[1]).toBeLessThan(0);
    expect(b[4]).toBeGreaterThan(540);
    expect(b[5]).toBeGreaterThan(795);
  });
});

async function topLeftWord(rot: number, w: number, h: number): Promise<number[]> {
  const bytes = await pdfOf();
  const layer = toLayer({ words: [{ text: 'Top', bbox: { x0: 0, y0: 0, x1: 100, y1: 50 } }] }, w, h, rot);
  const out = await buildPdf(await inputFor(bytes, [page({ rot, ocr: layer })]));
  const pdf = await pdfjs.getDocument({ data: out.slice(), useSystemFonts: false, disableFontFace: true }).promise;
  const tc = await (await pdf.getPage(1)).getTextContent();
  const it = tc.items.find((i) => 'str' in i && i.str === 'Top') as { transform: number[] };
  await pdf.loadingTask.destroy();
  return it.transform;
}

describe('OCR run', () => {
  const engine = (calls: number[]): Engine => ({
    async recognize() {
      calls.push(1);
      return raw;
    },
    async terminate() {},
  });
  const canvas = () => ({ width: 1000, height: 1000 }) as unknown as HTMLCanvasElement;

  it('skips pages that already have text and recognizes the rest', async () => {
    const pages = [1, 2, 3].map((n) => ({ page: page({ id: `p${n}` }), no: n }));
    const calls: number[] = [];
    const progress: number[] = [];
    const rep = await recognizePages(pages, engine(calls), {
      render: async () => canvas(),
      existingText: async (p) => (p.id === 'p2' ? 500 : 0),
      onProgress: (d) => progress.push(d),
    });
    expect(calls.length).toBe(2);
    expect(rep.skipped).toBe(1);
    expect([...rep.layers.keys()]).toEqual(['p1', 'p3']);
    expect(progress[progress.length - 1]).toBe(3);
  });

  it('stops when asked and keeps what is done', async () => {
    const pages = [1, 2, 3].map((n) => ({ page: page({ id: `p${n}` }), no: n }));
    const ctl = new AbortController();
    const rep = await recognizePages(pages, { async recognize() { ctl.abort(); return raw; }, async terminate() {} }, {
      render: async () => canvas(),
      existingText: async () => 0,
      signal: ctl.signal,
    });
    expect(rep.stopped).toBe(true);
    expect(rep.layers.size).toBe(0);
  });

  it('stops in the middle of a page when the recognizer is cut off, keeping finished pages', async () => {
    const pages = [1, 2, 3].map((n) => ({ page: page({ id: `p${n}` }), no: n }));
    const ctl = new AbortController();
    let n = 0;
    const rep = await recognizePages(pages, {
      async recognize() {
        if (++n === 2) {
          ctl.abort();
          throw new Error('worker terminated');
        }
        return raw;
      },
      async terminate() {},
    }, { render: async () => canvas(), existingText: async () => 0, signal: ctl.signal });
    expect(rep.stopped).toBe(true);
    expect([...rep.layers.keys()]).toEqual(['p1']);
  });

  it('does not wait for a terminated worker that leaves recognize pending', async () => {
    const ctl = new AbortController();
    const pages = [1, 2, 3].map((n) => ({ page: page({ id: `p${n}` }), no: n }));
    const canvases: HTMLCanvasElement[] = [];
    const rep = await recognizePages(pages, {
      async recognize() {
        if (canvases.length === 1) return raw;
        queueMicrotask(() => ctl.abort());
        return new Promise<never>(() => {});
      },
      async terminate() {},
    }, {
      render: async () => { const c = canvas(); canvases.push(c); return c; },
      existingText: async () => 0,
      signal: ctl.signal,
    });
    expect(rep.stopped).toBe(true);
    expect([...rep.layers.keys()]).toEqual(['p1']);
    expect(canvases.map(c => c.width)).toEqual([0, 0]);
  }, 1000);

  it('leaves blank pages unchanged', async () => {
    const report = await recognizePages([{ page: page({ id: 'empty' }), no: 1 }], {
      async recognize() { return { words: [] }; },
      async terminate() {},
    }, { render: async () => canvas(), existingText: async () => 0 });
    expect(report.layers.size).toBe(0);
  });

  it('counts text characters and builds the language string', () => {
    expect(textLength([{ str: ' a b ' }, { str: '\n' }])).toBe(2);
    expect(HAS_TEXT_MIN).toBeGreaterThan(2);
    expect(langString([])).toBe('rus+eng');
    expect(langString(['spa', 'eng'])).toBe('eng+spa');
    expect(langString(['eng', 'rus', 'spa'])).toBe('rus+eng+spa');
  });
});
