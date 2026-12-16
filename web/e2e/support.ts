// Shared by the site's end-to-end tests: opening a page while recording
// dialogs, errors and CSP violations, and the sample database's known files.

import { expect, type Page } from '@playwright/test';

export const NodeBuffer = (globalThis as unknown as { Buffer: { from(data: Uint8Array | string): Uint8Array } }).Buffer;

// tools/db/xqdb/sources/sample.py
export const SYNTHETIC_1 = 'XeshQalqon synthetic test file #1\n';
export const SYNTHETIC_1_SHA256 = '4331d41467ff176a30dc5426c5fdc1ba4763ae552d2ca1b47551375fcffc634c';
export const SYNTHETIC_17 = 'XeshQalqon synthetic test file #17\n';
export const EICAR_SHA256 = '275a021bbfb6489e54d471899f7db9d1663fc695ec2fe2a2c4538aabf651fd0f';
export const ABC_SHA256 = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';

export const NBSP = '\u00a0';

/** scripts/e2e-update-server.mjs: dist/ again, with a switch to a "next build". */
export const UPDATE_PORT = 4175;
export const UPDATE_ORIGIN = `http://127.0.0.1:${String(UPDATE_PORT)}`;

export interface Watch {
  readonly dialogs: string[];
  readonly errors: string[];
}

interface PageWindow {
  __csp: string[];
  __blobs: Blob[];
}

/** Opens the site and records dialogs, errors and CSP violations. */
export async function open(page: Page, path = '/'): Promise<Watch> {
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

export async function cspViolations(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as PageWindow).__csp);
}

/** The last file the page saved: its text, and whether it starts with a UTF-8 BOM. */
export async function lastSaved(page: Page): Promise<{ text: string; bom: boolean }> {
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
