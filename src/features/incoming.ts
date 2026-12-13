// Files that other apps hand to the Android app ("Open with", "Share"): the plugin
// copies each into the app's cache and queues a batch; this turns batches into files.

/** What the Android plugin describes for each copied file. */
export interface NativeFile {
  path: string;
  name: string;
  mime: string;
  size: number;
  uri: string;
  writable: boolean;
}

export interface Batch {
  files: NativeFile[];
  source: 'view' | 'share';
  /** One line for the error log. */
  error?: string;
  /** denied (no right to read), missing (gone), io. */
  code?: 'denied' | 'missing' | 'io' | string;
}

/** Where the picked or shared document came from, for "Save". */
export interface OpenedDoc {
  uri: string;
  writable: boolean;
}

export interface Delivery {
  files: File[];
  doc?: OpenedDoc;
  /** The reason a file could not be read (shown to the person and written to the log). */
  error?: string;
  code?: string;
}

/**
 * Takes batches from the plugin until none are left and hands each to `deliver`.
 * A batch with files and an error delivers both (one bad file must not hide the others).
 * Never runs twice at once: a second call while one is running is skipped.
 */
export function makeDrain(
  takePending: () => Promise<{ batches: Batch[] }>,
  read: (f: NativeFile) => Promise<File>,
  deliver: (d: Delivery) => unknown,
): () => Promise<void> {
  let draining = false;
  let again = false;
  const run = async (): Promise<void> => {
    if (draining) {
      again = true;
      return;
    }
    draining = true;
    try {
      do {
        again = false;
        for (;;) {
          const { batches } = await takePending();
          if (!batches.length) break;
          for (const b of batches) {
            const list: File[] = [];
            let error = b.error;
            let code = b.code;
            for (const f of b.files) {
              try {
                list.push(await read(f));
              } catch (e) {
                error = `${error ? error + '; ' : ''}${f.name}: ${(e as Error)?.message ?? e}`;
                code = code ?? 'io';
              }
            }
            const one = list.length === 1 && b.files.length === 1 && b.source === 'view' ? b.files[0] : null;
            await deliver({ files: list, doc: one ? { uri: one.uri, writable: one.writable } : undefined, error, code });
          }
        }
      } while (again);
    } finally {
      draining = false;
    }
  };
  return run;
}

/** The type of a file: the one the sender gave, or PDF when the name or the first bytes say so. */
export function guessMime(name: string, mime: string, head?: Uint8Array): string {
  const m = (mime || '').toLowerCase();
  if (m && m !== 'application/octet-stream' && m !== 'binary/octet-stream' && m !== 'application/download' && m !== '*/*') return m;
  if (/\.pdf$/i.test(name)) return 'application/pdf';
  if (head && head.length >= 4 && head[0] === 0x25 && head[1] === 0x50 && head[2] === 0x44 && head[3] === 0x46) return 'application/pdf';
  return m;
}

/** A name safe to keep: no path parts, no control characters, shortened, ".pdf" added to PDFs. */
export function cleanName(name: string, mime = ''): string {
  let n = (name || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim();
  if (!n) n = 'document';
  if (n.length > 120) {
    const dot = n.lastIndexOf('.');
    const ext = dot > 0 && n.length - dot <= 6 ? n.slice(dot) : '';
    n = n.slice(0, 120 - ext.length) + ext;
  }
  if (mime === 'application/pdf' && !/\.pdf$/i.test(n)) n += '.pdf';
  return n;
}

export type OpenErrorKey = 'openDenied' | 'openMissing' | 'openFailed';

/** Which message to show for the plugin's error code. */
export function openErrorKey(code?: string): OpenErrorKey {
  if (code === 'denied') return 'openDenied';
  if (code === 'missing') return 'openMissing';
  return 'openFailed';
}
