// Scan and lookup reports for download (JSON and CSV). Built in memory from
// the results; nothing leaves the computer unless the user saves the file.
//
// File names and family names are untrusted text. In CSV a cell that starts
// with = + - @ (or a tab/CR) can run as a formula in a spreadsheet ("CSV
// injection"), so such cells get a leading apostrophe.

export type ResultStatus = 'known-malicious' | 'not-in-list' | 'could-not-check';

export interface ReportRow {
  /** File path for a scan, null for a hash lookup. */
  readonly path: string | null;
  readonly size: number | null;
  readonly status: ResultStatus;
  readonly sha256: string | null;
  readonly family: string | null;
  readonly firstSeen: string | null;
  /** Why it could not be checked (e.g. "read-failed"), else null. */
  readonly reason: string | null;
}

export interface ReportDatabase {
  readonly source: string;
  readonly entries: number;
  readonly sample: boolean;
  /** ISO 8601 or null when unknown (database loaded from a file). */
  readonly generatedAt: string | null;
  readonly snapshotUntil: string | null;
}

export type ReportKind = 'scan' | 'lookup';

const STATUS_CODE: Record<ResultStatus, string> = {
  'known-malicious': 'known_malicious',
  'not-in-list': 'not_in_list',
  'could-not-check': 'could_not_check',
};

export const REPORT_NOTE =
  '"not_in_list" means the hash is not in this list of known malware. It does not mean the file is safe.';

export function reportJson(
  kind: ReportKind,
  rows: readonly ReportRow[],
  database: ReportDatabase | null,
  createdAt: Date,
): string {
  const report = {
    tool: 'XeshQalqon',
    report_version: 1,
    kind,
    created_at: isoSeconds(createdAt),
    note: REPORT_NOTE,
    database:
      database === null
        ? null
        : {
            source: database.source,
            entries: database.entries,
            sample: database.sample,
            generated_at: database.generatedAt,
            snapshot_until: database.snapshotUntil,
          },
    results: rows.map((row) => ({
      ...(kind === 'scan' ? { path: row.path, size: row.size } : {}),
      status: STATUS_CODE[row.status],
      sha256: row.sha256,
      family: row.family,
      first_seen: row.firstSeen,
      reason: row.reason,
    })),
  };
  return `${JSON.stringify(report, null, 2)}\n`;
}

/** A spreadsheet must not read the cell as a formula. */
export function csvCell(value: string | number | null): string {
  if (value === null) {
    return '';
  }
  let text = String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/**
 * CSV (RFC 4180: CRLF, quoted when needed) with a UTF-8 byte order mark, so
 * spreadsheet programs read the Uzbek letters correctly.
 */
export function reportCsv(
  kind: ReportKind,
  rows: readonly ReportRow[],
  statusLabel: (status: ResultStatus) => string,
): string {
  const header = [
    ...(kind === 'scan' ? ['path', 'size'] : []),
    'status',
    'status_label',
    'sha256',
    'family',
    'first_seen',
    'reason',
  ];
  const lines = [header.join(',')];
  for (const row of rows) {
    const cells = [
      ...(kind === 'scan' ? [csvCell(row.path), csvCell(row.size)] : []),
      csvCell(STATUS_CODE[row.status]),
      csvCell(statusLabel(row.status)),
      csvCell(row.sha256),
      csvCell(row.family),
      csvCell(row.firstSeen),
      csvCell(row.reason),
    ];
    lines.push(cells.join(','));
  }
  return `\ufeff${lines.join('\r\n')}\r\n`;
}

function isoSeconds(date: Date): string {
  return `${date.toISOString().slice(0, 19)}Z`;
}

/** "xeshqalqon-scan-20261215-103000.csv" (local time of the user). */
export function reportFileName(kind: ReportKind, date: Date, extension: 'json' | 'csv'): string {
  const pad = (n: number): string => String(n).padStart(2, '0');
  const stamp =
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-` +
    `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  return `xeshqalqon-${kind}-${stamp}.${extension}`;
}
