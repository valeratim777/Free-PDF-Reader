import { describe, expect, it } from 'vitest';
import { loadFonts, inputFor, page, pdfOf, textOf } from './scan-ocr-helpers';
import { applyMarks, detectFields, fieldMark, labelFor, vectorBoxes } from '../src/features/formDetect';
import { bestMatch, loadProfile, saveProfile } from '../src/features/profile';
import { buildPdf } from '../src/export/exporter';
import { store } from '../src/store';

const field = { x: 120, y: 80, w: 200, h: 20 };
const pixels = () => {
  const img = { width: 600, height: 800, data: new Uint8ClampedArray(600 * 800 * 4).fill(255) };
  const rect = (x: number, y: number, w: number, h: number) => {
    for (let i = 0; i < w; i++)
      for (let j = 0; j < h; j++)
        if (!i || !j || i === w - 1 || j === h - 1) {
          const index = ((y + j) * 600 + x + i) * 4;
          img.data.fill(0, index, index + 3);
        }
  };
  return { image: img as ImageData, rect };
};
describe('flat forms', () => {
  it('handles saved and restored coordinate systems in an operator list', () => {
    const ops = {
      fnArray: [10, 12, 91, 11, 91],
      argsArray: [null, [1, 0, 0, -1, 120, 100], [20, [], [0, 0, 200, 20]], null, [20, [], [10, 50, 200, 50]]],
    };
    const paths = vectorBoxes(ops, (x, y) => [x, y]);
    expect(paths[0]).toEqual(field);
    expect(paths[1]).toEqual({ x: 10, y: 50, w: 190, h: 0 });
    expect(detectFields(pixels().image, paths)).toHaveLength(2);
  });
  it('finds a checkbox, a rectangle and a single rule in order without doubles', () => {
    const { image, rect } = pixels();
    rect(120, 80, 200, 20);
    rect(60, 200, 16, 16);
    rect(100, 50, 220, 1);
    const boxes = detectFields(image, [field]);
    expect(boxes.map((b) => b.check)).toEqual([false, false, true]);
  });
  it('ignores a filled box', () => {
    const { image, rect } = pixels();
    rect(120, 80, 200, 20);
    rect(130, 87, 54, 4);
    expect(detectFields(image)).toHaveLength(0);
  });
  it('picks the nearest label to the left', () => {
    expect(
      labelFor(field, [
        { x: 10, y: 80, w: 30, h: 18, text: 'a' },
        { x: 65, y: 80, w: 45, h: 18, text: 'b' },
      ])
    ).toBe('b');
  });
  it('picks an aligned label above', () => {
    expect(labelFor(field, [{ x: 119, y: 62, w: 30, h: 16, text: 'Телефон' }])).toBe('Телефон');
  });
  it('makes a single undoable commit and saves the values in PDF', async () => {
    loadFonts();
    store.reset();
    const p = page();
    store.state.pages = [p];
    const vp = { rotation: 0, convertToPdfPoint: (x: number, y: number) => [x, 800 - y] };
    const marks = ['Анна', '✔'].map((value, i) => fieldMark(p.id, { ...field, y: 80 + 50 * i }, vp, value, 4));
    applyMarks(p.id, marks);
    expect(store.past).toHaveLength(1);
    const input = await inputFor(await pdfOf(), [p]);
    input.state.anns = store.state.anns;
    const [text] = await textOf(await buildPdf(input));
    expect(text).toContain('Анна');
    expect(text).toContain('✔');
    store.undo();
    expect(store.state.anns).toHaveLength(0);
    store.reset();
  });
});
describe('local profile', () => {
  it.each([
    ['Фамилия', 'pfLast'],
    ['LastName', 'pfLast'],
    ['Имя', 'pfFirst'],
    ['e-mail address', 'pfEmail'],
    ['Дата рождения', 'pfBirth'],
    ['Phone number', 'pfTel'],
    ['Home address', 'pfAddress'],
    ['Middle name', 'pfMiddle'],
  ])('matches %s', (label, name) => {
    expect(bestMatch(label)).toBe(name);
  });
  it('saves and erases without retaining a cached copy', () => {
    let saved: string | null = null;
    const db = { getItem: () => saved, setItem: (_: string, s: string) => (saved = s), removeItem: () => (saved = null) };
    const data = { pfFirst: 'Alice', extras: [{ name: 'Name', value: 'A' }] };
    expect(saveProfile(data, db)).toBe(true);
    expect(loadProfile(db)).toEqual(data);
    expect(saveProfile(null, db)).toBe(true);
    expect(saved).toBeNull();
    expect(loadProfile(db)).toEqual({});
  });
  it('tolerates corrupted data and unavailable storage', () => {
    const db = {
      getItem: () => 'x',
      setItem: () => {
        throw Error('Quota');
      },
      removeItem: () => {},
    };
    expect(loadProfile(db)).toEqual({});
    expect(saveProfile({ pfLast: 'a' }, db)).toBe(false);
  });
});
