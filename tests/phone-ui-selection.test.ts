import { describe, expect, it } from 'vitest';
import { selectionBarPosition } from '../src/ui/selectionBar';

const win = { width: 390, height: 844 };
const box = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom });

describe('selectionBarPosition', () => {
  it('centres above the selection', () => {
    const p = selectionBarPosition(box(150, 300, 250, 320), 200, 40, win);
    expect(p).toEqual({ left: 100, top: 250 });
  });
  it('flips below when there is no room above', () => {
    const p = selectionBarPosition(box(150, 20, 250, 40), 200, 40, win);
    expect(p.top).toBeGreaterThan(40);
  });
  it('stays inside the window at both side edges', () => {
    expect(selectionBarPosition(box(0, 300, 20, 320), 300, 40, win).left).toBe(8);
    expect(selectionBarPosition(box(370, 300, 390, 320), 300, 40, win).left).toBe(82);
  });
  it('never goes under the bottom bar inset', () => {
    const p = selectionBarPosition(box(150, 830, 250, 840), 200, 40, win, { top: 0, bottom: 30 });
    expect(p.top + 40).toBeLessThanOrEqual(844 - 8 - 30);
  });
  it('respects the top inset', () => {
    expect(selectionBarPosition(box(150, 10, 250, 20), 200, 40, win, { top: 24, bottom: 0 }).top).toBeGreaterThanOrEqual(32);
  });
  it('a two-row bar as wide as the window (374 px of 390) sits at the left margin, fully inside', () => {
    const p = selectionBarPosition(box(150, 300, 250, 320), 374, 92, win);
    expect(p.left).toBe(8);
    expect(p.left + 374).toBeLessThanOrEqual(390 - 8);
  });
});
