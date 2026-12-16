// Lab: three small experiments about hash lookups.
//  (a) change one byte: the digest changes completely, so the file is no
//      longer found (text, or an in-memory copy of the reader's own file);
//  (b) HashDoS: "Aa"/"BB" strings that all share one polynomial hash
//      (XeshJadval's h*31+c) against bucketing by the SHA-256 digest;
//  (c) the EICAR self-test: instructions and a link to eicar.org. The EICAR
//      file itself is never part of this site, only its SHA-256.
// Every hash and table here is computed by the C++ engine in the worker.

import type { HashDosResult } from '../../core/engine';
import type { ScanClient } from '../../scan/scan-client';
import type { FileResult } from '../../scan/scan-engine';
import type { DbStore } from '../db-state';
import { el, replaceChildren, type Child } from '../dom';
import { formatFixed, formatInteger } from '../format';
import { currentLang, t } from '../i18n/i18n';
import { icon } from '../icons';
import { breakable, focusKeyOf, restoreFocus, statusBadge } from '../view';
import {
  bar,
  bitDistance,
  bulletList,
  card,
  copyableDigest,
  diffHash,
  digitDistance,
  facts,
  failureText,
  pageShell,
  scanBlob,
} from './common';

/** SHA-256 of the 68-byte EICAR test file (the file is not part of this site). */
export const EICAR_SHA256 = '275a021bbfb6489e54d471899f7db9d1663fc695ec2fe2a2c4538aabf651fd0f';
const EICAR_PAGE = 'https://www.eicar.org/download-anti-malware-testfile/';
export const DOS_BLOCK_CHOICES = [4, 8, 10, 12, 14, 16] as const;
const DOS_DEFAULT_BLOCKS = 12;
const DEFAULT_ORIGINAL = 'XeshQalqon';
const DEFAULT_CHANGED = 'XeshQalqom';
const TYPING_DELAY_MS = 200;

interface Pair {
  readonly original: FileResult;
  readonly changed: FileResult;
}

interface FilePair extends Pair {
  readonly name: string;
  /** 1-based, for people. */
  readonly offset: number;
  readonly before: number;
  readonly after: number;
}

/** Survives page changes and language switches. */
const state = {
  original: DEFAULT_ORIGINAL,
  changed: DEFAULT_CHANGED,
  text: null as Pair | null,
  textError: null as unknown,
  file: null as FilePair | null,
  fileEmpty: false,
  fileError: null as unknown,
  fileBusy: false,
  dosBlocks: DOS_DEFAULT_BLOCKS as number,
  dos: null as HashDosResult | null,
  dosError: null as unknown,
  dosBusy: false,
  /** null: not checked yet (or no database). */
  eicarInDb: null as boolean | null,
};

/** One letter or digit one step on (z → a, 9 → 0): exactly one byte changes. */
export function nudge(char: string): string {
  const code = char.charCodeAt(0);
  const step = (first: number, count: number): string => String.fromCharCode(first + ((code - first + 1) % count));
  if (code >= 97 && code <= 122) {
    return step(97, 26);
  }
  if (code >= 65 && code <= 90) {
    return step(65, 26);
  }
  if (code >= 48 && code <= 57) {
    return step(48, 10);
  }
  return 'x';
}

/** Changes one ASCII letter or digit of the text, at a random place. */
export function changeOneByte(text: string, random: () => number = Math.random): string {
  const places: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    if (/[A-Za-z0-9]/.test(text.charAt(i))) {
      places.push(i);
    }
  }
  if (places.length === 0) {
    return `${text}x`;
  }
  const at = places[Math.floor(random() * places.length) % places.length] ?? 0;
  return text.slice(0, at) + nudge(text.charAt(at)) + text.slice(at + 1);
}

function hex(byte: number): string {
  return `0x${byte.toString(16).padStart(2, '0')}`;
}

function verdictBadge(result: FileResult): Child {
  if (result.verdict === 'known-malicious' || result.verdict === 'not-in-list') {
    return statusBadge(result.verdict);
  }
  return result.errorCode === 'no-database' ? el('span', { class: 'muted' }, t().needsDatabase) : statusBadge('could-not-check');
}

export class LabPage {
  readonly #client: ScanClient;
  readonly #db: DbStore;
  #textOut: HTMLDivElement | null = null;
  #fileOut: HTMLDivElement | null = null;
  #dosOut: HTMLDivElement | null = null;
  #eicarOut: HTMLParagraphElement | null = null;
  #timer: number | undefined;
  #stop: (() => void) | null = null;

