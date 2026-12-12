import { ChevronLeft, ChevronRight, ChevronsDown, Minus, Plus, SlidersHorizontal, Square } from 'lucide';
import { keepScreenOn } from '../features/native';
import { notePage } from '../features/recent';
import { t } from '../i18n';
import { store } from '../store';
import { dialog, field, h, iconButton, promptDialog, select } from '../ui/dom';
import { hiddenPages, nearby, pageParagraphs, speeds } from './reflow';
import type { Viewer } from './viewer';

let stopScroll: (() => void) | null = null;

/** Accumulate fractional pixels between frames, including on high refresh rate phones. */
export function autoScroll(viewer: Viewer, keepAwake: boolean, flow?: HTMLElement): void {
  stopScroll?.();
  const target = flow ?? viewer.scroller;
  const wasPaged = !flow && viewer.paged;
  const wasSpread = viewer.spread;
  if (wasPaged) viewer.setPaged(false);
  const scope = new AbortController();
  const rate = select(speeds.map((_, i) => [String(i), String(i + 1)]), '2');
  rate.setAttribute('aria-label', t('speed'));
  const bar = h('div.reader-scroll', {}, t('speed'), rate, iconButton(Square, t('stop'), () => stop()));
  (flow ? document.body : viewer.scroller.parentElement!).append(bar);
  let frame = 0;
  let previous = performance.now();
  let remainder = 0;
  keepScreenOn(true);
  function stop() {
    if (scope.signal.aborted) return;
    scope.abort();
    cancelAnimationFrame(frame);
    bar.remove();
    stopScroll = null;
    keepScreenOn(keepAwake && store.isOpen);
    if (wasPaged) {
      if (wasSpread && viewer.wide.matches) viewer.setSpread(true);
      else viewer.setPaged(true);
    }
  }
  stopScroll = stop;
  const tick = (now: number) => {
    if (!store.isOpen || !target.isConnected || target.scrollTop + target.clientHeight >= target.scrollHeight - 1) return stop();
    remainder += Math.min(100, now - previous) * speeds[+rate.value] / 1000;
    previous = now;
    if (remainder >= 1) {
      target.scrollTop += Math.floor(remainder);
      remainder %= 1;
    }
    frame = requestAnimationFrame(tick);
  };
  const options = { signal: scope.signal, capture: true };
  for (const kind of ['pointerdown', 'wheel', 'keydown']) {
    document.addEventListener(kind, e => {
      if (!bar.contains(e.target as Node)) stop();
    }, options);
  }
  document.addEventListener('visibilitychange', stop, options);
  frame = requestAnimationFrame(tick);
}

const prefs = {
  size: ['14', '16', '18', '20', '22', '24', '26', '28', '30', '32'],
  font: ['serif', 'sans-serif'],
  leading: ['1.3', '1.6', '1.9', '2.2'],
  margins: ['12', '20', '32', '44'],
  theme: ['light', 'warm', 'dark'],
};

type Setting = keyof typeof prefs;

function loadOptions(): Record<Setting, string> {
  const values = { size: '20', font: 'serif', leading: '1.6', margins: '20', theme: document.documentElement.dataset.theme ?? 'light' };
  try {
    const saved = JSON.parse(localStorage.getItem('pr.reader') ?? '{}');
    for (const key of Object.keys(prefs) as Setting[]) {
      if (prefs[key].includes(saved[key])) values[key] = saved[key];
    }
  } catch { /* private browsing or invalid settings */ }
  return values;
}

