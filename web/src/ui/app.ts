// The application shell: skip link, sidebar (navigation, database card,
// language and theme), the main area with the current page, and the screen
// reader announcer. Pages keep their state outside the DOM, so the whole
// shell can be rebuilt when the language changes.

import type { ScanClient } from '../scan/scan-client';
import { setAnnouncer } from './announce';
import { licenceFiles, type DbState, type DbStore } from './db-state';
import { el, replaceChildren } from './dom';
import { formatBytes, formatInteger, isoDayFromUnix, type Lang } from './format';
import { LANGS, catalog, currentLang, setLang, t } from './i18n/i18n';
import { icon, type IconName } from './icons';
import { AboutPage } from './pages/about';
import { DatabasePage } from './pages/database';
import { HowPage } from './pages/how';
import { LabPage } from './pages/lab';
import { LookupPage } from './pages/lookup';
import { ScannerPage } from './pages/scanner';
import { LANG_KEY, THEME_COLORS, THEME_KEY, savePref, type StorageLike, type Theme } from './prefs';
import { ROUTES, hashFor, routeFromHash, type Route } from './router';
import { AUTHOR_GITHUB, AUTHOR_NAME } from './site';
import type { OfflineStore } from './offline';
import type { ScanSession } from './scan-session';
import { focusKeyOf, restoreFocus } from './view';

interface Page {
  mount(container: HTMLElement): void;
  unmount(): void;
}

const NAV_ICON: Record<Route, IconName> = {
  scanner: 'scan',
  lookup: 'hash',
  database: 'database',
  how: 'how',
  lab: 'lab',
  about: 'info',
};

function routeTitle(route: Route): string {
  const m = t();
  const titles: Record<Route, string> = {
    scanner: m.navScanner,
    lookup: m.navLookup,
    database: m.navDatabase,
    how: m.navHow,
    lab: m.navLab,
    about: m.navAbout,
  };
  return titles[route];
}

export interface AppOptions {
  readonly client: ScanClient;
  readonly session: ScanSession;
  readonly db: DbStore;
  readonly offline: OfflineStore;
  /** Switches to the waiting new version of the site. */
  readonly onAppUpdate: () => void;
  /** Loads the newer database the service worker has stored. */
  readonly onDbUpdate: () => void;
  readonly storage: StorageLike | null;
  readonly theme: Theme;
}

export class App {
  readonly #client: ScanClient;
  readonly #db: DbStore;
  readonly #offline: OfflineStore;
  readonly #onAppUpdate: () => void;
  readonly #onDbUpdate: () => void;
  readonly #storage: StorageLike | null;
  readonly #pages: Record<Route, Page>;
  #root: HTMLElement | null = null;
  #theme: Theme;
  #route: Route = routeFromHash(window.location.hash);
  #page: Page | null = null;
  #main!: HTMLElement;
  #side!: HTMLElement;
  #menuButton!: HTMLButtonElement;
  #dbCard!: HTMLDivElement;
  #updateBar!: HTMLDivElement;
  #nav!: HTMLElement;
  #loadingOwn = false;

