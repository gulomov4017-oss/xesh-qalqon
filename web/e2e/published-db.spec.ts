// The database published with the site (web/public/db, built by
// `make sample-db` with the Python builder): manifest.json first, then
// signatures.bin, fetched by the worker under the page's CSP.

import { expect, test, type Page } from '@playwright/test';

const NodeBuffer = (globalThis as unknown as { Buffer: { from(data: Uint8Array | string): Uint8Array } }).Buffer;

// tools/db/xqdb/sources/sample.py: synthetic_test_file(1)
const SYNTHETIC_TEST_FILE_1 = 'XeshQalqon synthetic test file #1\n';
const SYNTHETIC_TEST_FILE_1_SHA256 = '4331d41467ff176a30dc5426c5fdc1ba4763ae552d2ca1b47551375fcffc634c';

async function scanText(page: Page, name: string, text: string): Promise<void> {
  await page.locator('#file-input').setInputFiles({ name, mimeType: 'text/plain', buffer: NodeBuffer.from(text) });
}

function verdict(page: Page, name: string) {
  return page
    .locator('#results tr')
    .filter({ has: page.locator('td.path', { hasText: name }) })
    .locator('td.verdict');
}

test('the published sample database loads by itself and finds the synthetic test file', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') {
      errors.push(message.text());
    }
  });
  const requests: string[] = [];
  page.on('request', (request) => requests.push(new URL(request.url()).pathname));

  await page.goto('/harness.html');
  await expect(page.locator('#db-status')).toHaveText(
    /^20017 entries from SAMPLE, SAMPLE \(synthetic test data\), built 2026-12-14, loaded in [\d.]+ ms$/,
  );
  await scanText(page, 'synthetic-1.txt', SYNTHETIC_TEST_FILE_1);
  await expect(verdict(page, 'synthetic-1.txt')).toHaveText('Known malicious: XeshQalqon.SyntheticTest');
  await scanText(page, 'synthetic-17.txt', 'XeshQalqon synthetic test file #17\n');
  await expect(verdict(page, 'synthetic-17.txt')).toHaveText('Not in known-malware list');
  const row = page.locator('#results tr').filter({ has: page.locator('td.path', { hasText: 'synthetic-1.txt' }) });
  await expect(row.locator('td.sha256')).toHaveText(SYNTHETIC_TEST_FILE_1_SHA256);

  expect(requests.filter((path) => path.includes('/db/'))).toEqual(['/db/manifest.json', '/db/signatures.bin']);
  await expect(page.locator('#csp-violations')).toHaveText('0');
  expect(errors).toEqual([]);
});

test('a database that does not match its manifest is refused', async ({ page }) => {
  await page.route('**/db/signatures.bin', async (route) => {
    const response = await route.fetch();
    const body = new Uint8Array(await response.body());
    body[200] = (body[200] ?? 0) ^ 0x01; // one bit in the digests
    await route.fulfill({ response, body: NodeBuffer.from(body) });
  });
  await page.goto('/harness.html');
  // The header still matches the manifest; the loader's seal check over
  // the whole file catches the change.
  await expect(page.locator('#db-status')).toHaveText('rejected: integrity_mismatch');

  await page.unroute('**/db/signatures.bin');
  await page.route('**/db/signatures.bin', async (route) => {
    const response = await route.fetch();
    const body = new Uint8Array(await response.body());
    await route.fulfill({ response, body: NodeBuffer.from(body.subarray(0, body.length - 1)) });
  });
  await page.reload();
  await expect(page.locator('#db-status')).toHaveText('rejected: database_mismatch');
});

test('a broken or missing manifest is reported, and scanning says there is no database', async ({ page }) => {
  await page.route('**/db/manifest.json', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{"schema": 1, "file": "../x.bin"}' }),
  );
  await page.goto('/harness.html');
  await expect(page.locator('#db-status')).toHaveText('rejected: manifest_invalid');
  await scanText(page, 'a.txt', 'abc');
  await expect(verdict(page, 'a.txt')).toHaveText('Could not check (no-database)');

  await page.unroute('**/db/manifest.json');
  await page.route('**/db/manifest.json', (route) => route.fulfill({ status: 404, body: 'not found' }));
  await page.reload();
  await expect(page.locator('#db-status')).toHaveText('rejected: manifest_unavailable');
});
