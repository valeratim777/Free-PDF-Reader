// Recently opened files, kept on this device so they reopen with one tap at the
// page where reading stopped. Nothing leaves the device.
import { toast } from '../ui/dom';
import { t } from '../i18n';
import { store } from '../store';
import { drawThumb } from '../ui/thumbs';

const DB = 'pdf-reader-recent';
const MAX_ITEMS = 10;
const MAX_FILE = 50 * 1024 * 1024;
const MAX_TOTAL = 200 * 1024 * 1024;

export type Shelf = 'want' | 'reading' | 'read';
export interface ReadingDetails {
  favorite?: boolean;
  shelf?: Shelf;
  rating?: number;
  note?: string;
  finishedYear?: number;
}

export interface RecentFile extends ReadingDetails {
  id: string;
  name: string;
  size: number;
  pages: number;
  /** Last page the reader was on (0-based). */
  page: number;
  openedAt: number;
  thumb: string;
  /** Android: the original document (content://…), used when the file is too big to keep a copy of. */
  uri?: string;
}

// The automatic cache budget applies to history only. Explicitly collected books
// stay on the device until the reader removes them.
export function isCollected(file: ReadingDetails): boolean {
  return !!(file.favorite || file.shelf || file.rating || file.note);
}

export function pruneIds(list: RecentFile[], maxItems = MAX_ITEMS, maxTotal = MAX_TOTAL): string[] {
  const drop: string[] = [];
  let total = 0;
  for (const [i, r] of list.filter((r) => !isCollected(r)).sort((a, b) => b.openedAt - a.openedAt).entries()) {
    // Entries without a stored copy (too big; reopened from their address) take no room.
    const stored = r.uri && r.size > MAX_FILE ? 0 : r.size;
    total += stored;
    if (i >= maxItems || total > maxTotal) drop.push(r.id);
  }
  return drop;
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      for (const s of ['meta', 'bytes']) if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function run<T>(stores: string[], mode: IDBTransactionMode, fn: (t: IDBTransaction) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await open();
  try {
    return await new Promise<T | undefined>((resolve, reject) => {
      const t = db.transaction(stores, mode);
      const req = fn(t);
      t.oncomplete = () => resolve(req ? req.result : undefined);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  } finally {
    db.close();
  }
}

/** The entry of the document that is open now (null for new or merged documents). */
let currentId: string | null = null;

function storageError() {
  toast(t('libraryStorageError'), 'error');
}

export async function listRecent(): Promise<RecentFile[]> {
  try {
    const all = (await run<RecentFile[]>(['meta'], 'readonly', (t) => t.objectStore('meta').getAll())) ?? [];
    return all.sort((a, b) => b.openedAt - a.openedAt);
  } catch {
    return [];
  }
}

export async function recentBytes(id: string): Promise<Uint8Array | null> {
  try {
    return (await run<Uint8Array>(['bytes'], 'readonly', (t) => t.objectStore('bytes').get(id))) ?? null;
  } catch {
    return null;
  }
}

// Update in a single transaction: a pending page change must not undo a star or rating.
async function updateEntry(id: string, patch: Partial<RecentFile>, bytes?: Uint8Array | null): Promise<void> {
  await run(bytes !== undefined ? ['meta', 'bytes'] : ['meta'], 'readwrite', (tx) => {
    const meta = tx.objectStore('meta');
    const req = meta.get(id);
    req.onsuccess = () => {
      if (!req.result) return;
      meta.put({ ...req.result, ...patch }, id);
      if (bytes === null) tx.objectStore('bytes').delete(id);
      else if (bytes) tx.objectStore('bytes').put(bytes, id);
    };
  });
}

export async function updateReading(id: string, details: ReadingDetails): Promise<void> {
  await updateEntry(id, details);
}

export async function removeRecent(id: string): Promise<void> {
  if (id === currentId) currentId = null;
  await run(['meta', 'bytes'], 'readwrite', (t) => {
    t.objectStore('meta').delete(id);
    t.objectStore('bytes').delete(id);
  }).catch(storageError);
}

export async function clearRecent(): Promise<void> {
  currentId = null;
  await run(['meta', 'bytes'], 'readwrite', (t) => {
    t.objectStore('meta').clear();
    t.objectStore('bytes').clear();
  }).catch(storageError);
}

async function thumbnail(): Promise<string> {
  const p = store.state.pages[0];
  if (!p) return '';
  try {
    const c = document.createElement('canvas');
    await drawThumb(p, c, 72);
    return c.toDataURL('image/jpeg', 0.7);
  } catch {
    return '';
  }
}

async function prune(): Promise<void> {
  for (const id of pruneIds(await listRecent())) await removeRecent(id);
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * Records the document that was just opened from a file and returns the page to
 * continue reading from (0 when it is new to the list).
 */
export async function rememberOpened(bytes: Uint8Array, name: string, uri?: string, recentId?: string): Promise<number> {
  currentId = null;
  // Too big for the app's own storage: on Android keep only the address and read the original again later.
  const keepCopy = bytes.length <= MAX_FILE;
  if (!keepCopy && !uri && !recentId) return 0;
  try {
    const list = await listRecent();
    // Two different books with the same filename and size must not share a rating.
    let known = recentId ? list.find(r => r.id === recentId) : uri ? list.find(r => r.uri === uri) : undefined;
    if (!known && keepCopy) {
      for (const candidate of list) {
        if (candidate.name !== name || candidate.size !== bytes.length || (uri && candidate.uri)) continue;
        const copy = await recentBytes(candidate.id);
        if (copy && sameBytes(copy, bytes)) {
          known = candidate;
          break;
        }
      }
    }
    const entry: RecentFile = {
      ...known,
      id: known?.id ?? `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
      name,
      size: bytes.length,
      pages: store.state.pages.length,
      page: known && known.page < store.state.pages.length ? known.page : 0,
      openedAt: Date.now(),
      thumb: (await thumbnail()) || known?.thumb || '',
      uri: uri ?? known?.uri,
    };
    await run(['meta', 'bytes'], 'readwrite', (t) => {
      t.objectStore('meta').put(entry, entry.id);
      if (keepCopy && (!known || (uri && !recentId) || known.size > MAX_FILE)) t.objectStore('bytes').put(bytes, entry.id);
      if (!keepCopy && known && uri) t.objectStore('bytes').delete(entry.id);
    });
    currentId = entry.id;
    await prune();
    return entry.page;
  } catch (e) {
    console.warn('recent files', e);
    storageError();
    return 0;
  }
}

// The session has no history ID. Never overwrite another book with the same filename.
export function uniqueEntry(list: RecentFile[], name: string): string | null {
  const matches = list.filter((r) => r.name === name);
  return matches.length === 1 ? matches[0].id : null;
}

export async function resumeEntry(name: string): Promise<void> {
  currentId = uniqueEntry(await listRecent(), name);
}

export function forgetCurrent(): void {
  currentId = null;
}

/** The saved version replaces the stored copy, so reopening shows the edits. */
export async function noteSaved(bytes: Uint8Array, name: string): Promise<void> {
  const id = currentId;
  if (!id) return;
  try {
    const pages = store.state.pages.length;
    const uri = store.nativeDoc?.uri;
    const large = bytes.length > MAX_FILE;
    if (large && !uri) {
      // Keep explicitly collected copies even if edits took them over the history limit.
      const current = (await listRecent()).find(r => r.id === id);
      if (!current || !isCollected(current)) {
        await removeRecent(id);
        return;
      }
    }
    const thumb = await thumbnail();
    await updateEntry(id, {
      name, size: bytes.length, pages, openedAt: Date.now(), ...(uri ? { uri } : {}),
      ...(thumb ? { thumb } : {}),
    }, large && uri ? null : bytes);
    await prune();
  } catch (e) {
    console.warn('recent files', e);
    storageError();
  }
}

// The viewer emits pagechange only on a new page or an explicit jump. Start
// the transaction immediately so a quick close or file switch can't cancel it.
export function notePage(page: number): void {
  if (currentId) void updateEntry(currentId, { page }).catch(storageError);
}
