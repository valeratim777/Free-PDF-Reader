import { afterEach, expect, it, vi } from 'vitest';
import { installVolumeKeys } from '../src/viewer/readerKeys';
import { store } from '../src/store';
import type { Viewer } from '../src/viewer/viewer';

const enable = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('@capacitor/core', () => ({ registerPlugin: () => ({ enable }) }));
vi.mock('../src/features/native', () => ({ isNativeApp: () => true }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('captures volume only after opt-in while a document is open, and delegates modal events', async () => {
  const events = new EventTarget();
  const modal = vi.fn(() => false);
  vi.stubGlobal('window', events);
  vi.stubGlobal('document', { querySelector: modal });
  let active = false;
  const open = vi.spyOn(store, 'isOpen', 'get').mockReturnValue(false);
  const turn = vi.fn();
  const refresh = installVolumeKeys({ turn } as unknown as Viewer, () => active);
  await vi.waitFor(() => expect(enable).toHaveBeenLastCalledWith({ on: false }));
  open.mockReturnValue(true);
  store.emit({ kind: 'all' });
  events.dispatchEvent(new Event('readerNext'));
  expect(turn).not.toHaveBeenCalled();
  active = true;
  refresh();
  await vi.waitFor(() => expect(enable).toHaveBeenLastCalledWith({ on: true }));
  events.dispatchEvent(new Event('readerNext'));
  events.dispatchEvent(new Event('readerPrevious'));
  expect(turn.mock.calls).toEqual([[1], [-1]]);
  modal.mockReturnValue(true);
  events.dispatchEvent(new Event('readerPrevious'));
  expect(turn).toHaveBeenCalledTimes(2);
  open.mockReturnValue(false);
  store.emit({ kind: 'all' });
  await vi.waitFor(() => expect(enable).toHaveBeenLastCalledWith({ on: false }));
});
