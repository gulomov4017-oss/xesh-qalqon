// Which kind of request the service worker is looking at. Pure, so it is
// unit-tested without a browser.

export type SwRoute =
  /** The app page itself (the scope root or index.html): from the shell cache. */
  | { readonly kind: 'page' }
  /** A file of the app shell (hashed assets, icons, prefs-init.js). */
  | { readonly kind: 'shell' }
  | { readonly kind: 'db-manifest' }
  /** The database file a manifest names. */
  | { readonly kind: 'db-file'; readonly name: string }
  /** Licence texts published next to the database. */
  | { readonly kind: 'db-text'; readonly name: string }
  /** Not ours to answer: other origins, other methods, other pages (harness.html). */
  | { readonly kind: 'pass' };

// Same rule as the manifest's "file" field (src/db/manifest.ts).
const DB_FILE = /^db\/([a-z0-9][a-z0-9._-]{0,59}\.bin)$/;
const DB_TEXT = /^db\/([A-Za-z0-9][A-Za-z0-9._-]{0,59}\.txt)$/;

export function classify(requestUrl: string, scope: string, method: string, mode: string): SwRoute {
  if (method !== 'GET') {
    return { kind: 'pass' };
  }
  const url = new URL(requestUrl);
  const base = new URL(scope);
  if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) {
    return { kind: 'pass' };
  }
  const path = url.pathname.slice(base.pathname.length);
  // Licence texts are opened as pages (a link click), so before navigations.
  const text = DB_TEXT.exec(path);
  if (text?.[1] !== undefined) {
    return { kind: 'db-text', name: text[1] };
  }
  if (mode === 'navigate') {
    return path === '' || path === 'index.html' ? { kind: 'page' } : { kind: 'pass' };
  }
  if (path === 'db/manifest.json') {
    return { kind: 'db-manifest' };
  }
  const file = DB_FILE.exec(path);
  if (file?.[1] !== undefined) {
    return { kind: 'db-file', name: file[1] };
  }
  return path.startsWith('db/') ? { kind: 'pass' } : { kind: 'shell' };
}
