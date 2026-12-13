// Exercise the actual bundled JS from a debug or signed Android APK. Only the
// Java transport is simulated, so we can also inject picker failure modes.
// For real Android taps and DocumentsUI, see android-picker.mjs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { extname } from 'node:path';
import { unzipSync } from 'fflate';
import { PHONE, launch, makePdf } from './lib.mjs';

const apk = process.argv[2] || 'android/app/build/outputs/apk/debug/app-debug.apk';
const files = unzipSync(readFileSync(apk), { filter: entry => entry.name.startsWith('assets/public/') });
const types = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.html': 'text/html',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.wasm': 'application/wasm', '.json': 'application/json' };
const pdf = Buffer.from(await makePdf(1));
const { browser, page } = await launch(PHONE);
const errors = [];
let choosers = 0;
try {
  page.setDefaultTimeout(8000);
  page.on('pageerror', e => errors.push(e.message));
  page.on('filechooser', () => choosers++);
  await page.route('**/*', route => {
    const { origin, pathname } = new URL(route.request().url());
    if (origin !== 'https://localhost') return route.abort();
    if (pathname === '/fixture.pdf') return route.fulfill({ contentType: 'application/pdf', body: pdf });
    const path = pathname === '/' ? '/index.html' : pathname;
    const body = files['assets/public' + path];
    if (!body) return route.fulfill({ status: 404 });
    return route.fulfill({ contentType: types[extname(path)] || 'application/octet-stream', body: Buffer.from(body) });
  });
  await page.addInitScript(() => {
    const plugin = (name, methods) => ({
      name, methods: methods.map(name => ({ name, rtype: name === 'addListener' ? 'callback' : 'promise' })),
    });
    window.androidBridge = {};
    window.picks = 0;
    window.Capacitor = {
      DEBUG: true, Plugins: {}, isNativePlatform: () => true,
      convertFileSrc: () => 'https://localhost/fixture.pdf',
      PluginHeaders: [
        plugin('Files', ['addListener', 'takePending', 'listFolders', 'pickPdf', 'keepScreenOn']),
        plugin('ReaderKeys', ['enable']), plugin('Filesystem', ['deleteFile']), plugin('App', ['addListener']),
      ],
      nativeCallback: () => 'listener-1',
      nativePromise: async (name, method) => {
        if (name === 'Files' && method === 'pickPdf') {
          window.picks++;
          return new Promise((resolve, reject) => {
            window.finish = result => result.code ? reject(result) : resolve(result);
          });
        }
        if (method === 'takePending') return { batches: [] };
        if (method === 'listFolders') return { folders: [] };
        return {};
      },
    };
  });

  await page.goto('https://localhost');
  const welcome = page.locator('#welcome .drop-zone button');
  const toolbar = page.locator('#topbar .bar-left button:not(.doc-only)').first();
  const finish = async (count, result) => {
    await page.waitForFunction(n => window.picks >= n, count);
    assert.equal(await page.evaluate(() => window.picks), count);
    await page.evaluate(r => window.finish(r), result);
  };
  const rendered = async name => {
    await page.locator('.file-name', { hasText: name }).waitFor();
    await page.locator('.rendered .pageCanvas').first().waitFor();
  };
  await welcome.tap();
  await welcome.tap();
  await finish(1, { cancelled: true });
  await toolbar.tap();
  await finish(2, { code: 'denied', message: 'Access denied' });
  await page.locator('.toast').first().waitFor();
  assert.equal(await page.locator('.modal').count(), 0);
  await page.locator('#moreActions').tap();
  await page.locator('.menu > .menu-item').first().tap();
  await finish(3, { file: { name: 'native.pdf', path: 'file:///cache/native.pdf', uri: 'content://qa/document',
    mime: 'application/pdf', writable: true } });
  await rendered('native.pdf');
  await toolbar.tap();
  await finish(4, { code: 'UNAVAILABLE', message: 'No handler' });
  const alternate = page.locator('.modal-footer .btn-primary');
  await alternate.waitFor();
  assert.equal(choosers, 0);
  const event = page.waitForEvent('filechooser');
  await alternate.tap();
  await (await event).setFiles({ name: 'alternate.pdf', mimeType: 'application/pdf', buffer: pdf });
  await rendered('alternate.pdf');
  assert.equal(choosers, 1);
  assert.deepEqual(errors, []);
  console.log('APK picker passed: double tap, cancel, denied, retry, native file, explicit fallback and PDF rendering.');
} catch (error) {
  console.error('Calls to Files.pickPdf:', await page.evaluate(() => window.picks), 'page errors:', errors);
  throw error;
} finally {
  await browser.close();
}
