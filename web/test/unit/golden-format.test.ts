// testdata/db-v1-golden.json is shared by the three implementations of the
// format: the Python builder (tools/db) and this TypeScript writer must
// produce exactly the expected bytes, and the C++ loader (here as
// WebAssembly) must read them back with every value intact.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import golden from '../../../testdata/db-v1-golden.json';
import { dayToIsoDate, loadEngine, type SignatureDatabase } from '../../src/core/engine';
import { FLAG_SAMPLE, hexToBytes, webCryptoSha256Hex, writeDb, type DbEntrySpec } from '../support/db-writer';

function specEntries(): DbEntrySpec[] {
  return golden.entries.map((entry) => ({
    digest: hexToBytes(entry.digest),
    ...(entry.family === null ? {} : { family: entry.family }),
    ...(entry.first_seen_day === null ? {} : { firstSeenDay: entry.first_seen_day }),
  }));
}

async function goldenBytes(): Promise<Uint8Array<ArrayBuffer>> {
  return writeDb({
    entries: specEntries(),
    generatedAt: golden.generated_at,
    source: golden.source,
    flags: golden.sample ? FLAG_SAMPLE : 0,
  });
}

describe('format v1 golden file', () => {
  let db: SignatureDatabase;

  beforeAll(async () => {
    db = (await loadEngine()).createDatabase();
  });

  afterAll(() => {
    db.dispose();
  });

  it('the TypeScript writer produces the bytes the Python builder produces', async () => {
    const bytes = await goldenBytes();
    expect(bytes.length).toBe(golden.expected.bytes);
    expect(await webCryptoSha256Hex(bytes)).toBe(golden.expected.sha256);
  });

  it('the C++ loader reads every value back', async () => {
    expect(db.load(await goldenBytes())).toEqual({ ok: true });
    expect(db.info()).toMatchObject({
      entryCount: golden.entries.length,
      familyCount: golden.expected.families.length,
      generatedAt: golden.generated_at,
      source: golden.source,
      sample: golden.sample,
      integrity: golden.expected.integrity,
    });
    for (const entry of golden.entries) {
      expect(db.lookup(entry.digest), entry.digest).toEqual({
        valid: true,
        found: true,
        family: entry.family,
        firstSeen: entry.first_seen_day === null ? null : dayToIsoDate(entry.first_seen_day),
      });
    }
  });
});
