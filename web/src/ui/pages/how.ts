// How it works: the journey file → SHA-256 → bucket → match, first in
// words, then with real values from the loaded table ("try it"), then on a
// small table of names that the reader fills in and watches grow (the same
// C++ SignatureTable, starting with 7 buckets).

import type { DemoTable, HashTrace } from '../../core/engine';
import { MAX_DEMO_WORDS } from '../../core/limits';
import type { ScanClient } from '../../scan/scan-client';
import { announce } from '../announce';
import type { DbStore } from '../db-state';
import { el, replaceChildren, type Child } from '../dom';
import { formatBytes, formatFixed, formatInteger } from '../format';
import { currentLang, t } from '../i18n/i18n';
import { icon, type IconName } from '../icons';
import { breakable, focusKeyOf, restoreFocus, shortHash, statusBadge } from '../view';
import { card, facts, failureText, markedHash, pageShell, scanBlob } from './common';

export const DEMO_START_BUCKETS = 7;
/** Longest name in the demo: 16 characters stay under the 64-byte C++ limit. */
const DEMO_MAX_CHARS = 16;
const PRESET_NAMES = ['Ali', 'Vali', 'Gulnora', 'Dilshod', 'Malika', 'Sardor', 'Nodira', 'Jasur', 'Zarina', 'Bekzod'] as const;
const PRESET_STEP = 5;
/** The bucket key is the first 8 bytes: 16 hex digits. */
const KEY_DIGITS = 16;

type Source = { readonly kind: 'text'; readonly bytes: number } | { readonly kind: 'file'; readonly name: string; readonly size: number };

interface Traced {
  readonly source: Source;
  readonly sha256: string;
  /** Null when no database is loaded (the hash is still shown). */
  readonly trace: HashTrace | null;
}

/** Survives page changes and language switches. */
const state = {
  text: '',
  textSet: false,
  traced: null as Traced | null,
  /** Kept as the error itself: its text follows the interface language. */
  traceError: null as unknown,
  traceBusy: false,
  words: [] as string[],
  demo: null as DemoTable | null,
  demoError: null as unknown,
  /** Steps before the last change: the message describes the steps after it. */
  demoFrom: 0,
  demoFull: false,
};

/**
 * What the steps after `from` did, in order: where the newest word went (or
 * that it was a duplicate) and every rehash on the way.
 */
function messagesFor(demo: DemoTable, from: number): string[] {
  const m = t();
  const lang = currentLang();
  const fresh = demo.steps.slice(from);
  const out: string[] = [];
  fresh.forEach((step, index) => {
    if (index === fresh.length - 1) {
      const word = state.words[step.word] ?? '';
      out.push(
        step.duplicate
          ? m.demoDuplicate(word)
          : m.demoStep(word, step.sha256.slice(0, 8), formatInteger(step.buckets, lang), formatInteger(step.bucket, lang)),
      );
    }
    if (step.grewTo > 0) {
      out.push(m.demoRehash(formatInteger(step.buckets, lang), formatInteger(step.grewTo, lang)));
    }
  });
  return out;
}

export class HowPage {
  readonly #client: ScanClient;
  readonly #db: DbStore;
  #traceOut: HTMLDivElement | null = null;
  #demoOut: HTMLDivElement | null = null;
  #demoInput: HTMLInputElement | null = null;
  #stop: (() => void) | null = null;

  constructor(client: ScanClient, db: DbStore) {
    this.#client = client;
    this.#db = db;
  }

