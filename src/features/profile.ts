import { t } from '../i18n';
import { confirmDialog, dialog, field, h, toast } from '../ui/dom';

const KEY = 'pr.fillProfile';
const keys = ['pfFirst', 'pfLast', 'pfMiddle', 'pfEmail', 'pfTel', 'pfAddress', 'pfBirth'] as const;
interface Extra {
  name: string;
  value: string;
}
type Key = (typeof keys)[number];
export type Profile = Partial<Record<Key, string>> & { extras?: Extra[] };
type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function loadProfile(storage?: StorageLike): Profile {
  try {
    const raw = JSON.parse((storage ?? localStorage).getItem(KEY) ?? '{}');
    const data: Profile = {};
    for (const key of keys) if (typeof raw[key] === 'string') data[key] = raw[key];
    if (Array.isArray(raw.extras))
      data.extras = raw.extras
        .filter((item: Extra) => typeof item?.name === 'string' && typeof item?.value === 'string')
        .slice(0, 3);
    return data;
  } catch {
    return {};
  }
}

export function saveProfile(data: Profile | null, storage?: StorageLike): boolean {
  try {
    const db = storage ?? localStorage;
    if (data) db.setItem(KEY, JSON.stringify(data));
    else db.removeItem(KEY);
    return true;
  } catch {
    return false;
  }
}

export function bestMatch(label: string): Key | undefined {
  const s = label.toLowerCase().replace(/[-_ ]+/g, '');
  if (/фамил|lastname|familyname|surname/.test(s)) return 'pfLast';
  if (/отчеств|middle|patronymic/.test(s)) return 'pfMiddle';
  if (/email|почт/.test(s)) return 'pfEmail';
  if (/телеф|phone|mobile|^tel/.test(s)) return 'pfTel';
  if (/адрес|address/.test(s)) return 'pfAddress';
  if (/рожден|birth|dob/.test(s)) return 'pfBirth';
  if (/имя|firstname|givenname|^name/.test(s)) return 'pfFirst';
  return undefined;
}

export async function profileDialog(): Promise<void> {
  const data = loadProfile();
  const body = h('div.fill-profile', {}, h('p.hint', {}, t('pfPrivate')));
  const input = (value = '') => h('input.input', { value, type: 'text', autocomplete: 'off', maxLength: 300 });
  const values = keys.map((key) => {
    const control = input(data[key]);
    body.append(field(t(key), control));
    return { key, control };
  });
  const extra = Array.from({ length: 3 }, (_, i) => {
    const name = input(data.extras?.[i]?.name);
    const value = input(data.extras?.[i]?.value);
    body.append(h('div.pf-extra', {}, field(t('pfExtra', { n: i + 1 }), name), field(t('pfValue'), value)));
    return { name, value };
  });
  const update = (profile: Profile | null) => {
    if (saveProfile(profile)) return true;
    toast(t('pfError'), 'error');
    return undefined;
  };
  await dialog<boolean>({
    title: t('pfTitle'),
    body,
    actions: [
      {
        label: t('pfClear'),
        danger: true,
        value: async () => {
          if (await confirmDialog(t('pfClearAsk'), t('pfClear'), true)) return update(null);
        },
      },
      {
        label: t('save'),
        primary: true,
        value: () => {
          const profile: Profile = {};
          for (const { key, control } of values) if (control.value.trim()) profile[key] = control.value.trim();
          profile.extras = extra.map(({ name, value }) => ({ name: name.value.trim(), value: value.value.trim() }));
          return update(profile);
        },
      },
    ],
  });
}

// Display only labels. No data enters the document until the user picks a value.
export function suggestions(label: string, insert: (value: string) => void): HTMLElement {
  const data = loadProfile();
  const bar = h('div.pf-row', { role: 'group', 'aria-label': t('pfTitle') });
  const first = bestMatch(label);
  const add = (name: string, value?: string, preferred = false) => {
    if (!value) return;
    bar.append(
      h(
        'button.btn.btn-small',
        {
          type: 'button',
          class: preferred ? 'pf-pick' : '',
          onpointerdown: (e: Event) => e.preventDefault(),
          onclick: () => insert(value),
        },
        name
      )
    );
  };
  if (first) add(t(first), data[first], true);
  for (const key of keys) if (key !== first) add(t(key), data[key]);
  for (const { name, value } of data.extras ?? []) if (name) add(name, value);
  return bar;
}
