// English interface text. The Catalog type makes a missing key or a
// different parameter list a compile error.

import { formatInteger, monthName, parseIsoDay } from '../format';
import type { Catalog } from './uz';

const n = (value: number): string => formatInteger(value, 'en');
const plural = (count: number, one: string, many: string): string => `${n(count)} ${count === 1 ? one : many}`;

export const en: Catalog = {
  langName: 'English',
  skipToContent: 'Skip to main content',
  menuOpen: 'Open menu',
  navLabel: 'Sections',
  navScanner: 'Scanner',
  navLookup: 'Hash lookup',
  pageTitle: (page) => `${page} — XeshQalqon`,

  dbLoading: 'Loading the database…',
  dbSource: (source) => `Database: ${source}`,
  dbSnapshot: (isoDay) => {
    const day = parseIsoDay(isoDay);
    return day === null
      ? `Static snapshot, up to ${isoDay}`
      : `Static snapshot, up to ${monthName(day.month, 'en')} ${String(day.year)}`;
  },
  dbBuilt: (isoDay) => `Built ${isoDay}`,
  dbFromFile: 'Loaded from a file you chose',
  dbSample: 'Sample database: test data, not real malware hashes',
  dbEntries: 'Hashes',
  dbSize: 'Size',
  dbLoadTime: 'Load time',
  dbFailed: 'The database did not load: files cannot be checked.',
  dbReason: (code) => `Reason: ${code}`,
  dbOwnRejected: (code) => `The database you chose was rejected (${code}). The previous one is still in use.`,
  dbLoadOwn: 'Load your own database…',
  dbNotice: 'NOTICE',
  dbLicence: 'Licence',

  langGroup: 'Language',
  themeGroup: 'Theme',
  themeDark: 'Dark',
  themeLight: 'Light',

  scannerTitle: 'Scanner',
  dropTitle: 'Drop files or folders here',
  dropHintEmpty: 'Your files never leave your computer — the check runs in this browser.',
  dropHintMore: 'You can add more files. They never leave your computer.',
  dropActive: 'Release to check them in this browser',
  pickFiles: 'Choose files',
  pickFolder: 'Choose a folder',
  progressLabel: 'Scan progress',
  progressFiles: (done, total) => `${n(done)} / ${plural(total, 'file', 'files')}`,
  progressCurrent: (name) => `Checking: ${name}`,
  cancel: 'Cancel',
  clearResults: 'Clear results',
  collectTruncated: (count) => `Too many files: only the first ${n(count)} were taken.`,
  collectUnreadable: (count) => `The browser could not open ${plural(count, 'item', 'items')}.`,
  announceDone: (files, known) => `Scan finished: ${plural(files, 'file', 'files')}, ${n(known)} known malicious.`,
  announceCancelled: 'Scan cancelled.',

  statusKnownMalicious: 'Known malicious',
  statusNotInList: 'Not in known-malware list',
  statusCouldNotCheck: 'Could not check',
  statusQueued: 'Queued',
  statusScanning: 'Checking',
  reasonReadFailed: 'The file could not be read: no permission, or it changed while being read',
  reasonCancelled: 'Cancelled',
  reasonNoDatabase: 'No database loaded',
  reasonEngineFailed: 'Engine error',

  filterGroup: 'Filter results',
  filterAll: 'All',
  exportGroup: 'Download report',
  resultsCaption: 'Scan results',
  colStatus: 'Status',
  colFile: 'File',
  colSize: 'Size',
  colFamily: 'Family',
  colFirstSeen: 'First seen',
  colSearch: 'Search',
  copyHash: 'Copy SHA-256',
  copied: 'Copied',
  copyFailed: 'Could not copy',
  searchLinkTitle: 'Opens in a new tab. Only the hash is sent to that site, never the file.',
  showMore: (count) => `Show ${n(count)} more`,
  shownOf: (shown, total) => `Showing ${n(shown)} of ${n(total)}`,
  noRowsForFilter: 'No results for this filter.',
  limitsNote:
    '“Not in known-malware list” does not mean the file is safe: only known malicious files are found, ' +
    'and changing a single byte gives a completely different hash. This is not a replacement for an antivirus.',

  explainOpen: (name) => `${name}: show the explanation`,
  explainFoundTitle: 'What was found',
  explainFoundFile: 'This file is byte-for-byte identical to a known malicious file: its SHA-256 is in the malware list.',
  explainFoundHash: 'This hash belongs to a known malicious file: it is in the malware list.',
  explainFamily: (family) => `Family: ${family}. This is the name antivirus vendors use for this kind of malware.`,
  explainFamilyUnknown: 'Family unknown: the database has no name for it.',
  explainFirstSeen: (day) => `First seen on ${day}.`,
  explainEicar:
    'This is the EICAR antivirus test file. It is harmless, but antivirus programs deliberately treat it as ' +
    'malicious: it shows that the check works.',
  explainTodoTitle: 'What to do',
  explainTodoFile: 'Do not open it, and delete it. If you have already opened it, run a full antivirus scan.',
  explainTodoHash: 'If a file with this hash is on your computer, do not open it, and delete it.',
  explainMore: 'More (only the hash is sent to these sites):',

  lookupTitle: 'Hash lookup',
  lookupIntro: 'Paste SHA-256 hashes, one per line. sha256sum output and comma-separated lists work too.',
  lookupLabel: 'SHA-256 hashes',
  lookupCheck: 'Check',
  lookupClear: 'Clear',
  lookupShortcut: 'Ctrl + Enter: check',
  lookupWaiting: 'Waiting for the database…',
  lookupEmpty: 'No SHA-256 found in the text.',
  lookupTooLarge: 'The text is too large: check it in parts.',
  lookupTruncated: (max) => `At most ${n(max)} hashes are checked at once; the rest were left out.`,
  lookupDuplicates: (count) => `${plural(count, 'duplicate', 'duplicates')} counted once.`,
  lookupChecked: (count) => `${plural(count, 'hash', 'hashes')} checked.`,
  lookupInvalidTitle: (count) => `${plural(count, 'line has', 'lines have')} no SHA-256`,
  lookupLine: (line) => `line ${n(line)}`,
  lookupFailed: (code) => `The lookup failed (${code}).`,
  invalidNotSha256: 'Not a SHA-256: 64 hexadecimal digits are needed',
  invalidMd5: 'Looks like MD5: the database works with SHA-256 only',
  invalidSha1: 'Looks like SHA-1: the database works with SHA-256 only',
  invalidSha512: 'Looks like SHA-512: the database works with SHA-256 only',
  lookupResultsCaption: 'Lookup results',
};
