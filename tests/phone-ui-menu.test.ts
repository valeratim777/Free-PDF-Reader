import { describe, expect, it } from 'vitest';
import { leafLabels, phoneMenuLayout, PHONE_MENU_MAX, type LayoutItem } from '../src/ui/phoneMenu';

interface I extends LayoutItem<I> {}
const mk = (label: string, extra: Partial<I> = {}): I => ({ label, ...extra });
const group = (title: string, children: I[]): I => ({ label: title, children });
const sample = (): I[] => [
  mk('Open', { id: 'open', section: 'File' }),
  mk('Save'),
  mk('Save as', { id: 'saveAs' }),
  mk('Share', { id: 'share' }),
  mk('Print'),
  mk('Translate', { section: 'Document' }),
  mk('Rotate'),
  mk('Paged', { section: 'View' }),
  mk('Night', { id: 'night' }),
  mk('Help', { section: 'Help' }),
  mk('About'),
];

describe('phoneMenuLayout', () => {
  const pinned = ['open', 'saveAs', 'share', 'night'];
  it('keeps at most 8 top-level entries', () => {
    expect(phoneMenuLayout(sample(), pinned, group).length).toBeLessThanOrEqual(PHONE_MENU_MAX);
  });
  it('loses no item', () => {
    const before = sample().map((i) => i.label).sort();
    expect(leafLabels(phoneMenuLayout(sample(), pinned, group)).sort()).toEqual(before);
  });
  it('puts pinned items first, in the given order', () => {
    expect(phoneMenuLayout(sample(), pinned, group).slice(0, 4).map((i) => i.label)).toEqual(['Open', 'Save as', 'Share', 'Night']);
  });
  it('drops sections left empty and skips missing pinned ids', () => {
    const out = phoneMenuLayout([mk('Open', { id: 'open', section: 'File' }), mk('Help', { section: 'Help' })], ['open', 'share'], group);
    expect(out.map((i) => i.label)).toEqual(['Open', 'Help']);
  });
  it('strips the section marker from items moved into groups', () => {
    const out = phoneMenuLayout(sample(), pinned, group);
    expect(out.find((i) => i.label === 'Open')!.section).toBeUndefined();
    expect(out.find((i) => i.label === 'Document')!.children![0].section).toBeUndefined();
  });
  it('puts items before the first section into a first group', () => {
    expect(phoneMenuLayout([mk('A'), mk('B', { section: 'S' })], [], group).map((i) => i.label)).toEqual(['', 'S']);
  });
});
