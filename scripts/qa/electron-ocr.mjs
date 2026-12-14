// Run from the repository root after npm run build. A fresh Electron profile
// keeps the developer's files, settings and pending updates out of this check.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron } from 'playwright';
import { LINES } from './scan-fixture.mjs';

const profile = mkdtempSync(join(tmpdir(), 'reader-electron-'));
const out = 'release/electron-ocr';
mkdirSync(out, { recursive: true });
const app = await electron.launch({ args: ['--user-data-dir=' + profile, '.'], timeout: 60000 });
const errors = [];
let page;
try {
  page = await app.firstWindow();
  page.setDefaultTimeout(25000);
  page.on('pageerror', e => errors.push(e.message));
  // Disable external access in the renderer. The bundled OCR must still run.
  await page.route(/^https?:/, route => route.abort());
  await page.locator('.ocr-from-photo').waitFor();
  assert.equal(new URL(page.url()).protocol, 'app:');
  assert.equal((await page.evaluate(() => window.desktop.appInfo())).platform, process.platform);
  const bytes = await page.evaluate(lines => {
    const canvas = document.createElement('canvas');
    canvas.width = 1100;
    canvas.height = 700;
    const c = canvas.getContext('2d');
    c.fillStyle = '#fff';
    c.fillRect(0, 0, canvas.width, canvas.height);
    c.fillStyle = '#222';
    c.font = '32px sans-serif';
    lines.forEach((s, i) => c.fillText(s, 45, 80 + 85 * i));
    return canvas.toDataURL('image/png').split(',')[1];
  }, LINES);
  const [dialog] = await Promise.all([page.waitForEvent('filechooser'), page.locator('.ocr-from-photo').click()]);
  await dialog.setFiles({ name: 'scan.png', mimeType: 'image/png', buffer: Buffer.from(bytes, 'base64') });
  const languages = page.locator('.ocr-lang input');
  for (let i = 0; i < 3; i++) await languages.nth(i).check();
  await page.locator('.modal-footer .btn-primary').click();
  await page.locator('.ocr-review').waitFor({ timeout: 120000 });
  await page.locator('.ocr-words button', { hasText: /Договор/i }).first().click();
  await page.locator('.ocr-edit input').fill('Контракт');
  await page.screenshot({ path: out + '/review.png' });
  await page.locator('.modal-footer .btn-primary').click();
  await page.waitForFunction(() => {
    const text = document.querySelector('.rendered .textLayer')?.textContent ?? '';
    return /Контракт/.test(text) && /quick/i.test(text) && /estación/i.test(text) && !/Договор/i.test(text);
  });
  assert.deepEqual(errors, []);
  await page.screenshot({ path: out + '/result.png' });
  console.log('::notice::PASS Electron ' + process.platform + ' — opened a scan, ran offline OCR, corrected a word and verified all three languages in PDF.js');
} catch (error) {
  const ui = await page?.locator('body').innerText({ timeout: 3000 }).catch(() => '');
  await page?.screenshot({ path: out + '/failure.png', timeout: 5000 }).catch(() => {});
  const reason = [error.message, ...errors, ui?.slice(-400)].join(' ').replace(/[\r\n]/g, ' ').slice(0, 1400);
  console.error('::error::' + reason);
  throw error;
} finally {
  // Only test documents in this dedicated process. Avoid the native save dialog.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach(w => w.destroy())).catch(() => {});
  if (!app.process().exitCode) await app.close().catch(() => {});
}
