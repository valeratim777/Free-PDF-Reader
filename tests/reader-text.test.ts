import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { DOMParser } from '@xmldom/xmldom';
import { buildDocx } from '../src/export/docx';
import { hiddenPages, nearby, pageTurn, paragraphs, speeds } from '../src/viewer/reflow';

const run = (str: string, x: number, y: number, size = 12) => ({
  str, transform: [size, 0, 0, size, x, y], width: 90, height: size,
});

describe('reading order', () => {
  it('identifies larger headings', () => {
    const p = paragraphs([run('First', 5, 800, 22), run('Text', 5, 760)]);
    expect(p.map(x => x.heading)).toEqual([true, false]);
    expect(p[0].y).toBeGreaterThan(800);
  });
  it('keeps list items separate', () => {
    expect(paragraphs([run('1. One', 0, 300), run('2. Two', 0, 285)])).toHaveLength(2);
  });
  it('joins a split word', () => {
    expect(paragraphs([run('ото-', 0, 300), run('бражение', 0, 285)])[0].text).toBe('отображение');
  });
  it('reads down columns instead of across rows', () => {
    const p = paragraphs([run('B', 0, 400), run('A', 0, 500), run('C', 200, 500), run('D', 200, 400)]);
    expect(p.map(x => x.text)).toEqual(['A', 'B', 'C', 'D']);
  });
  it('omits sensitive pages but allows translations', () => {
    const hidden = hiddenPages([
      { type: 'whiteout', pageId: 'private' },
      { type: 'redact', pageId: 'sensitive' },
      { type: 'whiteout', pageId: 'translated', generated: 'translation' },
      { type: 'highlight', pageId: 'ordinary' },
    ]);
    expect([...hidden]).toEqual(['private', 'sensitive']);
  });
  it('leaves scans for the renderer', () => expect(paragraphs([])).toEqual([]));
});

describe('Word export', () => {
  const files = unzipSync(buildDocx([{ heading: true, text: 'Часть I' }, { heading: false, text: 'a & b < c > \x00😀' }]));
  it('includes required package parts', () => {
    expect(Object.keys(files)).toEqual(['[Content_Types].xml', '_rels/.rels', 'word/document.xml']);
    expect(strFromU8(files['_rels/.rels'])).toContain('Target="word/document.xml"');
  });
  it('writes valid XML and preserves characters and heading structure', () => {
    const text = Object.values(files).map(buffer =>
      new DOMParser().parseFromString(strFromU8(buffer), 'application/xml').documentElement!.textContent);
    expect(text).toEqual(['', '', 'Часть Ia & b < c > 😀']);
    expect(strFromU8(files['word/document.xml'])).toContain('<w:outlineLvl');
  });
});

describe('reader navigation', () => {
  it('limits rendered pages on long documents', () => expect(nearby(149, 200)).toEqual([149, 150, 148, 151, 147]));
  it('clips the page window at the ends', () => {
    expect(nearby(0, 1)).toEqual([0]);
    expect(nearby(8, 9)).toEqual([8, 7, 6]);
  });
  it('provides five increasing speeds', () => {
    expect(speeds).toHaveLength(5);
    expect(speeds.every((v, i) => v > (speeds[i - 1] ?? 0))).toBe(true);
  });
  it('turns whole spreads from either page', () => {
    expect(pageTurn(1, 5, 1, true)).toBe(2);
    expect(pageTurn(2, 5, 1, true)).toBe(4);
    expect(pageTurn(3, 5, -1, true)).toBe(0);
    expect(pageTurn(3, 5, -1, false)).toBe(2);
  });
  it('stops at the final spread', () => expect(pageTurn(2, 4, 1, true)).toBe(2));
});
