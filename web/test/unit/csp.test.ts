// The Content-Security-Policy of both pages, read from the HTML itself.
// The e2e tests show the browser enforcing it; this pins what it says.

import { describe, expect, it } from 'vitest';

import harness from '../../harness.html?raw';
import index from '../../index.html?raw';

function policy(html: string): Map<string, string[]> {
  const match = /<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]+)"/.exec(html);
  if (match?.[1] === undefined) {
    throw new Error('no CSP meta tag');
  }
  const directives = new Map<string, string[]>();
  for (const part of match[1].split(';')) {
    const [name = '', ...values] = part.trim().split(/\s+/);
    if (name !== '') {
      expect(directives.has(name), `duplicate ${name}`).toBe(false);
      directives.set(name, values);
    }
  }
  return directives;
}

describe.each([
  ['index.html', index],
  ['harness.html', harness],
])('CSP of %s', (_name, html) => {
  const csp = policy(html);

  it('allows this site only, and code only from files', () => {
    expect(csp.get('default-src')).toEqual(["'self'"]);
    // WebAssembly compilation, but no eval, no inline scripts.
    expect(csp.get('script-src')).toEqual(["'self'", "'wasm-unsafe-eval'"]);
    expect(csp.get('style-src')).toEqual(["'self'"]);
    for (const name of ['img-src', 'font-src', 'connect-src', 'worker-src', 'manifest-src']) {
      expect(csp.get(name), name).toEqual(["'self'"]);
    }
    for (const name of ['frame-src', 'object-src', 'base-uri', 'form-action']) {
      expect(csp.get(name), name).toEqual(["'none'"]);
    }
  });

  it('requires Trusted Types, with one policy for script URLs', () => {
    expect(csp.get('require-trusted-types-for')).toEqual(["'script'"]);
    expect(csp.get('trusted-types')).toEqual(['xq-script-url']);
  });

  it('has no inline script or style in the page', () => {
    const markup = html.replace(/<!--[\s\S]*?-->/g, '');
    expect(markup).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/);
    expect(markup).not.toMatch(/<style\b/);
    expect(markup).not.toMatch(/\son[a-z]+\s*=/i);
    expect(markup).not.toMatch(/\sstyle\s*=/i);
  });
});
