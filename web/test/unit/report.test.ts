// Downloadable scan and lookup reports.

import { describe, expect, it } from 'vitest';

import { REPORT_NOTE, csvCell, reportCsv, reportFileName, reportJson, type ReportRow } from '../../src/ui/report';

const A = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
const label = (status: string): string => `label:${status}`;

const KNOWN: ReportRow = { path: 'dir/a.exe', size: 12, status: 'known-malicious', sha256: A, family: 'Fam', firstSeen: '2024-01-01', reason: null };
const NOT_IN_LIST: ReportRow = { path: 'b.txt', size: 3, status: 'not-in-list', sha256: A, family: null, firstSeen: null, reason: null };
const FAILED: ReportRow = { path: 'c.bin', size: 9, status: 'could-not-check', sha256: null, family: null, firstSeen: null, reason: 'read-failed' };
const ROWS: readonly ReportRow[] = [KNOWN, NOT_IN_LIST, FAILED];

describe('csvCell', () => {
  it('quotes commas, quotes and line breaks', () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('two\nlines')).toBe('"two\nlines"');
    expect(csvCell(null)).toBe('');
    expect(csvCell(42)).toBe('42');
  });

  it.each(['=1+1', '+1', '-1', '@SUM(A1)', '\tx', '\rx', '=HYPERLINK("http://x","y")'])(
    'turns %j into text, not a spreadsheet formula',
    (value) => {
      const cell = csvCell(value);
      expect(cell.replace(/^"/, '').startsWith("'")).toBe(true);
    },
  );

  it('leaves negative numbers (not text) alone', () => {
    expect(csvCell(-1)).toBe('-1');
  });
});

describe('reportCsv', () => {
  it('writes a BOM, CRLF lines and the scan columns', () => {
    const csv = reportCsv('scan', ROWS, label);
    expect(csv.startsWith('﻿')).toBe(true);
    expect(csv.endsWith('\r\n')).toBe(true);
    const lines = csv.slice(1).split('\r\n');
    expect(lines[0]).toBe('path,size,status,status_label,sha256,family,first_seen,reason');
    expect(lines[1]).toBe(`dir/a.exe,12,known_malicious,label:known-malicious,${A},Fam,2024-01-01,`);
    expect(lines[3]).toBe('c.bin,9,could_not_check,label:could-not-check,,,,read-failed');
  });

  it('has no path or size for a lookup', () => {
    const csv = reportCsv('lookup', [{ ...NOT_IN_LIST, path: null, size: null }], label);
    expect(csv.slice(1).split('\r\n').slice(0, 2)).toEqual([
      'status,status_label,sha256,family,first_seen,reason',
      `not_in_list,label:not-in-list,${A},,,`,
    ]);
  });

  it('neutralises a hostile file or family name', () => {
    const csv = reportCsv('scan', [{ ...KNOWN, path: '=cmd|"/c calc"!A1', family: '+evil' }], label);
    expect(csv).toContain(`"'=cmd|""/c calc""!A1",12,`);
    expect(csv).toContain(",'+evil,");
  });
});

describe('reportJson', () => {
  it('records the tool, the database and the honest note', () => {
    const json = reportJson(
      'scan',
      ROWS,
      { source: 'EMBER2024', entries: 309316, sample: false, generatedAt: '2026-12-14T16:52:18Z', snapshotUntil: '2024-12-14' },
      new Date(Date.UTC(2026, 11, 15, 10, 30, 0, 456)),
    );
    const report = JSON.parse(json) as Record<string, unknown> & { results: Record<string, unknown>[] };
    expect(report['tool']).toBe('XeshQalqon');
    expect(report['report_version']).toBe(1);
    expect(report['created_at']).toBe('2026-12-15T10:30:00Z');
    expect(report['note']).toBe(REPORT_NOTE);
    expect(REPORT_NOTE).toContain('does not mean the file is safe');
    expect(report['database']).toEqual({
      source: 'EMBER2024',
      entries: 309316,
      sample: false,
      generated_at: '2026-12-14T16:52:18Z',
      snapshot_until: '2024-12-14',
    });
    expect(report.results.map((result) => result['status'])).toEqual(['known_malicious', 'not_in_list', 'could_not_check']);
    expect(report.results[0]).toEqual({
      path: 'dir/a.exe',
      size: 12,
      status: 'known_malicious',
      sha256: A,
      family: 'Fam',
      first_seen: '2024-01-01',
      reason: null,
    });
  });

  it('leaves out path and size for a lookup, and allows no database', () => {
    const report = JSON.parse(reportJson('lookup', [NOT_IN_LIST], null, new Date(0))) as {
      database: unknown;
      results: Record<string, unknown>[];
    };
    expect(report.database).toBeNull();
    expect(Object.keys(report.results[0] ?? {})).toEqual(['status', 'sha256', 'family', 'first_seen', 'reason']);
  });

  it('never uses the word "safe" as a status', () => {
    const json = reportJson('scan', ROWS, null, new Date(0));
    expect(json.replace(REPORT_NOTE.replaceAll('"', '\\"'), '')).not.toMatch(/safe/i);
  });
});

describe('reportFileName', () => {
  it('uses the local date and time', () => {
    expect(reportFileName('scan', new Date(2026, 11, 5, 9, 3, 7), 'csv')).toBe('xeshqalqon-scan-20261205-090307.csv');
    expect(reportFileName('lookup', new Date(2026, 0, 31, 23, 59, 59), 'json')).toBe('xeshqalqon-lookup-20260131-235959.json');
  });
});
