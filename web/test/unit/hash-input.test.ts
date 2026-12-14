// Pasted hash lists (IOC lists) for the lookup page.

import { describe, expect, it } from 'vitest';

import { HashInputError, MAX_HASHES, MAX_INPUT_CHARS, PREVIEW_CHARS, parseHashInput } from '../../src/ui/hash-input';

const A = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
const B = '4331d41467ff176a30dc5426c5fdc1ba4763ae552d2ca1b47551375fcffc634c';
const MD5 = 'd41d8cd98f00b204e9800998ecf8427e';
const SHA1 = 'da39a3ee5e6b4b0d3255bfef95601890afd80709';

describe('parseHashInput', () => {
  it('accepts bare hashes, sha256sum output, prefixes, quotes and separators', () => {
    const text = [A, `${B}  setup.exe`, `sha256:${A}`, `"${B}",x`, `SHA-256=${A.toUpperCase()}`].join('\n');
    const parsed = parseHashInput(text);
    expect(parsed.hashes).toEqual([A, B]);
    expect(parsed.duplicates).toBe(3);
    expect(parsed.invalid).toEqual([]);
    expect(parsed.truncated).toBe(false);
  });

  it('lowercases and keeps first-seen order', () => {
    expect(parseHashInput(`${B.toUpperCase()}\n${A}`).hashes).toEqual([B, A]);
  });

  it('splits on commas, semicolons, pipes and tabs within a line', () => {
    expect(parseHashInput(`${A},${B}`).hashes).toEqual([A, B]);
    expect(parseHashInput(`${A};${B}`).hashes).toEqual([A, B]);
    expect(parseHashInput(`${A}|${B}`).hashes).toEqual([A, B]);
    expect(parseHashInput(`${A}\t${B}`).hashes).toEqual([A, B]);
  });

  it('skips empty and comment lines; handles CRLF and CR', () => {
    const parsed = parseHashInput(`# list\r\n\r\n// note\r${A}\r\n   \n`);
    expect(parsed.hashes).toEqual([A]);
    expect(parsed.invalid).toEqual([]);
  });

  it('reports lines without a SHA-256, with 1-based numbers and a reason', () => {
    const parsed = parseHashInput([A, MD5, `${SHA1} file`, `${A}${A}`, 'hello world', A.slice(1)].join('\n'));
    expect(parsed.hashes).toEqual([A]);
    expect(parsed.invalid.map(({ line, reason }) => [line, reason])).toEqual([
      [2, 'looks-md5'],
      [3, 'looks-sha1'],
      [4, 'looks-sha512'],
      [5, 'not-sha256'],
      [6, 'not-sha256'],
    ]);
  });

  it('does not take a 64-hex run out of a longer token', () => {
    expect(parseHashInput(`x${A}`).hashes).toEqual([]);
    expect(parseHashInput(`${A}0`).hashes).toEqual([]);
    expect(parseHashInput(`${A}g`).hashes).toEqual([]);
  });

  it('shortens the preview of long bad lines', () => {
    const line = 'z'.repeat(500);
    const [bad] = parseHashInput(line).invalid;
    expect(bad?.preview.length).toBe(PREVIEW_CHARS);
    expect(bad?.preview.endsWith('…')).toBe(true);
  });

  it('keeps hostile text as data (it is only shown with textContent)', () => {
    const [bad] = parseHashInput('<img src=x onerror=alert(1)>').invalid;
    expect(bad?.preview).toBe('<img src=x onerror=alert(1)>');
  });

  it('stops at MAX_HASHES and says so', () => {
    const lines: string[] = [];
    for (let i = 0; i <= MAX_HASHES; i += 1) {
      lines.push(i.toString(16).padStart(64, '0'));
    }
    const parsed = parseHashInput(lines.join('\n'));
    expect(parsed.hashes).toHaveLength(MAX_HASHES);
    expect(parsed.truncated).toBe(true);
  });

  it('refuses text that is too large', () => {
    expect(() => parseHashInput('a'.repeat(MAX_INPUT_CHARS + 1))).toThrow(HashInputError);
    expect(parseHashInput('').hashes).toEqual([]);
  });
});
