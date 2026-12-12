import { beforeAll, describe, expect, it } from 'vitest';
import { PDFDocument } from '@cantoo/pdf-lib';
import { buildPdf } from '../src/export/exporter';
import { toLayer } from '../src/features/ocr';
import { clampInsets, croppedBox, isEmptyCrop, rotatePage } from '../src/export/cropMath';
import { inputFor, loadFonts, page, pdfOf } from './scan-ocr-helpers';

beforeAll(loadFonts);

const view: [number, number, number, number] = [0, 0, 600, 800];
const crop = { l: 0.1, t: 0.2, r: 0.05, b: 0.0 }; // of the visual page

const near = (a: number[], b: number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 4));

describe('croppedBox', () => {
  it('cuts the margins of an upright page (PDF y points up)', () => {
    // left 60, bottom 0, right 570, top 800-160
    near(croppedBox(view, 0, crop), [60, 0, 570, 640]);
  });

  it('maps visual margins onto the unrotated page when it is turned', () => {
    // Turned 90° clockwise: visual left = page bottom (of 800: 0.1), visual top = page left (of 600: 0.2),
    // visual right = page top (0.05), visual bottom = page right (0).
    near(croppedBox(view, 90, crop), [120, 80, 600, 760]);
    // 180°: left↔right, top↔bottom.
    near(croppedBox(view, 180, crop), [30, 160, 540, 800]);
    // 270°: visual left = page top, visual top = page right, visual right = page bottom, visual bottom = page left.
    near(croppedBox(view, 270, crop), [0, 40, 480, 720]);
  });

  it('works for boxes that do not start at zero and for turns beyond a circle', () => {
    near(croppedBox([10, 20, 110, 220], 0, { l: 0.5, t: 0, r: 0, b: 0 }), [60, 20, 110, 220]);
    near(croppedBox(view, 450, crop), croppedBox(view, 90, crop));
  });

  it('keeps part of the page and ignores empty / broken values', () => {
    const c = clampInsets({ l: 0.8, t: NaN, r: 0.8, b: -1 });
    expect(c.l + c.r).toBeLessThanOrEqual(0.9000001);
    expect(c.t).toBe(0);
    expect(c.b).toBe(0);
    expect(isEmptyCrop({ l: 0, t: 0, r: 0, b: 0 })).toBe(true);
    expect(isEmptyCrop(undefined)).toBe(true);
    expect(isEmptyCrop(crop)).toBe(false);
  });
});

describe('CropBox in the saved file', () => {
  it('writes /CropBox read back with pdf-lib, on the pages that have a crop only', async () => {
    const bytes = await pdfOf({ pages: 2 });
    const out = await buildPdf(await inputFor(bytes, [page({ id: 'a', index: 0, crop }), page({ id: 'b', index: 1 })]));
    const doc = await PDFDocument.load(out);
    const c0 = doc.getPage(0).getCropBox();
    near([c0.x, c0.y, c0.x + c0.width, c0.y + c0.height], [60, 0, 570, 640]);
    // The page without a crop keeps its whole size.
    expect(doc.getPage(1).getCropBox().height).toBe(800);
    expect(doc.getPage(0).getMediaBox().height).toBe(800);
  });

  it('crops a page turned by its own /Rotate and by the user correctly', async () => {
    const bytes = await pdfOf({ rotate: 90 });
    const out = await buildPdf(await inputFor(bytes, [page({ rot: 90, crop })]));
    const doc = await PDFDocument.load(out);
    const c = doc.getPage(0).getCropBox();
    // Total turn 180°.
    near([c.x, c.y, c.x + c.width, c.y + c.height], [30, 160, 540, 800]);
    expect(doc.getPage(0).getRotation().angle).toBe(180);
  });
});

it('keeps the physical crop box when rotated in either direction', () => {
  for (const turn of [90, -90, 180]) {
    const original = page({ crop, rot: 90 });
    const turned = rotatePage(original, turn);
    near(croppedBox(view, turned.rot, turned.crop!), croppedBox(view, 90, crop));
    expect(rotatePage(turned, -turn)).toEqual(original);
  }
});

it('maps OCR words back from the cropped image to the original page', () => {
  const raw = { words: [{ text: 'OCR', bbox: { x0: 0, y0: 0, x1: 100, y1: 50 } }] };
  const [word] = toLayer(raw, 100, 100, 90, crop).words;
  near([word.x0, word.y0, word.x1, word.y1], [0.1, 0.2, 0.95, 0.6]);
});
