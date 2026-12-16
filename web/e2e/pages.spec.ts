// End-to-end: the Database, How it works, Lab and About pages on the
// production build, with the published sample database, under the CSP.

import { expect, test, type Page } from '@playwright/test';

import { webCryptoSha256Hex } from '../test/support/db-writer';
import { ABC_SHA256, EICAR_SHA256, NBSP, NodeBuffer, SYNTHETIC_1, SYNTHETIC_1_SHA256, cspViolations, open, type Watch } from './support';

const ROUTES = [
  { route: 'scanner', hash: '#/', uz: 'Skaner', en: 'Scanner' },
  { route: 'lookup', hash: '#/lookup', uz: 'Xesh qidirish', en: 'Hash lookup' },
  { route: 'database', hash: '#/database', uz: 'Baza', en: 'Database' },
  { route: 'how', hash: '#/how-it-works', uz: 'Qanday ishlaydi', en: 'How it works' },
  { route: 'lab', hash: '#/lab', uz: 'Laboratoriya', en: 'Lab' },
  { route: 'about', hash: '#/about', uz: 'Haqida va cheklovlar', en: 'About & limitations' },
] as const;

async function clean(page: Page, watch: Watch): Promise<void> {
  expect(await cspViolations(page)).toEqual([]);
  expect(watch.errors).toEqual([]);
  expect(watch.dialogs).toEqual([]);
}

function digits(text: string): number {
  return Number(text.replace(/\D/g, ''));
}

test('navigation: every page has its address, title, heading and focus', async ({ page }) => {
  const watch = await open(page);
  // The scanner is open already: visit the others, then come back to it.
  for (const { route, hash, uz } of [...ROUTES.slice(1), ROUTES[0]]) {
    await page.locator(`nav a[data-route="${route}"]`).click();
    await expect(page).toHaveURL(new RegExp(`${hash.replace(/[/#]/g, '\\$&')}$`));
    await expect(page.locator('h1')).toHaveText(uz);
    await expect(page.locator('h1')).toBeFocused();
    await expect(page.locator('nav a[aria-current="page"]')).toHaveAttribute('data-route', route);
    // The author line is under every page, outside <main>.
    await expect(page.locator('footer.site-foot')).toHaveText('Muallif: Ozodbek Gʻulomov · GitHub');
  }
  const github = page.locator('footer.site-foot a');
  await expect(github).toHaveAttribute('href', 'https://github.com/gulomov4017-oss');
  await expect(github).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(github).toHaveAttribute('referrerpolicy', 'no-referrer');
  await expect(page.locator('main footer')).toHaveCount(0);
  await expect(page).toHaveTitle('Skaner — XeshQalqon');

  // The address alone opens the page (a shared link, a reload).
  await page.goto('/#/how-it-works');
  await expect(page.locator('h1')).toHaveText('Qanday ishlaydi');
  await page.locator('[data-lang="en"]').click();
  await expect(page.locator('h1')).toHaveText('How it works');
  await expect(page.locator('footer.site-foot')).toHaveText('Author: Ozodbek Gʻulomov · GitHub');
  for (const { route, en } of ROUTES.slice(2)) {
    await expect(page.locator(`nav a[data-route="${route}"]`)).toContainText(en === 'About & limitations' ? 'About & limits' : en);
  }
  await clean(page, watch);
});

