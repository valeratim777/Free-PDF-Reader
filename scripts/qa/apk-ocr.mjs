// Run the packaged worker in Chromium against the assets as shipped, without
// a development server. Only the Capacitor platform flag is simulated.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname } from 'node:path';
import { unzipSync } from 'fflate';
import { PHONE, launch, openFixture } from './lib.mjs';
import { scanFixture } from './scan-fixture.mjs';

const apk = process.argv[2] || 'android/app/build/outputs/apk/debug/app-debug.apk';
const files = unzipSync(readFileSync(apk), { filter: (entry) => entry.name.startsWith('assets/public/') });
const types = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.html': 'text/html',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.wasm': 'application/wasm', '.json': 'application/json' };
const requests = [];
const server = createServer((req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  const path = pathname === '/' ? '/index.html' : pathname;
  const file = files['assets/public' + path];
  if (path.startsWith('/ocr/')) requests.push(path);
  res.writeHead(file ? 200 : 404, { 'Content-Type': types[extname(path)] || 'application/octet-stream' });
  res.end(file);
});
const { browser, page } = await launch(PHONE);
try {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.context().route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.protocol === 'blob:' || url.protocol === 'data:' || url.origin === origin) return route.continue();
    errors.push('External resource ' + url.origin);
    return route.abort();
  });
  await page.goto(origin);
  await openFixture(page, await scanFixture(page));
  await page.locator('#moreActions').click();
  await page.locator('.command-filter input').fill('ocr');
  await page.locator('.menu-item').click();
  const languages = page.locator('.ocr-lang input');
  for (let i = 0; i < 3; i++) await languages.nth(i).check();
  await page.evaluate(() => { window.Capacitor = { DEBUG: true, isNativePlatform: () => true }; });
  await page.locator('.modal-footer .btn-primary').click();
  await page.locator('.ocr-review').waitFor({ timeout: 120000 });
  await page.locator('.modal-footer .btn-primary').click();
  await page.locator('.toast', { hasText: 'Распознано' }).waitFor({ timeout: 120000 });
  await page.evaluate(() => { delete window.Capacitor; });
  for (const lang of ['rus', 'eng', 'spa']) assert.ok(requests.includes('/ocr/lang/' + lang + '.traineddata'), requests.join(', '));
  const layer = page.locator('.page .textLayer').first();
  for (const word of ['Договор', 'quick', 'estación']) await layer.getByText(word, { exact: false }).first().waitFor();
  assert.deepEqual(errors, []);
  console.log('APK OCR recognized Russian, English and Spanish using the packaged assets.');
} finally {
  await browser.close();
  server.close();
}
