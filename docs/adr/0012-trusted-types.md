# ADR 0012: Trusted Types on top of the CSP

- Status: accepted (phase 6, 2026-12-16)

## Context

The site shows text it does not control:

- file and folder names;
- family names and the source name inside a database file;
- the attribution text in a manifest.

Before this phase, three layers kept that text from becoming markup:

1. One DOM helper (`el()`, ADR 0009) writes text with `textContent` only.
2. Lint rules forbid `innerHTML`, `outerHTML`, `insertAdjacentHTML`,
   `document.write`, `eval` and `new Function`.
3. A strict CSP (`<meta>`, because GitHub Pages cannot send headers):
   `script-src 'self' 'wasm-unsafe-eval'`, so no inline scripts and no eval.

These layers are code review and lint. A dependency, a future change or a
generated file could still write a string into an HTML or script sink.

## Decision

**The CSP also requires Trusted Types, with exactly one policy, and that
policy makes only script URLs:**

```
require-trusted-types-for 'script'; trusted-types xq-script-url
```

### What this means in the browser

Every sink that turns a string into HTML or code throws `TypeError` unless
it gets a Trusted Types object. That includes `innerHTML`,
`insertAdjacentHTML`, `script.src`, `new Worker(url)` and
`serviceWorker.register(url)`.

- No policy creates HTML or script text, so those sinks cannot be used at
  all.
- `trusted-types xq-script-url` allows one policy name. A second
  `createPolicy('xq-script-url', …)` is refused (no `'allow-duplicates'`),
  and so is any other name. Code that runs later therefore cannot make its
  own permissive policy.

### The one policy

`src/security/trusted-types.ts` builds `xq-script-url` lazily.
`checkScriptUrl` accepts only:

- `http:` or `https:` URLs;
- on this site's origin;
- with no user name or password.

So `data:`, `blob:`, `javascript:` and other origins are refused. The
policy is used in two places:

- the scan worker: `new Worker(trustedScriptUrl(scanWorkerUrl))`;
- the service worker registration (ADR 0011).

### Why `?worker&url`

Vite finds a worker only in the literal form
`new Worker(new URL('…', import.meta.url))`. Wrapped in the policy call,
it is no longer found. `import scanWorkerUrl from
'../workers/scan.worker.ts?worker&url'` gives the built worker's URL
instead, and that URL goes through the policy.

### Browsers without Trusted Types

They ignore the two directives. `trustedScriptUrl` then returns the
checked URL as a string, and the three older layers still apply.

### A related find

The licence lookup used a plain object indexed by the database's source
name: `LICENCE_FILES[info.source]`. A source named `constructor` would have
found `Object`'s own member, not `undefined`. It is now a `Map` behind
`licenceFiles()`, with a unit test.

## Consequences

- Tests in a real browser (`e2e/hardening.spec.ts`):
  - `innerHTML`, `insertAdjacentHTML`, a foreign `script.src`, another
    policy name, a second `xq-script-url` and `new Worker('data:…')` are
    all refused with `TypeError`;
  - the browser reports the violations;
  - a hostile database (source, family) and hostile file names appear
    as text on the Scanner, Database and How it works pages.
- `eval` cannot be tested this way, because code run by the test tool is
  exempt from the page's CSP. `test/unit/csp.test.ts` pins the policy text
  of both pages instead:
  - `script-src` has no `'unsafe-eval'`;
  - there is no inline script, style or event handler.
- `npm run dev` still works: checked, with no violations. Vite's error
  overlay builds its elements with `createElement`, so Trusted Types does
  not stop it. Its styles come as an inline `<style>`, though, and the
  older `style-src 'self'` rule refuses that. In development, read build
  errors in the terminal or the browser console.
- Any future code that needs a new kind of sink must add a policy here,
  in one reviewed place, and name it in the CSP.
