import { matchCommands, type Command } from './commandSearch';
import { createElement, Search, type IconNode } from 'lucide';
import { t } from '../i18n';
import { isNativeApp, nativeSave } from '../features/native';

type Child = Node | string | null | undefined | false;
type Attrs = Record<string, string | number | boolean | EventListener | undefined | null>;

/** Tiny element builder: h('div.cls#id', {title: 'x', onclick: fn}, ...children). */
export function h<K extends keyof HTMLElementTagNameMap>(sel: K | `${K}.${string}` | `${K}#${string}`, attrs: Attrs = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const m = /^([a-z0-9-]+)((?:[.#][\w-]+)*)$/i.exec(sel);
  const tag = (m ? m[1] : sel) as K;
  const el = document.createElement(tag);
  if (m && m[2]) {
    for (const part of m[2].match(/[.#][\w-]+/g) ?? []) {
      if (part[0] === '.') el.classList.add(part.slice(1));
      else el.id = part.slice(1);
    }
  }
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v as EventListener);
    else if (k === 'class') el.className += (el.className ? ' ' : '') + String(v);
    else if (k === 'style') el.setAttribute('style', String(v));
    else if (v === true) el.setAttribute(k, '');
    else if (k in el && typeof v !== 'boolean' && k !== 'list' && k !== 'form') (el as unknown as Record<string, unknown>)[k] = v;
    else el.setAttribute(k, String(v));
  }
  for (const c of children) if (c !== null && c !== undefined && c !== false) el.append(c);
  return el;
}

export function icon(node: IconNode, size = 20): SVGElement {
  const el = createElement(node, { width: size, height: size, 'stroke-width': 1.8, 'aria-hidden': 'true' });
  el.classList.add('icon');
  return el;
}

export function iconButton(node: IconNode, label: string, onclick: (e: MouseEvent) => void, cls = ''): HTMLButtonElement {
  const b = h('button', { class: `icon-btn ${cls}`.trim(), type: 'button', title: label, 'aria-label': label });
  b.append(icon(node));
  b.addEventListener('click', onclick);
  return b;
}

/**
 * The key pressed as a lowercase Latin letter or digit, whatever the keyboard
 * layout: with a Russian layout Ctrl+S arrives as Ctrl+"ы", and the physical key
 * says it is S. Other keys ("?", "+", "Escape"…) come as they are.
 */
export function keyName(e: KeyboardEvent): string {
  const k = e.key ?? '';
  if (/^[a-z0-9]$/i.test(k)) return k.toLowerCase();
  const m = /^(?:Key([A-Z])|Digit([0-9]))$/.exec(e.code ?? '');
  if (m && k.length === 1) return (m[1] ?? m[2]).toLowerCase();
  return k.toLowerCase();
}

// ---- toasts ----

/** How long a hint (first tip, paged-mode tip) stays on screen, ms. */
export const HINT_MS = 4500;

export type ToastKind = 'info' | 'error' | 'success';
export type ToastDismissCause = 'timer' | 'tap' | 'dialog' | 'menu';

/**
 * Whether a toast of `kind` goes away on `cause`.
 * A tap or a dialog sends away plain information only (errors/success stay until their time is up);
 * an opened menu clears everything so no notice lies over the menu items; the timer ends any toast.
 */
export function shouldDismissToast(kind: ToastKind, cause: ToastDismissCause): boolean {
  if (cause === 'timer' || cause === 'menu') return true;
  return kind === 'info';
}

let toastHost: HTMLElement | null = null;

export function toast(msg: string, kind: 'info' | 'error' | 'success' = 'info', ms = 3200): void {
  if (!toastHost) {
    toastHost = h('div.toasts', { role: 'status', 'aria-live': 'polite' });
    document.body.appendChild(toastHost);
    // A tap anywhere sends the notices away (they never block the tap itself: they ignore the pointer).
    document.addEventListener('pointerdown', () => dismissToasts('tap'), true);
  }
  const el = h('div', { class: `toast toast-${kind}` }, msg);
  toastHost.appendChild(el);
  requestAnimationFrame(() => el.classList.add('show'));
  setTimeout(() => removeToast(el), ms);
}

function removeToast(el: HTMLElement): void {
  if (!el.isConnected || el.dataset.gone) return;
  el.dataset.gone = '1';
  el.classList.remove('show');
  setTimeout(() => el.remove(), 300);
}

/** Hides the notices on screen (all, or only the plain information ones: errors stay until their time is up). */
export function dismissToasts(cause: ToastDismissCause = 'menu'): void {
  toastHost?.querySelectorAll<HTMLElement>('.toast').forEach((el) => {
    const kind = (['error', 'success'] as const).find((k) => el.classList.contains(`toast-${k}`)) ?? 'info';
    if (shouldDismissToast(kind, cause)) removeToast(el);
  });
}

// ---- modal dialogs ----

export interface DialogAction<T> {
  label: string;
  value: T | (() => T | undefined | Promise<T | undefined>);
  primary?: boolean;
  danger?: boolean;
}

export interface DialogOptions<T> {
  title: string;
  body?: Node | string;
  actions?: DialogAction<T>[];
  wide?: boolean;
  /** Value resolved when the dialog is dismissed (Escape, backdrop, close button). */
  dismissValue?: T;
  onOpen?: (dlg: HTMLElement, finish: (value: T) => void) => void;
}

const stack: HTMLElement[] = [];
const closers = new Map<HTMLElement, () => void>();

/** Closes the topmost dialog as if its ✕ was pressed (the phone's Back button). */
export function dismissTopDialog(): boolean {
  const top = stack[stack.length - 1];
  const close = top && closers.get(top);
  if (!close) return false;
  close();
  return true;
}

export function dialog<T>(opts: DialogOptions<T>): Promise<T | undefined> {
  dismissToasts('dialog');
  return new Promise((resolve) => {
    const backdrop = h('div.modal-backdrop');
    const box = h('div', { class: `modal${opts.wide ? ' modal-wide' : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': opts.title });
    const close = () => finish(opts.dismissValue);
    const header = h('div.modal-header', {}, h('h2', {}, opts.title));
    const closeBtn = h('button.icon-btn', { type: 'button', title: t('close'), 'aria-label': t('close'), onclick: close }, '✕');
    header.append(closeBtn);
    const body = h('div.modal-body');
    if (opts.body) body.append(opts.body);
    box.append(header, body);
    let done = false;
    const finish = (v: T | undefined) => {
      if (done) return;
      done = true;
      backdrop.remove();
      stack.splice(stack.indexOf(backdrop), 1);
      closers.delete(backdrop);
      document.removeEventListener('keydown', onKey, true);
      resolve(v);
    };
    if (opts.actions?.length) {
      const footer = h('div.modal-footer');
      for (const a of opts.actions) {
        const btn = h('button', { type: 'button', class: `btn${a.primary ? ' btn-primary' : ''}${a.danger ? ' btn-danger' : ''}` }, a.label);
        btn.addEventListener('click', async () => {
          if (typeof a.value === 'function') {
            const v = await (a.value as () => T | undefined | Promise<T | undefined>)();
            if (v !== undefined) finish(v);
          } else finish(a.value);
        });
        footer.append(btn);
      }
      box.append(footer);
    }
    const onKey = (e: KeyboardEvent) => {
      if (stack[stack.length - 1] !== backdrop) return;
      if (e.key === 'Escape') {
        e.stopPropagation();
        close();
      } else if (e.key === 'Enter' && !(e.target instanceof HTMLTextAreaElement) && !(e.target instanceof HTMLButtonElement)) {
        const primary = box.querySelector<HTMLButtonElement>('.modal-footer .btn-primary');
        if (primary) {
          e.preventDefault();
          primary.click();
        }
      }
    };
    document.addEventListener('keydown', onKey, true);
    backdrop.addEventListener('pointerdown', (e) => {
      if (e.target === backdrop) close();
    });
    backdrop.append(box);
    document.body.append(backdrop);
    stack.push(backdrop);
    closers.set(backdrop, close);
    opts.onOpen?.(box, finish);
    const first = box.querySelector<HTMLElement>('input:not([type=hidden]), textarea, select');
    (first ?? box.querySelector<HTMLElement>('.btn-primary'))?.focus();
  });
}

export async function confirmDialog(message: string, okLabel = t('ok'), danger = false): Promise<boolean> {
  const r = await dialog<boolean>({
    title: t('appName'),
    body: h('p', {}, message),
    actions: [
      { label: t('cancel'), value: false },
      { label: okLabel, value: true, primary: !danger, danger },
    ],
    dismissValue: false,
  });
  return !!r;
}

export async function promptDialog(title: string, label: string, value = '', type = 'text', okLabel = t('ok')): Promise<string | null> {
  const input = h('input', { type, value, class: 'input', autocomplete: type === 'password' ? 'current-password' : 'off' });
  const r = await dialog<string | null>({
    title,
    body: h('label.field', {}, h('span', {}, label), input),
    actions: [
      { label: t('cancel'), value: null },
      { label: okLabel, value: () => input.value, primary: true },
    ],
    dismissValue: null,
  });
  return r ?? null;
}

export function field(label: string, control: HTMLElement): HTMLLabelElement {
  return h('label.field', {}, h('span', {}, label), control);
}

export function select(options: [string, string][], value: string): HTMLSelectElement {
  const s = h('select.input');
  for (const [v, l] of options) s.append(new Option(l, v, false, v === value));
  return s;
}

// ---- popup menus ----

export interface MenuItem extends Command {
  icon?: IconNode;
  action: () => void;
  checked?: boolean;
  disabled?: boolean;
  separatorBefore?: boolean;
  /** Starts a titled section. */
  section?: string;
  /** Stable name, used to pick the items the short phone menu keeps on top. */
  id?: string;
  /** Turns the item into an expandable group (tap to show/hide the items inside). */
  children?: MenuItem[];
}

let menuCleanup: (() => void) | null = null;

/** Closes the open popup menu, if any. */
export function closeMenu(): boolean {
  if (!menuCleanup) return false;
  menuCleanup();
  return true;
}

/** Sizes of the system bars the page is drawn under (status bar, navigation bar, cutouts), in px. */
export function safeInsets(): { top: number; right: number; bottom: number; left: number } {
  const probe = h('div', { style: 'position:fixed;visibility:hidden;pointer-events:none;padding:var(--safe-top) var(--safe-right) var(--safe-bottom) var(--safe-left)' });
  document.body.append(probe);
  const cs = getComputedStyle(probe);
  const v = (x: string) => parseFloat(x) || 0;
  const r = { top: v(cs.paddingTop), right: v(cs.paddingRight), bottom: v(cs.paddingBottom), left: v(cs.paddingLeft) };
  probe.remove();
  return r;
}

export interface Insets { top: number; right: number; bottom: number; left: number }

/**
 * Where a popup menu of size mw×mh goes: below the anchor, flipped above it near the bottom edge,
 * always inside the free area (window minus system bars, 8 px margin); a tall menu is pinned to the top of the free area.
 */
export function menuPosition(
  r: { top: number; bottom: number; left: number; right: number },
  mw: number,
  mh: number,
  win: { width: number; height: number },
  inset: Insets,
): { left: number; top: number } {
  const minTop = 8 + inset.top;
  const maxBottom = win.height - 8 - inset.bottom;
  let left = Math.min(win.width - mw - 8 - inset.right, Math.max(8 + inset.left, r.right - mw));
  let top = r.bottom + 4;
  if (top + mh > maxBottom) top = Math.max(minTop, r.top - mh - 4);
  top = Math.min(Math.max(top, minTop), Math.max(minTop, maxBottom - mh));
  if (r.left < 120 && r.right - mw < 8) left = Math.max(8, r.left);
  return { left, top };
}

export function openMenu(anchor: HTMLElement, items: MenuItem[], search?: 'optional' | 'focus'): void {
  closeMenu();
  // Hints must not lie over the menu items.
  dismissToasts('menu');
  document.querySelector('.menu')?.remove();
  const menu = h('div.menu', { role: 'menu' });
  const place = () => {
    const r = anchor.getBoundingClientRect();
    const { left, top } = menuPosition({ top: r.top, bottom: r.bottom, left: r.left, right: r.right }, menu.offsetWidth, menu.offsetHeight, { width: window.innerWidth, height: window.innerHeight }, safeInsets());
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
  };
  const addItem = (parent: HTMLElement, it: MenuItem, nested: boolean) => {
    const b = h('button.menu-item', { type: 'button', role: it.children ? 'menuitem' : it.checked !== undefined ? 'menuitemcheckbox' : 'menuitem', disabled: !!it.disabled });
    if (nested) b.classList.add('menu-nested');
    if (it.checked !== undefined) b.setAttribute('aria-checked', String(it.checked));
    b.append(it.icon ? icon(it.icon, 18) : h('span.menu-icon-pad'), h('span.menu-label', {}, it.label));
    if (it.hint) b.append(h('span.menu-hint', {}, it.hint));
    if (it.checked) b.append(h('span.menu-check', {}, '✓'));
    if (it.children) {
      const sub = h('div.menu-sub', { role: 'group' });
      sub.hidden = true;
      const chev = h('span.menu-chev', { 'aria-hidden': 'true' }, '▸');
      b.append(chev);
      b.setAttribute('aria-haspopup', 'menu');
      b.setAttribute('aria-expanded', 'false');
      for (const c of it.children) addItem(sub, c, true);
      b.addEventListener('click', () => {
        sub.hidden = !sub.hidden;
        b.setAttribute('aria-expanded', String(!sub.hidden));
        chev.textContent = sub.hidden ? '▸' : '▾';
        if (!sub.hidden) b.scrollIntoView({ block: 'nearest' });
        place();
      });
      parent.append(b, sub);
      return;
    }
    b.addEventListener('click', () => {
      cleanup();
      it.action();
    });
    parent.append(b);
  };
  const filter = search ? h('input', {
    type: 'search', placeholder: t('findCommand'), 'aria-label': t('findCommand'), autocomplete: 'off', enterKeyHint: 'search',
  }) : null;
  const header = filter ? h('label.command-filter', {}, icon(Search, 16), filter) : null;
  const render = () => {
    while (menu.lastChild && menu.lastChild !== header) menu.lastChild.remove();
    if (header && !header.parentElement) menu.append(header);
    const query = filter?.value.trim();
    const entries = query ? matchCommands(items, query) : items;
    entries.forEach((it, i) => {
      if (!query && it.section) {
        if (i > 0) menu.append(h('div.menu-sep'));
        menu.append(h('div.menu-section', { role: 'presentation' }, it.section));
      } else if (!query && it.separatorBefore) menu.append(h('div.menu-sep'));
      addItem(menu, it, false);
    });
    if (!entries.length) menu.append(h('div.command-empty', { role: 'status' }, t('noResults')));
    menu.scrollTop = 0;
  };
  if (filter) {
    menu.classList.add('command-menu');
    filter.addEventListener('input', render);
  }
  render();
  document.body.append(menu);
  place();
  const onDown = (e: Event) => {
    if (!menu.contains(e.target as Node)) cleanup();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.isComposing) return;
    if (e.key === 'Enter' && filter && e.target === filter && filter.value.trim()) {
      e.preventDefault();
      e.stopPropagation();
      menu.querySelector<HTMLButtonElement>('.menu-item:not(:disabled)')?.click();
    } else if (e.key === 'Escape') {
      e.stopPropagation();
      cleanup();
      anchor.focus();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      const list: HTMLElement[] = Array.from(menu.querySelectorAll<HTMLButtonElement>('.menu-item:not(:disabled)')).filter((el) => el.offsetParent !== null);
      if (filter) list.unshift(filter);
      const i = list.indexOf(document.activeElement as HTMLElement);
      list[(i + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length]?.focus();
    }
  };
  const cleanup = () => {
    menu.remove();
    if (menuCleanup === cleanup) menuCleanup = null;
    window.removeEventListener('resize', place);
    document.removeEventListener('pointerdown', onDown, true);
    document.removeEventListener('keydown', onKey, true);
  };
  menuCleanup = cleanup;
  window.addEventListener('resize', place);
  document.addEventListener('pointerdown', onDown, true);
  document.addEventListener('keydown', onKey, true);
  if (filter && search === 'focus') filter.focus();
  else menu.querySelector<HTMLElement>('.menu-item')?.focus({ preventScroll: true });
}

export function downloadBlob(blob: Blob, name: string): void {
  // Inside the Android app there is no download manager: write to Documents instead.
  if (isNativeApp()) {
    void nativeSave(blob, name)
      .then((path) => path && toast(t('savedTo', { path }), 'success', 5000))
      .catch((e) => toast(String((e as Error)?.message ?? e), 'error'));
    return;
  }
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: name, style: 'display:none' });
  document.body.append(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 4000);
}

/** The file picker; with `camera` set, phones open the camera to take a photo instead. */
export function pickFiles(accept: string, multiple: boolean, camera = false): Promise<File[]> {
  return new Promise((resolve) => {
    const input = h('input', { type: 'file', accept, multiple, style: 'display:none' });
    if (camera) input.setAttribute('capture', 'environment');
    input.addEventListener('change', () => {
      resolve(Array.from(input.files ?? []));
      input.remove();
    });
    input.addEventListener('cancel', () => {
      resolve([]);
      input.remove();
    });
    document.body.append(input);
    input.click();
  });
}

export function busy(on: boolean, label = t('loading')): void {
  let el = document.getElementById('busy');
  if (on) {
    if (!el) {
      el = h('div#busy', {}, h('div.spinner'), h('span', {}, label));
      document.body.append(el);
    } else el.querySelector('span')!.textContent = label;
  } else el?.remove();
}
