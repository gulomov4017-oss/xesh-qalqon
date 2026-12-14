// Pieces shared by the Scanner and Hash lookup pages. Untrusted text (file
// names, family names) only ever reaches the page as Text nodes via el().

import { announce } from './announce';
import { el } from './dom';
import { formatInteger } from './format';
import { currentLang, statusLabel, t } from './i18n/i18n';
import { icon } from './icons';
import { searchLinks } from './links';
import type { ResultStatus } from './report';
import type { ItemStatus } from './scan-session';

export type Filter = 'all' | ResultStatus;
export const FILTERS: readonly Filter[] = ['all', 'known-malicious', 'not-in-list', 'could-not-check'];
/** Rows rendered at a time; "show more" adds another page. */
export const PAGE_ROWS = 200;
export const EICAR_FAMILY = 'EICAR-Test-File';

const STATUS_CLASS: Record<ItemStatus, string> = {
  'known-malicious': 'mal',
  'not-in-list': 'nf',
  'could-not-check': 'err',
  queued: 'run',
  scanning: 'run',
};

export function statusBadge(status: ItemStatus): HTMLSpanElement {
  const isResult = status === 'known-malicious' || status === 'not-in-list' || status === 'could-not-check';
  return el(
    'span',
    { class: `badge ${STATUS_CLASS[status]}`, 'data-status': status },
    isResult ? icon(status) : null,
    statusLabel(status),
  );
}

/** The "Known malicious" badge as a button that opens the explanation. */
export function expandBadge(expanded: boolean, controls: string, title: string): HTMLButtonElement {
  return el(
    'button',
    {
      type: 'button',
      class: 'badge mal toggle',
      'data-status': 'known-malicious',
      'aria-expanded': String(expanded),
      'aria-controls': controls,
      title,
    },
    icon('known-malicious'),
    statusLabel('known-malicious'),
    icon('chevron', 'chev'),
  );
}

/**
 * Untrusted text with line-break chances after . / - _ ("Trojan.Win32.Agent"
 * wraps after a dot, not in the middle of a word). Text nodes and <wbr>
 * elements only: nothing is parsed as HTML.
 */
export function breakable(text: string): DocumentFragment {
  const fragment = document.createDocumentFragment();
  for (const part of text.split(/(?<=[./\-_])/)) {
    if (fragment.childNodes.length > 0) {
      fragment.append(document.createElement('wbr'));
    }
    fragment.append(document.createTextNode(part));
  }
  return fragment;
}

export function shortHash(sha256: string): string {
  return sha256.length === 64 ? `${sha256.slice(0, 8)}…${sha256.slice(-8)}` : sha256;
}

export function copyButton(sha256: string): HTMLButtonElement {
  const button = el('button', { type: 'button', class: 'icon-btn copy', 'aria-label': t().copyHash, title: t().copyHash }, icon('copy'));
  button.addEventListener('click', (event) => {
    event.stopPropagation();
    navigator.clipboard.writeText(sha256).then(
      () => {
        button.classList.add('ok');
        button.replaceChildren(icon('check'));
        announce(t().copied);
        window.setTimeout(() => {
          button.classList.remove('ok');
          button.replaceChildren(icon('copy'));
        }, 1500);
      },
      () => {
        announce(t().copyFailed);
      },
    );
  });
  return button;
}

/** Short hash (full one in the title and the report) + copy button. */
export function hashCell(sha256: string, full = false): HTMLSpanElement {
  return el(
    'span',
    { class: 'hash' },
    el('span', { class: 'mono', title: sha256, 'data-sha256': sha256 }, full ? sha256 : shortHash(sha256)),
    copyButton(sha256),
  );
}

export function searchLinkList(sha256: string, separator: string | null = null): HTMLSpanElement {
  const span = el('span', { class: 'links' });
  searchLinks(sha256).forEach((link, index) => {
    if (index > 0 && separator !== null) {
      span.append(separator);
    }
    span.append(
      el(
        'a',
        {
          href: link.href,
          target: '_blank',
          rel: 'noopener noreferrer',
          referrerpolicy: 'no-referrer',
          title: t().searchLinkTitle,
          'data-site': link.site,
        },
        link.label,
        icon('external', 'ext'),
      ),
    );
  });
  return span;
}

