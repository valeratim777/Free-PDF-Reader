// Interactive layer for fillable form fields and hyperlinks. Field values are
// kept in the store (by field name) and written into the PDF on save.
import { h, dialog, toast, busy } from '../ui/dom';
import { t } from '../i18n';
import { ensureCssFont, measureLines } from '../fonts';
import { profileDialog, suggestions } from '../features/profile';
import { applyMarks, detectFields, fieldMark, vectorBoxes, type Candidate } from '../features/formDetect';
import { pageProxy, shownPage, totalRotation } from '../pages';
import { store } from '../store';
import type { FormValue } from '../model';

type PageViewport = { convertToViewportPoint(x: number, y: number): number[]; scale: number };

// The subset of pdf.js annotation data used here.
export interface AnnotData {
  subtype: string;
  rect: number[];
  id?: string;
  fieldType?: string;
  fieldName?: string;
  fieldValue?: string | string[];
  readOnly?: boolean;
  hidden?: boolean;
  multiLine?: boolean;
  maxLen?: number;
  checkBox?: boolean;
  radioButton?: boolean;
  pushButton?: boolean;
  exportValue?: string;
  buttonValue?: string;
  options?: { exportValue: string; displayValue: string }[];
  combo?: boolean;
  multiSelect?: boolean;
  textAlignment?: number;
  comb?: boolean;
  password?: boolean;
  defaultAppearanceData?: { fontSize?: number };
  url?: string;
  unsafeUrl?: string;
  dest?: unknown;
  action?: string;
}

export interface LinkHandler {
  (dest: unknown): void;
}

function viewRect(vp: PageViewport, rect: number[]) {
  const [x1, y1] = vp.convertToViewportPoint(rect[0], rect[1]);
  const [x2, y2] = vp.convertToViewportPoint(rect[2], rect[3]);
  return { left: Math.min(x1, x2), top: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) };
}

export function currentValue(a: AnnotData): FormValue {
  const name = a.fieldName ?? '';
  const v = store.state.form[name];
  if (v !== undefined) return v;
  return a.fieldValue ?? '';
}

function setValue(name: string, value: FormValue, final: boolean): void {
  if (final) {
    store.updateTransient('form', (s) => (s.form[name] = value));
    store.endTransient();
  } else {
    store.updateTransient('form', (s) => (s.form[name] = value));
  }
}

export function buildFormLayer(
  container: HTMLElement,
  annots: AnnotData[],
  vp: PageViewport,
  interactiveForms: boolean,
  onLink: LinkHandler
): void {
  container.replaceChildren();
  if (!annots.some((a) => a.subtype === 'Widget')) suggestDetection(container);
  for (const a of annots) {
    if (a.hidden) continue;
    const box = viewRect(vp, a.rect);
    if (box.width < 2 || box.height < 2) continue;
    if (a.subtype === 'Link') {
      const link = document.createElement('a');
      link.className = 'pdf-link';
      Object.assign(link.style, px(box));
      const url = a.url ?? a.unsafeUrl;
      if (url) {
        link.href = url;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.title = url;
      } else if (a.dest !== undefined) {
        link.href = '#';
        link.addEventListener('click', (e) => {
          e.preventDefault();
          onLink(a.dest);
        });
      } else continue;
      container.appendChild(link);
      continue;
    }
    if (!interactiveForms || a.subtype !== 'Widget' || !a.fieldName) continue;
    const el = buildField(a, box.height, vp.scale);
    if (!el) continue;
    el.classList.add('form-field');
    el.dataset.field = a.fieldName;
    Object.assign(el.style, px(box));
    container.appendChild(el);
  }
}

function px(b: { left: number; top: number; width: number; height: number }) {
  return { left: `${b.left}px`, top: `${b.top}px`, width: `${b.width}px`, height: `${b.height}px` };
}