/** Full-window dialog uses the existing back-button, escape, and modal keyboard handling. */
export async function readingMode(viewer: Viewer, keepAwake: boolean): Promise<void> {
  const pages = store.state.pages;
  if (!pages.length) return;
  const skip = hiddenPages();
  const options = loadOptions();
  const scope = new AbortController();
  let current = viewer.current;
  let originalPage: number | undefined;
  let originalY: number | undefined;
  let close: HTMLButtonElement;
  const flow = h('div.reader-flow', { tabindex: 0 });
  const title = h('button.reader-number', { title: t('goToPage'), 'aria-label': t('goToPage') });
  const back = iconButton(ChevronLeft, t('prevPage'), () => go(current - 1));
  const next = iconButton(ChevronRight, t('nextPage'), () => go(current + 1));
  const progress = h('progress', { max: pages.length, 'aria-label': t('page') });
  const jump = h('button.btn.reader-jump', { hidden: true }, t('readerOriginal'));
  const bottom = h('div.reader-footer', {}, back, title, next, jump);
  const adjustments = h('div.reader-settings', { hidden: true });
  const body = h('div.reader-body', {}, adjustments, flow, progress, bottom);
  const slots = pages.map((_, i) => h('section.reader-slot', { 'data-page': i + 1 }));
  flow.append(...slots);
  const live = new Map<number, AbortController>();

  // Placeholder heights are replaced with actual measured heights when pages leave the window.
  // Correcting scrollTop explicitly also works on browsers without scroll anchoring.
  function preservePosition(change: () => void) {
    const top = slots[current].offsetTop;
    change();
    flow.scrollTop += slots[current].offsetTop - top;
  }

  async function render(index: number, signal: AbortSignal) {
    const slot = slots[index];
    const page = pages[index];
    const article = h('article', {}, h('div.reader-marker', {}, t('page') + ' ' + (index + 1)));
    const reveal = (y?: number) => {
      if (window.getSelection()?.toString()) return;
      jump.hidden = false;
      jump.onclick = () => {
        originalPage = index;
        originalY = y;
        close.click();
      };
    };
    try {
      if (skip.has(page.id)) article.append(h('p', {}, t('readerHidden')));
      else {
        const paragraphs = await pageParagraphs(page);
        if (signal.aborted) return;
        for (const p of paragraphs) {
          const text = h(p.heading ? 'h2' : 'p', { dir: 'auto', title: t('readerOriginal') }, p.text);
          text.onclick = () => reveal(p.y);
          article.append(text);
        }
        if (!paragraphs.length) {
          // A scan stays in the flow as a bounded preview, released with its slot.
          const view = viewer.order[index];
          const unit = view.proxy.getViewport({ scale: 1, rotation: view.rotation });
          const scale = Math.min(1500 / unit.width, 2000 / unit.height);
          const viewport = view.proxy.getViewport({ scale, rotation: view.rotation });
          const canvas = h('canvas', { width: Math.ceil(viewport.width), height: Math.ceil(viewport.height) });
          const task = view.proxy.render({ canvas, viewport, background: '#fff' });
          signal.addEventListener('abort', () => task.cancel(), { once: true });
          await task.promise;
          canvas.onclick = () => reveal();
          article.append(canvas);
        }
      }
    } catch {
      if (!signal.aborted) article.append(h('p', {}, t('readerFail')));
    }
    if (signal.aborted) return;
    preservePosition(() => {
      slot.replaceChildren(article);
      slot.style.height = '';
    });
  }

  function update(index: number) {
    if (current !== index) {
      jump.hidden = true;
      notePage(index);
    }
    current = index;
    title.textContent = (index + 1) + ' / ' + pages.length;
    progress.value = index + 1;
    back.disabled = index === 0;
    next.disabled = index === pages.length - 1;
    const windowPages = nearby(index, pages.length);
    for (const [i, job] of live) {
      if (windowPages.includes(i)) continue;
      job.abort();
      live.delete(i);
      slots[i].style.height = slots[i].offsetHeight + 'px';
      slots[i].replaceChildren();
    }
    for (const i of windowPages) {
      if (live.has(i)) continue;
      const job = new AbortController();
      live.set(i, job);
      void render(i, job.signal);
    }
  }

  function go(index: number) {
    if (!Number.isInteger(index) || index < 0 || index >= pages.length) return;
    update(index);
    flow.scrollTop = slots[index].offsetTop;
  }

  flow.onscroll = () => {
    const y = flow.scrollTop + Math.min(64, flow.clientHeight * 0.2);
    let lo = 0;
    let hi = pages.length;
    while (lo + 1 < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (slots[mid].offsetTop <= y) lo = mid;
      else hi = mid;
    }
    if (lo !== current) update(lo);
  };
  title.onclick = async () => {
    const result = await promptDialog(t('goToPage'), t('page'), String(current + 1), 'number');
    if (result) go(+result - 1);
  };

  const smaller = iconButton(Minus, t('size') + ' −', () => resize(-1));
  const larger = iconButton(Plus, t('size') + ' +', () => resize(1));
  const size = h('span.reader-size');
  const settings = iconButton(SlidersHorizontal, t('settings'), () => {
    preservePosition(() => { adjustments.hidden = !adjustments.hidden; });
    settings.setAttribute('aria-expanded', String(!adjustments.hidden));
  });
  const play = iconButton(ChevronsDown, t('readerScroll'), () => autoScroll(viewer, keepAwake, flow));
  function resize(delta: number) {
    const next = prefs.size[prefs.size.indexOf(options.size) + delta];
    if (next) apply('size', next);
  }
  function apply(key: Setting, value: string) {
    options[key] = value;
    try { localStorage.setItem('pr.reader', JSON.stringify(options)); } catch { /* optional */ }
    preservePosition(() => {
      flow.style.fontSize = options.size + 'px';
      flow.style.fontFamily = options.font === 'serif' ? 'Georgia, serif' : 'system-ui, sans-serif';
      flow.style.lineHeight = options.leading;
      flow.style.paddingInline = options.margins + 'px';
      flow.dataset.paper = options.theme;
      size.textContent = options.size;
      smaller.disabled = options.size === prefs.size[0];
      larger.disabled = options.size === prefs.size.at(-1);
    });
  }
  function control(key: Setting, label: string, names: string[]) {
    const input = select(prefs[key].map((value, i) => [value, names[i]]), options[key]);
    input.onchange = () => apply(key, input.value);
    return field(label, input);
  }
  adjustments.append(
    control('font', t('font'), [t('fontSerif'), t('fontSans')]),
    control('theme', t('theme'), [t('themeLight'), t('readerWarm'), t('themeDark')]),
    control('leading', t('readerLeading'), prefs.leading),
    control('margins', t('readerMargins'), prefs.margins.map(x => x + ' px')),
  );
  const turn = (dir: number) => {
    if (body.closest('.modal-backdrop') === Array.from(document.querySelectorAll('.modal-backdrop')).at(-1)) go(current + dir);
  };
  window.addEventListener('readerNext', () => turn(1), { signal: scope.signal });
  window.addEventListener('readerPrevious', () => turn(-1), { signal: scope.signal });
  await dialog({
    title: t('readerMode'),
    body,
    onOpen(box) {
      box.classList.add('reader');
      box.parentElement!.classList.add('reader-backdrop');
      close = box.querySelector<HTMLButtonElement>('.modal-header button')!;
      close.before(smaller, size, larger, settings, play);
      apply('size', options.size);
      go(current);
      flow.focus({ preventScroll: true });
      store.addEventListener('change', () => {
        if (store.state.pages !== pages) close.click();
      }, { signal: scope.signal });
    },
  });
  scope.abort();
  stopScroll?.();
  for (const job of live.values()) job.abort();
  if (store.state.pages === pages) {
    viewer.scrollToPage(originalPage ?? current, { userY: originalY });
  }
}
