// What the interface knows about the signature database.

import type { DbLoaded } from '../scan/scan-client';
import type { ReportDatabase } from './report';
import { Store } from './store';

export type DbState =
  | { readonly kind: 'loading' }
  | {
      readonly kind: 'loaded';
      readonly loaded: DbLoaded;
      /** Loaded with "load your own database" (no manifest). */
      readonly fromFile: boolean;
      /** The last own file that was rejected (the database above stays). */
      readonly ownError: string | null;
    }
  | { readonly kind: 'failed'; readonly code: string };

export type DbStore = Store<DbState>;

/** Licence files published next to a database, by source (deploy/db-release.json). */
export const LICENCE_FILES: Readonly<Partial<Record<string, { readonly notice: string; readonly licence: string }>>> = {
  EMBER2024: { notice: 'db/NOTICE.txt', licence: 'db/LICENSE-EMBER2024.txt' },
};

export function createDbStore(): DbStore {
  return new Store<DbState>({ kind: 'loading' });
}

/** Resolves once the database has loaded or failed (not while loading). */
export function settled(store: DbStore): Promise<DbState> {
  if (store.value.kind !== 'loading') {
    return Promise.resolve(store.value);
  }
  return new Promise((resolve) => {
    const stop = store.subscribe((state) => {
      if (state.kind !== 'loading') {
        stop();
        resolve(state);
      }
    });
  });
}

export function reportDatabase(state: DbState): ReportDatabase | null {
  if (state.kind !== 'loaded') {
    return null;
  }
  const { info, manifest } = state.loaded;
  return {
    source: info.source,
    entries: info.entryCount,
    sample: info.sample,
    generatedAt: manifest?.generatedAt ?? null,
    snapshotUntil: manifest?.snapshotUntil ?? null,
  };
}
