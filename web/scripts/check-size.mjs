// Size budget for the production build (npm run size, after npm run build).
//
// "Initial JS" is what the page itself loads before it can be used: the
// scripts and module preloads referenced from dist/index.html. The worker
// and the .wasm load afterwards, off the main thread, and are reported
// separately. Budget: initial JS <= 150 KB gzip.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const BUDGET_INITIAL_JS_GZIP = 150 * 1000;
const dist = new URL('../dist/', import.meta.url).pathname;

const gzip = (path) => gzipSync(readFileSync(path), { level: 9 }).length;
const html = readFileSync(join(dist, 'index.html'), 'utf8');
// Every script the page names: the bundles under assets/ and the small
// classic script that applies the saved theme before the first paint.
const initial = [...html.matchAll(/(?:src|href)="\.\/([^"]+\.js)"/g)].map((m) => m[1]);

const rows = [];
let initialGzip = 0;
for (const file of initial) {
  const size = gzip(join(dist, file));
  initialGzip += size;
  rows.push([file, 'initial', size]);
}
for (const file of readdirSync(join(dist, 'assets'))) {
  const path = `assets/${file}`;
  if (!initial.includes(path)) {
    rows.push([path, 'deferred', gzip(join(dist, path))]);
  }
}

for (const [file, kind, size] of rows) {
  console.log(`${kind.padEnd(9)} ${(size / 1000).toFixed(1).padStart(7)} KB gzip  ${file}`);
}
console.log(`initial JS total: ${(initialGzip / 1000).toFixed(1)} KB gzip (budget ${BUDGET_INITIAL_JS_GZIP / 1000} KB)`);

if (initial.length === 0) {
  console.error('no initial script found in dist/index.html');
  process.exit(1);
}
if (initialGzip > BUDGET_INITIAL_JS_GZIP) {
  console.error('initial JS is over budget');
  process.exit(1);
}
