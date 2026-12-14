// End-to-end: the site itself (Scanner and Hash lookup) on the production
// build, with the published sample database, under the page's CSP.

import { expect, test, type Page } from '@playwright/test';

import { webCryptoSha256, writeDb } from '../test/support/db-writer';

const NodeBuffer = (globalThis as unknown as { Buffer: { from(data: Uint8Array | string): Uint8Array } }).Buffer;

// tools/db/xqdb/sources/sample.py
const SYNTHETIC_1 = 'XeshQalqon synthetic test file #1\n';
const SYNTHETIC_1_SHA256 = '4331d41467ff176a30dc5426c5fdc1ba4763ae552d2ca1b47551375fcffc634c';
const SYNTHETIC_17 = 'XeshQalqon synthetic test file #17\n';
const EICAR_SHA256 = '275a021bbfb6489e54d471899f7db9d1663fc695ec2fe2a2c4538aabf651fd0f';
const ABC_SHA256 = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';

const NBSP = ' ';

interface Watch {
  readonly dialogs: string[];
  readonly errors: string[];
}

interface PageWindow {
  __csp: string[];
  __blobs: Blob[];
}

/** Opens the site and records dialogs, errors and CSP violations. */
async function open(page: Page, path = '/'): Promise<Watch> {
  const watch: Watch = { dialogs: [], errors: [] };
  page.on('dialog', (dialog) => {
    watch.dialogs.push(dialog.message());
    void dialog.dismiss();
  });
  page.on('pageerror', (error) => watch.errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') {
      watch.errors.push(message.text());
    }
  });
  await page.addInitScript(() => {
    const w = window as unknown as PageWindow;
    w.__csp = [];
    w.__blobs = [];
    document.addEventListener('securitypolicyviolation', (event) => {
      w.__csp.push(`${event.effectiveDirective} ${event.blockedURI}`);
    });
    // Keep the reports the page saves, so the test can read them.
    const create = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (object: Blob | MediaSource): string => {
      if (object instanceof Blob) {
        w.__blobs.push(object);
      }
      return create(object);
    };
  });
  await page.goto(path);
  await expect(page.locator('.dbcard')).toContainText('Baza: SAMPLE');
  return watch;
}

async function cspViolations(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as PageWindow).__csp);
}

/** The last file the page saved: its text, and whether it starts with a UTF-8 BOM. */
async function lastSaved(page: Page): Promise<{ text: string; bom: boolean }> {
  return page.evaluate(async () => {
    const blobs = (window as unknown as PageWindow).__blobs;
    const last = blobs[blobs.length - 1];
    if (last === undefined) {
      return { text: '', bom: false };
    }
    const bytes = new Uint8Array(await last.arrayBuffer());
    // TextDecoder drops the BOM, so look at the bytes.
    return { text: new TextDecoder().decode(bytes), bom: bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf };
  });
}

async function scanFiles(page: Page, files: readonly { name: string; text: string | Uint8Array }[]): Promise<void> {
  await page.locator('#pick-files').setInputFiles(
    files.map((file) => ({ name: file.name, mimeType: 'application/octet-stream', buffer: NodeBuffer.from(file.text) })),
  );
}

function resultRow(page: Page, name: string) {
  return page.locator('#results tr[data-status]').filter({ has: page.locator('.name', { hasText: name }) });
}

test('opens in Uzbek with the empty-state hint and the sample database card', async ({ page }) => {
  const watch = await open(page);
  await expect(page.locator('html')).toHaveAttribute('lang', 'uz');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page).toHaveTitle('Skaner — XeshQalqon');
  await expect(page.locator('h1')).toHaveText('Skaner');
  await expect(page.locator('#drop-zone')).toHaveClass(/is-empty/);
  await expect(page.locator('#drop-zone .hint')).toHaveText(
    'Fayllaringiz kompyuteringizdan chiqmaydi — tekshiruv shu brauzerda boʻladi.',
  );
  const card = page.locator('.dbcard');
  await expect(card).toContainText('Namuna baza: sinov maʼlumotlari, haqiqiy zararli xeshlar emas');
  await expect(card.locator('dd').first()).toHaveText(`20${NBSP}017`);
  await expect(page.locator('nav a[aria-current="page"]')).toHaveText('Skaner');
  expect(await cspViolations(page)).toEqual([]);
  expect(watch.errors).toEqual([]);
});

