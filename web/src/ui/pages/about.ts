// About & limitations: what XeshQalqon can and cannot tell, what it does
// with your data (nothing leaves the browser), a short threat model, the
// data sources with their licences, and the source code link.

import { el, replaceChildren } from '../dom';
import { t } from '../i18n/i18n';
import { icon } from '../icons';
import { AUTHOR_GITHUB, AUTHOR_NAME, REPO_URL } from '../site';
import { bulletList, card, pageShell } from './common';

const EMBER = 'https://github.com/FutureComputing4AI/EMBER2024';

function external(href: string, text: string, title?: string): HTMLAnchorElement {
  return el(
    'a',
    { href, target: '_blank', rel: 'noopener noreferrer', referrerpolicy: 'no-referrer', title },
    text,
    icon('external', 'ext'),
  );
}

export class AboutPage {
  mount(container: HTMLElement): void {
    const m = t();
    replaceChildren(
      container,
      pageShell(
        'about',
        m.aboutTitle,
        m.aboutIntro,
        // Limitations come first: they decide how far a result can be trusted.
        card('limits', m.limitsTitle, bulletList(m.limitsList)),
        card('privacy', m.privacyTitle, bulletList(m.privacyList)),
        card(
          'threat',
          m.threatTitle,
          el(
            'div',
            { class: 'split' },
            el('div', {}, el('h3', {}, icon('check'), m.threatProtectsTitle), bulletList(m.threatProtects)),
            el('div', {}, el('h3', {}, icon('could-not-check'), m.threatLimitsTitle), bulletList(m.threatLimits)),
          ),
        ),
        card(
          'data',
          m.dataTitle,
          el('p', {}, m.dataEmber, ' ', external(EMBER, m.dataEmberLink)),
          el('p', {}, m.dataBazaar),
          el('p', {}, m.dataCode),
        ),
        card('source', m.sourceTitle, el('p', {}, m.sourceText), el('p', {}, external(REPO_URL, 'github.com/gulomov4017-oss/xesh-qalqon'))),
        card(
          'author',
          m.authorTitle,
          el(
            'p',
            {},
            `${m.authorText} `,
            el('strong', { class: 'author-name' }, AUTHOR_NAME),
            ' · ',
            external(AUTHOR_GITHUB, 'GitHub', m.authorGithubTitle),
          ),
        ),
      ),
    );
  }

  unmount(): void {
    // Static page: nothing to stop.
  }
}
