import { Download, Trophy } from 'lucide';
import { t } from '../i18n';
import { finishedCount, journalText, parseGoal } from '../features/journal';
import { dialog, downloadBlob, field, h, icon, toast } from './dom';

interface JournalEntry {
  name: string;
  shelf?: string;
  rating?: number;
  note?: string;
  finishedYear?: number;
}

export function journalButton(entries: () => JournalEntry[], shelfName: (s: string) => string) {
  const button = h('button.link-btn.journal-button', { type: 'button', title: t('journalTitle') });
  const year = new Date().getFullYear();
  const key = `pr.readingGoal.${year}`;
  function currentGoal() {
    try {
      return parseGoal(localStorage.getItem(key) ?? '') ?? 0;
    } catch { return 0; }
  }
  function update() {
    const target = currentGoal();
    const label = target ? `${finishedCount(entries(), year)} / ${target}` : t('journalGoalLink');
    button.replaceChildren(icon(Trophy, 16), label);
    button.setAttribute('aria-label', `${t('journalTitle')}, ${label}`);
  }
  button.onclick = async () => {
    const files = entries();
    const count = finishedCount(files, year);
    const target = currentGoal();
    const input = h('input.input', {
      type: 'text', inputMode: 'numeric', value: target || '', autocomplete: 'off', placeholder: '12',
    });
    const text = journalText(files.map(file => ({ ...file, shelf: file.shelf && shelfName(file.shelf) })));
    const saveJournal = () => downloadBlob(new Blob([text], { type: 'text/plain' }), 'reading-journal.txt');
    const saved = await dialog<boolean>({
      title: t('journalTitle'),
      body: h('div.journal-dialog', {},
        h('strong', {}, t('journalCount', { year, n: count })),
        target ? h('progress', { max: target, value: count, 'aria-label': t('journalGoalLink') }) : null,
        field(t('journalGoal', { year }), input),
        h('div.hint', {}, t('journalHint')),
        text ? h('button.btn', { type: 'button', onclick: saveJournal }, icon(Download, 16), t('journalExport')) : null,
      ),
      actions: [
        { label: t('cancel'), value: false },
        { label: t('save'), primary: true, value: () => {
          const value = parseGoal(input.value);
          if (value === null) {
            input.focus();
            toast(t('journalInvalid'), 'error');
            return;
          }
          try {
            if (value) localStorage.setItem(key, String(value));
            else localStorage.removeItem(key);
            return true;
          } catch {
            toast(t('journalStorageError'), 'error');
          }
        } },
      ],
    });
    if (saved) update();
  };
  update();
  return { button, update };
}
