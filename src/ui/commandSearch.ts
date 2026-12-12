/** Search the same available actions as the menu, including collapsed phone sections. */
export interface Command {
  label: string;
  hint?: string;
  keywords?: string;
}

function normalize(s: string): string {
  return s.toLowerCase().replace(/ё/g, 'е').trim();
}

export function matchCommands<T extends Command & { children?: T[] }>(items: T[], query: string): T[] {
  const tokens = normalize(query).split(/\s+/);
  const hits: T[] = [];
  for (const item of items) {
    if (item.children) {
      hits.push(...matchCommands(item.children, query));
      continue;
    }
    const text = normalize([item.label, item.hint, item.keywords].join(' '));
    if (tokens.every((token) => text.includes(token))) hits.push(item);
  }
  return hits;
}
