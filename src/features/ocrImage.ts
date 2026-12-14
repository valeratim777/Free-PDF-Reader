// Work only on the raster passed to OCR. The page and the image saved in
// the PDF must stay unchanged, even if we straighten or invert the scan.
type Box = { x0: number; y0: number; x1: number; y1: number };
const radians = Math.PI / 180;

/** Estimate the direction of text baselines by projecting ink edges onto
 * horizontal lines. A blank page or a flat score should never turn the page. */
export function skewAngle(gray: Uint8Array, width: number, height: number): number {
  const edges: number[] = [];
  const maxEdges = Math.min(160000, width * height / 15);
  const step = Math.max(1, Math.floor(width / 1100));
  for (let y = 1; y < height; y++) {
    for (let x = step; x < width - step; x += step) {
      const i = y * width + x;
      if (gray[i] < 145 && gray[i - width] >= 145 && (gray[i + 1] < 145 || gray[i - 1] < 145)) {
        if (edges.length > maxEdges) return 0;
        edges.push(i);
      }
    }
  }
  if (edges.length < 60) return 0;
  const stride = Math.max(1, Math.ceil(edges.length / 30000));
  const size = Math.ceil(edges.length / stride);
  const xs = new Float32Array(size);
  const ys = new Float32Array(size);
  const pad = Math.ceil(width * 0.15) + 2;
  for (let i = 0; i < size; i++) {
    xs[i] = edges[i * stride] % width;
    ys[i] = Math.floor(edges[i * stride] / width) + pad;
  }
  const lines = new Uint32Array(height + 2 * pad);
  function score(angle: number) {
    const slope = Math.tan(angle * radians);
    lines.fill(0);
    let sum = 0;
    for (let i = 0; i < size; i++) {
      const row = Math.round(ys[i] - slope * xs[i]);
      sum += lines[row]++;
    }
    return sum;
  }
  const straight = score(0);
  let best = straight, angle = 0;
  function check(a: number) {
    const s = score(a);
    if (s > best) { angle = a; best = s; }
  }
  for (let i = -14; i <= 14; i++) check(i / 2);
  const coarse = angle;
  for (let i = -5; i <= 5; i++) check(coarse + i / 10);
  return Math.abs(angle) >= 0.25 && best > straight * 1.18 && best > size * 0.65 ? angle : 0;
}

/** Lighten the local paper background without turning JPEG grain into ink.
 * Estimate paper from the 85th percentile in each tile, not its brightest speck. */
export function normalizeScan(data: Uint8ClampedArray, width: number, height: number): Uint8Array {
  const gray = new Uint8Array(width * height);
  let dark = 0;
  for (let i = 0; i < gray.length; i++) {
    const k = i * 4;
    const value = (77 * data[k] + 150 * data[k + 1] + 29 * data[k + 2]) >> 8;
    gray[i] = 255 - Math.round((255 - value) * data[k + 3] / 255);
    if (gray[i] < 100) dark++;
  }
  if (dark > gray.length * 0.62) for (let i = 0; i < gray.length; i++) gray[i] = 255 - gray[i];
  const tile = Math.max(32, Math.ceil(Math.max(width, height) / 42));
  const across = Math.ceil(width / tile), down = Math.ceil(height / tile);
  const paper = new Uint8Array(across * down);
  const hist = new Uint32Array(256);
  for (let y = 0, index = 0; y < height; y += tile) {
    for (let x = 0; x < width; x += tile) {
      hist.fill(0);
      let count = 0;
      for (let j = y; j < Math.min(y + tile, height); j += 2) {
        for (let i = x; i < Math.min(x + tile, width); i += 2) {
          hist[gray[j * width + i]]++;
          count++;
        }
      }
      let v = 255;
      for (let n = count * 0.15; v > 0 && (n -= hist[v]) > 0; v--) { /* quantile */ }
      paper[index++] = Math.max(70, v);
    }
  }
  // Estimate scanner noise from neighbouring pixels. A light blur only
  // on noisy photos avoids eating tiny dots and thin strokes on clean scans.
  let noise = 0, samples = 0;
  for (let i = 1; i < gray.length; i += 13) {
    noise += Math.min(20, Math.abs(gray[i] - gray[i - 1]));
    samples++;
  }
  noise /= Math.max(1, samples);
  const smooth = noise > 4 ? gray.slice() : null;
  const floor = Math.min(55, 7 + noise * 1.9 + Math.max(0, noise - 9) * 2.7);
  for (let y = 0; y < height; y++) {
    const fy = Math.max(0, y / tile - 0.5);
    const top = Math.floor(fy), bottom = Math.min(top + 1, down - 1);
    const dy = fy - top;
    for (let x = 0; x < width; x++) {
      const fx = Math.max(0, x / tile - 0.5);
      const left = Math.floor(fx), right = Math.min(left + 1, across - 1);
      const dx = fx - left;
      const a = paper[top * across + left] * (1 - dx) + paper[top * across + right] * dx;
      const b = paper[bottom * across + left] * (1 - dx) + paper[bottom * across + right] * dx;
      const bg = a * (1 - dy) + b * dy;
      const i = x + width * y;
      let lum = gray[i];
      if (smooth && x && x < width - 1 && y && y < height - 1) {
        const up = smooth[i - width], down = smooth[i + width], l = smooth[i - 1], r = smooth[i + 1];
        // An impulse surrounded by light pixels is usually sensor dust, not
        // a stroke. Avoid a full median filter which loses small punctuation.
        if (lum + 75 < Math.min(l, r, up, down)) lum = (l + r + up + down) / 4;
        else lum = (4 * lum + l + r + up + down) / 8;
      }
      const ink = Math.max(0, (bg - lum - floor) * 255 / bg);
      gray[i] = Math.max(0, 255 - Math.round(ink * 1.65));
    }
  }
  if (noise > 10) {
    for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      if (gray[i] > 170) continue;
      let strokes = 0;
      for (let j = -width; j <= width; j += width) {
        for (let k = -1; k <= 1; k++) if (gray[i + j + k] < 195) strokes++;
      }
      if (strokes < 3) gray[i] = 255;
    }
  }
  return gray;
}

