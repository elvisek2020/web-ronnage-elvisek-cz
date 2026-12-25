/**
 * „Novinky“ (docs/modules/client-shell.md): what each release brought, from the title screen beside the
 * version. One release is open at most, the newest at first (native `details`: keys and readers work).
 */
import type { Translate } from '../i18n/translator';
import type { NewsRelease } from '../news/news-model';
import { button, el, type Screen } from './dom';
import { fixedShellPanel } from './shell-panel';

export interface NewsPanelOptions {
  t: Translate;
  releases: readonly NewsRelease[];
  close: () => void;
}

export function createNewsPanel({ t, releases, close }: NewsPanelOptions): Screen {
  const list = el('div', { className: 'news__list' });
  const blocks = releases.map((release, index) => {
    const head = el(
      'summary',
      { className: 'news__head' },
      el('b', { className: 'news__name', text: release.title }),
      el('span', {
        className: 'news__meta',
        text: `${release.date} · ${t('ui.news.version', { version: release.version })}`,
      }),
    );
    const block = el(
      'details',
      { className: 'news__release', attrs: { 'data-version': release.version } },
      head,
      el('ul', { className: 'news__lines' }, ...release.lines.map((text) => el('li', { text }))),
    );
    block.open = index === 0;
    // Mouse, touch, Enter and Space all come as a click.
    head.addEventListener('click', (event) => {
      event.preventDefault();
      const open = !block.open;
      const top = block.offsetTop;
      for (const other of blocks) other.open = open && other === block;
      // A long release folded above must not carry this one away from under the finger.
      list.scrollTop += block.offsetTop - top;
      if (open) block.scrollIntoView({ block: 'nearest' });
      // „nearest“ leaves a release taller than the list where it is, even with its header cut by the edge.
      head.scrollIntoView({ block: 'nearest' });
    });
    return block;
  });
  list.append(...blocks);
  const element = fixedShellPanel(
    'news',
    list,
    // The title takes the focus (as „O hře“).
    el('h2', {
      className: 'shell-panel__title news__title',
      text: t('ui.news.title'),
      attrs: { tabindex: '-1', 'data-autofocus': '' },
    }),
    list,
    el(
      'div',
      { className: 'shell-panel__actions' },
      button(t('ui.news.close'), close, 'button button--primary'),
    ),
  );
  return { element };
}
