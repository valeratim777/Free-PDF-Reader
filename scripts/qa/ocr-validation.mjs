// Independent, deterministic OCR validation. Run once per Vite server and compare
// the pixel hashes as well as CER. Requires Playwright and the bundled OCR assets.
// QA_URL=http://127.0.0.1:5187/ QA_CHROMIUM=/usr/bin/chromium node scripts/qa/ocr-validation.mjs > validation.json
import { DESKTOP, URL_BASE, launch, withServer } from './lib.mjs';

// A4 sources are printed at 300 dpi, scanned at a lower resolution and rendered
// at the same 250 dpi for both engines. Other images stay at their native sizes.
const samples = [
  { name: 'a4-fine-print', dpi: 120, pt: 7, font: 'Serif', paragraphs: [
    'Reading room regulations',
    'Visitors may request up to six volumes at a time. Please enter the catalogue number of each volume on a separate line and sign the form at the bottom of the page. A member of staff will bring the books to the collection desk.',
    'Material from the special collections must remain in the reading room. Use the foam supports provided at your table and keep loose sheets in their original order. Ask a librarian before unfolding maps or handling damaged pages.',
    'Pencils, laptops and cameras are permitted. Please switch off the flash and silence all electronic devices. Food and drinks may be left in the lockers by the entrance.',
    'To reserve an item for the following morning, place a blue slip inside the front cover and return it to the desk before closing. Unclaimed items will be returned to storage after three working days.',
    'The last request for material from storage is accepted at 16:30 on weekdays and at 13:15 on Saturdays. The library is closed on Sundays and public holidays.',
  ] },
  { name: 'a4-jpeg', dpi: 150, pt: 11, jpeg: 0.38, paragraphs: [
    'Информационное письмо',
    'С первого июля меняется расписание пригородных поездов. Утренний рейс до станции Лесная будет отправляться в 07:45 с третьего пути. Время в пути составит сорок две минуты.',
    'По просьбам жителей в выходные дни вводится дополнительная остановка у городского парка. Вечерние поезда проследуют по прежнему маршруту без изменений.',
    'Билеты, купленные заранее, действительны до конца месяца. Для возврата средств обратитесь в кассу вокзала с паспортом и распечатанной маршрутной квитанцией.',
    'Справочное бюро работает ежедневно с восьми утра до девяти вечера. Обновлённое расписание размещено у главного входа и в зале ожидания.',
    'Администрация вокзала',
  ] },
  { name: 'photo-shadow', width: 1024, height: 768, size: 23, font: 'Serif', angle: 4.2, shadow: true, noise: 12, jpeg: 0.65, paragraphs: [
    'Памятка участнику экспедиции',
    'Сбор группы у северных ворот музея в субботу в 09:20. До начала экскурсии нужно получить карту местности и проверить содержимое рюкзака.',
    'Возьмите с собой запас воды, лёгкую куртку и удобную обувь. После дождя тропа у ручья может быть скользкой.',
    'На обратном пути запланирована остановка у смотровой площадки. Возвращение в город около шести часов вечера.',
  ] },
  { name: 'dark-screen', width: 740, height: 360, size: 17, dark: true, paragraphs: [
    'Project notes',
    'The draft is ready for review. Please check the captions on pages 12 and 19 before sending the revised file to the editor.',
    'Next meeting: Thursday, 14:30',
    'Room B-24, second floor',
  ] },
  { name: 'blank-noise', width: 1100, height: 1556, noise: 9, paragraphs: [] },
  { name: 'spanish-letter', width: 840, height: 640, size: 21, langs: ['spa'], jpeg: 0.72, paragraphs: [
    'Información para las familias',
    '¿Cuándo empieza la inscripción? El próximo miércoles se abrirá el plazo para el curso de español. Las clases serán por la mañana, de lunes a viernes.',
    'Cada niño recibirá una guía de lectura y un cuaderno de prácticas. La biblioteca también ofrecerá un taller de música y poesía.',
    'Para más información, escriba a la dirección del centro. ¡Gracias por su colaboración!',
  ] },
];

// Unit-cost Levenshtein distance over Unicode code points, keeping one row.
// Only line wrapping is discarded. Accents, case, punctuation and spaces count.
function score(reference, actual) {
  const a = [...reference], b = [...actual];
  const row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const old = row[j];
      row[j] = Math.min(row[j - 1] + 1, old + 1, prev + Number(a[i - 1] !== b[j - 1]));
      prev = old;
    }
  }
  const errors = row[b.length];
  return { chars: a.length, errors, cer: a.length ? errors / a.length : null };
}

