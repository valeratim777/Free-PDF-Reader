import { registerPlugin } from '@capacitor/core';
import { isNativeApp } from '../features/native';
import { store } from '../store';
import type { Viewer } from './viewer';

interface ReaderKeys {
  enable(options: { on: boolean }): Promise<void>;
}

export function installVolumeKeys(viewer: Viewer, enabled: () => boolean): () => void {
  if (!isNativeApp()) return () => {};
  const plugin = registerPlugin<ReaderKeys>('ReaderKeys');
  let active: boolean | undefined;
  const sync = () => {
    const on = enabled() && store.isOpen;
    if (active === on) return;
    active = on;
    void plugin.enable({ on }).catch(() => { active = undefined; });
  };
  sync();
  store.onChange(sync);
  for (const dir of [-1, 1] as const) {
    window.addEventListener(dir === 1 ? 'readerNext' : 'readerPrevious', () => {
      if (!store.isOpen || !enabled() || document.querySelector('.modal-backdrop, #organizer, .menu')) return;
      viewer.turn(dir);
    });
  }
  return sync;
}
