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
  limitsLink: 'More: limitations',

  // --- phase 5: Database, How it works, Lab, About ---
  navDatabase: 'Database',
  navHow: 'How it works',
  navLab: 'Lab',
  navAbout: 'About & limits',
  working: 'Working…',
  needsDatabase: 'This needs a loaded database.',
  actionFailed: (code) => `It did not work (${code}).`,

  dbTitle: 'Database',
  dbIntro:
    'The scanner only recognises the hashes in this list. This page shows where the list comes from and how ' +
    'the C++ hash table stores it.',
  dbListTitle: 'The list',
  dbSourceLabel: 'Source',
  dbKind: 'Kind',
  dbKindWindow: (days) => `Last ${plural(days, 'day', 'days')}`,
  dbKindSample: 'Test data (sample)',
  dbKindFile: 'A file you chose',
  dbFirstSeenRange: 'First seen',
  dbGenerated: 'Generated (UTC)',
  dbFamilies: 'Families',
  dbFormat: 'Format version',
  dbFileSha: 'File SHA-256',
  dbSeal: 'Integrity seal',
  dbSealNote:
    'The seal sits in the file header. The C++ loader recomputes it over the whole file: if a single byte ' +
    'changes, the database is rejected.',
  dbVerify:
    'Check it yourself: download signatures.bin; the output of sha256sum must equal “File SHA-256” above.',
  dbFiles: 'Files',
  dbNoManifest: 'This database was loaded from a file you chose: there is no manifest, so its size and hash are not shown.',
  dbTableTitle: 'Hash table (C++ SignatureTable, live)',
  dbTableIntro:
    'These numbers come from the table running in this browser right now. Each hash goes to a bucket chosen by ' +
    'its first 8 bytes; hashes that share a bucket form a chain.',
  statBuckets: 'Buckets (m)',
  statEntries: 'Entries (n)',
  statLoad: 'Load factor α = n / m',
  statEmpty: 'Empty buckets',
  statEmptyValue: (count, percent, theory) => `${count} (${percent} %; theory: ${theory} %)`,
  statLongest: 'Longest chain',
  statAverageChain: 'Average chain (non-empty buckets)',
  statProbes: 'Average comparisons (hit)',
  statProbesValue: (value, theory) => `${value} (theory: 1 + α/2 = ${theory})`,
  statRehash: 'Rehash count',
  statRehashNote:
    'The loader knows the number of entries in advance and sizes the buckets once, so no rehash happens here. ' +
    'The small table on the “How it works” page shows how the table grows.',
  statMemory: 'Memory (table)',
  histTitle: 'Chain lengths',
  histIntro:
    'How many buckets hold how many entries. Because the hashes are random, this is very close to the Poisson ' +
    'distribution: m · e^(−α) · αᵏ / k!',
  histLength: 'Chain length',
  histActual: 'Buckets',
  histTheory: 'Theory',
  histLast: (length) => `${n(length)} or more`,
  speedTitle: 'Lookup speed',
  speedIntro:
    'Looks up random hashes a million times inside WASM (the JavaScript call is not counted). ' +
    'Target: under 1 µs per lookup.',
  speedRun: 'Measure',
  speedResult: (hit, miss, iterations) =>
    `Hit: ${hit} ns · miss: ${miss} ns (${n(iterations)} each).`,
  ownTitle: 'Your own database',
  ownText:
    'We cannot publish a database built from MalwareBazaar (abuse.ch) data without their consent. You can build ' +
    'one on your computer with your own free key and load it here. It also stays in this browser only and is ' +
    'forgotten when the page reloads.',
  ownHow: 'How to build the database (GitHub)',

  howTitle: 'How it works',
  howIntro:
    'Your file never leaves your computer. The browser reads it in pieces, SHA-256 written in C++ computes a ' +
    '64-character “fingerprint”, and that fingerprint is looked up in a table of known malicious files.',
  journeyTitle: 'The journey of a file',
  step1Title: 'File',
  step1: 'The browser reads the file in 4 MiB pieces, so even a large file does not fill the memory. Nothing is sent over the network.',
  step2Title: 'SHA-256',
  step2: 'In a separate thread (a Web Worker), C++ code feeds every piece to SHA-256. The result is 32 bytes: 64 hexadecimal digits.',
  step3Title: 'Bucket',
  step3: 'The first 8 bytes of the hash (16 digits) are read as a number and divided by the number of buckets. The remainder is the bucket.',
  step4Title: 'Match',
  step4:
    'Only the chain in that bucket is checked, usually 1–2 comparisons. If all 32 bytes match, the result is ' +
    '“Known malicious”.',
  tryTitle: 'Try it yourself',
  tryIntro: 'Type some text or choose a file: the four steps are shown with real values.',
  tryTextLabel: 'Text',
  tryDefault: 'Hello, world!',
  tryRunText: 'Show the journey of the text',
  tryPickFile: 'Choose a file',
  tryInput: 'Input',
  tryInputText: (bytes) => `Text, ${plural(bytes, 'byte', 'bytes')} (UTF-8)`,
  tryKey: 'Bucket key (first 8 bytes)',
  tryBucket: 'Bucket',
  tryBucketValue: (key, buckets, bucket) => `${key} mod ${buckets} = ${bucket}`,
  tryChain: 'Chain',
  tryChainEmpty: 'This bucket is empty: no comparison is needed.',
  tryChainCount: (count, comparisons) =>
    `${plural(count, 'hash', 'hashes')} in the bucket, ${plural(comparisons, 'comparison', 'comparisons')} made.`,
  tryChainMore: 'The chain is longer; only its start is shown.',
  tryResult: 'Result',
  tryNoDatabase: 'No database is loaded: the hash was computed, but it cannot be looked up.',
  demoTitle: 'A small table: a phone book',
  demoIntro:
    'This is the real C++ SignatureTable too, only it starts with 7 buckets. Add a name: its SHA-256 is ' +
    'computed and its bucket is found. When α = n / m goes above one, the table grows to a prime at least twice ' +
    'as large and every entry is placed again (a rehash).',
  demoLabel: 'Name',
  demoAdd: 'Add',
  demoAddMany: (count) => plural(count, 'more name', 'more names'),
  demoClear: 'Clear',
  demoEmpty: 'The table is empty. Add a name.',
  demoSummary: (entries, buckets, alpha, longest, rehashes) =>
    `n = ${entries} · m = ${buckets} · α = ${alpha} · longest chain = ${longest} · rehashes = ${rehashes}`,
  demoStep: (word, prefix, buckets, bucket) => `“${word}” → SHA-256 ${prefix}… → key mod ${buckets} = ${bucket}`,
  demoDuplicate: (word) => `“${word}” is already in the table: it is not added twice.`,
  demoRehash: (from, to) => `α went above one: the table grew from ${from} to ${to} buckets and every entry was placed again.`,
  demoFull: (max) => `At most ${plural(max, 'name', 'names')}.`,
  demoBucketsLabel: 'Buckets and chains',
  demoBucket: (index) => `Bucket ${n(index)}`,
  whyTitle: 'Why can SHA-256 itself be the key?',
  whyText:
    'In an ordinary hash table, a key such as a name must first be turned into a number and mixed: XeshJadval used ' +
    'h = h·31 + c. A SHA-256 is already an evenly spread number: its first 8 bytes are enough to choose a bucket. ' +
    'This also closes another risk, shown by the HashDoS experiment in the Lab.',
  whyLink: 'The HashDoS experiment',

  labTitle: 'Lab',
  labIntro:
    'These experiments show the strengths and weaknesses of looking files up by hash. Everything runs in this ' +
    'browser, in C++ (WebAssembly) code.',
  byteTitle: 'Change 1 byte',
  byteIntro:
    'A hash is the fingerprint of a file. Change a single byte and the fingerprint is completely different. ' +
    'That is why a slightly modified malicious file is not found in the list.',
  byteOriginal: 'Original text',
  byteChanged: 'Modified text',
  byteFlip: 'Change one letter',
  byteCompare: 'Compare the hashes',
  byteDiff: (chars, bits) => `${n(chars)} of 64 digits and ${n(bits)} of 256 bits differ.`,
  byteSame: 'The texts are identical, so the hashes are identical too.',
  byteFileTitle: 'With your own file',
  byteFileIntro:
    'Choose a file: the page changes one byte in an in-memory copy and checks both. Your file is not changed ' +
    'and is not sent anywhere. If you choose the EICAR test file, the original is “Known malicious” and the copy ' +
    'is “Not in known-malware list”.',
  byteFilePick: 'Choose a file',
  byteFileOriginal: 'Original file',
  byteFileChanged: (offset, before, after) => `Copy: byte ${n(offset)} ${before} → ${after}`,
  byteFileEmpty: 'The file is empty: there is no byte to change.',
  dosTitle: 'HashDoS: collisions on purpose',
  dosIntro:
    'XeshJadval used h = h·31 + c. “Aa” and “BB” have the same hash: 65·31 + 97 = 66·31 + 66 = 2112. Every ' +
    'string built from these two blocks has the same hash as well, so all of them land in one bucket and lookups ' +
    'crawl along the chain. Doing this on purpose is called a HashDoS attack.',
  dosBlocks: 'Strings',
  dosRun: 'Run',
  dosSample: (hash) => `The first strings. All of them have the polynomial hash ${hash}:`,
  dosMetric: 'Measure',
  dosPoly: 'Polynomial h·31 + c',
  dosDigest: 'SHA-256 key',
  dosKeys: 'Strings',
  dosBuckets: 'Buckets',
  dosUsed: 'Buckets in use',
  dosLongest: 'Longest chain',
  dosComparisons: 'Comparisons to find each string once',
  dosRatio: (ratio) => `${ratio} times more work with the polynomial hash.`,
  dosNote:
    'An honest note: SHA-256 is a public algorithm too. If the bucket count is known, inputs that share a bucket ' +
    'can be found with enough attempts. But the keys in the XeshQalqon table are added by us (from a checked ' +
    'dataset), not by an attacker, so that risk does not apply here. Programs that accept keys from the internet ' +
    'use a hash with a secret random key, such as SipHash.',
  eicarTitle: 'Self-test with EICAR',
  eicarIntro:
    'EICAR is a harmless test file agreed on by antivirus vendors: antivirus programs deliberately treat it as ' +
    '“malicious”. We do not host it, or an antivirus might block the site itself. The database only holds its ' +
    'SHA-256.',
  eicarSteps: [
    'Download the test file from eicar.org (link below). If your antivirus deletes it or warns you at once, that ' +
      'is normal: it means the antivirus works.',
    'Drop the file on the “Scanner” page.',
    'Expected result: “Known malicious”, family EICAR-Test-File.',
    'Delete the file after the check.',
  ],
  eicarLink: 'EICAR test file download page (eicar.org)',
  eicarHash: 'Expected SHA-256',
  eicarInDb: 'The loaded database has the EICAR hash: the test works.',
  eicarNotInDb: 'The loaded database does not have the EICAR hash: the test will not pass with it.',
  eicarScanner: 'Go to the scanner',

  aboutTitle: 'About & limitations',
  aboutIntro:
    'XeshQalqon is an open-source project that compares files with a list of known malicious files. SHA-256 and ' +
    'the hash table are written in C++ and run in the browser as WebAssembly.',
  limitsTitle: 'Limitations',
  limitsList: [
    'Only known files are found. New malware, or malware not yet on the list, is not found.',
    'Change one byte in a file and its hash is completely different: a modified, rebuilt or encrypted copy is ' +
      'not found.',
    'Archives are not opened: the hash of the ZIP file itself is checked, not the files inside it.',
    'The database was collected up to a certain day: malware that appeared later is not in it. The date is on the ' +
      '“Database” page.',
    'Names do not matter: a renamed malicious file is still found.',
    '“Not in known-malware list” does not mean the file is safe. This does not replace an antivirus: there is no ' +
      'real-time protection and no behaviour analysis.',
  ],
  privacyTitle: 'Privacy',
  privacyList: [
    'Your files are not sent anywhere: hashing and lookup happen in this browser.',
    'No analytics, no ads, no cookies. No third-party scripts, fonts or CDNs.',
    'The site loads only its own files: the page, the C++ engine (WebAssembly) and the database.',
    'Your language and theme choices are kept in this device’s localStorage. So that the site works without ' +
      'internet, the browser also keeps a copy of the site and of the database (its size is on the Database page). ' +
      'Your files and results are not stored.',
    'MalwareBazaar and VirusTotal links open only when you click them. Only the hash goes to them; the page you ' +
      'came from (the referrer) is not sent.',
    'JSON and CSV reports are made in this browser and saved only if you save them.',
  ],
  threatTitle: 'Threat model (short)',
  threatProtectsTitle: 'What it protects against',
  threatProtects: [
    'File contents leaving your computer: nothing is uploaded for the check.',
    'Malicious file names running as code on the page: names are shown only as text, and a strict CSP blocks ' +
      'foreign scripts.',
    'Silent replacement of the database: deploys only take a file matching a SHA-256 pinned in the repository, ' +
      'and the browser checks the manifest and the seal.',
  ],
  threatLimitsTitle: 'What it does not protect against',
  threatLimits: [
    'Malware on your computer, or a browser extension, can see the page and your files.',
    'If the GitHub account is compromised, the site itself could be changed.',
    'Results are only as good as the database: a wrong or outdated entry affects the result too.',
  ],
  dataTitle: 'Data and licences',
  dataEmber: 'The public database is built from the EMBER2024 dataset (Joyce et al., 2025), Apache 2.0 licence.',
  dataEmberLink: 'EMBER2024 (GitHub)',
  dataBazaar:
    'Permission to publish MalwareBazaar (abuse.ch) data has been requested. Until it is given, that data is not ' +
    'published on the site, but you can build a database yourself with your own key.',
  dataCode: 'The code is under the MIT licence.',
  sourceTitle: 'Open source',
  authorLabel: 'Author',

  // --- phase 6: offline ---
  offlineReady: 'Works without the internet',
  offlineNow: 'No internet: using the saved copy',
  appUpdateText: 'A new version of the site is ready.',
  appUpdateApply: 'Update',
  dbUpdateText: (day, entries) => `A newer database was downloaded and checked: ${day}, ${plural(entries, 'hash', 'hashes')}.`,
  dbUpdateApply: 'Switch to the new database',
  authorTitle: 'Author',
  authorText: 'XeshQalqon is written and maintained by',
  authorGithubTitle: 'The author’s GitHub page (opens in a new tab)',
  sourceText: 'All the code, the database build pipeline and the tests are on GitHub. If you find a bug, leave an issue there.',
};
