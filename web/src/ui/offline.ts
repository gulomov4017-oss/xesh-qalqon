// The page's side of offline support (docs/adr/0011): registers the service
// worker, keeps what it reports in a store, and asks it to take over when
// the user chooses to update.

import { trustedScriptUrl } from '../security/trusted-types';
import { parseFromServiceWorker, type CachedDatabase, type FromServiceWorker, type ToServiceWorker } from '../sw/messages';
import { Store } from './store';

export interface OfflineState {
  /** The browser has service workers and this is a production build. */
  readonly supported: boolean;
  /** The database copy stored for offline use, if any. */
  readonly stored: CachedDatabase | null;
  readonly online: boolean;
  /** A new version of the site is installed and waiting. */
  readonly appUpdate: boolean;
  /** A newer database was downloaded and checked; the page still uses the old one. */
  readonly dbUpdate: CachedDatabase | null;
}

export type OfflineStore = Store<OfflineState>;

export function createOfflineStore(online: boolean): OfflineStore {
  return new Store<OfflineState>({ supported: false, stored: null, online, appUpdate: false, dbUpdate: null });
}

/** Applies one message from the service worker to the state. Pure. */
export function reduceOffline(state: OfflineState, message: FromServiceWorker, loadedSha256: string | null): OfflineState {
  switch (message.type) {
    case 'xq-status':
    case 'xq-db-stored':
      return { ...state, stored: message.database };
    case 'xq-db-updated':
      return {
        ...state,
        stored: message.database,
        // Only news if the page is not already using that database.
        dbUpdate: message.database.sha256 === loadedSha256 ? null : message.database,
      };
  }
}

export interface OfflineControl {
  /** Lets the waiting version take over; every open page then reloads. */
  applyAppUpdate(): void;
}

function send(target: ServiceWorker, message: ToServiceWorker, transfer: Transferable[] = []): void {
  target.postMessage(message, transfer);
}

/**
 * Registers dist/sw.js once `firstLoad` has settled. Does nothing in
 * development (Vite serves sources, not the built files) or without
 * service workers.
 *
 * Waiting matters on the first visit: the service worker stores its own
 * copy of the database as it installs. Started together with the page's
 * download, it would download the whole file a second time; started after
 * it, its request is answered from the browser's HTTP cache (304).
 */
export function startOffline(store: OfflineStore, loadedSha256: () => string | null, firstLoad: Promise<unknown>): OfflineControl {
  let registration: ServiceWorkerRegistration | null = null;
  const control: OfflineControl = {
    applyAppUpdate: () => {
      const waiting = registration?.waiting;
      if (waiting != null) {
        send(waiting, { type: 'xq-skip-waiting' });
      }
    },
  };
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) {
    return control;
  }
  const container = navigator.serviceWorker;
  const update = (change: Partial<OfflineState>): void => {
    store.set({ ...store.value, ...change });
  };
  update({ supported: true });

  window.addEventListener('online', () => {
    update({ online: true });
  });
  window.addEventListener('offline', () => {
    update({ online: false });
  });

  container.addEventListener('message', (event) => {
    const message = parseFromServiceWorker(event.data);
    if (message !== null) {
      store.set(reduceOffline(store.value, message, loadedSha256()));
    }
  });
  // Messages sent before this point were queued; deliver them now.
  container.startMessages();

  // When one version replaces another, the page reloads, so it never mixes
  // files of two builds. The very first install also takes control
  // (clients.claim) of a page that had none: that needs no reload.
  let previous = container.controller;
  let reloading = false;
  container.addEventListener('controllerchange', () => {
    const replaced = previous !== null;
    previous = container.controller;
    if (replaced && !reloading) {
      reloading = true;
      window.location.reload();
    }
  });

  const watch = (reg: ServiceWorkerRegistration): void => {
    registration = reg;
    if (reg.waiting !== null && container.controller !== null) {
      update({ appUpdate: true });
    }
    reg.addEventListener('updatefound', () => {
      const installing = reg.installing;
      installing?.addEventListener('statechange', () => {
        if (installing.state === 'installed' && container.controller !== null) {
          update({ appUpdate: true });
        }
      });
    });
  };

  firstLoad
    .catch(() => undefined)
    .then(() => container.register(trustedScriptUrl(new URL('sw.js', document.baseURI)), { updateViaCache: 'none' }))
    .then(async (reg) => {
      watch(reg);
      const ready = await container.ready;
      const active = ready.active;
      if (active !== null) {
        const channel = new MessageChannel();
        channel.port1.onmessage = (event: MessageEvent<unknown>) => {
          const message = parseFromServiceWorker(event.data);
          if (message !== null) {
            store.set(reduceOffline(store.value, message, loadedSha256()));
          }
          channel.port1.close();
        };
        send(active, { type: 'xq-status' }, [channel.port2]);
      }
    })
    .catch(() => {
      // Private windows and some settings refuse service workers: the site
      // still works online.
      update({ supported: false });
    });
  return control;
}
