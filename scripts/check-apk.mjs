// Android's asset packager strips *.gz and unpacks the contents. Verify what
// actually ships in the APK, including the exact model bytes read by the worker.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { unzipSync } from 'fflate';

const apk = process.argv[2] || 'android/app/build/outputs/apk/debug/app-debug.apk';
const root = 'assets/public/ocr/';
const files = unzipSync(readFileSync(apk), { filter: (entry) => entry.name.startsWith(root) });
for (const name of ['worker.min.js', 'tesseract-core-simd-lstm.wasm.js', 'tesseract-core-lstm.wasm.js']) {
  assert.ok(files[root + name]?.length, 'Missing OCR runtime ' + name);
}
for (const code of ['rus', 'eng', 'spa']) {
  const name = code + '.traineddata';
  const original = gunzipSync(readFileSync(`node_modules/@tesseract.js-data/${code}/4.0.0_best_int/${name}.gz`));
  const data = files[root + 'lang/' + name];
  assert.ok(data && original.equals(data), 'Missing or invalid Android OCR model ' + name);
}
console.log('Android OCR worker, both WASM engines and all three models verified.');
