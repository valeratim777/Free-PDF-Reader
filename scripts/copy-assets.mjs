// Copies runtime assets that pdf.js and the text tools need into public/.
// Runs automatically before `dev` and `build`.
import { cpSync, mkdirSync, existsSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const nm = join(root, 'node_modules');
const pub = join(root, 'public');

const pdfjs = join(nm, 'pdfjs-dist');
for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  const src = join(pdfjs, dir);
  if (existsSync(src)) cpSync(src, join(pub, 'pdfjs', dir), { recursive: true });
}
cpSync(join(pdfjs, 'LICENSE'), join(pub, 'pdfjs', 'LICENSE.txt'));

const fontsSrc = join(nm, 'dejavu-fonts-ttf', 'ttf');
const fontsDst = join(pub, 'fonts');
mkdirSync(fontsDst, { recursive: true });
for (const f of [
  'DejaVuSans.ttf',
  'DejaVuSans-Bold.ttf',
  'DejaVuSerif.ttf',
  'DejaVuSerif-Bold.ttf',
  'DejaVuSansMono.ttf',
  'DejaVuSansMono-Bold.ttf',
]) {
  cpSync(join(fontsSrc, f), join(fontsDst, f));
}
cpSync(join(nm, 'dejavu-fonts-ttf', 'LICENSE'), join(fontsDst, 'LICENSE.txt'));

// OCR (tesseract.js): worker, engine and language data are shipped with the app,
// so recognition never fetches anything from the internet.
const ocr = join(pub, 'ocr');
mkdirSync(join(ocr, 'lang'), { recursive: true });
cpSync(join(nm, 'tesseract.js', 'dist', 'worker.min.js'), join(ocr, 'worker.min.js'));
for (const f of ['tesseract-core-simd-lstm.wasm.js', 'tesseract-core-lstm.wasm.js']) {
  cpSync(join(nm, 'tesseract.js-core', f), join(ocr, f));
}
for (const l of ['eng', 'rus', 'spa']) {
  cpSync(join(nm, '@tesseract.js-data', l, '4.0.0_best_int', `${l}.traineddata.gz`), join(ocr, 'lang', `${l}.traineddata.gz`));
}
cpSync(join(nm, 'tesseract.js', 'LICENSE.md'), join(ocr, 'LICENSE-tesseract.js.txt'));
cpSync(join(nm, 'tesseract.js-core', 'LICENSE'), join(ocr, 'LICENSE-tesseract.js-core.txt'));
// The language data (tessdata_best, Apache-2.0) has no license file in its npm package: ship the Apache-2.0 text.
cpSync(join(nm, 'tesseract.js-core', 'LICENSE'), join(ocr, 'LICENSE-tessdata.txt'));
writeFileSync(
  join(ocr, 'NOTICE.txt'),
  [
    'OCR components shipped with PDF Reader:',
    '- tesseract.js (worker) - Apache-2.0 - LICENSE-tesseract.js.txt',
    '- tesseract.js-core (Tesseract engine, WebAssembly) - Apache-2.0 - LICENSE-tesseract.js-core.txt',
    '- tessdata_best language data (eng, rus, spa) - Google Inc. and Tesseract contributors - Apache-2.0 - LICENSE-tessdata.txt',
    '',
  ].join('\n'),
);
console.log('assets copied');
