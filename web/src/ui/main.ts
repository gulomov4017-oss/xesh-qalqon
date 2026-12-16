// Entry point of the site: restores the language and theme, starts the scan
// worker, loads the published database from this site, and mounts the shell.

import { ScanClient, ScanClientError } from '../scan/scan-client';
import { App } from './app';
import { createDbStore } from './db-state';
import { setLang } from './i18n/i18n';
import { createOfflineStore, startOffline } from './offline';
import { browserStorage, readPrefs } from './prefs';
import { ScanSession } from './scan-session';

const root = document.getElementById('app');
if (root === null) {
  throw new Error('missing #app');
}

const storage = browserStorage();
const prefs = readPrefs(storage);
setLang(prefs.lang);
document.documentElement.lang = prefs.lang;
document.documentElement.setAttribute('data-theme', prefs.theme);

const client = new ScanClient();
const db = createDbStore();
const errorCode = (error: unknown): string => (error instanceof ScanClientError ? error.code : 'unknown');

client.ready.catch((error: unknown) => {
  db.set({ kind: 'failed', code: errorCode(error) });
});
// The database next to the page (db/manifest.json and the file it names).
// The worker downloads it from this site only and checks its SHA-256.
// Offline, the service worker answers with its checked copy.
function loadPublished(): Promise<void> {
  return client.loadDatabaseFromUrl(new URL('db/manifest.json', document.baseURI)).then(
    (loaded) => {
      db.set({ kind: 'loaded', loaded, fromFile: false, ownError: null });
    },
    (error: unknown) => {
      if (db.value.kind === 'loading') {
        db.set({ kind: 'failed', code: errorCode(error) });
      }
    },
  );
}
const firstLoad = loadPublished();

const offline = createOfflineStore(navigator.onLine);
const loadedSha256 = (): string | null => (db.value.kind === 'loaded' && !db.value.fromFile ? (db.value.loaded.manifest?.sha256 ?? null) : null);
const offlineControl = startOffline(offline, loadedSha256, firstLoad);

const session = new ScanSession(client);
new App({
  client,
  session,
  db,
  offline,
  onAppUpdate: () => {
    offlineControl.applyAppUpdate();
  },
  onDbUpdate: () => {
    void loadPublished().then(() => {
      if (offline.value.dbUpdate?.sha256 === loadedSha256()) {
        offline.set({ ...offline.value, dbUpdate: null });
      }
    });
  },
  storage,
  theme: prefs.theme,
}).mount(root);
