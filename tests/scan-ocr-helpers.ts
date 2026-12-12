import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PDFDocument, StandardFonts, degrees } from '@cantoo/pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { setFontLoader } from '../src/fonts';
import { croppedBox, isEmptyCrop } from '../src/export/cropMath';
import { emptyState, type DocPage } from '../src/model';
import type { ExportInput } from '../src/export/exporter';

export function loadFonts(): void {
  const dir = join(__dirname, '..', 'node_modules', 'dejavu-fonts-ttf', 'ttf');
  setFontLoader(async (f) => new Uint8Array(readFileSync(join(dir, f))));
}

/** A PDF whose pages have a drawn line (no real text) or text. */
export async function pdfOf(opts: { pages?: number; rotate?: number; text?: boolean; w?: number; h?: number } = {}): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < (opts.pages ?? 1); i++) {
    const p = doc.addPage([opts.w ?? 600, opts.h ?? 800]);
    if (opts.text) p.drawText('Printed page text', { x: 50, y: 700, size: 20, font });
    else p.drawRectangle({ x: 50, y: 700, width: 100, height: 10 });
    if (opts.rotate) p.setRotation(degrees(opts.rotate));
  }
  return doc.save();
}

/** Page info as pages.ts gives it (the crop is applied to the view). */
export async function inputFor(bytes: Uint8Array, pages: DocPage[]): Promise<ExportInput> {
  const doc = await PDFDocument.load(bytes);
  const inf = doc.getPages().map((p) => {
    const mb = p.getMediaBox();
    return { view: [mb.x, mb.y, mb.x + mb.width, mb.y + mb.height] as [number, number, number, number], rotate: p.getRotation().angle };
  });
  return {
    state: { ...emptyState(), pages },
    sources: new Map([['s1', { bytes }]]),
    primary: 's1',
    assets: new Map(),
    pageInfo: (p) => {
      const i = inf[p.index];
      if (!p.crop || isEmptyCrop(p.crop)) return i;
      return { ...i, view: croppedBox(i.view, (i.rotate + (p.rot ?? 0)) % 360, p.crop) };
    },
  };
}

export async function textOf(bytes: Uint8Array): Promise<string[]> {
  const pdf = await pdfjs.getDocument({ data: bytes.slice(), useSystemFonts: false, disableFontFace: true }).promise;
  const out: string[] = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const tc = await (await pdf.getPage(i)).getTextContent();
    out.push(tc.items.map((it) => ('str' in it ? it.str : '')).join(' '));
  }
  await pdf.loadingTask.destroy();
  return out;
}

export const page = (over: Partial<DocPage> = {}): DocPage => ({ id: 'p1', src: 's1', index: 0, rot: 0, ...over });