function buildField(a: AnnotData, height: number, scale: number): HTMLElement | null {
  const name = a.fieldName!;
  const value = currentValue(a);
  const fontSize = a.defaultAppearanceData?.fontSize
    ? Math.max(6, a.defaultAppearanceData.fontSize * scale)
    : Math.max(8, Math.min(height * 0.7, 14 * scale));
  if (a.fieldType === 'Tx') {
    const input = a.multiLine ? document.createElement('textarea') : document.createElement('input');
    if (input instanceof HTMLInputElement) input.type = a.password ? 'password' : 'text';
    input.value = Array.isArray(value) ? value.join(', ') : value;
    if (a.maxLen) input.maxLength = a.maxLen;
    input.disabled = !!a.readOnly;
    input.style.fontSize = `${a.defaultAppearanceData?.fontSize === 0 ? Math.min(height * 0.7, 14 * scale) : fontSize}px`;
    input.style.textAlign = ['left', 'center', 'right'][a.textAlignment ?? 0] ?? 'left';
    input.addEventListener('input', () => setValue(name, input.value, false));
    input.addEventListener('change', () => setValue(name, input.value, true));
    input.setAttribute('aria-label', name);
    if (!a.password && !a.readOnly) input.addEventListener('focus', () => offerValues(input, name));
    return input;
  }
  if (a.fieldType === 'Btn') {
    if (a.pushButton) return null;
    const input = document.createElement('input');
    if (a.radioButton) {
      input.type = 'radio';
      input.name = `radio:${name}`;
      input.value = a.buttonValue ?? '';
      input.checked = value === a.buttonValue;
      input.addEventListener('change', () => input.checked && setValue(name, a.buttonValue ?? '', true));
    } else {
      input.type = 'checkbox';
      const on = a.exportValue ?? 'Yes';
      input.dataset.on = on;
      input.checked = value !== '' && value !== 'Off' && (value === on || !a.exportValue);
      input.addEventListener('change', () => setValue(name, input.checked ? on : 'Off', true));
    }
    input.disabled = !!a.readOnly;
    return input;
  }
  if (a.fieldType === 'Ch') {
    const sel = document.createElement('select');
    const values = Array.isArray(value) ? value : [value];
    if (!a.combo) {
      sel.multiple = !!a.multiSelect;
      sel.size = Math.max(2, Math.min(a.options?.length ?? 2, 6));
    }
    if (a.combo) sel.appendChild(new Option('', ''));
    for (const o of a.options ?? []) {
      const opt = new Option(o.displayValue || o.exportValue, o.exportValue);
      opt.selected = values.includes(o.exportValue) || values.includes(o.displayValue);
      sel.appendChild(opt);
    }
    sel.disabled = !!a.readOnly;
    sel.style.fontSize = `${fontSize}px`;
    sel.addEventListener('change', () => {
      const chosen = Array.from(sel.selectedOptions).map((o) => o.value);
      setValue(name, sel.multiple ? chosen : chosen[0] ?? '', true);
    });
    return sel;
  }
  return null;
}

/** Refreshes inputs after a value changed elsewhere (another page, undo…). */
export function syncFormLayer(container: HTMLElement, annots: AnnotData[]): void {
  const byName = new Map<string, AnnotData>();
  for (const a of annots) if (a.fieldName) byName.set(a.fieldName, a);
  for (const el of container.querySelectorAll<HTMLElement>('.form-field')) {
    if (el === document.activeElement) continue;
    const a = byName.get(el.dataset.field ?? '');
    if (!a) continue;
    const v = currentValue(a);
    if (el instanceof HTMLInputElement) {
      if (el.type === 'checkbox') el.checked = v !== '' && v !== 'Off' && v === (el.dataset.on ?? v);
      else if (el.type === 'radio') el.checked = v === el.value;
      else el.value = Array.isArray(v) ? v.join(', ') : v;
    } else if (el instanceof HTMLTextAreaElement) {
      el.value = Array.isArray(v) ? v.join(', ') : v;
    } else if (el instanceof HTMLSelectElement) {
      const vals = Array.isArray(v) ? v : [v];
      for (const o of el.options) o.selected = vals.includes(o.value);
    }
  }
}

function offerValues(input: HTMLInputElement | HTMLTextAreaElement, name: string) {
  const bar = suggestions(name, (value) => {
    input.value = input.maxLength > 0 ? value.slice(0, input.maxLength) : value;
    setValue(name, input.value, true);
    input.focus();
  });
  if (!bar.childElementCount) return;
  bar.classList.add('pf-floating');
  document.body.append(bar);
  const viewport = window.visualViewport;
  const place = () => {
    const bottom = viewport ? viewport.offsetTop + viewport.height : innerHeight;
    const rect = input.getBoundingClientRect();
    const above = rect.bottom > bottom - bar.offsetHeight - 8;
    bar.style.top = `${Math.max(
      viewport?.offsetTop ?? 0,
      above ? rect.top - bar.offsetHeight - 4 : bottom - bar.offsetHeight
    )}px`;
  };
  place();
  viewport?.addEventListener('resize', place);
  viewport?.addEventListener('scroll', place);
  const observer = new MutationObserver(() => {
    if (!input.isConnected) close();
  });
  function close() {
    observer.disconnect();
    viewport?.removeEventListener('resize', place);
    viewport?.removeEventListener('scroll', place);
    input.removeEventListener('blur', close);
    bar.remove();
  }
  observer.observe(document.body, { childList: true, subtree: true });
  input.addEventListener('blur', close);
}