test('scanner: known file, other file, and the explanation opened with the keyboard', async ({ page }) => {
  const watch = await open(page);
  await scanFiles(page, [
    { name: 'synthetic-1.txt', text: SYNTHETIC_1 },
    { name: 'synthetic-17.txt', text: SYNTHETIC_17 },
  ]);
  const known = resultRow(page, 'synthetic-1.txt');
  const other = resultRow(page, 'synthetic-17.txt');
  await expect(known).toHaveAttribute('data-status', 'known-malicious');
  await expect(other).toHaveAttribute('data-status', 'not-in-list');
  await expect(other.locator('.badge')).toHaveText('Zararlilar roʻyxatida yoʻq');
  await expect(known.locator('td').nth(4)).toHaveText('XeshQalqon.SyntheticTest');
  await expect(known.locator('.mono')).toHaveAttribute('title', SYNTHETIC_1_SHA256);
  await expect(page.locator('#drop-zone')).not.toHaveClass(/is-empty/);

  // The badge is a button: Enter opens the plain-language explanation.
  const toggle = known.locator('button.toggle');
  await expect(toggle).toHaveText('Maʼlum zararli');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.focus();
  await page.keyboard.press('Enter');
  await expect(known.locator('button.toggle')).toHaveAttribute('aria-expanded', 'true');
  await expect(known.locator('button.toggle')).toBeFocused();
  const details = page.locator(`#${await known.locator('button.toggle').getAttribute('aria-controls') ?? ''}`);
  await expect(details).toContainText('Nima topildi');
  await expect(details).toContainText('Oilasi: XeshQalqon.SyntheticTest.');
  await expect(details).toContainText('Uni ochmang va oʻchirib tashlang.');
  await expect(details.locator('a[data-site="virustotal"]')).toHaveAttribute('rel', 'noopener noreferrer');
  // Space closes it again; a click on the row opens it.
  await page.keyboard.press('Space');
  await expect(known.locator('button.toggle')).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('tr.details')).toHaveCount(0);
  await known.locator('td').nth(4).click();
  await expect(page.locator('tr.details')).toHaveCount(1);

  // Filters.
  await page.locator('.filters button[data-filter="known-malicious"]').click();
  await expect(page.locator('#results tr[data-status]')).toHaveCount(1);
  await page.locator('.filters button[data-filter="all"]').click();
  await expect(page.locator('#results tr[data-status]')).toHaveCount(2);

  // Reports: JSON and CSV, made in the page.
  const csvDownload = page.waitForEvent('download');
  await page.locator('button[data-export="csv"]').click();
  expect((await csvDownload).suggestedFilename()).toMatch(/^xeshqalqon-scan-\d{8}-\d{6}\.csv$/);
  const { text: csv, bom } = await lastSaved(page);
  expect(bom).toBe(true);
  expect(csv.startsWith('path,size,status,status_label,sha256,family,first_seen,reason\r\n')).toBe(true);
  expect(csv).toContain(`synthetic-1.txt,34,known_malicious,Maʼlum zararli,${SYNTHETIC_1_SHA256},XeshQalqon.SyntheticTest,`);
  const jsonDownload = page.waitForEvent('download');
  await page.locator('button[data-export="json"]').click();
  expect((await jsonDownload).suggestedFilename()).toMatch(/^xeshqalqon-scan-\d{8}-\d{6}\.json$/);
  const report = JSON.parse((await lastSaved(page)).text) as { database: { source: string }; results: { status: string }[] };
  expect(report.database.source).toBe('SAMPLE');
  expect(report.results.map((result) => result.status).sort()).toEqual(['known_malicious', 'not_in_list']);

  expect(await cspViolations(page)).toEqual([]);
  expect(watch.dialogs).toEqual([]);
  expect(watch.errors).toEqual([]);
});

