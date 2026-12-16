// Building blocks shared by the Database, How it works, Lab and About pages.

import type { ScanClient } from '../../scan/scan-client';
import type { FileResult } from '../../scan/scan-engine';
import { el, type Child } from '../dom';
import { t } from '../i18n/i18n';
import { copyButton } from '../view';

/** A page: one h1 (focused after navigation) and its sections. */
export function pageShell(name: string, title: string, intro: string, ...sections: readonly Child[]): HTMLElement {
  return el(
    'section',
    { class: `page ${name}`, 'aria-labelledby': 'page-title' },
    el('div', { class: 'head' }, el('h1', { id: 'page-title', tabindex: -1 }, title)),
    el('p', { class: 'intro' }, intro),
    ...sections,
  );
}

/** A titled section of a page; its h2 names it for screen readers. */
export function card(id: string, title: string, ...children: readonly Child[]): HTMLElement {
  return el('section', { class: 'card', id, 'aria-labelledby': `${id}-title` }, el('h2', { id: `${id}-title` }, title), ...children);
}

/** A definition list from label/value pairs; null values are skipped. */
export function facts(pairs: readonly (readonly [Child, Child] | null)[], extraClass = ''): HTMLDListElement {
  const list = el('dl', { class: extraClass === '' ? 'facts' : `facts ${extraClass}` });
  for (const pair of pairs) {
    if (pair !== null) {
      list.append(el('dt', {}, pair[0]), el('dd', {}, pair[1]));
    }
  }
  return list;
}

export function bulletList(items: readonly string[], ordered = false): HTMLElement {
  const list = el(ordered ? 'ol' : 'ul', { class: 'bullets' });
  for (const item of items) {
    list.append(el('li', {}, item));
  }
  return list;
}

/** The error code of a rejected client call, for "It did not work (code)". */
export function errorCode(error: unknown): string {
  return typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : 'unknown';
}

/** Text for a failed call: "needs a database" is said in words. */
export function failureText(error: unknown): string {
  const code = errorCode(error);
  return code === 'no-database' ? t().needsDatabase : t().actionFailed(code);
}

/**
 * Hashes (and looks up) one in-memory blob with the same worker and C++
 * code as the scanner. The blob never leaves the browser.
 */
export async function scanBlob(client: ScanClient, blob: Blob): Promise<FileResult> {
  const results: FileResult[] = [];
  const job = client.scan([{ id: 1, file: blob }], {
    onResult: (value) => {
      results.push(value);
    },
  });
  await job.done;
  const [result] = results;
  if (result === undefined) {
    throw Object.assign(new Error('no result'), { code: 'no-result' });
  }
  return result;
}

/** A hex digest with its first `prefix` digits marked (the bucket key). */
export function markedHash(sha256: string, prefix: number): HTMLSpanElement {
  return el('span', { class: 'mono digest' }, el('mark', { class: 'key' }, sha256.slice(0, prefix)), sha256.slice(prefix));
}

/** Pairs of digests digit by digit; differing digits are marked in the second. */
export function diffHash(base: string, other: string): HTMLSpanElement {
  const span = el('span', { class: 'mono digest' });
  let run = '';
  let runDiff = false;
  const flush = (): void => {
    if (run !== '') {
      span.append(runDiff ? el('mark', { class: 'diff' }, run) : run);
    }
    run = '';
  };
  for (let i = 0; i < other.length; i += 1) {
    const differs = other[i] !== base[i];
    if (differs !== runDiff) {
      flush();
      runDiff = differs;
    }
    run += other[i] ?? '';
  }
  flush();
  return span;
}

/** How many of the 256 bits differ between two hex digests. */
export function bitDistance(a: string, b: string): number {
  let bits = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i += 2) {
    let x = Number.parseInt(a.slice(i, i + 2), 16) ^ Number.parseInt(b.slice(i, i + 2), 16);
    while (x !== 0) {
      bits += x & 1;
      x >>= 1;
    }
  }
  return bits;
}

/** How many hex digits differ. */
export function digitDistance(a: string, b: string): number {
  let count = 0;
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    if (a[i] !== b[i]) {
      count += 1;
    }
  }
  return count;
}

/** A horizontal bar for a value out of max (decorative: the number is shown next to it). */
export function bar(value: number, max: number, extraClass = ''): HTMLElement {
  const meter = el('progress', { class: extraClass === '' ? 'bar' : `bar ${extraClass}`, max: Math.max(1, max), 'aria-hidden': 'true' });
  meter.value = Math.max(0, Math.min(value, max));
  return meter;
}

/** A full digest that wraps on narrow screens, with a copy button. */
export function copyableDigest(hex: string, id: string): HTMLSpanElement {
  return el('span', { class: 'hash wrap' }, el('span', { class: 'mono', id }, hex), copyButton(hex));
}
