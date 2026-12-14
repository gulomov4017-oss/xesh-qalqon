// The scanner page's state, without any DOM: the list of files, their
// status, the counts behind the filters, and the running jobs. The page
// subscribes to events and redraws only what changed. Tested with a fake
// scanner in test/unit/scan-session.test.ts.

import type { JobSummary } from '../scan/protocol';
import type { ScanHandlers, ScanJob } from '../scan/scan-client';
import type { FileResult, ReadableBlob, ScanErrorCode } from '../scan/scan-engine';
import type { ResultStatus } from './report';

/** What the session needs from ScanClient. */
export interface Scanner {
  scan(files: readonly { id: number; file: ReadableBlob }[], handlers?: ScanHandlers): ScanJob;
}

export type ItemStatus = 'queued' | 'scanning' | ResultStatus;

export interface ScanItem {
  readonly id: number;
  /** Untrusted text (from the file system): display with textContent only. */
  readonly path: string;
  readonly size: number;
  readonly status: ItemStatus;
  readonly bytesDone: number;
  readonly mbPerSecond: number | null;
  readonly sha256: string | null;
  readonly family: string | null;
  readonly firstSeen: string | null;
  readonly reason: ScanErrorCode | null;
}

type MutableItem = { -readonly [K in keyof ScanItem]: ScanItem[K] };

export interface Counts {
  readonly total: number;
  readonly finished: number;
  readonly knownMalicious: number;
  readonly notInList: number;
  readonly couldNotCheck: number;
  readonly bytesTotal: number;
  readonly bytesFinished: number;
}

export type SessionEvent =
  | { readonly type: 'added'; readonly items: readonly ScanItem[] }
  | { readonly type: 'progress'; readonly item: ScanItem }
  | { readonly type: 'result'; readonly item: ScanItem }
  | { readonly type: 'finished'; readonly cancelled: boolean }
  | { readonly type: 'cleared' };

export type Listener = (event: SessionEvent) => void;

export function isFinal(status: ItemStatus): status is ResultStatus {
  return status !== 'queued' && status !== 'scanning';
}

function statusOf(result: FileResult): ResultStatus {
  switch (result.verdict) {
    case 'known-malicious':
      return 'known-malicious';
    case 'not-in-list':
      return 'not-in-list';
    case 'error':
      return 'could-not-check';
  }
}

interface ActiveJob {
  readonly job: ScanJob;
  readonly ids: readonly number[];
}

export class ScanSession {
  readonly #scanner: Scanner;
  readonly #items: MutableItem[] = [];
  readonly #byId = new Map<number, MutableItem>();
  readonly #listeners = new Set<Listener>();
  readonly #jobs = new Set<ActiveJob>();
  #nextId = 1;
  #cancelled = false;
  #counts = { finished: 0, knownMalicious: 0, notInList: 0, couldNotCheck: 0, bytesTotal: 0, bytesFinished: 0 };
  #current: MutableItem | null = null;

  constructor(scanner: Scanner) {
    this.#scanner = scanner;
  }

  get items(): readonly ScanItem[] {
    return this.#items;
  }

  get running(): boolean {
    return this.#jobs.size > 0;
  }

  /** The file being hashed right now, if any. */
  get current(): ScanItem | null {
    return this.#current;
  }

