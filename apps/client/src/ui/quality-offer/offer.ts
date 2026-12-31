/**
 * A lower quality is offered once per device and quality, never by itself taken and not during a fight. When it is due and what it looks like is said by
 * whoever offers it: `ui/touch/slow-offer.ts` for fingers, `ui/quality-offer/bar.ts` for a computer.
 */
import type { WorldContext } from '../../host/context';
import { DEVICE_STORAGE } from '../../host/tokens';
import type { QualityPreset } from '../../settings/settings-schema';
import {
  answeredQualities,
  answerQualities,
  takeOfferedQuality,
} from '../../settings/quality-answers';

/** How often it looks (ms). */
const LOOK_MS = 1000;

export interface OfferLook {
  /** The quality to offer now, null = none. */
  due(): QualityPreset | null;
  /** Its panel in the HUD; `take` and `leave` = the two answers. */
  plate(take: () => void, leave: () => void): HTMLElement;
  /** Once it was taken. */
  taken?(quality: QualityPreset): void;
}

export function offerLowerQuality(
  ctx: WorldContext,
  look: OfferLook,
): { frame(nowMs: number): void; dispose(): void } {
  let nextLookMs = 0;
  let shown: { readonly plate: HTMLElement; readonly quality: QualityPreset } | null = null;
  /** For a storage that keeps nothing. */
  const offered = new Set<QualityPreset>();

  const hide = () => {
    shown?.plate.remove();
    shown = null;
  };
  const show = (quality: QualityPreset, lower: QualityPreset) => {
    offered.add(quality);
    answerQualities(ctx.use(DEVICE_STORAGE), offered);
    const plate = look.plate(() => {
      hide();
      takeOfferedQuality(ctx.settings, lower);
      look.taken?.(lower);
    }, hide);
    ctx.hud.element.append(plate);
    shown = { plate, quality };
  };

  return {
    frame(nowMs) {
      if (nowMs < nextLookMs) return;
      nextLookMs = nowMs + LOOK_MS;
      const { quality } = ctx.settings.get().graphics;
      const busy = ctx.me.fighting || ctx.me.dead;
      if (shown) {
        // The player chose another one in the settings.
        if (shown.quality !== quality) hide();
        // A fight that began meanwhile needs the place and the fingers.
        else if (shown.plate.hidden !== busy) shown.plate.hidden = busy;
        return;
      }
      if (busy || !ctx.ready()) return;
      const lower = look.due();
      if (!lower || offered.has(quality)) return;
      if (!answeredQualities(ctx.use(DEVICE_STORAGE)).has(quality)) show(quality, lower);
    },
    dispose: hide,
  };
}