await withServer(async () => {
  const { browser, page } = await launch(DESKTOP);
  try {
    await page.goto(URL_BASE);
    const cases = await page.evaluate(async (samples) => {
      const { createEngine, toLayer } = await import('/src/features/ocr.ts');
      for (const font of ['Sans', 'Serif']) {
        document.fonts.add(await new FontFace(font, `url(/fonts/DejaVu${font}.ttf)`).load());
      }

      function surface(width, height) {
        const c = document.createElement('canvas');
        c.width = width;
        c.height = height;
        return c.getContext('2d', { willReadFrequently: true });
      }
      function a4(dpi, source) {
        const ctx = surface(Math.round(210 * dpi / 25.4), Math.round(297 * dpi / 25.4));
        if (source) {
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(source, 0, 0, ctx.canvas.width, ctx.canvas.height);
        }
        return ctx;
      }
      async function render(s) {
        let ctx = s.dpi ? a4(300) : surface(s.width, s.height);
        const { width, height } = ctx.canvas;
        const size = s.dpi ? 300 * s.pt / 72 : s.size ?? 16;
        const margin = Math.round(width * (s.dpi ? 0.11 : 0.08));
        ctx.fillStyle = s.dark ? '#1f2329' : '#f5f5f5';
        ctx.fillRect(0, 0, width, height);
        ctx.translate(width / 2, height / 2);
        ctx.rotate((s.angle ?? 0) * Math.PI / 180);
        ctx.translate(-width / 2, -height / 2);
        ctx.fillStyle = s.dark ? '#e5e9f2' : '#303030';
        ctx.font = `${size}px "${s.font ?? 'Sans'}"`;
        let y = margin + size;
        function print(line) {
          if (y + size > height || ctx.measureText(line).width > width - 2 * margin) throw new Error('Overflow: ' + s.name);
          ctx.fillText(line, margin, y);
          y += size * 1.45;
        }
        for (const paragraph of s.paragraphs) {
          let line = '';
          for (const word of paragraph.split(' ')) {
            const next = line ? line + ' ' + word : word;
            if (ctx.measureText(next).width > width - 2 * margin) {
              print(line);
              line = word;
            } else line = next;
          }
          print(line);
          y += size * 0.8;
        }
        if (s.noise) {
          const pixels = ctx.getImageData(0, 0, width, height);
          let seed = 8093;
          for (let y = 0, k = 0; y < height; y++) for (let x = 0; x < width; x++, k += 4) {
            seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
            const noise = (seed / 2 ** 31 - 1) * s.noise;
            const edge = (x - 0.45 * y - 150) / 85;
            const light = s.shadow ? 1 - 0.57 / (1 + Math.exp(edge)) : 1;
            const v = pixels.data[k] * light + noise;
            pixels.data[k] = pixels.data[k + 1] = pixels.data[k + 2] = v;
          }
          ctx.putImageData(pixels, 0, 0);
        }
        if (s.dpi) ctx = a4(s.dpi, ctx.canvas);
        if (s.jpeg) {
          const blob = await new Promise(resolve => ctx.canvas.toBlob(resolve, 'image/jpeg', s.jpeg));
          const bitmap = await createImageBitmap(blob);
          ctx.resetTransform();
          ctx.drawImage(bitmap, 0, 0);
          bitmap.close();
        }
        return s.dpi ? a4(250, ctx.canvas) : ctx;
      }

      const rows = [];
      for (const sample of samples) {
        const langs = sample.langs ?? ['rus', 'eng'];
        const ctx = await render(sample);
        const { width, height } = ctx.canvas;
        const hash = await crypto.subtle.digest('SHA-256', ctx.getImageData(0, 0, width, height).data);
        const sha256 = [...new Uint8Array(hash)].map(n => n.toString(16).padStart(2, '0')).join('');
        const engine = await createEngine(langs);
        try {
          const start = performance.now();
          const { words } = toLayer(await engine.recognize(ctx.canvas), width, height);
          const ms = Math.round(performance.now() - start);
          rows.push({ name: sample.name, langs, width, height, sha256, reference: sample.paragraphs.join(' '),
            actual: words.map(w => w.t).join(' '), words: words.length, ms });
        } finally {
          await engine.terminate();
          ctx.canvas.width = 0;
        }
      }
      return rows;
    }, samples);
    for (const row of cases) Object.assign(row, score(row.reference, row.actual));
    function summarize(rows) {
      const total = { chars: 0, errors: 0, words: 0, ms: 0 };
      for (const row of rows) for (const key of Object.keys(total)) total[key] += row[key];
      return { ...total, cer: total.chars ? total.errors / total.chars : null };
    }
    // Show CER both with and without insertions on blank pages.
    const textOnly = summarize(cases.filter(row => row.chars));
    console.log(JSON.stringify({ browser: browser.version(), total: summarize(cases), textOnly, cases }, null, 2));
  } finally {
    await browser.close();
  }
});
