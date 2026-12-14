// Hash routes: the page never reloads, so the engine, the database and the
// scan results stay in memory when switching pages. GitHub Pages needs no
// rewrite rules for "#/…" addresses.

export type Route = 'scanner' | 'lookup';

export const ROUTES: readonly Route[] = ['scanner', 'lookup'];

export function routeFromHash(hash: string): Route {
  return hash === '#/lookup' ? 'lookup' : 'scanner';
}

export function hashFor(route: Route): string {
  return route === 'lookup' ? '#/lookup' : '#/';
}
