// Phase 2 developer harness: wires inputs to the scan worker. Every piece of
// untrusted text (file names, family names) is written with textContent.

import { collectFromDrop, collectFromFileList, entriesFromDataTransfer, type CollectedFile } from '../scan/collect-files';
import { ScanClient, ScanClientError, type DbLoaded } from '../scan/scan-client';
import type { FileResult, Verdict } from '../scan/scan-engine';

const VERDICT_LABEL: Record<Verdict, string> = {
  'known-malicious': 'Known malicious',
  'not-in-list': 'Not in known-malware list',
  error: 'Could not check',
};

function element<T extends HTMLElement>(id: string, type: { new (): T; prototype: T }): T {
  const found = document.getElementById(id);
  if (!(found instanceof type)) {
    throw new Error(`missing #${id}`);
  }
  return found;
}

const engineStatus = element('engine-status', HTMLOutputElement);
const dbInput = element('db-input', HTMLInputElement);
const dbStatus = element('db-status', HTMLOutputElement);
const fileInput = element('file-input', HTMLInputElement);
const folderInput = element('folder-input', HTMLInputElement);
const dropZone = element('drop-zone', HTMLParagraphElement);
const cancelButton = element('cancel', HTMLButtonElement);
const benchButton = element('bench', HTMLButtonElement);
const jobStatus = element('job-status', HTMLOutputElement);
const results = element('results', HTMLTableSectionElement);
const cspViolations = element('csp-violations', HTMLOutputElement);

let violations = 0;
document.addEventListener('securitypolicyviolation', (event) => {
  violations += 1;
  cspViolations.textContent = `${violations} (${event.effectiveDirective})`;
});

const client = new ScanClient();
client.ready.then(
  (ready) => {
    engineStatus.textContent = `ready (engine ABI ${ready.abiVersion}, database format ${ready.dbFormatVersion})`;
  },
  (error: unknown) => {
    engineStatus.textContent = `failed: ${error instanceof ScanClientError ? error.code : 'unknown'}`;
  },
);

function describeDatabase({ info, loadMs, manifest }: DbLoaded): string {
  const sample = info.sample ? ', SAMPLE (synthetic test data)' : '';
  const built = manifest === null ? '' : `, built ${manifest.generatedAt.slice(0, 10)}`;
  const snapshot = manifest?.snapshotUntil ? `, static snapshot up to ${manifest.snapshotUntil}` : '';
  const credit = manifest?.attribution ? `. ${manifest.attribution.text}` : '';
  return `${String(info.entryCount)} entries from ${info.source}${sample}${snapshot}${built}, loaded in ${loadMs.toFixed(1)} ms${credit}`;
}

function showDbError(error: unknown): void {
  dbStatus.textContent = `rejected: ${error instanceof ScanClientError ? error.code : 'read failed'}`;
}

// The database published with the site (the sample database until real data
// may be published). Same origin; the worker checks it against its manifest.
dbStatus.textContent = 'loading published database…';
client.loadDatabaseFromUrl(new URL('db/manifest.json', document.baseURI)).then((loaded) => {
  dbStatus.textContent = describeDatabase(loaded);
}, showDbError);

dbInput.addEventListener('change', () => {
  const file = dbInput.files?.[0];
  if (file === undefined) {
    return;
  }
  dbStatus.textContent = 'loading…';
  file
    .arrayBuffer()
    .then((bytes) => client.loadDatabase(bytes))
    .then((loaded) => {
      dbStatus.textContent = describeDatabase(loaded);
    }, showDbError);
});

interface Row {
  readonly status: HTMLTableCellElement;
  readonly sha256: HTMLTableCellElement;
  readonly speed: HTMLTableCellElement;
}

const rows = new Map<number, Row>();
let nextFileId = 1;
let running: { cancel(): void } | null = null;

function cell(row: HTMLTableRowElement, text: string, className: string): HTMLTableCellElement {
  const td = document.createElement('td');
  td.className = className;
  td.textContent = text;
  row.append(td);
  return td;
}

function describe(result: FileResult): string {
  const label = VERDICT_LABEL[result.verdict];
  if (result.verdict === 'error') {
    return `${label} (${result.errorCode ?? 'unknown'})`;
  }
  if (result.verdict === 'known-malicious' && result.family !== null) {
    return `${label}: ${result.family}`;
  }
  return label;
}

