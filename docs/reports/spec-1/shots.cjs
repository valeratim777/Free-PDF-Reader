// Screenshots of the CURRENT app at phone width (390x844) against `npm run dev` (http://localhost:5173).
// Usage: node docs/reports/spec-1/shots.cjs   -> writes docs/reports/spec-1/raw/*.png
const { PDFDocument, StandardFonts, rgb } = require('@cantoo/pdf-lib');
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const OUT = path.join(__dirname, 'raw');
const URL = process.env.APP_URL || 'http://localhost:5173/';

async function makePdf() {
  const doc = await PDFDocument.create();
  const f = await doc.embedFont(StandardFonts.Helvetica);
  const b = await doc.embedFont(StandardFonts.HelveticaBold);
  for (let i = 1; i <= 6; i++) {
    const p = doc.addPage([595, 842]);
    p.drawText(`Sample document - page ${i}`, { x: 50, y: 780, size: 22, font: b, color: rgb(0.1, 0.1, 0.4) });
    for (let l = 0; l < 30; l++) p.drawText(`Line ${l + 1}: the quick brown fox jumps over the lazy dog, again and again.`, { x: 50, y: 740 - l * 22, size: 11, font: f });
  }
  return Buffer.from(await doc.save());
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const pdf = path.join(OUT, 'sample.pdf');
  fs.writeFileSync(pdf, await makePdf());
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  // Use the classic <input type=file> so Playwright can intercept the chooser.
  await page.addInitScript(() => { delete window.showOpenFilePicker; });
  await page.goto(URL, { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  await page.screenshot({ path: path.join(OUT, '01-start.png') });
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('.btn-big')]);
  await chooser.setFiles(pdf);
  await page.waitForSelector('.page, canvas', { timeout: 20000 });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: path.join(OUT, '02-document.png') });
  await page.click('button[title="More"], button[aria-label="More"], button[title="Ещё"], button[aria-label="Ещё"]').catch(() => {});
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(OUT, '03-menu.png') });
  await page.keyboard.press('Escape');
  await page.mouse.click(195, 400);
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(OUT, '04-after-tap.png') });
  const shot = async (name) => { await page.waitForTimeout(500); await page.screenshot({ path: path.join(OUT, name) }); };
  const clickText = async (txt) => { await page.getByText(txt, { exact: true }).first().click({ timeout: 4000 }).catch((e) => errors.push('click ' + txt + ': ' + e.message.split('\n')[0])); };
  await page.click('button[title^="Sidebar"], button[aria-label^="Sidebar"]').catch((e) => errors.push('sidebar: ' + e.message.split('\n')[0]));
  await shot('05-sidebar.png');
  await page.keyboard.press('Escape');
  await page.click('button[title^="Sidebar"], button[aria-label^="Sidebar"]').catch(() => {});
  await page.click('button[title^="Search"], button[aria-label^="Search"]').catch((e) => errors.push('search: ' + e.message.split('\n')[0]));
  await page.keyboard.type('fox');
  await page.keyboard.press('Enter');
  await shot('06-search.png');
  await page.keyboard.press('Escape');
  await clickText('Pen');
  await shot('07-pen-panel.png');
  await clickText('Select');
  await page.click('button[title="More"], button[aria-label="More"]').catch(() => {});
  await clickText('Organize pages');
  await page.waitForTimeout(1200);
  await shot('08-organizer.png');
  fs.writeFileSync(path.join(OUT, 'errors.txt'), errors.join('\n'));
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
