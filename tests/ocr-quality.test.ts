import { describe, expect, it } from 'vitest';
import { toLayer, type RawWord } from '../src/features/ocr';
import { normalizeScan, originalBox, removeRules, skewAngle } from '../src/features/ocrImage';
import { combineCrops } from '../src/features/ocrRegion';
import { needsReview, plainText } from '../src/features/ocrReview';

const bbox = { x0: 10, y0: 20, x1: 110, y1: 60 };
const word = (text: string, confidence = 92, line = 1): RawWord => ({ text, bbox, confidence, line });
const layer = (...words: RawWord[]) => toLayer({ words }, 220, 100).words;

describe('OCR quality', () => {
  it('keeps numbers, multilingual words and punctuation while rejecting rule fragments', () => {
    const words = layer(word('№'), word('0123'), word('—'), word('¡Sí!'), word('ёж'), word('|||'), word('...###'), word('o', 11), word('?', 23));
    expect(plainText(words)).toBe('№ 0123 — ¡Sí! ёж');
  });

  it('retains a weak long word only in a well-supported line and flags it', () => {
    const words = layer(word('Принято', 15), word('три'), word('копии'), word('Ошибка', 12, 2), word('мусор', NaN));
    expect(plainText(words)).toBe('Принято три копии');
    expect(words.map(needsReview)).toEqual([true, false, false]);
  });

  it('flags mixed scripts and codes without silently changing characters', () => {
    const words = layer(word('АBC'), word('AA-975'), word('Revisión'), word('Ёжик', 75));
    expect(words.map(needsReview)).toEqual([true, true, false, true]);
    expect(plainText(words)).toBe('АBC AA-975 Revisión Ёжик');
  });

  it('copies corrected text in line order, skipping removed words', () => {
    const words = layer(word('One'), word('wrong'), word('Two', 90, 2), word('three', 90, 2));
    words[1].t = ' ';
    words[2].t = ' Corrected ';
    expect(plainText(words)).toBe('One\nCorrected three');
  });

  it('drops empty and outside boxes and clips the padded border', () => {
    expect(layer({ ...word('edge'), bbox: { ...bbox, x0: -4 } })[0].x0).toBe(0);
    expect(layer({ ...word('outside'), bbox: { ...bbox, x0: 250, x1: 300 } })).toHaveLength(0);
  });

  it('maps a selected region into a previously cropped, rotated page', () => {
    const page = { l: 0.1, t: 0.2, r: 0.1, b: 0.2 };
    const area = { l: 0.25, t: 0.1, r: 0.5, b: 0.4 };
    const crop = combineCrops(page, area);
    const result = toLayer({ words: [{ ...word('scan'), bbox: { x0: 0, y0: 0, x1: 10, y1: 20 } }] }, 10, 20, 90, crop);
    expect(result.rot).toBe(90);
    const w = result.words[0];
    expect(w.x0).toBeCloseTo(0.3);
    expect(w.x1).toBeCloseTo(0.5);
    expect(w.y0).toBeCloseTo(0.26);
    expect(w.y1).toBeCloseTo(0.56);
    expect(combineCrops(page)).toEqual(page);
    expect(combineCrops(undefined, area)).toEqual(area);
  });

  it.each([-4, 0, 3])('measures %i degree text baselines', angle => {
    const w = 600, h = 300;
    const pixels = new Uint8Array(w*h).fill(255);
    for (let base = 40; base <= 240; base += 40) {
      for (let x = 70; x < w - 70; x++) {
        const y = base + Math.round((x - 70) * Math.tan(angle * Math.PI / 180));
        if (x % 18 > 4) pixels[y*w + x] = 0;
      }
    }
    expect(Math.abs(skewAngle(pixels, w, h) - angle)).toBeLessThan(0.2);
  });

  it('does not rotate blank pages or interpret long form rules as characters', () => {
    const pixels = new Uint8Array(300 * 300).fill(255);
    pixels.fill(0, 300, 600);
    pixels.fill(0, 900, 915);
    for (let y = 0; y < 300; y++) pixels[300*y + 50] = 0;
    removeRules(pixels, 300, 300);
    expect(pixels[450]).toBe(255);
    expect(pixels[6050]).toBe(255);
    expect(pixels[905]).toBe(0);
    expect(skewAngle(pixels, 300, 300)).toBe(0);
  });

  it('undoes border, scale and rotation at the measured centre of each word', () => {
    const box = originalBox({ x0: 260, x1: 300, y0: 170, y1: 190 }, 5, 2, 200, 180, 160, 120);
    expect((box.x0 + box.x1) / 2).toBeCloseTo(80 + 40 * Math.cos(5 * Math.PI / 180));
    expect((box.y0 + box.y1) / 2).toBeCloseTo(60 + 40 * Math.sin(5 * Math.PI / 180));
    expect(box.x1 - box.x0).toBeCloseTo(20);
    expect(box.y1 - box.y0).toBeCloseTo(10);
  });

  it('handles dark mode, faint paper and transparency without modifying source pixels', () => {
    for (const [bg, ink] of [[15, 235], [180, 108], [245, 55]]) {
      const px = new Uint8ClampedArray(64*64*4);
      for (let i=0; i<4096; i++) {
        const v = i % 64 < 4 ? ink : bg;
        px.set([v, v, v, 255], i*4);
      }
      const gray = normalizeScan(px, 64, 64);
      expect(gray[0]).toBeLessThan(150);
      expect(gray[30]).toBe(255);
      expect(px[0]).toBe(ink);
    }
    expect(normalizeScan(new Uint8ClampedArray(4), 1, 1)[0]).toBe(255);
  });
});