  counts(): Counts {
    return { total: this.#items.length, ...this.#counts };
  }

  /** Bytes hashed so far, including the part of the current file. */
  bytesDone(): number {
    const partial = this.#current !== null && !isFinal(this.#current.status) ? this.#current.bytesDone : 0;
    return this.#counts.bytesFinished + partial;
  }

  item(id: number): ScanItem | undefined {
    return this.#byId.get(id);
  }

  subscribe(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  /** Queues the files as one job. Returns how many were added. */
  add(files: readonly { path: string; file: ReadableBlob }[]): number {
    if (files.length === 0) {
      return 0;
    }
    if (!this.running) {
      this.#cancelled = false;
    }
    const pairs = files.map(({ path, file }) => {
      const item: MutableItem = {
        id: this.#nextId++,
        path,
        size: file.size,
        status: 'queued',
        bytesDone: 0,
        mbPerSecond: null,
        sha256: null,
        family: null,
        firstSeen: null,
        reason: null,
      };
      return { item, file };
    });
    const added = pairs.map(({ item }) => item);
    for (const item of added) {
      this.#items.push(item);
      this.#byId.set(item.id, item);
      this.#counts.bytesTotal += item.size;
    }
    this.#emit({ type: 'added', items: added });

    const job = this.#scanner.scan(
      pairs.map(({ item, file }) => ({ id: item.id, file })),
      {
        onProgress: (progress) => {
          const item = this.#byId.get(progress.id);
          if (item === undefined || isFinal(item.status)) {
            return;
          }
          item.status = 'scanning';
          item.bytesDone = progress.bytesDone;
          item.mbPerSecond = progress.mbPerSecond;
          this.#current = item;
          this.#emit({ type: 'progress', item });
        },
        onResult: (result) => {
          this.#finish(result.id, {
            status: statusOf(result),
            sha256: result.sha256,
            family: result.family,
            firstSeen: result.firstSeen,
            reason: result.errorCode,
            mbPerSecond: result.mbPerSecond,
          });
        },
      },
    );
    const active: ActiveJob = { job, ids: added.map((item) => item.id) };
    this.#jobs.add(active);
    job.done.then(
      (summary: JobSummary) => {
        this.#settle(active, summary.cancelled ? 'cancelled' : 'engine-failed');
      },
      () => {
        this.#settle(active, 'engine-failed');
      },
    );
    return added.length;
  }

  /** Stops every running and queued job. Their files end as "cancelled". */
  cancel(): void {
    if (!this.running) {
      return;
    }
    this.#cancelled = true;
    for (const { job } of this.#jobs) {
      job.cancel();
    }
  }

  /** Forgets all results. Only when nothing is running. */
  clear(): boolean {
    if (this.running) {
      return false;
    }
    this.#items.length = 0;
    this.#byId.clear();
    this.#counts = { finished: 0, knownMalicious: 0, notInList: 0, couldNotCheck: 0, bytesTotal: 0, bytesFinished: 0 };
    this.#current = null;
    this.#emit({ type: 'cleared' });
    return true;
  }

  #finish(
    id: number,
    fields: Pick<ScanItem, 'status' | 'sha256' | 'family' | 'firstSeen' | 'reason' | 'mbPerSecond'>,
  ): void {
    const item = this.#byId.get(id);
    if (item === undefined || isFinal(item.status)) {
      return;
    }
    Object.assign(item, fields);
    item.bytesDone = item.sha256 === null ? item.bytesDone : item.size;
    this.#counts.finished += 1;
    this.#counts.bytesFinished += item.size;
    if (fields.status === 'known-malicious') {
      this.#counts.knownMalicious += 1;
    } else if (fields.status === 'not-in-list') {
      this.#counts.notInList += 1;
    } else {
      this.#counts.couldNotCheck += 1;
    }
    if (this.#current === item) {
      this.#current = null;
    }
    this.#emit({ type: 'result', item });
  }

  /** A job ended: any of its files without a result could not be checked. */
  #settle(active: ActiveJob, reason: ScanErrorCode): void {
    if (!this.#jobs.delete(active)) {
      return;
    }
    for (const id of active.ids) {
      const item = this.#byId.get(id);
      if (item !== undefined && !isFinal(item.status)) {
        this.#finish(id, {
          status: 'could-not-check',
          sha256: null,
          family: null,
          firstSeen: null,
          reason,
          mbPerSecond: null,
        });
      }
    }
    if (this.#jobs.size === 0) {
      this.#current = null;
      this.#emit({ type: 'finished', cancelled: this.#cancelled });
    }
  }

  #emit(event: SessionEvent): void {
    for (const listener of this.#listeners) {
      listener(event);
    }
  }
}
