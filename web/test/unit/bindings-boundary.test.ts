// The C++ bindings must not trust their JavaScript caller either. These
// tests bypass the TypeScript wrapper and call the raw embind objects with
// out-of-range arguments.

import { beforeAll, describe, expect, it } from 'vitest';

import createXqCore from '../../src/core/generated/xq-core.mjs';
import type { MainModule } from '../../src/core/generated/xq-core.mjs';

let wasm: MainModule;

beforeAll(async () => {
  wasm = await createXqCore();
});

describe('raw bindings at their limits', () => {
  it('refuses a chunk view above the maximum chunk size', () => {
    const hasher = new wasm.Hasher();
    try {
      const max = wasm.maxChunkBytes();
      expect(max).toBe(64 * 1024 * 1024);
      expect(hasher.inputView(max + 1)).toBeNull();
      expect(hasher.inputView(16)).toBeInstanceOf(Uint8Array);
    } finally {
      hasher.delete();
    }
  });

  it('refuses to hash more bytes than were written into its buffer', () => {
    const hasher = new wasm.Hasher();
    try {
      expect(hasher.update(1)).toBe(false); // no buffer yet
      const view: unknown = hasher.inputView(8);
      expect(view).toBeInstanceOf(Uint8Array);
      expect(hasher.update(9)).toBe(false);
      expect(hasher.bytesProcessed()).toBe(0);
      expect(hasher.update(8)).toBe(true);
      expect(hasher.bytesProcessed()).toBe(8);
    } finally {
      hasher.delete();
    }
  });

  it('answers database calls safely before anything is loaded', () => {
    const db = new wasm.Database();
    try {
      expect(db.loaded()).toBe(false);
      expect(db.info().loaded).toBe(false);
      expect(db.stats().entries).toBe(0);
      expect(db.bucketOfHex('0'.repeat(64))).toBe(0xffffffff);
      expect(db.chainHex(0, 10)).toEqual([]);
      expect(db.timeLookups(1000)).toEqual({ hitNs: 0, missNs: 0, iterations: 0 });
      expect(db.load(true)).toBe('too_small'); // nothing staged
    } finally {
      db.delete();
    }
  });
});
