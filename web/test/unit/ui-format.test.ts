// Number, size and date formatting for the interface, plus the small pure
// helpers around it (search links, routes, preferences).

import { describe, expect, it } from 'vitest';

import { formatBytes, formatDecimal, formatInteger, formatSpeed, monthName, parseIsoDay } from '../../src/ui/format';
import { searchLinks } from '../../src/ui/links';
import { LANG_KEY, THEME_KEY, readPrefs, savePref, type StorageLike } from '../../src/ui/prefs';
import { hashFor, routeFromHash, ROUTES } from '../../src/ui/router';

const NBSP = ' ';
const SHA = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';

describe('formatInteger', () => {
  it('groups thousands with a no-break space (uz) or a comma (en)', () => {
    expect(formatInteger(309316, 'uz')).toBe(`309${NBSP}316`);
    expect(formatInteger(309316, 'en')).toBe('309,316');
    expect(formatInteger(1234567, 'uz')).toBe(`1${NBSP}234${NBSP}567`);
    expect(formatInteger(999, 'en')).toBe('999');
    expect(formatInteger(0, 'uz')).toBe('0');
  });

  it('keeps the sign and drops fractions', () => {
    expect(formatInteger(-1500, 'en')).toBe('-1,500');
    expect(formatInteger(12.9, 'en')).toBe('12');
    expect(formatInteger(-0.4, 'en')).toBe('0');
  });
});

describe('formatDecimal and formatBytes', () => {
  it('uses a decimal comma in Uzbek', () => {
    expect(formatDecimal(2.43, 'uz')).toBe('2,4');
    expect(formatDecimal(2.43, 'en')).toBe('2.4');
  });

  it.each([
    [0, `0${NBSP}B`],
    [68, `68${NBSP}B`],
    [999, `999${NBSP}B`],
    [1000, `1.0${NBSP}KB`],
    [14_200, `14.2${NBSP}KB`],
    [99_940, `99.9${NBSP}KB`],
    [99_950, `100${NBSP}KB`],
    [812_000, `812${NBSP}KB`],
    [999_499, `999${NBSP}KB`],
    [999_500, `1.0${NBSP}MB`],
    [11_186_326, `11.2${NBSP}MB`],
    [4_200_000_000, `4.2${NBSP}GB`],
    [3e15, `3,000${NBSP}TB`],
  ])('%d bytes -> %s (en)', (bytes, text) => {
    expect(formatBytes(bytes, 'en')).toBe(text);
  });

  it('formats sizes in Uzbek and refuses nonsense', () => {
    expect(formatBytes(11_186_326, 'uz')).toBe(`11,2${NBSP}MB`);
    expect(formatBytes(-1, 'uz')).toBe('—');
    expect(formatBytes(Number.NaN, 'en')).toBe('—');
  });

  it('formats speed as whole MB/s', () => {
    expect(formatSpeed(412.4, 'en')).toBe(`412${NBSP}MB/s`);
    expect(formatSpeed(1499.6, 'uz')).toBe(`1${NBSP}500${NBSP}MB/s`);
  });
});

describe('dates', () => {
  it('parses YYYY-MM-DD only', () => {
    expect(parseIsoDay('2024-12-14')).toEqual({ year: 2024, month: 12, day: 14 });
    expect(parseIsoDay('2024-13-01')).toBeNull();
    expect(parseIsoDay('2024-12-14T00:00:00Z')).toBeNull();
    expect(parseIsoDay('')).toBeNull();
  });

  it('names months in both languages', () => {
    expect(monthName(12, 'uz')).toBe('dekabr');
    expect(monthName(1, 'en')).toBe('January');
    expect(monthName(13, 'en')).toBe('');
  });
});

describe('searchLinks', () => {
  it('links to MalwareBazaar and VirusTotal with the hash only', () => {
    expect(searchLinks(SHA)).toEqual([
      { site: 'malwarebazaar', label: 'MalwareBazaar', href: `https://bazaar.abuse.ch/browse.php?search=sha256%3A${SHA}` },
      { site: 'virustotal', label: 'VirusTotal', href: `https://www.virustotal.com/gui/search/${SHA}` },
    ]);
  });

  it('gives no links for anything that is not 64 lowercase hex digits', () => {
    expect(searchLinks(SHA.toUpperCase())).toEqual([]);
    expect(searchLinks(SHA.slice(1))).toEqual([]);
    expect(searchLinks(`${SHA.slice(0, 63)}"`)).toEqual([]);
    expect(searchLinks(`${SHA}&x=1`)).toEqual([]);
    expect(searchLinks('')).toEqual([]);
  });
});

describe('router', () => {
  it('maps hashes to pages; anything unknown is the scanner', () => {
    expect(routeFromHash('#/lookup')).toBe('lookup');
    expect(routeFromHash('#/')).toBe('scanner');
    expect(routeFromHash('')).toBe('scanner');
    expect(routeFromHash('#main')).toBe('scanner');
    expect(routeFromHash('#/LOOKUP')).toBe('scanner');
    expect(routeFromHash('#/database')).toBe('database');
    expect(routeFromHash('#/how-it-works')).toBe('how');
    expect(routeFromHash('#/lab')).toBe('lab');
    expect(routeFromHash('#/about')).toBe('about');
    expect(routeFromHash('#/how')).toBe('scanner');
    expect(new Set(ROUTES.map(hashFor)).size).toBe(ROUTES.length);
    for (const route of ROUTES) {
      expect(routeFromHash(hashFor(route))).toBe(route);
    }
  });
});

describe('preferences', () => {
  function memory(initial: Record<string, string> = {}): StorageLike & { data: Record<string, string> } {
    const data = { ...initial };
    return {
      data,
      getItem: (key) => data[key] ?? null,
      setItem: (key, value) => {
        data[key] = value;
      },
    };
  }

  it('defaults to dark and Uzbek', () => {
    expect(readPrefs(null)).toEqual({ theme: 'dark', lang: 'uz' });
    expect(readPrefs(memory())).toEqual({ theme: 'dark', lang: 'uz' });
  });

  it('reads saved values and ignores unknown ones', () => {
    expect(readPrefs(memory({ [THEME_KEY]: 'light', [LANG_KEY]: 'en' }))).toEqual({ theme: 'light', lang: 'en' });
    expect(readPrefs(memory({ [THEME_KEY]: 'pink', [LANG_KEY]: 'ru' }))).toEqual({ theme: 'dark', lang: 'uz' });
  });

  it('survives storage that throws (blocked or full)', () => {
    const broken: StorageLike = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    expect(readPrefs(broken)).toEqual({ theme: 'dark', lang: 'uz' });
    expect(() => {
      savePref(broken, THEME_KEY, 'light');
    }).not.toThrow();
    const store = memory();
    savePref(store, LANG_KEY, 'en');
    expect(store.data).toEqual({ [LANG_KEY]: 'en' });
  });
});
