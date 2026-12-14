// Hash lookup page: paste SHA-256 hashes (an IOC list), check them all at
// once against the same database and engine as the scanner.

import type { LookupResult } from '../../core/engine';
import { announce } from '../announce';
import { reportDatabase, settled, type DbStore } from '../db-state';
import { el, replaceChildren } from '../dom';
import { HashInputError, MAX_HASHES, parseHashInput, type InvalidReason, type ParsedHashes } from '../hash-input';
import { statusLabel, t, type Catalog } from '../i18n/i18n';
import { icon } from '../icons';
import { reportCsv, reportFileName, reportJson, type ReportRow, type ResultStatus } from '../report';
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

export interface Lookuper {
  lookup(hashes: readonly string[]): Promise<readonly LookupResult[]>;
}

interface LookupRow {
  readonly sha256: string;
  readonly status: ResultStatus;
  readonly family: string | null;
  readonly firstSeen: string | null;
}

type Message = { readonly kind: 'too-large' } | { readonly kind: 'empty' } | { readonly kind: 'failed'; readonly code: string };

const COLUMNS = 5;
const MAX_INVALID_SHOWN = 100;

/** Survives page changes and language switches. */
const state = {
  text: '',
  parsed: null as ParsedHashes | null,
  rows: [] as LookupRow[],
  message: null as Message | null,
  busy: false,
  filter: 'all' as Filter,
  limit: PAGE_ROWS,
  expanded: new Set<string>(),
};

function toRow(sha256: string, result: LookupResult | undefined): LookupRow {
  if (!result?.valid) {
    return { sha256, status: 'could-not-check', family: null, firstSeen: null };
  }
  if (!result.found) {
    return { sha256, status: 'not-in-list', family: null, firstSeen: null };
  }
  return { sha256, status: 'known-malicious', family: result.family, firstSeen: result.firstSeen };
}

function invalidReason(reason: InvalidReason, m: Catalog): string {
  switch (reason) {
    case 'looks-md5':
      return m.invalidMd5;
    case 'looks-sha1':
      return m.invalidSha1;
    case 'looks-sha512':
      return m.invalidSha512;
    case 'not-sha256':
      return m.invalidNotSha256;
  }
}

export class LookupPage {
  readonly #client: Lookuper;
  readonly #db: DbStore;
  #mounted = false;
  #status!: HTMLDivElement;
  #invalid!: HTMLDivElement;
  #toolbar!: HTMLDivElement;
  #tableWrap!: HTMLDivElement;
  #tbody!: HTMLTableSectionElement;
  #more!: HTMLDivElement;
  #check!: HTMLButtonElement;

  constructor(client: Lookuper, db: DbStore) {
    this.#client = client;
    this.#db = db;
  }

