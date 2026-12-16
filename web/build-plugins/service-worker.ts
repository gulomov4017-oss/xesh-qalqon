// Builds src/sw/sw.ts into dist/sw.js (docs/adr/0011).
//
// The service worker must be one classic script at the site's root (its
// scope is its own folder), and it must know every file of this build.
// After the main bundle is generated, this plugin:
//   1. lists the files to store for offline use: the bundle (without the
//      harness page) and the public folder (without db/, which the service
//      worker stores and checks separately);
//   2. bundles sw.ts with Vite's own build API into one IIFE, with that
//      list compiled in;
//   3. sets the version to a hash of every listed file and of the service
//      worker itself, so any change gives a new version.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';
import { build, type Plugin, type ResolvedConfig } from 'vite';

const VERSION_PLACEHOLDER = '__XQ_SW_VERSION_PLACEHOLDER__';

export interface ServiceWorkerOptions {
  /** The service worker source, relative to the Vite root. */
  readonly entry: string;
  /** Files of the bundle or the public folder that are not stored offline. */
  readonly exclude: (file: string) => boolean;
}

function listPublic(dir: string): string[] {
  return readdirSync(dir, { recursive: true })
    .filter((file) => statSync(join(dir, file)).isFile())
    .map((file) => file.split(sep).join('/'));
}

async function sha256Hex(parts: readonly Uint8Array[]): Promise<string> {
  let length = 0;
  for (const part of parts) {
    length += part.byteLength;
  }
  const all = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    all.set(part, offset);
    offset += part.byteLength;
  }
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', all));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function serviceWorker(options: ServiceWorkerOptions): Plugin {
  let config: ResolvedConfig | null = null;
  return {
    name: 'xq-service-worker',
    apply: 'build',
    configResolved(resolved) {
      config = resolved;
    },
    generateBundle: {
      // After Vite's HTML plugin has added index.html to the bundle.
      order: 'post',
      async handler(_output, bundle) {
        if (config === null) {
          throw new Error('xq-service-worker: no config');
        }
        const encoder = new TextEncoder();
        const contents = new Map<string, Uint8Array>();
        for (const [file, item] of Object.entries(bundle)) {
          if (!options.exclude(file)) {
            contents.set(file, item.type === 'chunk' ? encoder.encode(item.code) : typeof item.source === 'string' ? encoder.encode(item.source) : item.source);
          }
        }
        if (config.publicDir !== '') {
          for (const file of listPublic(config.publicDir)) {
            if (!options.exclude(file)) {
              contents.set(file, readFileSync(join(config.publicDir, file)));
            }
          }
        }
        const precache = [...contents.keys()].sort();
        if (!precache.includes('index.html')) {
          throw new Error('xq-service-worker: index.html is not in the bundle');
        }

        const result = await build({
          configFile: false,
          root: config.root,
          logLevel: 'warn',
          publicDir: false,
          define: {
            __XQ_PRECACHE__: JSON.stringify(precache),
            __XQ_VERSION__: JSON.stringify(VERSION_PLACEHOLDER),
          },
          build: {
            write: false,
            target: 'es2022',
            minify: true,
            sourcemap: false,
            copyPublicDir: false,
            lib: { entry: options.entry, formats: ['iife'], name: 'xqServiceWorker', fileName: () => 'sw.js' },
          },
        });
        const outputs = Array.isArray(result) ? result : [result];
        let code: string | null = null;
        for (const output of outputs) {
          if ('output' in output) {
            for (const item of output.output) {
              if (item.type === 'chunk' && item.isEntry) {
                code = item.code;
              }
            }
          }
        }
        if (!code?.includes(VERSION_PLACEHOLDER)) {
          throw new Error('xq-service-worker: the service worker bundle is missing');
        }

        const parts: Uint8Array[] = [encoder.encode(code)];
        for (const file of precache) {
          parts.push(encoder.encode(`\0${file}\0`), contents.get(file) ?? new Uint8Array(0));
        }
        const version = (await sha256Hex(parts)).slice(0, 16);
        // The first line names the version, for people (and the e2e update test).
        const header = `// XeshQalqon service worker, version ${version} (docs/adr/0011)\n`;
        this.emitFile({ type: 'asset', fileName: 'sw.js', source: header + code.split(VERSION_PLACEHOLDER).join(version) });
        this.info(`sw.js: version ${version}, ${String(precache.length)} files stored for offline use`);
      },
    },
  };
}
