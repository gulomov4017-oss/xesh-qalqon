import { defineConfig, devices } from '@playwright/test';

// No @types/node in this project: read the environment defensively.
const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};

// XQ_PW_CHANNEL=chrome uses the installed Google Chrome instead of
// Playwright's bundled Chromium (handy locally; CI installs the bundled one).
const channel = env['XQ_PW_CHANNEL'];
// Measurements tagged @bench run only on request (npm run e2e:bench).
const bench = env['XQ_E2E_BENCH'] === '1';
const port = 4173;

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: env['CI'] !== undefined,
  ...(bench ? { grep: /@bench/ } : { grepInvert: /@bench/ }),
  retries: 0,
  reporter: [['list']],
  timeout: 60_000,
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    trace: 'retain-on-failure',
  },
  // The production build, as GitHub Pages will serve it.
  webServer: {
    command: `npx vite build && npx vite preview --host 127.0.0.1 --port ${port} --strictPort`,
    url: `http://127.0.0.1:${port}`,
    reuseExistingServer: false,
    timeout: 180_000,
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], ...(channel === undefined ? {} : { channel }) },
    },
  ],
});
