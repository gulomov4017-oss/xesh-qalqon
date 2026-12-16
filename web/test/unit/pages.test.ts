// Pure helpers behind the Database, How it works and Lab pages.

import { describe, expect, it } from 'vitest';

import { formatFixed, isoDayFromUnix } from '../../src/ui/format';
import { bitDistance, digitDistance } from '../../src/ui/pages/common';
import { poissonBuckets } from '../../src/ui/pages/database';
import { changeOneByte, nudge } from '../../src/ui/pages/lab';

describe('poissonBuckets', () => {
  it('splits m buckets by the Poisson law, the last slot taking the rest', () => {
    const m = 309_317;
    const alpha = 309_316 / m;
    const model = poissonBuckets(m, alpha, 9);
    expect(model).toHaveLength(9);
    expect(model.reduce((a, b) => a + b, 0)).toBeCloseTo(m, 6);
    expect(model[0]).toBeCloseTo(m * Math.exp(-alpha), 6);
    expect(model[2]).toBeCloseTo((m * Math.exp(-alpha) * alpha ** 2) / 2, 6);
    // α ≈ 1: as many buckets with one entry as empty ones.
    expect(Math.abs((model[1] ?? 0) - (model[0] ?? 0))).toBeLessThan(1);
  });

  it('puts everything in slot 0 for an empty table', () => {
    expect(poissonBuckets(7, 0, 4)).toEqual([7, 0, 0, 0]);
  });
});

describe('digest distances', () => {
  const a = '00'.repeat(32);
  it('counts differing bits and hex digits', () => {
    expect(bitDistance(a, a)).toBe(0);
    expect(bitDistance(a, `ff${'00'.repeat(31)}`)).toBe(8);
    expect(bitDistance(a, 'f'.repeat(64))).toBe(256);
    expect(digitDistance(a, `0f${'00'.repeat(31)}`)).toBe(1);
    expect(digitDistance(a, 'f'.repeat(64))).toBe(64);
  });
});

describe('changeOneByte', () => {
  it('moves a letter or digit one step, wrapping inside its range', () => {
    expect(nudge('a')).toBe('b');
    expect(nudge('z')).toBe('a');
    expect(nudge('Z')).toBe('A');
    expect(nudge('9')).toBe('0');
    expect(nudge('!')).toBe('x');
  });

  it('changes exactly one UTF-8 byte of the text', () => {
    const encoder = new TextEncoder();
    for (const text of ['XeshQalqon', 'Salom, dunyo!', 'oʻzbek 2025', 'a']) {
      for (const r of [0, 0.37, 0.99]) {
        const before = encoder.encode(text);
        const after = encoder.encode(changeOneByte(text, () => r));
        expect(after.length).toBe(before.length);
        expect(before.filter((byte, i) => byte !== after[i]).length).toBe(1);
      }
    }
  });

  it('appends a letter when there is nothing to change', () => {
    expect(changeOneByte('ʻʼ')).toBe('ʻʼx');
    expect(changeOneByte('')).toBe('x');
  });
});

describe('formatting', () => {
  it('fixed decimals follow the language', () => {
    expect(formatFixed(0.99965, 3, 'uz')).toBe('1,000');
    expect(formatFixed(1.5, 2, 'en')).toBe('1.50');
    expect(formatFixed(Number.NaN, 2, 'en')).toBe('—');
  });

  it('Unix seconds become a UTC day', () => {
    expect(isoDayFromUnix(1_734_134_400)).toBe('2024-12-14');
    expect(isoDayFromUnix(0)).toBeNull();
  });
});
