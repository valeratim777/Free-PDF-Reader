// QA_URL=http://127.0.0.1:5175/ node scripts/qa/feat-reader.mjs
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PDFDocument } from '@cantoo/pdf-lib';
import { unzipSync, strFromU8 } from 'fflate';
import { chromium, DESKTOP, PHONE, openFixture, withServer, URL_BASE } from './lib.mjs';

const dir = process.argv[2] || 'docs/reports/feat-reader';
mkdirSync(dir, { recursive: true });
const out = mkdtempSync(join(tmpdir(), 'reader-'));
const pdf = await PDFDocument.create();
for (let i = 1; i <= 200; i++) {
  const page = pdf.addPage([600, 800]);
  if (i === 151) {
    page.drawCircle({ x: 300, y: 460, size: 130 });
    continue;
  }
  page.drawText('Reading the coastline ' + i, { size: 25, x: 35, y: 740 });
  for (const [j, line] of [
    'The lighthouse stood above the head-',
    'land. As the tide rose, small waves',
    'began to break against the rocks.',
    '1. Read the charts.',
    '2. Check the weather.',
  ].entries()) page.drawText(line, { size: 12, x: 35, y: 680 - 18 * j });
  page.drawText('From the hill we could see the village.', { size: 12, x: 330, y: 680 });
  page.drawText('The footpath wound down to the shore.', { size: 12, x: 330, y: 662 });
}
const file = join(out, 'Coast.pdf');
writeFileSync(file, await pdf.save());
const shots = [];
await withServer(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined });
  try {
    for (const { viewport, isMobile, hasTouch } of [PHONE, DESKTOP]) {
      const page = await browser.newPage({ viewport, isMobile, hasTouch, locale: 'ru-RU' });
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      page.setDefaultTimeout(15000);
      await page.addInitScript(() => { delete window.showOpenFilePicker; });
      const snap = async name => {
        await page.waitForTimeout(170);
        shots.push({ label: viewport.width + ' · ' + name, width: isMobile ? 218 : 442,
          data: (await page.screenshot()).toString('base64') });
      };
      const menu = async (label, section = 'Вид') => {
        await page.locator('#topbar button[aria-label="Ещё"]').first().click();
        if (isMobile) await page.locator('.menu > .menu-item', { hasText: section }).click();
        await page.locator('.menu .menu-item', { hasText: new RegExp('^' + label) }).click();
      };
      await page.goto(URL_BASE);
      await openFixture(page, file);
      const begin = Date.now();
      await menu('Режим чтения');
      const first = page.locator('.reader-slot').first();
      await first.locator('h2').waitFor();
      console.log(viewport.width, 'first text (including menu clicks)', Date.now() - begin, 'ms');
      assert.match(await first.innerText(), /headland/);
      assert((await first.innerText()).indexOf('Check') < (await first.innerText()).indexOf('From the hill'));
      await snap('Чтение');
      await page.locator('.reader [title="Размер +"]').click();
      assert.equal(await page.locator('.reader-size').innerText(), '22');
      await page.locator('.reader [title="Настройки"]').click();
      await page.locator('.reader-settings select').nth(1).selectOption('dark');
      await snap('Настройки');
      await page.locator('.reader [title="Настройки"]').click();
      await page.locator('.reader-number').click();
      await page.locator('.modal input[type=number]').fill('150');
      const start = Date.now();
      await page.locator('.modal-footer .btn-primary').click();
      await page.locator('.reader-slot[data-page="150"] h2').waitFor();
      const elapsed = Date.now() - start;
      console.log(viewport.width, 'jump to 150', elapsed, 'ms');
      assert(elapsed < 2000);
      await page.locator('.reader-slot[data-page="151"] canvas').waitFor();
      await snap('Тёмная тема');
      await page.locator('.reader [title="Настройки"]').click();
      await page.waitForTimeout(100);
      assert.equal(await page.locator('.reader-number').innerText(), '150 / 200');
      await page.locator('.reader [title="Настройки"]').click();
      assert.equal(await page.locator('.reader-number').innerText(), '150 / 200');
      assert.equal(await page.locator('.reader-slot article').count(), 5);
      await page.locator('.reader-slot[data-page="150"] p').first().click();
      await page.locator('.reader-jump').click();
      await menu('Режим чтения');
      assert.equal(await page.locator('.reader-size').innerText(), '22');
      assert.equal(await page.locator('.reader-number').innerText(), '150 / 200');
      await page.keyboard.press('Escape');
      await menu('Автопрокрутка');
      const y = () => page.locator('#viewer').evaluate(e => e.scrollTop);
      const before = await y();
      await snap('Прокрутка');
      await page.locator('.reader-scroll select').selectOption({ value: '4' });
      await page.waitForTimeout(650);
      assert(await y() > before);
      await snap('Скорость 5');
      if (isMobile) {
        const bar = await page.locator('.reader-scroll').boundingBox();
        const actions = await page.locator('#phonebar').boundingBox();
        assert(bar.y + bar.height < actions.y);
      }
      await page.mouse.click(100, 200);
      assert.equal(await page.locator('.reader-scroll').count(), 0);
      await menu('PDF → Word', 'Документ');
      await snap('Экспорт Word');
      const downloaded = page.waitForEvent('download', { timeout: 30000 });
      await page.locator('.modal-footer .btn-primary').click();
      const download = await downloaded;
      const path = join(out, download.suggestedFilename());
      await download.saveAs(path);
      console.log(path);
      const word = strFromU8(unzipSync(readFileSync(path))['word/document.xml']);
      assert(word.includes('Reading the coastline 200'));
      if (!isMobile) {
        await menu('Разворот');
        assert.equal(await page.locator('#viewer.spread .page.shown').count(), 2);
        await page.locator('#topbar [title="Следующая страница"]').click();
        await page.waitForTimeout(500);
        await snap('Разворот');
        await page.setViewportSize({ width: 900, height: 800 });
        await page.waitForSelector('#viewer.paged:not(.spread)');
        assert.equal(await page.locator('.page.shown').count(), 1);
        await page.setViewportSize(viewport);
        await menu('Разворот');
        await page.waitForTimeout(400);
        const pair = await page.locator('.page.shown').evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect()));
        assert(pair[0].right < pair[1].left && pair[1].right <= viewport.width);
      }
      assert.deepEqual(errors, []);
      await page.close();
    }
    const sheet = await browser.newPage({ viewport: { width: 1360, height: 500 } });
    await sheet.setContent('<body style="display:flex;flex-wrap:wrap;gap:6px;font:14px sans-serif">' +
      shots.map(s => '<figure style="margin:0;width:' + s.width + 'px"><img width="100%" src="data:image/png;base64,' +
      s.data + '"><figcaption>' + s.label + '</figcaption></figure>').join('') + '</body>');
    await sheet.screenshot({ path: dir + '/sheet.png', fullPage: true });
  } finally {
    await browser.close();
  }
});
