// Number, size and date formatting for the two interface languages. Written
// by hand instead of Intl: browsers ship different locale data for Uzbek,
// and these few rules must look the same everywhere.

export type Lang = 'uz' | 'en';

/** No-break space: a number never wraps away from its unit. */
const NBSP = '\u00a0';

/** 309316 -> "309 316" (uz) or "309,316" (en). Integers only. */
export function formatInteger(value: number, lang: Lang): string {
  const whole = Math.trunc(Math.abs(value));
  const digits = String(whole);
  const groups: string[] = [];
  for (let end = digits.length; end > 0; end -= 3) {
    groups.unshift(digits.slice(Math.max(0, end - 3), end));
  }
  const sign = value < 0 && whole !== 0 ? '-' : '';
  return sign + groups.join(lang === 'uz' ? NBSP : ',');
}

/** One decimal place: 2.43 -> "2,4" (uz) or "2.4" (en). */
export function formatDecimal(value: number, lang: Lang): string {
  const fixed = value.toFixed(1);
  return lang === 'uz' ? fixed.replace('.', ',') : fixed;
}

/** A fixed number of decimal places: (0.7071, 3) -> "0,707" (uz) or "0.707" (en). */
export function formatFixed(value: number, digits: number, lang: Lang): string {
  if (!Number.isFinite(value)) {
    return '—';
  }
  const fixed = value.toFixed(digits);
  return lang === 'uz' ? fixed.replace('.', ',') : fixed;
}

const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const;

/**
 * File size in decimal units (1 KB = 1000 bytes), the way the database
 * budget is measured: "68 B", "14,2 KB", "812 KB", "4,2 GB".
 */
export function formatBytes(bytes: number, lang: Lang): string {
  if (!Number.isFinite(bytes) || bytes < 0) {
    return '—';
  }
  let value = bytes;
  let unit = 0;
  while (value >= 1000 && unit < UNITS.length - 1) {
    value /= 1000;
    unit += 1;
  }
  if (unit === 0) {
    return `${formatInteger(value, lang)}${NBSP}B`;
  }
  // 999.95 KB would round to "1000,0 KB": show it as the next unit instead.
  const last = unit === UNITS.length - 1;
  if (value >= 99.95 && (value < 999.5 || last)) {
    return `${formatInteger(Math.round(value), lang)}${NBSP}${UNITS[unit] ?? 'B'}`;
  }
  if (value >= 999.5) {
    return `${formatDecimal(value / 1000, lang)}${NBSP}${UNITS[unit + 1] ?? 'B'}`;
  }
  return `${formatDecimal(value, lang)}${NBSP}${UNITS[unit] ?? 'B'}`;
}

/** Throughput in MB/s, whole numbers: "412 MB/s". */
export function formatSpeed(mbPerSecond: number, lang: Lang): string {
  return `${formatInteger(Math.round(mbPerSecond), lang)}${NBSP}MB/s`;
}

const MONTHS_UZ = [
  'yanvar',
  'fevral',
  'mart',
  'aprel',
  'may',
  'iyun',
  'iyul',
  'avgust',
  'sentabr',
  'oktabr',
  'noyabr',
  'dekabr',
] as const;

const MONTHS_EN = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

/** "2024-12-14" -> { year: 2024, month: 12 }, or null for anything else. */
export function parseIsoDay(iso: string): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (match === null) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  return { year, month, day };
}

/** Month name for 1..12: "dekabr" / "December". */
export function monthName(month: number, lang: Lang): string {
  const names = lang === 'uz' ? MONTHS_UZ : MONTHS_EN;
  return names[month - 1] ?? '';
}

/** A Unix time (seconds) as YYYY-MM-DD in UTC, or null when it is not set. */
export function isoDayFromUnix(seconds: number): string | null {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return null;
  }
  return new Date(seconds * 1000).toISOString().slice(0, 10);
}
