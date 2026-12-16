// Scanner page: drop zone and pickers, progress, filters, report download
// and the results table. State lives in ScanSession (and `ui` below), so the
// page can be redrawn at any time: on language change or when coming back
// from another page.

import { announce } from '../announce';
import { collectFromDrop, collectFromFileList, entriesFromDataTransfer, type CollectResult } from '../../scan/collect-files';
import { reportDatabase, type DbStore } from '../db-state';
import { append, el, replaceChildren } from '../dom';
import { formatBytes, formatSpeed } from '../format';
import { currentLang, reasonLabel, statusLabel, t } from '../i18n/i18n';
import { icon } from '../icons';
import { reportCsv, reportFileName, reportJson, type ReportRow } from '../report';
import { isFinal, type ScanItem, type ScanSession, type SessionEvent } from '../scan-session';
import {
  PAGE_ROWS,
  breakable,
  downloadText,
  expandBadge,
  explanation,
  exportButtons,
  filterBar,
  focusKeyOf,
  hashCell,
  restoreFocus,
  searchLinkList,
  statusBadge,
  type Filter,
} from '../view';

const COLUMNS = 7;

type Part = 'table' | 'progress' | 'toolbar';

/** Page state that survives redraws (not the results: those are the session's). */
const ui = {
  filter: 'all' as Filter,
  limit: PAGE_ROWS,
  expanded: new Set<number>(),
  collect: { truncatedAt: null as number | null, unreadable: 0 },
};

interface RowView {
  readonly tr: HTMLTableRowElement;
  details: HTMLTableRowElement | null;
}

function splitPath(path: string): { name: string; dir: string } {
  const slash = path.lastIndexOf('/');
  return slash < 0 ? { name: path, dir: '' } : { name: path.slice(slash + 1), dir: path.slice(0, slash + 1) };
}

function matches(item: ScanItem, filter: Filter): boolean {
  return filter === 'all' || item.status === filter;
}

function toReportRow(item: ScanItem): ReportRow | null {
  if (!isFinal(item.status)) {
    return null;
  }
  return {
    path: item.path,
    size: item.size,
    status: item.status,
    sha256: item.sha256,
    family: item.family,
    firstSeen: item.firstSeen,
    reason: item.reason,
  };
}

export class ScannerPage {
  readonly #session: ScanSession;
  readonly #db: DbStore;
  readonly #rows = new Map<number, RowView>();
  readonly #cleanup: (() => void)[] = [];
  #frame = 0;
  #dirty: Record<Part, boolean> = { table: false, progress: false, toolbar: false };

  // Elements, created in mount().
  #drop!: HTMLDivElement;
  #dropTitle!: HTMLElement;
  #dropHint!: HTMLElement;
  #notice!: HTMLParagraphElement;
  #progress!: HTMLDivElement;
  #progressFiles!: HTMLSpanElement;
  #progressBar!: HTMLProgressElement;
  #progressSpeed!: HTMLSpanElement;
  #progressCurrent!: HTMLSpanElement;
  #toolbar!: HTMLDivElement;
  #tableWrap!: HTMLDivElement;
  #tbody!: HTMLTableSectionElement;
  #more!: HTMLDivElement;

  constructor(session: ScanSession, db: DbStore) {
    this.#session = session;
    this.#db = db;
  }