test('untrusted names stay text: a file named like HTML, a database with an HTML family', async ({ page }) => {
  const watch = await open(page);
  const name = '<img src=x onerror=alert(1)>.txt';
  await scanFiles(page, [{ name, text: 'abc' }]);
  await expect(resultRow(page, name)).toHaveAttribute('data-status', 'not-in-list');
  await expect(resultRow(page, name).locator('.name')).toHaveText(name);
  await expect(resultRow(page, name).locator('.mono')).toHaveAttribute('title', ABC_SHA256);

  const content = new TextEncoder().encode('xesh-qalqon e2e own database');
  const family = '<b onmouseover=alert(2)>Synthetic.TestOnly</b>';
  const db = await writeDb({ entries: [{ digest: await webCryptoSha256(content), family }], source: 'E2E' });
  await page.locator('#db-file').setInputFiles({ name: 'own.bin', mimeType: 'application/octet-stream', buffer: NodeBuffer.from(db) });
  await expect(page.locator('.dbcard')).toContainText('Baza: E2E');
  await expect(page.locator('.dbcard')).toContainText('Siz tanlagan fayldan yuklangan');

  await scanFiles(page, [{ name: 'own.bin', text: content }]);
  const row = resultRow(page, 'own.bin');
  await expect(row).toHaveAttribute('data-status', 'known-malicious');
  await expect(row.locator('td').nth(4)).toHaveText(family);
  await row.locator('button.toggle').click();
  await expect(page.locator('tr.details')).toContainText(`Oilasi: ${family}.`);
  await expect(page.locator('main img, main b[onmouseover], main [onerror]')).toHaveCount(0);

  // A damaged file is refused; the database already loaded stays.
  const bad = await writeDb({ entries: [{ digest: await webCryptoSha256(content) }] });
  bad[120] = (bad[120] ?? 0) ^ 0xff;
  await page.locator('#db-file').setInputFiles({ name: 'bad.bin', mimeType: 'application/octet-stream', buffer: NodeBuffer.from(bad) });
  await expect(page.locator('.dbcard')).toContainText('Siz tanlagan baza qabul qilinmadi (integrity_mismatch)');
  await expect(page.locator('.dbcard')).toContainText('Baza: E2E');

  expect(watch.dialogs).toEqual([]);
  expect(await cspViolations(page)).toEqual([]);
  expect(watch.errors).toEqual([]);
});

test('language and theme switch, and are remembered after a reload', async ({ page }) => {
  const watch = await open(page);
  await page.locator('button[data-lang="en"]').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.locator('h1')).toHaveText('Scanner');
  await expect(page).toHaveTitle('Scanner — XeshQalqon');
  await expect(page.locator('#drop-zone .hint')).toHaveText('Your files never leave your computer — the check runs in this browser.');
  await expect(page.locator('button[data-lang="en"]')).toBeFocused();
  await expect(page.locator('button[data-lang="en"]')).toHaveAttribute('aria-pressed', 'true');

  await page.locator('button[data-theme-set="light"]').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.locator('button[data-theme-set="light"]')).toHaveAttribute('aria-pressed', 'true');

  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.locator('.dbcard')).toContainText('Database: SAMPLE');
  await scanFiles(page, [{ name: 'synthetic-1.txt', text: SYNTHETIC_1 }]);
  await expect(resultRow(page, 'synthetic-1.txt').locator('button.toggle')).toHaveText('Known malicious');

  await page.locator('button[data-lang="uz"]').click();
  await expect(resultRow(page, 'synthetic-1.txt').locator('button.toggle')).toHaveText('Maʼlum zararli');
  expect(await cspViolations(page)).toEqual([]);
  expect(watch.errors).toEqual([]);
});

