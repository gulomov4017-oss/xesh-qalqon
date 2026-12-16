// The "How it works" and "Lab" computations, run in the real WebAssembly
// engine and checked against independent references (Web Crypto, BigInt).

import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import {
  HISTOGRAM_SLOTS,
  loadEngine,
  MAX_COLLISION_BLOCKS,
  MAX_DEMO_WORDS,
  TRACE_CHAIN_LIMIT,
  type Engine,
  type SignatureDatabase,
} from '../../src/core/engine';
import { SplitMix64, webCryptoSha256, webCryptoSha256Hex, writeDb } from '../support/db-writer';

const encoder = new TextEncoder();

let engine: Engine;
const open: SignatureDatabase[] = [];

beforeAll(async () => {
  engine = await loadEngine();
});

afterEach(() => {
  for (const db of open.splice(0)) {
    db.dispose();
  }
});

/** h = h*31 + byte mod 2^64, written independently with BigInt. */
function polynomialReference(text: string): string {
  let h = 0n;
  for (const byte of encoder.encode(text)) {
    h = (h * 31n + BigInt(byte)) & 0xffff_ffff_ffff_ffffn;
  }
  return h.toString();
}

describe('polynomial hash (XeshJadval)', () => {
  it('matches a BigInt reference, including UTF-8 and wrap-around', () => {
    for (const text of ['', 'A', 'Ali', 'Aa', 'BB', 'oʻzbek', 'z'.repeat(40), '漢字']) {
      expect(engine.lab.polynomialHash(text), text).toBe(polynomialReference(text));
    }
    expect(engine.lab.polynomialHash('Aa')).toBe('2112');
    expect(engine.lab.polynomialHash('BB')).toBe('2112');
  });
});

describe('HashDoS demonstration', () => {
  it('puts every colliding string in one bucket with the polynomial hash, and spreads them by digest', () => {
    const r = engine.lab.hashDos(10);
    expect(r.blocks).toBe(10);
    expect(r.buckets).toBe(1031); // next prime >= 1024
    expect(r.sample).toEqual(['AaAaAaAaAaAaAaAaAaAa', 'AaAaAaAaAaAaAaAaAaBB', 'AaAaAaAaAaAaAaAaBBAa', 'AaAaAaAaAaAaAaAaBBBB', 'AaAaAaAaAaAaAaBBAaAa', 'AaAaAaAaAaAaAaBBAaBB', 'AaAaAaAaAaAaAaBBBBAa', 'AaAaAaAaAaAaAaBBBBBB']);
    for (const s of r.sample) {
      expect(polynomialReference(s)).toBe(r.sharedHash);
    }
    expect(r.polynomial).toEqual({ keys: 1024, buckets: 1031, usedBuckets: 1, longestChain: 1024, totalComparisons: (1024 * 1025) / 2 });
    expect(r.digest.keys).toBe(1024);
    expect(r.digest.usedBuckets).toBeGreaterThan(600);
    expect(r.digest.longestChain).toBeLessThanOrEqual(8);
    expect(r.digest.totalComparisons).toBeLessThan(2 * 1024);
  });

  it('clamps the block count', () => {
    expect(engine.lab.hashDos(0).blocks).toBe(1);
    expect(engine.lab.hashDos(1).sample).toEqual(['Aa', 'BB']);
    expect(engine.lab.hashDos(99).blocks).toBe(MAX_COLLISION_BLOCKS);
  });
});

