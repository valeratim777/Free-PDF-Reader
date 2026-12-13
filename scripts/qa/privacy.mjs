// Exports and sharing are deliberately different from saving to the original.
import assert from 'node:assert/strict';
import { DESKTOP, freshLoad, launch, openFixture, withServer, writeFixture } from './lib.mjs';

await withServer(async () => {
  const { path } = await writeFixture('privacy.pdf');
  const { browser, page } = await launch(DESKTOP);
  try {
    await freshLoad(page);
    await openFixture(page, path);
    await page.evaluate(async () => {
      const { store } = await import('/src/store.ts');
      const [first, second] = store.state.pages;
      for (const [type, p] of [['redact', first], ['whiteout', second]]) {
        store.addAnn({ type, id: type, pageId: p.id, created: Date.now(), color: '#000000',
          rect: { x1: 50, x2: 410, y1: 650, y2: 790 } });
      }
    });
    const output = page.waitForEvent('download', { timeout: 15000 });
    await page.evaluate(async () => (await import('/src/features/output.ts')).exportText());
    const stream = await (await output).createReadStream();
    let text = '';
    for await (const part of stream.setEncoding('utf8')) text += part;
    assert.doesNotMatch(text, /Page [12] Hello/);
    assert.match(text, /Page 3 Hello/);
    const shared = await page.evaluate(async () => {
      const { store } = await import('/src/store.ts');
      let size = 0;
      navigator.share = async ({ files }) => { size = files[0].size; };
      await (await import('/src/features/save.ts')).share();
      return { dirty: store.dirty, size };
    });
    assert.ok(shared.size > 0);
    assert.equal(shared.dirty, true);
    console.log('TXT omitted covered pages. Share produced a PDF and preserved unsaved changes.');
  } finally { await browser.close(); }
});
