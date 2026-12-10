import { describe, expect, it } from 'vitest';
import { pruneIds, type RecentFile } from '../src/features/recent';

const r = (id: string, openedAt: number, size = 1000, uri?: string): RecentFile => ({ id, name: id, size, pages: 1, page: 0, openedAt, thumb: '', uri });
const MB = 1024 * 1024;

describe('recent files cache', () => {
  it('keeps the newest N', () => {
    const list = Array.from({ length: 13 }, (_, i) => r(`f${i}`, i));
    expect(pruneIds(list, 10).sort()).toEqual(['f0', 'f1', 'f2']);
  });
  it('drops the oldest when copies exceed the total', () => {
    const list = [r('old', 1, 120 * MB), r('mid', 2, 60 * MB), r('new', 3, 40 * MB)];
    expect(pruneIds(list, 10, 200 * MB)).toEqual(['old']);
  });
  it('a big file kept only by its address takes no room', () => {
    const list = [r('big', 2, 180 * MB, 'content://x/big'), r('small', 1, 30 * MB)];
    expect(pruneIds(list, 10, 200 * MB)).toEqual([]);
  });
});