describe('demonstration table', () => {
  it('hashes each word with SHA-256 and records where it went', async () => {
    const words = ['Ali', 'Vali', 'Gulnora', 'Ali', 'oʻrik', 'ism5', 'ism6', 'ism7', 'ism8'];
    const demo = engine.lab.demoTable(words, 7);
    expect(demo.steps).toHaveLength(words.length);
    for (const step of demo.steps) {
      const word = words[step.word] ?? '';
      expect(step.sha256).toBe(await webCryptoSha256Hex(encoder.encode(word)));
      const key = BigInt(`0x${step.sha256.slice(0, 16)}`);
      expect(step.bucketKey).toBe(key.toString());
      expect(step.bucket).toBe(Number(key % BigInt(step.buckets)));
    }
    expect(demo.steps[3]?.duplicate).toBe(true);
    // 8 distinct words in 7 buckets: alpha > 1, the table grows to 17.
    expect(demo.steps[8]).toMatchObject({ buckets: 7, grewTo: 17 });
    expect(demo.buckets).toBe(17);
    expect(demo.stats).toMatchObject({ entries: 8, buckets: 17, rehashCount: 1 });
    // Chains hold word indices; every stored word appears exactly once.
    expect(demo.chains).toHaveLength(17);
    const placed = demo.chains.flat().sort((a, b) => a - b);
    expect(placed).toEqual([0, 1, 2, 4, 5, 6, 7, 8]);
  });

  it('accepts no more than the limit and survives odd input', () => {
    const many = Array.from({ length: MAX_DEMO_WORDS + 5 }, (_, i) => `w${String(i)}`);
    expect(engine.lab.demoTable(many, 7).steps).toHaveLength(MAX_DEMO_WORDS);
    expect(engine.lab.demoTable([], 7)).toMatchObject({ buckets: 7, steps: [], stats: { entries: 0 } });
    expect(engine.lab.demoTable(['<img src=x onerror=alert(1)>'], 2).steps[0]?.word).toBe(0);
  });
});

describe('loaded table: histogram and trace', () => {
  it('counts buckets by chain length and traces a digest to its bucket', async () => {
    const rng = new SplitMix64(42n);
    const entries = Array.from({ length: 3000 }, () => ({ digest: rng.bytes(32) }));
    const known = encoder.encode('trace me');
    entries.push({ digest: await webCryptoSha256(known) });
    const db = engine.createDatabase();
    open.push(db);
    expect(db.load(await writeDb({ entries }))).toEqual({ ok: true });

    const histogram = db.chainHistogram();
    expect(histogram).toHaveLength(HISTOGRAM_SLOTS);
    const stats = db.stats();
    expect(histogram.reduce((a, b) => a + b, 0)).toBe(stats.buckets);
    expect(histogram[0]).toBe(stats.emptyBuckets);
    expect(db.bucketCount()).toBe(stats.buckets);

    const hex = await webCryptoSha256Hex(known);
    const trace = db.trace(`  ${hex.toUpperCase()} `, (h) => engine.lab.bucketKeyDecimal(h));
    expect(trace).not.toBeNull();
    expect(trace?.sha256).toBe(hex);
    expect(trace?.bucketKeyHex).toBe(hex.slice(0, 16));
    expect(trace?.bucketKey).toBe(BigInt(`0x${hex.slice(0, 16)}`).toString());
    expect(trace?.bucket).toBe(Number(BigInt(`0x${hex.slice(0, 16)}`) % BigInt(stats.buckets)));
    expect(trace?.chain).toContain(hex);
    expect(trace?.position).toBe((trace?.chain.indexOf(hex) ?? -2) + 1);
    expect(trace?.chainTruncated).toBe(false);
    expect(trace?.result).toEqual({ valid: true, found: true, family: null, firstSeen: null });

    const absent = db.trace('0'.repeat(64), (h) => engine.lab.bucketKeyDecimal(h));
    expect(absent).toMatchObject({ position: 0, bucketKey: '0', bucket: 0, result: { valid: true, found: false } });
    expect(absent?.chain.length).toBeLessThanOrEqual(TRACE_CHAIN_LIMIT);
    expect(db.trace('not a hash', (h) => engine.lab.bucketKeyDecimal(h))).toBeNull();
    expect(engine.lab.bucketKeyDecimal('xyz')).toBe('');
  });

  it('reports nothing for an empty database object', () => {
    const db = engine.createDatabase();
    open.push(db);
    expect(db.bucketCount()).toBe(0);
    expect(db.chainHistogram()).toEqual([]);
    expect(() => db.trace('0'.repeat(64), (h) => h)).toThrow(/no_database/);
  });
});
