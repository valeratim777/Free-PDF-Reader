import { expect, it } from 'vitest';
import { completionYear, finishedCount, journalText, parseGoal } from '../src/features/journal';

it('does not count a review of last year’s book as a new finish', () => {
  expect(completionYear(true, 2025, 2026)).toBe(2025);
  expect(completionYear(false, 2025, 2026)).toBeUndefined();
  expect(completionYear(true, undefined, 2026)).toBe(2026);
  expect(finishedCount([
    { shelf: 'read', finishedYear: 2026 }, { shelf: 'read', finishedYear: 2025 },
    { shelf: 'reading' }, { shelf: 'want' }, {},
  ], 2026)).toBe(1);
});

it('accepts a whole goal or clearing the goal', () => {
  expect(parseGoal(' 12 ')).toBe(12);
  expect(parseGoal('')).toBe(0);
  for (const bad of ['0', '-1', '1.2', '1e2', '10000', 'abc']) expect(parseGoal(bad)).toBeNull();
});

it('only exports deliberate reading entries and keeps notes as plain text', () => {
  const result = journalText([
    { name: 'Письмо.pdf' },
    { name: 'Книга.pdf', shelf: 'Прочитано', rating: 5, finishedYear: 2026, note: 'стр. 9\n<idea>' },
    { name: 'Book.pdf', rating: 0, note: 'Review' },
  ]);
  expect(result).toBe('Книга.pdf\nПрочитано · 2026 · ★ 5/5\nстр. 9\n<idea>\n\nBook.pdf\nReview');
});
