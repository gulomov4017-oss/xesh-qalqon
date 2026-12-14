// The C++ database loader and hash table, driven through WebAssembly with
// files produced by the independent TypeScript writer.

import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import { dayToIsoDate, loadEngine, MAX_DB_BYTES, type Engine, type SignatureDatabase } from '../../src/core/engine';
import {
  bytesToHex,
  hexToBytes,
  reseal,
  SplitMix64,
  webCryptoSha256,
  writeDb,
  type DbEntrySpec,
} from '../support/db-writer';

/** SHA-256 of the 68-byte EICAR test file (verified with sha256sum, Python
 * and our C++ code in phase 1). Only the hash: never the file itself. */
const EICAR_SHA256 = '275a021bbfb6489e54d471899f7db9d1663fc695ec2fe2a2c4538aabf651fd0f';
const DAY_2024_01_01 = 19_723;
const encoder = new TextEncoder();

let engine: Engine;
const open: SignatureDatabase[] = [];

function newDatabase(): SignatureDatabase {
  const db = engine.createDatabase();
  open.push(db);
  return db;
}

beforeAll(async () => {
  engine = await loadEngine();
});

afterEach(() => {
  for (const db of open.splice(0)) {
    db.dispose();
  }
});

async function sampleEntries(): Promise<DbEntrySpec[]> {
  const rng = new SplitMix64(2024n);
  const families = ['AgentTesla', 'Lökibot', '家族🐛', '<img src=x onerror=alert(1)>', ''];
  const entries: DbEntrySpec[] = [
    { digest: hexToBytes(EICAR_SHA256), family: 'EICAR-Test-File', firstSeenDay: DAY_2024_01_01 },
    {
      digest: await webCryptoSha256(encoder.encode('xesh-qalqon synthetic sample 1')),
      family: 'Synthetic.TestOnly',
    },
  ];
  for (let i = 0; i < 1000; i += 1) {
    const family = families[rng.below(families.length)] ?? '';
    entries.push({ digest: rng.bytes(32), family, firstSeenDay: 19_000 + rng.below(1000) });
  }
  return entries;
}

describe('loading a valid database', () => {
  it('reports header information and statistics', async () => {
    const entries = await sampleEntries();
    const file = await writeDb({ entries, source: 'SAMPLE', generatedAt: 1_765_000_000 });
    const db = newDatabase();
    expect(db.loaded).toBe(false);
    expect(db.info()).toBeNull();

    expect(db.load(file)).toEqual({ ok: true });
    expect(db.loaded).toBe(true);
    expect(db.info()).toEqual({
      formatVersion: 1,
      flags: 1,
      sample: true,
      entryCount: entries.length,
      familyCount: 6,
      generatedAt: 1_765_000_000,
      source: 'SAMPLE',
      integrity: bytesToHex(file.subarray(64, 96)),
    });
    const stats = db.stats();
    expect(stats.entries).toBe(entries.length);
    expect(stats.loadFactor).toBeLessThanOrEqual(1);
    expect(stats.rehashCount).toBe(0); // presized from the header count
    expect(stats.longestChain).toBeGreaterThanOrEqual(1);
  });

  it('finds every stored digest with its family and date, in either hex case', async () => {
    const entries = await sampleEntries();
    const db = newDatabase();
    expect(db.load(await writeDb({ entries })).ok).toBe(true);
    for (const entry of entries) {
      const hex = bytesToHex(entry.digest);
      const expected = {
        valid: true,
        found: true,
        family: entry.family === undefined || entry.family === '' ? null : entry.family,
        firstSeen: entry.firstSeenDay === undefined ? null : dayToIsoDate(entry.firstSeenDay),
      };
      expect(db.lookup(hex)).toEqual(expected);
      expect(db.lookup(hex.toUpperCase())).toEqual(expected);
    }
    expect(db.lookup(EICAR_SHA256)).toEqual({
      valid: true,
      found: true,
      family: 'EICAR-Test-File',
      firstSeen: '2024-01-01',
    });
  });

  it('keeps untrusted family names as exact text (rendering is the UI\'s job)', async () => {
    const digest = new SplitMix64(1n).bytes(32);
    const db = newDatabase();
    db.load(await writeDb({ entries: [{ digest, family: '<img src=x onerror=alert(1)>' }] }));
    expect(db.lookup(bytesToHex(digest))).toMatchObject({ found: true, family: '<img src=x onerror=alert(1)>' });
  });

  it('does not find digests that are not stored', async () => {
    const db = newDatabase();
    db.load(await writeDb({ entries: await sampleEntries() }));
    const rng = new SplitMix64(777n);
    for (let i = 0; i < 1000; i += 1) {
      expect(db.lookup(bytesToHex(rng.bytes(32)))).toEqual({ valid: true, found: false });
    }
    // The empty file's hash: a real-world input that must not match.
    expect(db.lookup('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')).toEqual({
      valid: true,
      found: false,
    });
  });

  it('rejects malformed hex instead of guessing', async () => {
    const db = newDatabase();
    db.load(await writeDb({ entries: await sampleEntries() }));
    for (const bad of [
      '',
      EICAR_SHA256.slice(1),
      `${EICAR_SHA256}0`,
      `${EICAR_SHA256.slice(0, 63)}g`,
      ` ${EICAR_SHA256.slice(1)}`,
      `0x${EICAR_SHA256.slice(2)}`,
      'é'.repeat(64),
    ]) {
      expect(db.lookup(bad), JSON.stringify(bad)).toEqual({ valid: false });
    }
  });

  it('refuses to answer a lookup when no database is loaded', () => {
    const db = newDatabase();
    expect(() => db.lookup(EICAR_SHA256)).toThrow(/no_database/);
  });

  it('presized and growing loads give the same answers', async () => {
    const rng = new SplitMix64(9n);
    const entries = Array.from({ length: 5000 }, () => ({ digest: rng.bytes(32), family: 'X' }));
    const file = await writeDb({ entries });
    const presized = newDatabase();
    const growing = newDatabase();
    presized.load(file, { presizeTable: true });
    growing.load(file, { presizeTable: false });
    expect(presized.stats().rehashCount).toBe(0);
    expect(growing.stats().rehashCount).toBeGreaterThan(0);
    expect(growing.stats().loadFactor).toBeLessThanOrEqual(1);
    for (const entry of entries.slice(0, 500)) {
      const hex = bytesToHex(entry.digest);
      expect(growing.lookup(hex)).toEqual(presized.lookup(hex));
    }
  });
});

