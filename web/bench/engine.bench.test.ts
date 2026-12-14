// Benchmarks of the WebAssembly engine in Node (V8, the same JavaScript and
// WebAssembly engine as Chrome). Run with `npm run bench`; numbers are
// printed, not asserted. Browser numbers come from the end-to-end tests.
//
// XQ_BENCH_ENTRIES=<n> changes the database size (default 1 200 000).

import { describe, expect, it } from 'vitest';

import { loadEngine } from '../src/core/engine';
import { scanFile } from '../src/scan/scan-engine';
import { bytesToHex, fillPattern, writeDb, type DbEntrySpec } from '../test/support/db-writer';

const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};
const ENTRIES = Number(env['XQ_BENCH_ENTRIES'] ?? 1_200_000);
const MiB = 1024 * 1024;
const TOTAL = 512 * MiB;

const lines: string[] = [];
function report(line: string): void {
  lines.push(line);
  console.log(line);
}

function best(times: number[]): number {
  return Math.min(...times);
}

function median(times: number[]): number {
  const sorted = [...times].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? Number.NaN;
}

describe('benchmarks', () => {
  it('SHA-256 throughput by chunk size', async () => {
    const engine = await loadEngine();
    const hasher = engine.createHasher();
    const source = fillPattern(new Uint8Array(16 * MiB), 1);

    report(`\nSHA-256 throughput, ${TOTAL / MiB} MiB per run, best of 3 (MB = 10^6 bytes)`);
    report('chunk      | WASM hasher (copy + hash) | scanFile (Blob read + hash)');
    for (const chunk of [64 * 1024, 256 * 1024, MiB, 4 * MiB, 16 * MiB]) {
      const direct: number[] = [];
      const scanned: number[] = [];
      for (let run = 0; run < 3; run += 1) {
        let start = performance.now();
        for (let done = 0; done < TOTAL; done += chunk) {
          hasher.update(source.subarray(0, chunk));
        }
        hasher.digestHex();
        direct.push(performance.now() - start);

        const blob = new Blob(Array.from({ length: TOTAL / (16 * MiB) }, () => source));
        start = performance.now();
        const result = await scanFile(1, blob, { hasher, lookup: null, isCancelled: () => false, chunkSize: chunk });
        expect(result.sha256).not.toBeNull();
        scanned.push(performance.now() - start);
      }
      const label = chunk >= MiB ? `${chunk / MiB} MiB` : `${chunk / 1024} KiB`;
      const mbps = (ms: number): string => (TOTAL / 1e6 / (ms / 1000)).toFixed(0).padStart(6);
      report(`${label.padEnd(10)} | ${mbps(best(direct))} MB/s               | ${mbps(best(scanned))} MB/s`);
    }

    const webCrypto: number[] = [];
    const whole = new Uint8Array(TOTAL);
    for (let offset = 0; offset < TOTAL; offset += source.length) {
      whole.set(source, offset);
    }
    for (let run = 0; run < 3; run += 1) {
      const start = performance.now();
      await crypto.subtle.digest('SHA-256', whole);
      webCrypto.push(performance.now() - start);
    }
    report(`Web Crypto one-shot (whole ${TOTAL / MiB} MiB in memory, cannot stream): ${(TOTAL / 1e6 / (best(webCrypto) / 1000)).toFixed(0)} MB/s`);
    hasher.dispose();
  });

  it(`database of ${ENTRIES} entries: load and lookup`, async () => {
    const engine = await loadEngine();
    const digests = fillPattern(new Uint8Array(32 * ENTRIES), 12_345);
    const families = Array.from({ length: 2000 }, (_, i) => `Family.${i}`);
    const entries: DbEntrySpec[] = [];
    for (let i = 0; i < ENTRIES; i += 1) {
      entries.push({ digest: digests.subarray(32 * i, 32 * i + 32), family: families[i % families.length] ?? '', firstSeenDay: 19_000 + (i % 1500) });
    }
    let start = performance.now();
    const file = await writeDb({ entries, source: 'BENCH' });
    report(`\nDatabase: ${ENTRIES} entries, ${(file.length / 1e6).toFixed(1)} MB (TypeScript writer: ${((performance.now() - start) / 1000).toFixed(1)} s)`);

    // V8 first runs WebAssembly with its quick baseline compiler (Liftoff)
    // and re-compiles hot functions with the optimizing one (TurboFan) a bit
    // later. A visitor's first load is this cold one.
    const warmup = engine.createDatabase();
    start = performance.now();
    expect(warmup.load(file).ok).toBe(true);
    report(`load, first in this engine instance (cold JIT, what a visitor sees): ${(performance.now() - start).toFixed(0)} ms`);
    warmup.dispose();

    for (const presizeTable of [true, false]) {
      const times: number[] = [];
      const db = engine.createDatabase();
      for (let run = 0; run < 3; run += 1) {
        start = performance.now();
        const outcome = db.load(file, { presizeTable });
        times.push(performance.now() - start);
        expect(outcome.ok).toBe(true);
      }
      const s = db.stats();
      report(
        `load ${presizeTable ? 'presized' : 'growing '}: warm median ${median(times).toFixed(0)} ms | ` +
          `buckets ${s.buckets}, load factor ${s.loadFactor.toFixed(3)}, empty ${((100 * s.emptyBuckets) / s.buckets).toFixed(1)}%, ` +
          `longest chain ${s.longestChain}, avg probes ${s.averageProbes.toFixed(3)}, rehashes ${s.rehashCount}, ${(s.memoryBytes / 1e6).toFixed(1)} MB`,
      );
      if (presizeTable) {
        const timing = db.timeLookups(5_000_000);
        report(`lookup inside WASM: hit ${timing.hitNs.toFixed(0)} ns, miss ${timing.missNs.toFixed(0)} ns`);

        const hexes = Array.from({ length: 200_000 }, (_, i) => bytesToHex(digests.subarray(32 * i, 32 * i + 32)));
        start = performance.now();
        let found = 0;
        for (const hex of hexes) {
          const match = db.lookup(hex);
          if (match.valid && match.found) {
            found += 1;
          }
        }
        const perCall = ((performance.now() - start) * 1e6) / hexes.length;
        expect(found).toBe(hexes.length);
        report(`lookup from JavaScript (hex string in, object out): ${perCall.toFixed(0)} ns per call`);
      }
      db.dispose();
    }
    expect(lines.length).toBeGreaterThan(0);
  });
});
