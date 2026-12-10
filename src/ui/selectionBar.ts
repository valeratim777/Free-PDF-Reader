// Action bar over selected text (Select and Hand tools): highlight, underline, note, copy, find, translate.
import { t } from '../i18n';
import { h } from './dom';

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * Where the bar (w×h) goes: centred above the selection, below it when there is no room above,
 * always inside the free area of the window (8 px margin plus the system-bar insets).
 */
export function selectionBarPosition(sel: Box, w: number, hgt: number, win: { width: number; height: number }, inset: { top: number; bottom: number } = { top: 0, bottom: 0 }): { left: number; top: number } {
  const minTop = 8 + inset.top;
  const maxTop = Math.max(minTop, win.height - hgt - 8 - inset.bottom);
  const above = sel.top - hgt - 10;
  const top = above >= minTop ? above : sel.bottom + 34;
  const left = Math.max(8, Math.min(win.width - w - 8, (sel.left + sel.right) / 2 - w / 2));
  return { left, top: Math.min(maxTop, Math.max(minTop, top)) };
}

export interface SelectionBarActions {
  highlight(): void;
  underline(): void;
  note(): void;
  copy(): void;
  find(): void;
  translate(): void;
}

/** Builds the bar (not yet in the page). Buttons keep the text selected until pressed. */
export function buildSelectionBar(a: SelectionBarActions): HTMLElement {
  const btn = (label: string, fn: () => void) => h('button', { type: 'button', onpointerdown: (e: Event) => e.preventDefault(), onclick: fn }, label);
  return h(
    'div.sel-popup.sel-bar',
    { role: 'toolbar', 'aria-label': t('selBarLabel') },
    btn(t('highlightSelection'), a.highlight),
    btn(t('underlineSelection'), a.underline),
    btn(t('selNote'), a.note),
    btn(t('copyText'), a.copy),
    btn(t('selFind'), a.find),
    btn(t('selTranslate'), a.translate),
  );
}
