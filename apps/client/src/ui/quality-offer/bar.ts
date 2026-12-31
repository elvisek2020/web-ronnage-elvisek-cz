/**
 * The offer on a computer with a mouse (docs/modules/client-shell.md „Když počítač nestíhá“): one sentence, one button and a small ×, in the place
 * of the short notices. It takes no key and no focus.
 */
import type { WorldContext } from '../../host/context';
import { isTouchMode } from '../../input/touch-mode';
import { offeredQuality } from '../../settings/quality';
import { button, el } from '../dom';
import { icon } from '../icons';
import { offerLowerQuality } from './offer';
import './bar.css';

export function qualityBar(ctx: WorldContext): { frame(nowMs: number): void; dispose(): void } {
  const { hud, settings, t, world } = ctx;
  return offerLowerQuality(ctx, {
    due() {
      // Fingers have an offer of their own. One that already stands here stays: the first tap of a notebook with a touch screen may be on its button.
      if (isTouchMode()) return null;
      const rate = world?.picture.slowRate ?? null;
      // What would cover it hides it by itself (bar.css); it also does not begin there.
      const covered = ctx.windows.largeOpen || hud.element.hasAttribute('data-quest-moment');
      if (rate === null || covered) return null;
      return offeredQuality(settings.get().graphics, rate, window.devicePixelRatio);
    },
    plate(take, leave) {
      const close = button('', leave, 'quality-offer__close');
      close.append(icon('close'));
      const label = t('ui.quality_offer.close');
      close.setAttribute('aria-label', label);
      close.title = label;
      return el(
        'div',
        {
          className: 'hud__panel hud__toast quality-offer',
          attrs: { role: 'status', 'data-hud-solid': '', 'data-testid': 'quality-offer' },
        },
        el('p', { className: 'quality-offer__text', text: t('ui.quality_offer.text') }),
        button(t('ui.quality_offer.take'), take, 'button button--small quality-offer__take'),
        close,
      );
    },
    taken: (quality) =>
      ctx.notice('ui.quality_offer.taken', { quality: t(`ui.settings.quality_${quality}`) }),
  });
}
