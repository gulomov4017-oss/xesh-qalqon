// Theme and language, remembered on this device only (localStorage, no
// cookies). public/prefs-init.js applies the same keys before first paint.

import { isLang, type Lang } from './i18n/i18n';

export type Theme = 'dark' | 'light';

export const THEME_KEY = 'xq-theme';
export const LANG_KEY = 'xq-lang';

/** Browser chrome colour per theme: the page background (--bg in app.css). */
export const THEME_COLORS: Readonly<Record<Theme, string>> = { dark: '#0b0f14', light: '#f4f6f9' };

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface Prefs {
  readonly theme: Theme;
  readonly lang: Lang;
}

/** localStorage, or null where it is blocked (some privacy modes throw). */
export function browserStorage(): StorageLike | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function read(storage: StorageLike | null, key: string): string | null {
  try {
    return storage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

export function readPrefs(storage: StorageLike | null): Prefs {
  const theme = read(storage, THEME_KEY);
  const lang = read(storage, LANG_KEY);
  return { theme: theme === 'light' ? 'light' : 'dark', lang: isLang(lang) ? lang : 'uz' };
}

export function savePref(storage: StorageLike | null, key: typeof THEME_KEY | typeof LANG_KEY, value: string): void {
  try {
    storage?.setItem(key, value);
  } catch {
    // Storage full or blocked: the choice still applies to this visit.
  }
}
