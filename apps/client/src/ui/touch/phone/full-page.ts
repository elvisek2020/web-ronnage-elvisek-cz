/**
 * One tap back to the full screen (docs/modules/client-phone.md „Celá obrazovka“). Android takes it for the world (`turn-sign.ts`); a swipe from the
 * edge, a call or another app ends it, and then the bars of the browser take a third of the page. Shown for a while after that, never on
 * an iPhone: no page fills its screen.
 */
import type { Translate } from '../../../i18n/translator';
import { button } from '../../dom';
import type { ScreenTurner } from './turn-screen';
import './full-page.css';

/** Who does not want it, sees it no longer than this; the switch in the settings stays. */
export const FULL_PAGE_OFFER_MS = 12_000;

export interface FullPageOffer {
  /** The world opened or closed. */
  world(open: boolean): void;
}

export function offerFullPage(
  hud: HTMLElement,
  t: Translate,
  turner: Pick<ScreenTurner, 'turn' | 'able'>,
): FullPageOffer {
  let inWorld = false;
  let wasFull = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const back = button(
    t('ui.phone.full_back'),
    () => {
      hide();
      void turner.turn();
    },
    'button phone-full-back',
  );
  back.setAttribute('data-testid', 'phone-full-back');
  back.setAttribute('data-hud-solid', '');
  const hide = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    back.remove();
  };
  const look = () => {
    const full = Boolean(document.fullscreenElement);
    if (full) {
      wasFull = true;
      hide();
      return;
    }
    // In the background nobody sees it: its time begins with the way back to the page.
    if (!wasFull || !inWorld || !turner.able || document.hidden) return;
    wasFull = false;
    hud.append(back);
    timer = setTimeout(hide, FULL_PAGE_OFFER_MS);
  };
  document.addEventListener('fullscreenchange', look);
  document.addEventListener('visibilitychange', look);
  return {
    world(open) {
      inWorld = open;
      if (open) return look();
      wasFull = false;
      hide();
    },
  };
}
