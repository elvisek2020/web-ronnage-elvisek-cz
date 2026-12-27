/**
 * P3 (docs/milestones/T2.md §7.4): what the client draws of the shoals and no other guide has, for `__SHOAL_GUIDE__`: the lamps anybody may light, and where the
 * creatures stand that come with the tide. Pure, type-only imports: vite.config.ts imports it by path.
 */
import type { SpawnPhase, Vec2, ZoneLamps } from '@ronnage/content-schema';

export interface TidalMob {
  readonly mob: string;
  readonly at: Vec2;
  readonly phase: SpawnPhase;
}
export interface ShoalGuideZone {
  readonly lamps: readonly ZoneLamps[];
  readonly tidal: readonly TidalMob[];
}
export type ShoalGuide = Readonly<Record<string, ShoalGuideZone>>;

interface Spawn {
  readonly mob: string;
  readonly center?: Vec2 | undefined;
  readonly phase?: SpawnPhase | undefined;
}

/** By zone id; only the zones that have something of it. */
export const shoalGuideOf = ({
  zones = {},
}: {
  readonly zones?:
    | Readonly<
        Record<
          string,
          { readonly lamps?: readonly ZoneLamps[] | undefined; readonly spawns?: readonly Spawn[] }
        >
      >
    | undefined;
}): ShoalGuide =>
  Object.fromEntries(
    Object.entries(zones).flatMap(([id, { lamps = [], spawns = [] }]) => {
      const tidal = spawns.flatMap(({ center, mob, phase }) =>
        center && phase ? [{ mob, at: center, phase }] : [],
      );
      return lamps.length + tidal.length > 0 ? [[id, { lamps, tidal }]] : [];
    }),
  );
