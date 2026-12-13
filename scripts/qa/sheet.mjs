// Takes the screenshots for the report and joins them into one sheet (docs/reports/<stage>/sheet.png, ≤1400 px wide).
import { mkdirSync, readFileSync } from 'node:fs';
import { DESKTOP, PHONE, freshLoad, launch, openFixture, withServer, writeFixture } from './lib.mjs';

const dir = process.argv[2] || 'docs/reports/bugs-1';
mkdirSync(`${dir}/shots`, { recursive: true });

await withServer(async () => {
  const { path } = await writeFixture('sheet.pdf', 3);
  const shots = [];
  for (const [prof, tag, insets] of [[PHONE, 'p', { top: 48, bottom: 34 }], [DESKTOP, 'd', null]]) {
    const { browser, page } = await launch({ ...prof, deviceScaleFactor: 1 });
    const snap = async (name, label) => {
      await page.waitForTimeout(400);
      const f = `${dir}/shots/${tag}-${name}.png`;
      await page.screenshot({ path: f });
      shots.push({ f, label: `${prof.name}${insets ? ' (с системными полосами)' : ''}: ${label}`, wide: tag === 'd' });
    };
    await freshLoad(page);
    if (insets) await page.addStyleTag({ content: `:root{--safe-top:${insets.top}px !important;--safe-bottom:${insets.bottom}px !important}` });
    await snap('start', 'стартовый экран');
    await openFixture(page, path);
    await page.waitForTimeout(5200);
    await snap('doc', 'документ');
    await page.locator('#topbar button[aria-label="Ещё"]').first().click();
    await snap('menu', 'меню «⋮»');
    await page.keyboard.press('Escape');
    await page.locator('#toolbar button[data-group="shapes"]').click();
    await snap('tool', 'инструмент «Прямоугольник»');
    await page.locator('#topbar button[aria-label="Ещё"]').first().click();
    if (prof.isMobile) await page.locator('.menu .menu-item', { hasText: 'Справка и настройки' }).click();
    await page.locator('.menu .menu-item', { hasText: 'О программе' }).click();
    await snap('about', 'диалог «О программе» (с журналом ошибок)');
    await browser.close();
  }
  const b64 = (f) => readFileSync(f).toString('base64');
  const html = `<body style="margin:0;background:#fff;font:12px sans-serif;width:1400px"><div style="display:flex;flex-wrap:wrap;gap:6px;padding:6px">${shots
    .map((s) => `<figure style="margin:0;width:${s.wide ? 330 : 160}px"><img style="width:100%;border:1px solid #ccc" src="data:image/png;base64,${b64(s.f)}"><figcaption>${s.label}</figcaption></figure>`)
    .join('')}</div></body>`;
  const { browser, page } = await launch({ viewport: { width: 1400, height: 600 }, deviceScaleFactor: 1 });
  await page.setContent(html);
  await page.screenshot({ path: `${dir}/sheet.png`, fullPage: true });
  await browser.close();
});
