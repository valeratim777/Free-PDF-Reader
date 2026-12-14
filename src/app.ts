import {
  ChevronsDown,
  Columns2,
  BookText,
  Volume1,
  CircleHelp,
  Clock,
  Combine,
  Download,
  Droplet,
  FilePlus,
  FileText,
  FileImage,
  Globe,
  Hash,
  Images,
  Info,
  Languages,
  LayoutGrid,
  Lock,
  Maximize2,
  Moon,
  MonitorDown,
  Printer,
  RefreshCw,
  RotateCw,
  Save,
  Share2,
  Shrink,
  SunMoon,
  User,
  Volume2,
  X,
  FolderOpen,
  FileStack,
  Bookmark,
  BookOpen,
  Eye,
  Lightbulb,
  ScanLine,
  ScanText,
  Crop,
} from 'lucide';
import { store } from './store';
import { getLang, langSetting, LANGS, setLang, t } from './i18n';
import { installVolumeKeys } from './viewer/readerKeys';
import { autoScroll, readingMode } from './viewer/readingMode';
import { findFields } from './viewer/forms';
import { profileDialog } from './features/profile';
import { Viewer } from './viewer/viewer';
import { installGestures } from './viewer/gestures';
import { Tools, type SnapshotRequest, type Tool } from './annotations/tools';
import { Sidebar } from './ui/sidebar';
import { Search } from './ui/search';
import type { IconNode } from 'lucide';
import { PhoneBar } from './ui/phoneBar';
import { phoneMenuLayout } from './ui/phoneMenu';
import { MOD, PropsBar, TOOL_INFO, TopBar, ToolBar, logo } from './ui/toolbar';
import { helpDialog } from './features/help';
import { isNativeApp, keepScreenOn, listenForSystemFiles, nativePickPdf, nativeReopen, type SystemFiles } from './features/native';
import { hookGlobalErrors, logError } from './features/errorlog';
import { openErrorKey } from './features/incoming';
import { installBackButton, syncBackButton } from './features/back';
import { busy, closeMenu, dialog, dismissTopDialog, downloadBlob, h, icon, keyName, openMenu, pickFiles, promptDialog, toast, type MenuItem } from './ui/dom';
import { closeOrganizer, openOrganizer } from './ui/organizer';
import { addSource, blankPdfBytes, fileBytes, imagesToPdfBytes, insertBytes, NotPdfError, openBytes, pagesOf, registerAsset } from './features/documents';
import { canShareFiles, download, exportPdf, save, share, suggestedName } from './features/save';
import { exportImagesDialog, exportText, exportWord, printDocument, readAloud } from './features/output';
import { aboutDialog, authorDialog, numberingDialog, propertiesDialog, protectDialog, watermarkDialog } from './features/docTools';
import { addImageAt, insertImage, signatureFlow, stampFlow } from './features/insert';
import { clearSession, flushSession, loadSession, markRestored, peekSession, scheduleSessionSave, startSession } from './features/session';
import { libraryPanel } from './ui/libraryPanel';
import { supportsFolders } from './features/library';
import { forgetCurrent, isCollected, listRecent, notePage, recentBytes, rememberOpened, removeRecent, resumeEntry, type RecentFile } from './features/recent';
import { takeSnapshot } from './features/snapshot';
import { compressDialog } from './features/compress';
import { translateDialog, translateSelection } from './features/translate';
import { scanDocument } from './features/scan';
import { ocrDialog } from './features/ocrDialog';
import { rotatePage } from './export/cropMath';
import { cropDialog } from './features/cropPages';
import { bookmarkedPages, isBookmarked, toggleBookmark } from './features/bookmarks';
import { checkForUpdates, canCheckForUpdates } from './features/update';
import { clearPages, pageInfo } from './pages';
import { annBBox, translateAnn } from './geometry';
import { uid, type Annotation, type Asset } from './model';
import { clearText } from './text';
import { clearThumbs } from './ui/thumbs';
import type { PageView } from './viewer/pageView';

type InstallPrompt = Event & { prompt(): Promise<void> };

/** Clipboard format that marks our own copied mark (pasted back only while it is still on the clipboard). */
const MARK_TYPE = 'text/x-pdf-reader-mark';

/** Text of a mark for other programs when it is copied. */
function markText(a: Annotation): string {
  if (a.type === 'text' || a.type === 'note') return a.text;
  if (a.type === 'stamp') return a.label;
  if ((a.type === 'highlight' || a.type === 'underline' || a.type === 'strike') && a.text) return a.text;
  return '';
}

const TOOL_KEYS = new Map<string, Tool>(
  (Object.entries(TOOL_INFO) as [Tool, (typeof TOOL_INFO)[Tool]][]).filter(([, i]) => i.key).map(([tool, i]) => [i.key!, tool]),
);

export class App {
  viewer!: Viewer;
  private syncVolume!: () => void;
  tools!: Tools;
  sidebar!: Sidebar;
  search!: Search;
  topbar!: TopBar;
  toolbar!: ToolBar;
  props!: PropsBar;
  private welcome!: HTMLElement;
  private badge!: HTMLElement;
  private badgeTimer = 0;
  private dropOverlay!: HTMLElement;
  private installPrompt: InstallPrompt | null = null;
  /** The mark copied with Ctrl+C / Ctrl+X (with its picture, so it can be pasted into another document). */
  private clip: { ann: Annotation; asset?: Omit<Asset, 'url'>; token: string; text: string; pastes: number } | null = null;
  private tapHadFocus = false;

  constructor(private root: HTMLElement) {}

