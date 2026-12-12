// QA for scan-ocr: real OCR on a generated scan (ru + en + es), network log, search in the
// recognized document, scanner edge editor, crop dialog; screenshots at 390 and 1280 px.
//
//   node scripts/qa/feat-scan-ocr.mjs [docs/reports/feat-scan-ocr]
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { PDFDocument } from '@cantoo/pdf-lib';
import { DESKTOP, PHONE, URL_BASE, freshLoad, launch, openFixture, withServer } from './lib.mjs';

const dir = process.argv[2] || 'docs/reports/feat-scan-ocr';
mkdirSync(`${dir}/shots`, { recursive: true });
const LINES = [
  'Договор поставки номер сто двадцать три',
  'Покупатель оплачивает товар в течение десяти дней',
  'The quick brown fox jumps over the lazy dog',
  'Invoice total payable within thirty days',
  'Mañana viajaremos a España con nuestros amigos',
  '¿Dónde está la estación de tren más cercana?',
];
const WORDS = LINES.join(' ').split(/\s+/);
const norm = (w) => w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

const requests = [];
const results = { ocr: null, time: null };
const log = (...a) => console.log(...a);

async function scanFixture(page) {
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
  const path = join(tmpdir(), 'ocr-scan.pdf');
  writeFileSync(path, await doc.save());
  return path;
}

/** A photo: dark table, slightly turned light sheet with text. */
async function photo(page) {
  assert.equal(ext.length, 0);
  const b64 = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 900;
    c.height = 1200;
    const x = c.getContext('2d');
    x.fillStyle = '#3a3128';
    x.fillRect(0, 0, 900, 1200);
    x.save();
    x.translate(450, 600);
    x.rotate(-0.08);
    x.fillStyle = '#f2efe6';
    x.fillRect(-340, -480, 680, 960);
    x.fillStyle = '#222';
    x.font = '34px Arial';
    for (let i = 0; i < 12; i++) x.fillText('Sample scanned line ' + (i + 1), -290, -380 + i * 60);
    x.restore();
    return c.toDataURL('image/jpeg', 0.9).split(',')[1];
  });
  const path = join(tmpdir(), 'ocr-photo.jpg');
  writeFileSync(path, Buffer.from(b64, 'base64'));
  return path;
}

async function clickMenu(page, label) {
  await page.locator('#topbar button[aria-label="Ещё"]').first().click();
  await page.evaluate(() => document.querySelectorAll('.menu [aria-expanded="false"]').forEach((b) => b.click()));
  await page.locator('.menu .menu-item', { hasText: label }).first().click();
}

