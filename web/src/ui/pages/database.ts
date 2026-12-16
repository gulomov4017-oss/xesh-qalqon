// Database page: where the list comes from (manifest, seal, licences) and
// the live state of the C++ SignatureTable that holds it: buckets, load
// factor, chain lengths against the Poisson model, rehash count and the
// measured lookup time.

import type { DbLoaded, LookupTiming, TableReport } from '../../scan/scan-client';
import { LICENCE_FILES, type DbState, type DbStore } from '../db-state';
import { el, replaceChildren, type Child } from '../dom';
import { formatBytes, formatFixed, formatInteger, isoDayFromUnix, type Lang } from '../format';
import { currentLang, t } from '../i18n/i18n';
import { icon } from '../icons';
import { focusKeyOf, restoreFocus } from '../view';
import { bar, card, copyableDigest, facts, failureText, pageShell } from './common';

export interface TableReporter {
  tableReport(): Promise<TableReport>;
  timeLookups(iterations: number): Promise<LookupTiming>;
}

const TIMING_ITERATIONS = 1_000_000;
const PIPELINE_DOC = 'https://github.com/gulomov4017-oss/xesh-qalqon/blob/main/docs/db-pipeline.md#the-auth-key';

/** Measurements belong to one loaded database; a new database clears them. */
const state = {
  loaded: null as DbLoaded | null,
  report: null as TableReport | null,
  /** Errors are kept as they came: their text follows the interface language. */
  reportError: null as unknown,
  reportPending: false,
  timing: null as LookupTiming | null,
  timingError: null as unknown,
  timingBusy: false,
};

function resetFor(loaded: DbLoaded | null): void {
  if (state.loaded !== loaded) {
    state.loaded = loaded;
    state.report = null;
    state.reportError = null;
    state.reportPending = false;
    state.timing = null;
    state.timingError = null;
  }
}

/** Poisson model: how many of m buckets should hold exactly k of n random keys. */
export function poissonBuckets(buckets: number, alpha: number, slots: number): number[] {
  const out: number[] = [];
  let term = Math.exp(-alpha);
  let total = 0;
  for (let k = 0; k < slots - 1; k += 1) {
    out.push(buckets * term);
    total += term;
    term = (term * alpha) / (k + 1);
  }
  // The last slot is "k or more": whatever is left.
  out.push(buckets * Math.max(0, 1 - total));
  return out;
}

function percent(part: number, whole: number, lang: Lang): string {
  return formatFixed(whole === 0 ? 0 : (100 * part) / whole, 1, lang);
}

export class DatabasePage {
  readonly #client: TableReporter;
  readonly #db: DbStore;
  readonly #loadOwn: (file: File) => void;
  #body: HTMLDivElement | null = null;
  #stop: (() => void) | null = null;

  constructor(client: TableReporter, db: DbStore, loadOwn: (file: File) => void) {
    this.#client = client;
    this.#db = db;
    this.#loadOwn = loadOwn;
  }

  mount(container: HTMLElement): void {
    const m = t();
    this.#body = el('div', { class: 'cards' });
    replaceChildren(container, pageShell('database', m.dbTitle, m.dbIntro, this.#body));
    this.#stop = this.#db.subscribe(() => {
      this.#render();
    });
    this.#render();
  }

  unmount(): void {
    this.#stop?.();
    this.#stop = null;
    this.#body = null;
  }

