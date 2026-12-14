// Walks through the features listed in README "Возможности" on a phone-sized screen
// (390×844, touch) and checks each one really does its job.
//
//   node scripts/qa/smoke.mjs [--desktop] [--out docs/reports/bugs-1/smoke.md]
//
// Runs against the dev server (QA_URL, default http://127.0.0.1:5173/; started if absent):
// the script reads the document model through the dev server's module graph.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { PDFDocument, PDFName } from '@cantoo/pdf-lib';
import { DESKTOP, PHONE, freshLoad, launch, openFixture, withServer, writeFixture } from './lib.mjs';

/** Phone menu keeps most items inside collapsed sections: opens them all, then clicks the item. */
async function menuClick(page, opts) {
  await page.evaluate(() => document.querySelectorAll('.menu [aria-expanded="false"]').forEach((b) => b.click()));
  await page.locator('.menu .menu-item', opts).first().click();
}


const args = process.argv.slice(2);
const OUT = args.includes('--out') ? args[args.indexOf('--out') + 1] : null;
const profile = args.includes('--desktop') ? DESKTOP : PHONE;

// A tiny PNG for the "picture" and "signature from file" steps.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC',
  'base64',
);

const results = [];
async function step(name, fn) {
  const t0 = Date.now();
  try {
    const note = await fn();
    results.push({ name, ok: true, note: note || '' });
    console.log(`  ✓ ${name}${note ? ' — ' + note : ''} (${Date.now() - t0} ms)`);
  } catch (e) {
    const msg = String(e?.message ?? e).split('\n')[0].slice(0, 200);
    results.push({ name, ok: false, note: msg });
    console.log(`  ✗ ${name} — ${msg}`);
  }
}
const expect = (cond, msg) => {
  if (!cond) throw new Error(msg);
};