function scan(files: readonly CollectedFile[] | readonly { path: string; file: Blob }[], chunkSize?: number): void {
  if (files.length === 0) {
    return;
  }
  const batch = files.map((item) => ({ id: nextFileId++, path: item.path, file: item.file }));
  for (const item of batch) {
    const tr = document.createElement('tr');
    tr.dataset['fileId'] = String(item.id);
    cell(tr, item.path, 'path');
    cell(tr, String(item.file.size), 'size');
    rows.set(item.id, { status: cell(tr, 'queued', 'verdict'), sha256: cell(tr, '', 'sha256'), speed: cell(tr, '', 'speed') });
    results.append(tr);
  }
  cancelButton.disabled = false;
  jobStatus.textContent = `scanning ${batch.length} file(s)…`;
  const job = client.scan(
    batch.map(({ id, file }) => ({ id, file })),
    {
      ...(chunkSize === undefined ? {} : { chunkSize }),
      onProgress: (progress) => {
        const row = rows.get(progress.id);
        if (row !== undefined && progress.bytesTotal > 0) {
          row.status.textContent = `${Math.floor((100 * progress.bytesDone) / progress.bytesTotal)}%`;
          row.speed.textContent = progress.mbPerSecond === null ? '' : progress.mbPerSecond.toFixed(0);
        }
      },
      onResult: (result) => {
        const row = rows.get(result.id);
        if (row !== undefined) {
          row.status.textContent = describe(result);
          row.status.dataset['verdict'] = result.verdict;
          row.sha256.textContent = result.sha256 ?? '';
          row.speed.textContent = result.mbPerSecond === null ? '' : result.mbPerSecond.toFixed(0);
        }
      },
    },
  );
  running = job;
  job.done.then(
    (summary) => {
      jobStatus.textContent = `${summary.cancelled ? 'cancelled' : 'done'}: ${summary.files} file(s), ${summary.bytes} bytes in ${summary.elapsedMs.toFixed(0)} ms`;
    },
    (error: unknown) => {
      jobStatus.textContent = `failed: ${error instanceof ScanClientError ? error.code : 'unknown'}`;
    },
  ).finally(() => {
    if (running === job) {
      running = null;
      cancelButton.disabled = true;
    }
  });
}

cancelButton.addEventListener('click', () => {
  running?.cancel();
});

fileInput.addEventListener('change', () => {
  scan(collectFromFileList(fileInput.files ?? []).files);
  fileInput.value = '';
});

folderInput.addEventListener('change', () => {
  scan(collectFromFileList(folderInput.files ?? []).files);
  folderInput.value = '';
});

dropZone.addEventListener('dragover', (event) => {
  event.preventDefault();
});

dropZone.addEventListener('drop', (event) => {
  event.preventDefault();
  const items = event.dataTransfer?.items;
  if (items === undefined) {
    return;
  }
  // Synchronously, before the browser clears the DataTransfer.
  const dropped = entriesFromDataTransfer(items);
  void collectFromDrop(dropped).then((collected) => {
    scan(collected.files);
  });
});

// One benchmark blob per page. Chrome keeps in-memory blobs in a limited
// store; creating a fresh 256 MiB blob per click filled it after ~2 GiB and
// reads then failed with NotReadableError (shown as "read-failed"). Files
// picked from disk are not held in that store.
let benchBlob: Blob | null = null;

benchButton.addEventListener('click', () => {
  if (benchBlob === null) {
    // 256 MiB of random-looking bytes, built in memory (never uploaded).
    const chunk = new Uint8Array(4 * 1024 * 1024);
    crypto.getRandomValues(chunk.subarray(0, 65_536));
    for (let offset = 65_536; offset < chunk.length; offset *= 2) {
      chunk.copyWithin(offset, 0, offset);
    }
    benchBlob = new Blob(Array.from({ length: 64 }, () => chunk));
  }
  // ?chunk=<bytes> measures other chunk sizes (docs/adr/0005-chunk-size.md).
  const requested = Number(new URLSearchParams(location.search).get('chunk') ?? Number.NaN);
  scan([{ path: 'benchmark-256MiB.bin', file: benchBlob }], Number.isSafeInteger(requested) ? requested : undefined);
});
