// Confirm a keyboard or touch search can reach actions hidden in collapsed sections.
import assert from 'node:assert/strict';
import { DESKTOP, PHONE, freshLoad, launch, openFixture, withServer, writeFixture } from './lib.mjs';

await withServer(async () => {
  const { path } = await writeFixture();
  for (const profile of [PHONE, DESKTOP]) {
    const { browser, page } = await launch(profile);
    try {
      await freshLoad(page);
      await openFixture(page, path);
      const input = page.locator('.command-filter input');
      if (profile.hasTouch) {
        await page.locator('#moreActions').tap();
        await input.tap();
      } else {
        await page.keyboard.press('Control+k');
        await page.waitForSelector('.command-filter input:focus');
      }
      await input.fill('xyz_123');
      assert.equal(await page.locator('.command-empty').count(), 1);
      await input.fill('');
      await page.keyboard.type('OCR');
      assert.equal(await page.locator('.menu-item').count(), 1);
      if (profile.hasTouch) await page.locator('.menu-item').tap();
      else await input.press('Enter');
      await page.locator('.ocr-lang').first().waitFor({ timeout: 5000 });
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('.menu, .modal').count(), 0);
      console.log(profile.name, 'command search OK');
    } finally {
      await browser.close();
    }
  }
});
