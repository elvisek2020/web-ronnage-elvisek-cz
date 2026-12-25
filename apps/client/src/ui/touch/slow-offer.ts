/**
 * A lower quality is offered when the picture stays slow at its smallest size (`WorldView.picture.strained`): once per
 * device and quality, never by itself and not during a fight (docs/modules/client-touch.md „Rychlost“).
 */
import { DEVICE_STORAGE } from '../../host/tokens';
import { lowerQuality } from '../../settings/quality';
import { QUALITY_PRESETS, type QualityPreset } from '../../settings/settings-schema';
import { button, el } from '../dom';
import type { TouchPart } from './part';
import './slow-offer.css';

/** Of the device, not of the account: the qualities it was offered for, with commas. */
export const SLOW_OFFER_KEY = 'ronnage.slow.v1';
/** How often it looks (ms). */
const LOOK_MS = 1000;

export const slowOffer: TouchPart = (ctx) => {
  let nextLookMs = 0;
  let shown: { readonly plate: HTMLElement; readonly quality: QualityPreset } | null = null;
  const offered = new Set<QualityPreset>();

  const quality = () => ctx.settings.get().graphics.quality;
  const hide = () => {
    shown?.plate.remove();
    shown = null;
  };
  const known = (preset: QualityPreset): boolean => {
    const stored = ctx.use(DEVICE_STORAGE)?.getItem(SLOW_OFFER_KEY)?.split(',') ?? [];
    for (const one of QUALITY_PRESETS) if (stored.includes(one)) offered.add(one);
    return offered.has(preset);
  };
  const show = (preset: QualityPreset, lower: QualityPreset) => {
    offered.add(preset);
    try {
      ctx.use(DEVICE_STORAGE)?.setItem(SLOW_OFFER_KEY, [...offered].join(','));
    } catch {
      // A full or closed storage: then it is once per visit.
    }
    const answer = (key: string, run: () => void) =>
      button(
        ctx.t(key),
        () => {
          hide();
          run();
        },
        'button button--small slow-offer__button',
      );
    const plate = el(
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
        answer('ui.touch.slow_yes', () => {
          const settings = ctx.settings.get();
          ctx.settings.set({ ...settings, graphics: { ...settings.graphics, quality: lower } });
        }),
        answer('ui.touch.slow_no', () => undefined),
      ),
    );
    ctx.hud.element.append(plate);
    shown = { plate, quality: preset };
  };

  return {
    frame(nowMs) {
      if (nowMs < nextLookMs) return;
      nextLookMs = nowMs + LOOK_MS;
      const now = quality();
      const busy = ctx.me.fighting || ctx.me.dead;
      if (shown) {
        // The player chose another one in the settings.
        if (shown.quality !== now) hide();
        // A fight that began meanwhile needs the place and the fingers.
        else if (shown.plate.hidden !== busy) shown.plate.hidden = busy;
        return;
      }
      if (busy || !ctx.ready() || !ctx.world?.picture.strained) return;
      const lower = lowerQuality(now);
      if (lower && !known(now)) show(now, lower);
    },
    dispose: hide,
  };
};
