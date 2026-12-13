import { mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { PDFDocument } from '@cantoo/pdf-lib';

export const LINES = [
  'Договор поставки номер сто двадцать три',
  'Покупатель оплачивает товар в течение десяти дней',
  'The quick brown fox jumps over the lazy dog',
  'Invoice total payable within thirty days',
  'Mañana viajaremos a España con nuestros amigos',
  '¿Dónde está la estación de tren más cercana?',
];

export async function scanFixture(page) {
  const png = await page.evaluate((lines) => {
    const c = document.createElement('canvas');
    c.width = 1240;
    c.height = 1754;
    const x = c.getContext('2d');
    x.fillStyle = '#fff';
    x.fillRect(0, 0, c.width, c.height);
    x.fillStyle = '#111';
    x.font = '24px Arial, Helvetica, sans-serif';
    lines.forEach((l, i) => x.fillText(l, 80, 140 + i * 70));
    return c.toDataURL('image/png').split(',')[1];
  }, LINES);
  const doc = await PDFDocument.create();
  const img = await doc.embedPng(Buffer.from(png, 'base64'));
  const p = doc.addPage([595, 842]);
  p.drawImage(img, { x: 0, y: 0, width: 595, height: 842 });
  const path = join(mkdtempSync(join(tmpdir(), 'ocr-')), 'scan.pdf');
  writeFileSync(path, await doc.save());
  return path;
}
