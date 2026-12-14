// Checks that every visible button, menu item and dialog button can be pressed:
// the element at its centre is the button itself (nothing lies on top of it),
// it is inside the screen (and outside the status/navigation bars), and pressing
// it raises no console errors.
//
//   node scripts/qa/clickable.mjs [--out docs/reports/bugs-1/clickable.md] [--quick]
//
// Runs against a dev server (QA_URL, default http://127.0.0.1:5173/; started if absent).
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { DESKTOP, PHONE, freshLoad, launch, openFixture, withServer, writeFixture } from './lib.mjs';

const args = process.argv.slice(2);
const OUT = args.includes('--out') ? args[args.indexOf('--out') + 1] : null;
const QUICK = args.includes('--quick'); // audit only, no pressing

// Simulated Android 15 edge-to-edge: the page is drawn under the status bar (48px) and the gesture bar (34px).
const INSETS = { top: 48, bottom: 34 };
const ONLY = args.includes('--only') ? args[args.indexOf('--only') + 1] : null;
const ALL_PROFILES = [
  { ...PHONE, name: 'phone 390', insets: null },
  { ...PHONE, name: 'phone 390 + system bars', insets: INSETS },
  { ...DESKTOP, name: 'desktop 1280', insets: null },
];
const PROFILES = ONLY ? ALL_PROFILES.filter((p) => args.includes('--exact') ? p.name === ONLY : p.name.includes(ONLY)) : ALL_PROFILES;
if (!PROFILES.length) throw new Error('No matching QA profile');

/** Runs in the page: lists the pressable elements of the topmost layer and checks each. */
async function auditInPage({ insets }) {
  // The scroll badge stops accepting clicks on the first frame of its fade,
  // while its computed opacity is still 1. Measure the settled state. Keep
  // checking the badge normally when visible, even if something covers it.
  const badge = document.querySelector('#pageBadge:not(.show)');
  const fade = badge?.getAnimations().find(a => a.transitionProperty === 'opacity');
  if (fade) await fade.finished.catch(() => {}); // scrolling can reverse a fade
  const scope = [...document.querySelectorAll('.modal-backdrop')].pop() || document.querySelector('.menu') || document.querySelector('#organizer') || document.body;
  const sel = 'button, a[href], input:not([type=hidden]), select, textarea, [role=menuitem], [role=menuitemcheckbox], [role=button], [role=tab], summary, label.btn';
  const vis = (el) => {
    const r = el.getClientRects();
    if (!r.length) return false;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none') return false;
    for (let n = el; n && n !== document.body; n = n.parentElement) {
      const c = getComputedStyle(n);
      if (c.display === 'none' || c.visibility === 'hidden') return false;
    }
    const b = el.getBoundingClientRect();
    return b.width > 0 && b.height > 0;
  };
  const describe = (el) => {
    if (!el) return 'ничего';
    const t = el.tagName.toLowerCase();
    const id = el.id ? '#' + el.id : '';
    const cls = el.classList.length ? '.' + [...el.classList].slice(0, 2).join('.') : '';
    return t + id + cls;
  };
  const name = (el) =>
    (el.getAttribute('aria-label') || el.title || el.textContent || el.getAttribute('placeholder') || el.value || el.id || el.tagName).replace(/\s+/g, ' ').trim().slice(0, 40);
  const out = [];
  let n = 0;
  document.querySelectorAll('[data-qa-id]').forEach((e) => e.removeAttribute('data-qa-id'));
  for (const el of scope.querySelectorAll(sel)) {
    if (!vis(el) || el.disabled || el.closest('[inert]')) continue;
    // Hidden by design: fully transparent and not reacting to the pointer (the page-number badge between scrolls).
    let ghost = false;
    for (let n = el; n; n = n.parentElement) {
      const c = getComputedStyle(n);
      if (parseFloat(c.opacity) < 0.99 && c.pointerEvents === 'none') ghost = true;
    }
    if (ghost) continue;
    if (el.type === 'file') continue;
    el.setAttribute('data-qa-id', String(n));
    // Things inside scrolling bars (the tool bar) are reached by scrolling; bring it into view like a finger would.
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const b = el.getBoundingClientRect();
    const cx = b.left + b.width / 2;
    const cy = b.top + b.height / 2;
    const W = window.innerWidth;
    const H = window.innerHeight;
    let status = 'ок';
    const eps = 1;
    if (b.left < -eps || b.top < -eps || b.right > W + eps || b.bottom > H + eps || cx < 0 || cy < 0 || cx > W || cy > H) status = 'за экраном';
    else if (insets && (b.top < insets.top - eps || b.bottom > H - insets.bottom + eps) && !scope.classList?.contains('modal-backdrop')) status = 'в системной зоне';
    else if (insets && scope.classList?.contains('modal-backdrop')) {
      const m = scope.querySelector('.modal')?.getBoundingClientRect();
      if (m && (m.top < insets.top - eps || m.bottom > H - insets.bottom + eps)) status = 'в системной зоне';
    }
    if (status === 'ок') {
      const top = document.elementFromPoint(cx, cy);
      const same = top && (el === top || el.contains(top) || top.contains(el) || (el.labels && [...el.labels].some((l) => l === top || l.contains(top))) || top.closest('label') === el.closest('label') && !!top.closest('label'));
      if (!same) status = 'перекрыта ' + describe(top);
    }
    out.push({ id: n, name: name(el), kind: describe(el), status, cx, cy, w: Math.round(b.width), h: Math.round(b.height) });
    n++;
  }
  return out;
}

