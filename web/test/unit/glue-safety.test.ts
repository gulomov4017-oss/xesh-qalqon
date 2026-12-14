// The Emscripten JavaScript glue is generated code we ship, so we check it
// the same way we check our own: no eval-like features, which the site's
// Content Security Policy forbids, and the .wasm loaded as a separate file.

import { describe, expect, it } from 'vitest';

import glue from '../../src/core/generated/xq-core.mjs?raw';

describe('generated WebAssembly glue', () => {
  it('uses no eval, new Function or Function(...) (built with DYNAMIC_EXECUTION=0)', () => {
    expect(glue).not.toMatch(/\beval\s*\(/);
    expect(glue).not.toMatch(/new\s+Function\b/);
    expect(glue).not.toMatch(/(^|[^\w$.])Function\s*\(/);
  });

  it('loads the engine from a separate .wasm next to it, not an inline base64 copy', () => {
    expect(glue).toContain('new URL("xq-core.wasm",import.meta.url)');
    expect(glue).not.toMatch(/data:application\/octet-stream;base64,/);
  });

  it('only imports Node modules on the Node code path', () => {
    const imports = [...glue.matchAll(/import\(\s*["']([^"']+)["']\s*\)/g)].map((m) => m[1]);
    expect(imports.every((name) => name?.startsWith('node:'))).toBe(true);
  });
});
