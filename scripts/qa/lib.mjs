// Shared helpers for the QA scripts: dev server, fixture PDF, browser contexts.
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { PDFDocument, StandardFonts, rgb } from '@cantoo/pdf-lib';

const require = createRequire(import.meta.url);
export const { chromium } = require('playwright');

export const URL_BASE = process.env.QA_URL || 'http://127.0.0.1:5173/';
export const PHONE = { name: 'phone 390', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 };
export const DESKTOP = { name: 'desktop 1280', viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 };

async function alive() {
  try {
    return (await fetch(URL_BASE)).ok;
  } catch {
    return false;
  }
}

/** Uses the server already running at QA_URL, or starts `npm run dev` and stops it afterwards. */
export async function withServer(fn) {
  let child = null;
  if (!(await alive())) {
    const u = new URL(URL_BASE);
    child = spawn('npm', ['run', 'dev', '--', '--port', u.port || '5173', '--host', u.hostname, '--strictPort'], { stdio: 'ignore' });
    for (let i = 0; i < 60 && !(await alive()); i++) await new Promise((r) => setTimeout(r, 500));
    if (!(await alive())) throw new Error('dev server did not start');
  }
  try {
    return await fn();
  } finally {
    child?.kill();
  }
}

/** A 3-page PDF with real text, so search, selection and export can be checked. */
export async function makePdf(pages = 3) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= pages; i++) {
    const p = doc.addPage([595, 842]);
    p.drawText(`Page ${i} Hello Quality World`, { x: 60, y: 760, size: 24, font, color: rgb(0, 0, 0) });
    p.drawText('The quick brown fox jumps over the lazy dog', { x: 60, y: 700, size: 14, font });
    p.drawText('Secret 12345 for redaction', { x: 60, y: 660, size: 14, font });
  }
  return doc.save();
}

export async function writeFixture(name = 'fixture.pdf', pages = 3) {
  const dir = mkdtempSync(join(tmpdir(), 'pdfqa-'));
  const path = join(dir, name);
  writeFileSync(path, await makePdf(pages));
  return { dir, path };
}

export async function launch(profile) {
  const browser = await chromium.launch({ executablePath: process.env.QA_CHROMIUM });
  const ctx = await browser.newContext({
    viewport: profile.viewport,
    isMobile: !!profile.isMobile,
    hasTouch: !!profile.hasTouch,
    deviceScaleFactor: profile.deviceScaleFactor ?? 1,
    acceptDownloads: true,
    permissions: ['clipboard-read', 'clipboard-write'],
    locale: 'ru-RU',
  });
  // Phones have no File System Access picker; the classic file input is what people use there.
  await ctx.addInitScript(() => {
    delete window.showOpenFilePicker;
    delete window.showSaveFilePicker;
  });
  const page = await ctx.newPage();
  return { browser, ctx, page };
}

/** Opens the fixture through the real file input the app creates for "Open". */
export async function openFixture(page, path, settleMs = 800) {
  page.qaOpening = true;
  const chooser = page.waitForEvent('filechooser', { timeout: 8000 });
  await page.locator('button[title^="Открыть"], button[title^="Open"]').first().click();
  await (await chooser).setFiles(path);
  page.qaOpening = false;
  await page.waitForSelector('.pageCanvas', { timeout: 15000 });
  await page.waitForTimeout(settleMs);
}

/** Loads the app with empty storage (no saved session, no recent files). */
export async function freshLoad(page) {
  if (page.url() !== URL_BASE) await page.goto(URL_BASE);
  await page.evaluate(async () => {
    localStorage.clear();
    sessionStorage.clear();
    for (const d of (await indexedDB.databases?.()) ?? []) if (d.name) indexedDB.deleteDatabase(d.name);
    for (const k of await caches.keys()) await caches.delete(k);
  });
  await page.goto(URL_BASE);
  await page.waitForSelector('#topbar', { timeout: 15000 });
}
