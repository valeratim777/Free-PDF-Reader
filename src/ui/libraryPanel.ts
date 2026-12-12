import { Ellipsis, FileText, FolderOpen, FolderPlus, RefreshCw, Star, Trash2, X } from 'lucide';
import { journalButton } from './readingJournal';
import { completionYear } from '../features/journal';
import { getLang, t } from '../i18n';
import {
  filterFiles, folderContents, folders, forgetFolder, librarySort, mergeFolders, openFolderFile, pickFolder,
  readingProgress, setLibrarySort, supportsFolders, type Filter, type Folder, type FolderFile, type OpenedFile, type Sort,
} from '../features/library';
import {
  clearRecent, listRecent, removeRecent, updateReading, type ReadingDetails, type RecentFile, type Shelf,
} from '../features/recent';
import { confirmDialog, dialog, h, icon, iconButton, toast } from './dom';

const shelfNames = () => ({ want: t('libraryWant'), reading: t('libraryReading'), read: t('libraryRead') });
const fmtDate = (ms: number) => new Date(ms).toLocaleDateString(getLang(), { day: 'numeric', month: 'short' });
const search = () => h('input.input.library-search', {
  type: 'search', placeholder: t('librarySearch'), 'aria-label': t('librarySearch'), autocomplete: 'off',
});

function select(label: string, options: Record<string, string>, value: string): HTMLSelectElement {
  const box = h('select.input', { 'aria-label': label },
    ...Object.entries(options).map(([v, text]) => h('option', { value: v }, text)));
  box.value = value;
  return box;
}

async function editDetails(file: RecentFile): Promise<ReadingDetails | 'remove' | undefined> {
  const shelf = select(t('libraryShelf'), { '': t('libraryEmptyShelf'), ...shelfNames() }, file.shelf ?? '');
  const note = h('textarea.input', { rows: 3, maxLength: 4000, value: file.note ?? '' });
  let rating = file.rating ?? 0;
  const stars = h('div.library-stars', { role: 'group', 'aria-label': t('libraryRating') });
  const reset = iconButton(X, t('libraryResetRating'), () => rate(0));
  const buttons = [1, 2, 3, 4, 5].map((n) => iconButton(Star, `${t('libraryRating')} ${n}/5`, () => rate(n)));
  function rate(n: number) {
    rating = n;
    buttons.forEach((b, i) => {
      b.classList.toggle('starred', i < n);
      b.setAttribute('aria-pressed', String(n === i + 1));
    });
    reset.disabled = !n;
  }
  stars.append(...buttons, reset);
  rate(rating);
  return dialog<ReadingDetails | 'remove'>({
    title: t('libraryDetails'),
    body: h('div.library-edit', {},
      h('strong', {}, file.name),
      h('label', {}, t('libraryShelf'), shelf),
      h('div', {}, t('libraryRating'), stars),
      h('label', {}, t('journalNote'), note),
    ),
    actions: [
      { label: t('recentRemove'), value: 'remove', danger: true },
      { label: t('save'), primary: true, value: () => ({
        shelf: (shelf.value || undefined) as Shelf | undefined, rating,
        note: note.value.trim() || undefined,
        finishedYear: completionYear(shelf.value === 'read', file.finishedYear, new Date().getFullYear()),
      }) },
    ],
  });
}