test('database page: the list, live table statistics and the lookup speed', async ({ page }) => {
  const watch = await open(page, '/#/database');
  const list = page.locator('#db-list');
  await expect(list).toContainText('SAMPLE');
  await expect(list).toContainText('Sinov maʼlumotlari (namuna)');
  const manifest = await page.evaluate(async () => (await fetch('db/manifest.json')).json() as Promise<{ sha256: string; integrity: string; file: string }>);
  await expect(page.locator('#db-sha256')).toHaveText(manifest.sha256);
  await expect(page.locator('#db-seal')).toHaveText(manifest.integrity);
  await expect(list.locator('a[href="db/manifest.json"]')).toBeVisible();
  await expect(list.locator(`a[href="db/${manifest.file}"]`)).toBeVisible();
  await expect(list.locator('pre.cmd')).toHaveText(`sha256sum ${manifest.file}`);

  // Live numbers from the C++ table.
  await expect(page.locator('#stat-entries')).toHaveText(`20${NBSP}017`);
  await expect(page.locator('#stat-rehash')).toHaveText('0');
  const buckets = digits(await page.locator('#stat-buckets').innerText());
  expect(buckets).toBeGreaterThanOrEqual(20_017);
  const alpha = Number((await page.locator('#stat-load').innerText()).replace(',', '.'));
  expect(alpha).toBeCloseTo(20_017 / buckets, 3);
  // Every bucket is counted once in the histogram, every entry once in the lengths.
  const rows = page.locator('#histogram tr');
  await expect(rows).toHaveCount(9);
  const counts = (await rows.locator('td:nth-child(2)').allInnerTexts()).map(digits);
  expect(counts.reduce((a, b) => a + b, 0)).toBe(buckets);
  const longest = digits(await page.locator('#stat-longest').innerText());
  expect(longest).toBeGreaterThan(1);
  expect(longest).toBeLessThan(12);

  await page.locator('#speed-run').click();
  await expect(page.locator('#speed-result')).toContainText('ns', { timeout: 30_000 });
  await expect(page.locator('#speed-result')).toContainText(`1${NBSP}000${NBSP}000`);
  await expect(page.locator('#speed-run')).toBeFocused();
  await expect(page.locator('#db-own a')).toHaveAttribute('href', /docs\/db-pipeline\.md#the-auth-key$/);
  await clean(page, watch);
});

test('how it works: a known file traced to its bucket, and the phone book grows', async ({ page }) => {
  const watch = await open(page, '/#/how-it-works');
  await page.locator('#try-file').setInputFiles({ name: 'synthetic-1.txt', mimeType: 'text/plain', buffer: NodeBuffer.from(SYNTHETIC_1) });
  await expect(page.locator('#trace-result [data-status]')).toHaveAttribute('data-status', 'known-malicious');
  await expect(page.locator('#trace')).toContainText(SYNTHETIC_1_SHA256.slice(16));
  await expect(page.locator('#trace-chain li.hit')).toHaveCount(1);
  // key = first 8 bytes of the digest; bucket = key mod m.
  const [key = '', m = '', bucket = ''] = (await page.locator('#trace-bucket').innerText()).split(/ mod | = /);
  expect(BigInt(key)).toBe(BigInt(`0x${SYNTHETIC_1_SHA256.slice(0, 16)}`));
  expect((BigInt(key) % BigInt(m)).toString()).toBe(bucket);

  await page.locator('#try-text').fill('abc');
  await page.locator('#try-text').press('Enter');
  await expect(page.locator('#trace')).toContainText(ABC_SHA256.slice(16));
  await expect(page.locator('#trace-result [data-status]')).toHaveAttribute('data-status', 'not-in-list');

  // The phone book: 7 buckets, a rehash to 17 when the 8th name arrives.
  const summary = page.locator('#demo-summary');
  await expect(summary).toHaveText('Jadval boʻsh. Ism qoʻshing.');
  await page.locator('#demo-more').click();
  await expect(summary).toContainText('n = 5 · m = 7');
  await expect(page.locator('#demo-buckets li')).toHaveCount(7);
  await page.locator('#demo-more').click();
  await expect(summary).toContainText('n = 10 · m = 17');
  await expect(summary).toContainText('rehash = 1');
  await expect(page.locator('#demo-message')).toContainText('7 ta chelakdan 17 taga');
  await expect(page.locator('#demo-buckets li')).toHaveCount(17);
  await expect(page.locator('#demo-buckets .chip')).toHaveCount(10);
  await expect(page.locator('#demo-buckets .chip.new')).toHaveText('Bekzod');

  await page.locator('#demo-word').fill('Ali');
  await page.locator('#demo-word').press('Enter');
  await expect(page.locator('#demo-message')).toContainText('“Ali” jadvalda bor');
  await expect(page.locator('#demo-buckets .chip')).toHaveCount(10);
  await expect(page.locator('#demo-word')).toBeFocused();
  await page.locator('#demo-clear').click();
  await expect(summary).toHaveText('Jadval boʻsh. Ism qoʻshing.');
  await clean(page, watch);
});

test('lab: one changed byte, HashDoS and the EICAR check', async ({ page }) => {
  const watch = await open(page, '/#/lab');
  await expect(page.locator('#text-diff')).toContainText('64 belgidan');
  await page.locator('#byte-changed').fill('XeshQalqon');
  await expect(page.locator('#text-diff')).toHaveText('Matnlar bir xil, shuning uchun xeshlar ham bir xil.');
  await page.locator('#byte-flip').click();
  await expect(page.locator('#text-diff')).toContainText('256 bitdan');

  // A known file, and an in-memory copy with byte 18 ('t', 0x74) changed to 0x75.
  await page.locator('#byte-file').setInputFiles({ name: 'synthetic-1.txt', mimeType: 'text/plain', buffer: NodeBuffer.from(SYNTHETIC_1) });
  const out = page.locator('#byte-file-out');
  await expect(page.locator('#file-sha-a')).toHaveText(SYNTHETIC_1_SHA256);
  await expect(out).toContainText('18-bayt 0x74 → 0x75');
  const changed = new TextEncoder().encode(SYNTHETIC_1);
  changed[17] = 0x75;
  await expect(page.locator('#file-sha-b')).toHaveText(await webCryptoSha256Hex(changed));
  await expect(out.locator('[data-status]')).toHaveText(['Maʼlum zararli', 'Zararlilar roʻyxatida yoʻq']);

  // HashDoS: 1024 strings, one polynomial bucket.
  await page.locator('#dos-blocks').selectOption('10');
  await page.locator('#dos-run').click();
  const table = page.locator('#dos-table');
  await expect(table.locator('tbody tr').nth(1).locator('td')).toHaveText([`1${NBSP}031`, `1${NBSP}031`]);
  await expect(table.locator('tbody tr').nth(3).locator('td').first()).toHaveText(`1${NBSP}024`);
  const digestLongest = digits(await table.locator('tbody tr').nth(3).locator('td').nth(1).innerText());
  expect(digestLongest).toBeLessThan(10);
  await expect(page.locator('#dos-out .samples li').first()).toHaveText('AaAaAaAaAaAaAaAaAaAa');
  await expect(page.locator('#dos-ratio')).toContainText('marta koʻp ish');

  // EICAR: only the hash and a link; the sample database has the hash.
  await expect(page.locator('#eicar-link')).toHaveAttribute('href', 'https://www.eicar.org/download-anti-malware-testfile/');
  await expect(page.locator('#eicar-link')).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(page.locator('#eicar-sha256')).toHaveText(EICAR_SHA256);
  await expect(page.locator('#eicar-status')).toHaveText('Yuklangan bazada EICAR xeshi bor: test ishlaydi.');
  await clean(page, watch);
});

test('about page: limitations first, privacy, threat model, licences, source', async ({ page }) => {
  const watch = await open(page);
  await page.locator('#limits-link').click();
  await expect(page).toHaveURL(/#\/about$/);
  const cards = page.locator('main .card h2');
  await expect(cards).toHaveText([
    'Cheklovlar',
    'Maxfiylik',
    'Tahdid modeli (qisqacha)',
    'Maʼlumotlar va litsenziyalar',
    'Ochiq kod',
    'Muallif',
  ]);
  await expect(page.locator('#author .author-name')).toHaveText('Ozodbek Gʻulomov');
  await expect(page.locator('#author a')).toHaveAttribute('href', 'https://github.com/gulomov4017-oss');
  await expect(page.locator('#limits li')).toHaveCount(6);
  await expect(page.locator('#limits')).toContainText('xavfsiz degani emas');
  await expect(page.locator('#source a')).toHaveAttribute('href', 'https://github.com/gulomov4017-oss/xesh-qalqon');
  // Every link that leaves the site opens a new tab without a referrer.
  for (const link of await page.locator('main a[href^="https://"], footer a').all()) {
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    await expect(link).toHaveAttribute('referrerpolicy', 'no-referrer');
  }
  await clean(page, watch);
});

test('360 px wide: the new pages do not scroll sideways', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const watch = await open(page, '/#/database');
  const overflow = (): Promise<number> =>
    page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  await expect(page.locator('#histogram tr')).toHaveCount(9);
  expect(await overflow()).toBe(0);

  await page.goto('/#/how-it-works');
  await page.locator('#try-run').click();
  await expect(page.locator('#trace-bucket')).toBeVisible();
  await page.locator('#demo-more').click();
  await expect(page.locator('#demo-summary')).toContainText('n = 5');
  expect(await overflow()).toBe(0);

  await page.goto('/#/lab');
  await page.locator('#dos-blocks').selectOption('16');
  await page.locator('#dos-run').click();
  await expect(page.locator('#dos-ratio')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('#eicar-status')).toContainText('EICAR');
  expect(await overflow()).toBe(0);

  await page.goto('/#/about');
  await expect(page.locator('#limits li')).toHaveCount(6);
  expect(await overflow()).toBe(0);
  await clean(page, watch);
});
