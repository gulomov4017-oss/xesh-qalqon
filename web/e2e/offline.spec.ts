// End-to-end: offline use (docs/adr/0011). The service worker stores the
// app and the checked database on the first visit; with the network off,
// a reload still opens every page and scans against the stored database.

import { expect, test, type Page } from '@playwright/test';

import { bytesToHex, webCryptoSha256, webCryptoSha256Hex, writeDb } from '../test/support/db-writer';
import { NodeBuffer, SYNTHETIC_1, UPDATE_ORIGIN, cspViolations, open } from './support';

test.use({ serviceWorkers: 'allow' });

async function waitForOfflineCopy(page: Page): Promise<void> {
  await expect(page.locator('#offline-status')).toHaveText('Internetsiz ham ishlaydi', { timeout: 30_000 });
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
}

test('after one visit the site works without a network', async ({ page, context }) => {
  const watch = await open(page);
  await waitForOfflineCopy(page);
  const sample = await page.locator('.dbcard').innerText();

  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('.dbcard')).toContainText('Baza: SAMPLE');
  await expect(page.locator('.dbcard')).toContainText(sample.split('\n')[1] ?? '');
  await expect(page.locator('#offline-status')).toHaveText('Internet yoʻq: saqlangan nusxa ishlayapti');

  // The worker, the .wasm and the database all came from the stored copy.
  await page.locator('#pick-files').setInputFiles({
    name: 'synthetic-1.txt',
    mimeType: 'application/octet-stream',
    buffer: NodeBuffer.from(SYNTHETIC_1),
  });
  await expect(page.locator('#results tr[data-status]')).toHaveAttribute('data-status', 'known-malicious');

  for (const [route, heading] of [
    ['#/lookup', 'Xesh qidirish'],
    ['#/database', 'Baza'],
    ['#/how-it-works', 'Qanday ishlaydi'],
    ['#/lab', 'Laboratoriya'],
    ['#/about', 'Haqida va cheklovlar'],
  ] as const) {
    await page.goto(`/${route}`);
    await expect(page.locator('main h1')).toHaveText(heading);
  }

  // A new tab opens offline as well.
  const second = await context.newPage();
  await second.goto('/');
  await expect(second.locator('.dbcard')).toContainText('Baza: SAMPLE');

  await context.setOffline(false);
  await expect(page.locator('#offline-status')).toHaveText('Internetsiz ham ishlaydi');
  expect(watch.dialogs).toEqual([]);
  expect(await cspViolations(page)).toEqual([]);
  // Offline, the browser logs the failed background check of the database.
  expect(watch.errors.filter((e) => !e.includes('net::ERR_INTERNET_DISCONNECTED'))).toEqual([]);
});

