import { isNativeApp, nativeFolders, nativeReopen } from './native';
import type { RecentFile, Shelf } from './recent';

export type Sort = 'date' | 'name' | 'size' | 'rating';
export type Filter = 'all' | 'favorite' | Shelf;
type Listing = { name: string; note?: string; size: number; date: number; rating?: number; favorite?: boolean; shelf?: Shelf };

function normalize(name: string): string {
  return name.toLowerCase().replace(/ё/g, 'е');
}

export function filterFiles<T extends Listing>(files: T[], query: string, sort: Sort, filter: Filter = 'all'): T[] {
  const match = normalize(query.trim());
  const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  return files.filter((f) =>
    (filter === 'all' || (filter === 'favorite' ? f.favorite : f.shelf === filter)) && (normalize(f.name).includes(match) || normalize(f.note ?? '').includes(match)),
  ).sort((a, b) => {
    const pinned = Number(!!b.favorite) - Number(!!a.favorite);
    if (pinned) return pinned;
    if (sort === 'name') return byName.compare(a.name, b.name);
    if (sort === 'rating') return (b.rating ?? 0) - (a.rating ?? 0) || b.date - a.date;
    return b[sort] - a[sort] || byName.compare(a.name, b.name);
  });
}

export function readingProgress(file: Pick<RecentFile, 'page' | 'pages'>): number {
  return Math.min(100, Math.max(0, Math.round(100 * (file.page + 1) / Math.max(1, file.pages))));
}

export function librarySort(area: 'history' | 'folder' = 'history'): Sort {
  try {
    const value = localStorage.getItem('pr.library.sort.' + area);
    if (area === 'folder') return value === 'size' || value === 'date' ? value : 'name';
    if (value === 'rating' || value === 'name') return value;
  } catch { /* Storage is optional. */ }
  return 'date';
}

export function setLibrarySort(value: Sort, area: 'history' | 'folder' = 'history'): void {
  try { localStorage.setItem('pr.library.sort.' + area, value); } catch { /* Storage is optional. */ }
}

interface Directory extends FileSystemDirectoryHandle {
  requestPermission(): Promise<PermissionState>;
  values(): AsyncIterable<FileSystemFileHandle | FileSystemDirectoryHandle>;
}
export type Folder = { name: string; id: string; handle?: Directory };
export type FolderFile = Listing & { uri?: string; handle?: FileSystemFileHandle };
export type OpenedFile = { file: File; handle?: FileSystemFileHandle; doc?: { uri: string; writable: boolean } };

function picker() {
  return (window as Window & { showDirectoryPicker?: () => Promise<Directory> }).showDirectoryPicker;
}

export function supportsFolders(): boolean {
  return isNativeApp() || !!picker();
}

// FileSystemHandles support structured cloning in IndexedDB. Store the directory
// reference only, never the directory contents or access to unrelated folders.
async function foldersDb<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('pdf-reader-folders', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('folders');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction('folders', mode);
      const req = action(tx.objectStore('folders'));
      tx.oncomplete = () => resolve(req.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}

export function mergeFolders(list: Folder[], selected: Folder): Folder[] {
  return [selected, ...list.filter((item) => item.id !== selected.id)];
}

export async function folders(): Promise<Folder[]> {
  if (isNativeApp()) return nativeFolders.list();
  return foldersDb('readonly', (s) => s.getAll());
}

export async function pickFolder(list: Folder[]): Promise<Folder | null> {
  if (isNativeApp()) return nativeFolders.pick();
  const handle = await picker()!();
  for (const folder of list) {
    if (folder.handle && await handle.isSameEntry(folder.handle)) return folder;
  }
  const folder = { name: handle.name, id: crypto.randomUUID(), handle };
  await foldersDb('readwrite', (s) => s.put(folder, folder.id));
  return folder;
}

export async function forgetFolder(folder: Folder): Promise<void> {
  if (isNativeApp()) return nativeFolders.forget(folder.id);
  await foldersDb('readwrite', (s) => s.delete(folder.id));
}

export async function folderContents(folder: Folder): Promise<FolderFile[]> {
  if (isNativeApp()) return nativeFolders.contents(folder.id);
  const dir = folder.handle;
  if (!dir || await dir.requestPermission() !== 'granted') throw new Error('denied');
  const files: FolderFile[] = [];
  for await (const handle of dir.values()) {
    if (handle.kind !== 'file' || !/\.pdf$/i.test(handle.name)) continue;
    try {
      const file = await handle.getFile();
      files.push({ name: file.name, size: file.size, date: file.lastModified, handle });
    } catch (e) {
      // A file may disappear while scanning a large directory.
      if ((e as Error).name !== 'NotFoundError') throw e;
    }
  }
  return files;
}

export async function openFolderFile(entry: FolderFile): Promise<OpenedFile> {
  if (entry.uri) return nativeReopen(entry.uri);
  if (!entry.handle) throw new Error('missing');
  return { file: await entry.handle.getFile(), handle: entry.handle };
}