async function run() {
  const { path } = await writeFixture('qa.pdf', 3);
  const all = [];
  const problems = [];
  for (const profile of PROFILES) {
    const { browser, ctx, page } = await launch(profile);
    const consoleErrors = [];
    page.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text()));
    page.on('pageerror', (e) => consoleErrors.push('pageerror: ' + e.message));
    page.on('dialog', (d) => void d.accept().catch(() => {}));
    page.on('filechooser', (fc) => !page.qaOpening && void fc.setFiles([]).catch(() => {}));
    page.on('download', (d) => void d.cancel().catch(() => {}));
    ctx.on('page', (p) => p !== page && void p.close().catch(() => {}));
    await ctx.addInitScript(() => {
      window.print = () => {};
      window.open = () => null;
    });
    const rows = [];
    const note = (state, r, err = '') => {
      const status = err ? `ошибка: ${err}` : r.status;
      rows.push({ profile: profile.name, state, name: r.name, kind: r.kind, status, w: r.w, h: r.h });
      if (status !== 'ок') problems.push(`${profile.name} | ${state} | ${r.name} | ${status}`);
    };

    const load = async () => {
      await freshLoad(page);
      if (profile.insets) await page.addStyleTag({ content: `:root{--safe-top:${profile.insets.top}px !important;--safe-bottom:${profile.insets.bottom}px !important}` });
      await page.waitForSelector('#welcome button');
    };
    const withDoc = async () => {
      for (let attempt = 0; ; attempt++) {
        try {
          await load();
          await openFixture(page, path, 180);
          return;
        } catch (e) {
          if (attempt >= 2) throw e;
        }
      }
    };
    const press = async (cx, cy) => {
      if (profile.hasTouch) await page.touchscreen.tap(cx, cy);
      else await page.mouse.click(cx, cy);
    };
    const settle = async () => {
      for (let i = 0; i < 3; i++) {
        await page.keyboard.press('Escape').catch(() => {});
        await page.waitForTimeout(60);
      }
    };
    const audit = (state) => page.evaluate(auditInPage, { insets: profile.insets }).then((list) => (list.forEach((r) => note(state, r)), list));

    /** Audits the current layer, then presses every element in it (re-establishing the state with `again()` when needed). */
    const sweep = async (state, again) => {
      const list = await audit(state);
      if (QUICK) return list;
      const signature = (l) => l.map((x) => `${x.name}:${x.kind}`).join('|');
      const base = signature(list);
      let dirty = false;
      for (const r of list) {
        if (r.status !== 'ок') continue;
        const before = consoleErrors.length;
        if (dirty) {
          await again?.();
          dirty = false;
        }
        const list2 = await page.evaluate(auditInPage, { insets: profile.insets });
        const same = list2.find((x) => x.id === r.id && x.name === r.name);
        if (!same || same.status !== 'ок') {
          dirty = true;
          continue;
        }
        const t = await page.evaluate((id) => {
          const el = document.querySelector(`[data-qa-id="${id}"]`);
          el?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
          const b = el?.getBoundingClientRect();
          return b ? { cx: b.left + b.width / 2, cy: b.top + b.height / 2, tag: el.tagName } : null;
        }, r.id);
        if (!t) continue;
        await press(t.cx, t.cy).catch((e) => consoleErrors.push('tap: ' + e.message));
        await page.waitForTimeout(120);
        const fresh = consoleErrors.slice(before).filter((m) => !/Failed to load resource|favicon|ERR_FAILED|net::/.test(m));
        if (fresh.length) note(state + ' → нажатие', { ...r, status: '' }, fresh[0].slice(0, 120));
        await settle();
        // Only rebuild the state when the press changed it (a dialog opened, a mode switched, the document closed).
        const now = await page.evaluate(auditInPage, { insets: profile.insets }).catch(() => []);
        if (signature(now) !== base) dirty = true;
      }
      return list;
    };

    // ---- 1. start screen
    await load();
    await sweep('старт', load);

    // ---- 2. open document: top bar, tool bar
    await withDoc();
    await sweep('документ', withDoc);

    // ---- 3. the "⋮" menu and every dialog it opens
    const openMore = async (reuse = false) => {
      if (!reuse) await withDoc();
      await page.locator('button[title="Ещё"], button[aria-label="Ещё"]').first().click();
      await page.waitForSelector('.menu');
    };
    await openMore();
    await sweep('меню «⋮»', openMore);
    // Restore the popup after pressing its items and expose nested actions.
    const expandMore = async (reuse = false) => {
      await openMore(reuse);
      await page.evaluate(() => document.querySelectorAll('.menu [aria-expanded="false"]').forEach((el) => el.click()));
    };
    await expandMore();
    if (await page.locator('.menu-sub').count()) await audit('раскрытое меню');
    const menuLabels = await page.evaluate(() => [...document.querySelectorAll('.menu .menu-item')].map((b) => b.textContent.trim()));
    // During a layout audit we can dismiss a read-only dialog and reopen
    // the same menu. Reload after any action that changed the document or mode.
    let reuse = false;
    for (let i = 0; i < menuLabels.length; i++) {
      if (i) await expandMore(reuse);
      reuse = false;
      const label = menuLabels[i];
      // Items that only toggle a mode or open an outside page leave no dialog behind; those that do are audited.
      const action = page.locator('.menu .menu-item').nth(i);
      if (!await action.isEnabled()) continue;
      await action.click({ timeout: 5000 });
      await page.waitForTimeout(350);
      if (await page.locator('.modal-backdrop').count()) {
        const reopen = async () => {
          await expandMore();
          await page.locator('.menu .menu-item').nth(i).click();
          await page.waitForTimeout(350);
        };
        await sweep(`диалог «${label.slice(0, 28)}»`, reopen);
        if (QUICK) {
          await page.keyboard.press('Escape');
          reuse = await page.evaluate(() => !document.querySelector('.modal-backdrop, #organizer, .menu') &&
            !!document.querySelector('#moreActions')?.getClientRects().length && !!document.querySelector('.pageCanvas'));
        }
      }
    }

    // ---- 4. each tool of the tool bar (and the menus of tool groups)
    await withDoc();
    const toolButtons = await page.evaluate(() => [...document.querySelectorAll('#toolbar button')].filter((b) => b.getClientRects().length).map((b) => (b.getAttribute('aria-label') || b.title || b.textContent).trim()));
    for (const [i, label] of toolButtons.entries()) {
      if (QUICK) {
        await settle();
        if (await page.locator('.modal-backdrop, #organizer, .menu').count()) await withDoc();
      } else await withDoc();
      const btn = page.locator('#toolbar button').filter({ visible: true }).nth(i);
      await btn.scrollIntoViewIfNeeded().catch(() => {});
      await btn.click().catch(() => {});
      await page.waitForTimeout(250);
      const reopen = async () => {
        await withDoc();
        const b = page.locator('#toolbar button').filter({ visible: true }).nth(i);
        await b.scrollIntoViewIfNeeded().catch(() => {});
        await b.click().catch(() => {});
        await page.waitForTimeout(250);
      };
      if (await page.locator('.menu').count()) await sweep(`меню «${label.slice(0, 24)}»`, reopen);
      else if (await page.locator('.modal-backdrop').count()) await sweep(`диалог «${label.slice(0, 24)}»`, reopen);
      else await audit(`инструмент «${label.slice(0, 24)}»`);
    }

    // ---- 5. side panel with each tab, search bar, page organizer
    await withDoc();
    await page.locator('button[aria-label="Боковая панель"]:visible').first().click();
    await page.waitForTimeout(400);
    const tabs = await page.evaluate(() => [...document.querySelectorAll('#sidebar [role=tab], #sidebar .tab, #sidebar .side-tab')].map((x) => x.textContent.trim() || x.title));
    await audit('боковая панель');
    for (let i = 0; i < tabs.length; i++) {
      await page.locator('#sidebar [role=tab], #sidebar .tab, #sidebar .side-tab').nth(i).click().catch(() => {});
      await page.waitForTimeout(250);
      await audit(`боковая панель: ${tabs[i] || i}`);
    }
    await withDoc();
    await page.locator('button[aria-label^="Поиск"]:visible').first().click();
    await page.waitForTimeout(300);
    await audit('поиск');
    await withDoc();
    const org = page.locator('#toolbar button, #topbar button').filter({ hasText: /Страницы|Менять порядок/ }).first();
    if (await org.count()) {
      await org.click().catch(() => {});
      await page.waitForTimeout(500);
      await audit('упорядочивание страниц');
    }
    await browser.close();
    all.push(...rows);
    const bad = rows.filter((r) => r.status !== 'ок').length;
    console.log(`${profile.name}: проверено ${rows.length}, проблем ${bad}`);
  }

  const bad = all.filter((r) => r.status !== 'ок');
  const md = [
    '| профиль | состояние | кнопка | статус |',
    '|---|---|---|---|',
    ...all.map((r) => `| ${r.profile} | ${r.state} | ${r.name.replace(/\|/g, '/')} | ${r.status} |`),
  ].join('\n');
  if (OUT) {
    mkdirSync(dirname(OUT), { recursive: true });
    writeFileSync(OUT, md + '\n');
  }
  console.log(`\nИтого: ${all.length} проверок, проблем: ${bad.length}`);
  for (const p of problems) console.log('  ✗ ' + p);
  process.exitCode = bad.length ? 1 : 0;
}

await withServer(run);
