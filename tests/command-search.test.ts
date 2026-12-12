import { expect, it } from 'vitest';
import { matchCommands, type Command } from '../src/ui/commandSearch';

type Item = Command & { children?: Item[] };
const scan = { label: 'Распознать текст', keywords: 'OCR' };
const items: Item[] = [
  { label: 'Сохранить', hint: 'Ctrl+S' },
  { label: 'Документ', children: [scan, { label: 'Объём файла' }] },
];

it('finds an action inside a collapsed group by acronym and partial words', () => {
  expect(matchCommands(items, ' ocr  ТЕК ')).toEqual([scan]);
  expect(matchCommands(items, 'объем')).toEqual([items[1].children![1]]);
});
it('keeps the original action and order, omitting group buttons', () => {
  expect(matchCommands(items, '')[1]).toBe(scan);
  expect(matchCommands(items, 'документ')).toEqual([]);
  expect(matchCommands(items, 'CTRL+S')).toEqual([items[0]]);
});