test('hash lookup: valid, uppercase, duplicate, MD5 and junk lines', async ({ page }) => {
  const watch = await open(page);
  await page.locator('nav a[data-route="lookup"]').click();
  await expect(page).toHaveURL(/#\/lookup$/);
  await expect(page).toHaveTitle('Xesh qidirish — XeshQalqon');
  await expect(page.locator('h1')).toBeFocused();

  const text = [
    '# IOC list',
    SYNTHETIC_1_SHA256.toUpperCase(),
    `${ABC_SHA256}  abc.txt`,
    `sha256:${SYNTHETIC_1_SHA256}`,
    'd41d8cd98f00b204e9800998ecf8427e',
    'not a hash <script>',
    EICAR_SHA256,
  ].join('\n');
  await page.locator('#hash-input').fill(text);
  await page.locator('#hash-input').press('Control+Enter');

  const rows = page.locator('#lookup-results tr[data-status]');
  await expect(rows).toHaveCount(3);
  await expect(page.locator('.lookup-status')).toHaveText('3 ta xesh tekshirildi. 1 ta takror bir marta hisoblandi.');
  await expect(rows.nth(0)).toHaveAttribute('data-sha256', SYNTHETIC_1_SHA256);
  await expect(rows.nth(0)).toHaveAttribute('data-status', 'known-malicious');
  await expect(rows.nth(1)).toHaveAttribute('data-status', 'not-in-list');
  await expect(rows.nth(2)).toHaveAttribute('data-status', 'known-malicious');
  await expect(rows.nth(2).locator('td').nth(2)).toHaveText('EICAR-Test-File');

  const invalid = page.locator('.invalid-lines');
  await expect(invalid.locator('h2')).toHaveText('2 ta qatorda SHA-256 yoʻq');
  await expect(invalid.locator('li').nth(0)).toContainText('5-qator');
  await expect(invalid.locator('li').nth(0)).toContainText('MD5 ga oʻxshaydi');
  await expect(invalid.locator('li').nth(1)).toContainText('not a hash <script>');
  await expect(page.locator('main script')).toHaveCount(0);

  // Keyboard: open the EICAR row's explanation.
  await rows.nth(2).locator('button.toggle').focus();
  await page.keyboard.press('Enter');
  const details = page.locator('#lookup-results tr.details');
  await expect(details).toContainText('Bu EICAR antivirus test fayli');
  await expect(details).toContainText('Shu xeshli fayl kompyuteringizda boʻlsa, uni ochmang va oʻchirib tashlang.');

  const download = page.waitForEvent('download');
  await page.locator('button[data-export="csv"]').click();
  expect((await download).suggestedFilename()).toMatch(/^xeshqalqon-lookup-\d{8}-\d{6}\.csv$/);
  const saved = await lastSaved(page);
  expect(saved.bom).toBe(true);
  const csv = saved.text;
  expect(csv.split('\r\n')[0]).toBe('status,status_label,sha256,family,first_seen,reason');
  expect(csv).toContain(`not_in_list,Zararlilar roʻyxatida yoʻq,${ABC_SHA256},,,`);

  // The results stay when going to the scanner and back.
  await page.locator('nav a[data-route="scanner"]').click();
  await expect(page.locator('h1')).toHaveText('Skaner');
  await page.goBack();
  await expect(page.locator('h1')).toHaveText('Xesh qidirish');
  await expect(page.locator('#lookup-results tr[data-status]')).toHaveCount(3);
  await expect(page.locator('#hash-input')).toHaveValue(text);

  expect(await cspViolations(page)).toEqual([]);
  expect(watch.errors).toEqual([]);
});

test('keyboard: the skip link moves focus to the content and keeps the address', async ({ page }) => {
  await open(page, '/#/lookup');
  await page.keyboard.press('Tab');
  await expect(page.locator('a.skip')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('main#main')).toBeFocused();
  await expect(page).toHaveURL(/#\/lookup$/);
  await expect(page.locator('h1')).toHaveText('Xesh qidirish');
});

test('360 px wide: no sideways scrolling, the menu opens and closes', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const watch = await open(page);
  const overflow = (): Promise<number> =>
    page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(await overflow()).toBe(0);
  await expect(page.locator('nav')).toBeHidden();

  const menu = page.locator('button.menu-btn');
  await menu.click();
  await expect(menu).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('nav a[data-route="lookup"]')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveAttribute('aria-expanded', 'false');
  await expect(menu).toBeFocused();
  await expect(page.locator('nav')).toBeHidden();

  await scanFiles(page, [
    { name: 'a-rather-long-file-name-without-any-spaces-in-it-at-all.txt', text: SYNTHETIC_1 },
    { name: 'synthetic-17.txt', text: SYNTHETIC_17 },
  ]);
  await expect(page.locator('#results button.toggle')).toBeVisible();
  await page.locator('#results button.toggle').click();
  await expect(page.locator('tr.details')).toBeVisible();
  expect(await overflow()).toBe(0);

  await menu.click();
  await page.locator('nav a[data-route="lookup"]').click();
  await expect(menu).toHaveAttribute('aria-expanded', 'false');
  await page.locator('#hash-input').fill(`${EICAR_SHA256}\n${ABC_SHA256}`);
  await page.locator('#lookup-check').click();
  await expect(page.locator('#lookup-results tr[data-status]')).toHaveCount(2);
  expect(await overflow()).toBe(0);
  expect(await cspViolations(page)).toEqual([]);
  expect(watch.errors).toEqual([]);
});