  mount(container: HTMLElement): void {
    const m = t();
    this.#mounted = true;
    const textarea = el('textarea', {
      id: 'hash-input',
      rows: 8,
      spellcheck: 'false',
      autocomplete: 'off',
      autocapitalize: 'off',
      'aria-describedby': 'hash-input-hint',
      'data-focus': 'hash-input',
    });
    textarea.value = state.text;
    textarea.addEventListener('input', () => {
      state.text = textarea.value;
    });
    textarea.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        void this.#run();
      }
    });
    this.#check = el('button', { type: 'button', class: 'btn primary', id: 'lookup-check', 'data-focus': 'lookup-check' }, icon('hash'), m.lookupCheck);
    this.#check.addEventListener('click', () => {
      void this.#run();
    });
    const clearButton = el('button', { type: 'button', class: 'btn ghost', id: 'lookup-clear' }, m.lookupClear);
    clearButton.addEventListener('click', () => {
      state.text = '';
      state.parsed = null;
      state.rows = [];
      state.message = null;
      state.expanded.clear();
      state.filter = 'all';
      state.limit = PAGE_ROWS;
      textarea.value = '';
      this.#render();
      textarea.focus();
    });

    this.#status = el('div', { class: 'lookup-status', role: 'status' });
    this.#invalid = el('div', { class: 'invalid-lines', hidden: true });
    this.#toolbar = el('div', { class: 'toolbar', hidden: true });
    this.#tbody = el('tbody', { id: 'lookup-results' });
    this.#tableWrap = el(
      'div',
      { class: 'tablewrap', hidden: true },
      el(
        'table',
        { class: 'results lookup' },
        el('caption', { class: 'sr' }, m.lookupResultsCaption),
        el(
          'thead',
          {},
          el(
            'tr',
            {},
            el('th', { scope: 'col' }, m.colStatus),
            el('th', { scope: 'col' }, 'SHA-256'),
            el('th', { scope: 'col' }, m.colFamily),
            el('th', { scope: 'col' }, m.colFirstSeen),
            el('th', { scope: 'col' }, m.colSearch),
          ),
        ),
        this.#tbody,
      ),
    );
    this.#more = el('div', { class: 'more', hidden: true });

    const section = el(
      'section',
      { class: 'page lookup', 'aria-labelledby': 'page-title' },
      el('div', { class: 'head' }, el('h1', { id: 'page-title', tabindex: -1 }, m.lookupTitle)),
      el('p', { class: 'intro muted' }, m.lookupIntro),
      el(
        'div',
        { class: 'lookup-form' },
        el('label', { for: 'hash-input' }, m.lookupLabel),
        textarea,
        el(
          'div',
          { class: 'lookup-actions' },
          this.#check,
          clearButton,
          el('span', { class: 'muted hint', id: 'hash-input-hint' }, m.lookupShortcut),
        ),
      ),
      this.#status,
      this.#invalid,
      this.#toolbar,
      this.#tableWrap,
      this.#more,
      el('p', { class: 'foot' }, icon('info'), el('span', {}, m.limitsNote)),
    );
    replaceChildren(container, section);
    this.#render();
  }

  unmount(): void {
    this.#mounted = false;
  }

  async #run(): Promise<void> {
    if (state.busy) {
      return;
    }
    let parsed: ParsedHashes;
    try {
      parsed = parseHashInput(state.text);
    } catch (error: unknown) {
      if (error instanceof HashInputError) {
        state.parsed = null;
        state.rows = [];
        state.message = { kind: 'too-large' };
        this.#render();
        return;
      }
      throw error;
    }
    state.parsed = parsed;
    state.rows = [];
    state.expanded.clear();
    state.filter = 'all';
    state.limit = PAGE_ROWS;
    if (parsed.hashes.length === 0) {
      state.message = { kind: 'empty' };
      this.#render();
      return;
    }
    state.message = null;
    state.busy = true;
    this.#render();
    try {
      const db = await settled(this.#db);
      if (db.kind === 'failed') {
        state.message = { kind: 'failed', code: 'no-database' };
        return;
      }
      const results = await this.#client.lookup(parsed.hashes);
      state.rows = parsed.hashes.map((sha256, index) => toRow(sha256, results[index]));
      const known = state.rows.filter((row) => row.status === 'known-malicious').length;
      announce(`${t().lookupChecked(state.rows.length)} ${t().statusKnownMalicious}: ${String(known)}.`);
    } catch (error: unknown) {
      const code = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : 'unknown';
      state.message = { kind: 'failed', code };
    } finally {
      state.busy = false;
      if (this.#mounted) {
        this.#render();
      }
    }
  }

  #render(): void {
    this.#renderStatus();
    this.#renderInvalid();
    this.#renderToolbar();
    this.#renderTable();
  }

  #renderStatus(): void {
    const m = t();
    const lines: string[] = [];
    this.#check.disabled = state.busy;
    if (state.busy) {
      lines.push(this.#db.value.kind === 'loading' ? m.lookupWaiting : `${m.statusScanning}…`);
    } else if (state.message !== null) {
      lines.push(
        state.message.kind === 'too-large'
          ? m.lookupTooLarge
          : state.message.kind === 'empty'
            ? m.lookupEmpty
            : m.lookupFailed(state.message.code === 'no-database' ? m.reasonNoDatabase : state.message.code),
      );
    } else if (state.rows.length > 0) {
      lines.push(m.lookupChecked(state.rows.length));
    }
    if (state.parsed !== null && !state.busy) {
      if (state.parsed.duplicates > 0) {
        lines.push(m.lookupDuplicates(state.parsed.duplicates));
      }
      if (state.parsed.truncated) {
        lines.push(m.lookupTruncated(MAX_HASHES));
      }
    }
    this.#status.textContent = lines.join(' ');
    this.#status.classList.toggle('is-error', state.message?.kind === 'failed' || state.message?.kind === 'too-large');
  }

  #renderInvalid(): void {
    const m = t();
    const invalid = state.parsed?.invalid ?? [];
    if (invalid.length === 0) {
      replaceChildren(this.#invalid);
      this.#invalid.hidden = true;
      return;
    }
    const list = el('ul', {});
    for (const line of invalid.slice(0, MAX_INVALID_SHOWN)) {
      list.append(
        el(
          'li',
          {},
          el('span', { class: 'line-no' }, m.lookupLine(line.line)),
          ' ',
          el('span', { class: 'mono preview' }, line.preview),
          ' — ',
          el('span', { class: 'muted' }, invalidReason(line.reason, m)),
        ),
      );
    }
    replaceChildren(
      this.#invalid,
      el('h2', {}, icon('could-not-check'), m.lookupInvalidTitle(invalid.length)),
      list,
      invalid.length > MAX_INVALID_SHOWN ? el('p', { class: 'muted' }, m.shownOf(MAX_INVALID_SHOWN, invalid.length)) : null,
    );
    this.#invalid.hidden = false;
  }

  #renderToolbar(): void {
    if (state.rows.length === 0) {
      replaceChildren(this.#toolbar);
      this.#toolbar.hidden = true;
      return;
    }
    const focusKey = focusKeyOf(document.activeElement);
    const count = (status: ResultStatus): number => state.rows.filter((row) => row.status === status).length;
    const filters = filterBar(
      {
        all: state.rows.length,
        'known-malicious': count('known-malicious'),
        'not-in-list': count('not-in-list'),
        'could-not-check': count('could-not-check'),
      },
      state.filter,
      (filter) => {
        state.filter = filter;
        state.limit = PAGE_ROWS;
        this.#renderToolbar();
        this.#renderTable();
      },
    );
    for (const button of filters.querySelectorAll('button')) {
      button.setAttribute('data-focus', `lfilter-${button.getAttribute('data-filter') ?? ''}`);
    }
    const exports = exportButtons(true, (format) => {
      this.#export(format);
    });
    replaceChildren(this.#toolbar, filters, el('div', { class: 'actions' }, exports));
    this.#toolbar.hidden = false;
    restoreFocus(this.#toolbar, focusKey);
  }

  #renderTable(): void {
    const m = t();
    const visible = state.rows.filter((row) => state.filter === 'all' || row.status === state.filter);
    const shown = visible.slice(0, state.limit);
    const focusKey = focusKeyOf(document.activeElement);
    replaceChildren(this.#tbody);
    for (const row of shown) {
      this.#appendRow(row);
    }
    if (shown.length === 0 && state.rows.length > 0) {
      this.#tbody.append(el('tr', { class: 'empty' }, el('td', { colspan: COLUMNS }, m.noRowsForFilter)));
    }
    this.#tableWrap.hidden = state.rows.length === 0;
    const rest = visible.length - shown.length;
    if (rest > 0) {
      const more = el('button', { type: 'button', class: 'btn ghost', 'data-focus': 'lookup-more' }, m.showMore(Math.min(rest, PAGE_ROWS)));
      more.addEventListener('click', () => {
        state.limit += PAGE_ROWS;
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

  #appendRow(row: LookupRow): void {
    const m = t();
    const tr = el('tr', { 'data-sha256': row.sha256, 'data-status': row.status, class: `st-${row.status}` });
    if (row.status === 'known-malicious') {
      const detailsId = `explain-${row.sha256.slice(0, 16)}`;
      const expanded = state.expanded.has(row.sha256);
      const badge = expandBadge(expanded, detailsId, m.explainOpen(row.sha256.slice(0, 16)));
      badge.setAttribute('data-focus', `ltoggle-${row.sha256}`);
      const toggle = (): void => {
        if (state.expanded.has(row.sha256)) {
          state.expanded.delete(row.sha256);
        } else {
          state.expanded.add(row.sha256);
        }
        this.#renderTable();
        this.#tbody.querySelector<HTMLButtonElement>(`tr[data-sha256="${row.sha256}"] button.toggle`)?.focus();
      };
      badge.addEventListener('click', (event) => {
        event.stopPropagation();
        toggle();
      });
      tr.addEventListener('click', (event) => {
        if (event.target instanceof Element && event.target.closest('a, button') !== null) {
          return;
        }
        toggle();
      });
      tr.classList.add('expandable');
      tr.append(el('td', { class: 'c-status' }, badge));
    } else {
      tr.append(el('td', { class: 'c-status' }, statusBadge(row.status)));
    }
    tr.append(el('td', { class: 'c-sha full' }, hashCell(row.sha256, true)));
    tr.append(row.family === null ? el('td', { class: 'muted na' }, '—') : el('td', { class: 'c-family', 'data-label': m.colFamily }, breakable(row.family)));
    tr.append(
      row.firstSeen === null ? el('td', { class: 'muted na' }, '—') : el('td', { class: 'c-date', 'data-label': m.colFirstSeen }, row.firstSeen),
    );
    tr.append(el('td', { class: 'c-links' }, searchLinkList(row.sha256)));
    for (const button of tr.querySelectorAll('button.copy')) {
      button.setAttribute('data-focus', `lcopy-${row.sha256}`);
    }
    this.#tbody.append(tr);
    if (row.status === 'known-malicious' && state.expanded.has(row.sha256)) {
      this.#tbody.append(
        el('tr', { class: 'details' }, el('td', { colspan: COLUMNS }, explanation(`explain-${row.sha256.slice(0, 16)}`, 'hash', row))),
      );
    }
  }

  #export(format: 'json' | 'csv'): void {
    const rows: ReportRow[] = state.rows.map((row) => ({
      path: null,
      size: null,
      status: row.status,
      sha256: row.sha256,
      family: row.family,
      firstSeen: row.firstSeen,
      reason: row.status === 'could-not-check' ? 'engine-failed' : null,
    }));
    const now = new Date();
    if (format === 'json') {
      downloadText(reportFileName('lookup', now, 'json'), reportJson('lookup', rows, reportDatabase(this.#db.value), now), 'application/json');
    } else {
      downloadText(reportFileName('lookup', now, 'csv'), reportCsv('lookup', rows, (status) => statusLabel(status)), 'text/csv;charset=utf-8');
    }
  }
}
