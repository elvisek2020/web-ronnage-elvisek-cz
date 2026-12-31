/**
 * "O hře" panel (M4.4 §3.7, new layout in M4.8.1): title, a two-paragraph story,
 * the authors (one "Role: names" line per role) with the contact to the owner, the asset credits sentence, the centred client
 * version and a centred closing dedication. ADR 0054: the desktop app has a line below the version.
 *
 * The per-pack list and the link to `/CREDITS.md` are gone from the panel; the file itself is still
 * shipped (the OFL fonts require it), it is just not linked from here.
 */
import type { Translate } from '../i18n/translator';
import { button, el, type Screen } from './dom';
import { fixedShellPanel } from './shell-panel';

/** Story paragraphs, in order. */
export const ABOUT_STORY_KEYS = ['ui.about.story_1', 'ui.about.story_2'] as const;

/** Roles under "Autoři", in display order; each key holds the whole "Role: names" line. */
export const ABOUT_AUTHOR_ROLES = [
  'game',
  'characters',
  'creatures',
  'buildings',
  'textures',
  'music',
  'sounds',
  'voices',
  'fonts',
] as const;

/** Where to reach the owner of the game (his wish); opened in a new window, in the app in the browser. */
export const ABOUT_CONTACTS = [
  { labelKey: 'ui.about.contact_linkedin', url: 'https://www.linkedin.com/in/kralzdenek/' },
  { labelKey: 'ui.about.contact_github', url: 'https://github.com/elvisek2020' },
] as const;

export type AboutAuthorRole = (typeof ABOUT_AUTHOR_ROLES)[number];

/** i18n key of one author line. */
export function aboutAuthorKey(role: AboutAuthorRole): string {
  return `ui.about.authors.${role}`;
}

/** Every i18n key the panel renders (for the catalog test). */
export const ABOUT_I18N_KEYS: readonly string[] = [
  'ui.about.title',
  ...ABOUT_STORY_KEYS,
  'ui.about.credits_title',
  ...ABOUT_AUTHOR_ROLES.map(aboutAuthorKey),
  'ui.about.contact',
  ...ABOUT_CONTACTS.map(({ labelKey }) => labelKey),
  'ui.credits.title',
  'ui.credits.intro',
  'ui.about.version',
  'ui.about.ps',
  'ui.about.close',
];

/** Translated texts of the panel, in display order (pure, no DOM). */
export interface AboutPanelModel {
  title: string;
  story: string[];
  authorsTitle: string;
  authors: string[];
  contact: string;
  contacts: { label: string; url: string }[];
  creditsTitle: string;
  creditsIntro: string;
  version: string;
  ps: string;
  close: string;
}

export function aboutPanelModel(t: Translate, version: string): AboutPanelModel {
  return {
    title: t('ui.about.title'),
    story: ABOUT_STORY_KEYS.map((key) => t(key)),
    authorsTitle: t('ui.about.credits_title'),
    authors: ABOUT_AUTHOR_ROLES.map((role) => t(aboutAuthorKey(role))),
    contact: t('ui.about.contact'),
    contacts: ABOUT_CONTACTS.map(({ labelKey, url }) => ({ label: t(labelKey), url })),
    creditsTitle: t('ui.credits.title'),
    creditsIntro: t('ui.credits.intro'),
    version: t('ui.about.version', { version }),
    ps: t('ui.about.ps'),
    close: t('ui.about.close'),
  };
}

export interface AboutPanelOptions {
  t: Translate;
  /** Client build version (`__APP_VERSION__`). */
  version: string;
  /** ADR 0054: line about the desktop app (`createDesktopLine`), below the version. */
  desktopLine?: HTMLElement | null;
  /** The word about a larger screen and its link, only on a phone (`phoneAdvice`). */
  phoneAdvice?: HTMLElement | null;
  close: () => void;
}

export function createAboutPanel(options: AboutPanelOptions): Screen {
  const model = aboutPanelModel(options.t, options.version);
  const close = button(model.close, options.close, 'button button--primary');
  // M4.8.1: the title takes the initial focus (programmatic only, tabindex -1); Tab reaches the
  // links and the close button, Esc closes.
  const title = el('h2', {
    className: 'shell-panel__title about__title',
    text: model.title,
    attrs: { tabindex: '-1', 'data-autofocus': '' },
  });
  const body = el(
    'div',
    {},
    ...model.story.map((text) => el('p', { className: 'about__text', text })),
    options.phoneAdvice,
    el('h3', { className: 'shell-panel__heading', text: model.authorsTitle }),
    el(
      'ul',
      { className: 'about__authors' },
      ...model.authors.map((text) => el('li', { className: 'about__author', text })),
    ),
    el(
      'p',
      { className: 'about__contact' },
      el('span', { text: model.contact }),
      ...model.contacts.map(({ label, url }) =>
        el('a', {
          text: label,
          attrs: { href: url, target: '_blank', rel: 'noopener noreferrer', tabindex: '0' },
        }),
      ),
    ),
    el('h3', { className: 'shell-panel__heading', text: model.creditsTitle }),
    el('p', { className: 'about__text', text: model.creditsIntro }),
    el('p', { className: 'shell-panel__muted about__version', text: model.version }),
    options.desktopLine,
    el('p', { className: 'about__ps', text: model.ps }),
  );
  const actions = el('div', { className: 'shell-panel__actions' }, close);
  return { element: fixedShellPanel('about', body, title, body, actions) };
}
