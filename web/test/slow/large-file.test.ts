// Files larger than 4 GiB. On wasm32, size_t is 32 bits: a 32-bit byte
// counter would wrap at 4 GiB and every bigger file would get a wrong hash
// without any error. These tests push 4 GiB + 3 bytes through the real
// WebAssembly engine. Run with `npm run test:slow` (about a minute).

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { loadEngine, type Sha256Hasher } from '../../src/core/engine';
import { scanFile, type ReadableBlob } from '../../src/scan/scan-engine';

const SIZE = 2 ** 32 + 3; // 4 294 967 299 bytes, all zero
/** Reference: `head -c 4294967299 /dev/zero | sha256sum`, confirmed with Python hashlib. */
const EXPECTED = '930fa067940ff8d9f427e3a116b7598503c70ce7380d66ff65f8de33d558f7f3';
const CHUNK = 4 * 1024 * 1024;

/** A multi-gigabyte "file" of zeros that is never held in memory at once. */
class ZeroBlob implements ReadableBlob {
  readonly size: number;
  readonly #zeros = new Uint8Array(CHUNK);

  constructor(size: number) {
    this.size = size;
  }

  slice(start: number, end: number): { arrayBuffer(): Promise<ArrayBuffer> } {
    return {
      arrayBuffer: () => Promise.resolve(this.#zeros.slice(0, end - start).buffer),
    };
  }
}

let hasher: Sha256Hasher;

beforeAll(async () => {
  hasher = (await loadEngine()).createHasher();
});

afterAll(() => {
  hasher.dispose();
});

describe('more than 4 GiB', () => {
  it('the byte counter passes 2^32 exactly and the digest matches sha256sum', () => {
    const zeros = new Uint8Array(CHUNK);
    let left = SIZE;
    while (left > 0) {
      const n = Math.min(left, CHUNK);
      hasher.update(n === CHUNK ? zeros : zeros.subarray(0, n));
      left -= n;
    }
    expect(hasher.bytesProcessed).toBe(SIZE);
    expect(hasher.digestHex()).toBe(EXPECTED);
  });

  it('scanFile handles offsets above 2^32 and reports progress to the last byte', async () => {
    let last = 0;
    const result = await scanFile(1, new ZeroBlob(SIZE), {
      hasher,
      lookup: () => ({ valid: true, found: false }),
      isCancelled: () => false,
      onProgress: (p) => {
        last = p.bytesDone;
      },
    });
    expect(result).toMatchObject({ verdict: 'not-in-list', sha256: EXPECTED, size: SIZE });
    expect(last).toBe(SIZE);
    console.log(`4 GiB + 3 B through scanFile: ${result.mbPerSecond?.toFixed(0) ?? '?'} MB/s`);
  });
});