/** Recent history and reader-curated shelves share a single cached PDF. */
export function libraryPanel(initial: RecentFile[], open: (item: RecentFile) => void, openFile: (item: OpenedFile) => void, onEmpty: () => void): HTMLElement {
  let files = initial;
  const panel = h('section.recent.library');
  const results = h('div.library-results');
  const journal = journalButton(() => files, (s) => shelfNames()[s as Shelf]);
  const query = search();
  query.placeholder = t('journalSearch');
  query.setAttribute('aria-label', t('journalSearch'));
  const filter = select(t('libraryShelf'), { all: t('libraryAll'), favorite: t('libraryFavorite'), ...shelfNames() }, 'all');
  const order = select(t('librarySort'), { date: t('libraryDate'), name: t('libraryName'), rating: t('libraryByRating') }, librarySort());

  async function refresh() {
    files = await listRecent();
    journal.update();
    query.hidden = files.length <= 6 && !files.some(f => f.note) && !query.value;
    if (!files.length) onEmpty();
    else render();
  }

  async function update(file: RecentFile, details: ReadingDetails) {
    try {
      await updateReading(file.id, details);
      await refresh();
    } catch { toast(t('libraryStorageError'), 'error'); }
  }

  const row = (file: RecentFile) => {
    const favorite = iconButton(Star, file.favorite ? t('libraryUnpin') : t('libraryPin'),
      () => void update(file, { favorite: !file.favorite }), 'library-pin');
    favorite.classList.toggle('starred', !!file.favorite);
    favorite.setAttribute('aria-pressed', String(!!file.favorite));
    const details = iconButton(Ellipsis, t('libraryDetails'), async () => {
      const result = await editDetails(file);
      if (result === 'remove') {
        if (!await confirmDialog(t('libraryForget', { name: file.name }), t('recentRemove'), true)) return;
        await removeRecent(file.id);
        await refresh();
      } else if (result) await update(file, result);
    });
    return h('div.recent-item', {},
      h('button.recent-open', { type: 'button', title: file.name, onclick: () => open(file) },
        file.thumb ? h('img.recent-thumb', { src: file.thumb, alt: '', loading: 'lazy' }) : h('span.recent-thumb', {}, icon(FileText)),
        h('span.recent-text', {},
          h('span.recent-name', {}, file.name),
          h('span.recent-meta', {},
            `${t('page')} ${Math.min(file.page + 1, file.pages)}/${file.pages}`,
            ' · ', file.shelf ? shelfNames()[file.shelf] : fmtDate(file.openedAt),
            file.rating ? h('span.library-score', {}, ' ', icon(Star, 12), String(file.rating)) : null,
          ),
          h('span.library-progress', {}, h('span', { style: `width:${readingProgress(file)}%` })),
        ),
      ),
      favorite, details,
    );
  };

  function render() {
    const found = filterFiles(files.map(f => ({ ...f, date: f.openedAt })), query.value, order.value as Sort, filter.value as Filter);
    results.replaceChildren();
    if (!found.length) results.append(h('p.library-empty', {}, t('noResults')));
    for (const pinned of [true, false]) {
      const part = found.filter(f => !!f.favorite === pinned);
      if (!part.length) continue;
      if (found[0].favorite && filter.value !== 'favorite') {
        results.append(h('h3', {}, pinned ? t('libraryFavorite') : t('recentFiles')));
      }
      results.append(h('div.recent-list', {}, ...part.map(row)));
    }
  }

  const folderButton = supportsFolders() ? h('button.link-btn.library-folders', { type: 'button',
    onclick: () => void folderDialog(openFile), 'aria-label': t('libraryFolders'), title: t('libraryFolders') },
    icon(FolderOpen, 18), h('span', {}, t('libraryFolders'))) : null;
  if (!files.length) {
    if (folderButton) {
      panel.append(folderButton);
      void folders().then((items) => {
        if (!items.length) panel.append(h('p.library-hint', {}, t('libraryHint')));
      }).catch(() => {});
    } else panel.append(h('p.library-empty', {}, t('recentEmpty')));
    return panel;
  }

  panel.append(h('div.recent-head', {},
    h('h2', {}, t('libraryTitle')),
    journal.button, folderButton,
    iconButton(Trash2, t('recentClear'), async () => {
      if (!await confirmDialog(t('recentClearAsk'), t('recentClear'), true)) return;
      await clearRecent();
      onEmpty();
    }),
  ));
  filter.onchange = render;
  query.oninput = render;
  order.onchange = () => { setLibrarySort(order.value as Sort); render(); };
  query.hidden = files.length <= 6 && !files.some(f => f.note);
  panel.append(query);
  panel.append(h('div.library-tools', {}, filter, order), results);
  render();
  return panel;
}

