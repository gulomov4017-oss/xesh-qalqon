// End-to-end: the production build in a real browser. The worker, the
// WebAssembly engine and the Content Security Policy work together.

import { expect, test, type Page } from '@playwright/test';

import { webCryptoSha256, webCryptoSha256Hex, writeDb } from '../test/support/db-writer';

// Playwright wants a Node Buffer for in-memory files; this project has no
// @types/node, so reach it through globalThis.
const NodeBuffer = (globalThis as unknown as { Buffer: { from(data: Uint8Array | string): Uint8Array } }).Buffer;

const encoder = new TextEncoder();
const KNOWN = encoder.encode('xesh-qalqon synthetic sample e2e');

interface Watch {
  readonly dialogs: string[];
  readonly errors: string[];
}

async function open(page: Page): Promise<Watch> {
  const watch: Watch = { dialogs: [], errors: [] };
  page.on('dialog', (dialog) => {
    watch.dialogs.push(dialog.message());
    void dialog.dismiss();
  });
  page.on('pageerror', (error) => watch.errors.push(error.message));
  page.on('response', (response) => {
    if (response.status() >= 400) {
      watch.errors.push(`HTTP ${response.status()} ${new URL(response.url()).pathname}`);
    }
  });
  page.on('console', (message) => {
    if (message.type() === 'error') {
      watch.errors.push(message.text());
    }
  });
  await page.goto('/harness.html');
  await expect(page.locator('#engine-status')).toHaveText(/^ready/);
  // The published sample database loads by itself; wait for it so every
  // test starts from the same state.
  await expect(page.locator('#db-status')).toHaveText(/ entries from SAMPLE, SAMPLE \(synthetic test data\)/);
  return watch;
}

function row(page: Page, path: string) {
  return page.locator('#results tr').filter({ has: page.locator('td.path', { hasText: path }) });
}

test('the engine starts in the worker under the CSP, with no violations or errors', async ({ page }) => {
  const watch = await open(page);
  await expect(page.locator('#csp-violations')).toHaveText('0');
  expect(watch.errors).toEqual([]);
});

test('a file named like HTML is hashed and its name shown as plain text', async ({ page }) => {
  const watch = await open(page);
  const name = '<img src=x onerror=alert(1)>.txt';
  await page.locator('#file-input').setInputFiles({ name, mimeType: 'text/plain', buffer: NodeBuffer.from('abc') });

  const result = row(page, name);
  await expect(result.locator('td.verdict')).toHaveText('Not in known-malware list');
  await expect(result.locator('td.sha256')).toHaveText(
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  );
  await expect(result.locator('td.path')).toHaveText(name);
  await expect(page.locator('img')).toHaveCount(0);
  expect(watch.dialogs).toEqual([]);
  await expect(page.locator('#csp-violations')).toHaveText('0');
});

test('with a database: known file is "Known malicious", other file "Not in known-malware list"', async ({ page }) => {
  const watch = await open(page);
  const db = await writeDb({
    entries: [{ digest: await webCryptoSha256(KNOWN), family: '<b>Synthetic.TestOnly</b>' }],
    source: 'E2E',
  });
  await page.locator('#db-input').setInputFiles({ name: 'test.bin', mimeType: 'application/octet-stream', buffer: NodeBuffer.from(db) });
  await expect(page.locator('#db-status')).toHaveText(/^1 entries from E2E, SAMPLE \(synthetic test data\), loaded/);

  const other = encoder.encode('just a normal file');
  await page.locator('#file-input').setInputFiles([
    { name: 'known.bin', mimeType: 'application/octet-stream', buffer: NodeBuffer.from(KNOWN) },
    { name: 'other.txt', mimeType: 'text/plain', buffer: NodeBuffer.from(other) },
  ]);
  await expect(row(page, 'known.bin').locator('td.verdict')).toHaveText('Known malicious: <b>Synthetic.TestOnly</b>');
  await expect(row(page, 'known.bin').locator('td.sha256')).toHaveText(await webCryptoSha256Hex(KNOWN));
  await expect(row(page, 'other.txt').locator('td.verdict')).toHaveText('Not in known-malware list');
  await expect(page.locator('b')).toHaveCount(0);
  expect(watch.dialogs).toEqual([]);
});

test('a damaged database is rejected and the reason shown', async ({ page }) => {
  await open(page);
  const db = await writeDb({ entries: [{ digest: await webCryptoSha256(KNOWN) }] });
  db[120] = (db[120] ?? 0) ^ 0xff;
  await page.locator('#db-input').setInputFiles({ name: 'bad.bin', mimeType: 'application/octet-stream', buffer: NodeBuffer.from(db) });
  await expect(page.locator('#db-status')).toHaveText('rejected: integrity_mismatch');
});

test('hashing throughput in the browser (256 MiB benchmark, cold then warm)', async ({ page }) => {
  await open(page);
  const speeds: number[] = [];
  for (let run = 1; run <= 2; run += 1) {
    await page.locator('#bench').click();
    const result = page.locator('#results tr').nth(run - 1);
    await expect(result.locator('td.verdict')).toHaveText('Not in known-malware list', { timeout: 60_000 });
    speeds.push(Number(await result.locator('td.speed').textContent()));
  }
  expect(Math.min(...speeds)).toBeGreaterThan(10);
  const description = `cold ${speeds[0]} MB/s, warm ${speeds[1]} MB/s`;
  test.info().annotations.push({ type: 'throughput', description });
  console.log(`browser SHA-256 throughput (worker + WASM, 4 MiB chunks): ${description}`);
});

test('cancel stops a running scan', async ({ page }) => {
  await open(page);
  await page.locator('#bench').click();
  const result = row(page, 'benchmark-256MiB.bin');
  await expect(result.locator('td.verdict')).toHaveText(/^\d+%$/);
  await page.locator('#cancel').click();
  await expect(result.locator('td.verdict')).toHaveText('Could not check (cancelled)');
  await expect(page.locator('#job-status')).toHaveText(/^cancelled/);
});