// Test only a small downsample of the first page, once, outside the render path.
const tested = new WeakSet<HTMLElement>();
function suggestDetection(layer: HTMLElement) {
  if (tested.has(layer) || layer.parentElement?.dataset.id !== store.state.pages[0]?.id) return;
  const canvas = layer.parentElement?.querySelector<HTMLCanvasElement>('.pageCanvas');
  if (!canvas?.width) return;
  tested.add(layer);
  window.setTimeout(() => {
    if (!canvas.isConnected || !canvas.width || !layer.isConnected || layer.childElementCount) return;
    const sample = h('canvas');
    sample.width = 560;
    sample.height = Math.min(1200, Math.round((560 * canvas.height) / canvas.width));
    if (sample.height < 50) return;
    const ctx = sample.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(canvas, 0, 0, sample.width, sample.height);
    const fields = detectFields(ctx.getImageData(0, 0, sample.width, sample.height));
    if (fields.length < 3 || fields.length > 40) return;
    const tip = h(
      'button.btn.btn-small.ff-tip',
      {
        type: 'button',
        onclick: () => {
          tip.remove();
          const index = store.state.pages.findIndex((p) => p.id === layer.parentElement?.dataset.id);
          if (index >= 0) void findFields(index);
        },
      },
      t('ffFind')
    );
    layer.append(tip);
    window.setTimeout(() => tip.remove(), 6500);
  }, 700);
}

export async function findFields(index: number) {
  const page = store.state.pages[index];
  if (!page) return;
  const anns = store.state.anns.filter((a) => a.pageId === page.id);
  if (anns.some((a) => a.type === 'redact' || a.type === 'whiteout')) {
    toast(t('ffBlocked'), 'info');
    return;
  }
  busy(true);
  try {
    const original = pageProxy(page);
    if ((await original.getAnnotations()).some((a) => a.subtype === 'Widget')) {
      toast(t('ffReal'), 'info');
      return;
    }
    const source = pageProxy(shownPage(page));
    const rotation = totalRotation(page);
    const base = source.getViewport({ scale: 1, rotation });
    const vp = source.getViewport({ scale: Math.min(1100 / base.width, 2000 / base.height), rotation });
    const canvas = h('canvas');
    canvas.width = Math.ceil(vp.width);
    canvas.height = Math.ceil(vp.height);
    await source.render({ canvas, viewport: vp, background: '#ffffff' }).promise;
    const [ops, tc] = await Promise.all([source.getOperatorList(), source.getTextContent(), ensureCssFont('sans', false)]);
    if (store.state.pages[index]?.id !== page.id) return;
    const paths = vectorBoxes(ops, (x, y) => vp.convertToViewportPoint(x, y));
    const words = tc.items.flatMap((item) => {
      if (!('str' in item)) return [];
      const [x, y] = vp.convertToViewportPoint(item.transform[4], item.transform[5]);
      const w = item.width * vp.scale,
        h = item.height * vp.scale;
      // A label and underscores may be combined in one PDF text run.
      const line = /_{4,}/.exec(item.str);
      if (line) {
        const unit = w / item.str.length;
        paths.push({ x: x + unit * line.index, y, w: unit * line[0].length, h: 1 });
      }
      return [{ x, y: y - h, w: line ? (line.index * w) / item.str.length : w, h, text: item.str.split(/_{4,}/)[0] }];
    });
    const pixels = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
    const used = anns
      .filter((a) => a.type === 'text')
      .map((a) => [...vp.convertToViewportPoint(a.rect.x1, a.rect.y1), ...vp.convertToViewportPoint(a.rect.x2, a.rect.y2)]);
    const fields = detectFields(pixels, paths, words).filter(
      (f) => !used.some(([l, t, r, b]) => Math.abs(Math.min(l, r) - f.x) < 5 && Math.abs(Math.min(t, b) - f.y) < 5)
    );
    if (!fields.length) {
      toast(t('ffNone'), 'info');
      return;
    }
    busy(false);
    const entries = await fillDialog(canvas, fields);
    if (!entries || store.state.pages[index]?.id !== page.id) return;
    applyMarks(
      page.id,
      entries.map(({ area, value }) => fieldMark(page.id, area, vp, value, measureLines(value, 'sans', false, 1)[0]))
    );
  } catch {
    toast(t('ffFail'), 'error');
  } finally {
    busy(false);
  }
}

