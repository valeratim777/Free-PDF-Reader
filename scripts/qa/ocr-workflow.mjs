// End-to-end against the Vite dev server. Two gallery images, a targeted
// rectangle, edits, clipboard, PDF export, repeat recognition and cancellation.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { DESKTOP, PHONE, launch, freshLoad, withServer } from './lib.mjs';

const dir = process.argv[2] || '/tmp/ocr-workflow';
mkdirSync(dir, { recursive: true });

async function picture(page, dark) {
  const b64 = await page.evaluate(dark => {
    const canvas = document.createElement('canvas');
    canvas.width = 920;
    canvas.height = 520;
    const c = canvas.getContext('2d');
    c.fillStyle = dark ? '#151820' : '#fff';
    c.fillRect(0, 0, canvas.width, canvas.height);
    c.fillStyle = dark ? '#fff' : '#111';
    c.font = '32px sans-serif';
    c.fillText(dark ? 'Northern Lights' : 'Summer Festival', 75, 120);
    c.fillText('Reserve ticket ID-2571 today', 75, 185);
    c.fillText('Footer details', 75, 440);
    return canvas.toDataURL('image/png').split(',')[1];
  }, dark);
  return { name: dark ? 'screen.png' : 'photo.png', mimeType: 'image/png', buffer: Buffer.from(b64, 'base64') };
}

await withServer(async () => {
  for (const [profile, tag] of [[PHONE, 'phone'], [DESKTOP, 'desktop']]) {
    const { browser, page } = await launch(profile);
    page.setDefaultTimeout(25000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    const snap = label => page.screenshot({ path: dir + '/' + tag + '-' + label + '.png' });
    const primary = () => page.locator('.modal-footer .btn-primary').click();
    const review = async () => {
      await page.locator('.ocr-review').waitFor({ timeout: 90000 });
      await page.waitForFunction(() => document.querySelector('.ocr-sample').getContext('2d').getImageData(0, 0, 1, 1).data[3] === 255);
      assert.ok(await page.locator('.modal-body').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    };
    const openOcr = async () => {
      await page.locator('#moreActions').click();
      await page.locator('.command-filter input').fill('ocr');
      await page.locator('.menu .menu-item').click();
      await page.locator('.ocr-langs').waitFor();
    };
    const words = () => page.evaluate(async () => (await import('/src/store.ts')).store.state.pages.map(p => p.ocr?.words.map(w => w.t) ?? []));
    try {
      await freshLoad(page);
      await page.locator('.ocr-from-photo').waitFor();
      await snap('home');
      const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('.ocr-from-photo').click()]);
      assert.equal(chooser.isMultiple(), true);
      assert.equal(await chooser.element().getAttribute('capture'), null);
      await chooser.setFiles([await picture(page, false), await picture(page, true)]);
      await page.locator('.ocr-langs').waitFor();
      assert.match(await page.locator('.ocr-body .seg .active').innerText(), /Все/);
      await page.locator('.ocr-lang input').first().uncheck();
      await page.getByRole('radio', { name: 'Диапазон' }).click();
      await page.locator('.ocr-range').fill('99');
      await primary();
      await page.locator('.ocr-range').waitFor();
      await page.getByRole('radio', { name: 'Область' }).click();
      await primary();
      await page.locator('.ocr-region').waitFor();
      await page.waitForTimeout(300);
      const rect = await page.locator('.ocr-region').boundingBox();
      await page.mouse.move(rect.x + rect.width * 0.02, rect.y + rect.height * 0.04);
      await page.mouse.down();
      await page.mouse.move(rect.x + rect.width * 0.92, rect.y + rect.height * 0.57, { steps: 12 });
      await page.mouse.up();
      await snap('region');
      await primary();
      await review();
      const tokens = page.locator('.ocr-words');
      assert.match(await tokens.innerText(), /Summer/);
      assert.doesNotMatch(await tokens.innerText(), /Footer/);
      assert.equal(await page.locator('.ocr-words .uncertain').count() >= 1, true);
      await snap('review');
      await page.getByRole('button', { name: 'Слово верное' }).click();
      await tokens.getByText('Summer', { exact: true }).click();
      const input = page.locator('.ocr-edit input');
      await input.fill('Winter');
      await input.press('Enter');
      assert.equal(await input.inputValue(), 'Festival');
      await page.getByRole('button', { name: 'Удалить слово' }).click();
      assert.equal(await input.inputValue(), '');
      await page.getByRole('button', { name: 'Вернуть слово' }).click();
      assert.equal(await input.inputValue(), 'Festival');
      await page.getByRole('button', { name: 'Копировать текст' }).click();
      await page.waitForFunction(async () => (await navigator.clipboard.readText()).startsWith('Winter Festival'));
      await primary();
      await page.locator('.toast', { hasText: 'Распознано' }).waitFor();
      const layer = await words();
      assert.equal(layer[0][0], 'Winter');
      assert.deepEqual(layer[1], []);
      const saved = await page.evaluate(async () => {
        const { store } = await import('/src/store.ts');
        const { buildPdf } = await import('/src/export/exporter.ts');
        const { pageInfo } = await import('/src/pages.ts');
        const { pdfjs } = await import('/src/pdfjs.ts');
        const data = await buildPdf({ state: store.state, sources: store.sources, primary: store.primary, assets: store.assets, pageInfo });
        const pdf = await pdfjs.getDocument({ data }).promise;
        const text = (await (await pdf.getPage(1)).getTextContent()).items.map(i => i.str).join(' ');
        await pdf.loadingTask.destroy();
        return text;
      });
      assert.match(saved, /Winter/);
      assert.doesNotMatch(saved, /Summer|Footer/);
      await openOcr();
      await page.getByRole('radio', { name: 'Диапазон' }).click();
      await page.locator('.ocr-range').fill('1-2');
      await primary();
      await review();
      const pages = page.locator('.ocr-review select');
      await pages.selectOption('1');
      assert.match(await tokens.innerText(), /Northern/);
      await pages.selectOption('0');
      assert.match(await tokens.innerText(), /Summer/);
      await page.locator('.modal-footer button').first().click();
      assert.deepEqual(await words(), layer);
      await page.evaluate(async () => (await import('/src/store.ts')).store.undo());
      assert.deepEqual(await words(), [[], []]);
      assert.deepEqual(errors, []);
      console.log(tag, 'passed gallery, range, area, review, copy, export, rescan, dark screenshot, cancellation and undo');
    } catch (e) {
      await snap('failure');
      console.error(errors, (await page.locator('body').innerText()).slice(-470));
      throw e;
    } finally { await browser.close(); }
  }
});
