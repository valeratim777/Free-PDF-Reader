import { describe, expect, it } from 'vitest';
import { cleanName, guessMime, makeDrain, openErrorKey, type Batch, type Delivery, type NativeFile } from '../src/features/incoming';

const nf = (name: string, extra: Partial<NativeFile> = {}): NativeFile => ({ path: `file:///cache/${name}`, name, mime: 'application/pdf', size: 10, uri: `content://x/${name}`, writable: false, ...extra });
const read = async (f: NativeFile) => new File([new Uint8Array([37, 80, 68, 70])], f.name, { type: f.mime });

describe('guessMime', () => {
  it('keeps a real type', () => expect(guessMime('a.bin', 'application/pdf')).toBe('application/pdf'));
  it('octet-stream with .pdf name is a PDF', () => expect(guessMime('Счёт 12.PDF', 'application/octet-stream')).toBe('application/pdf'));
  it('no type, no extension: the first bytes decide', () => {
    expect(guessMime('document', '', new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]))).toBe('application/pdf');
    expect(guessMime('document', '', new Uint8Array([1, 2, 3, 4]))).toBe('');
  });
  it('image types stay', () => expect(guessMime('IMG_1', 'image/jpeg')).toBe('image/jpeg'));
});

describe('cleanName', () => {
  it('keeps Cyrillic and spaces', () => expect(cleanName('Договор аренды №5.pdf', 'application/pdf')).toBe('Договор аренды №5.pdf'));
  it('removes path parts and control characters', () => expect(cleanName('a/b\\c:d\u0001.pdf')).toBe('a_b_c_d_.pdf'));
  it('adds .pdf to a PDF without extension', () => expect(cleanName('document', 'application/pdf')).toBe('document.pdf'));
  it('empty name', () => expect(cleanName('  ', 'application/pdf')).toBe('document.pdf'));
  it('long names are cut but keep the extension', () => {
    const n = cleanName('я'.repeat(300) + '.pdf', 'application/pdf');
    expect(n.length).toBe(120);
    expect(n.endsWith('.pdf')).toBe(true);
  });
});

describe('openErrorKey', () => {
  it('maps plugin codes to messages', () => {
    expect(openErrorKey('denied')).toBe('openDenied');
    expect(openErrorKey('missing')).toBe('openMissing');
    expect(openErrorKey('io')).toBe('openFailed');
    expect(openErrorKey(undefined)).toBe('openFailed');
  });
});

describe('incoming queue (makeDrain)', () => {
  const queue = (batches: Batch[][]) => {
    const rest = [...batches];
    return async () => ({ batches: rest.shift() ?? [] });
  };

  it('hands out a batch once and loads the file', async () => {
    const got: Delivery[] = [];
    const drain = makeDrain(queue([[{ files: [nf('a.pdf', { writable: true })], source: 'view' }]]), read, (d) => got.push(d));
    await drain();
    await drain();
    expect(got).toHaveLength(1);
    expect(got[0].files[0].name).toBe('a.pdf');
    expect(got[0].doc).toEqual({ uri: 'content://x/a.pdf', writable: true });
  });

  it('finishes opening the first document before handing over another writable URI', async () => {
    const order: string[] = [];
    const drain = makeDrain(queue([['first', 'second'].map(name => ({
      files: [nf(name, { writable: true })], source: 'view' as const,
    }))]), read, async ({ doc }) => {
      order.push('start ' + doc?.uri);
      await new Promise(resolve => setTimeout(resolve, 5));
      order.push('done ' + doc?.uri);
    });
    await drain();
    expect(order).toEqual(['start content://x/first', 'done content://x/first', 'start content://x/second', 'done content://x/second']);
  });

  it('shared files have no document to save back into', async () => {
    const got: Delivery[] = [];
    await makeDrain(queue([[{ files: [nf('a.pdf')], source: 'share' }]]), read, (d) => got.push(d))();
    expect(got[0].doc).toBeUndefined();
  });

  it('an error batch without files is delivered with its code', async () => {
    const got: Delivery[] = [];
    await makeDrain(queue([[{ files: [], source: 'view', error: 'SecurityException: x', code: 'denied' }]]), read, (d) => got.push(d))();
    expect(got).toEqual([{ files: [], doc: undefined, error: 'SecurityException: x', code: 'denied' }]);
  });

  it('one unreadable file does not hide the others', async () => {
    const got: Delivery[] = [];
    const bad = async (f: NativeFile) => {
      if (f.name === 'bad.pdf') throw new Error('HTTP 404');
      return read(f);
    };
    await makeDrain(queue([[{ files: [nf('bad.pdf'), nf('ok.pdf')], source: 'share' }]]), bad, (d) => got.push(d))();
    expect(got[0].files.map((f) => f.name)).toEqual(['ok.pdf']);
    expect(got[0].error).toContain('bad.pdf');
    expect(got[0].code).toBe('io');
  });

  it('a batch that arrives while draining is not lost', async () => {
    const got: Delivery[] = [];
    let drain: () => Promise<void>;
    let calls = 0;
    const take = async () => {
      calls++;
      if (calls === 1) {
        void drain(); // the "files received" event fires while the first drain runs
        return { batches: [{ files: [nf('one.pdf')], source: 'view' as const }] };
      }
      if (calls === 3) return { batches: [{ files: [nf('two.pdf')], source: 'view' as const }] };
      return { batches: [] };
    };
    drain = makeDrain(take, read, (d) => got.push(d));
    await drain();
    expect(got.map((d) => d.files[0].name)).toEqual(['one.pdf', 'two.pdf']);
  });

  it('cold start: a batch queued before the page asks is still delivered', async () => {
    const got: Delivery[] = [];
    const pending: Batch[] = [{ files: [nf('early.pdf')], source: 'view' }];
    await makeDrain(async () => ({ batches: pending.splice(0) }), read, (d) => got.push(d))();
    expect(got).toHaveLength(1);
  });
});
