// Measurement for docs/adr/0005-chunk-size.md, not a pass/fail check:
// hashing throughput in the real browser (Blob reads go through the
// browser's file/blob machinery, which Node does not model) for several
// chunk sizes. Runs only with XQ_E2E_BENCH=1 (npm run e2e:bench).

import { expect, test } from '@playwright/test';

const KiB = 1024;
const MiB = 1024 * KiB;

test('@bench chunk size vs throughput in the browser', async ({ page }) => {
  test.setTimeout(10 * 60_000);
  const rows: string[] = [];
  for (const chunk of [64 * KiB, 256 * KiB, MiB, 4 * MiB, 16 * MiB]) {
    await page.goto(`/harness.html?chunk=${chunk}`);
    await expect(page.locator('#engine-status')).toHaveText(/^ready/);
    const speeds: number[] = [];
    for (let run = 1; run <= 3; run += 1) {
      await page.locator('#bench').click();
      const result = page.locator('#results tr').nth(run - 1);
      await expect(result.locator('td.verdict')).toHaveText('Not in known-malware list', { timeout: 120_000 });
      speeds.push(Number(await result.locator('td.speed').textContent()));
    }
    // Run 1 is the cold start (JIT warm-up); report the best warm run.
    const label = chunk >= MiB ? `${chunk / MiB} MiB` : `${chunk / KiB} KiB`;
    rows.push(`${label.padEnd(8)} cold ${String(speeds[0]).padStart(4)} MB/s, warm ${String(Math.max(...speeds.slice(1))).padStart(4)} MB/s`);
  }
  console.log(`\nBrowser SHA-256 throughput by chunk size (256 MiB in-memory Blob):\n${rows.join('\n')}`);
});

// XQ_BENCH_FILE=/path/to/big/file also measures a real file picked from disk
// (the normal case for visitors), with the default 4 MiB chunks.
const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};
const benchFile = env['XQ_BENCH_FILE'];

test('@bench real file from disk', async ({ page }) => {
  test.skip(benchFile === undefined, 'set XQ_BENCH_FILE to a large file');
  test.setTimeout(10 * 60_000);
  await page.goto('/harness.html');
  await expect(page.locator('#engine-status')).toHaveText(/^ready/);
  const speeds: number[] = [];
  for (let run = 1; run <= 3; run += 1) {
    await page.locator('#file-input').setInputFiles(benchFile ?? '');
    const result = page.locator('#results tr').nth(run - 1);
    await expect(result.locator('td.verdict')).toHaveText('Not in known-malware list', { timeout: 300_000 });
    speeds.push(Number(await result.locator('td.speed').textContent()));
  }
  console.log(`\nReal file from disk, 4 MiB chunks: cold ${speeds[0]} MB/s, warm ${Math.max(...speeds.slice(1))} MB/s`);
});