// Suppress long horizontal/vertical rules (e.g. form borders). Ignore shorter
// spans such as punctuation, short underlines and ordinary letter strokes.
export function removeRules(gray: Uint8Array, width: number, height: number): void {
  function sweep(rows: number, cols: number, rowStep: number, colStep: number) {
    const min = Math.max(110, Math.round(cols * 0.18));
    for (let row = 0; row < rows; row++) {
      const start = row * rowStep;
      let run = 0;
      for (let col = 0; col <= cols; col++) {
        if (col < cols && gray[start + col * colStep] < 165) { run++; continue; }
        if (run >= min) {
          for (let j = col - run; j < col; j++) gray[start + j * colStep] = 255;
        }
        run = 0;
      }
    }
  }
  sweep(height, width, width, 1);
  sweep(width, height, 1, width);
}

/** Map a box in the padded, deskewed working image back onto the scan. */
export function originalBox(box: Box, angle: number, scale: number, cx: number, cy: number, w: number, h: number): Box {
  const c = Math.cos(angle * radians) / scale, s = Math.sin(angle * radians) / scale;
  const x = (box.x0 + box.x1) / 2 - cx, y = (box.y0 + box.y1) / 2 - cy;
  const mx = w / 2 + c*x - s*y, my = h / 2 + s*x + c*y;
  const dx = (box.x1 - box.x0) / (2 * scale), dy = (box.y1 - box.y0) / (2 * scale);
  return { x0: mx - dx, x1: mx + dx, y0: my - dy, y1: my + dy };
}

export function prepareImage(source: HTMLCanvasElement) {
  const w = source.width, h = source.height;
  const ctx = source.getContext('2d', { willReadFrequently: true })!;
  const pixels = ctx.getImageData(0, 0, w, h);
  const gray = normalizeScan(pixels.data, w, h);
  const angle = skewAngle(gray, w, h);
  removeRules(gray, w, h);
  let count = 0;
  for (let i = 0; i < gray.length; i++) {
    if (gray[i] < 195) count++;
    pixels.data[4*i] = pixels.data[4*i+1] = pixels.data[4*i+2] = gray[i];
    pixels.data[4*i+3] = 255;
  }
  if (count < 12) return null;
  const c = Math.abs(Math.cos(angle * radians)), s = Math.abs(Math.sin(angle * radians));
  const scale = Math.min(2, Math.max(1, 2000 / Math.max(w, h)));
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil((w*c + h*s) * scale) + 24;
  canvas.height = Math.ceil((h*c + w*s) * scale) + 24;
  const out = canvas.getContext('2d')!;
  const cx = canvas.width / 2, cy = canvas.height / 2;
  out.fillStyle = '#fff';
  out.fillRect(0, 0, canvas.width, canvas.height);
  if (angle === 0 && scale === 1) {
    out.putImageData(pixels, 12, 12);
  } else {
    const normalized = document.createElement('canvas');
    normalized.width = w;
    normalized.height = h;
    normalized.getContext('2d')!.putImageData(pixels, 0, 0);
    out.translate(cx, cy);
    out.rotate(-angle * radians);
    out.scale(scale, scale);
    out.drawImage(normalized, -w / 2, -h / 2);
    normalized.width = 0;
  }
  return { canvas, map: (b: Box) => originalBox(b, angle, scale, cx, cy, w, h) };
}
