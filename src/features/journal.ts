/** The year belongs to the reader's calendar, not UTC or the date a PDF was last opened. */
export function completionYear(read: boolean, previous: number | undefined, year: number): number | undefined {
  return read ? previous ?? year : undefined;
}

export function finishedCount(files: { shelf?: string; finishedYear?: number }[], year: number): number {
  return files.filter(file => file.shelf === 'read' && file.finishedYear === year).length;
}

export function parseGoal(value: string): number | null {
  const clean = value.trim();
  if (!clean) return 0;
  return /^[1-9]\d{0,3}$/.test(clean) ? Number(clean) : null;
}

export function journalText(entries: { name: string; shelf?: string; rating?: number; note?: string; finishedYear?: number }[]): string {
  return entries.filter(entry => entry.shelf || entry.rating || entry.note).map(entry => {
    const details = [entry.shelf, entry.finishedYear, entry.rating && `★ ${entry.rating}/5`].filter(Boolean).join(' · ');
    return [entry.name, details, entry.note].filter(Boolean).join('\n');
  }).join('\n\n');
}
