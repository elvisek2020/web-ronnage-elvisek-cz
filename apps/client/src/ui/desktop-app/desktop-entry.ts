/**
 * The last button of the title menu (ADR 0054), one empty place below the others: „Stáhnout aplikaci“
 * in a browser, „Je nová verze aplikace“ inside the app. Hidden until there is an offer and placed so
 * that its arrival moves nothing (desktop.css).
 */
import type { ClientSystem } from '../../desktop/client-system';
import { DESKTOP_PAGE } from '../../desktop/release';
import type { Translate } from '../../i18n/translator';
import { el } from '../dom';
import { menuItem } from '../menu-item';
import { icon } from '../icons';
import type { DesktopOffer } from './desktop-model';
import './desktop.css';

export interface DesktopEntry {
  readonly element: HTMLElement;
  /** Under the menu: the answer to `/#download` when there is no panel to open. */
  readonly note: HTMLElement;
  /** The button or the link, for the arrow keys of the menu; null while there is no offer. */
  control(): HTMLElement | null;
  set(offer: DesktopOffer | null): void;
  setNote(i18nKey: string | null): void;
}

function linkIcon(): SVGSVGElement {
  return icon('download', 'icon desktop-link__icon');
}

/** A new window is what the app hands over to the system browser (desktop/src/guard.js). */
function updateLink(t: Translate, version: string): HTMLAnchorElement {
  const link = el('a', {
    className: 'desktop-link',
    text: t('ui.desktop.update', { version }),
    attrs: {
      href: DESKTOP_PAGE,
      target: '_blank',
      rel: 'noopener',
      title: t('ui.desktop.update_hint'),
    },
  });
  link.prepend(linkIcon());
  return link;
}

function downloadButton(t: Translate, open: () => void): HTMLButtonElement {
  const button = el('button', {
    className: 'desktop-link',
    text: t('ui.desktop.button'),
    attrs: { type: 'button' },
  });
  button.prepend(linkIcon());
  button.addEventListener('click', () => {
    button.focus(); // Safari does not focus a clicked button; the panel returns the focus here
    open();
  });
  return button;
}

const control = (offer: DesktopOffer, t: Translate, open: () => void): HTMLElement =>
  offer.kind === 'update' ? updateLink(t, offer.version) : downloadButton(t, open);

/** The same control as a button of the title menu. */
function menuControl(offer: DesktopOffer, t: Translate, open: () => void): HTMLElement {
  if (offer.kind !== 'update') return menuItem(t('ui.desktop.button'), 'download', open);
  const link = updateLink(t, offer.version);
  link.className = 'menu-item';
  link.replaceChildren(
    icon('download', 'icon menu-item__icon'),
    el('span', {
      className: 'menu-item__label',
      text: t('ui.desktop.update', { version: offer.version }),
    }),
  );
  return link;
}

export function createDesktopEntry(t: Translate, open: () => void): DesktopEntry {
  const place = el('div', { className: 'title__desktop-place' });
  const element = el('div', { className: 'title__desktop' }, place);
  element.hidden = true;
  const note = el('p', { className: 'title__notice', attrs: { role: 'status' } });
  note.hidden = true;
  let shown: string | null = null;
  return {
    element,
    note,
    setNote(i18nKey) {
      note.hidden = i18nKey === null;
      note.textContent = i18nKey === null ? '' : t(i18nKey);
    },
    control: () => place.querySelector<HTMLElement>('.menu-item'),
    set(offer) {
      const next = offer && (offer.kind === 'update' ? offer.version : offer.kind);
      if (next === shown) return; // a refresh must not take the focus away
      shown = next;
      element.hidden = offer === null;
      place.replaceChildren(...(offer ? [menuControl(offer, t, open)] : []));
    },
  };
}

export interface AboutDesktopOptions {
  t: Translate;
  client: ClientSystem;
  offer: DesktopOffer | null;
  open: () => void;
}

/** The line in „O hře“: version of the app inside it, the offer in a browser, else nothing. */
export function createDesktopLine(options: AboutDesktopOptions): HTMLElement | null {
  const { t, client, offer } = options;
  if (client.kind !== 'shell' && !offer) return null;
  const text =
    client.kind === 'shell'
      ? t('ui.desktop.about_version', { version: client.version })
      : t('ui.desktop.about');
  return el(
    'p',
    { className: 'about__desktop' },
    el('span', { text }),
    offer ? control(offer, t, options.open) : null,
  );
}
