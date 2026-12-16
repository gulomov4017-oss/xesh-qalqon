// Messages between the page and the service worker (docs/adr/0011).

/** Page → service worker. */
export type ToServiceWorker =
  /** The user chose to switch to the waiting new version. */
  | { readonly type: 'xq-skip-waiting' }
  /** Asks for a ServiceWorkerStatus on the transferred port. */
  | { readonly type: 'xq-status' };

/** The database stored for offline use. */
export interface CachedDatabase {
  readonly sha256: string;
  readonly generatedAt: string;
  readonly entries: number;
  readonly source: string;
}

export interface ServiceWorkerStatus {
  readonly type: 'xq-status';
  /** Build version of the app shell this service worker serves. */
  readonly version: string;
  readonly database: CachedDatabase | null;
}

/** Service worker → pages. */
export type FromServiceWorker =
  | ServiceWorkerStatus
  /** The first copy of the database was stored: the site now works offline. */
  | { readonly type: 'xq-db-stored'; readonly database: CachedDatabase }
  /** A newer database was downloaded, checked and stored; pages may load it. */
  | { readonly type: 'xq-db-updated'; readonly database: CachedDatabase };

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null;
}

function isCachedDatabase(value: unknown): value is CachedDatabase {
  return (
    isRecord(value) &&
    typeof value['sha256'] === 'string' &&
    /^[0-9a-f]{64}$/.test(value['sha256']) &&
    typeof value['generatedAt'] === 'string' &&
    typeof value['entries'] === 'number' &&
    typeof value['source'] === 'string'
  );
}

/** Messages from the service worker are checked like any other input. */
export function parseFromServiceWorker(data: unknown): FromServiceWorker | null {
  if (!isRecord(data)) {
    return null;
  }
  switch (data['type']) {
    case 'xq-status': {
      const database = data['database'];
      if (typeof data['version'] !== 'string' || (database !== null && !isCachedDatabase(database))) {
        return null;
      }
      return { type: 'xq-status', version: data['version'], database };
    }
    case 'xq-db-stored':
    case 'xq-db-updated':
      return isCachedDatabase(data['database']) ? { type: data['type'], database: data['database'] } : null;
    default:
      return null;
  }
}

export function parseToServiceWorker(data: unknown): ToServiceWorker | null {
  if (!isRecord(data)) {
    return null;
  }
  return data['type'] === 'xq-skip-waiting' || data['type'] === 'xq-status' ? { type: data['type'] } : null;
}