  start(): void {
    hookGlobalErrors();
    this.applyTheme();
    const viewerEl = h('div#viewer');
    this.viewer = new Viewer(viewerEl, {
      onRendered: (pv) => this.onPageRendered(pv),
      onLink: (pv, dest) => void this.goToDest(dest, pv.page.src),
    });
    this.tools = new Tools(this.viewer);
    this.sidebar = new Sidebar(this.viewer, this.tools, (dest) => void this.goToDest(dest, store.primary));
    this.search = new Search(this.viewer);
    const actions = {
      open: () => void this.openDialog(),
      save: () => void save(),
      print: () => void printDocument(),
      more: (a: HTMLElement) => this.moreMenu(a),
      search: () => (this.search.isOpen ? this.search.close() : this.search.open()),
      toggleSidebar: () => this.sidebar.toggle(),
      organize: () => this.organize(),
      chooseTool: (tool: Tool) => void this.chooseTool(tool),
      help: () => void helpDialog(),
    };
    this.topbar = new TopBar(this.viewer, actions);
    this.toolbar = new ToolBar(this.tools, actions);
    this.props = new PropsBar(this.tools, actions);
    const phonebar = new PhoneBar(actions);
    this.badge = h('button#pageBadge', { type: 'button', title: t('goToPage'), onclick: () => void this.goToPagePrompt() });
    this.welcome = h('div#welcome');
    const viewerWrap = h('section#viewerWrap', {}, viewerEl, this.search.el, this.badge, this.welcome);
    const backdrop = h('div.side-backdrop', { onclick: () => this.sidebar.toggle(false) });
    this.dropOverlay = h('div#dropOverlay', { 'aria-hidden': 'true' }, h('div.drop-card', {}, icon(FolderOpen, 40), h('span')));
    this.root.append(this.topbar.el, phonebar.el, this.toolbar.el, this.props.el, h('main#main', {}, this.sidebar.el, backdrop, viewerWrap), this.dropOverlay);

    installGestures(this.viewer, {
      isHandTool: () => this.tools.tool === 'hand',
      canTap: (target) => this.canTap(target),
      onTap: (target) => this.onPageTap(target),
    });
    // Whether something was selected or being edited when a tap started (then the tap only deselects).
    viewerEl.addEventListener('pointerdown', () => (this.tapHadFocus = !!this.tools.selected || this.tools.isEditing()), true);
    viewerEl.addEventListener('bookmarks', () => this.markBookmarks());
    this.applyViewPrefs();
    this.syncVolume = installVolumeKeys(this.viewer, () => this.pref('pr.volume', false));
    this.tools.setTool('select');
    this.tools.addEventListener('selfind', (e) => this.search.findText((e as CustomEvent<string>).detail));
    this.tools.addEventListener('seltranslate', (e) => void translateSelection((e as CustomEvent<string>).detail));
    this.tools.addEventListener('snapshot', (e) => {
      const { pageId, rect } = (e as CustomEvent<SnapshotRequest>).detail;
      this.tools.setTool('select');
      void takeSnapshot(pageId, rect);
    });
    setTimeout(() => void checkForUpdates(), 4000);
    this.wireStore();
    this.wireViewer();
    this.wireKeyboard();
    this.wireClipboard();
    this.wireDragDrop();
    this.wireLifecycle();
    void installBackButton(() => this.handleBack(), () => store.isOpen).catch((e) => console.warn('back button', e));
    void this.renderWelcome();
    this.topbar.update();
    void this.handleLaunch();
    let auto = false;
    try {
      auto = sessionStorage.getItem('pr.autorestore') === '1';
      sessionStorage.removeItem('pr.autorestore');
    } catch {
      /* ignore */
    }
    if (auto) void this.restore();
  }

  // ---------------- wiring ----------------

  private wireStore(): void {
    let wasOpen = false;
    store.onChange((d) => {
      document.body.classList.toggle('has-doc', store.isOpen);
      if (store.isOpen !== wasOpen) {
        wasOpen = store.isOpen;
        syncBackButton();
        keepScreenOn(wasOpen && this.keepAwake());
        if (!wasOpen) this.setImmersive(false);
      }
      if (d.kind === 'all' || d.kind === 'pages') {
        this.viewer.rebuild();
        this.search.invalidate();
        this.sidebar.render();
        this.markBookmarks();
      } else if (d.kind === 'anns') {
        this.viewer.redrawOverlays(d.pageIds);
        if (!this.tools.isEditing()) this.sidebar.annotationsChanged();
      } else if (d.kind === 'form') {
        for (const v of this.viewer.order) v.syncForms();
      } else if (d.kind === 'doc') {
        this.viewer.redrawOverlays();
      }
      if (d.fromHistory) for (const v of this.viewer.order) v.syncForms();
      this.tools.refreshSelection();
      this.topbar.update();
      if (store.isOpen) scheduleSessionSave();
      if (!store.isOpen) void this.renderWelcome();
    });
  }

  private wireViewer(): void {
    this.viewer.addEventListener('pagechange', () => {
      if (!store.isOpen) return;
      notePage(this.viewer.current);
      this.badge.textContent = `${this.viewer.current + 1} ${t('pageOf')} ${store.state.pages.length}`;
      this.badge.classList.add('show');
      clearTimeout(this.badgeTimer);
      this.badgeTimer = window.setTimeout(() => this.badge.classList.remove('show'), 1200);
    });
  }

  private onPageRendered(pv: PageView): void {
    this.search.paint(pv);
  }

