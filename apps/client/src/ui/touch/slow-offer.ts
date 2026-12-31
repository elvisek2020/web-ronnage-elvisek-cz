/**
 * A lower quality is offered when the picture stays slow at its smallest size (`WorldView.picture.strained`): once per
 * device and quality, never by itself and not during a fight (docs/modules/client-touch.md „Rychlost“).
 */
import { lowerQuality } from '../../settings/quality';
import { button, el } from '../dom';
import { offerLowerQuality } from '../quality-offer/offer';
import type { TouchPart } from './part';
import './slow-offer.css';

export const slowOffer: TouchPart = (ctx) =>
  offerLowerQuality(ctx, {
    due: () =>
      ctx.world?.picture.strained ? lowerQuality(ctx.settings.get().graphics.quality) : null,
    plate(take, leave) {
      const answer = (key: string, run: () => void) =>
        button(ctx.t(key), run, 'button button--small slow-offer__button');
      return el(
        'div',
        {
          // The place of the short notices, with everything that moves it (banners, target frame, windows).
          className: 'hud__panel hud__toast slow-offer',
          attrs: { role: 'status', 'data-hud-solid': '', 'data-testid': 'slow-offer' },
        },
        el('p', { className: 'slow-offer__text', text: ctx.t('ui.touch.slow') }),
        el(
          'div',
          { className: 'slow-offer__buttons' },
          answer('ui.touch.slow_yes', take),
          answer('ui.touch.slow_no', leave),
        ),
      );
    },
  });