export interface ExplainItem {
  readonly sha256: string | null;
  readonly family: string | null;
  readonly firstSeen: string | null;
}

/** Plain-language explanation of a "Known malicious" result. */
export function explanation(id: string, kind: 'file' | 'hash', item: ExplainItem): HTMLDivElement {
  const m = t();
  const isEicar = item.family === EICAR_FAMILY;
  return el(
    'div',
    { class: 'explain', id },
    el(
      'div',
      { class: 'explain-col' },
      el('h3', {}, m.explainFoundTitle),
      el('p', {}, kind === 'file' ? m.explainFoundFile : m.explainFoundHash),
      el('p', {}, item.family === null ? m.explainFamilyUnknown : m.explainFamily(item.family)),
      item.firstSeen === null ? null : el('p', {}, m.explainFirstSeen(item.firstSeen)),
      isEicar ? el('p', { class: 'eicar' }, m.explainEicar) : null,
    ),
    el(
      'div',
      { class: 'explain-col' },
      el('h3', {}, m.explainTodoTitle),
      el('p', { class: 'todo' }, kind === 'file' ? m.explainTodoFile : m.explainTodoHash),
      item.sha256 === null
        ? null
        : el(
            'p',
            { class: 'explain-hash' },
            el('span', { class: 'label' }, 'SHA-256'),
            hashCell(item.sha256, true),
          ),
      item.sha256 === null ? null : el('p', { class: 'explain-more' }, m.explainMore, ' ', searchLinkList(item.sha256, ' · ')),
    ),
  );
}

export interface FilterCounts {
  readonly all: number;
  readonly 'known-malicious': number;
  readonly 'not-in-list': number;
  readonly 'could-not-check': number;
}

export function filterBar(counts: FilterCounts, selected: Filter, onSelect: (filter: Filter) => void): HTMLDivElement {
  const bar = el('div', { class: 'filters', role: 'group', 'aria-label': t().filterGroup });
  for (const filter of FILTERS) {
    const label = filter === 'all' ? t().filterAll : statusLabel(filter);
    const button = el(
      'button',
      {
        type: 'button',
        class: `filter f-${filter === 'all' ? 'all' : STATUS_CLASS[filter]}`,
        'aria-pressed': String(filter === selected),
        'data-filter': filter,
      },
      filter === 'all' ? null : icon(filter),
      label,
      ' ',
      el('span', { class: 'n' }, formatInteger(counts[filter], currentLang())),
    );
    button.addEventListener('click', () => {
      onSelect(filter);
    });
    bar.append(button);
  }
  return bar;
}

export function exportButtons(enabled: boolean, onExport: (format: 'json' | 'csv') => void): HTMLDivElement {
  const group = el('div', { class: 'exports', role: 'group', 'aria-label': t().exportGroup });
  for (const format of ['json', 'csv'] as const) {
    const button = el(
      'button',
      { type: 'button', class: 'btn ghost', disabled: !enabled, 'data-export': format, title: t().exportGroup },
      icon('download'),
      format.toUpperCase(),
    );
    button.addEventListener('click', () => {
      onExport(format);
    });
    group.append(button);
  }
  return group;
}

/** Saves text as a file through a temporary blob: URL (nothing is uploaded). */
export function downloadText(fileName: string, text: string, mime: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const link = el('a', { href: url, download: fileName, hidden: true });
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 10_000);
}

/** Moves focus back to the element with this key after a redraw. */
export function focusKeyOf(element: Element | null): string | null {
  return element?.closest('[data-focus]')?.getAttribute('data-focus') ?? null;
}

export function restoreFocus(root: ParentNode, key: string | null): void {
  if (key === null) {
    return;
  }
  for (const candidate of root.querySelectorAll<HTMLElement>('[data-focus]')) {
    if (candidate.getAttribute('data-focus') === key) {
      candidate.focus();
      return;
    }
  }
}