async function fillDialog(canvas: HTMLCanvasElement, fields: Candidate[]) {
  const stage = h('div.ff-stage', {}, canvas);
  const scroll = h('div.ff-scroll', {}, stage);
  const title = h('span');
  const input = h('input.input', { type: 'text', autocomplete: 'off', enterKeyHint: 'next', maxLength: 300 });
  const next = h('button.btn', { type: 'button' }, t('ffNext'));
  const edit = h('div.ff-edit', { hidden: true }, input, next);
  const chips = h('div');
  const marks = fields.map((area, i) => {
    const label = area.label.slice(0, 120) || t(area.check ? 'ffCheck' : 'ffField', { n: i + 1 });
    const box = h('button.ff-box', { type: 'button', title: label, 'aria-label': label });
    const frame = h('div.ff-frame', {}, box);
    if ((area.check && area.x > canvas.width * 0.05) || area.x + area.w > canvas.width * 0.9) frame.classList.add('ff-left');
    Object.assign(frame.style, {
      left: `${(100 * area.x) / canvas.width}%`,
      top: `${(100 * area.y) / canvas.height}%`,
      width: `${(100 * area.w) / canvas.width}%`,
      height: `${(100 * area.h) / canvas.height}%`,
    });
    stage.append(frame);
    return { area, label, box, frame, value: '' };
  });
  let active: (typeof marks)[number] | undefined;
  function change(text: string) {
    if (!active) return;
    active.value = text;
    active.box.textContent = text;
    const ratio = active.area.w / Math.max(1, measureLines(text, 'sans', false, 1)[0]);
    active.box.style.fontSize = `${(Math.min(ratio, active.area.h * 0.76) * 100) / canvas.width}cqw`;
    if (active.area.check) active.box.setAttribute('aria-pressed', String(!!text));
  }
  function quick() {
    if (!active || active.area.check) {
      chips.replaceChildren();
      return;
    }
    chips.replaceChildren(
      suggestions(active.label, (value) => {
        input.value = value;
        change(value);
        input.focus();
      })
    );
  }
  function activate(mark?: (typeof marks)[number]) {
    active?.frame.classList.remove('editing');
    active = mark;
    quick();
    edit.hidden = !mark || mark.area.check;
    title.textContent = mark?.label ?? t('ffHint');
    if (!mark) return;
    mark.frame.classList.add('editing');
    if (mark.area.check) mark.box.focus();
    else {
      input.value = mark.value;
      input.setAttribute('aria-label', mark.label);
      input.focus({ preventScroll: true });
      input.select();
    }
    mark.frame.scrollIntoView({ block: 'nearest' });
  }
  function step(direction = 1, wrap = true) {
    if (!active) return;
    const list = marks.filter((m) => !m.frame.hidden);
    const index = list.indexOf(active) + direction;
    if (!wrap && !list[index]) {
      activate();
      if (direction > 0) panel.querySelector<HTMLElement>('.btn-primary')?.focus();
      else panel.closest('.modal')?.querySelector<HTMLElement>('.modal-header button')?.focus();
      return;
    }
    activate(list[(index + list.length) % list.length]);
  }
  for (const mark of marks) {
    mark.box.onclick = () => {
      activate(mark);
      if (mark.area.check) change(mark.value ? '' : '✔');
    };
    mark.frame.append(
      h(
        'button.ff-remove',
        {
          type: 'button',
          'aria-label': t('ffRemove'),
          onclick: () => {
            mark.frame.hidden = true;
            mark.value = '';
            if (active === mark) activate();
          },
        },
        '×'
      )
    );
  }
  input.oninput = () => change(input.value);
  input.onkeydown = (e) => {
    if (!e.isComposing && (e.key === 'Enter' || e.key === 'Tab')) {
      e.preventDefault();
      step(e.shiftKey ? -1 : 1, e.key !== 'Tab');
    }
  };
  next.onclick = () => step();
  activate();
  const bar = h(
    'div.ff-bar',
    {},
    h(
      'button.link-btn',
      {
        type: 'button',
        onclick: () => {
          for (const mark of marks) mark.frame.hidden = false;
          activate();
        },
      },
      t('ffAgain')
    ),
    h(
      'button.link-btn',
      {
        type: 'button',
        onclick: async () => {
          await profileDialog();
          quick();
        },
      },
      t('pfTitle')
    )
  );
  let apply!: () => void;
  const panel = h(
    'div.ff-panel',
    {},
    scroll,
    title,
    edit,
    chips,
    h('div.ff-bar', {}, bar, h('button.btn.btn-primary', { type: 'button', onclick: () => apply() }, t('apply')))
  );
  const ok = await dialog<boolean>({
    title: t('ffCount', { n: fields.length }),
    body: panel,
    wide: true,
    onOpen: (modal, finish) => {
      modal.classList.add('ff-modal');
      apply = () => finish(true);
    },
  });

  if (!ok) return;
  return marks.filter((m) => !m.frame.hidden && m.value.trim()).map(({ area, value }) => ({ area, value }));
}