  mount(container: HTMLElement): void {
    const m = t();
    const fileInput = el('input', { type: 'file', multiple: true, id: 'pick-files', class: 'sr', tabindex: -1, 'aria-hidden': 'true' });
    const folderInput = el('input', {
      type: 'file',
      multiple: true,
      webkitdirectory: true,
      id: 'pick-folder',
      class: 'sr',
      tabindex: -1,
      'aria-hidden': 'true',
    });
    const pickFiles = el('button', { type: 'button', class: 'btn primary', 'data-focus': 'pick-files' }, icon('file'), m.pickFiles);
    const pickFolder = el('button', { type: 'button', class: 'btn', 'data-focus': 'pick-folder' }, icon('folder'), m.pickFolder);
    pickFiles.addEventListener('click', () => {
      fileInput.click();
    });
    pickFolder.addEventListener('click', () => {
      folderInput.click();
    });
    fileInput.addEventListener('change', () => {
      this.#addCollected(collectFromFileList(fileInput.files ?? []));
      fileInput.value = '';
    });
    folderInput.addEventListener('change', () => {
      this.#addCollected(collectFromFileList(folderInput.files ?? []));
      folderInput.value = '';
    });

    this.#dropTitle = el('b', {}, m.dropTitle);
    this.#dropHint = el('span', { class: 'hint' });
    this.#drop = el(
      'div',
      { class: 'drop', id: 'drop-zone' },
      icon('drop', 'drop-icon'),
      el('div', { class: 'txt' }, this.#dropTitle, this.#dropHint),
      el('div', { class: 'drop-actions' }, pickFiles, pickFolder),
      fileInput,
      folderInput,
    );
    this.#notice = el('p', { class: 'notice', role: 'status' });

    const cancel = el('button', { type: 'button', class: 'btn ghost', id: 'cancel', 'data-focus': 'cancel' }, m.cancel);
    cancel.addEventListener('click', () => {
      this.#session.cancel();
    });
    this.#progressFiles = el('span', { class: 'files' });
    this.#progressBar = el('progress', { 'aria-label': m.progressLabel });
    this.#progressSpeed = el('span', { class: 'muted speed' });
    this.#progressCurrent = el('span', { class: 'muted current' });
    this.#progress = el(
      'div',
      { class: 'progress', id: 'progress', hidden: true },
      this.#progressFiles,
      this.#progressBar,
      this.#progressSpeed,
      cancel,
      this.#progressCurrent,
    );

    this.#toolbar = el('div', { class: 'toolbar', hidden: true });
    this.#tbody = el('tbody', { id: 'results' });
    const head = el(
      'tr',
      {},
      el('th', { scope: 'col' }, m.colStatus),
      el('th', { scope: 'col', class: 'c-file' }, m.colFile),
      el('th', { scope: 'col', class: 'num' }, m.colSize),
      el('th', { scope: 'col' }, 'SHA-256'),
      el('th', { scope: 'col' }, m.colFamily),
      el('th', { scope: 'col' }, m.colFirstSeen),
      el('th', { scope: 'col' }, m.colSearch),
    );
    this.#tableWrap = el(
      'div',
      { class: 'tablewrap', hidden: true },
      el('table', { class: 'results scan' }, el('caption', { class: 'sr' }, m.resultsCaption), el('thead', {}, head), this.#tbody),
    );
    this.#more = el('div', { class: 'more', hidden: true });

    const section = el(
      'section',
      { class: 'page scanner', 'aria-labelledby': 'page-title' },
      el('div', { class: 'head' }, el('h1', { id: 'page-title', tabindex: -1 }, m.scannerTitle)),
      this.#drop,
      this.#notice,
      this.#progress,
      this.#toolbar,
      this.#tableWrap,
      this.#more,
      el('p', { class: 'foot' }, icon('info'), el('span', {}, m.limitsNote, ' ', el('a', { href: '#/about', id: 'limits-link' }, m.limitsLink))),
    );
    replaceChildren(container, section);

