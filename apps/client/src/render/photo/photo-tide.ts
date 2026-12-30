/**
 * P1 (docs/milestones/T1.md §7.4): the shoals of photo mode. No feature runs there, so the sea gets its hour from the address: `tide`, `rising`, `wave`.
 * What draws is the layer of the game.
 */
import { tideAt, type TideNow } from '@ronnage/shared';
import { bakedTideGuide, TideWorld, type TideSource } from '../../tide/tide-now';
import { TideLayer } from '../tide';
import type { LayerContext } from '../world-layer';

export interface PhotoTide {
  /** 0 = low water … 1 = high water. */
  share: number;
  /** Where the light on the chain is, 0 = the stone, 1 = the beach; null = dark. */
  readonly wave: number | null;
  /** The current runs home, else out. */
  readonly rising: boolean;
}

/** Null for a content without a tide. The sea stands where `tide` says at every moment, so a tool may let it fall. */
export function photoTide(tide: PhotoTide, zoneId: string, ctx: LayerContext): TideLayer | null {
  const guide = bakedTideGuide();
  if (!guide) return null;
  const world = new TideWorld(guide, () => 0);
  world.enter(zoneId);
  if (!world.zone) return null;
  const clock = world.zone;
  const [low, high] = clock.sea_m;
  const still = tideAt(clock, 0);
  const nowOf = ({ rising, share, wave }: PhotoTide): TideNow => {
    const runs = low + (high - low) * share >= clock.current_from_m;
    return {
      ...still,
      phase: share === 0 ? 'ebb' : share === 1 ? 'flood' : rising ? 'rising' : 'falling',
      share,
      flow: !runs ? 0 : rising || share === 1 ? 1 : -1,
      warning: wave !== null,
    };
  };
  let now = nowOf(tide);
  let share = tide.share;
  const source: TideSource = {
    zone: world.zone,
    rules: world.rules,
    gullies: world.gullies,
    get ground() {
      return world.ground;
    },
    now: () => {
      if (tide.share !== share) {
        share = tide.share;
        now = nowOf(tide);
      }
      return now;
    },
    warningMs: world.zone.warning_s * 1000,
    levelAt: (x, z) => world.ground && low + (high - low) * tide.share * world.ground.riseAt(x, z),
    wadeStepAt: () => null,
  };
  return new TideLayer(ctx, {
    tide: source,
    setScene: (scene) => world.setScene(scene),
    light: () => ({ wave: tide.wave, pull: 0 }),
  });
}
