// SHA-256 running in WebAssembly: NIST vectors, cross-check against the
// browser's own implementation (Web Crypto), and streaming behaviour.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { loadEngine, type Engine, type Sha256Hasher } from '../../src/core/engine';
import { fillPattern, SplitMix64, webCryptoSha256Hex } from '../support/db-writer';

const encoder = new TextEncoder();

let engine: Engine;
let hasher: Sha256Hasher;

beforeAll(async () => {
  engine = await loadEngine();
  hasher = engine.createHasher();
});

afterAll(() => {
  hasher.dispose();
});

function hashOnce(bytes: Uint8Array): string {
  hasher.update(bytes);
  return hasher.digestHex();
}

describe('engine', () => {
  it('reports the expected ABI and database format versions', () => {
    expect(engine.abiVersion).toBe(1);
    expect(engine.dbFormatVersion).toBe(1);
  });
});

describe('SHA-256 in WebAssembly: FIPS 180-4 / NIST vectors', () => {
  it.each([
    ['empty string', '', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
    ['"abc"', 'abc', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
    [
      '448-bit message',
      'abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq',
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
    ],
    [
      '896-bit message',
      'abcdefghbcdefghicdefghijdefghijkefghijklfghijklmghijklmnhijklmnoijklmnopjklmnopqklmnopqrlmnopqrsmnopqrstnopqrstu',
      'cf5b16a778af8380036ce59e7b0492370b249b11e8f07a51afac45037afee9d1',
    ],
  ])('%s', (_name, text, expected) => {
    expect(hashOnce(encoder.encode(text))).toBe(expected);
  });

  it('one million "a"', () => {
    expect(hashOnce(new Uint8Array(1_000_000).fill(0x61))).toBe(
      'cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0',
    );
  });
});

describe('SHA-256 in WebAssembly agrees with Web Crypto', () => {
  it('for every length 0..300 and around block and chunk boundaries', async () => {
    const rng = new SplitMix64(0x5eedn);
    const lengths = [
      ...Array.from({ length: 301 }, (_, i) => i),
      4095, 4096, 4097, 65_535, 65_536, 65_537, 1_048_575, 1_048_576, 1_048_577,
    ];
    for (const length of lengths) {
      const data = rng.bytes(length);
      expect(hashOnce(data), `length ${length}`).toBe(await webCryptoSha256Hex(data));
    }
  });

  it('for a 4 MiB + 7 byte buffer fed in random-sized pieces', async () => {
    const data = fillPattern(new Uint8Array(4 * 1024 * 1024 + 7), 7);
    const rng = new SplitMix64(42n);
    for (let offset = 0; offset < data.length; ) {
      const step = 1 + rng.below(300_000);
      hasher.update(data.subarray(offset, Math.min(offset + step, data.length)));
      offset += step;
    }
    expect(hasher.digestHex()).toBe(await webCryptoSha256Hex(data));
  });

  it('for input larger than one engine chunk (64 MiB), split by the wrapper', async () => {
    const data = fillPattern(new Uint8Array(64 * 1024 * 1024 + 5), 99);
    expect(hashOnce(data)).toBe(await webCryptoSha256Hex(data));
  });
});

describe('hasher state', () => {
  it('resets after digestHex and can be reused', () => {
    hasher.update(encoder.encode('abc'));
    expect(hasher.bytesProcessed).toBe(3);
    expect(hasher.digestHex()).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(hasher.bytesProcessed).toBe(0);
    expect(hasher.digestHex()).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  });

  it('reset() discards partial input', () => {
    hasher.update(encoder.encode('partial'));
    hasher.reset();
    expect(hashOnce(encoder.encode('abc'))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it('two hashers do not share state', async () => {
    const other = engine.createHasher();
    try {
      const a = encoder.encode('first file');
      const b = encoder.encode('second file, different');
      hasher.update(a.subarray(0, 3));
      other.update(b.subarray(0, 5));
      hasher.update(a.subarray(3));
      other.update(b.subarray(5));
      expect(hasher.digestHex()).toBe(await webCryptoSha256Hex(a));
      expect(other.digestHex()).toBe(await webCryptoSha256Hex(b));
    } finally {
      other.dispose();
    }
  });

  it('survives WebAssembly memory growth between chunks', async () => {
    // Allocating a large database staging buffer grows WASM memory, which
    // detaches every existing view. The wrapper must take a fresh view.
    const data = fillPattern(new Uint8Array(1024 * 1024), 3);
    hasher.update(data.subarray(0, 1000));
    const db = engine.createDatabase();
    try {
      db.load(new Uint8Array(96 * 1024 * 1024)); // fails (bad magic) but grows memory first
    } finally {
      db.dispose();
    }
    hasher.update(data.subarray(1000));
    expect(hasher.digestHex()).toBe(await webCryptoSha256Hex(data));
  });

  it('dispose() can be called twice', () => {
    const extra = engine.createHasher();
    extra.dispose();
    expect(() => {
      extra.dispose();
    }).not.toThrow();
  });
});