  mount(container: HTMLElement): void {
    const m = t();
    if (!state.textSet) {
      state.text = m.tryDefault;
    }
    this.#traceOut = el('div', { class: 'trace', id: 'trace', 'aria-live': 'polite' });
    this.#demoOut = el('div', { class: 'demo-out' });
    replaceChildren(
      container,
      pageShell('how', m.howTitle, m.howIntro, this.#journey(), this.#tryCard(), this.#demoCard(), this.#whyCard()),
    );
    this.#renderTrace();
    this.#renderDemo();
    // A new database changes the buckets: trace the same input again.
    this.#stop = this.#db.subscribe((value) => {
      if (value.kind === 'loaded' && state.traced?.source.kind === 'text') {
        void this.#traceText();
      }
    });
  }

  unmount(): void {
    this.#stop?.();
    this.#stop = null;
    this.#traceOut = null;
    this.#demoOut = null;
    this.#demoInput = null;
  }

  // --- the journey --------------------------------------------------------------

  #journey(): HTMLElement {
    const m = t();
    const steps: readonly [IconName, string, string][] = [
      ['file', m.step1Title, m.step1],
      ['hash', m.step2Title, m.step2],
      ['database', m.step3Title, m.step3],
      ['check', m.step4Title, m.step4],
    ];
    const list = el('ol', { class: 'journey' });
    for (const [name, title, text] of steps) {
      list.append(el('li', {}, el('span', { class: 'step-icon' }, icon(name)), el('h3', {}, title), el('p', {}, text)));
    }
    return card('journey', m.journeyTitle, list);
  }

  // --- try it -------------------------------------------------------------------

  #tryCard(): HTMLElement {
    const m = t();
    const input = el('input', { type: 'text', id: 'try-text', value: state.text, autocomplete: 'off', spellcheck: 'false', 'data-focus': 'try-text' });
    input.addEventListener('input', () => {
      state.text = input.value;
      state.textSet = true;
    });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        void this.#traceText();
      }
    });
    const run = el('button', { type: 'button', class: 'btn primary', id: 'try-run', 'data-focus': 'try-run' }, icon('arrow'), m.tryRunText);
    run.addEventListener('click', () => {
      void this.#traceText();
    });
    const fileInput = el('input', { type: 'file', class: 'sr', tabindex: -1, 'aria-hidden': 'true', id: 'try-file' });
    const pick = el('button', { type: 'button', class: 'btn', id: 'try-pick', 'data-focus': 'try-pick' }, icon('file'), m.tryPickFile);
    pick.addEventListener('click', () => {
      fileInput.click();
    });
    fileInput.addEventListener('change', () => {
      const file = fileInput.files?.[0];
      fileInput.value = '';
      if (file !== undefined) {
        void this.#trace({ kind: 'file', name: file.name, size: file.size }, file);
      }
    });
    return card(
      'try',
      m.tryTitle,
      el('p', {}, m.tryIntro),
      el('label', { class: 'field', for: 'try-text' }, m.tryTextLabel),
      el('div', { class: 'row' }, input, run),
      el('div', { class: 'actions' }, pick, fileInput),
      this.#traceOut,
    );
  }

  async #traceText(): Promise<void> {
    const bytes = new TextEncoder().encode(state.text);
    await this.#trace({ kind: 'text', bytes: bytes.length }, new Blob([bytes]));
  }

  async #trace(source: Source, blob: Blob): Promise<void> {
    state.traceBusy = true;
    state.traceError = null;
    this.#renderTrace();
    try {
      const result = await scanBlob(this.#client, blob);
      if (result.sha256 === null) {
        throw Object.assign(new Error('read failed'), { code: result.errorCode ?? 'read-failed' });
      }
      let trace: HashTrace | null = null;
      try {
        trace = await this.#client.trace(result.sha256);
      } catch (error: unknown) {
        if (!(typeof error === 'object' && error !== null && 'code' in error && error.code === 'no-database')) {
          throw error;
        }
      }
      state.traced = { source, sha256: result.sha256, trace };
    } catch (error: unknown) {
      state.traced = null;
      state.traceError = error;
    } finally {
      state.traceBusy = false;
    }
    this.#renderTrace();
  }

  #renderTrace(): void {
    const out = this.#traceOut;
    if (out === null) {
      return;
    }
    const m = t();
    const lang = currentLang();
    if (state.traceBusy) {
      replaceChildren(out, el('p', { class: 'muted' }, m.working));
      return;
    }
    if (state.traceError !== null) {
      replaceChildren(out, el('p', { class: 'err-text' }, failureText(state.traceError)));
      return;
    }
    const traced = state.traced;
    if (traced === null) {
      replaceChildren(out);
      return;
    }
    const source: Child =
      traced.source.kind === 'text'
        ? m.tryInputText(traced.source.bytes)
        : el('span', {}, el('span', { class: 'fname' }, breakable(traced.source.name)), ` · ${formatBytes(traced.source.size, lang)}`);
    const trace = traced.trace;
    if (trace === null) {
      replaceChildren(
        out,
        facts([
          [`1 · ${m.tryInput}`, source],
          ['2 · SHA-256', markedHash(traced.sha256, KEY_DIGITS)],
        ], 'steps'),
        el('p', { class: 'warn' }, m.tryNoDatabase),
      );
      return;
    }
    const found = trace.result.valid && trace.result.found;
    replaceChildren(
      out,
      facts(
        [
          [`1 · ${m.tryInput}`, source],
          ['2 · SHA-256', markedHash(trace.sha256, KEY_DIGITS)],
          [m.tryKey, el('span', { class: 'mono' }, el('mark', { class: 'key' }, trace.bucketKeyHex), ` = ${trace.bucketKey}`)],
          [
            `3 · ${m.tryBucket}`,
            el('span', { class: 'mono', id: 'trace-bucket' }, m.tryBucketValue(trace.bucketKey, String(trace.buckets), String(trace.bucket))),
          ],
          [`4 · ${m.tryChain}`, this.#chain(trace)],
          [m.tryResult, el('span', { id: 'trace-result' }, statusBadge(found ? 'known-malicious' : 'not-in-list'), found && trace.result.family !== null ? el('span', { class: 'family' }, breakable(trace.result.family)) : null)],
        ],
        'steps',
      ),
    );
  }

  #chain(trace: HashTrace): HTMLElement {
    const m = t();
    if (trace.chain.length === 0) {
      return el('span', { class: 'muted' }, m.tryChainEmpty);
    }
    const list = el('ol', { class: 'chain', id: 'trace-chain' });
    trace.chain.forEach((digest, index) => {
      const hit = index + 1 === trace.position;
      list.append(el('li', { class: hit ? 'hit' : '' }, el('span', { class: 'mono', title: digest }, shortHash(digest))));
    });
    const comparisons = trace.position > 0 ? trace.position : trace.chain.length;
    return el(
      'div',
      {},
      list,
      el('p', { class: 'muted' }, m.tryChainCount(trace.chain.length, comparisons)),
      trace.chainTruncated ? el('p', { class: 'muted' }, m.tryChainMore) : null,
    );
  }

  // --- the phone book -------------------------------------------------------------

  #demoCard(): HTMLElement {
    const m = t();
    const input = el('input', {
      type: 'text',
      id: 'demo-word',
      maxlength: DEMO_MAX_CHARS,
      autocomplete: 'off',
      spellcheck: 'false',
      'data-focus': 'demo-word',
    });
    this.#demoInput = input;
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        this.#addTyped();
      }
    });
    const add = el('button', { type: 'button', class: 'btn primary', id: 'demo-add', 'data-focus': 'demo-add' }, m.demoAdd);
    add.addEventListener('click', () => {
      this.#addTyped();
    });
    const more = el('button', { type: 'button', class: 'btn', id: 'demo-more', 'data-focus': 'demo-more' }, m.demoAddMany(PRESET_STEP));
    more.addEventListener('click', () => {
      const next: string[] = PRESET_NAMES.filter((name) => !state.words.includes(name)).slice(0, PRESET_STEP);
      // After the list runs out, numbered names keep the table growing.
      for (let i = next.length; i < PRESET_STEP; i += 1) {
        next.push(`${m.demoLabel} ${String(state.words.length + i + 1)}`);
      }
      void this.#setWords([...state.words, ...next]);
    });
    const reset = el('button', { type: 'button', class: 'btn ghost', id: 'demo-clear', 'data-focus': 'demo-clear' }, m.demoClear);
    reset.addEventListener('click', () => {
      void this.#setWords([]);
    });
    return card(
      'demo',
      m.demoTitle,
      el('p', {}, m.demoIntro),
      el('label', { class: 'field', for: 'demo-word' }, m.demoLabel),
      el('div', { class: 'row' }, input, add),
      el('div', { class: 'actions' }, more, reset),
      this.#demoOut,
    );
  }

  #addTyped(): void {
    const input = this.#demoInput;
    if (input === null) {
      return;
    }
    const word = input.value.trim().slice(0, DEMO_MAX_CHARS);
    if (word === '') {
      input.focus();
      return;
    }
    input.value = '';
    void this.#setWords([...state.words, word]);
  }

  async #setWords(words: string[]): Promise<void> {
    if (words.length > MAX_DEMO_WORDS) {
      state.demoFull = true;
      this.#renderDemo();
      announce(t().demoFull(MAX_DEMO_WORDS));
      return;
    }
    const before = state.words.length;
    try {
      const demo = words.length === 0 ? null : await this.#client.demoTable(words, DEMO_START_BUCKETS);
      state.words = words;
      state.demo = demo;
      state.demoError = null;
      state.demoFull = false;
      state.demoFrom = Math.min(before, words.length);
    } catch (error: unknown) {
      state.demoError = error;
    }
    this.#renderDemo();
    const messages = state.demo === null ? [] : messagesFor(state.demo, state.demoFrom);
    if (messages.length > 0) {
      announce(messages.join(' '));
    }
  }

  #renderDemo(): void {
    const out = this.#demoOut;
    if (out === null) {
      return;
    }
    const m = t();
    const lang = currentLang();
    const focusKey = focusKeyOf(document.activeElement);
    const demo = state.demo;
    const notes: Child[] = [
      state.demoFull ? el('p', { class: 'warn' }, m.demoFull(MAX_DEMO_WORDS)) : null,
      state.demoError === null ? null : el('p', { class: 'err-text' }, failureText(state.demoError)),
    ];
    if (demo === null) {
      replaceChildren(out, el('p', { class: 'muted', id: 'demo-summary' }, m.demoEmpty), ...notes);
      restoreFocus(out, focusKey);
      return;
    }
    const messages = messagesFor(demo, state.demoFrom);
    const s = demo.stats;
    const newest = demo.steps.at(-1);
    const newestWord = newest !== undefined && !newest.duplicate ? newest.word : -1;
    const grid = el('ol', { class: 'buckets', id: 'demo-buckets', 'aria-label': m.demoBucketsLabel });
    demo.chains.forEach((chain, index) => {
      const chips = el('span', { class: 'chips' });
      for (const word of chain) {
        chips.append(el('span', { class: word === newestWord ? 'chip new' : 'chip' }, state.words[word] ?? ''));
      }
      grid.append(
        el(
          'li',
          { class: chain.length === 0 ? 'bucket empty' : 'bucket' },
          el('span', { class: 'sr' }, `${m.demoBucket(index)}:`),
          el('span', { class: 'idx', 'aria-hidden': 'true' }, String(index)),
          chips,
        ),
      );
    });
    replaceChildren(
      out,
      el(
        'p',
        { class: 'result-line mono', id: 'demo-summary' },
        m.demoSummary(
          formatInteger(s.entries, lang),
          formatInteger(s.buckets, lang),
          formatFixed(s.loadFactor, 2, lang),
          formatInteger(s.longestChain, lang),
          formatInteger(s.rehashCount, lang),
        ),
      ),
      messages.length === 0 ? null : el('div', { class: 'demo-msg', id: 'demo-message' }, ...messages.map((text) => el('p', {}, text))),
      ...notes,
      grid,
    );
    restoreFocus(out, focusKey);
  }

  // --- why SHA-256 is the key -----------------------------------------------------------

  #whyCard(): HTMLElement {
    const m = t();
    return card('why', m.whyTitle, el('p', {}, m.whyText), el('p', {}, el('a', { href: '#/lab' }, m.whyLink, icon('arrow', 'ext'))));
  }
}