  constructor(client: ScanClient, db: DbStore) {
    this.#client = client;
    this.#db = db;
  }

  mount(container: HTMLElement): void {
    const m = t();
    this.#textOut = el('div', { class: 'compare', id: 'byte-text-out', 'aria-live': 'polite' });
    this.#fileOut = el('div', { class: 'compare', id: 'byte-file-out', 'aria-live': 'polite' });
    this.#dosOut = el('div', { class: 'dos-out', id: 'dos-out', 'aria-live': 'polite' });
    this.#eicarOut = el('p', { class: 'result-line', id: 'eicar-status', role: 'status' });
    replaceChildren(container, pageShell('lab', m.labTitle, m.labIntro, this.#byteCard(), this.#dosCard(), this.#eicarCard()));
    this.#renderText();
    this.#renderFile();
    this.#renderDos();
    this.#renderEicar();
    // Results depend on the database: check again when it changes.
    this.#stop = this.#db.subscribe(() => {
      void this.#compareText();
      void this.#checkEicar();
    });
    void this.#compareText();
    void this.#checkEicar();
  }

  unmount(): void {
    window.clearTimeout(this.#timer);
    this.#stop?.();
    this.#stop = null;
    this.#textOut = null;
    this.#fileOut = null;
    this.#dosOut = null;
    this.#eicarOut = null;
  }

  // --- (a) one byte -------------------------------------------------------------------

  #byteCard(): HTMLElement {
    const m = t();
    const original = el('input', { type: 'text', id: 'byte-original', value: state.original, autocomplete: 'off', spellcheck: 'false' });
    const changed = el('input', { type: 'text', id: 'byte-changed', value: state.changed, autocomplete: 'off', spellcheck: 'false' });
    const later = (): void => {
      window.clearTimeout(this.#timer);
      this.#timer = window.setTimeout(() => {
        void this.#compareText();
      }, TYPING_DELAY_MS);
    };
    original.addEventListener('input', () => {
      state.original = original.value;
      later();
    });
    changed.addEventListener('input', () => {
      state.changed = changed.value;
      later();
    });
    const flip = el('button', { type: 'button', class: 'btn', id: 'byte-flip' }, m.byteFlip);
    flip.addEventListener('click', () => {
      state.changed = changeOneByte(state.original);
      changed.value = state.changed;
      void this.#compareText();
    });

    const fileInput = el('input', { type: 'file', class: 'sr', tabindex: -1, 'aria-hidden': 'true', id: 'byte-file' });
    const pick = el('button', { type: 'button', class: 'btn', id: 'byte-pick', 'data-focus': 'byte-pick' }, icon('file'), m.byteFilePick);
    pick.addEventListener('click', () => {
      fileInput.click();
    });
    fileInput.addEventListener('change', () => {
      const file = fileInput.files?.[0];
      fileInput.value = '';
      if (file !== undefined) {
        void this.#compareFile(file);
      }
    });