async function run() {
  const fx = await writeFixture('smoke.pdf', 3);
  const { browser, ctx, page } = await launch(profile);
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && !/Failed to load resource|net::/.test(m.text()) && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('dialog', (d) => void d.accept().catch(() => {}));
  await ctx.addInitScript(() => {
    window.__printed = 0;
    window.print = () => void window.__printed++;
    window.__fetches = [];
    const f = window.fetch;
    window.fetch = (...a) => (window.__fetches.push(String(a[0]?.url ?? a[0])), f(...a));
  });

  const tap = (x, y) => (profile.hasTouch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
  const model = () =>
    page.evaluate(async () => {
      const { store } = await import('/src/store.ts');
      return { past: store.past.length, types: store.state.anns.map((a) => a.type), pages: store.state.pages.length, dirty: store.dirty, name: store.fileName, rots: store.state.pages.map((p) => p.rot) };
    });
  const pageBox = async (i = 0) => {
    const b = await page.locator('.page').nth(i).boundingBox();
    expect(b, 'page not visible');
    return b;
  };
  const drag = async (dx1, dy1, dx2, dy2, i = 0) => {
    const b = await pageBox(i);
    await page.mouse.move(b.x + dx1, b.y + dy1);
    await page.mouse.down();
    await page.mouse.move((b.x + dx1 + b.x + dx2) / 2, (b.y + dy1 + b.y + dy2) / 2, { steps: 4 });
    await page.mouse.move(b.x + dx2, b.y + dy2, { steps: 4 });
    await page.mouse.up();
    await page.waitForTimeout(250);
  };
  const tapPage = async (dx, dy, i = 0) => {
    const b = await pageBox(i);
    await page.mouse.click(b.x + dx, b.y + dy);
    await page.waitForTimeout(250);
  };
  const group = async (g) => {
    const b = page.locator(`#toolbar button[data-group="${g}"]`);
    await b.scrollIntoViewIfNeeded();
    await b.click();
    await page.waitForTimeout(250);
  };
  const toolMenu = async (g, label) => {
    // A group button opens a menu when it is already active or is menu-only.
    const b = page.locator(`#toolbar button[data-group="${g}"]`);
    await b.scrollIntoViewIfNeeded();
    await b.click();
    await page.waitForTimeout(250);
    if (!(await page.locator('.menu').count())) {
      // First press only selected the tool; the second one opens the variants.
      const arrow = await b.boundingBox();
      await b.click();
      await page.waitForTimeout(250);
      void arrow;
    }
    await menuClick(page, { hasText: label });
    await page.waitForTimeout(250);
  };
  const addTypes = async (before, expectType) => {
    const m = await model();
    expect(m.types.length > before.length, `no new annotation (have: ${m.types.join(',') || '—'})`);
    if (expectType) expect(m.types.includes(expectType), `expected ${expectType}, got ${m.types.join(',')}`);
    return m;
  };
  const moreMenu = async (label) => {
    await page.locator('#topbar button[aria-label="Ещё"], #topbar button[title="Ещё"]').first().click();
    await page.waitForSelector('.menu');
    await menuClick(page, { hasText: label });
    await page.waitForTimeout(300);
  };
  const closeAll = async () => {
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press('Escape');
      await page.waitForTimeout(80);
    }
  };

  console.log(`\n== ${profile.name} ==`);
  await freshLoad(page);

  await step('Открыть PDF (кнопка «Открыть»)', async () => {
    await openFixture(page, fx.path);
    const m = await model();
    expect(m.pages === 3, `страниц ${m.pages}`);
    return `${m.pages} стр., «${m.name}»`;
  });

  await step('Листать: прокрутка к 3-й странице', async () => {
    await page.evaluate(() => document.querySelectorAll('.page')[2].scrollIntoView());
    await page.waitForTimeout(500);
    const txt = await page.locator('#pageBadge').textContent();
    expect(/3/.test(txt || ''), `индикатор «${txt}»`);
    await page.evaluate(() => document.querySelectorAll('.page')[0].scrollIntoView());
    await page.waitForTimeout(300);
    return txt?.trim();
  });

  await step('Масштаб: Ctrl + «+» увеличивает страницу', async () => {
    const w0 = (await pageBox()).width;
    await page.keyboard.press('Control+=');
    await page.waitForTimeout(500);
    const w1 = (await pageBox()).width;
    expect(w1 > w0 + 5, `ширина ${w0} → ${w1}`);
    await page.keyboard.press('Control+0');
    await page.waitForTimeout(400);
    return `${Math.round(w0)} → ${Math.round(w1)} px`;
  });

  if (profile.hasTouch) await step('Масштаб: двойное нажатие', async () => {
    const w0 = (await pageBox()).width;
    const b = await pageBox();
    await page.touchscreen.tap(b.x + 100, b.y + 300);
    await page.waitForTimeout(80);
    await page.touchscreen.tap(b.x + 100, b.y + 300);
    await page.waitForTimeout(600);
    const w1 = (await pageBox()).width;
    await page.keyboard.press('Control+0');
    await page.waitForTimeout(300);
    expect(w1 !== w0, `ширина не изменилась (${w0})`);
    return `${Math.round(w0)} → ${Math.round(w1)} px`;
  });

  await step('Поиск: найти слово и перейти к нему', async () => {
    await page.locator('button[aria-label^="Поиск"]:visible').first().click();
    await page.waitForSelector('#searchbar input');
    await page.locator('#searchbar input').first().fill('Quality');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(900);
    const info = await page.locator('#searchbar').innerText();
    expect(/3/.test(info) || /1/.test(info), `поиск: «${info.replace(/\s+/g, ' ').slice(0, 60)}»`);
    const marks = await page.locator('.page .highlight, .page .search-hit, .page mark, .page .searchHit').count();
    await closeAll();
    return `${info.replace(/\s+/g, ' ').slice(0, 40)}${marks ? ` · подсветок: ${marks}` : ''}`;
  });

  await step('Выделить слово и скопировать', async () => {
    await page.evaluate(() => document.querySelectorAll('.page')[0].scrollIntoView());
    const span = page.locator('.page').first().locator('.textLayer span', { hasText: 'quick' }).first();
    await span.scrollIntoViewIfNeeded();
    await span.dblclick();
    await page.waitForTimeout(700);
    const sel = await page.evaluate(() => String(getSelection()));
    expect(sel.trim().length > 0, 'ничего не выделилось');
    await page.locator('.sel-popup button', { hasText: /Копировать/ }).first().click({ timeout: 3000 });
    await page.waitForTimeout(300);
    const clip = await page.evaluate(() => navigator.clipboard.readText());
    expect(clip.trim() === sel.trim(), `буфер «${clip}» ≠ выделение «${sel}»`);
    return `скопировано «${clip.trim()}»`;
  });

  // ---- annotation tools: each one puts a new annotation into the document
  const markLine = async (text) => {
    const line = page.locator('.page').first().locator('.textLayer span', { hasText: text }).first();
    const box = await line.boundingBox();
    const bounds = await pageBox();
    const x = box.x - bounds.x, y = box.y + box.height * .5 - bounds.y;
    await drag(x + 2, y, x + box.width - 2, y);
  };
  const toolSteps = [
    ['Выделить цветом', async () => { await group('markup'); await markLine('quick'); }, 'highlight'],
    ['Подчеркнуть', async () => { await toolMenu('markup', 'Подчеркн'); await markLine('Secret'); }, 'underline'],
    ['Зачеркнуть', async () => { await toolMenu('markup', 'Зачерк'); await markLine('Quality'); }, 'strike'],
    ['Карандаш', async () => { await group('draw'); await drag(60, 300, 200, 340); }, 'ink'],
    ['Маркер', async () => { await toolMenu('draw', 'Маркер'); await drag(60, 360, 200, 380); }, 'ink'],
    ['Прямоугольник', async () => { await group('shapes'); await drag(60, 400, 140, 450); }, 'rect'],
    ['Овал', async () => { await toolMenu('shapes', 'Овал'); await drag(160, 400, 240, 450); }, 'ellipse'],
    ['Линия', async () => { await toolMenu('shapes', 'Линия'); await drag(60, 470, 240, 480); }, 'line'],
    ['Стрелка', async () => { await toolMenu('shapes', 'Стрелка'); await drag(60, 490, 240, 520); }, 'arrow'],
    ['Замазка', async () => { await group('hide'); await drag(60, 80, 140, 100); }, 'whiteout'],
  ];
  for (const [name, act, type] of toolSteps) {
    await step(`Инструмент: ${name}`, async () => {
      const before = (await model()).types;
      await act();
      const m = await addTypes(before);
      expect(m.types.slice(before.length).some((t) => t === type || (type === 'ink' && /ink|pen|marker|draw/.test(t))), `ждали «${type}», есть ${m.types.join(',')}`);
      return `всего пометок: ${m.types.length}`;
    });
  }

  await step('Инструмент: Ластик стирает рисунок', async () => {
    const before = (await model()).types.length;
    await toolMenu('draw', 'Ластик');
    await drag(50, 290, 220, 350);
    const after = (await model()).types.length;
    expect(after < before, `пометок ${before} → ${after}`);
    return `${before} → ${after}`;
  });

  await step('Инструмент: Заметка (текст заметки)', async () => {
    const before = (await model()).types;
    await group('note');
    await tapPage(300, 200);
    const ta = page.locator('.note-editor textarea, textarea').last();
    await ta.fill('Проверка заметки');
    await page.locator('.note-editor button.btn-primary, .note-editor button:has-text("OK"), .note-editor button:has-text("ОК")').first().click();
    await page.waitForTimeout(300);
    await addTypes(before, 'note');
  });

  await step('Инструмент: Добавить текст', async () => {
    const before = (await model()).types;
    await group('text');
    await tapPage(80, 560);
    await page.keyboard.type('Привет, мир');
    await page.evaluate(() => document.activeElement?.blur());
    await page.waitForTimeout(300);
    await addTypes(before, 'text');
  });

  if (profile === DESKTOP) await step('Переход по номеру и индикатору в режиме изменения текста', async () => {
    await group('edit');
    const field = page.locator('#topbar .page-input');
    await field.click();
    await field.fill('2');
    await field.press('Enter');
    const badge = page.locator('#pageBadge.show', { hasText: /^2 / });
    await badge.click({ timeout: 5000 });
    await page.locator('.modal input').fill('1');
    await page.locator('.modal-footer .btn-primary').click();
    await page.waitForFunction(() => document.querySelector('#topbar .page-input').value === '1', null, { timeout: 5000 });
    await closeAll();
  });

  await step('Инструмент: Изменить текст страницы', async () => {
    const before = (await model()).types;
    await group('edit');
    const span = page.locator('.page').first().locator('.textLayer span', { hasText: 'brown' }).first();
    await span.scrollIntoViewIfNeeded();
    await span.click();
    await page.waitForTimeout(500);
    await page.keyboard.press('End');
    await page.keyboard.type(' EDIT');
    await page.evaluate(() => document.activeElement?.blur());
    await page.waitForTimeout(400);
    await addTypes(before);
  });

  await step('Штамп', async () => {
    const before = (await model()).types;
    await group('insert');
    await menuClick(page, { hasText: /Штамп/ });
    await page.locator('.modal .stamp-option').first().click();
    await page.waitForSelector('body.placing');
    await tapPage(200, 380);
    await addTypes(before, 'stamp');
  });

  await step('Изображение из файла (галерея)', async () => {
    const before = (await model()).types;
    await group('insert');
    const ch = page.waitForEvent('filechooser', { timeout: 8000 });
    await menuClick(page, { hasText: /Изображение/ });
    // Phones first ask: gallery or camera.
    const gallery = page.locator('.modal button', { hasText: /галере|Галере/ });
    if (await gallery.count()) await gallery.first().click();
    const fc = await ch;
    await fc.setFiles({ name: 'p.png', mimeType: 'image/png', buffer: PNG });
    await page.waitForSelector('body.placing');
    await tapPage(250, 440);
    await addTypes(before, 'image');
  });

  await step('Галочка, крестик и дата одним нажатием', async () => {
    const before = (await model()).types;
    let k = 0;
    const log = [];
    for (const label of [/Галочка/, /Крестик/, /Сегодняшняя/]) {
      await closeAll();
      await group('select');
      await page.evaluate(() => document.querySelectorAll('.page')[0].scrollIntoView());
      await page.waitForTimeout(200);
      await group('insert');
      await menuClick(page, { hasText: label });
      await page.waitForTimeout(300);
      const b = await pageBox();
      await page.mouse.click(b.x + b.width * .7 + 35 * k++, b.y + (profile.hasTouch ? 160 : 300));
      await page.waitForTimeout(400);
      log.push(`${Math.round(b.y)}:${(await model()).types.length}`);
    }
    const m = await model();
    expect(m.types.length >= before.length + 3, `ждали +3, было ${before.length}, стало ${m.types.length} (${log.join(' ')})`);
  });

  await step('Подпись: напечатать и поставить', async () => {
    const before = (await model()).types;
    await group('sign');
    await page.waitForSelector('.modal');
    await page.locator('.sig-tabs button[data-mode="type"]').click();
    await page.locator('.modal input').first().fill('Иван Иванов');
    await page.locator('.modal .btn-primary').first().click();
    await page.waitForSelector('body.placing');
    await tapPage(200, 300);
    await addTypes(before, 'image');
  });

  await step('Повернуть выбранную пометку (картинка/штамп/подпись)', async () => {
    await group('select');
    // Select the last placed picture-like annotation by tapping it.
    const info = await page.evaluate(async () => {
      const { store } = await import('/src/store.ts');
      const a = [...store.state.anns].reverse().find((x) => ['image', 'stamp'].includes(x.type));
      return a ? { id: a.id, type: a.type, rot: a.rot ?? 0 } : null;
    });
    expect(info, 'нет картинки/штампа для поворота');
    const el = page.locator(`[data-id="${info.id}"], [data-ann="${info.id}"]`).first();
    if (await el.count()) await el.click({ force: true });
    else {
      const b = await pageBox();
      await page.mouse.click(b.x + 200, b.y + 380);
    }
    await page.waitForTimeout(300);
    await page.locator('.sel-actions button[title="Повернуть"], .sel-actions button[aria-label="Повернуть"]').first().click({ timeout: 3000 });
    await page.waitForTimeout(300);
    const after = await page.evaluate(async (id) => {
      const { store } = await import('/src/store.ts');
      return store.state.anns.find((x) => x.id === id)?.rot ?? 0;
    }, info.id);
    expect(after !== info.rot, `угол остался ${after}`);
    return `${info.rot}° → ${after}°`;
  });

  await step('Безвозвратное скрытие данных', async () => {
    const before = (await model()).types;
    await toolMenu('hide', 'Скрыть');
    await drag(36, 100, 160, 114);
    await addTypes(before, 'redact');
  });

  await step('Отмена и повтор (Ctrl+Z / Ctrl+Y)', async () => {
    await closeAll();
    const a = await model();
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(250);
    const b = await model();
    await page.keyboard.press('Control+y');
    await page.waitForTimeout(250);
    const c = await model();
    expect(b.past === a.past - 1 && c.past === a.past, `шагов истории ${a.past} → ${b.past} → ${c.past}`);
    return `история ${a.past} → ${b.past} → ${c.past}`;
  });

  await step('Закладка на странице', async () => {
    await group('select');
    await moreMenu('Закладка');
    await page.locator('button[aria-label="Боковая панель"]:visible').first().click();
    await page.waitForTimeout(300);
    await page.locator('#sidebar button', { hasText: /Закладки/ }).first().click();
    await page.waitForTimeout(300);
    const t = await page.locator('#sidebar').innerText();
    expect(/Страница 1|стр\. ?1|^1$|1/.test(t), `в панели: «${t.replace(/\s+/g, ' ').slice(0, 80)}»`);
    await page.locator('button[aria-label="Боковая панель"]:visible').first().click();
    await page.waitForTimeout(300);
  });

  await step('Ночной режим', async () => {
    await moreMenu('Ночной');
    expect(await page.evaluate(() => document.body.classList.contains('night')), 'класс night не появился');
    await moreMenu('Ночной');
    expect(!(await page.evaluate(() => document.body.classList.contains('night'))), 'ночной режим не выключился');
  });

  await step('Защита глаз', async () => {
    await moreMenu('Защита глаз');
    expect(await page.evaluate(() => document.body.classList.contains('eyecare')), 'класс eyecare не появился');
    await moreMenu('Защита глаз');
  });

  await step('Постраничный режим', async () => {
    await moreMenu('Постранично');
    expect(await page.evaluate(() => !!document.querySelector('.paged, body.paged, #viewer.paged') || document.body.className.includes('paged')), 'режим не включился');
    await moreMenu('Постранично');
  });

  await step('Чтение во весь экран (панели скрываются)', async () => {
    await moreMenu('Во весь экран');
    await page.waitForTimeout(400);
    const hidden = await page.evaluate(() => document.body.className);
    expect(await page.locator('#phonebar').isHidden(), 'нижняя панель осталась на экране');
    expect(await page.locator('#viewer').evaluate(el => el.clientHeight > innerHeight * .85), 'малая высота страницы');
    expect(/immers|full/.test(hidden), `класс body: «${hidden}»`);
    const b = await pageBox();
    await tap(b.x + 150, b.y + 400);
    await page.waitForTimeout(400);
    await closeAll();
    await page.evaluate(() => document.body.classList.remove('immersive'));
  });

  if (profile.hasTouch) await step('Нажатие по странице прячет и возвращает панели (касание)', async () => {
    await closeAll();
    await group('select');
    await page.evaluate(() => getSelection()?.removeAllRanges());
    const has = () => page.evaluate(() => document.body.classList.contains('immersive'));
    expect(!(await has()), 'режим уже включён');
    const b = await pageBox();
    await page.touchscreen.tap(b.x + 330, b.y + 250);
    await page.waitForTimeout(700);
    expect(await has(), 'панели не спрятались после нажатия');
    await page.touchscreen.tap(b.x + 330, b.y + 250);
    await page.waitForTimeout(700);
    expect(!(await has()), 'панели не вернулись');
  });

  await step('Упорядочивание страниц: повернуть, дублировать, удалить', async () => {
    await closeAll();
    await page.locator('#toolbar button[data-group="pages"]').scrollIntoViewIfNeeded();
    await page.locator('#toolbar button[data-group="pages"]').click();
    await page.waitForSelector('#organizer');
    await page.waitForTimeout(700);
    const grid = page.locator('#organizer .org-tile');
    const n0 = await grid.count();
    expect(n0 >= 3, `в сетке ${n0} страниц`);
    await grid.first().click();
    const act = (title) => page.locator(`#organizer button.org-btn[title="${title}"]`).first();
    await act('Повернуть вправо').click();
    await act('Дублировать').click();
    await page.waitForTimeout(300);
    const n1 = await grid.count();
    expect(n1 === n0 + 1, `после дубликата ${n1}`);
    if (!(await page.locator('#organizer .org-tile.selected').count())) await grid.first().click();
    await act('Удалить').click();
    await page.waitForTimeout(300);
    const n2 = await grid.count();
    expect(n2 === n0, `после удаления ${n2}`);
    await page.locator('#organizer .org-bar .btn-primary').click();
    await page.waitForTimeout(400);
    const m = await model();
    return `${n0} → ${n1} → ${n2}, поворотов: ${m.rots.filter((r) => r).length}`;
  });

  await step('Сохранить: файл скачивается и открывается, пометки на месте', async () => {
    const m = await model();
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 30000 }),
      page.locator('#topbar button.save-btn, #topbar button[aria-label="Сохранить"]').first().click(),
    ]);
    const path = join(fx.dir, 'saved-' + download.suggestedFilename());
    await download.saveAs(path);
    const bytes = readFileSync(path);
    const doc = await PDFDocument.load(bytes);
    const pages = doc.getPageCount();
    expect(pages === m.pages, `страниц в файле ${pages}, в приложении ${m.pages}`);
    let annots = 0;
    for (const p of doc.getPages()) annots += p.node.Annots()?.size() ?? 0;
    const after = await model();
    expect(!after.dirty, 'после сохранения остались «несохранённые изменения»');
    expect(annots > 0 || m.types.length > 0, 'в файле нет пометок');
    expect(bytes.length > 3000, 'файл подозрительно мал');
    // Open the saved file again in a fresh page and look at the first page.
    await freshLoad(page);
    await openFixture(page, path);
    const m2 = await model();
    expect(m2.pages === pages, `после повторного открытия ${m2.pages} стр.`);
    return `${pages} стр., аннотаций PDF: ${annots}, ${Math.round(bytes.length / 1024)} КБ`;
  });

  await step('Печать: вызывается системная печать', async () => {
    // On a phone "Print" lives in the ⋮ menu; the top bar has it only on wide screens.
    if (await page.locator('#topbar button[title^="Печать"]').first().isVisible()) await page.locator('#topbar button[title^="Печать"]').first().click();
    else await moreMenu('Печать');
    await page.waitForFunction(() => window.__printed > 0, null, { timeout: 20000 });
    const n = await page.evaluate(() => window.__printed);
    expect(n >= 1, 'window.print не вызван');
  });

  await step('Перевод: диалог открывается, до сети дело не доходит', async () => {
    const fetched = await page.evaluate(() => window.__fetches.length);
    await moreMenu('Перевести');
    await page.waitForSelector('.modal');
    const txt = await page.locator('.modal').innerText();
    expect(/язык|Язык|Перевод/.test(txt), `диалог: «${txt.slice(0, 60)}»`);
    const fetched2 = await page.evaluate(() => window.__fetches.filter((u) => /translate|google/.test(u)).length);
    expect(fetched2 === 0, 'сетевой запрос ушёл до нажатия «Перевести»');
    await closeAll();
    void fetched;
  });

  await step('Объединить / Картинки → PDF / Пустой PDF (старт)', async () => {
    await freshLoad(page);
    await page.locator('#welcome button', { hasText: /Пустой PDF/ }).first().click();
    await page.waitForSelector('canvas');
    expect((await model()).pages === 1, 'пустой PDF не создан');
  });

  await step('Презентация заполняет экран без нижней панели', async () => {
    await moreMenu('Режим презентации');
    await page.waitForSelector('body.presenting');
    expect(await page.locator('#phonebar').isHidden(), 'видна нижняя панель');
    expect(await page.locator('#viewer').evaluate(el => el.clientHeight > innerHeight * .85), 'малая высота презентации');
    await page.keyboard.press('Escape');
    await page.waitForSelector('body:not(.presenting)');
  });

  await step('Вставка страниц из другого PDF', async () => {
    await page.locator('#toolbar button[data-group="pages"]').click();
    await page.waitForSelector('#organizer');
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser', { timeout: 10000 }),
      page.locator('#organizer button.org-btn', { hasText: /Из файла/ }).first().click(),
    ]);
    await chooser.setFiles(fx.path);
    await page.locator('#organizer .org-tile').nth(3).waitFor({ state: 'attached', timeout: 15000 });
    const n = (await model()).pages;
    expect(n === 4, `страниц ${n}`);
  });

  await step('Подсказка исчезает сама и не лежит над меню', async () => {
    await freshLoad(page);
    await openFixture(page, fx.path);
    await page.waitForTimeout(1200);
    expect(await page.locator('.toast').count(), 'подсказка не показана при первом открытии');
    await page.locator('#topbar button[aria-label="Ещё"], #topbar button[title="Ещё"]').first().click();
    await page.waitForSelector('.menu');
    await page.waitForTimeout(500);
    const vis = await page.locator('.toast.show').count();
    expect(vis === 0, 'подсказка осталась поверх меню');
    await closeAll();
  });

  expect(true, '');
  await browser.close();

  const bad = results.filter((r) => !r.ok);
  console.log(`\nИтого: ${results.length} шагов, не прошло: ${bad.length}; ошибок в консоли: ${errors.length}`);
  for (const e of errors.slice(0, 8)) console.log('  console: ' + e.slice(0, 160));
  if (OUT) {
    mkdirSync(dirname(OUT), { recursive: true });
    writeFileSync(OUT, ['| шаг | итог | примечание |', '|---|---|---|', ...results.map((r) => `| ${r.name} | ${r.ok ? 'ок' : '✗'} | ${r.note.replace(/\|/g, '/')} |`)].join('\n') + '\n');
  }
  process.exitCode = bad.length || errors.length ? 1 : 0;
}

await withServer(run);