async function folderDialog(open: (item: OpenedFile) => void) {
  let list: Folder[] = [];
  let active: Folder | undefined;
  let revision = 0;
  let close: () => void;
  const rows = h('div.recent-list');
  const content = h('div');
  const tools = h('div.library-tools');
  const query = search();
  const order = select(t('librarySort'), { name: t('libraryName'), date: t('libraryModified'), size: t('librarySize') }, librarySort('folder'));
  query.placeholder = t('search');

  async function pick(file: FolderFile) {
    try {
      const result = await openFolderFile(file);
      if (!content.isConnected) return;
      close();
      open(result);
    } catch (e) { toast(t('openFailed', { msg: (e as Error).message }), 'error'); }
  }

  function show(items: FolderFile[]) {
    const render = () => {
      const filtered = filterFiles(items, query.value, order.value as Sort);
      content.replaceChildren(h('div.recent-list', {}, ...filtered.map((f) =>
        h('div.recent-item', {}, h('button.recent-open', { type: 'button', title: f.name, onclick: () => void pick(f) },
          icon(FileText), h('span.recent-text', {}, h('span.recent-name', {}, f.name),
            h('span.recent-meta', {},
              [f.date ? fmtDate(f.date) : '', f.size ? new Intl.NumberFormat(getLang(), { style: 'unit', unit: 'kilobyte' }).format(Math.ceil(f.size / 1024)) : ''].filter(Boolean).join(' · '),
            ),
          ),
        )),
      )));
      if (!filtered.length) content.append(h('p.library-empty', {}, t(items.length ? 'noResults' : 'libraryNoPDF')));
    };
    query.oninput = render;
    order.onchange = () => { setLibrarySort(order.value as Sort, 'folder'); render(); };
    tools.replaceChildren(query, order);
    render();
  }

  async function read(folder: Folder) {
    const request = ++revision;
    if (active !== folder) query.value = '';
    active = folder;
    redraw();
    tools.replaceChildren();
    content.replaceChildren(t('loading'));
    try {
      const files = await folderContents(folder);
      if (request === revision) show(files);
    } catch {
      if (request === revision) content.replaceChildren(t('libraryUnavailable'));
    }
  }

  async function forget(folder: Folder) {
    try {
      await forgetFolder(folder);
      list = list.filter(f => f !== folder);
      if (active === folder) {
        revision++;
        active = undefined;
        content.replaceChildren();
        tools.replaceChildren();
      }
      redraw();
    } catch { toast(t('libraryUnavailable'), 'error'); }
  }

  function redraw() {
    rows.replaceChildren(...list.map(folder => h('div.recent-item', { class: active === folder ? 'folder-active' : '' },
      h('button.recent-open', { type: 'button', title: folder.name, onclick: () => void read(folder) },
        icon(FolderOpen), h('span.recent-name', {}, folder.name)),
      active === folder ? iconButton(RefreshCw, t('libraryRefresh'), () => void read(folder)) : null,
      iconButton(X, t('libraryForgetFolder'), () => void forget(folder)),
    )));
    if (!list.length) rows.append(h('p.library-empty', {}, t('libraryHint')));
  }

  const add = h('button.btn', { type: 'button', disabled: true, onclick: async () => {
    try {
      const selected = await pickFolder(list);
      if (!selected || !rows.isConnected) return;
      list = mergeFolders(list, selected);
      await read(selected);
    } catch (e) {
      if ((e as Error).name !== 'AbortError') toast(t('libraryUnavailable'), 'error');
    }
  } }, icon(FolderPlus), t('libraryAdd'));
  void folders().then((items) => { list = items; redraw(); })
    .catch(() => { rows.replaceChildren(t('libraryUnavailable')); })
    .finally(() => { add.disabled = false; });
  await dialog({
    title: t('libraryFolders'),
    body: h('div.library.library-directory', {}, add, rows, tools, content),
    onOpen: (box) => { close = () => box.querySelector<HTMLButtonElement>('.modal-header .icon-btn')?.click(); },
    actions: [{ value: true, label: t('close') }],
  });
}
