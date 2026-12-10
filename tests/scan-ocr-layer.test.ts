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

  it('places the words where they were seen, also on a page turned by the user', async () => {
    const bytes = await pdfOf();
    const layer = toLayer({ words: [{ text: 'Top', bbox: { x0: 0, y0: 0, x1: 100, y1: 50 } }] }, 600, 800);
    const out = await buildPdf(await inputFor(bytes, [page({ ocr: layer })]));
    const pdf = await pdfjs.getDocument({ data: out.slice(), useSystemFonts: false, disableFontFace: true }).promise;
    const tc = await (await pdf.getPage(1)).getTextContent();
    const it = tc.items.find((i) => 'str' in i && i.str === 'Top') as { transform: number[] };
    // Top-left of an 800-high page: baseline near the top (y close to 800), x near 0.
    expect(it.transform[4]).toBeLessThan(5);
    expect(it.transform[5]).toBeGreaterThan(740);
    await pdf.loadingTask.destroy();
  });
});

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

  it('counts text characters and builds the language string', () => {
    expect(textLength([{ str: ' a b ' }, { str: '\n' }])).toBe(2);
    expect(HAS_TEXT_MIN).toBeGreaterThan(2);
    expect(langString([])).toBe('rus+eng');
    expect(langString(['spa', 'eng'])).toBe('eng+spa');
    expect(langString(['eng', 'rus', 'spa'])).toBe('rus+eng+spa');
  });
});