const shots = [];
await withServer(async () => {
  for (const [prof, tag] of [[PHONE, 'p'], [DESKTOP, 'd']]) {
    const { browser, page } = await launch({ ...prof, deviceScaleFactor: 1 });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('request', (r) => requests.push({ tag, url: r.url(), t: Date.now() }));
    const snap = async (name, label) => {
      await page.waitForTimeout(400);
      const f = `${dir}/shots/${tag}-${name}.png`;
      await page.screenshot({ path: f });
      shots.push({ f, label: `${prof.name}: ${label}`, wide: tag === 'd' });
    };
    await freshLoad(page);
    const scan = await scanFixture(page);
    await openFixture(page, scan);
    const before = requests.filter((r) => r.tag === tag && /\/ocr\//.test(r.url)).length;
    log(`[${tag}] OCR files requested before pressing the button: ${before}`);
    assert.equal(before, 0);
    await clickMenu(page, 'Распознать текст');
    await page.locator('.modal').waitFor();
    // all three languages
    const boxes = page.locator('.ocr-lang input');
    for (let i = 0; i < 3; i++) if (!(await boxes.nth(i).isChecked())) await boxes.nth(i).check();
    await snap('ocr-dialog', 'диалог «Распознать текст»');
    const t0 = Date.now();
    await page.locator('.modal-footer button, .modal .btn.primary, .modal button.primary').filter({ hasText: 'Распознать' }).first().click();
    await page.locator('.ocr-bar').waitFor({ timeout: 20000 });
    await page.waitForTimeout(100);
    await snap('ocr-progress', 'распознавание с прогрессом');
    await page.locator('.toast', { hasText: 'Распознано' }).waitFor({ timeout: 240000 });
    const ms = Date.now() - t0;
    const words = await page.evaluate(async () => {
      const { store } = await import('/src/store.ts');
      return (store.state.pages[0].ocr?.words ?? []).map((w) => w.t);
    });
    const got = new Set(words.map(norm));
    const hit = WORDS.filter((w) => got.has(norm(w))).length;
    log(`[${tag}] OCR: ${hit}/${WORDS.length} words = ${((hit / WORDS.length) * 100).toFixed(1)} %, ${ms} ms, ${words.length} words found`);
    assert.ok(hit >= WORDS.length * 0.9);
    if (tag === 'p') results.ocr = `${hit}/${WORDS.length}`;
    if (tag === 'p') results.time = ms;
    // search in the recognized document
    await page.locator('button[aria-label^="Поиск"]:visible').first().click();
    const q = page.locator('input[type=search]').first();
    await q.fill('estación');
    await q.press('Enter');
    await page.waitForTimeout(1200);
    const count = await page.locator('.search-count').first().innerText().catch(() => '');
    log(`[${tag}] search "estación": ${count}`);
    assert.match(count, /1\s*\/\s*1/);
    await snap('ocr-search', `поиск «estación» в распознанном документе (${count})`);
    // saved file carries the text (invisible, mode 3)
    const saved = await page.evaluate(async () => {
      const { buildPdf } = await import('/src/export/exporter.ts');
      const { store } = await import('/src/store.ts');
      const { pageInfo } = await import('/src/pages.ts');
      const bytes = await buildPdf({ state: store.state, sources: store.sources, primary: store.primary, assets: store.assets, pageInfo: (p) => pageInfo(p) });
      const { pdfjs } = await import('/src/pdfjs.ts');
      const pdf = await pdfjs.getDocument({ data: bytes }).promise;
      const tc = await (await pdf.getPage(1)).getTextContent();
      return tc.items.map((i) => i.str).join(' ').length;
    });
    log(`[${tag}] saved PDF text length: ${saved}`);
    assert.ok(saved > 0);
    // undo returns the file without the layer
    await page.evaluate(async () => (await import('/src/store.ts')).store.undo());
    await page.waitForTimeout(500);
    const hasOcr = await page.evaluate(async () => !!(await import('/src/store.ts')).store.state.pages[0].ocr);
    log(`[${tag}] after Ctrl+Z layer present: ${hasOcr}`);
    assert.equal(hasOcr, false);
    // crop
    await clickMenu(page, 'Обрезать страницы');
    await page.locator('.crop-stage').waitFor();
    await page.waitForTimeout(800);
    // drag the top-left handle in a bit
    const h = await page.locator('.ch-nw').boundingBox();
    await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
    await page.mouse.down();
    await page.mouse.move(h.x + h.width / 2 + 25, h.y + h.height / 2 + 30, { steps: 5 });
    await page.mouse.up();
    await snap('crop', 'обрезка: рамка с ручками');
    await page.locator('.modal button', { hasText: 'Обрезать' }).last().click();
    await page.locator('.toast', { hasText: 'Обрезано' }).waitFor({ timeout: 15000 });
    await page.waitForTimeout(800);
    await snap('crop-done', 'страница после обрезки');
    const cropOk = await page.evaluate(async () => {
      const { store } = await import('/src/store.ts');
      const { buildPdf } = await import('/src/export/exporter.ts');
      const { pageInfo } = await import('/src/pages.ts');
      const bytes = await buildPdf({ state: store.state, sources: store.sources, primary: store.primary, assets: store.assets, pageInfo: (p) => pageInfo(p) });
      const { PDFDocument } = await import('/node_modules/.vite/deps/@cantoo_pdf-lib.js');
      const c = (await PDFDocument.load(bytes)).getPage(0).getCropBox();
      return [c.x, c.y, c.width, c.height].map((v) => Math.round(v));
    });
    log(`[${tag}] CropBox: ${cropOk.join(', ')}`);
    await page.evaluate(async () => (await import('/src/store.ts')).store.undo());
    const cropUndone = await page.evaluate(async () => !(await import('/src/store.ts')).store.state.pages[0].crop);
    log(`[${tag}] after undo crop removed: ${cropUndone}`);
    assert.ok(cropOk[0] > 0 && cropUndone);
    // scanner: edges
    await freshLoad(page);
    const ph = await photo(page);
    const chooser = page.waitForEvent('filechooser', { timeout: 8000 });
    await clickMenu(page, 'Сканировать');
    await (await chooser).setFiles(ph);
    await page.locator('.scan-item').waitFor({ timeout: 15000 });
    await snap('scan', 'сканер: снимок с найденными краями');
    await page.locator('.scan-item .scan-tools button').first().click();
    await page.locator('.scan-corner').first().waitFor();
    await snap('scan-edges', 'сканер: края листа, углы можно двигать');
    log(`[${tag}] page errors: ${errors.length ? errors.join(' | ') : 'none'}`);
    await browser.close();
    assert.deepEqual(errors, []);
  }
  const ocrReq = requests.filter((r) => /\/ocr\//.test(r.url)).length;
  const ext = requests.filter((r) => !r.url.startsWith(URL_BASE) && !/^(data|blob):/.test(r.url));
  log(`external requests: ${ext.length}${ext.length ? '\n' + [...new Set(ext.map((r) => new URL(r.url).host))].join('\n') : ''}`);
  log(`requests to /ocr/: ${ocrReq}`);
  writeFileSync(`${dir}/requests.txt`, requests.map((r) => `${r.tag} ${r.url}`).join('\n'));
  assert.equal(ext.length, 0);
  const b64 = (f) => readFileSync(f).toString('base64');
  const html = `<body style="margin:0;background:#fff;font:12px sans-serif;width:1400px"><div style="display:flex;flex-wrap:wrap;gap:6px;padding:6px">${shots
    .map((s) => `<figure style="margin:0;width:${s.wide ? 330 : 160}px"><img style="width:100%;border:1px solid #ccc" src="data:image/png;base64,${b64(s.f)}"><figcaption>${s.label}</figcaption></figure>`)
    .join('')}</div></body>`;
  const { browser, page } = await launch({ viewport: { width: 1400, height: 600 }, deviceScaleFactor: 1 });
  await page.setContent(html);
  await page.screenshot({ path: `${dir}/sheet.png`, fullPage: true });
  await browser.close();
});
