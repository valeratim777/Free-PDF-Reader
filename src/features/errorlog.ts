// A short log of the latest errors ("⋮ → About → Error log"), so a person whose file
// does not open can copy it and send it to us. Kept on the device only.

const KEY = 'pdf-reader-errorlog';
const MAX_ENTRIES = 50;
const MAX_TEXT = 600;

export interface LogEntry {
  /** Milliseconds since 1970. */
  at: number;
  /** Where it happened: "open", "share", "save"… */
  where: string;
  msg: string;
}

export interface LogStorage {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

function defaultStorage(): LogStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

let storage: LogStorage | null = defaultStorage();
let memory: LogEntry[] = [];

/** Tests use their own storage. */
export function useLogStorage(s: LogStorage | null): void {
  storage = s;
  memory = [];
}

export function errorText(e: unknown): string {
  if (e instanceof Error) return `${e.name}: ${e.message}`.slice(0, MAX_TEXT);
  if (typeof e === 'string') return e.slice(0, MAX_TEXT);
  try {
    return JSON.stringify(e)?.slice(0, MAX_TEXT) ?? String(e);
  } catch {
    return String(e).slice(0, MAX_TEXT);
  }
}

export function readLog(): LogEntry[] {
  if (!storage) return memory.slice();
  try {
    const v = JSON.parse(storage.getItem(KEY) ?? '[]');
    return Array.isArray(v) ? (v as LogEntry[]) : [];
  } catch {
    return [];
  }
}

/** Adds an entry (newest last); the oldest are dropped. Never throws. */
export function logError(where: string, e: unknown): void {
  const entry: LogEntry = { at: Date.now(), where, msg: errorText(e) };
  const list = [...readLog(), entry].slice(-MAX_ENTRIES);
  if (!storage) {
    memory = list;
    return;
  }
  try {
    storage.setItem(KEY, JSON.stringify(list));
  } catch {
    memory = list;
  }
}

export function clearLog(): void {
  memory = [];
  try {
    storage?.removeItem(KEY);
  } catch {
    /* ignore */
  }
}

/** The log as plain text for the clipboard. */
export function formatLog(list: LogEntry[], header: string): string {
  const lines = list.map((x) => `${new Date(x.at).toISOString()} [${x.where}] ${x.msg}`);
  return [header, ...lines].join('\n');
}

let hooked = false;
/** Records errors that nobody caught. */
export function hookGlobalErrors(): void {
  if (hooked || typeof window === 'undefined') return;
  hooked = true;
  window.addEventListener('error', (ev) => logError('window', ev.error ?? ev.message));
  window.addEventListener('unhandledrejection', (ev) => logError('promise', ev.reason));
}
