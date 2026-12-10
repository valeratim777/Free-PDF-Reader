// Short "⋮" menu for phones: a few pinned items on top, everything else in expandable sections.

/** The part of a menu item the layout cares about. */
export interface LayoutItem<T> {
  id?: string;
  label: string;
  section?: string;
  children?: T[];
}

/** Most items the phone menu shows at its top level. */
export const PHONE_MENU_MAX = 8;

/**
 * Splits a flat menu (sections start at items that carry `section`) into a short top level:
 * the `pinned` items (by id, in that order) followed by one expandable entry per non-empty section.
 * Nothing is dropped: every input item ends up either on top or inside its section.
 */
export function phoneMenuLayout<T extends LayoutItem<T>>(items: T[], pinned: string[], group: (title: string, children: T[]) => T): T[] {
  const top = new Map<string, T>();
  const groups: { title: string; list: T[] }[] = [];
  for (const it of items) {
    if (it.section || !groups.length) groups.push({ title: it.section ?? '', list: [] });
    const plain = it.section ? { ...it, section: undefined } : it;
    if (it.id && pinned.includes(it.id) && !top.has(it.id)) top.set(it.id, plain);
    else groups[groups.length - 1].list.push(plain);
  }
  const out: T[] = pinned.flatMap((id) => (top.has(id) ? [top.get(id)!] : []));
  for (const g of groups) if (g.list.length) out.push(group(g.title, g.list));
  return out;
}

/** All leaf items reachable in a layout (used to check that nothing got lost). */
export function leafLabels<T extends LayoutItem<T>>(items: T[]): string[] {
  return items.flatMap((i) => (i.children ? leafLabels(i.children) : [i.label]));
}