describe('rejecting bad files (and keeping the previous database)', () => {
  it('returns the loader\'s error code for each kind of damage', async () => {
    const good = await writeDb({ entries: await sampleEntries() });
    const db = newDatabase();

    expect(db.load(new Uint8Array(0))).toEqual({ ok: false, error: 'too_small' });
    expect(db.load(good.subarray(0, 95))).toEqual({ ok: false, error: 'too_small' });

    const badMagic = good.slice();
    badMagic[0] = 0x59;
    expect(db.load(badMagic)).toEqual({ ok: false, error: 'bad_magic' });

    const newer = good.slice();
    newer[8] = 2;
    expect(db.load(newer)).toEqual({ ok: false, error: 'unsupported_version' });

    const truncated = good.subarray(0, good.length - 1);
    expect(db.load(truncated)).toEqual({ ok: false, error: 'size_mismatch' });

    const flipped = good.slice();
    flipped[200] = (flipped[200] ?? 0) ^ 0x01;
    expect(db.load(flipped)).toEqual({ ok: false, error: 'integrity_mismatch' });

    // Duplicate digest with a valid seal: only the content check catches it.
    const duplicate = good.slice();
    duplicate.copyWithin(96 + 32, 96, 96 + 32);
    await reseal(duplicate);
    expect(db.load(duplicate)).toEqual({ ok: false, error: 'not_sorted' });

    expect(db.loaded).toBe(false);
  });

  it('rejects direction-changing characters in family names', async () => {
    const digest = new SplitMix64(5n).bytes(32);
    const db = newDatabase();
    const file = await writeDb({ entries: [{ digest, family: 'Trojan‮exe.txt' }] });
    expect(db.load(file)).toEqual({ ok: false, error: 'bad_family_name' });
  });

  it('refuses files above the size limit before copying them', () => {
    const db = newDatabase();
    expect(db.load(new Uint8Array(MAX_DB_BYTES + 1))).toEqual({ ok: false, error: 'too_large' });
  });

  it('a failed load leaves the previously loaded database in place', async () => {
    const db = newDatabase();
    db.load(await writeDb({ entries: await sampleEntries() }));
    expect(db.load(new Uint8Array(10))).toEqual({ ok: false, error: 'too_small' });
    expect(db.loaded).toBe(true);
    expect(db.lookup(EICAR_SHA256)).toMatchObject({ found: true });
  });

  it('a successful load replaces the old database completely', async () => {
    const db = newDatabase();
    db.load(await writeDb({ entries: await sampleEntries() }));
    const other = new SplitMix64(11n).bytes(32);
    db.load(await writeDb({ entries: [{ digest: other }], source: 'OTHER' }));
    expect(db.info()?.source).toBe('OTHER');
    expect(db.lookup(EICAR_SHA256)).toEqual({ valid: true, found: false });
    expect(db.lookup(bytesToHex(other))).toEqual({ valid: true, found: true, family: null, firstSeen: null });
  });
});

describe('hash table inspection (for the "How it works" page)', () => {
  it('bucketOf and chain agree with lookups', async () => {
    const entries = await sampleEntries();
    const db = newDatabase();
    db.load(await writeDb({ entries }));
    const buckets = db.stats().buckets;
    for (const entry of entries.slice(0, 200)) {
      const hex = bytesToHex(entry.digest);
      const bucket = db.bucketOf(hex);
      expect(bucket).not.toBeNull();
      expect(bucket).toBeLessThan(buckets);
      expect(db.chain(bucket ?? -1)).toContain(hex);
    }
    // The bucket is the first 8 bytes, big-endian, modulo the bucket count.
    const first8 = BigInt(`0x${EICAR_SHA256.slice(0, 16)}`);
    expect(db.bucketOf(EICAR_SHA256)).toBe(Number(first8 % BigInt(buckets)));
  });

  it('handles bad inputs without crashing', async () => {
    const db = newDatabase();
    expect(db.bucketOf(EICAR_SHA256)).toBeNull(); // nothing loaded
    db.load(await writeDb({ entries: await sampleEntries() }));
    expect(db.bucketOf('xyz')).toBeNull();
    expect(db.chain(-1)).toEqual([]);
    expect(db.chain(1.5)).toEqual([]);
    expect(db.chain(db.stats().buckets + 10)).toEqual([]);
    expect(db.chain(0, 0)).toEqual([]);
    expect(db.chain(0, Number.NaN)).toEqual([]);
    expect(db.chain(db.bucketOf(EICAR_SHA256) ?? 0, 1.9)).toHaveLength(1);
  });

  it('times lookups inside WebAssembly', async () => {
    const db = newDatabase();
    db.load(await writeDb({ entries: await sampleEntries() }));
    const timing = db.timeLookups(100_000);
    expect(timing.hitNs).toBeGreaterThan(0);
    expect(timing.missNs).toBeGreaterThan(0);
    expect(timing.hitNs).toBeLessThan(10_000);
  });
});
