// The current interface language and its catalogue.

import type { Lang } from '../format';
import type { ItemStatus } from '../scan-session';
import type { ScanErrorCode } from '../../scan/scan-engine';
import { en } from './en';
import { uz, type Catalog } from './uz';

export type { Catalog } from './uz';
export type { Lang } from '../format';

export const LANGS: readonly Lang[] = ['uz', 'en'];
const CATALOGS: Readonly<Record<Lang, Catalog>> = { uz, en };

let current: Lang = 'uz';

export function currentLang(): Lang {
  return current;
}

export function setLang(lang: Lang): void {
  current = lang;
}

/** Messages in the current language. */
export function t(): Catalog {
  return CATALOGS[current];
}

export function catalog(lang: Lang): Catalog {
  return CATALOGS[lang];
}

export function isLang(value: unknown): value is Lang {
  return value === 'uz' || value === 'en';
}

export function statusLabel(status: ItemStatus, messages: Catalog = t()): string {
  switch (status) {
    case 'known-malicious':
      return messages.statusKnownMalicious;
    case 'not-in-list':
      return messages.statusNotInList;
    case 'could-not-check':
      return messages.statusCouldNotCheck;
    case 'queued':
      return messages.statusQueued;
    case 'scanning':
      return messages.statusScanning;
  }
}

export function reasonLabel(reason: ScanErrorCode, messages: Catalog = t()): string {
  switch (reason) {
    case 'read-failed':
      return messages.reasonReadFailed;
    case 'cancelled':
      return messages.reasonCancelled;
    case 'no-database':
      return messages.reasonNoDatabase;
    case 'engine-failed':
      return messages.reasonEngineFailed;
  }
}