  #render(): void {
    const body = this.#body;
    if (body === null) {
      return;
    }
    const value: DbState = this.#db.value;
    const m = t();
    const focusKey = focusKeyOf(document.activeElement);
    resetFor(value.kind === 'loaded' ? value.loaded : null);
    if (value.kind === 'loading') {
      replaceChildren(body, el('p', { class: 'muted', role: 'status' }, m.dbLoading), this.#ownCard());
      return;
    }
    if (value.kind === 'failed') {
      replaceChildren(
        body,
        el('p', { class: 'err-text', role: 'alert' }, icon('could-not-check'), m.dbFailed, ' ', m.dbReason(value.code)),
        this.#ownCard(),
      );
      return;
    }
    replaceChildren(body, this.#listCard(value), this.#tableCard(), this.#speedCard(), this.#ownCard());
    restoreFocus(body, focusKey);
    if (state.report === null && state.reportError === null && !state.reportPending) {
      void this.#fetchReport(value.loaded);
    }
  }

  // --- the list ---------------------------------------------------------------

  #listCard(value: Extract<DbState, { kind: 'loaded' }>): HTMLElement {
    const m = t();
    const lang = currentLang();
    const { info, manifest, loadMs } = value.loaded;
    const own = value.fromFile;
    const shown = own ? null : manifest;

    let kind: string | null = null;
    if (info.sample) {
      kind = m.dbKindSample;
    } else if (own) {
      kind = m.dbKindFile;
    } else if (shown?.snapshotUntil != null) {
      kind = m.dbSnapshot(shown.snapshotUntil);
    } else if (shown?.windowDays != null) {
      kind = m.dbKindWindow(shown.windowDays);
    }
    const generated = shown !== null ? shown.generatedAt.replace('T', ' ').replace('Z', '') : isoDayFromUnix(info.generatedAt);
    const range = shown?.firstSeen ?? null;

    const list = facts([
      [m.dbSourceLabel, info.source],
      kind === null ? null : [m.dbKind, kind],
      range === null ? null : [m.dbFirstSeenRange, `${range.from} — ${range.to}`],
      generated === null ? null : [m.dbGenerated, generated],
      [m.dbEntries, formatInteger(info.entryCount, lang)],
      [m.dbFamilies, formatInteger(info.familyCount, lang)],
      shown === null ? null : [m.dbSize, formatBytes(shown.bytes, lang)],
      [m.dbFormat, String(info.formatVersion)],
      [m.dbLoadTime, `${formatInteger(Math.round(loadMs), lang)} ms`],
      shown === null ? null : [m.dbFileSha, copyableDigest(shown.sha256, 'db-sha256')],
      [m.dbSeal, copyableDigest(info.integrity, 'db-seal')],
    ]);

    const extra: Child[] = [];
    if (info.sample) {
      extra.push(el('p', { class: 'warn' }, m.dbSample));
    }
    extra.push(el('p', { class: 'note' }, m.dbSealNote));
    if (shown === null) {
      extra.push(el('p', { class: 'note' }, m.dbNoManifest));
    } else {
      const files = el(
        'p',
        { class: 'db-links' },
        `${m.dbFiles}: `,
        el('a', { href: 'db/manifest.json' }, 'manifest.json'),
        ' · ',
        el('a', { href: `db/${shown.file}` }, shown.file),
      );
      const licence = LICENCE_FILES[info.source];
      if (licence !== undefined) {
        files.append(' · ', el('a', { href: licence.notice }, m.dbNotice), ' · ', el('a', { href: licence.licence }, m.dbLicence));
      }
      extra.push(files);
      if (shown.attribution !== null) {
        const { text, url } = shown.attribution;
        extra.push(
          el(
            'p',
            { class: 'attribution' },
            url.startsWith('https://')
              ? el('a', { href: url, target: '_blank', rel: 'noopener noreferrer', referrerpolicy: 'no-referrer' }, text, icon('external', 'ext'))
              : text,
          ),
        );
      }
      extra.push(el('p', { class: 'note' }, m.dbVerify), el('pre', { class: 'cmd' }, el('code', {}, `sha256sum ${shown.file}`)));
    }
    return card('db-list', m.dbListTitle, list, ...extra);
  }

  // --- the live table ---------------------------------------------------------

