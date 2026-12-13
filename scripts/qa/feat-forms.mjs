import { mkdirSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { PDFDocument, rgb } from '@cantoo/pdf-lib';
import { PHONE, DESKTOP, URL_BASE, launch, freshLoad, openFixture, withServer } from './lib.mjs';

const dir = mkdtempSync(join(tmpdir(), 'forms-'));
const out = 'docs/reports/feat-forms';
mkdirSync(out, { recursive: true });
const shots = [];
const source = await PDFDocument.create();
const sheet = source.addPage([600, 800]);
sheet.drawText('Library membership', { x: 40, y: 740, size: 22 });
for (const [i, label] of ['First name', 'Last name', 'Email', 'Phone', 'Address', 'Birth date'].entries()) {
  const y = 665 - i * 65;
  sheet.drawText(label, { x: 40, y, size: 15 });
  if (i % 2 === 0) sheet.drawLine({ start: { x: 170, y: y - 3 }, end: { x: 530, y: y - 3 }, thickness: 1.2 });
  else sheet.drawRectangle({ x: 170, y: y - 7, width: 360, height: 28, borderColor: rgb(0, 0, 0), borderWidth: 1.2 });
}
sheet.drawRectangle({ x: 40, y: 255, width: 18, height: 18, borderColor: rgb(0, 0, 0), borderWidth: 1.2 });
sheet.drawText('Subscribe to news', { x: 80, y: 256, size: 15 });
const vector = join(dir, 'form.pdf');
writeFileSync(vector, await source.save());
const pdf = await PDFDocument.create();
const p = pdf.addPage([600, 800]);
const field = pdf.getForm().createTextField('First name');
field.addToPage(p, { x: 100, y: 600, width: 250, height: 36 });
const real = join(dir, 'interactive.pdf');
writeFileSync(real, await pdf.save());

await withServer(async () => {
  for (const profile of [PHONE, DESKTOP]) {
    const { browser, page } = await launch(profile);
    try {
      page.setDefaultTimeout(15000);
      const issues = [];
      page.on('pageerror', (e) => issues.push(e.message));
      page.on('request', (r) => {
        if (!r.url().startsWith(URL_BASE) && /^https?:/.test(r.url())) issues.push(r.url());
      });
      const snap = async (name) => {
        await page.waitForTimeout(300);
        const box = page.locator('.modal').last();
        assert(await box.evaluate((e) => e.scrollWidth <= e.clientWidth + 1), 'modal width');
        const buffer = await page.screenshot();
        shots.push({ name, phone: profile === PHONE, src: buffer.toString('base64') });
      };
      const run = async (query) => {
        await page.locator('#moreActions').click();
        await page.locator('.command-filter input').fill(query);
        await page.locator('.menu-item').first().click();
      };
      await freshLoad(page);
      await openFixture(page, vector);
      await page.locator('.ff-tip').waitFor();
      console.log(profile.name, 'detection prompt visible');
      await run('Мои данные');
      const fields = page.locator('.fill-profile input');
      await fields.nth(0).fill('Анна');
      await fields.nth(1).fill('Иванова');
      await fields.nth(3).fill('anna@example.org');
      await snap('Мои данные');
      await page.locator('.modal .btn-primary').click();
      await run('Найти поля');
      const boxes = page.locator('.ff-box');
      await boxes.first().waitFor();
      const verify = async (kind) => {
        const matches = await boxes.evaluateAll((els) =>
          els.map((el) => {
            const f = el.parentElement;
            return [parseFloat(f.style.left) * 6, parseFloat(f.style.top) * 8];
          })
        );
        const hits = [665, 600, 535, 470, 405, 340, 255].filter((y, i) =>
          matches.some(([l, t]) => Math.abs(l - (i < 6 ? 170 : 40)) < 6 && Math.abs(800 - y - 20 - t) < 12)
        );
        console.log(profile.name, kind, hits.length + '/7', 'candidates', matches.length, matches);
        assert(hits.length >= (kind === 'vector' ? 7 : 5));
        assert(matches.length <= 8);
      };
      await verify('vector');
      await snap('Поиск полей');
      const raw = await page.locator('.ff-stage canvas').evaluate((c) => c.toDataURL('image/png').split(',')[1]);
      await boxes.first().click();
      const edit = page.locator('.ff-edit input');
      await page.locator('.ff-panel .pf-pick').click();
      assert.equal(await edit.inputValue(), 'Анна');
      await edit.press('Enter');
      await page.locator('.ff-panel .pf-pick').click();
      assert.equal(await edit.inputValue(), 'Иванова');
      await snap('Подстановка');
      await boxes.last().click();
      await page.locator('.ff-remove').nth(3).click();
      assert.equal(await page.locator('.ff-box:visible').count(), 6);
      await page.locator('.ff-panel .link-btn').first().click();
      assert.equal(await page.locator('.ff-box:visible').count(), 7);
      await page.locator('.ff-panel .btn-primary').click();
      const values = await page.evaluate(async () => (await import('/src/store.ts')).store.state.anns.map((a) => a.text));
      assert.deepEqual(values, ['Анна', 'Иванова', '✔']);
      await page.evaluate(async () => (await import('/src/store.ts')).store.undo());
      const scan = await PDFDocument.create();
      const image = await scan.embedPng(Buffer.from(raw, 'base64'));
      scan.addPage([600, 800]).drawImage(image, { x: 0, y: 0, width: 600, height: 800 });
      const scanned = join(dir, 'scan.pdf');
      writeFileSync(scanned, await scan.save());
      await page.goto(URL_BASE);
      await openFixture(page, scanned);
      await run('Найти поля');
      await boxes.first().waitFor();
      await verify('scan');
      await page.keyboard.press('Escape');
      await page.goto(URL_BASE);
      await openFixture(page, real);
      await page.locator('.form-field').first().click();
      await page.locator('.pf-row .pf-pick').click();
      assert.equal(await page.locator('.form-field').first().inputValue(), 'Анна');
      await run('Мои данные');
      await page.locator('.fill-profile').waitFor();
      await page.locator('.modal .btn-danger').first().click();
      await page.locator('.modal .btn-danger').last().click();
      await page.locator('.fill-profile').waitFor({ state: 'hidden' });
      assert.equal(await page.evaluate(() => localStorage.getItem('pr.fillProfile')), null);
      assert.deepEqual(issues, []);
      if (profile === DESKTOP) {
        const output = await browser.newPage({ viewport: { width: 1360, height: 840 } });
        await output.setContent(
          '<body style="display:flex;flex-wrap:wrap;font:16px sans-serif;gap:12px">' +
            shots
              .map(
                (s) =>
                  '<figure style="margin:0;width:' +
                  (s.phone ? 300 : 435) +
                  'px"><img width="100%" src="data:image/png;base64,' +
                  s.src +
                  '"><figcaption>' +
                  s.name +
                  '</figcaption></figure>'
              )
              .join('') +
            '</body>'
        );
        await output.screenshot({ path: out + '/sheet.png', fullPage: true });
      }
    } finally {
      await browser.close();
    }
  }
});
