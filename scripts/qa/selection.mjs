// Confirm a user can set both languages. Keep translation requests off the network.
import assert from 'node:assert/strict';
import { PHONE, DESKTOP, launch, freshLoad, withServer } from './lib.mjs';

await withServer(async () => {
  for (const profile of [PHONE, DESKTOP]) {
    const { browser, page } = await launch(profile);
    try {
      await page.addInitScript(() => {
        Object.defineProperty(window, 'Translator', { configurable: true, value: undefined });
      });
      const requests = [];
      await page.route('https://translate.googleapis.com/**', async route => {
        requests.push(Object.fromEntries(new URL(route.request().url()).searchParams));
        await route.fulfill({ json: [[['Buenos días', 'Good morning']]] });
      });
      await freshLoad(page);
      await page.evaluate(async () => {
        const { translateSelection } = await import('/src/features/translate.ts');
        void translateSelection('Good morning');
      });
      const card = page.locator('.tr-sel');
      await card.locator('select').first().selectOption('en');
      await card.locator('select').last().selectOption('es');
      assert.match(await card.locator('.tr-note').innerText(), /Google/);
      assert.equal(requests.length, 0);
      assert.ok(await card.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
      await card.locator('button').click();
      await card.getByText('Buenos días').waitFor();
      assert.equal(requests.length, 1);
      const [{ sl, tl, q }] = requests;
      assert.deepEqual({ sl, tl, q }, { sl: 'en', tl: 'es', q: 'Good morning' });
      await card.locator('select').last().selectOption('ru');
      assert.equal(await card.locator('.tr-sel-out').textContent(), '');
      assert.equal(requests.length, 1);
      console.log(profile.name, 'selection language controls and explicit online consent OK');
    } finally {
      await browser.close();
    }
  }
});
