// End-to-end: the site's own defences (docs/adr/0012). Text from files and
// databases is shown as text everywhere, and the browser itself refuses
// HTML and script strings, and script URLs it was not given (Trusted Types).

import { expect, test } from '@playwright/test';

import { webCryptoSha256, writeDb } from '../test/support/db-writer';
import { NodeBuffer, cspViolations, open } from './support';

const HOSTILE = '<img src=x onerror=alert(1)>';

test('the browser refuses HTML strings and foreign script URLs', async ({ page }) => {
  const watch = await open(page);
  const refused = await page.evaluate(() => {
    // eval and new Function are not tried here: code run by the test tool
    // is exempt from the page's CSP. test/unit/csp.test.ts pins script-src.
    /* eslint-disable no-restricted-properties -- the calls the browser must refuse */
    const attempts: Record<string, () => unknown> = {
      innerHTML: () => {
        document.body.innerHTML = '<b>x</b>';
      },
      insertAdjacentHTML: () => {
        document.body.insertAdjacentHTML('beforeend', '<b>x</b>');
      },
      scriptSrc: () => {
        const script = document.createElement('script');
        script.src = 'https://evil.example/x.js';
        document.head.append(script);
      },
      otherPolicy: () => (window as unknown as { trustedTypes: { createPolicy(n: string, r: object): unknown } }).trustedTypes.createPolicy('evil', {}),
      // The site made its one policy when it started the scan worker; a
      // second, looser copy under the same name is refused.
      samePolicyAgain: () =>
        (window as unknown as { trustedTypes: { createPolicy(n: string, r: object): unknown } }).trustedTypes.createPolicy('xq-script-url', {
          createScriptURL: (url: string) => url,
        }),
      foreignWorker: () => new Worker('data:text/javascript,postMessage(1)'),
    };
    /* eslint-enable no-restricted-properties */
    const out: Record<string, string> = {};
    for (const [name, attempt] of Object.entries(attempts)) {
      try {
        attempt();
        out[name] = 'allowed';
      } catch (error: unknown) {
        out[name] = error instanceof Error ? error.name : 'thrown';
      }
    }
    return out;
  });
  expect(refused).toEqual({
    innerHTML: 'TypeError',
    insertAdjacentHTML: 'TypeError',
    scriptSrc: 'TypeError',
    otherPolicy: 'TypeError',
    samePolicyAgain: 'TypeError',
    foreignWorker: 'TypeError',
  });
  await expect(page.locator('body > b')).toHaveCount(0);
  // The browser reports each refusal as a policy violation.
  const violations = await cspViolations(page);
  expect(violations.some((v) => v.startsWith('require-trusted-types-for'))).toBe(true);
  expect(violations.some((v) => v.startsWith('trusted-types'))).toBe(true);
  expect(watch.dialogs).toEqual([]);
});

test('database text is shown as text: card, database page and results', async ({ page }) => {
  const watch = await open(page);
  const content = new TextEncoder().encode('xesh-qalqon e2e hostile database');
  const family = '<svg onload=alert(2)>';
  const db = await writeDb({ entries: [{ digest: await webCryptoSha256(content), family }], source: HOSTILE });
  await page.locator('#db-file').setInputFiles({ name: `${HOSTILE}.bin`, mimeType: 'application/octet-stream', buffer: NodeBuffer.from(db) });
  await expect(page.locator('.dbcard')).toContainText(`Baza: ${HOSTILE}`);

  await page.locator('#pick-files').setInputFiles({ name: `${HOSTILE}.exe`, mimeType: 'application/octet-stream', buffer: NodeBuffer.from(content) });
  const row = page.locator('#results tr[data-status]');
  await expect(row).toHaveAttribute('data-status', 'known-malicious');
  await expect(row.locator('.name')).toHaveText(`${HOSTILE}.exe`);
  await expect(row.locator('td').nth(4)).toHaveText(family);

  await page.goto('/#/database');
  await expect(page.locator('main')).toContainText(HOSTILE);
  await expect(page.locator('#stat-entries')).toHaveText('1');

  await page.goto('/#/how-it-works');
  await page.locator('#try-file').setInputFiles({ name: `${HOSTILE}.txt`, mimeType: 'text/plain', buffer: NodeBuffer.from(content) });
  await expect(page.locator('#trace-result [data-status]')).toHaveAttribute('data-status', 'known-malicious');
  await expect(page.locator('#trace')).toContainText(`${HOSTILE}.txt`);
  await page.locator('#demo-word').fill('<i>x</i>');
  await page.locator('#demo-word').press('Enter');
  await expect(page.locator('#demo-buckets .chip.new')).toHaveText('<i>x</i>');

  await expect(page.locator('img, [onload], [onerror], .chip i')).toHaveCount(0);
  expect(watch.dialogs).toEqual([]);
  expect(await cspViolations(page)).toEqual([]);
  expect(watch.errors).toEqual([]);
});
