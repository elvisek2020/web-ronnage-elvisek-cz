/**
 * „Novinky“ (docs/modules/client-shell.md): what each release brought, from the title screen beside the
 * version. The newest release is open, the older ones unfold (native `details`: keys and readers work).
 */
import type { Translate } from '../i18n/translator';
import type { NewsRelease } from '../news/news-model';
import { button, el, type Screen } from './dom';

export interface NewsPanelOptions {
  t: Translate;
  releases: readonly NewsRelease[];
  close: () => void;
}

export function createNewsPanel({ t, releases, close }: NewsPanelOptions): Screen {
  const element = el(
    'section',
    { className: 'shell-panel news' },
    // The title takes the focus, else a long list would open scrolled to its end (as „O hře“).
    el('h2', {
      className: 'shell-panel__title news__title',
      text: t('ui.news.title'),
      attrs: { tabindex: '-1', 'data-autofocus': '' },
    }),
    ...releases.map((release, index) => {
      const block = el(
        'details',
        { className: 'news__release', attrs: { 'data-version': release.version } },
        el(
          'summary',
          { className: 'news__head' },
          el('b', { className: 'news__name', text: release.title }),
          el('span', {
            className: 'news__meta',
            text: `${release.date} · ${t('ui.news.version', { version: release.version })}`,
          }),
        ),
        el('ul', { className: 'news__lines' }, ...release.lines.map((text) => el('li', { text }))),
      );
      block.open = index === 0;
      return block;
    }),
    el(
      'div',
      { className: 'shell-panel__actions' },
      button(t('ui.news.close'), close, 'button button--primary'),
    ),
  );
  return { element };
}
