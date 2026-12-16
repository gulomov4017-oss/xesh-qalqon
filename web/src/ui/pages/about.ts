// About & limitations: what XeshQalqon can and cannot tell, what it does
// with your data (nothing leaves the browser), a short threat model, the
// data sources with their licences, and the source code link.

import { el, replaceChildren } from '../dom';
import { t } from '../i18n/i18n';
import { icon } from '../icons';
import { bulletList, card, pageShell } from './common';

const REPO = 'https://github.com/gulomov4017-oss/xesh-qalqon';
const EMBER = 'https://github.com/FutureComputing4AI/EMBER2024';

function external(href: string, text: string): HTMLAnchorElement {
  return el('a', { href, target: '_blank', rel: 'noopener noreferrer', referrerpolicy: 'no-referrer' }, text, icon('external', 'ext'));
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
        card('source', m.sourceTitle, el('p', {}, m.sourceText), el('p', {}, external(REPO, 'github.com/gulomov4017-oss/xesh-qalqon'))),
      ),
    );
  }

  unmount(): void {
    // Static page: nothing to stop.
  }
}
