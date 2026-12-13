import { pageInfo, pageProxy, shownPage } from '../pages';
import { store } from '../store';
import type { Annotation, DocPage } from '../model';
import { pageBlocks, type TextBlock, type TextItemIn, type TextStyleIn } from '../translate/layout';

export interface Paragraph {
  text: string;
  heading: boolean;
  y?: number;
}

// Split at vertical gutters. Headings that span the page separate groups of columns.
function readingOrder(blocks: TextBlock[]): TextBlock[] {
  const x = [...blocks].sort((a, b) => a.u0 - b.u0);
  const groups: TextBlock[][] = [];
  let right = -Infinity;
  for (const b of x) {
    if (b.u0 - right > b.size) groups.push([]);
    groups[groups.length - 1].push(b);
    right = Math.max(right, b.u1);
  }
  return groups.flatMap((column) => column.sort((a, b) => b.top - a.top || a.u0 - b.u0));
}

export function paragraphs(items: TextItemIn[], styles: Record<string, TextStyleIn> = {}, crop?: number[]): Paragraph[] {
  const blocks = pageBlocks(items, styles, crop);
  const sizes = blocks.flatMap(b => b.lines.map(l => l.size)).sort((a, b) => a - b);
  const body = sizes[Math.floor((sizes.length - 1) / 2)];
  const isHeading = (b: TextBlock) => b.size >= 1.25 * body;
  const ordered: TextBlock[] = [];
  const group: TextBlock[] = [];
  // For mixed rotations, keep the author's order.
  if (blocks.some(b => b.rot !== 0)) ordered.push(...blocks);
  else {
    for (const b of blocks.sort((a, b) => b.top - a.top)) {
      if (isHeading(b)) ordered.push(...readingOrder(group.splice(0)), b);
      else group.push(b);
    }
    ordered.push(...readingOrder(group));
  }
  return ordered.map(b => ({ text: b.text, heading: isHeading(b), y: b.rect.y2 }));
}

/** Current page first, then up to two neighbors in each direction. */
export function nearby(current: number, count: number): number[] {
  return [current, current + 1, current - 1, current + 2, current - 2].filter(i => i >= 0 && i < count);
}

export const speeds = [12, 24, 40, 64, 96]; // CSS pixels per second

export function pageTurn(current: number, count: number, direction: 1 | -1, spread: boolean): number {
  const target = spread ? current - (current % 2) + direction * 2 : current + direction;
  return target < 0 || target >= count ? current : target;
}

// Never expose text under a redaction, even before the edited PDF is saved.
export function hiddenPages(annotations: Pick<Annotation, 'type' | 'pageId' | 'generated'>[] = store.state.anns): Set<string> {
  // The translator's own backing rectangles are part of the translated text layer.
  const covered = annotations.filter(a => a.type === 'redact' || (a.type === 'whiteout' && a.generated !== 'translation'));
  return new Set(covered.map(a => a.pageId));
}

export async function pageParagraphs(page: DocPage): Promise<Paragraph[]> {
  const { items, styles } = await pageProxy(shownPage(page)).getTextContent();
  const [x0, y0, x1, y1] = pageInfo(page).view;
  const text = items.filter(item => {
    if (!('str' in item)) return false;
    const [, , , , x, y] = item.transform;
    return x >= x0 && x <= x1 && y >= y0 && y <= y1;
  });
  const result = paragraphs(text as TextItemIn[], styles, page.crop ? [x0, y0, x1, y1] : undefined);
  if (!result.length && !page.crop && page.ocr?.words.length) {
    return [{ text: page.ocr.words.map(word => word.t).join(' '), heading: false }];
  }
  return result;
}
