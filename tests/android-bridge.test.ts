import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import type { Viewer } from '../src/viewer/viewer';

// Only replace the transport to Java. Keep the actual Capacitor proxy, including
// its synthetic .then method, which an ordinary mock object would not expose.
const send = vi.fn(async (_plugin: string, _method: string, _params?: unknown): Promise<unknown> => ({}));
const callback = vi.fn(() => 'listener-1');
const plugin = (name: string, methods: string[]) => ({
  name,
  methods: methods.map(name => ({ name, rtype: name === 'addListener' ? 'callback' : 'promise' })),
});

beforeAll(() => {
  const cap = {
    PluginHeaders: [
      plugin('Files', ['pickPdf', 'listFolders', 'takePending', 'keepScreenOn', 'addListener']),
      plugin('ReaderKeys', ['enable']),
      plugin('Filesystem', ['deleteFile']),
    ],
    nativePromise: send,
    nativeCallback: callback,
  };
  vi.stubGlobal('androidBridge', {});
  vi.stubGlobal('Capacitor', cap);
  vi.stubGlobal('window', Object.assign(new EventTarget(), { Capacitor: cap }));
});
afterAll(() => vi.unstubAllGlobals());

it('reaches Android on the first attempt, respects cancellation and can open a file on retry', async () => {
  const native = await import('../src/features/native');
  expect(native.isNativeApp()).toBe(true);
  send.mockResolvedValueOnce({ cancelled: true });
  expect(await native.nativePickPdf()).toBeNull();
  const file = { name: 'first.pdf', mime: 'application/pdf', path: 'file:///cache/first.pdf', uri: 'content://chosen/1', writable: true };
  send.mockResolvedValueOnce({ file });
  const fetch = vi.fn(async () => new Response('%PDF-test'));
  vi.stubGlobal('fetch', fetch);
  const picked = await native.nativePickPdf();
  expect(fetch).toHaveBeenCalledWith(file.path);
  expect(picked?.file.name).toBe(file.name);
  expect(await picked?.file.text()).toBe('%PDF-test');
  expect(picked?.doc).toEqual({ uri: file.uri, writable: true });
  expect(send.mock.calls.filter(([p,m]) => p === 'Files' && m === 'pickPdf')).toHaveLength(2);
  await vi.waitFor(() => expect(send).toHaveBeenCalledWith('Filesystem', 'deleteFile', {path:file.path}));
});

it('also reaches the folder, incoming document and wake lock methods', async () => {
  const native = await import('../src/features/native');
  send.mockResolvedValueOnce({ folders: [{ id:'books', name:'Books' }] });
  expect(await native.nativeFolders.list()).toEqual([{ id:'books', name:'Books' }]);
  send.mockResolvedValueOnce({ batches: [] });
  await native.listenForSystemFiles(async () => {});
  expect(callback).toHaveBeenCalledWith('Files', 'addListener', { eventName:'filesReceived' }, expect.any(Function));
  expect(send).toHaveBeenCalledWith('Files', 'takePending', undefined);
  native.keepScreenOn(true);
  await vi.waitFor(() => expect(send).toHaveBeenCalledWith('Files', 'keepScreenOn', { on:true }));
});

it('delivers volume key settings to ReaderKeys without awaiting its plugin object', async () => {
  const { installVolumeKeys } = await import('../src/viewer/readerKeys');
  installVolumeKeys({ turn: vi.fn() } as unknown as Viewer, () => false);
  await vi.waitFor(() => expect(send).toHaveBeenCalledWith('ReaderKeys', 'enable', { on:false }));
});