    this.#bindDrop();
    this.#cleanup.push(
      this.#session.subscribe((event) => {
        this.#onEvent(event);
      }),
    );
    this.#renderAll();
  }

  unmount(): void {
    for (const stop of this.#cleanup.splice(0)) {
      stop();
    }
    window.cancelAnimationFrame(this.#frame);
    this.#rows.clear();
  }

  // --- input ---------------------------------------------------------------

  #bindDrop(): void {
    let depth = 0;
    const setOver = (over: boolean): void => {
      this.#drop.classList.toggle('is-over', over);
      this.#dropTitle.textContent = over ? t().dropActive : t().dropTitle;
    };
    const hasFiles = (event: DragEvent): boolean => event.dataTransfer?.types.includes('Files') ?? false;
    const onEnter = (event: DragEvent): void => {
      if (!hasFiles(event)) {
        return;
      }
      depth += 1;
      setOver(true);
    };
    const onLeave = (): void => {
      depth = Math.max(0, depth - 1);
      if (depth === 0) {
        setOver(false);
      }
    };
    const onOver = (event: DragEvent): void => {
      if (hasFiles(event)) {
        event.preventDefault();
        if (event.dataTransfer !== null) {
          event.dataTransfer.dropEffect = 'copy';
        }
      }
    };
    // Anywhere on the page counts as the drop zone: a file dropped next to
    // the box must not make the browser open (navigate to) the file.
    const onDrop = (event: DragEvent): void => {
      event.preventDefault();
      depth = 0;
      setOver(false);
      const items = event.dataTransfer?.items;
      if (items === undefined) {
        return;
      }
      // Synchronously, before the browser clears the DataTransfer.
      const dropped = entriesFromDataTransfer(items);
      void collectFromDrop(dropped).then((collected) => {
        this.#addCollected(collected);
      });
    };
    window.addEventListener('dragenter', onEnter);
    window.addEventListener('dragleave', onLeave);
    window.addEventListener('dragover', onOver);
    window.addEventListener('drop', onDrop);
    this.#cleanup.push(() => {
      window.removeEventListener('dragenter', onEnter);
      window.removeEventListener('dragleave', onLeave);
      window.removeEventListener('dragover', onOver);
      window.removeEventListener('drop', onDrop);
    });
  }

  #addCollected(collected: CollectResult): void {
    ui.collect = {
      truncatedAt: collected.truncated ? collected.files.length : null,
      unreadable: collected.unreadable,
    };
    this.#renderNotice();
    this.#session.add(collected.files);
  }

  // --- events and redraws ----------------------------------------------------

  #onEvent(event: SessionEvent): void {
    switch (event.type) {
      case 'progress':
        this.#updateRunningRow(event.item);
        this.#schedule('progress');
        break;
      case 'result': {
        const view = this.#rows.get(event.item.id);
        if (ui.filter === 'all' && view !== undefined) {
          this.#replaceRow(event.item, view);
        } else if (matches(event.item, ui.filter)) {
          this.#schedule('table');
        }
        this.#schedule('progress');
        this.#schedule('toolbar');
        break;
      }
      case 'added':
      case 'cleared':
        this.#schedule('table');
        this.#schedule('progress');
        this.#schedule('toolbar');
        break;
      case 'finished': {
        this.#schedule('progress');
        this.#schedule('toolbar');
        const counts = this.#session.counts();
        announce(event.cancelled ? t().announceCancelled : t().announceDone(counts.total, counts.knownMalicious));
        break;
      }
    }
  }

  #schedule(part: Part): void {
    this.#dirty[part] = true;
    if (this.#frame !== 0) {
      return;
    }
    this.#frame = window.requestAnimationFrame(() => {
      this.#frame = 0;
      const dirty = this.#dirty;
      this.#dirty = { table: false, progress: false, toolbar: false };
      if (dirty.table) {
        this.#renderTable();
      }
      if (dirty.toolbar) {
        this.#renderToolbar();
      }
      if (dirty.progress) {
        this.#renderProgress();
      }
    });
  }

  #renderAll(): void {
    this.#renderNotice();
    this.#renderTable();
    this.#renderToolbar();
    this.#renderProgress();
  }

  #renderNotice(): void {
    const m = t();
    const parts: string[] = [];
    if (ui.collect.truncatedAt !== null) {
      parts.push(m.collectTruncated(ui.collect.truncatedAt));
    }
    if (ui.collect.unreadable > 0) {
      parts.push(m.collectUnreadable(ui.collect.unreadable));
    }
    this.#notice.textContent = parts.join(' ');
    this.#notice.hidden = parts.length === 0;
  }

  #renderProgress(): void {
    const m = t();
    const session = this.#session;
    const counts = session.counts();
    const empty = counts.total === 0;
    this.#drop.classList.toggle('is-empty', empty);
    this.#dropHint.textContent = empty ? m.dropHintEmpty : m.dropHintMore;

    this.#progress.hidden = !session.running;
    if (!session.running) {
      return;
    }
    this.#progressFiles.textContent = m.progressFiles(counts.finished, counts.total);
    if (counts.bytesTotal > 0) {
      this.#progressBar.max = counts.bytesTotal;
      this.#progressBar.value = session.bytesDone();
    } else {
      this.#progressBar.max = Math.max(1, counts.total);
      this.#progressBar.value = counts.finished;
    }
    const current = session.current;
    this.#progressSpeed.textContent =
      current?.mbPerSecond === null || current === null ? '' : formatSpeed(current.mbPerSecond, currentLang());
    this.#progressCurrent.textContent = current === null ? '' : m.progressCurrent(splitPath(current.path).name);
  }

  #renderToolbar(): void {
    const counts = this.#session.counts();
    if (counts.total === 0) {
      this.#toolbar.hidden = true;
      replaceChildren(this.#toolbar);
      return;
    }
    const focusKey = focusKeyOf(document.activeElement);
    const filters = filterBar(
      {
        all: counts.total,
        'known-malicious': counts.knownMalicious,
        'not-in-list': counts.notInList,
        'could-not-check': counts.couldNotCheck,
      },
      ui.filter,
      (filter) => {
        ui.filter = filter;
        ui.limit = PAGE_ROWS;
        this.#renderToolbar();
        this.#renderTable();
      },
    );
    for (const button of filters.querySelectorAll('button')) {
      button.setAttribute('data-focus', `filter-${button.getAttribute('data-filter') ?? ''}`);
    }
    const finished = counts.finished > 0;
    const exports = exportButtons(finished, (format) => {
      this.#export(format);
    });
    for (const button of exports.querySelectorAll('button')) {
      button.setAttribute('data-focus', `export-${button.getAttribute('data-export') ?? ''}`);
    }
    const clearButton = el(
      'button',
      { type: 'button', class: 'btn ghost', id: 'clear', disabled: this.#session.running, 'data-focus': 'clear' },
      t().clearResults,
    );
    clearButton.addEventListener('click', () => {
      if (this.#session.clear()) {
        ui.expanded.clear();
        ui.limit = PAGE_ROWS;
        ui.filter = 'all';
        ui.collect = { truncatedAt: null, unreadable: 0 };
        this.#renderNotice();
        document.getElementById('page-title')?.focus();
      }
    });
    replaceChildren(this.#toolbar, filters, el('div', { class: 'actions' }, exports, clearButton));
    this.#toolbar.hidden = false;
    restoreFocus(this.#toolbar, focusKey);
  }

  #visibleItems(): ScanItem[] {
    return this.#session.items.filter((item) => matches(item, ui.filter));
  }

  #renderTable(): void {
    const m = t();
    const focusKey = focusKeyOf(document.activeElement);
    const total = this.#session.items.length;
    const visible = this.#visibleItems();
    const shown = visible.slice(0, ui.limit);
    this.#rows.clear();
    replaceChildren(this.#tbody);
    for (const item of shown) {
      const view = this.#buildRow(item);
      this.#tbody.append(view.tr);
      if (view.details !== null) {
        this.#tbody.append(view.details);
      }
      this.#rows.set(item.id, view);
    }
    if (shown.length === 0 && total > 0) {
      this.#tbody.append(el('tr', { class: 'empty' }, el('td', { colspan: COLUMNS }, m.noRowsForFilter)));
    }
    this.#tableWrap.hidden = total === 0;

    const rest = visible.length - shown.length;
    if (rest > 0) {
      const more = el('button', { type: 'button', class: 'btn ghost', 'data-focus': 'show-more' }, m.showMore(Math.min(rest, PAGE_ROWS)));
      more.addEventListener('click', () => {
        ui.limit += PAGE_ROWS;
        this.#renderTable();
      });
      replaceChildren(this.#more, el('span', { class: 'muted' }, m.shownOf(shown.length, visible.length)), more);
      this.#more.hidden = false;
    } else {
      replaceChildren(this.#more);
      this.#more.hidden = true;
    }
    restoreFocus(this.#tableWrap.parentElement ?? this.#tableWrap, focusKey);
  }

  #replaceRow(item: ScanItem, old: RowView): void {
    const view = this.#buildRow(item);
    old.tr.replaceWith(view.tr);
    if (old.details !== null) {
      old.details.remove();
    }
    if (view.details !== null) {
      view.tr.after(view.details);
    }
    this.#rows.set(item.id, view);
  }

  #updateRunningRow(item: ScanItem): void {
    const view = this.#rows.get(item.id);
    if (view === undefined) {
      return;
    }
    if (view.tr.dataset['status'] !== item.status) {
      this.#replaceRow(item, view);
      return;
    }
    const bar = view.tr.querySelector('progress');
    if (bar !== null) {
      bar.value = item.bytesDone;
    }
    const progressText = view.tr.querySelector('.row-progress');
    if (progressText !== null) {
      progressText.textContent = this.#progressText(item);
    }
  }

  #progressText(item: ScanItem): string {
    const percent = item.size > 0 ? Math.floor((100 * item.bytesDone) / item.size) : 0;
    const speed = item.mbPerSecond === null ? '' : ` · ${formatSpeed(item.mbPerSecond, currentLang())}`;
    return `${String(percent)} %${speed}`;
  }

  #buildRow(item: ScanItem): RowView {
    const lang = currentLang();
    const { name, dir } = splitPath(item.path);
    const tr = el('tr', { 'data-id': item.id, 'data-status': item.status, class: `st-${item.status}` });
    const dash = (): HTMLTableCellElement => el('td', { class: 'muted na' }, '—');
    let details: HTMLTableRowElement | null = null;

    // Status
    if (item.status === 'known-malicious') {
      const detailsId = `explain-${String(item.id)}`;
      const expanded = ui.expanded.has(item.id);
      const badge = expandBadge(expanded, detailsId, t().explainOpen(name));
      badge.setAttribute('data-focus', `toggle-${String(item.id)}`);
      const toggle = (): void => {
        if (ui.expanded.has(item.id)) {
          ui.expanded.delete(item.id);
        } else {
          ui.expanded.add(item.id);
        }
        const view = this.#rows.get(item.id);
        if (view !== undefined) {
          this.#replaceRow(item, view);
          this.#rows.get(item.id)?.tr.querySelector<HTMLButtonElement>('button.toggle')?.focus();
        }
      };
      badge.addEventListener('click', (event) => {
        event.stopPropagation();
        toggle();
      });
      tr.addEventListener('click', (event) => {
        // A click anywhere on the row opens it, except on links and buttons.
        if (event.target instanceof Element && event.target.closest('a, button') !== null) {
          return;
        }
        toggle();
      });
      tr.classList.add('expandable');
      tr.append(el('td', { class: 'c-status' }, badge));
      if (expanded) {
        details = el(
          'tr',
          { class: 'details' },
          el('td', { colspan: COLUMNS }, explanation(detailsId, 'file', item)),
        );
      }
    } else {
      tr.append(el('td', { class: 'c-status' }, statusBadge(item.status)));
    }

    // File: name, folder, and why it could not be checked
    const fileCell = el('td', { class: 'c-file' }, el('div', { class: 'name' }, name));
    const sub: string[] = [];
    if (dir !== '') {
      sub.push(dir);
    }
    if (item.status === 'could-not-check' && item.reason !== null) {
      sub.push(reasonLabel(item.reason));
    }
    if (sub.length > 0) {
      fileCell.append(el('div', { class: 'path' }, sub.join(' · ')));
    }
    if (item.status === 'scanning') {
      const bar = el('progress', { max: Math.max(1, item.size), 'aria-label': t().progressLabel });
      bar.value = item.bytesDone;
      fileCell.append(bar);
    }
    tr.append(fileCell);

    tr.append(el('td', { class: 'num', 'data-label': t().colSize }, formatBytes(item.size, lang)));

    if (item.status === 'scanning') {
      tr.append(el('td', { class: 'muted row-progress', colspan: 4 }, this.#progressText(item)));
      return { tr, details };
    }
    if (item.status === 'queued') {
      append(tr, dash(), dash(), dash(), el('td', { class: 'na' }));
      return { tr, details };
    }
    tr.append(
      item.sha256 === null
        ? dash()
        : el('td', { class: 'c-sha', 'data-label': 'SHA-256' }, hashCell(item.sha256)),
    );
    tr.append(item.family === null ? dash() : el('td', { class: 'c-family', 'data-label': t().colFamily }, breakable(item.family)));
    tr.append(item.firstSeen === null ? dash() : el('td', { class: 'c-date', 'data-label': t().colFirstSeen }, item.firstSeen));
    tr.append(item.sha256 === null ? el('td', { class: 'na' }) : el('td', { class: 'c-links' }, searchLinkList(item.sha256)));
    for (const button of tr.querySelectorAll('button.copy')) {
      button.setAttribute('data-focus', `copy-${String(item.id)}`);
    }
    return { tr, details };
  }

  // --- report --------------------------------------------------------------

  #export(format: 'json' | 'csv'): void {
    const rows = this.#session.items.map(toReportRow).filter((row): row is ReportRow => row !== null);
    const now = new Date();
    if (format === 'json') {
      downloadText(reportFileName('scan', now, 'json'), reportJson('scan', rows, reportDatabase(this.#db.value), now), 'application/json');
    } else {
      downloadText(
        reportFileName('scan', now, 'csv'),
        reportCsv('scan', rows, (status) => statusLabel(status)),
        'text/csv;charset=utf-8',
      );
    }
  }
}
