import { describe, expect, it } from 'vitest';

import cases from '../../../testdata/manifest-v1-cases.json';
import { headerMismatch, ManifestError, parseManifest } from '../../src/db/manifest';
import { goldenDatabase, goldenManifest } from '../support/published-db';

describe('parseManifest (cases shared with tools/db, testdata/manifest-v1-cases.json)', () => {
  it('reads the manifest the Python builder wrote', () => {
    expect(parseManifest(goldenManifest())).toEqual({
      schema: 1,
      formatVersion: 1,
      file: 'golden-v1.bin',
      bytes: 778,
      sha256: '734b8b1327235b1063175986af26fa11c0be46a12e92c0dec990428e417fc5b7',
      integrity: '7298909ffcdb64038a5a12ce50cdf968cb9ed9c3a86bd6ff40ef93ec32b93506',
      entries: 12,
      families: 9,
      source: 'Golden v1',
      sample: true,
      generatedAt: '2026-12-14T00:00:00Z',
      firstSeen: { from: '1970-01-01', to: '2149-06-05' },
      windowDays: 365,
      snapshotUntil: '2024-12-14',
      attribution: { text: 'Test attribution <b>not markup</b>', url: 'https://example.org/data' },
    });
  });

  it.each(cases.invalid.map((c) => [c.why, c.change] as const))('rejects: %s', (_why, change) => {
    const bad = { ...goldenManifest(), ...(change as Record<string, unknown>) };
    expect(() => parseManifest(bad)).toThrow(ManifestError);
  });

  it('rejects things that are not objects', () => {
    for (const value of [null, undefined, [], 'manifest', 1, true]) {
      expect(() => parseManifest(value)).toThrow(ManifestError);
    }
  });

  it('accepts null or missing optional fields and ignores unknown ones', () => {
    const minimal = Object.fromEntries(
      Object.entries({ ...goldenManifest(), first_seen: null, attribution: null, unknown_field: '<script>' }).filter(
        ([key]) => key !== 'window_days' && key !== 'snapshot_until',
      ),
    );
    const parsed = parseManifest(minimal);
    expect(parsed).toMatchObject({ firstSeen: null, windowDays: null, snapshotUntil: null, attribution: null });
    expect(parsed).not.toHaveProperty('unknown_field');
  });
});

describe('headerMismatch', () => {
  it('accepts the file the manifest describes', async () => {
    expect(headerMismatch(await goldenDatabase(), parseManifest(goldenManifest()))).toBeNull();
  });

  it('names the first field that differs', async () => {
    const manifest = parseManifest(goldenManifest());
    const bytes = await goldenDatabase();
    const changed = (offset: number, value: number): Uint8Array => {
      const copy = bytes.slice();
      copy[offset] = value;
      return copy;
    };
    expect(headerMismatch(bytes.subarray(0, 777), manifest)).toBe('bytes');
    expect(headerMismatch(changed(0, 0x59), manifest)).toBe('magic');
    expect(headerMismatch(changed(8, 2), manifest)).toBe('format_version');
    expect(headerMismatch(changed(10, 0), manifest)).toBe('sample');
    expect(headerMismatch(changed(12, 13), manifest)).toBe('entries');
    expect(headerMismatch(changed(16, 8), manifest)).toBe('families');
    expect(headerMismatch(changed(64, (bytes[64] ?? 0) ^ 1), manifest)).toBe('integrity');
    // The body is not checked here: the loader's seal check covers it.
    expect(headerMismatch(changed(500, (bytes[500] ?? 0) ^ 1), manifest)).toBeNull();
  });
});
