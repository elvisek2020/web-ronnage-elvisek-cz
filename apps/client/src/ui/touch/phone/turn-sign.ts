/**
 * The world is played on its side on a phone and on a tablet (docs/modules/client-phone.md „Na výšku“): over an upright page lies a sign that says
 * so and takes every touch. The game goes on under it. The screens before the world stay usable upright.
 */
import { isTablet } from '../../../desktop/client-system';
import { isPhoneMode } from '../../../input/phone-mode';
import { worldStick } from '../../../input/touch-stick';
import { button, el } from '../../dom';
import type { TouchPage } from '../page';
import { offerFullPage } from './full-page';
import { createScreenTurner } from './turn-screen';
import './turn-sign.css';

export interface PageShape {
  /** `screen.orientation.type`; null = the browser does not say. */
  readonly orientation: string | null;
  /** `innerWidth`. Never the height: the keyboard takes half of it, and an upright page would look flat. */
  readonly width: number;
  /** An iPhone gives the size of the upright screen always, Android the one of now. */
  readonly screen: { readonly width: number; readonly height: number };
}

/**
 * Upright: the page is as wide as the short side of the screen, and the browser does not say otherwise. Both, because Safari may tell
 * the old orientation for a while, and half of a divided screen that lies on its side is narrow as well.
 */
export function isUpright({ orientation, width, screen }: PageShape): boolean {
  if (orientation?.startsWith('landscape')) return false;
  return width < (screen.width + screen.height) / 2;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const svg = (tag: string, attrs: Record<string, string>, ...children: Node[]): SVGElement => {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
  node.append(...children);
  return node;
};

/** Where the phone should lie, dashed, and the phone that turns into it. */
const drawing = (): SVGElement =>
  svg(
    'svg',
    { viewBox: '0 0 120 120', class: 'turn-sign__picture', 'aria-hidden': 'true' },
    svg('rect', {
      class: 'turn-sign__goal',
      x: '12',
      y: '36',
      width: '96',
      height: '48',
      rx: '9',
    }),
    svg(
      'g',
      { class: 'turn-sign__phone' },
      svg('rect', { x: '36', y: '12', width: '48', height: '96', rx: '9' }),
      svg('path', { d: 'M54 100h12' }),
    ),
    svg('path', {
      class: 'turn-sign__arrow',
      d: 'M90 14a34 34 0 0 1 17 15M108.5 19.5l-1.5 9.5-9.5-1.5',
    }),
  );

/** Once per page. */
export function bindTurnSign({ hud, t }: TouchPage): void {
  const phone = isPhoneMode();
  // A notebook with a touch screen that folds is held as its owner likes.
  if (!phone && !isTablet(navigator)) return;
  const words = phone ? 'ui.phone' : 'ui.touch';
  const turner = createScreenTurner(window);

  const locked = el('p', { className: 'turn-sign__locked', text: t(`${words}.turn_locked`) });
  const turnButton = button(
    t('ui.phone.turn_button'),
    () => {
      void turner.turn().then((turned) => {
        // Refused after a tap: it would be refused again.
        if (!turned) offerTurn(false);
      });
    },
    'button button--primary turn-sign__button',
  );
  const offerTurn = (offered: boolean) => {
    turnButton.hidden = !offered;
    locked.hidden = offered;
  };
  offerTurn(turner.able);
  const sign = el(
    'div',
    { className: 'turn-sign', attrs: { role: 'alert', 'data-testid': 'turn-sign' } },
    drawing(),
    el('p', { className: 'turn-sign__title', text: t(`${words}.turn`) }),
    el('p', { className: 'turn-sign__text', text: t(`${words}.turn_text`) }),
    turnButton,
    locked,
  );

  const fullPage = phone ? offerFullPage(hud, t, turner) : null;
  let inWorld = false;
  const arrange = () => {
    const shown =
      inWorld &&
      isUpright({
        orientation: window.screen.orientation?.type ?? null,
        width: window.innerWidth,
        screen: window.screen,
      });
    if (shown === sign.isConnected) return;
    if (!shown) {
      sign.remove();
      return;
    }
    // The thumb that turned the phone may still hold the stick.
    worldStick.release();
    hud.append(sign);
  };
  const look = () => {
    const now = hud.querySelector('.hud__screen > .screen--world') !== null;
    if (now !== inWorld) {
      inWorld = now;
      // The tap that entered the world is a moment ago; without one the button of the sign remains.
      if (now) {
        offerTurn(turner.able);
        // It takes the full screen where it can: a phone needs every line of it, a tablet asks with the button.
        if (phone) void turner.turn().then(() => offerTurn(turner.able));
      } else turner.release();
      fullPage?.world(now);
    }
    arrange();
  };

  const slot = hud.querySelector('.hud__screen');
  if (slot) new MutationObserver(look).observe(slot, { childList: true });
  window.addEventListener('resize', arrange);
  window.screen.orientation?.addEventListener?.('change', arrange);
  look();
}
