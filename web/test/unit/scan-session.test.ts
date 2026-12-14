// The scanner page's state machine, with a fake scanner in place of the
// worker: results, progress, cancel, a failing job, clear.

import { describe, expect, it } from 'vitest';

import type { JobSummary } from '../../src/scan/protocol';
import type { ScanHandlers, ScanJob } from '../../src/scan/scan-client';
import type { FileResult, ReadableBlob } from '../../src/scan/scan-engine';
import { ScanSession, type Scanner, type SessionEvent } from '../../src/ui/scan-session';

const A = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';

function blob(size: number): ReadableBlob {
  return { size, slice: () => ({ arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)) }) };
}

interface FakeJob {
  readonly files: readonly { id: number; file: ReadableBlob }[];
  readonly handlers: ScanHandlers;
  cancelled: boolean;
  finish(summary?: Partial<JobSummary>): void;
  fail(): void;
}

class FakeScanner implements Scanner {
  readonly jobs: FakeJob[] = [];
  #nextJob = 1;

  scan(files: readonly { id: number; file: ReadableBlob }[], handlers: ScanHandlers = {}): ScanJob {
    let resolve!: (summary: JobSummary) => void;
    let reject!: (error: Error) => void;
    const done = new Promise<JobSummary>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    const fake: FakeJob = {
      files,
      handlers,
      cancelled: false,
      finish: (summary = {}) => {
        resolve({ cancelled: false, files: files.length, bytes: 0, elapsedMs: 1, ...summary });
      },
      fail: () => {
        reject(new Error('worker_failed'));
      },
    };
    this.jobs.push(fake);
    return {
      jobId: this.#nextJob++,
      done,
      cancel: () => {
        fake.cancelled = true;
      },
    };
  }
}

function result(id: number, fields: Partial<FileResult>): FileResult {
  return {
    id,
    verdict: 'not-in-list',
    sha256: A,
    family: null,
    firstSeen: null,
    errorCode: null,
    size: 0,
    elapsedMs: 1,
    mbPerSecond: 100,
    ...fields,
  };
}

function jobAt(scanner: FakeScanner, index: number): FakeJob {
  const job = scanner.jobs[index];
  if (job === undefined) {
    throw new Error(`no job ${String(index)}`);
  }
  return job;
}

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

function setup(): { scanner: FakeScanner; session: ScanSession; events: SessionEvent[] } {
  const scanner = new FakeScanner();
  const session = new ScanSession(scanner);
  const events: SessionEvent[] = [];
  session.subscribe((event) => events.push(event));
  return { scanner, session, events };
}

