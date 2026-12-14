// manifest.json (schema 1, docs/db-format.md): the small file the site reads
// before downloading signatures.bin. Same rules as tools/db/xqdb/manifest.py.
//
// The manifest comes over the network and is untrusted: every field is
// checked, unknown fields are ignored, and the strings in it are only ever
// shown with textContent.

export const MANIFEST_SCHEMA = 1;
export const DB_FORMAT_VERSION = 1;
/** A manifest is a few hundred bytes; anything far larger is not one. */
export const MAX_MANIFEST_BYTES = 16 * 1024;
const MAX_TEXT = 200;
const HEADER_SIZE = 96;

const FILE_NAME = /^[a-z0-9][a-z0-9._-]{0,59}\.bin$/;
const HEX64 = /^[0-9a-f]{64}$/;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

export interface DbManifest {
  readonly schema: 1;
  readonly formatVersion: 1;
  /** File name next to the manifest. */
  readonly file: string;
  readonly bytes: number;
  /** SHA-256 of the whole file, hex. */
  readonly sha256: string;
  /** The file header's integrity seal, hex. */
  readonly integrity: string;
  readonly entries: number;
  readonly families: number;
  readonly source: string;
  readonly sample: boolean;
  /** ISO 8601 UTC, e.g. 2026-12-14T00:00:00Z. */
  readonly generatedAt: string;
  readonly firstSeen: { readonly from: string; readonly to: string } | null;
  readonly windowDays: number | null;
  /** Last day of a fixed dataset that is no longer updated (YYYY-MM-DD), or null for a live feed. */
  readonly snapshotUntil: string | null;
  readonly attribution: { readonly text: string; readonly url: string } | null;
}

export class ManifestError extends Error {
  constructor(detail: string) {
    super(detail);
    this.name = 'ManifestError';
  }
}

type Fields = Readonly<Record<string, unknown>>;

function isRecord(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function count(value: unknown, name: string, min = 0): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min) {
    throw new ManifestError(`${name} must be an integer >= ${String(min)}`);
  }
  return value;
}

function text(value: unknown, name: string, pattern: RegExp): string {
  if (typeof value !== 'string' || !pattern.test(value)) {
    throw new ManifestError(`${name} has the wrong form`);
  }
  return value;
}

function isRealDay(value: string): boolean {
  // Rejects 2024-02-30: Date rolls it over to March.
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function hasExactKeys(value: Fields, keys: readonly string[]): boolean {
  const own = Object.keys(value);
  return own.length === keys.length && keys.every((key) => own.includes(key));
}

/** The manifest, or a ManifestError saying which rule it breaks. */
export function parseManifest(data: unknown): DbManifest {
  if (!isRecord(data)) {
    throw new ManifestError('not an object');
  }
  if (data['schema'] !== MANIFEST_SCHEMA) {
    throw new ManifestError('unsupported schema');
  }
  if (data['format_version'] !== DB_FORMAT_VERSION) {
    throw new ManifestError('unsupported format_version');
  }
  const file = text(data['file'], 'file', FILE_NAME);
  const bytes = count(data['bytes'], 'bytes', HEADER_SIZE);
  const sha256 = text(data['sha256'], 'sha256', HEX64);
  const integrity = text(data['integrity'], 'integrity', HEX64);
  const entries = count(data['entries'], 'entries');
  const families = count(data['families'], 'families');
  const source = data['source'];
  if (typeof source !== 'string' || !/^[\x20-\x7e]{1,32}$/.test(source)) {
    throw new ManifestError('bad source');
  }
  const sample = data['sample'];
  if (typeof sample !== 'boolean') {
    throw new ManifestError('sample must be true or false');
  }
  const generatedAt = text(data['generated_at'], 'generated_at', ISO_TIME);

  let firstSeen: DbManifest['firstSeen'] = null;
  const rawFirstSeen = data['first_seen'];
  if (rawFirstSeen !== null && rawFirstSeen !== undefined) {
    if (!isRecord(rawFirstSeen) || !hasExactKeys(rawFirstSeen, ['from', 'to'])) {
      throw new ManifestError('bad first_seen');
    }
    const from = text(rawFirstSeen['from'], 'first_seen.from', ISO_DAY);
    const to = text(rawFirstSeen['to'], 'first_seen.to', ISO_DAY);
    if (!isRealDay(from) || !isRealDay(to) || from > to) {
      throw new ManifestError('bad first_seen dates');
    }
    firstSeen = { from, to };
  }

  const rawWindow = data['window_days'];
  const windowDays = rawWindow === null || rawWindow === undefined ? null : count(rawWindow, 'window_days', 1);

  let snapshotUntil: string | null = null;
  const rawSnapshot = data['snapshot_until'];
  if (rawSnapshot !== null && rawSnapshot !== undefined) {
    snapshotUntil = text(rawSnapshot, 'snapshot_until', ISO_DAY);
    if (!isRealDay(snapshotUntil)) {
      throw new ManifestError('bad snapshot_until');
    }
  }

  let attribution: DbManifest['attribution'] = null;
  const rawAttribution = data['attribution'];
  if (rawAttribution !== null && rawAttribution !== undefined) {
    if (!isRecord(rawAttribution) || !hasExactKeys(rawAttribution, ['text', 'url'])) {
      throw new ManifestError('bad attribution');
    }
    const label = rawAttribution['text'];
    const url = rawAttribution['url'];
    if (typeof label !== 'string' || label.length < 1 || label.length > MAX_TEXT) {
      throw new ManifestError('bad attribution text');
    }
    if (typeof url !== 'string' || url.length > MAX_TEXT || !isHttpsUrl(url)) {
      throw new ManifestError('attribution url must be https');
    }
    attribution = { text: label, url };
  }

  return {
    schema: MANIFEST_SCHEMA,
    formatVersion: DB_FORMAT_VERSION,
    file,
    bytes,
    sha256,
    integrity,
    entries,
    families,
    source,
    sample,
    generatedAt,
    firstSeen,
    windowDays,
    snapshotUntil,
    attribution,
  };
}

function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Checks the downloaded file's header against the manifest before the file
 * is loaded: size, magic, entry count, family count, sample flag and the
 * integrity seal. The loader then verifies the seal over the whole file, so
 * together they prove the file is the one the manifest describes. Returns
 * the name of the first field that differs, or null.
 */
export function headerMismatch(bytes: Uint8Array, manifest: DbManifest): string | null {
  if (bytes.length !== manifest.bytes) {
    return 'bytes';
  }
  const magic = [0x58, 0x51, 0x53, 0x49, 0x47, 0x44, 0x42, 0x00];
  if (!magic.every((value, index) => bytes[index] === value)) {
    return 'magic';
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint16(8, true) !== manifest.formatVersion) {
    return 'format_version';
  }
  if ((view.getUint16(10, true) & 1) !== (manifest.sample ? 1 : 0)) {
    return 'sample';
  }
  if (view.getUint32(12, true) !== manifest.entries) {
    return 'entries';
  }
  if (view.getUint32(16, true) !== manifest.families) {
    return 'families';
  }
  let seal = '';
  for (const byte of bytes.subarray(64, 96)) {
    seal += byte.toString(16).padStart(2, '0');
  }
  return seal === manifest.integrity ? null : 'integrity';
}