test('a newer database is downloaded in the background and offered, not forced', async ({ page, context }) => {
  const watch = await open(page);
  await waitForOfflineCopy(page);

  // The server now publishes another database (built here, sealed by the
  // test writer), with a file that only it lists.
  const content = new TextEncoder().encode('xesh-qalqon e2e newer database');
  const bytes = await writeDb({
    entries: [{ digest: await webCryptoSha256(content), family: 'E2E.Newer' }],
    generatedAt: Date.UTC(2026, 11, 31) / 1000,
    source: 'E2E-NEW',
    flags: 0, // not a sample: the manifest below says "sample": false
  });
  const view = new DataView(bytes.buffer);
  const published = (await (await page.request.get('/db/manifest.json')).json()) as Record<string, unknown>;
  const manifest = {
    ...published,
    file: 'e2e-newer.bin',
    bytes: bytes.byteLength,
    sha256: await webCryptoSha256Hex(bytes),
    integrity: bytesToHex(bytes.subarray(64, 96)),
    entries: view.getUint32(12, true),
    families: view.getUint32(16, true),
    source: 'E2E-NEW',
    sample: false,
    generated_at: '2026-12-31T00:00:00Z',
  };
  // context.route also sees the service worker's own requests (Chromium).
  await context.route('**/db/manifest.json', (route) => route.fulfill({ json: manifest }));
  await context.route('**/db/e2e-newer.bin', (route) =>
    route.fulfill({ body: NodeBuffer.from(bytes), contentType: 'application/octet-stream' }),
  );

  // A fresh start of the service worker checks the server at the next
  // database request (a running one checks at most every 5 minutes).
  const cdp = await context.newCDPSession(page);
  await cdp.send('ServiceWorker.enable');
  await cdp.send('ServiceWorker.stopAllWorkers');
  await page.reload();

  // The page opens at once with the stored database ...
  await expect(page.locator('.dbcard')).toContainText('Baza: SAMPLE');
  // ... and is told when the newer one has been downloaded and checked.
  const bar = page.locator('.update-bar');
  await expect(bar).toBeVisible({ timeout: 30_000 });
  await expect(bar).toHaveAttribute('role', 'status');
  await expect(bar).toContainText('2026-12-31');
  await expect(page.locator('.dbcard')).toContainText('Baza: SAMPLE');

  // A message that is not well-formed changes nothing.
  await page.evaluate(() => {
    navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'xq-db-updated', database: '<b>x</b>' } }));
  });
  await expect(bar).toContainText('2026-12-31');

  await page.locator('#db-update').click();
  await expect(page.locator('.dbcard')).toContainText('Baza: E2E-NEW');
  await expect(bar).toBeHidden();
  await page.locator('#pick-files').setInputFiles({ name: 'newer.bin', mimeType: 'application/octet-stream', buffer: NodeBuffer.from(content) });
  await expect(page.locator('#results tr[data-status]')).toHaveAttribute('data-status', 'known-malicious');

  // Offline, the new pair is what a reload gets.
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('.dbcard')).toContainText('Baza: E2E-NEW');
  expect(watch.dialogs).toEqual([]);
  expect(await cspViolations(page)).toEqual([]);
  expect(watch.errors.filter((e) => !e.includes('net::ERR_INTERNET_DISCONNECTED'))).toEqual([]);
});

test('a new version of the site waits until the user switches, then the page reloads', async ({ page }) => {
  // Its own server: the browser's check for a new sw.js cannot be faked
  // with page.route, so this server really starts serving another build.
  const watch = await open(page, `${UPDATE_ORIGIN}/`);
  await waitForOfflineCopy(page);
  const shellCaches = (): Promise<string[]> =>
    page.evaluate(async () => (await caches.keys()).filter((name) => name.startsWith('xq-shell-')));
  const [before = ''] = await shellCaches();
  expect(before).toMatch(/^xq-shell-[0-9a-f]{16}$/);

  expect((await page.request.post(`${UPDATE_ORIGIN}/__e2e/next-build`)).status()).toBe(204);
  await page.evaluate(async () => {
    await (await navigator.serviceWorker.getRegistration())?.update();
  });

  // Installed, but waiting: the page keeps running the version it started with.
  const bar = page.locator('.update-bar');
  await expect(bar).toContainText('Saytning yangi versiyasi tayyor.', { timeout: 30_000 });
  await page.locator('#pick-files').setInputFiles({
    name: 'synthetic-1.txt',
    mimeType: 'application/octet-stream',
    buffer: NodeBuffer.from(SYNTHETIC_1),
  });
  await expect(page.locator('#results tr[data-status]')).toHaveAttribute('data-status', 'known-malicious');
  expect(await shellCaches()).toContain(before);

  await page.locator('#app-update').click();
  // The new version takes over and the page reloads itself (results are gone).
  await expect(page.locator('#results tr[data-status]')).toHaveCount(0, { timeout: 30_000 });
  await expect(page.locator('.dbcard')).toContainText('Baza: SAMPLE');
  await expect(bar).toBeHidden();
  await expect.poll(shellCaches).toEqual([expect.stringMatching(/^xq-shell-e2e0{12}[1-9]$/)]);
  expect(watch.dialogs).toEqual([]);
  expect(await cspViolations(page)).toEqual([]);
  expect(watch.errors).toEqual([]);
});