describe('ScanSession', () => {
  it('queues files as one job and maps verdicts to the three statuses', async () => {
    const { scanner, session, events } = setup();
    expect(session.add([])).toBe(0);
    expect(session.add([{ path: 'a.exe', file: blob(10) }, { path: 'b.txt', file: blob(20) }, { path: 'c', file: blob(5) }])).toBe(3);
    expect(session.running).toBe(true);
    expect(session.items.map((item) => item.status)).toEqual(['queued', 'queued', 'queued']);
    expect(session.counts()).toMatchObject({ total: 3, finished: 0, bytesTotal: 35 });

    const job = jobAt(scanner, 0);
    expect(job.files.map((file) => file.id)).toEqual([1, 2, 3]);
    job.handlers.onProgress?.({ id: 1, bytesDone: 4, bytesTotal: 10, mbPerSecond: 50 });
    expect(session.item(1)).toMatchObject({ status: 'scanning', bytesDone: 4, mbPerSecond: 50 });
    expect(session.current?.id).toBe(1);
    expect(session.bytesDone()).toBe(4);

    job.handlers.onResult?.(result(1, { verdict: 'known-malicious', family: 'Fam', firstSeen: '2024-01-01' }));
    job.handlers.onResult?.(result(2, {}));
    job.handlers.onResult?.(result(3, { verdict: 'error', sha256: null, errorCode: 'read-failed' }));
    expect(session.item(1)).toMatchObject({ status: 'known-malicious', family: 'Fam', firstSeen: '2024-01-01', bytesDone: 10 });
    expect(session.item(2)?.status).toBe('not-in-list');
    expect(session.item(3)).toMatchObject({ status: 'could-not-check', reason: 'read-failed', sha256: null });
    expect(session.counts()).toMatchObject({ finished: 3, knownMalicious: 1, notInList: 1, couldNotCheck: 1, bytesFinished: 35 });
    expect(session.current).toBeNull();

    job.finish();
    await tick();
    expect(session.running).toBe(false);
    expect(events.map((event) => event.type)).toEqual(['added', 'progress', 'result', 'result', 'result', 'finished']);
    expect(events.at(-1)).toEqual({ type: 'finished', cancelled: false });
  });

  it('ignores progress and results for finished or unknown files', () => {
    const { scanner, session } = setup();
    session.add([{ path: 'a', file: blob(1) }]);
    const job = jobAt(scanner, 0);
    job.handlers.onResult?.(result(1, {}));
    job.handlers.onResult?.(result(1, { verdict: 'known-malicious' }));
    job.handlers.onProgress?.({ id: 1, bytesDone: 0, bytesTotal: 1, mbPerSecond: null });
    job.handlers.onResult?.(result(99, {}));
    expect(session.item(1)?.status).toBe('not-in-list');
    expect(session.counts().finished).toBe(1);
  });

  it('cancel: every job is told to stop, files without a result end as "cancelled"', async () => {
    const { scanner, session, events } = setup();
    session.add([{ path: 'a', file: blob(1) }, { path: 'b', file: blob(1) }]);
    session.add([{ path: 'c', file: blob(1) }]);
    jobAt(scanner, 0).handlers.onResult?.(result(1, {}));
    session.cancel();
    expect(scanner.jobs.map((job) => job.cancelled)).toEqual([true, true]);

    jobAt(scanner, 0).finish({ cancelled: true });
    await tick();
    expect(session.running).toBe(true);
    expect(session.item(2)).toMatchObject({ status: 'could-not-check', reason: 'cancelled' });
    jobAt(scanner, 1).finish({ cancelled: true });
    await tick();
    expect(session.item(3)).toMatchObject({ status: 'could-not-check', reason: 'cancelled' });
    expect(session.item(1)?.status).toBe('not-in-list');
    expect(events.filter((event) => event.type === 'finished')).toEqual([{ type: 'finished', cancelled: true }]);
    expect(session.counts()).toMatchObject({ finished: 3, couldNotCheck: 2 });

    // A new scan after a cancel is not "cancelled".
    session.add([{ path: 'd', file: blob(1) }]);
    jobAt(scanner, 2).finish();
    await tick();
    expect(events.at(-1)).toEqual({ type: 'finished', cancelled: false });
  });

  it('a failed job leaves its files as "engine-failed", not stuck in the queue', async () => {
    const { scanner, session } = setup();
    session.add([{ path: 'a', file: blob(1) }, { path: 'b', file: blob(1) }]);
    jobAt(scanner, 0).fail();
    await tick();
    expect(session.items.map((item) => [item.status, item.reason])).toEqual([
      ['could-not-check', 'engine-failed'],
      ['could-not-check', 'engine-failed'],
    ]);
    expect(session.running).toBe(false);
  });

  it('clear forgets results, but not while a scan runs', async () => {
    const { scanner, session, events } = setup();
    session.add([{ path: 'a', file: blob(7) }]);
    expect(session.clear()).toBe(false);
    jobAt(scanner, 0).handlers.onResult?.(result(1, {}));
    jobAt(scanner, 0).finish();
    await tick();
    expect(session.clear()).toBe(true);
    expect(session.items).toEqual([]);
    expect(session.counts()).toEqual({
      total: 0,
      finished: 0,
      knownMalicious: 0,
      notInList: 0,
      couldNotCheck: 0,
      bytesTotal: 0,
      bytesFinished: 0,
    });
    expect(events.at(-1)).toEqual({ type: 'cleared' });
    // Ids keep counting up, so an old row can never be confused with a new one.
    session.add([{ path: 'b', file: blob(1) }]);
    expect(session.items[0]?.id).toBe(2);
  });

  it('stops telling a listener after it unsubscribes', () => {
    const scanner = new FakeScanner();
    const session = new ScanSession(scanner);
    const seen: string[] = [];
    const stop = session.subscribe((event) => seen.push(event.type));
    session.add([{ path: 'a', file: blob(1) }]);
    stop();
    jobAt(scanner, 0).handlers.onResult?.(result(1, {}));
    expect(seen).toEqual(['added']);
  });
});
