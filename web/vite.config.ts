import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

import { serviceWorker } from './build-plugins/service-worker.ts';

// The Emscripten glue is built for both the worker (the site) and Node (the
// unit tests), so it contains `await import("node:module")` on its Node-only
// path. In the browser bundle that path never runs; this replaces the import
// with a stub that fails loudly if it ever did. Build only: tests use Node.
// Worker bundles get their own plugin list (worker.plugins).
const STUB_ID = '\0xq-node-module-stub';
const nodeModuleStub: Plugin = {
  name: 'xq-node-module-stub',
  apply: 'build',
  enforce: 'pre',
  resolveId: (id) => (id === 'node:module' ? STUB_ID : null),
  load: (id) =>
    id === STUB_ID
      ? 'export function createRequire() { throw new Error("node:module is not available in the browser"); }'
      : null,
};

export default defineConfig({
  // Relative asset URLs: the site works under any path, including
  // https://<user>.github.io/xesh-qalqon/ and a local preview.
  base: './',
  build: {
    target: 'es2022',
    // Never turn assets into data: URLs. The CSP allows only 'self', and the
    // .wasm must stay a separate, cacheable file.
    assetsInlineLimit: 0,
    // The polyfill is only for browsers without <link rel="modulepreload">;
    // every browser that runs module workers has it.
    modulePreload: { polyfill: false },
    sourcemap: false,
    rolldownOptions: {
      // The site, and the phase 2 engine harness (kept for the e2e tests and
      // measurements; not linked from the site, marked noindex).
      input: {
        main: 'index.html',
        harness: 'harness.html',
      },
    },
  },
  worker: {
    format: 'es',
    plugins: () => [nodeModuleStub],
  },
  plugins: [
    // dist/sw.js: offline copy of the site (docs/adr/0011). The harness page
    // is a developer tool and is not stored; the database is stored by the
    // service worker itself, checked against its manifest.
    serviceWorker({
      entry: 'src/sw/sw.ts',
      exclude: (file) => file === 'harness.html' || file.startsWith('assets/harness-') || file.startsWith('db/'),
    }),
  ],
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          include: ['test/unit/**/*.test.ts'],
          environment: 'node',
        },
      },
      {
        extends: true,
        test: {
          name: 'slow',
          include: ['test/slow/**/*.test.ts'],
          environment: 'node',
          testTimeout: 15 * 60_000,
        },
      },
      {
        extends: true,
        test: {
          name: 'bench',
          include: ['bench/**/*.bench.test.ts'],
          environment: 'node',
          testTimeout: 15 * 60_000,
        },
      },
    ],
  },
});
