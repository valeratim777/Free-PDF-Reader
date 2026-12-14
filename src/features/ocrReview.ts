import { Check, ChevronLeft, ChevronRight, Copy, RotateCcw, Trash2, TriangleAlert } from 'lucide';
import type { DocPage, OcrLayer, OcrWord } from '../model';
import { t } from '../i18n';
import { dialog, h, icon, iconButton, toast } from '../ui/dom';

/** Scores are hints. Mixed scripts and ambiguous serial numbers also deserve
 * a check, even when the engine is confident. Never guess a replacement. */
export function needsReview(word: OcrWord): boolean {
  const latin = /[a-z]/i.test(word.t);
  const cyrillic = /[а-яё]/i.test(word.t);
  return (word.confidence ?? 100) < 80 || (latin && cyrillic) ||
    ((latin || cyrillic) && /\d/.test(word.t)) || /[|�]/.test(word.t);
}

export function plainText(words: OcrWord[]): string {
  let text = '', last: number | undefined;
  for (const word of words) {
    const value = word.t.trim();
    if (!value) continue;
    if (text) text += last !== word.line ? '\n' : ' ';
    text += value;
    last = word.line;
  }
  return text;
}

// The original box is in full-page coordinates. The preview is rendered from
// the visible crop, so reverse the crop transform before magnifying the word.
function showOriginal(out: HTMLCanvasElement, src: HTMLCanvasElement, page: DocPage, w: OcrWord) {
  const { l, t: top, r, b } = page.crop ?? { l: 0, t: 0, r: 0, b: 0 };
  const kx = src.width / (1 - l - r), ky = src.height / (1 - top - b);
  const x = (w.x0 - l) * kx, y = (w.y0 - top) * ky;
  const width = (w.x1 - w.x0) * kx, height = (w.y1 - w.y0) * ky;
  const ctx = out.getContext('2d')!;
  const scale = Math.min(7, 62 / height, (out.width - 36) / width);
  const dx = (out.width - width * scale) / 2, dy = (out.height - height * scale) / 2;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(src, dx - x * scale, dy - y * scale, src.width * scale, src.height * scale);
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#2563eb';
  ctx.strokeRect(dx - 6, dy - 7, width * scale + 12, height * scale + 14);
}