    return card(
      'byte',
      m.byteTitle,
      el('p', {}, m.byteIntro),
      el(
        'div',
        { class: 'pair' },
        el('div', {}, el('label', { class: 'field', for: 'byte-original' }, m.byteOriginal), original),
        el('div', {}, el('label', { class: 'field', for: 'byte-changed' }, m.byteChanged), changed),
      ),
      el('div', { class: 'actions' }, flip),
      this.#textOut,
      el('h3', {}, m.byteFileTitle),
      el('p', {}, m.byteFileIntro),
      el('div', { class: 'actions' }, pick, fileInput),
      this.#fileOut,
    );
  }

  async #compareText(): Promise<void> {
    const encoder = new TextEncoder();
    const original = state.original;
    const changed = state.changed;
    try {
      const a = await scanBlob(this.#client, new Blob([encoder.encode(original)]));
      const b = await scanBlob(this.#client, new Blob([encoder.encode(changed)]));
      // Typing went on meanwhile: a newer comparison will follow.
      if (original !== state.original || changed !== state.changed) {
        return;
      }
      state.text = { original: a, changed: b };
      state.textError = null;
    } catch (error: unknown) {
      state.textError = error;
    }
    this.#renderText();
  }

  #renderText(): void {
    const out = this.#textOut;
    if (out === null) {
      return;
    }
    if (state.textError !== null) {
      replaceChildren(out, el('p', { class: 'err-text' }, failureText(state.textError)));
      return;
    }
    const pair = state.text;
    replaceChildren(out, pair === null ? null : this.#pairView(pair, t().byteOriginal, t().byteChanged, 'text'));
  }

  #pairView(pair: Pair, firstLabel: Child, secondLabel: Child, id: string): DocumentFragment {
    const m = t();
    const a = pair.original.sha256 ?? '';
    const b = pair.changed.sha256 ?? '';
    const fragment = document.createDocumentFragment();
    fragment.append(
      facts(
        [
          [firstLabel, el('span', { class: 'variant' }, el('span', { class: 'mono digest', id: `${id}-sha-a` }, a), verdictBadge(pair.original))],
          [secondLabel, el('span', { class: 'variant' }, el('span', { id: `${id}-sha-b` }, diffHash(a, b)), verdictBadge(pair.changed))],
        ],
        'variants',
      ),
      el('p', { class: 'result-line', id: `${id}-diff` }, a === b ? m.byteSame : m.byteDiff(digitDistance(a, b), bitDistance(a, b))),
    );
    return fragment;
  }

  async #compareFile(file: File): Promise<void> {
    state.fileBusy = true;
    state.fileError = null;
    state.fileEmpty = false;
    this.#renderFile();
    try {
      if (file.size === 0) {
        state.file = null;
        state.fileEmpty = true;
      } else {
        const at = Math.floor(file.size / 2);
        const before = new Uint8Array(await file.slice(at, at + 1).arrayBuffer())[0] ?? 0;
        const after = before ^ 1;
        // A lazy copy: the two slices refer to the file, only one byte is new.
        const copy = new Blob([file.slice(0, at), new Uint8Array([after]), file.slice(at + 1)]);
        const original = await scanBlob(this.#client, file);
        const changed = await scanBlob(this.#client, copy);
        state.file = { name: file.name, offset: at + 1, before, after, original, changed };
      }
    } catch (error: unknown) {
      state.file = null;
      state.fileError = error;
    } finally {
      state.fileBusy = false;
    }
    this.#renderFile();
  }

  #renderFile(): void {
    const out = this.#fileOut;
    if (out === null) {
      return;
    }
    const m = t();
    if (state.fileBusy) {
      replaceChildren(out, el('p', { class: 'muted' }, m.working));
    } else if (state.fileError !== null) {
      replaceChildren(out, el('p', { class: 'err-text' }, failureText(state.fileError)));
    } else if (state.fileEmpty) {
      replaceChildren(out, el('p', { class: 'muted' }, m.byteFileEmpty));
    } else if (state.file === null) {
      replaceChildren(out);
    } else {
      const f = state.file;
      const first = el('span', {}, `${m.byteFileOriginal}: `, el('span', { class: 'fname' }, breakable(f.name)));
      replaceChildren(out, this.#pairView(f, first, m.byteFileChanged(f.offset, hex(f.before), hex(f.after)), 'file'));
    }
  }

  // --- (b) HashDoS --------------------------------------------------------------------

  #dosCard(): HTMLElement {
    const m = t();
    const select = el('select', { id: 'dos-blocks', 'data-focus': 'dos-blocks' });
    for (const blocks of DOS_BLOCK_CHOICES) {
      const option = el('option', { value: blocks }, formatInteger(2 ** blocks, currentLang()));
      option.selected = blocks === state.dosBlocks;
      select.append(option);
    }
    select.addEventListener('change', () => {
      state.dosBlocks = Number(select.value);
    });
    const run = el('button', { type: 'button', class: 'btn primary', id: 'dos-run', 'data-focus': 'dos-run' }, m.dosRun);
    run.addEventListener('click', () => {
      if (!state.dosBusy) {
        void this.#runDos();
      }
    });
    return card(
      'hashdos',
      m.dosTitle,
      el('p', {}, m.dosIntro),
      el('div', { class: 'row inline' }, el('label', { class: 'field', for: 'dos-blocks' }, m.dosBlocks), select, run),
      this.#dosOut,
      el('p', { class: 'note' }, m.dosNote),
    );
  }

  async #runDos(): Promise<void> {
    state.dosBusy = true;
    state.dosError = null;
    this.#renderDos();
    try {
      state.dos = await this.#client.hashDos(state.dosBlocks);
    } catch (error: unknown) {
      state.dosError = error;
    } finally {
      state.dosBusy = false;
    }
    this.#renderDos();
  }

  #renderDos(): void {
    const out = this.#dosOut;
    if (out === null) {
      return;
    }
    const m = t();
    const lang = currentLang();
    const focusKey = focusKeyOf(document.activeElement);
    if (state.dosBusy) {
      replaceChildren(out, el('p', { class: 'muted' }, m.working));
      return;
    }
    if (state.dosError !== null) {
      replaceChildren(out, el('p', { class: 'err-text' }, failureText(state.dosError)));
      return;
    }
    const dos = state.dos;
    if (dos === null) {
      replaceChildren(out);
      return;
    }
    const sample = el('ul', { class: 'chips samples' });
    for (const text of dos.sample) {
      sample.append(el('li', { class: 'chip mono' }, text));
    }
    const p = dos.polynomial;
    const d = dos.digest;
    const rows: readonly [string, number, number, boolean][] = [
      [m.dosKeys, p.keys, d.keys, false],
      [m.dosBuckets, p.buckets, d.buckets, false],
      [m.dosUsed, p.usedBuckets, d.usedBuckets, false],
      [m.dosLongest, p.longestChain, d.longestChain, true],
      [m.dosComparisons, p.totalComparisons, d.totalComparisons, true],
    ];
    const tbody = el('tbody', {});
    for (const [label, poly, digest, withBars] of rows) {
      const max = Math.max(poly, digest, 1);
      tbody.append(
        el(
          'tr',
          {},
          el('th', { scope: 'row' }, label),
          el('td', { class: 'num' }, formatInteger(poly, lang), withBars ? bar(poly, max, 'bad') : null),
          el('td', { class: 'num' }, formatInteger(digest, lang), withBars ? bar(digest, max) : null),
        ),
      );
    }
    const ratio = d.totalComparisons === 0 ? 0 : p.totalComparisons / d.totalComparisons;
    replaceChildren(
      out,
      el('p', {}, m.dosSample(dos.sharedHash)),
      sample,
      el(
        'div',
        { class: 'tablewrap plain' },
        el(
          'table',
          { class: 'grid dos', id: 'dos-table' },
          el('caption', { class: 'sr' }, m.dosTitle),
          el(
            'thead',
            {},
            el('tr', {}, el('th', { scope: 'col' }, m.dosMetric), el('th', { scope: 'col', class: 'num' }, m.dosPoly), el('th', { scope: 'col', class: 'num' }, m.dosDigest)),
          ),
          tbody,
        ),
      ),
      el('p', { class: 'result-line', id: 'dos-ratio' }, m.dosRatio(ratio >= 10 ? formatInteger(Math.round(ratio), lang) : formatFixed(ratio, 1, lang))),
    );
    restoreFocus(out, focusKey);
  }

  // --- (c) EICAR --------------------------------------------------------------------

  #eicarCard(): HTMLElement {
    const m = t();
    return card(
      'eicar',
      m.eicarTitle,
      el('p', {}, m.eicarIntro),
      bulletList(m.eicarSteps, true),
      el(
        'p',
        {},
        el('a', { href: EICAR_PAGE, target: '_blank', rel: 'noopener noreferrer', referrerpolicy: 'no-referrer', id: 'eicar-link' }, m.eicarLink, icon('external', 'ext')),
      ),
      facts([[m.eicarHash, copyableDigest(EICAR_SHA256, 'eicar-sha256')]]),
      this.#eicarOut,
      el('p', {}, el('a', { href: '#/' }, m.eicarScanner, icon('arrow', 'ext'))),
    );
  }

  async #checkEicar(): Promise<void> {
    if (this.#db.value.kind !== 'loaded') {
      state.eicarInDb = null;
      this.#renderEicar();
      return;
    }
    try {
      const [result] = await this.#client.lookup([EICAR_SHA256]);
      state.eicarInDb = result?.valid === true && result.found;
    } catch {
      state.eicarInDb = null;
    }
    this.#renderEicar();
  }

  #renderEicar(): void {
    const out = this.#eicarOut;
    if (out === null) {
      return;
    }
    const m = t();
    if (state.eicarInDb === null) {
      replaceChildren(out);
      out.className = 'result-line';
    } else {
      replaceChildren(out, icon(state.eicarInDb ? 'check' : 'could-not-check'), el('span', {}, state.eicarInDb ? m.eicarInDb : m.eicarNotInDb));
      out.className = state.eicarInDb ? 'result-line ok-text' : 'result-line warn';
    }
  }
}
