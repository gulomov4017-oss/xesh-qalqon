// Interface text: both languages have the same keys, Uzbek uses the official
// letters ʻ (U+02BB) and ʼ (U+02BC), and the result names are the ones fixed
// in docs/adr/0009-ui-design-direction.md.

import { describe, expect, it } from 'vitest';

import { en } from '../../src/ui/i18n/en';
import { catalog, reasonLabel, statusLabel, type Catalog } from '../../src/ui/i18n/i18n';
import { uz } from '../../src/ui/i18n/uz';
import { AUTHOR_GITHUB, AUTHOR_NAME } from '../../src/ui/site';

type Entry = string | readonly string[] | ((...args: unknown[]) => string);

/** Sample arguments: a date for text parameters, a count for number ones. */
const SAMPLE_TEXT = new Set(['pageTitle', 'dbSource', 'dbSnapshot', 'dbBuilt', 'dbReason', 'dbOwnRejected', 'progressCurrent',
  'explainOpen', 'explainFamily', 'explainFirstSeen', 'lookupFailed']);

/** Every text of a catalogue; functions are called with sample arguments. */
function texts(messages: Catalog): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const [key, value] of Object.entries(messages) as [string, Entry][]) {
    if (typeof value === 'string') {
      out.set(key, [value]);
    } else if (typeof value !== 'function') {
      out.set(key, [...value]);
    } else {
      const sample = SAMPLE_TEXT.has(key) ? '2024-12-14' : 1234;
      out.set(key, [value(...Array.from({ length: value.length }, () => sample))]);
    }
  }
  return out;
}

describe('catalogues', () => {
  it('have the same keys, kinds and parameter counts', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(uz).sort());
    for (const key of Object.keys(uz) as (keyof Catalog)[]) {
      const a = uz[key] as Entry;
      const b = en[key] as Entry;
      expect(typeof b, key).toBe(typeof a);
      if (typeof a === 'function' && typeof b === 'function') {
        expect(b.length, key).toBe(a.length);
      }
      // Lists (limitations, privacy, steps) must say the same number of things.
      expect(Array.isArray(b), key).toBe(Array.isArray(a));
      if (Array.isArray(a) && Array.isArray(b)) {
        expect(b.length, key).toBe(a.length);
        expect(a.length, key).toBeGreaterThan(0);
      }
    }
  });

  it('produce non-empty text for every key', () => {
    for (const messages of [uz, en]) {
      for (const [key, values] of texts(messages)) {
        for (const value of values) {
          expect(value.trim(), key).not.toBe('');
          expect(value, key).not.toMatch(/undefined|NaN|\[object/);
        }
      }
    }
  });

  it('Uzbek uses ʻ and ʼ, never ASCII or typographic apostrophes', () => {
    let modifierLetters = 0;
    for (const [key, values] of texts(uz)) {
      for (const value of values) {
        expect(value, key).not.toMatch(/['‘’`´]/);
        modifierLetters += (value.match(/[ʻʼ]/g) ?? []).length;
      }
    }
    expect(modifierLetters).toBeGreaterThan(40);
    // oʻ / gʻ take the turned comma (U+02BB); the tutuq belgisi is U+02BC.
    expect(uz.statusNotInList).toBe('Zararlilar roʻyxatida yoʻq');
    expect(uz.statusKnownMalicious).toBe('Maʼlum zararli');
  });

  it('English has no Uzbek modifier letters', () => {
    for (const [key, values] of texts(en)) {
      for (const value of values) {
        expect(value, key).not.toMatch(/[ʻʼ]/);
      }
    }
  });
});

describe('result names (ADR 0009)', () => {
  it('are exactly these three in each language', () => {
    expect([statusLabel('known-malicious', uz), statusLabel('not-in-list', uz), statusLabel('could-not-check', uz)]).toEqual([
      'Maʼlum zararli',
      'Zararlilar roʻyxatida yoʻq',
      'Tekshirib boʻlmadi',
    ]);
    expect([statusLabel('known-malicious', en), statusLabel('not-in-list', en), statusLabel('could-not-check', en)]).toEqual([
      'Known malicious',
      'Not in known-malware list',
      'Could not check',
    ]);
  });

  it('never call a file safe or clean, and no status is "Error"', () => {
    for (const messages of [uz, en]) {
      for (const status of ['known-malicious', 'not-in-list', 'could-not-check', 'queued', 'scanning'] as const) {
        const text = statusLabel(status, messages);
        expect(text).not.toMatch(/safe|clean|xavfsiz|toza|error|xato/i);
      }
    }
  });

  it('give every reason a label', () => {
    for (const messages of [uz, en]) {
      for (const reason of ['read-failed', 'cancelled', 'no-database', 'engine-failed'] as const) {
        expect(reasonLabel(reason, messages)).not.toBe('');
      }
    }
  });

  it('keep the two sentences the user asked for', () => {
    expect(uz.dropHintEmpty).toBe('Fayllaringiz kompyuteringizdan chiqmaydi — tekshiruv shu brauzerda boʻladi.');
    expect(uz.explainTodoFile.startsWith('Uni ochmang va oʻchirib tashlang.')).toBe(true);
    expect(en.dropHintEmpty).toBe('Your files never leave your computer — the check runs in this browser.');
  });

  it('describe the static EMBER2024 snapshot by month', () => {
    expect(catalog('uz').dbSnapshot('2024-12-14')).toBe('Statik toʻplam, 2024-yil dekabrgacha');
    expect(catalog('en').dbSnapshot('2024-12-14')).toBe('Static snapshot, up to December 2024');
  });
});

describe('author', () => {
  it('is written with the official ʻ (U+02BB) and links to an https GitHub page', () => {
    expect(AUTHOR_NAME).toBe('Ozodbek G\u02bbulomov');
    expect(AUTHOR_NAME).not.toMatch(/['‘’`´ʼ]/);
    expect(AUTHOR_GITHUB).toMatch(/^https:\/\/github\.com\/[\w-]+$/);
    expect(uz.authorLabel).toBe('Muallif');
  });
});
