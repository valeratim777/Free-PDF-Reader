import { describe, expect, it } from 'vitest';
import { filterFiles, mergeFolders, readingProgress } from '../src/features/library';
import { uniqueEntry, isCollected, pruneIds, type RecentFile } from '../src/features/recent';

const sample: RecentFile = { name: 'Ёлки.pdf', size: 12, pages: 10, page: 5, openedAt: 1, thumb: '', id: 'one' };
const files = [
  { ...sample, date: 1, rating: 5, shelf: 'reading' as const },
  { ...sample, date: 3, name: 'Book 10.pdf', id: 'two', size: 11 },
  { ...sample, date: 2, name: 'book 2.pdf', id: 'three', size: 19, rating: 4 },
];
const ids = (items: RecentFile[]) => items.map(f => f.id);

describe('library and folders', () => {
  it('handles Cyrillic case, ё and whitespace', () => {
    expect(ids(filterFiles(files, '  елКИ ', 'date'))).toEqual(['one']);
  });
  it('sorts recent documents without modifying storage order', () => {
    expect(ids(filterFiles(files, '', 'date'))).toEqual(['two', 'three', 'one']);
    expect(ids(files)).toEqual(['one', 'two', 'three']);
  });
  it('sorts by natural filename', () => {
    expect(ids(filterFiles(files, 'bOoK', 'name'))).toEqual(['three', 'two']);
  });
  it('sorts by file size', () => {
    expect(ids(filterFiles(files, '', 'size'))).toEqual(['three', 'one', 'two']);
  });
  it('sorts by rating then date', () => {
    expect(ids(filterFiles(files, '', 'rating'))).toEqual(['one', 'three', 'two']);
  });
  it('shows only books on a selected shelf', () => {
    expect(ids(filterFiles(files, '', 'date', 'reading'))).toEqual(['one']);
    expect(filterFiles(files, '', 'date', 'read')).toEqual([]);
  });
  it('favorite comes before the other files, even when rated lower', () => {
    const pinned = files.map(f => ({ ...f, favorite: f.id === 'two' }));
    expect(ids(filterFiles(pinned, '', 'rating'))).toEqual(['two', 'one', 'three']);
    expect(ids(filterFiles(pinned, '', 'date', 'favorite'))).toEqual(['two']);
  });
  it('avoids evicting favorites, ratings and shelves', () => {
    const entries = [{ ...sample, favorite: true }, { ...files[1], shelf: 'read' as const }, files[2]];
    expect(pruneIds(entries, 0, 0)).toEqual([]);
    expect(pruneIds([{ ...entries[0], favorite: false }], 0, 0)).toEqual(['one']);
    expect(isCollected({ rating: 0, favorite: false })).toBe(false);
  });
  it('keeps distinct folders even if their names match', () => {
    const a = { name: 'Downloads', id: 'primary' };
    const b = { name: 'Downloads', id: 'external' };
    expect(mergeFolders([a, b], b)).toEqual([b, a]);
  });
  it('does not attach a restored session to the wrong cached copy', () => {
    expect(uniqueEntry([sample], sample.name)).toBe('one');
    expect(uniqueEntry([{ ...sample, id: 'another' }, sample], sample.name)).toBeNull();
    expect(uniqueEntry([], sample.name)).toBeNull();
  });
  it('progress tracks last visited page, even after deleting pages', () => {
    expect(readingProgress(sample)).toBe(60);
    expect(readingProgress({ page: 4, pages: 2 })).toBe(100);
  });
});