  constructor(options: AppOptions) {
    this.#client = options.client;
    this.#db = options.db;
    this.#offline = options.offline;
    this.#onAppUpdate = options.onAppUpdate;
    this.#onDbUpdate = options.onDbUpdate;
    this.#storage = options.storage;
    this.#theme = options.theme;
    this.#pages = {
      scanner: new ScannerPage(options.session, options.db),
      lookup: new LookupPage(options.client, options.db),
      database: new DatabasePage(options.client, options.db, (file) => {
        void this.#loadOwn(file);
      }),
      how: new HowPage(options.client, options.db),
      lab: new LabPage(options.client, options.db),
      about: new AboutPage(),
    };
  }

  mount(root: HTMLElement): void {
    this.#root = root;
    this.#render();
    this.#db.subscribe(() => {
      this.#renderDbCard();
    });
    this.#offline.subscribe(() => {
      this.#renderDbCard();
      this.#renderUpdateBar();
    });
    window.addEventListener('hashchange', () => {
      this.#go(routeFromHash(window.location.hash), true);
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && this.#side.classList.contains('is-open')) {
        this.#setMenu(false);
        this.#menuButton.focus();
      }
    });
  }

  // --- shell -----------------------------------------------------------------

  #render(): void {
    const root = this.#root;
    if (root === null) {
      return;
    }
    const m = t();
    const focusKey = focusKeyOf(document.activeElement);
    this.#page?.unmount();
    this.#page = null;

    const skip = el('a', { class: 'skip', href: '#main' }, m.skipToContent);
    // The address must stay "#/…": moving focus by hand keeps the route.
    skip.addEventListener('click', (event) => {
      event.preventDefault();
      this.#main.focus();
    });

    this.#menuButton = el(
      'button',
      {
        type: 'button',
        class: 'btn ghost menu-btn',
        'aria-expanded': 'false',
        'aria-controls': 'side',
        'aria-label': m.menuOpen,
        'data-focus': 'menu',
      },
      icon('menu'),
    );
    this.#menuButton.addEventListener('click', () => {
      this.#setMenu(!this.#side.classList.contains('is-open'));
    });
    const mobileBar = el('header', { class: 'mobilebar' }, this.#brand(), this.#menuButton);

    this.#nav = el('nav', { class: 'nav', 'aria-label': m.navLabel });
    for (const route of ROUTES) {
      const link = el(
        'a',
        { href: hashFor(route), 'data-route': route, 'data-focus': `nav-${route}` },
        icon(NAV_ICON[route]),
        routeTitle(route),
      );
      link.addEventListener('click', () => {
        this.#setMenu(false);
      });
      this.#nav.append(link);
    }
    this.#dbCard = el('div', { class: 'dbcard', 'aria-live': 'polite' });
    this.#side = el(
      'aside',
      { class: 'side', id: 'side' },
      el('div', { class: 'side-brand' }, this.#brand()),
      this.#nav,
      this.#dbCard,
      this.#toggles(),
    );
    this.#main = el('main', { class: 'main', id: 'main', tabindex: -1 });
    // Above the page on every route and on phones (the sidebar is a menu there).
    this.#updateBar = el('div', { class: 'update-bar', role: 'status', hidden: true });
    const announcer = el('div', { class: 'sr', 'aria-live': 'polite', 'aria-atomic': 'true', id: 'announcer' });
    setAnnouncer(announcer);

    replaceChildren(
      root,
      skip,
      mobileBar,
      el('div', { class: 'app' }, this.#side, el('div', { class: 'content' }, this.#updateBar, this.#main, this.#footer())),
      announcer,
    );
    this.#renderDbCard();
    this.#renderUpdateBar();
    this.#go(this.#route, false);
    restoreFocus(root, focusKey);
  }

  /** The same short line under every page: the author and a link to their GitHub. */
  #footer(): HTMLElement {
    const m = t();
    return el(
      'footer',
      { class: 'site-foot' },
      `${m.authorLabel}: `,
      el('span', { class: 'author-name' }, AUTHOR_NAME),
      ' · ',
      el(
        'a',
        {
          href: AUTHOR_GITHUB,
          target: '_blank',
          rel: 'noopener noreferrer',
          referrerpolicy: 'no-referrer',
          title: m.authorGithubTitle,
          'data-focus': 'footer-github',
        },
        'GitHub',
        icon('external', 'ext'),
      ),
    );
  }

  #brand(): HTMLSpanElement {
    return el('span', { class: 'brand' }, icon('shield'), 'XeshQalqon');
  }

  #setMenu(open: boolean): void {
    this.#side.classList.toggle('is-open', open);
    this.#menuButton.setAttribute('aria-expanded', String(open));
  }

  #toggles(): HTMLDivElement {
    const m = t();
    const langs = el('div', { class: 'seg', role: 'group', 'aria-label': m.langGroup });
    for (const lang of LANGS) {
      const button = el(
        'button',
        {
          type: 'button',
          lang,
          'aria-pressed': String(lang === currentLang()),
          title: catalog(lang).langName,
          'data-lang': lang,
          'data-focus': `lang-${lang}`,
        },
        lang.toUpperCase(),
      );
      button.addEventListener('click', () => {
        this.#setLang(lang);
      });
      langs.append(button);
    }
    const themes = el('div', { class: 'seg', role: 'group', 'aria-label': m.themeGroup });
    for (const theme of ['dark', 'light'] as const) {
      const button = el(
        'button',
        {
          type: 'button',
          'aria-pressed': String(theme === this.#theme),
          'data-theme-set': theme,
          'data-focus': `theme-${theme}`,
        },
        theme === 'dark' ? m.themeDark : m.themeLight,
      );
      button.addEventListener('click', () => {
        this.#setTheme(theme);
        for (const other of themes.querySelectorAll('button')) {
          other.setAttribute('aria-pressed', String(other === button));
        }
      });
      themes.append(button);
    }
    return el('div', { class: 'toggles' }, langs, themes);
  }

  #setLang(lang: Lang): void {
    if (lang === currentLang()) {
      return;
    }
    setLang(lang);
    document.documentElement.lang = lang;
    savePref(this.#storage, LANG_KEY, lang);
    this.#render();
  }

  #setTheme(theme: Theme): void {
    this.#theme = theme;
    document.documentElement.setAttribute('data-theme', theme);
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLORS[theme]);
    savePref(this.#storage, THEME_KEY, theme);
  }

  // --- pages -----------------------------------------------------------------

  #go(route: Route, moveFocus: boolean): void {
    if (this.#page !== null && route === this.#route) {
      return;
    }
    this.#page?.unmount();
    this.#route = route;
    this.#page = this.#pages[route];
    this.#page.mount(this.#main);
    for (const link of this.#nav.querySelectorAll('a')) {
      if (link.getAttribute('data-route') === route) {
        link.setAttribute('aria-current', 'page');
      } else {
        link.removeAttribute('aria-current');
      }
    }
    document.title = t().pageTitle(routeTitle(route));
    if (moveFocus) {
      // Tell screen readers the page changed: focus its heading.
      document.getElementById('page-title')?.focus();
      window.scrollTo(0, 0);
    }
  }

  // --- database card -----------------------------------------------------------

  #renderDbCard(): void {
    const card = this.#dbCard;
    const state: DbState = this.#db.value;
    const m = t();
    const lang = currentLang();
    const focusKey = focusKeyOf(document.activeElement);
    replaceChildren(card);
    card.classList.toggle('is-failed', state.kind === 'failed');

    if (state.kind === 'loading') {
      card.append(el('b', {}, icon('lock'), m.dbLoading));
    } else if (state.kind === 'failed') {
      card.append(el('b', { class: 'err-text' }, icon('could-not-check'), m.dbFailed), el('span', { class: 'muted' }, m.dbReason(state.code)));
    } else {
      const { info, manifest, loadMs } = state.loaded;
      card.append(el('b', {}, m.dbSource(info.source)));
      if (state.fromFile) {
        card.append(el('span', { class: 'muted' }, m.dbFromFile));
      }
      if (manifest?.snapshotUntil != null) {
        card.append(el('span', { class: 'muted' }, m.dbSnapshot(manifest.snapshotUntil)));
      } else {
        const built = manifest !== null ? manifest.generatedAt.slice(0, 10) : isoDayFromUnix(info.generatedAt);
        if (built !== null) {
          card.append(el('span', { class: 'muted' }, m.dbBuilt(built)));
        }
      }
      if (info.sample) {
        card.append(el('span', { class: 'warn' }, m.dbSample));
      }
      const list = el('dl', {}, el('dt', {}, m.dbEntries), el('dd', {}, formatInteger(info.entryCount, lang)));
      if (manifest !== null && !state.fromFile) {
        list.append(el('dt', {}, m.dbSize), el('dd', {}, formatBytes(manifest.bytes, lang)));
      }
      list.append(el('dt', {}, m.dbLoadTime), el('dd', {}, `${formatInteger(Math.round(loadMs), lang)} ms`));
      card.append(list);
      if (!state.fromFile && manifest?.attribution != null) {
        card.append(this.#attribution(manifest.attribution.text, manifest.attribution.url));
      }
      const licence = state.fromFile ? undefined : licenceFiles(info.source);
      if (licence !== undefined) {
        card.append(
          el(
            'span',
            { class: 'db-links' },
            el('a', { href: licence.notice }, m.dbNotice),
            ' · ',
            el('a', { href: licence.licence }, m.dbLicence),
          ),
        );
      }
      if (state.ownError !== null) {
        card.append(el('span', { class: 'err-text', role: 'alert' }, m.dbOwnRejected(state.ownError)));
      }
    }
    // Said only once the service worker has reported a stored copy.
    const offline = this.#offline.value;
    if (offline.stored !== null) {
      card.append(
        offline.online
          ? el('span', { class: 'offline-line', id: 'offline-status' }, icon('check'), m.offlineReady)
          : el('span', { class: 'offline-line warn', id: 'offline-status' }, icon('could-not-check'), m.offlineNow),
      );
    }
    card.append(this.#ownDatabase());
    restoreFocus(card, focusKey);
  }

  // --- updates ------------------------------------------------------------------

  #renderUpdateBar(): void {
    const bar = this.#updateBar;
    const m = t();
    const { appUpdate, dbUpdate } = this.#offline.value;
    const focusKey = focusKeyOf(document.activeElement);
    replaceChildren(bar);
    if (appUpdate) {
      const button = el('button', { type: 'button', class: 'btn primary', id: 'app-update', 'data-focus': 'app-update' }, m.appUpdateApply);
      button.addEventListener('click', () => {
        button.disabled = true;
        this.#onAppUpdate();
      });
      bar.append(el('p', {}, icon('download'), el('span', {}, m.appUpdateText), button));
    }
    if (dbUpdate !== null) {
      const button = el('button', { type: 'button', class: 'btn', id: 'db-update', 'data-focus': 'db-update' }, m.dbUpdateApply);
      button.addEventListener('click', () => {
        this.#onDbUpdate();
      });
      const day = dbUpdate.generatedAt.slice(0, 10);
      bar.append(el('p', {}, icon('database'), el('span', {}, m.dbUpdateText(day, dbUpdate.entries)), button));
    }
    bar.hidden = !appUpdate && dbUpdate === null;
    restoreFocus(bar, focusKey);
  }

  #attribution(text: string, url: string): HTMLElement {
    // The manifest was checked by the worker; a non-https link is shown as text.
    return url.startsWith('https://')
      ? el('a', { class: 'attribution', href: url, target: '_blank', rel: 'noopener noreferrer', referrerpolicy: 'no-referrer' }, text)
      : el('span', { class: 'attribution muted' }, text);
  }

  #ownDatabase(): HTMLElement {
    const m = t();
    const input = el('input', { type: 'file', accept: '.bin', id: 'db-file', class: 'sr', tabindex: -1, 'aria-hidden': 'true' });
    const button = el(
      'button',
      { type: 'button', class: 'linklike', disabled: this.#loadingOwn || this.#db.value.kind === 'loading', 'data-focus': 'db-own' },
      m.dbLoadOwn,
    );
    button.addEventListener('click', () => {
      input.click();
    });
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      input.value = '';
      if (file !== undefined) {
        void this.#loadOwn(file);
      }
    });
    return el('div', { class: 'db-own' }, button, input);
  }

  async #loadOwn(file: File): Promise<void> {
    this.#loadingOwn = true;
    this.#renderDbCard();
    try {
      const loaded = await this.#client.loadDatabase(await file.arrayBuffer());
      this.#db.set({ kind: 'loaded', loaded, fromFile: true, ownError: null });
    } catch (error: unknown) {
      const code = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : 'read-failed';
      const before = this.#db.value;
      this.#db.set(before.kind === 'loaded' ? { ...before, ownError: code } : { kind: 'failed', code });
    } finally {
      this.#loadingOwn = false;
      this.#renderDbCard();
    }
  }
}
