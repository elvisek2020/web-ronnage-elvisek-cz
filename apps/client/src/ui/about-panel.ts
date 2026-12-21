/**
 * "O hře" panel (M4.4 §3.7): a short description, credits and the client version. M4.3 adds the
 * asset credits (§7.10): one line per pack of the baked render catalog (title, author, licence)
 * and a link to the generated `/CREDITS.md` with every shipped file.
 */
import type { Translate } from '../i18n/translator';
import { renderCatalog, type RenderPackCredit } from '../render/assets/catalog';
import { button, el, type Screen } from './dom';

export interface AboutPanelOptions {
  t: Translate;
  /** Client build version (`__APP_VERSION__`). */
  version: string;
  close: () => void;
  /** Asset packs to credit; defaults to the baked render catalog (none without it). */
  packs?: readonly RenderPackCredit[];
}

/** Params of `ui.credits.line` per pack, sorted by title (stable, locale-aware). */
export function creditLineParams(
  packs: readonly RenderPackCredit[],
): Array<{ title: string; author: string; license: string }> {
  return [...packs]
    .sort((a, b) => a.title.localeCompare(b.title, 'cs') || a.id.localeCompare(b.id))
    .map((pack) => ({ title: pack.title, author: pack.author, license: pack.license }));
}

/** URL of the generated credits file under the site base. */
export function creditsFileUrl(base: string | undefined): string {
  const root = typeof base === 'string' && base.length > 0 ? base : '/';
  return `${root.endsWith('/') ? root : `${root}/`}CREDITS.md`;
}

export function createAboutPanel(options: AboutPanelOptions): Screen {
  const { t } = options;
  const close = button(t('ui.about.close'), options.close, 'button button--primary');
  close.setAttribute('data-autofocus', '');
  const packs = options.packs ?? renderCatalog()?.packs ?? [];
  const lines = creditLineParams(packs);
  const credits =
    lines.length > 0
      ? el(
          'div',
          { className: 'about__credits' },
          el('h3', { className: 'shell-panel__heading', text: t('ui.credits.title') }),
          el('p', { className: 'about__text', text: t('ui.credits.intro') }),
          el(
            'ul',
            { className: 'about__packs' },
            ...lines.map((line) =>
              el('li', { className: 'about__pack', text: t('ui.credits.line', line) }),
            ),
          ),
          el(
            'p',
            { className: 'shell-panel__muted' },
            el('a', {
              className: 'about__link',
              text: t('ui.credits.file_hint'),
              attrs: {
                href: creditsFileUrl(import.meta.env.BASE_URL),
                target: '_blank',
                rel: 'noopener',
              },
            }),
          ),
        )
      : null;
  const element = el(
    'section',
    { className: 'shell-panel about' },
    el('h2', { className: 'shell-panel__title', text: t('ui.about.title') }),
    el('p', { className: 'about__text', text: t('ui.about.text') }),
    el('h3', { className: 'shell-panel__heading', text: t('ui.about.credits_title') }),
    el('p', { className: 'about__text', text: t('ui.about.credits_text') }),
    credits,
    el('p', {
      className: 'shell-panel__muted',
      text: t('ui.about.version', { version: options.version }),
    }),
    el('div', { className: 'shell-panel__actions' }, close),
  );
  return { element };
}
