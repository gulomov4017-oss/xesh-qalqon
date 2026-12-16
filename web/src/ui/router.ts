// Hash routes: the page never reloads, so the engine, the database and the
// scan results stay in memory when switching pages. GitHub Pages needs no
// rewrite rules for "#/…" addresses.

export type Route = 'scanner' | 'lookup' | 'database' | 'how' | 'lab' | 'about';

const HASHES: Readonly<Record<Route, string>> = {
  scanner: '#/',
  lookup: '#/lookup',
  database: '#/database',
  how: '#/how-it-works',
  lab: '#/lab',
  about: '#/about',
};

/** Navigation order. */
export const ROUTES: readonly Route[] = ['scanner', 'lookup', 'database', 'how', 'lab', 'about'];

/** Unknown or empty addresses open the scanner; "#/lab#x" style anchors are not used. */
export function routeFromHash(hash: string): Route {
  return ROUTES.find((route) => route !== 'scanner' && HASHES[route] === hash) ?? 'scanner';
}

export function hashFor(route: Route): string {
  return HASHES[route];
}
