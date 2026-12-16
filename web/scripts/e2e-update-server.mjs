// Test-only static server for the "new version" test in e2e/offline.spec.ts.
// It serves dist/ (like GitHub Pages: plain files, no-cache) and, after a
// POST to /__e2e/next-build, serves sw.js under another version, as if a
// new build had been deployed. Playwright cannot intercept the browser's own
// service worker update check, so the test needs a server that changes.
//
// Usage: node scripts/e2e-update-server.mjs <port>

import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';

const root = normalize(join(import.meta.dirname, '..', 'dist'));
const port = Number(process.argv[2] ?? '4175');
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.wasm': 'application/wasm',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.txt': 'text/plain; charset=utf-8',
  '.bin': 'application/octet-stream',
};
let build = 0;

/** sw.js as built, or with its version replaced for build n > 0. */
function serviceWorker(text) {
  const version = /^\/\/ XeshQalqon service worker, version ([0-9a-f]{16}) /.exec(text)?.[1];
  if (version === undefined) {
    throw new Error('sw.js has no version line');
  }
  return build === 0 ? text : text.replaceAll(version, `e2e${String(build).padStart(13, '0')}`);
}

createServer((request, response) => {
  const url = new URL(request.url ?? '/', 'http://localhost');
  if (url.pathname === '/__e2e/health') {
    response.writeHead(204).end();
    return;
  }
  if (url.pathname === '/__e2e/next-build' && request.method === 'POST') {
    build += 1;
    response.writeHead(204).end();
    return;
  }
  const path = url.pathname.endsWith('/') ? `${url.pathname}index.html` : url.pathname;
  const file = normalize(join(root, decodeURIComponent(path)));
  if (!file.startsWith(root + sep)) {
    response.writeHead(404).end();
    return;
  }
  readFile(file).then(
    (bytes) => {
      const body = path === '/sw.js' ? serviceWorker(bytes.toString('utf8')) : bytes;
      response.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-cache' });
      response.end(body);
    },
    () => {
      response.writeHead(404).end('not found');
    },
  );
}).listen(port, '127.0.0.1');
