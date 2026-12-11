// phone-ui check: positions of the bottom actions, short menu, selection bar (all 6 buttons), sheet of screenshots.
// Usage: node scripts/qa/feat-phone-ui.mjs [outDir]   (writes <outDir>/sheet.png and prints the numbers)
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { DESKTOP, PHONE, freshLoad, launch, openFixture, withServer, writeFixture } from './lib.mjs';

const dir = process.argv[2] || 'docs/reports/feat-phone-ui';
mkdirSync(`${dir}/shots`, { recursive: true });
const problems = [];
const check = (ok, msg) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`);
  if (!ok) problems.push(msg);
};

const selectText = (page, needle) =>
  page.evaluate((n) => {
    const spans = [...document.querySelectorAll('.textLayer span')];
    const el = spans.find((s) => s.textContent.includes(n));
    const r = document.createRange();
    r.selectNodeContents(el);
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
    document.dispatchEvent(new Event('selectionchange'));
  }, needle);

await withServer(async () => {
  const { path } = await writeFixture('phone.pdf', 3);
  const shots = [];
  for (const [prof, tag] of [[PHONE, 'p'], [DESKTOP, 'd']]) {
    const { browser, page } = await launch(prof);
    const H = prof.viewport.height;
    const snap = async (name, label) => {
      await page.waitForTimeout(400);
      const f = `${dir}/shots/${tag}-${name}.png`;
      await page.screenshot({ path: f });
      shots.push({ f, label: `${prof.name}: ${label}`, wide: tag === 'd' });
    };
    page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
    await freshLoad(page);
    await openFixture(page, path);
    await page.waitForTimeout(1500);
    if (tag === 'p') {
      await snap('tip', 'подсказка-плашка при открытии');
      await page.locator('#topbar button[aria-label="Ещё"]').first().click();
      await page.waitForTimeout(300);
      const tip = await page.locator('.toast').count();
      const mb = await page.locator('.menu').boundingBox();
      const overlap = tip > 0 && (await page.locator('.toast').first().evaluate((el, m) => { const q = el.getBoundingClientRect(); return q.bottom > m.y && q.top < m.y + m.height; }, mb));
      check(!overlap, `390: подсказка не перекрывает открытое меню (подсказок на экране: ${tip})`);
      await snap('tip-menu', 'подсказка + открытое меню');
      await page.keyboard.press('Escape');
    }
    await page.waitForTimeout(4000); // first-run tip gone
    await snap('doc', 'документ, нижняя панель');
    const y = async (sel) => (await page.locator(sel).first().evaluate((e) => (e.offsetParent ? e.getBoundingClientRect().top + e.getBoundingClientRect().height / 2 : -1)));
    const names = { sidebar: 'button[aria-label^="Боковая панель"]', search: 'button[aria-label^="Поиск"]', undo: 'button[aria-label^="Отменить"]', redo: 'button[aria-label^="Повторить"]' };
    for (const [k, sel] of Object.entries(names)) {
      const visible = page.locator(sel + ':visible').first();
      const box = await visible.boundingBox();
      if (tag === 'p') check(!!box && box.y + box.height / 2 > H * 0.6, `390: «${k}» в нижних 40 % (y=${box ? Math.round(box.y + box.height / 2) : '—'} из ${H})`);
      else check(!!box && box.y < 80, `1280: «${k}» вверху как раньше (y=${box ? Math.round(box.y) : '—'})`);
    }
    if (tag === 'p') {
      const cls = await page.locator('#toolbar').first().evaluate((e) => e.className);
      await snap('bottom-row', `нижняя строка (${cls || 'без fade'})`);
    }
    await page.locator('#topbar button[aria-label="Ещё"]').first().click();
    await snap('menu', 'меню «⋮»');
    const top = await page.locator('.menu > .menu-item').count();
    if (tag === 'p') {
      check(top <= 8, `390: пунктов верхнего уровня ${top} (≤ 8)`);
      await page.locator('.menu > .menu-item', { hasText: /^Документ/ }).click();
      await snap('menu-doc', 'раздел «Документ» раскрыт');
      const box = await page.locator('.menu').boundingBox();
      check(box.y >= 0 && box.y + box.height <= H, '390: меню целиком на экране');
    } else check(top > 20, `1280: меню прежнее (${top} пунктов)`);
    await page.keyboard.press('Escape');
    if (tag === 'p') {
      for (const [btnText, check2] of [
        ['Выделить', async () => (await page.locator('#propsbar.show').count()) === 1],
        ['Копировать', async () => (await page.evaluate(() => navigator.clipboard.readText())).includes('quick brown')],
        ['Найти', async () => (await page.locator('#searchbar.show').count()) === 1],
        ['Перевести', async () => (await page.locator('.tr-sel').count()) === 1],
        ['Заметка', async () => (await page.locator('.note-editor').count()) === 1],
        ['Подчеркнуть', async () => (await page.locator('#propsbar.show').count()) === 1],
      ]) {
        await page.evaluate(() => document.querySelector('.modal-backdrop')?.remove());
        await selectText(page, 'quick brown');
        await page.waitForSelector('.sel-bar', { timeout: 3000 });
        if (btnText === 'Выделить') {
          await snap('selbar', 'панель над выделением');
          const b = await page.locator('.sel-bar').boundingBox();
          check(b.x >= 0 && b.x + b.width <= 390 && b.y >= 0, `390: панель в экране (x=${Math.round(b.x)}, w=${Math.round(b.width)})`);
          const n = await page.locator('.sel-bar button').count();
          check(n === 6, `390: кнопок в панели ${n} (6)`);
          for (let i = 0; i < n; i++) {
            const r = await page.locator('.sel-bar button').nth(i).evaluate((el) => {
              const q = el.getBoundingClientRect();
              const top = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2);
              return { text: el.textContent, left: q.left, right: q.right, top: q.top, bottom: q.bottom, ok: el === top || el.contains(top), w: innerWidth, h: innerHeight };
            });
            check(r.left >= 0 && r.right <= r.w && r.top >= 0 && r.bottom <= r.h && r.ok, `390: «${r.text}» целиком (${Math.round(r.left)}..${Math.round(r.right)} из ${r.w}) и не перекрыта`);
          }
        }
        const before = await page.evaluate(() => JSON.stringify(window.__annCount ?? 0));
        await page.locator('.sel-bar button', { hasText: btnText }).click();
        await page.waitForTimeout(500);
        if (btnText === 'Перевести') await snap('translate', 'перевод выделенного');
        if (btnText === 'Найти') await snap('find', 'поиск по выделенному');
        check(await check2(), `390: кнопка «${btnText}» сработала`);
      }
    }
    await browser.close();
  }
  const b64 = (f) => readFileSync(f).toString('base64');
  const html = `<body style="margin:0;background:#fff;font:12px sans-serif;width:1400px"><div style="display:flex;flex-wrap:wrap;gap:6px;padding:6px">${shots
    .map((s) => `<figure style="margin:0;width:${s.wide ? 330 : 160}px"><img style="width:100%;border:1px solid #ccc" src="data:image/png;base64,${b64(s.f)}"><figcaption>${s.label}</figcaption></figure>`)
    .join('')}</div></body>`;
  const tmp = `${dir}/shots/sheet.html`;
  writeFileSync(tmp, html);
  const { browser, page } = await launch({ viewport: { width: 1400, height: 600 }, deviceScaleFactor: 1 });
  await page.goto(`file://${process.cwd()}/${tmp}`);
  await page.screenshot({ path: `${dir}/sheet.png`, fullPage: true });
  await browser.close();
});
console.log(problems.length ? `PROBLEMS: ${problems.length}` : 'ALL OK');
process.exit(problems.length ? 1 : 0);
