// Run with npm run dev already running on QA_URL. Mock just the directory
// picker; Chromium's origin-private filesystem supplies real persistent handles.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { chromium, DESKTOP, PHONE, makePdf, URL_BASE, withServer } from './lib.mjs';

const dir = 'docs/reports/feat-library';
mkdirSync(dir, { recursive: true });

await withServer(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
  const pdf = [...await makePdf(4)];
  const shots = [];
  try {
    for (const profile of [PHONE, DESKTOP]) {
      const page = await browser.newPage({ ...profile, locale: 'ru-RU' });
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      page.setDefaultTimeout(15000);
      const snap = async selector => {
        await page.waitForTimeout(300);
        const area = page.locator(selector);
        assert(await area.evaluate(el => el.scrollWidth <= el.clientWidth + 1), selector);
        shots.push({ mobile: profile === PHONE, data: (await page.screenshot()).toString('base64') });
      };
      await page.addInitScript(() => {
        delete window.showOpenFilePicker;
        window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('Книги');
      });
      await page.goto(URL_BASE, { waitUntil: 'networkidle' });
      await page.evaluate(async data => {
        const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle('Книги', { create: true });
        for (const name of ['Вокруг света.pdf', 'Детектив.PDF', 'Other.txt']) {
          const handle = await folder.getFileHandle(name, { create: true });
          const writable = await handle.createWritable();
          await writable.write(new Uint8Array(data));
          await writable.close();
        }
        const names = ['Война и мир. Том первый', 'Мёртвые души', 'Книга 10', 'Книга 2', 'Детство', 'Дом', 'Метель'];
        await new Promise((resolve, reject) => {
          const conn = indexedDB.open('pdf-reader-recent');
          conn.onsuccess = () => {
            const tx = conn.result.transaction(['meta', 'bytes'], 'readwrite');
            names.forEach((name, i) => {
              const id = 'book-' + i;
              tx.objectStore('meta').put({ id, name: name + '.pdf', thumb: '', size: data.length, page: i % 4, pages: 4, openedAt: Date.now() - i * 86400000 }, id);
              tx.objectStore('bytes').put(new Uint8Array(data), id);
            });
            tx.oncomplete = () => { conn.result.close(); resolve(); };
            tx.onabort = () => reject(tx.error);
          };
        });
      }, pdf);
      await page.reload();
      const book = page.locator('#welcome .recent-item', { hasText: 'Мёртвые души' });
      await book.locator('.library-pin').click();
      await book.locator('.library-pin.starred').waitFor();
      await book.locator('[aria-label="Полка и оценка"]').click();
      await page.locator('.library-edit select').selectOption('reading');
      await page.locator('.library-stars button').nth(3).click();
      await page.locator('.modal .btn-primary').click();
      await book.locator('.library-score').waitFor();
      await page.reload();
      await book.locator('.library-score').waitFor();
      assert.equal(await page.locator('#welcome .recent-name').first().textContent(), 'Мёртвые души.pdf');
      await snap('#welcome');
      await page.locator('#welcome .library-tools select').first().selectOption('reading');
      assert.equal(await page.locator('#welcome .recent-item').count(), 1);
      await page.locator('#topbar button[aria-label="Ещё"]').first().click();
      if (profile === PHONE) await page.locator('.menu > .menu-item', { hasText: /^Файл/ }).click();
      await page.locator('.menu .menu-item', { hasText: 'Недавние файлы' }).click();
      await page.locator('.modal .library-search').fill('книга');
      await page.locator('.modal .library-tools select').last().selectOption('name');
      assert.deepEqual(await page.locator('.modal .recent-name').allTextContents(), ['Книга 2.pdf', 'Книга 10.pdf']);
      await snap('.modal-body');
      await page.keyboard.press('Escape');
      await page.locator('#welcome .library-folders').click();
      await page.locator('.library-directory .btn').click();
      await page.locator('.library-directory .recent-name', { hasText: 'Детектив' }).waitFor();
      assert.equal(await page.locator('.library-directory .recent-item').count(), 3);
      await snap('.modal-body');
      await page.locator('.library-directory select').selectOption('size');
      await page.reload();
      await page.locator('#welcome .library-folders').click();
      await page.locator('.library-directory .recent-open', { hasText: 'Книги' }).click();
      assert.equal(await page.locator('.library-directory select').inputValue(), 'size');
      await page.locator('.library-directory .recent-open', { hasText: 'Детектив' }).click();
      await page.locator('.textLayer').getByText('Page 1 Hello Quality World').waitFor();
      await page.waitForTimeout(500);
      if (profile === PHONE) await page.locator('#pageBadge').click();
      const pageField = page.locator(profile === PHONE ? '.modal input' : '.page-input');
      await pageField.fill('3');
      await pageField.press('Enter');
      await page.locator('#topbar button[aria-label="Ещё"]').first().click();
      if (profile === PHONE) await page.locator('.menu > .menu-item', { hasText: /^Файл/ }).click();
      await page.locator('.menu .menu-item', { hasText: 'Закрыть документ' }).click();
      await page.locator('#welcome .recent-item', { hasText: 'Детектив' }).locator('.recent-meta', { hasText: '3/4' }).waitFor();
      await book.locator('.recent-open').click();
      await page.locator('.textLayer').getByText('Page 2 Hello Quality World').waitFor();
      await page.waitForFunction(() => document.querySelector('.page-input').value === '2');
      assert.deepEqual(errors, []);
      console.log(profile.name, 'favorites, shelves, rating, sorting, folder persistence and PDF opening passed');
      await page.close();
    }
    const sheet = await browser.newPage({ viewport: { width: 1380, height: 950 } });
    await sheet.setContent('<body style="display:grid;grid-template-columns:repeat(3, 1fr);margin:0;gap:8px">' +
      shots.map(s => `<img style="display:block;margin:auto;width:${s.mobile ? 300 : 452}px" src="data:image/png;base64,${s.data}">`).join('') + '</body>');
    await sheet.screenshot({ path: dir + '/sheet.png', fullPage: true });
  } finally { await browser.close(); }
});
