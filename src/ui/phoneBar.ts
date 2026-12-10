// Quick-action row for phones, just above the tool bar: pages panel, search, undo, redo (within thumb reach).
import { PanelLeft, Redo2, Search, Undo2 } from 'lucide';
import { t } from '../i18n';
import { store } from '../store';
import { h, iconButton } from './dom';

export interface PhoneBarActions {
  toggleSidebar(): void;
  search(): void;
}

export class PhoneBar {
  readonly el: HTMLElement;
  private undoBtn: HTMLButtonElement;
  private redoBtn: HTMLButtonElement;

  constructor(actions: PhoneBarActions) {
    this.undoBtn = iconButton(Undo2, t('undo'), () => store.undo());
    this.redoBtn = iconButton(Redo2, t('redo'), () => store.redo());
    this.el = h(
      'div#phonebar.doc-only.mobile-only',
      { role: 'toolbar', 'aria-label': t('phoneBarLabel') },
      iconButton(PanelLeft, t('sidebar'), () => actions.toggleSidebar()),
      iconButton(Search, t('search'), () => actions.search()),
      this.undoBtn,
      this.redoBtn,
    );
    store.onChange(() => this.update());
    this.update();
  }

  update(): void {
    this.undoBtn.disabled = !store.canUndo();
    this.redoBtn.disabled = !store.canRedo();
  }
}
