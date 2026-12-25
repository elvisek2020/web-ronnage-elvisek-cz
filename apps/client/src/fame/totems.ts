/**
 * The totems of the hall of fame (ADR 0065, docs/modules/client-fame.md) as the client knows them: carved posts of
 * the map (`fame_totem`, tools/map-gen/src/totems.ts), no entity and no message. Whoever stands at one reads the
 * public list, so the server is not asked who stands where. Pure.
 */
import type { MapProp } from '@ronnage/content-schema';

export interface FameTotem {
  /** Order in the map, and in the pick ids (`PICK_IDS.totem`). */
  readonly index: number;
  readonly x: number;
  readonly z: number;
}

export function totemsOf(props: readonly MapProp[]): FameTotem[] {
  return props
    .filter(({ model }) => model === 'fame_totem')
    .map(({ x, z }, index) => ({ index, x, z }));
}

/** The nearest totem within `radiusM`, null = none. */
export function nearestTotem(
  totems: readonly FameTotem[],
  at: { readonly x: number; readonly z: number },
  radiusM: number,
): FameTotem | null {
  let best: FameTotem | null = null;
  let bestM = radiusM;
  for (const totem of totems) {
    const metres = Math.hypot(totem.x - at.x, totem.z - at.z);
    if (metres > bestM) continue;
    best = totem;
    bestM = metres;
  }
  return best;
}
