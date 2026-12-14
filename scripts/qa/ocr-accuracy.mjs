// Real local OCR on repeatable scan excerpts. Run against Vite dev (optionally set QA_URL):
//   QA_CHROMIUM=/usr/bin/chromium node scripts/qa/ocr-accuracy.mjs > accuracy.json
import { DESKTOP, URL_BASE, launch, withServer } from './lib.mjs';

const scans = [
  { name: 'clean', size: 31, lines: [
    'Акт приёма документов от 14 марта 2025 года',
    'Принято три экземпляра по двенадцать листов.',
    'Замечаний по комплектности нет.',
  ] },
  { name: 'skew-right', angle: 3, size: 22, font: 'Serif', lines: [
    'Выписка из протокола общего собрания',
    'Участники утвердили расходы на ремонт крыши.',
    'Срок выполнения работ до конца сентября.',
    'Председатель правления Елена Соколова',
  ] },
  { name: 'skew-left', angle: -3, size: 21, lines: [
    'Delivery terms and conditions',
    'Please keep this receipt for your records.',
    'Returns are accepted within thirty days.',
    'Contact the supplier for further details.',
  ] },
  { name: 'shadow', size: 24, ink: 114, shadow: 131, noise: 8, lines: [
    'Порядок рассмотрения обращений граждан',
    'Заявление подаётся лично или по почте.',
    'Ответ направляется по указанному адресу.',
    'Срок рассмотрения составляет тридцать дней.',
  ] },
  { name: 'faint-small', size: 15, font: 'Serif', ink: 184, shadow: 38, noise: 10, lines: [
    'Приложение к договору аренды помещения',
    'Размер ежемесячной платы согласован сторонами.',
    'Счёт выставляется в первый рабочий день месяца.',
    'Изменения вступают в силу после подписания.',
  ] },
  { name: 'noise', size: 21, ink: 73, noise: 48, dust: 0.008, lines: [
    'Квитанция об оплате коммунальных услуг',
    'Показания счётчиков переданы в срок.',
    'Задолженность за прошлый период отсутствует.',
    'Благодарим за своевременную оплату!',
  ] },
  { name: 'ruled-form', size: 24, rules: true, lines: [
    'Фамилия и имя: Кузнецова Анна',
    'Номер заявления: 486217',
    'Место выдачи: город Казань',
    'Дата выдачи: 29.08.2024',
  ] },
  { name: 'numbers', size: 18, font: 'SansMono', noise: 12, lines: [
    'Заказ № 801563 от 07.11.2025',
    'ИНН 7701234567 КПП 770101001',
    'Сумма 12 540,80 руб.',
    'Телефон +7 (000) 123-45-67',
  ] },
  { name: 'mixed', size: 25, lines: [
    'Служба доставки North Express',
    'Номер отправления AB-48290',
    'Tracking status: In transit',
    'Ожидаемая дата доставки 18 мая',
  ] },
  { name: 'blank', size: 24, rules: true, dust: 0.002, shadow: 46, lines: [] },
];

// Unit-cost Levenshtein edits. Preserve punctuation, case, script and word boundaries.
function edits(reference, actual) {
  const a = [...reference], b = [...actual];
  const d = Array.from({ length: a.length + 1 }, (_, i) =>
    Array.from({ length: b.length + 1 }, (_, j) => i + j));
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + Number(a[i - 1] !== b[j - 1]));
  }
  let i = a.length, j = b.length, substitutions = 0, insertions = 0, deletions = 0;
  while (i || j) {
    if (i && j && a[i - 1] === b[j - 1]) { i--; j--; }
    else if (i && j && d[i][j] === d[i - 1][j - 1] + 1) { substitutions++; i--; j--; }
    else if (i && d[i][j] === d[i - 1][j] + 1) { deletions++; i--; }
    else { insertions++; j--; }
  }
  return { chars: a.length, substitutions, insertions, deletions };
}

// Empty pages have no denominator. Their false positives still count in corpus CER.
function score(counts) {
  const errors = counts.substitutions + counts.insertions + counts.deletions;
  return { ...counts, errors, cer: counts.chars ? errors / counts.chars : null };
}

await withServer(async () => {
  const { browser, page } = await launch(DESKTOP);
  try {
    await page.goto(URL_BASE);
    const report = await page.evaluate(async (scans) => {
      const { createEngine, toLayer } = await import('/src/features/ocr.ts');
      for (const font of new Set(scans.map(s => s.font ?? 'Sans'))) {
        document.fonts.add(await new FontFace(font, `url(/fonts/DejaVu${font}.ttf)`).load());
      }
      function render({ lines, size, font = 'Sans', angle = 0, ink = 24, rules, shadow = 0, noise = 0, dust = 0 }) {
        const c = document.createElement('canvas');
        c.width = size * 32;
        c.height = size * 12;
        const ctx = c.getContext('2d');
        const { width, height } = c;
        ctx.fillStyle = '#fafafa';
        ctx.fillRect(0, 0, width, height);
        ctx.translate(width / 2, height / 2);
        ctx.rotate(angle * Math.PI / 180);
        ctx.translate(-width / 2, -height / 2);
        ctx.font = `${size}px "${font}"`;
        ctx.fillStyle = `rgb(${ink},${ink},${ink})`;
        if (rules) for (let i = 0; i < 4; i++) ctx.fillRect(size, size * (3 + 2 * i) + 6, width - 2 * size, 2);
        lines.forEach((line, i) => {
          if (ctx.measureText(line).width > width - 4 * size) throw new Error(`Line too long: ${line}`);
          ctx.fillText(line, 2 * size, size * (3 + 2 * i));
        });
        if (!shadow && !noise && !dust) return c;
        let seed = 391;
        const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
        const pixels = ctx.getImageData(0, 0, width, height);
        const { data } = pixels;
        for (let y = 0, k = 0; y < height; y++) for (let x = 0; x < width; x++, k += 4) {
          const shade = shadow * Math.max(0, 1 - x / width - 0.35 * y / height);
          const gray = data[k] * (1 - shade / 255) + noise * (rand() * 2 - 1);
          data[k] = data[k + 1] = data[k + 2] = rand() < dust ? 32 : gray;
        }
        ctx.putImageData(pixels, 0, 0);
        return c;
      }
      const langs = ['rus', 'eng'];
      const start = performance.now();
      const engine = await createEngine(langs);
      const initMs = Math.round(performance.now() - start);
      const cases = [];
      try {
        for (const scan of scans) {
          const canvas = render(scan);
          const { width, height } = canvas;
          const t = performance.now();
          const { words } = toLayer(await engine.recognize(canvas), width, height);
          const ms = Math.round(performance.now() - t);
          const actual = words.map(w => w.t).join(' ');
          cases.push({ name: scan.name, reference: scan.lines.join(' '), actual, words: words.length, ms });
        }
      } finally {
        await engine.terminate();
      }
      return { langs, initMs, cases };
    }, scans);
    const totals = { chars: 0, substitutions: 0, insertions: 0, deletions: 0, words: 0, ms: 0 };
    for (const row of report.cases) {
      Object.assign(row, score(edits(row.reference, row.actual)));
      for (const key of Object.keys(totals)) totals[key] += row[key];
    }
    console.log(JSON.stringify({ browser: browser.version(), total: score(totals), ...report }, null, 2));
  } finally {
    await browser.close();
  }
});
