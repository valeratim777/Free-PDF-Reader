import { describe, expect, it } from 'vitest';
import { looksLikePdf } from '../src/features/documents';
import { HINT_MS, menuPosition, shouldDismissToast } from '../src/ui/dom';

const none = { top: 0, right: 0, bottom: 0, left: 0 };
const phone = { width: 390, height: 844 };
const bars = { top: 24, right: 0, bottom: 48, left: 0 };
const desktop = { width: 1280, height: 800 };
const rect = (left: number, top: number, w = 40, h = 40) => ({ left, top, right: left + w, bottom: top + h });

describe('menuPosition', () => {
  it('phone with bars: menu under the ⋮ button at the top right stays inside the free area', () => {
    const p = menuPosition(rect(346, 30), 220, 300, phone, bars);
    expect(p.top).toBe(74);
    expect(p.left).toBe(390 - 220 - 8);
  });
  it('phone: never starts under the status bar', () => {
    const p = menuPosition(rect(346, 0), 220, 300, phone, bars);
    expect(p.top).toBeGreaterThanOrEqual(8 + bars.top);
  });
  it('phone: menu near the bottom edge flips above the anchor and stays over the navigation bar', () => {
    const p = menuPosition(rect(300, 780), 200, 200, phone, bars);
    expect(p.top).toBe(780 - 200 - 4);
    expect(p.top + 200).toBeLessThanOrEqual(844 - 8 - bars.bottom);
  });
  it('phone: anchor inside the bottom bar area still keeps the menu above the navigation bar', () => {
    const p = menuPosition(rect(300, 830), 200, 200, phone, bars);
    expect(p.top + 200).toBeLessThanOrEqual(844 - 8 - bars.bottom);
  });
  it('long menu (taller than the free area) is pinned to the top of the free area', () => {
    const p = menuPosition(rect(346, 30), 220, 2000, phone, bars);
    expect(p.top).toBe(8 + bars.top);
  });
  it('desktop 1280×800 without bars: opens below the anchor, right edge aligned', () => {
    const p = menuPosition(rect(1200, 10), 240, 320, desktop, none);
    expect(p).toEqual({ left: 1240 - 240, top: 54 });
  });
  it('desktop: menu near the bottom flips above', () => {
    const p = menuPosition(rect(600, 760), 240, 320, desktop, none);
    expect(p.top).toBe(760 - 320 - 4);
  });
  it('left edge: anchor near the left border keeps menu at the border margin', () => {
    const p = menuPosition(rect(4, 10, 40, 40), 240, 200, desktop, none);
    expect(p.left).toBe(8);
  });
  it('side insets (landscape cutout) are respected', () => {
    const p = menuPosition(rect(800, 10), 240, 200, { width: 844, height: 390 }, { top: 0, right: 40, bottom: 0, left: 40 });
    expect(p.left + 240).toBeLessThanOrEqual(844 - 8 - 40);
  });
});

describe('hint dismissal', () => {
  it('hint lives 4.5 s', () => expect(HINT_MS).toBe(4500));
  it('timer ends any toast', () => {
    for (const k of ['info', 'error', 'success'] as const) expect(shouldDismissToast(k, 'timer')).toBe(true);
  });
  it('a tap or a dialog removes only plain information', () => {
    for (const c of ['tap', 'dialog'] as const) {
      expect(shouldDismissToast('info', c)).toBe(true);
      expect(shouldDismissToast('error', c)).toBe(false);
      expect(shouldDismissToast('success', c)).toBe(false);
    }
  });
  it('an opened menu clears every toast', () => {
    for (const k of ['info', 'error', 'success'] as const) expect(shouldDismissToast(k, 'menu')).toBe(true);
  });
});

describe('non-PDF files arriving as octet-stream', () => {
  const enc = (x: string) => new TextEncoder().encode(x);
  it('a real PDF header passes', () => expect(looksLikePdf(enc('%PDF-1.7\n...'))).toBe(true));
  it('a ZIP/JPEG/text is rejected, so the app shows the "not a PDF" message', () => {
    expect(looksLikePdf(new Uint8Array([0x50, 0x4b, 3, 4]))).toBe(false);
    expect(looksLikePdf(new Uint8Array([0xff, 0xd8, 0xff]))).toBe(false);
    expect(looksLikePdf(enc('hello world'))).toBe(false);
  });
});