  async #fetchReport(loaded: DbLoaded): Promise<void> {
    state.reportPending = true;
    try {
      const report = await this.#client.tableReport();
      if (state.loaded === loaded) {
        state.report = report;
      }
    } catch (error: unknown) {
      if (state.loaded === loaded) {
        state.reportError = error;
      }
    } finally {
      if (state.loaded === loaded) {
        state.reportPending = false;
      }
    }
    this.#render();
  }

  #tableCard(): HTMLElement {
    const m = t();
    const lang = currentLang();
    const report = state.report;
    if (report === null) {
      const text = state.reportError === null ? m.working : failureText(state.reportError);
      return card('db-table', m.dbTableTitle, el('p', { class: 'muted', role: 'status' }, text));
    }
    const s = report.stats;
    const alpha = s.loadFactor;
    const theoryEmpty = 100 * Math.exp(-alpha);
    const list = facts(
      [
        [m.statBuckets, el('span', { id: 'stat-buckets' }, formatInteger(s.buckets, lang))],
        [m.statEntries, el('span', { id: 'stat-entries' }, formatInteger(s.entries, lang))],
        [m.statLoad, el('span', { id: 'stat-load' }, formatFixed(alpha, 3, lang))],
        [m.statEmpty, m.statEmptyValue(formatInteger(s.emptyBuckets, lang), percent(s.emptyBuckets, s.buckets, lang), formatFixed(theoryEmpty, 1, lang))],
        [m.statLongest, el('span', { id: 'stat-longest' }, formatInteger(s.longestChain, lang))],
        [m.statAverageChain, formatFixed(s.averageChain, 2, lang)],
        [m.statProbes, m.statProbesValue(formatFixed(s.averageProbes, 2, lang), formatFixed(1 + alpha / 2, 2, lang))],
        [m.statRehash, el('span', { id: 'stat-rehash' }, formatInteger(s.rehashCount, lang))],
        [m.statMemory, formatBytes(s.memoryBytes, lang)],
      ],
      'stats',
    );
    return card(
      'db-table',
      m.dbTableTitle,
      el('p', {}, m.dbTableIntro),
      list,
      s.rehashCount === 0 ? el('p', { class: 'note' }, m.statRehashNote) : null,
      el('h3', {}, m.histTitle),
      el('p', {}, m.histIntro),
      this.#histogram(report),
    );
  }

  #histogram(report: TableReport): HTMLElement {
    const m = t();
    const lang = currentLang();
    const slots = report.histogram.length;
    const theory = poissonBuckets(report.stats.buckets, report.stats.loadFactor, slots);
    const max = Math.max(1, ...report.histogram, ...theory);
    const tbody = el('tbody', { id: 'histogram' });
    report.histogram.forEach((count, length) => {
      const expected = theory[length] ?? 0;
      tbody.append(
        el(
          'tr',
          {},
          el('th', { scope: 'row', class: 'num' }, length === slots - 1 ? m.histLast(length) : formatInteger(length, lang)),
          el('td', { class: 'num' }, formatInteger(count, lang)),
          el('td', { class: 'bars' }, bar(count, max), bar(expected, max, 'theory')),
          el('td', { class: 'num muted' }, formatInteger(Math.round(expected), lang)),
        ),
      );
    });
    return el(
      'div',
      { class: 'tablewrap plain' },
      el(
        'table',
        { class: 'grid hist' },
        el('caption', { class: 'sr' }, m.histTitle),
        el(
          'thead',
          {},
          el(
            'tr',
            {},
            el('th', { scope: 'col', class: 'num' }, m.histLength),
            el('th', { scope: 'col', class: 'num' }, m.histActual),
            el('th', { scope: 'col' }, el(
                'span',
                { class: 'legend' },
                el('span', {}, el('i', { class: 'swatch' }), m.histActual),
                el('span', {}, el('i', { class: 'swatch theory' }), m.histTheory),
              )),
            el('th', { scope: 'col', class: 'num' }, m.histTheory),
          ),
        ),
        tbody,
      ),
    );
  }

  // --- lookup speed -------------------------------------------------------------

  #speedCard(): HTMLElement {
    const m = t();
    const lang = currentLang();
    // aria-disabled instead of disabled: the button keeps keyboard focus while it runs.
    const button = el(
      'button',
      { type: 'button', class: 'btn', id: 'speed-run', 'aria-disabled': state.timingBusy ? 'true' : null, 'data-focus': 'speed-run' },
      m.speedRun,
    );
    const output = el('p', { class: 'result-line', id: 'speed-result', role: 'status' });
    if (state.timingBusy) {
      output.append(m.working);
    } else if (state.timing !== null) {
      const { hitNs, missNs, iterations } = state.timing;
      output.append(m.speedResult(formatFixed(hitNs, 0, lang), formatFixed(missNs, 0, lang), iterations));
    } else if (state.timingError !== null) {
      output.append(failureText(state.timingError));
    }
    button.addEventListener('click', () => {
      if (!state.timingBusy) {
        void this.#measure();
      }
    });
    return card('db-speed', m.speedTitle, el('p', {}, m.speedIntro), el('div', { class: 'actions' }, button), output);
  }

  async #measure(): Promise<void> {
    const loaded = state.loaded;
    state.timingBusy = true;
    state.timingError = null;
    this.#render();
    try {
      const timing = await this.#client.timeLookups(TIMING_ITERATIONS);
      if (state.loaded === loaded) {
        state.timing = timing;
      }
    } catch (error: unknown) {
      state.timingError = error;
    } finally {
      state.timingBusy = false;
    }
    this.#render();
  }

  // --- your own database --------------------------------------------------------

  #ownCard(): HTMLElement {
    const m = t();
    const input = el('input', { type: 'file', accept: '.bin', class: 'sr', tabindex: -1, 'aria-hidden': 'true' });
    const button = el(
      'button',
      { type: 'button', class: 'btn', disabled: this.#db.value.kind === 'loading', 'data-focus': 'db-own-page' },
      icon('folder'),
      m.dbLoadOwn,
    );
    button.addEventListener('click', () => {
      input.click();
    });
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      input.value = '';
      if (file !== undefined) {
        this.#loadOwn(file);
      }
    });
    return card(
      'db-own',
      m.ownTitle,
      el('p', {}, m.ownText),
      el('div', { class: 'actions' }, button, input),
      el('p', {}, el('a', { href: PIPELINE_DOC, target: '_blank', rel: 'noopener noreferrer', referrerpolicy: 'no-referrer' }, m.ownHow, icon('external', 'ext'))),
    );
  }
}