export async function reviewOcr(
  list: { page: DocPage; no: number }[], layers: Map<string, OcrLayer>,
  render: (page: DocPage) => Promise<HTMLCanvasElement>,
): Promise<boolean> {
  const pages = list.flatMap(({ page, no }) => {
    const layer = layers.get(page.id);
    return layer ? [{ page, no, layer, originals: layer.words.map(w => w.t) }] : [];
  });
  if (!pages.length) return false;
  const select = h('select', { 'aria-label': t('ocrPages') },
    ...pages.map(({ no }, i) => h('option', { value: String(i) }, t('ocrPageNo', { n: no }))));
  const preview = h('canvas.ocr-sample', { width: 900, height: 154, 'aria-label': t('ocrOriginal') });
  const input = h('input', { type: 'text', 'aria-label': t('ocrCorrection'), spellcheck: false, autocomplete: 'off' });
  const position = h('span.ocr-position', { role: 'status' });
  const suspect = h('button.btn.ocr-suspect', { type: 'button', onclick: nextSuspect });
  const text = h('div.ocr-words');
  const previous = iconButton(ChevronLeft, t('prevMatch'), () => step(-1));
  const next = iconButton(ChevronRight, t('nextMatch'), () => step(1));
  const accepted = new Set<OcrWord>();
  const confirm = iconButton(Check, t('ocrConfirm'), () => {
    if (!flagged(p, index)) return;
    accepted.add(pages[p].layer.words[index]);
    remaining--;
    updateButton(index);
    status();
    nextSuspect();
  });
  const remove = iconButton(Trash2, t('ocrRemove'), () => edit(''));
  const revert = iconButton(RotateCcw, t('ocrRevert'), () => edit(pages[p].originals[index]));
  const copy = h('button.btn', { type: 'button', onclick: async () => {
    const value = pages.map(entry => plainText(entry.layer.words)).filter(Boolean).join('\n\n');
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      toast(t('copied'), 'success');
    } catch { toast(t('copyDenied'), 'error'); }
  } }, icon(Copy, 16), t('ocrCopy'));
  let p = 0, index = 0, request = 0, from = 0;
  let loading = false;
  let source: HTMLCanvasElement | null = null;
  let buttons: HTMLButtonElement[] = [];
  const release = () => { if (source) source.width = 0; source = null; };
  const flagged = (pi: number, i: number) => {
    const entry = pages[pi], word = entry.layer.words[i];
    return !accepted.has(word) && word.t === entry.originals[i] && needsReview(word);
  };
  let remaining = pages.reduce((n, entry) => n + entry.layer.words.filter(needsReview).length, 0);

  function status() {
    suspect.replaceChildren(icon(TriangleAlert, 16), t('ocrFlagged', { n: remaining }));
    suspect.disabled = remaining === 0;
    confirm.hidden = !flagged(p, index);
    previous.disabled = p === 0 && index === 0;
    next.disabled = p === pages.length - 1 && index === pages[p].layer.words.length - 1;
    revert.disabled = input.value === pages[p].originals[index];
    remove.disabled = !input.value;
    position.textContent = t('ocrPosition', { n: index + 1, total: pages[p].layer.words.length });
  }

  function updateButton(i: number) {
    const button = buttons[i - from], value = pages[p].layer.words[i].t;
    button.textContent = value.trim() || '×';
    button.classList.toggle('uncertain', flagged(p, i));
    button.classList.toggle('removed', !value.trim());
    button.setAttribute('aria-pressed', String(i === index));
  }

  function edit(value: string) {
    const wasFlagged = flagged(p, index);
    accepted.delete(pages[p].layer.words[index]);
    pages[p].layer.words[index].t = value;
    remaining += Number(flagged(p, index)) - Number(wasFlagged);
    if (input.value !== value) input.value = value;
    updateButton(index);
    status();
  }

  function step(delta: number) {
    const target = index + delta;
    if (target < 0 && p) void choose(p - 1, pages[p - 1].layer.words.length - 1);
    else if (target >= pages[p].layer.words.length && p + 1 < pages.length) void choose(p + 1, 0);
    else if (pages[p].layer.words[target]) void choose(p, target);
  }

  function nextSuspect() {
    if (!remaining) return;
    for (let d = 0; d <= pages.length; d++) {
      const pi = (p + d) % pages.length;
      for (let i = d === 0 ? index + 1 : 0; i < pages[pi].layer.words.length; i++) {
        if (flagged(pi, i)) { void choose(pi, i); return; }
      }
    }
  }

  async function choose(pi: number, i: number) {
    const changed = pi !== p;
    const old = index;
    p = pi;
    index = i;
    const { page, layer } = pages[p];
    select.selectedIndex = p;
    input.value = layer.words[index].t;
    if (changed || i < from || i >= from + buttons.length) {
      // Only a window of tokens is mounted, even on a long multipage scan.
      from = Math.floor(index / 80) * 80;
      buttons = layer.words.slice(from, from + 80).map((_, j) =>
        h('button', { type: 'button', onclick: () => void choose(pi, j + from) }));
      text.replaceChildren();
      if (from) text.append(h('button', { type: 'button', 'aria-label': t('prevMatch'), onclick: () => void choose(pi, from - 1) }, '…'), ' ');
      buttons.forEach((button, j) => {
        updateButton(j + from);
        if (j && layer.words[j + from].line !== layer.words[j + from - 1].line) text.append(h('br'));
        text.append(button, ' ');
      });
      if (from + buttons.length < layer.words.length) {
        text.append(h('button', { type: 'button', 'aria-label': t('nextMatch'), onclick: () => void choose(pi, from + buttons.length) }, '…'));
      }
    } else updateButton(old);
    updateButton(i);
    status();
    const current = buttons[i - from];
    text.scrollTop = current.offsetTop - (text.clientHeight - current.offsetHeight) / 2;
    if (!changed && loading) return;
    if (changed || !source) {
      loading = true;
      const id = ++request;
      release();
      preview.getContext('2d')!.clearRect(0, 0, preview.width, preview.height);
      try {
        const image = await render(page);
        if (id !== request) { image.width = 0; return; }
        source = image;
      } catch {
        if (id === request) toast(t('ocrNoPreview'), 'error');
        return;
      } finally {
        if (id === request) loading = false;
      }
    }
    showOriginal(preview, source, page, layer.words[index]);
  }

  input.addEventListener('input', () => edit(input.value));
  // Do not turn Enter in the word editor into Apply for the entire document.
  const key = (e: KeyboardEvent) => {
    if (e.target === input && e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      e.stopPropagation();
      step(1);
      input.select();
    }
  };
  window.addEventListener('keydown', key, true);
  select.addEventListener('change', () => void choose(select.selectedIndex, 0));
  try {
    const ok = await dialog<boolean>({
      title: t('ocrReview'), wide: true, dismissValue: false,
      body: h('div.ocr-review', {},
        h('div.ocr-nav', {}, select, h('div.ocr-flags', {}, suspect, confirm)),
        h('p.hint', {}, t('ocrReviewHint')),
        preview,
        h('div.ocr-edit', {}, previous, input, revert, remove, next),
        h('div.ocr-nav', {}, position, copy),
        text,
      ),
      onOpen: () => {
        const pi = Math.max(0, pages.findIndex(entry => entry.layer.words.some(needsReview)));
        void choose(pi, Math.max(0, pages[pi].layer.words.findIndex(needsReview)));
      },
      actions: [
        { label: t('cancel'), value: false },
        { label: t('ocrApply'), primary: true, value: () => {
          if (pages.some(entry => entry.layer.words.some(w => w.t.trim()))) return true;
          toast(t('ocrNoText'), 'info');
          return undefined;
        } },
      ],
    });
    if (!ok) return false;
    for (const { page, layer } of pages) {
      for (const w of layer.words) w.t = w.t.trim().replace(/\s+/g, ' ');
      layer.words = layer.words.filter(w => w.t);
      if (!layer.words.length) layers.delete(page.id);
    }
    return true;
  } finally {
    request++;
    window.removeEventListener('keydown', key, true);
    release();
  }
}