  private wireKeyboard(): void {
    document.addEventListener('keydown', (e) => {
      if (document.querySelector('.modal-backdrop, #organizer')) return;
      const target = e.target as HTMLElement;
      const typing = target.matches('input, textarea, select, [contenteditable]');
      const mod = e.ctrlKey || e.metaKey;
      // Works with any keyboard layout (Ctrl+S is Ctrl+"ы" on a Russian one).
      const k = keyName(e);
      if (mod && k === 'k' && !e.altKey) {
        e.preventDefault();
        this.moreMenu(document.getElementById('moreActions')!, 'focus');
      } else if (mod && k === 'o') {
        e.preventDefault();
        void this.openDialog();
      } else if (mod && k === 's') {
        e.preventDefault();
        void save(e.shiftKey);
      } else if (mod && k === 'p') {
        e.preventDefault();
        void printDocument();
      } else if (mod && k === 'f') {
        if (!store.isOpen) return;
        e.preventDefault();
        this.search.open();
      } else if (typing) {
        return;
      } else if (!mod && !e.altKey && (e.key === '?' || e.key === 'F1')) {
        e.preventDefault();
        void helpDialog();
      } else if (!mod && !e.altKey && store.isOpen && /^[a-z]$/.test(k) && TOOL_KEYS.has(k.toUpperCase())) {
        e.preventDefault();
        void this.chooseTool(TOOL_KEYS.get(k.toUpperCase())!);
      } else if (mod && k === 'z') {
        e.preventDefault();
        if (e.shiftKey) store.redo();
        else store.undo();
      } else if (mod && k === 'y') {
        e.preventDefault();
        store.redo();
      } else if (mod && (k === '=' || k === '+')) {
        e.preventDefault();
        this.viewer.zoomBy(1.2);
      } else if (mod && k === '-') {
        e.preventDefault();
        this.viewer.zoomBy(1 / 1.2);
      } else if (mod && k === '0') {
        e.preventDefault();
        this.viewer.setMode('auto');
      } else if (mod && k === 'd' && this.tools.selected) {
        e.preventDefault();
        this.tools.duplicateSelected();
      } else if ((k === 'delete' || k === 'backspace') && this.tools.selected) {
        e.preventDefault();
        this.tools.deleteSelected();
      } else if (k === 'escape') {
        if (document.body.classList.contains('presenting')) this.togglePresentation(false);
        else if (document.body.classList.contains('immersive')) this.setImmersive(false);
        else if (this.tools.selected) this.tools.select(null);
        else if (this.tools.tool !== 'select') this.tools.setTool('select');
      } else if (this.tools.selected && k.startsWith('arrow')) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        this.tools.nudge(k === 'arrowleft' ? -step : k === 'arrowright' ? step : 0, k === 'arrowup' ? -step : k === 'arrowdown' ? step : 0);
      } else if (store.isOpen && this.viewer.paged && !this.tools.selected && ['pagedown', 'pageup', 'arrowright', 'arrowleft'].includes(k)) {
        e.preventDefault();
        this.viewer.turn(k === 'pagedown' || k === 'arrowright' ? 1 : -1);
      } else if (store.isOpen && (k === 'pagedown' || (k === ' ' && !e.shiftKey && document.body.classList.contains('presenting')))) {
        if (document.body.classList.contains('presenting')) {
          e.preventDefault();
          this.viewer.scrollToPage(this.viewer.current + 1);
        }
      } else if (store.isOpen && k === 'pageup' && document.body.classList.contains('presenting')) {
        e.preventDefault();
        this.viewer.scrollToPage(this.viewer.current - 1);
      } else if (store.isOpen && document.body.classList.contains('presenting') && (k === 'arrowright' || k === 'arrowdown')) {
        e.preventDefault();
        this.viewer.scrollToPage(this.viewer.current + 1);
      } else if (store.isOpen && document.body.classList.contains('presenting') && (k === 'arrowleft' || k === 'arrowup')) {
        e.preventDefault();
        this.viewer.scrollToPage(this.viewer.current - 1);
      } else if (k === 'home' && store.isOpen) {
        e.preventDefault();
        this.viewer.scrollToPage(0);
      } else if (k === 'end' && store.isOpen) {
        e.preventDefault();
        this.viewer.scrollToPage(store.state.pages.length - 1);
      }
    });
  }

  /**
   * Ctrl+C / Ctrl+X copy or cut the selected mark (selected text is copied by the
   * browser as usual); Ctrl+V pastes it onto the current page, or puts a picture
   * from the clipboard there.
   */
  private wireClipboard(): void {
    const skip = (e: Event) => {
      if (!store.isOpen || document.querySelector('.modal-backdrop, #organizer')) return true;
      const target = e.target as HTMLElement | null;
      return !!target?.closest?.('input, textarea, select, [contenteditable]');
    };
    const selectedText = () => {
      const s = window.getSelection();
      return !!s && !s.isCollapsed && !!s.toString().trim();
    };
    const copy = (e: ClipboardEvent, cut: boolean) => {
      if (skip(e) || selectedText()) return;
      const a = this.tools.selected ? store.ann(this.tools.selected) : null;
      if (!a || !e.clipboardData) return;
      e.preventDefault();
      const found = 'assetId' in a ? store.assets.get(a.assetId) : undefined;
      const asset = found ? { id: found.id, mime: found.mime, bytes: found.bytes, width: found.width, height: found.height } : undefined;
      const token = uid('clip');
      const text = markText(a);
      this.clip = { ann: structuredClone(a), asset, token, text, pastes: 0 };
      e.clipboardData.setData('text/plain', text);
      e.clipboardData.setData(MARK_TYPE, token);
      if (cut) this.tools.deleteSelected();
    };
    document.addEventListener('copy', (e) => copy(e, false));
    document.addEventListener('cut', (e) => copy(e, true));
    document.addEventListener('paste', (e) => {
      if (skip(e) || !e.clipboardData) return;
      const dt = e.clipboardData;
      const c = this.clip;
      // Our mark, if nothing else has been copied since (browsers without custom formats compare the text).
      const ours = !!c && (dt.types.includes(MARK_TYPE) ? dt.getData(MARK_TYPE) === c.token : !!c.text && dt.getData('text/plain') === c.text);
      if (ours) {
        e.preventDefault();
        this.pasteMark();
        return;
      }
      const image = Array.from(dt.files).find((f) => f.type.startsWith('image/'));
      const pv = this.viewer.views.get(store.state.pages[this.viewer.current]?.id ?? '');
      if (!image || !pv) return;
      e.preventDefault();
      // In the middle of the part of the page that is on screen.
      const r = pv.div.getBoundingClientRect();
      const s = this.viewer.scroller.getBoundingClientRect();
      const [left, right] = [Math.max(r.left, s.left), Math.min(r.right, s.right)];
      const [top, bottom] = [Math.max(r.top, s.top), Math.min(r.bottom, s.bottom)];
      const x = right > left ? (left + right) / 2 : (r.left + r.right) / 2;
      const y = bottom > top ? (top + bottom) / 2 : (r.top + r.bottom) / 2;
      void addImageAt(this.tools, pv, pv.toUser(x, y), image).catch((err) => toast(String((err as Error).message), 'error'));
    });
  }

  /** Pastes the copied mark onto the current page: shifted a little on its own page, kept inside the page. */
  private pasteMark(): void {
    const c = this.clip;
    const page = store.state.pages[this.viewer.current];
    if (!c || !page) return;
    if (c.asset && !store.assets.has(c.asset.id)) registerAsset(c.asset, c.asset.id);
    let a: Annotation = { ...structuredClone(c.ann), id: uid('a'), pageId: page.id, created: Date.now() };
    if (page.id === c.ann.pageId) {
      c.pastes++;
      a = translateAnn(a, 12 * c.pastes, -12 * c.pastes);
    }
    const v = pageInfo(page).view;
    const [x1, x2] = [Math.min(v[0], v[2]), Math.max(v[0], v[2])];
    const [y1, y2] = [Math.min(v[1], v[3]), Math.max(v[1], v[3])];
    const bb = annBBox(a);
    let dx = bb.x2 > x2 ? x2 - bb.x2 : 0;
    if (bb.x1 + dx < x1) dx = x1 - bb.x1;
    let dy = bb.y2 > y2 ? y2 - bb.y2 : 0;
    if (bb.y1 + dy < y1) dy = y1 - bb.y1;
    if (dx || dy) a = translateAnn(a, dx, dy);
    store.addAnn(a);
    this.tools.setTool('select');
    this.tools.select(a.id);
  }

  private wireDragDrop(): void {
    let depth = 0;
    window.addEventListener('dragenter', (e) => {
      if (!e.dataTransfer?.types.includes('Files')) return;
      depth++;
      document.body.classList.add('dragging');
      this.dropOverlay.querySelector('span')!.textContent = store.isOpen ? t('dropToOpenOrInsert') : t('dropToOpen');
    });
    window.addEventListener('dragleave', () => {
      depth = Math.max(0, depth - 1);
      if (!depth) document.body.classList.remove('dragging');
    });
    window.addEventListener('dragover', (e) => {
      if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
    });
    window.addEventListener('drop', (e) => {
      depth = 0;
      document.body.classList.remove('dragging');
      const files = Array.from(e.dataTransfer?.files ?? []);
      if (!files.length) return;
      e.preventDefault();
      void this.handleFiles(files);
    });
  }

  private wireLifecycle(): void {
    window.addEventListener('beforeunload', (e) => {
      if (store.isOpen && store.dirty) {
        e.preventDefault();
        e.returnValue = '';
      }
    });
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      this.installPrompt = e as InstallPrompt;
      void this.renderWelcome();
    });
    window.addEventListener('appinstalled', () => {
      this.installPrompt = null;
      toast(t('installed'), 'success');
    });
    document.addEventListener('fullscreenchange', () => {
      if (!document.fullscreenElement) this.togglePresentation(false);
    });
  }

  /** Files passed by the OS ("Open with…") or shared from another app. */
  private async handleLaunch(): Promise<void> {
    // A second OS open must not race a password prompt or the URI of the first file.
    let pending = Promise.resolve();
    const enqueue = (run: () => Promise<void>) => {
      pending = pending.then(run).catch((e) => this.reportOpenError(e));
      return pending;
    };
    void listenForSystemFiles((r) => enqueue(() => this.receiveSystemFiles(r))).catch((e) => console.warn('system files', e));
    const lq = (window as unknown as { launchQueue?: { setConsumer(cb: (p: { files: FileSystemFileHandle[] }) => void): void } }).launchQueue;
    lq?.setConsumer((params) => enqueue(async () => {
      if (!params.files?.length || !(await this.confirmDiscard())) return;
      const handle = params.files[0];
      await this.openFile(await handle.getFile(), handle);
    }));
    const url = new URL(location.href);
    if (url.searchParams.has('shared')) {
      history.replaceState(null, '', url.pathname);
      try {
        const cache = await caches.open('pr-share');
        const res = await cache.match('shared-file');
        if (res) {
          const blob = await res.blob();
          const name = decodeURIComponent(res.headers.get('X-File-Name') || 'shared.pdf');
          await cache.delete('shared-file');
          await this.handleFiles([new File([blob], name, { type: blob.type })]);
        }
      } catch (e) {
        console.warn(e);
      }
    }
  }

  // ---------------- files ----------------

  private openingOnAndroid = false;

  async openDialog(): Promise<void> {
    if (isNativeApp()) {
      // Capacitor can track only one outstanding activity result per plugin.
      if (this.openingOnAndroid) return;
      this.openingOnAndroid = true;
      try {
        if (!(await this.confirmDiscard())) return;
        const r = await nativePickPdf();
        if (r) await this.openFile(r.file, null, r.doc, r.doc.uri);
        return;
      } catch (e) {
        logError('picker', e);
        const { code, message } = (e ?? {}) as { code?: string; message?: string };
        if (code !== 'UNAVAILABLE' && code !== 'UNIMPLEMENTED') {
          toast(t(openErrorKey(code), { msg: message || String(e) }), 'error', 8000);
          return;
        }
        // A fresh user gesture is required for a WebView file input. Never
        // open a second picker on cancellation or after a document read error.
        const retry = await dialog<boolean>({
          title: t('openPdf'),
          body: t('pickerFallback'),
          actions: [
            { label: t('cancel'), value: false },
            { label: t('openPdf'), value: true, primary: true },
          ],
        });
        if (!retry) return;
      } finally {
        this.openingOnAndroid = false;
      }
      const selected = await pickFiles('application/pdf', false);
      if (selected[0]) await this.openFile(selected[0]);
      return;
    }
    if (!(await this.confirmDiscard())) return;
    const picker = (window as unknown as { showOpenFilePicker?: (o: unknown) => Promise<FileSystemFileHandle[]> }).showOpenFilePicker;
    if (picker) {
      let handle: FileSystemFileHandle | undefined;
      try {
        [handle] = await picker({ types: [{ description: 'PDF', accept: { 'application/pdf': ['.pdf'] } }], multiple: false });
      } catch (e) {
        // Cancelled by the user; anything else (e.g. not allowed in an embedded page) falls back to the classic picker.
        if ((e as Error).name === 'AbortError') return;
      }
      if (handle) {
        await this.openFile(await handle.getFile(), handle);
        return;
      }
    }
    const files = await pickFiles('application/pdf,.pdf', false);
    if (files[0]) await this.openFile(files[0]);
  }

  /** Before the open document goes away: "Save changes?" — true to go on, false to stay. */
  private async confirmDiscard(): Promise<boolean> {
    if (!store.isOpen || !store.dirty) return true;
    const r = await dialog<'save' | 'discard' | 'cancel'>({
      title: t('saveChangesTitle'),
      body: h('p', {}, t('saveChangesAsk', { name: store.fileName || t('untitled') })),
      actions: [
        { label: t('dontSave'), value: 'discard', danger: true },
        { label: t('cancel'), value: 'cancel' },
        { label: t('save'), value: 'save', primary: true },
      ],
      dismissValue: 'cancel',
    });
    if (r === 'save') return save();
    return r === 'discard';
  }

  /** Files from another app ("Open with", "Share") or from the desktop shell. */
  private async receiveSystemFiles(r: SystemFiles): Promise<void> {
    if (r.error) {
      logError('incoming', r.error);
      toast(t(openErrorKey(r.code), { msg: r.error }), 'error', 8000);
    }
    if (!r.files.length) {
      if (!r.error) toast(t('errorOpen', { msg: t('notPdf') }), 'error', 6000);
      return;
    }
    // On the phone the file simply opens (after "save changes?"); the desktop asks open or insert.
    if (isNativeApp()) {
      if (!(await this.confirmDiscard())) return;
      dismissTopDialog();
      closeOrganizer();
      const [only] = r.files;
      if (r.files.length === 1 && (only.type === 'application/pdf' || /\.pdf$/i.test(only.name) || !only.type.startsWith('image/'))) {
        await this.openFile(only, null, r.doc, r.doc?.uri);
      } else await this.handleFiles(r.files, false);
      return;
    }
    await this.handleFiles(r.files);
  }

  async openFile(file: File, handle: FileSystemFileHandle | null = null, doc: { uri: string; writable: boolean } | null = null, uri?: string): Promise<void> {
    busy(true);
    try {
      if (file.size > 150 * 1024 * 1024) toast(t('fileTooLarge'));
      const bytes = await fileBytes(file);
      const ok = await openBytes(bytes, file.name, handle);
      if (ok) {
        store.nativeDoc = doc;
        this.afterOpen();
        await startSession();
        this.resumeAt(await rememberOpened(bytes, file.name, uri ?? doc?.uri));
      }
    } catch (e) {
      this.reportOpenError(e);
    } finally {
      busy(false);
    }
  }

  private reportOpenError(e: unknown): void {
    console.error(e);
    logError('open', e);
    const msg = e instanceof NotPdfError ? (e as Error).message : t('errorOpen', { msg: (e as Error)?.message ?? String(e) });
    toast(msg, 'error', 6000);
  }

  /** Continues where the reader stopped last time with this file. */
  private resumeAt(page: number): void {
    if (page <= 0 || page >= store.state.pages.length) return;
    this.viewer.scrollToPage(page);
    toast(t('resumedAt', { n: page + 1 }));
  }

  private afterOpen(): void {
    // scrollToPage(0) below fires a pagechange before the new entry is attached.
    forgetCurrent();
    this.sidebar.resetOutline();
    this.tools.setTool('select');
    this.viewer.current = 0;
    this.viewer.setMode(this.viewer.paged ? 'page' : 'auto');
    this.viewer.scrollToPage(0);
    let wantSidebar = false;
    try {
      wantSidebar = localStorage.getItem('pr.sidebar') === '1';
    } catch {
      /* ignore */
    }
    if (window.innerWidth > 760 && wantSidebar) this.sidebar.toggle(true);
    this.topbar.update();
    this.firstRunTip();
  }

  /** One-time pointer to the tools and the help, shown with the first document. */
  private firstRunTip(): void {
    try {
      if (localStorage.getItem('pr.tipShown')) return;
      localStorage.setItem('pr.tipShown', '1');
    } catch {
      return;
    }
    setTimeout(() => toast(window.innerWidth <= 760 ? t('firstTipMobile') : t('firstTip'), 'info', 4500), 800);
  }

  /** Dropped/shared files: PDFs open (or get inserted), images become pages. */
  async handleFiles(files: File[], ask = true): Promise<void> {
    const pdfs = files.filter((f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
    const images = files.filter((f) => f.type.startsWith('image/'));
    if (!pdfs.length && !images.length) {
      toast(t('notPdf'), 'error');
      return;
    }
    let insert = false;
    if (store.isOpen && ask) {
      const r = await dialog<string>({
        title: t('appName'),
        body: h('p', {}, files.map((f) => f.name).join(', ')),
        actions: [
          { label: t('cancel'), value: 'cancel' },
          { label: t('insertFile'), value: 'insert' },
          { label: t('open'), value: 'open', primary: true },
        ],
        dismissValue: 'cancel',
      });
      if (r === 'cancel') return;
      insert = r === 'insert';
      if (!insert && !(await this.confirmDiscard())) return;
    }
    busy(true);
    try {
      if (insert) {
        for (const f of pdfs) await insertBytes(await fileBytes(f), f.name);
        if (images.length) await insertBytes(await imagesToPdfBytes(images), 'images.pdf');
        return;
      }
      const [first, ...rest] = pdfs;
      let single: Uint8Array | null = null;
      if (first) {
        const bytes = await fileBytes(first);
        const ok = await openBytes(bytes, first.name);
        if (!ok) return;
        for (const f of rest) await this.appendQuiet(await fileBytes(f), f.name);
        if (images.length) await this.appendQuiet(await imagesToPdfBytes(images), 'images.pdf');
        if (!rest.length && !images.length) single = bytes;
      } else {
        const ok = await openBytes(await imagesToPdfBytes(images), images.length === 1 ? images[0].name.replace(/\.[^.]+$/, '.pdf') : 'images.pdf');
        if (!ok) return;
        store.dirty = true;
      }
      this.afterOpen();
      await startSession();
      if (single) this.resumeAt(await rememberOpened(single, first.name));
      else forgetCurrent();
    } catch (e) {
      this.reportOpenError(e);
    } finally {
      busy(false);
    }
  }

  /** Appends pages while building a new document (not recorded in history). */
  private async appendQuiet(bytes: Uint8Array, name: string): Promise<void> {
    const src = await addSource(bytes, name);
    if (!src) return;
    store.state.pages.push(...pagesOf(src));
    store.dirty = true;
    store.emit({ kind: 'pages' });
  }

  async newBlank(): Promise<void> {
    if (!(await this.confirmDiscard())) return;
    busy(true);
    try {
      if (await openBytes(await blankPdfBytes(), t('untitled'))) {
        forgetCurrent();
        store.dirty = true;
        this.afterOpen();
        await startSession();
      }
    } finally {
      busy(false);
    }
  }

  async imagesToPdf(): Promise<void> {
    const files = await pickFiles('image/*', true);
    if (files.length) await this.handleFiles(files);
  }

  async mergePdfs(): Promise<void> {
    const files = await pickFiles('application/pdf,.pdf', true);
    if (files.length) await this.handleFiles(files);
  }

  async restore(): Promise<void> {
    busy(true);
    try {
      const s = await loadSession();
      if (!s || !s.sources.length) {
        await clearSession();
        void this.renderWelcome();
        return;
      }
      store.reset();
      clearPages();
      clearText();
      clearThumbs();
      for (const src of s.sources) {
        const r = await addSource(src.bytes, src.name, src.id);
        if (!r) {
          store.reset();
          return;
        }
      }
      for (const a of s.assets) registerAsset(a, a.id);
      store.primary = s.primary;
      store.fileName = s.fileName;
      store.state = s.state;
      store.dirty = true;
      markRestored(
        s.sources.map((x) => x.id),
        s.assets.map((x) => x.id),
      );
      store.emit({ kind: 'all' });
      this.afterOpen();
      await resumeEntry(s.fileName);
    } catch (e) {
      this.reportOpenError(e);
    } finally {
      busy(false);
    }
  }

  async openRecent(r: RecentFile): Promise<void> {
    if (!(await this.confirmDiscard())) return;
    let bytes = await recentBytes(r.id);
    let doc: { uri: string; writable: boolean } | null = null;
    busy(true);
    try {
      if (!bytes && r.uri && isNativeApp()) {
        // Too big to keep a copy: read the original again (works while the system still allows it).
        try {
          const again = await nativeReopen(r.uri);
          bytes = new Uint8Array(await again.file.arrayBuffer());
          doc = again.doc;
        } catch (e) {
          logError('recent', e);
          const code = (e as { code?: string })?.code;
          if (!isCollected(r)) await removeRecent(r.id);
          toast(t(code === 'denied' ? 'openDenied' : 'openMissing', { msg: String((e as Error)?.message ?? e) }), 'error', 6000);
          void this.renderWelcome();
          return;
        }
      }
      if (!bytes) {
        if (!isCollected(r)) await removeRecent(r.id);
        toast(t('recentMissing'), 'error');
        void this.renderWelcome();
        return;
      }
      if (await openBytes(bytes, r.name)) {
        store.nativeDoc = doc;
        this.afterOpen();
        await startSession();
        this.resumeAt(await rememberOpened(bytes, r.name, r.uri, r.id));
      }
    } catch (e) {
      this.reportOpenError(e);
    } finally {
      busy(false);
    }
  }

  private recentList(list: RecentFile[], close?: () => void): HTMLElement {
    return libraryPanel(list, (r) => {
      close?.();
      void this.openRecent(r);
    }, async ({ file, handle, doc }) => {
      close?.();
      if (await this.confirmDiscard()) await this.openFile(file, handle, doc);
    }, () => {
      close?.();
      void this.renderWelcome();
    });
  }

  private async recentDialog(): Promise<void> {
    const list = await listRecent();
    if (!list.length && !supportsFolders()) {
      toast(t('recentEmpty'));
      return;
    }
    let close: () => void;
    await dialog<boolean>({
      title: t('recentFiles'),
      body: this.recentList(list, () => close()),
      onOpen: (box) => (close = () => box.querySelector<HTMLButtonElement>('.modal-header .icon-btn')?.click()),
      actions: [{ label: t('close'), value: true }],
    });
    if (!store.isOpen) await this.renderWelcome();
  }

  /**
   * The phone's Back button: closes what is on top (dialog, menu, organizer, panel,
   * tool), then the document — asking whether to save — and returns to the start
   * screen. False when there is nothing left to close.
   */
  async handleBack(): Promise<boolean> {
    if (document.getElementById('busy')) return true;
    if (dismissTopDialog() || closeMenu() || closeOrganizer()) return true;
    if (!store.isOpen) return false;
    const sel = window.getSelection();
    if (this.tools.isEditing()) this.tools.finishEditing();
    else if (this.tools.selected) this.tools.select(null);
    else if (this.tools.tool !== 'select' && !document.body.classList.contains('presenting')) this.tools.setTool('select');
    else if (sel && !sel.isCollapsed && sel.toString().trim()) sel.removeAllRanges();
    else if (this.search.isOpen) this.search.close();
    else if (this.sidebar.isOpen && window.innerWidth <= 760) this.sidebar.toggle(false);
    else if (document.body.classList.contains('presenting')) this.togglePresentation(false);
    else if (document.body.classList.contains('immersive')) this.setImmersive(false);
    else await this.closeDocument();
    return true;
  }

  async closeDocument(): Promise<void> {
    if (!(await this.confirmDiscard())) return;
    this.search.close();
    this.tools.setTool('select');
    forgetCurrent();
    store.reset();
    clearPages();
    clearText();
    clearThumbs();
    await clearSession();
    this.sidebar.toggle(false);
    void this.renderWelcome();
  }

  // ---------------- navigation ----------------

  private async goToPagePrompt(): Promise<void> {
    if (!store.isOpen) return;
    const v = await promptDialog(t('goToPage'), `${t('page')} (1–${store.state.pages.length})`, String(this.viewer.current + 1), 'number', t('goAction'));
    const n = v ? parseInt(v, 10) : NaN;
    if (Number.isFinite(n)) this.viewer.scrollToPage(n - 1);
  }

  async goToDest(dest: unknown, srcId: string | null): Promise<void> {
    if (!srcId) return;
    const src = store.sources.get(srcId);
    if (!src) return;
    try {
      let explicit = dest;
      if (typeof dest === 'string') explicit = await src.pdf.getDestination(dest);
      if (!Array.isArray(explicit)) return;
      const ref = explicit[0];
      const index = typeof ref === 'number' ? ref : await src.pdf.getPageIndex(ref);
      const i = store.state.pages.findIndex((p) => p.src === srcId && p.index === index);
      if (i < 0) return;
      const kind = (explicit[1] as { name?: string })?.name;
      const y = kind === 'XYZ' ? (explicit[3] as number | null) : kind === 'FitH' || kind === 'FitBH' ? (explicit[2] as number | null) : null;
      this.viewer.scrollToPage(i, typeof y === 'number' ? { userY: y } : {});
    } catch (e) {
      console.warn('bad destination', e);
    }
  }

  // ---------------- tools ----------------

  async chooseTool(tool: Tool): Promise<void> {
    if (!store.isOpen) return;
    if (tool === this.tools.tool && tool !== 'select' && !['image', 'signature', 'stamp'].includes(tool)) {
      this.tools.setTool('select');
      return;
    }
    this.tools.setTool(tool);
    if (tool === 'image') await insertImage(this.tools);
    else if (tool === 'signature') await signatureFlow(this.tools);
    else if (tool === 'stamp') await stampFlow(this.tools);
  }

  organize(): void {
    if (!store.isOpen) return;
    this.tools.setTool('select');
    openOrganizer((i) => {
      this.viewer.rebuild();
      this.viewer.scrollToPage(i);
    }, this.viewer.current);
  }

  togglePresentation(on = !document.body.classList.contains('presenting')): void {
    if (document.body.classList.contains('presenting') === on) return;
    document.body.classList.toggle('presenting', on);
    if (on) {
      this.setImmersive(false);
      this.tools.setTool('hand');
      document.documentElement.requestFullscreen?.().catch(() => {});
      this.viewer.setMode('page');
    } else {
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      this.tools.setTool('select');
      this.viewer.setMode('auto');
    }
  }

  // ---------------- reading ----------------

  private pref(key: string, fallback: boolean): boolean {
    try {
      const v = localStorage.getItem(key);
      return v === null ? fallback : v === '1';
    } catch {
      return fallback;
    }
  }

  private setPref(key: string, on: boolean): void {
    try {
      localStorage.setItem(key, on ? '1' : '0');
    } catch {
      /* ignore */
    }
  }

  /** Night mode, eye comfort and page-by-page reading are remembered between visits. */
  private applyViewPrefs(): void {
    document.body.classList.toggle('night', this.pref('pr.night', false));
    document.body.classList.toggle('eyecare', this.pref('pr.eyecare', false));
    this.viewer.setPaged(this.pref('pr.paged', false));
  }

  /** Keep the screen on while a document is open (on by default on phones and tablets). */
  keepAwake(): boolean {
    return this.pref('pr.keepAwake', isNativeApp() || matchMedia('(pointer: coarse)').matches);
  }

  private toggleKeepAwake(): void {
    const on = !this.keepAwake();
    this.setPref('pr.keepAwake', on);
    keepScreenOn(on && store.isOpen);
    toast(on ? t('keepAwakeOn') : t('keepAwakeOff'));
  }

  private togglePaged(): void {
    const on = !this.viewer.paged;
    this.setPref('pr.paged', on);
    this.viewer.setPaged(on);
    if (on && matchMedia('(pointer: coarse)').matches) toast(t('pagedHint'), 'info', 4500);
  }

  private toggleEyecare(): void {
    const on = !document.body.classList.contains('eyecare');
    document.body.classList.toggle('eyecare', on);
    this.setPref('pr.eyecare', on);
    if (on) {
      document.body.classList.remove('night');
      this.setPref('pr.night', false);
    }
  }

  /** Full-screen reading: the bars hide, a tap on the page brings them back. */
  setImmersive(on: boolean): void {
    if (document.body.classList.contains('immersive') === on) return;
    document.body.classList.toggle('immersive', on);
    if (on && !this.pref('pr.immersiveTip', false)) {
      this.setPref('pr.immersiveTip', true);
      toast(t('immersiveHint'), 'info', 4000);
    }
  }

  /** One-finger taps and swipes on a page are for reading only with the Select and Hand tools. */
  private canTap(target: EventTarget | null): boolean {
    if (!store.isOpen || (this.tools.tool !== 'select' && this.tools.tool !== 'hand')) return false;
    const el = target as Element | null;
    return !el?.closest?.('.sel-box, .sel-handle, .sel-actions, .text-editor, .note-editor, .formLayer input, .formLayer select, .formLayer textarea, .formLayer a, a, #searchbar, #pageBadge');
  }

  /** A tap on an empty spot of a page shows or hides the bars (phones). */
  private onPageTap(target: EventTarget | null): void {
    if (this.tapHadFocus || this.tools.selected || this.tools.isEditing() || document.querySelector('.modal-backdrop, .menu, #organizer')) return;
    if (!(target as Element | null)?.closest?.('.page')) return;
    if (window.getSelection()?.toString()) return;
    if (document.body.classList.contains('presenting')) this.togglePresentation(false);
    else this.setImmersive(!document.body.classList.contains('immersive'));
  }

  /** Bookmark ribbons on the pages the reader marked. */
  private markBookmarks(): void {
    const marked = new Set(bookmarkedPages());
    this.viewer.order.forEach((v, i) => v.div.classList.toggle('bookmarked', marked.has(i)));
  }

  private toggleBookmarkHere(): void {
    const on = toggleBookmark(this.viewer.current);
    if (on === null) {
      toast(t('bookmarkOtherFile'), 'error');
      return;
    }
    this.markBookmarks();
    toast(on ? t('bookmarkAdded', { n: this.viewer.current + 1 }) : t('bookmarkRemoved'), 'success');
    if (this.sidebar.isOpen) this.sidebar.render();
  }

  /** Photos of paper pages → a new PDF. */
  async scan(fromPictures = false): Promise<void> {
    if (!(await this.confirmDiscard())) return;
    let scan: Awaited<ReturnType<typeof scanDocument>>;
    try {
      scan = await scanDocument(fromPictures);
    } catch (e) {
      this.reportOpenError(e);
      return;
    }
    if (!scan) return;
    let opened = false;
    busy(true);
    try {
      const d = new Date();
      const name = `${t('scanFileName')} ${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.pdf`;
      if (await openBytes(scan.bytes, name)) {
        forgetCurrent();
        store.dirty = true;
        store.emit({ kind: 'doc' });
        this.afterOpen();
        await startSession();
        opened = true;
      }
    } catch (e) {
      this.reportOpenError(e);
    } finally {
      busy(false);
    }
    if (opened && scan.recognize) await ocrDialog(0, true);
  }

  // ---------------- menus ----------------

  private moreMenu(anchor: HTMLElement, search: 'optional' | 'focus' = 'optional'): void {
    const open = store.isOpen;
    const native = isNativeApp();
    const hasPicker = 'showSaveFilePicker' in window || native;
    const theme = this.theme();
    const items: MenuItem[] = [
      { id: 'open', section: t('secFile'), label: t('openPdf'), icon: FolderOpen, hint: `${MOD}O`, action: () => void this.openDialog() },
    ];
    if (open) {
      items.push(
        { label: t('save'), icon: Save, hint: `${MOD}S`, action: () => void save() },
        ...(hasPicker ? [{ id: 'saveAs', label: t('saveAs'), icon: Save, hint: `${MOD}Shift+S`, action: () => void save(true) }] : []),
        ...(native ? [] : [{ label: t('download'), icon: Download, action: () => void download() }]),
        ...(canShareFiles() ? [{ id: 'share', label: t('share'), icon: Share2, action: () => void share() }] : []),
        { label: t('print'), icon: Printer, hint: `${MOD}P`, action: () => void printDocument() },
      );
    }
    items.push(
      { label: t('recentFiles'), icon: Clock, action: () => void this.recentDialog() },
      { label: t('scanDoc'), icon: ScanLine, action: () => void this.scan() },
      { label: t('createBlank'), icon: FilePlus, action: () => void this.newBlank() },
      { label: t('imagesToPdf'), icon: Images, action: () => void this.imagesToPdf() },
      { label: t('mergePdfs'), keywords: 'соединить объединение combine', icon: Combine, action: () => void this.mergePdfs() },
    );
    if (open) {
      items.push(
        { label: t('closeDoc'), icon: X, action: () => void this.closeDocument() },
        { section: t('secDocument'), label: t('translate'), icon: Languages, action: () => void translateDialog(this.viewer.current) },
        { label: t('organize'), keywords: 'удалить разделить поворот split rotate delete', icon: LayoutGrid, action: () => this.organize() },
        {
          label: t('rotatePage'),
          icon: RotateCw,
          action: () => {
            const i = this.viewer.current;
            const p = store.state.pages[i];
            if (p) store.commit('pages', (s) => (s.pages[i] = rotatePage(p, 90)));
          },
        },
        {
          label: isBookmarked(this.viewer.current) ? t('bookmarkRemove') : t('bookmarkAdd'),
          icon: Bookmark,
          checked: isBookmarked(this.viewer.current),
          action: () => this.toggleBookmarkHere(),
        },
        ...(bookmarkedPages().length ? [{ label: t('myBookmarks'), icon: Bookmark, action: () => this.sidebar.showBookmarks() }] : []),
        { label: t('insertFile'), icon: FileStack, action: () => void this.insertFromFile() },
        { label: t('properties'), icon: Info, action: () => void propertiesDialog(this.viewer.current) },
        { label: t('protect'), keywords: 'защита пароль шифрование encrypt password', icon: Lock, action: () => void protectDialog(), checked: !!store.protection },
        { label: t('watermark'), icon: Droplet, action: () => void watermarkDialog(), checked: !!store.state.watermark },
        { label: t('pageNumbers'), icon: Hash, action: () => void numberingDialog(), checked: !!store.state.numbering },
        { label: t('compressTitle'), keywords: 'сжать уменьшить размер shrink reduce', icon: Shrink, action: () => void compressDialog() },
        { label: t('downloadFlattened'), icon: FileText, action: () => void this.saveFlattened() },
        { label: t('exportImages'), icon: FileImage, action: () => void exportImagesDialog(this.viewer.current) },
        { label: t('exportText'), icon: FileText, action: () => void exportText() },
        { label: t('ocrMenu'), keywords: 'OCR скан', icon: ScanText, action: () => void ocrDialog(this.viewer.current) },
        { label: t('cropMenu'), keywords: 'обрезка поля margins', icon: Crop, action: () => void cropDialog(this.viewer.current) },
        { label: t('readerWord'), icon: FileText, action: () => void exportWord() },
        { label: t('ffFind'), keywords: 'бланк заполнить fill', icon: ScanText, action: () => void findFields(this.viewer.current) },
        { label: t('pfTitle'), keywords: 'автозаполнение profile', icon: User, action: () => void profileDialog() },
        { section: t('secView'), label: t('pagedMode'), icon: BookOpen, action: () => this.togglePaged(), checked: this.viewer.paged },
        { label: t('fullScreenRead'), icon: Maximize2, action: () => this.setImmersive(true) },
        { id: 'night', label: t('nightMode'), icon: Moon, action: () => this.toggleNight(), checked: document.body.classList.contains('night') },
        { label: t('eyeCare'), icon: Eye, action: () => this.toggleEyecare(), checked: document.body.classList.contains('eyecare') },
        { label: t('keepAwake'), icon: Lightbulb, action: () => this.toggleKeepAwake(), checked: this.keepAwake() },
        { label: t('readAloud'), icon: Volume2, action: () => readAloud(this.viewer, this.viewer.scroller.parentElement!) },
        { label: t('presentation'), icon: Maximize2, action: () => this.togglePresentation(true) },
        { label: t('readerMode'), icon: BookText, action: () => void readingMode(this.viewer, this.keepAwake()) },
        { label: t('readerScroll'), icon: ChevronsDown, action: () => autoScroll(this.viewer, this.keepAwake()) },
        ...(this.viewer.wide.matches && this.viewer.order.length > 1 ? [{
          label: t('readerSpread'), icon: Columns2, checked: this.viewer.spread,
          action: () => this.viewer.setSpread(!this.viewer.spread),
        }] : []),
        ...(native ? [{
          label: t('readerVolume'), icon: Volume1, checked: this.pref('pr.volume', false),
          action: () => {
            this.setPref('pr.volume', !this.pref('pr.volume', false));
            this.syncVolume();
          },
        }] : []),
      );
    }
    items.push(
      {
        section: open ? undefined : t('secView'),
        label: `${t('theme')}: ${t(theme === 'dark' ? 'themeDark' : theme === 'light' ? 'themeLight' : 'themeAuto')}`,
        icon: SunMoon,
        action: () => this.cycleTheme(),
      },
      {
        label: `${t('language')}: ${
          langSetting() === 'auto' ? `${t('langAuto')} (${LANGS.find((l) => l.code === getLang())?.name})` : LANGS.find((l) => l.code === getLang())?.name
        }`,
        icon: Globe,
        action: () => void this.switchLanguage(),
      },
      { section: t('secHelp'), label: t('help'), icon: CircleHelp, hint: '?', action: () => void helpDialog() },
      { label: t('authorName'), icon: User, action: () => void authorDialog() },
    );
    if (this.installPrompt) items.push({ label: t('installApp'), icon: MonitorDown, action: () => void this.install() });
    if (canCheckForUpdates()) items.push({ label: t('checkUpdates'), icon: RefreshCw, action: () => void checkForUpdates(true) });
    items.push({ label: t('about'), icon: Info, action: () => void aboutDialog() });
    // Later packages: add new items at the END of their section (just before the next `section:` item or, for the
    // last section, before this line) — the phone layout below picks them up by section without further changes.
    if (window.matchMedia('(max-width: 760px)').matches) {
      const secIcon = new Map<string, IconNode>([
        [t('secFile'), FolderOpen],
        [t('secDocument'), FileText],
        [t('secView'), Eye],
        [t('secHelp'), CircleHelp],
      ]);
      // Short menu on phones: at most PHONE_MENU_MAX entries, the rest inside the four sections.
      openMenu(anchor, phoneMenuLayout(items, ['open', 'saveAs', 'share', 'night'], (title, children) => ({ label: title, icon: secIcon.get(title), children, action: () => {} })), search);
      return;
    }
    openMenu(anchor, items, search);
  }

  private async insertFromFile(): Promise<void> {
    const files = await pickFiles('application/pdf,.pdf,image/*', true);
    if (!files.length) return;
    busy(true);
    try {
      let at = this.viewer.current + 1;
      const images = files.filter((f) => f.type.startsWith('image/'));
      for (const f of files.filter((f) => !f.type.startsWith('image/'))) at += await insertBytes(await fileBytes(f), f.name, at);
      if (images.length) await insertBytes(await imagesToPdfBytes(images), 'images.pdf', at);
    } catch (e) {
      this.reportOpenError(e);
    } finally {
      busy(false);
    }
  }

  private async saveFlattened(): Promise<void> {
    busy(true, t('saving'));
    try {
      const bytes = await exportPdf({ flattenForms: true });
      downloadBlob(new Blob([bytes.slice()], { type: 'application/pdf' }), suggestedName('-flat'));
    } catch (e) {
      toast(t('errorSave', { msg: (e as Error).message }), 'error');
    } finally {
      busy(false);
    }
  }

  private async install(): Promise<void> {
    const p = this.installPrompt;
    if (!p) return;
    this.installPrompt = null;
    await p.prompt();
    void this.renderWelcome();
  }

  private toggleNight(): void {
    const on = !document.body.classList.contains('night');
    document.body.classList.toggle('night', on);
    this.setPref('pr.night', on);
    if (on) {
      document.body.classList.remove('eyecare');
      this.setPref('pr.eyecare', false);
    }
  }

  private theme(): string {
    try {
      return localStorage.getItem('pr.theme') || 'auto';
    } catch {
      return 'auto';
    }
  }

  private applyTheme(): void {
    const pref = this.theme();
    const dark = pref === 'dark' || (pref === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    document.documentElement.lang = getLang();
    matchMedia('(prefers-color-scheme: dark)').onchange = () => this.theme() === 'auto' && this.applyTheme();
  }

  private cycleTheme(): void {
    const order = ['auto', 'light', 'dark'];
    const next = order[(order.indexOf(this.theme()) + 1) % order.length];
    try {
      localStorage.setItem('pr.theme', next);
    } catch {
      /* ignore */
    }
    this.applyTheme();
  }

  /** Cycles "as on the device" → each language → back to "as on the device". */
  private async switchLanguage(): Promise<void> {
    const order = ['auto', ...LANGS.map((l) => l.code)];
    const before = getLang();
    setLang(order[(order.indexOf(langSetting()) + 1) % order.length]);
    if (getLang() === before) {
      toast(`${t('language')}: ${langSetting() === 'auto' ? t('langAuto') : LANGS.find((l) => l.code === before)?.name}`);
      return;
    }
    // Reload in the new language; the open document comes back from the session store.
    if (store.isOpen) {
      await flushSession();
      try {
        sessionStorage.setItem('pr.autorestore', '1');
      } catch {
        /* ignore */
      }
    }
    store.dirty = false;
    location.reload();
  }

  // ---------------- welcome ----------------

  private async renderWelcome(): Promise<void> {
    if (store.isOpen) return;
    const session = await peekSession();
    const recent = await listRecent();
    if (store.isOpen) return;
    const openBtn = h('button.btn.btn-primary.btn-big', { type: 'button', onclick: () => void this.openDialog() }, icon(FolderOpen), t('openPdf'));
    const quick = (ic: Parameters<typeof icon>[0], label: string, fn: () => void) => h('button', { type: 'button', onclick: fn }, icon(ic, 24), h('span', {}, label));
    this.welcome.replaceChildren(
      h(
        'div.welcome-card',
        { class: recent.length ? 'with-library' : '' },
        !recent.length && logo('hero-logo'),
        !recent.length && h('h1', {}, t('welcomeTitle')),
        !recent.length && h('p', {}, t('welcomeSub')),
        h('div.drop-zone', {}, h('p', { style: 'margin:0 0 12px' }, t('dropHint')), openBtn),
        h(
          'div.quick-actions',
          {},
          quick(ScanLine, t('scanDoc'), () => void this.scan()),
          quick(FilePlus, t('createBlank'), () => void this.newBlank()),
          quick(Images, t('imagesToPdf'), () => void this.imagesToPdf()),
          quick(Combine, t('mergePdfs'), () => void this.mergePdfs()),
          h('button.ocr-from-photo', { type: 'button', onclick: () => void this.scan(true) },
            icon(ScanText, 21), t('ocrFromPhoto')),
        ),
        session ? h('button.btn.restore-btn', { type: 'button', onclick: () => void this.restore() }, t('restoreSession', { name: session.fileName })) : null,
        recent.length || supportsFolders() ? this.recentList(recent) : null,
        h('button.link-btn', { type: 'button', onclick: () => void helpDialog() }, icon(CircleHelp, 16), t('helpTitle')),
        this.installPrompt ? h('button.btn.restore-btn', { type: 'button', onclick: () => void this.install() }, icon(MonitorDown), t('installApp')) : null,
      ),
    );
  }
}
