/**
 * P2 to P5 (docs/milestones/T2.md §7.4) in the photo mode: what the shoals show only to somebody who plays: the cabin in the sand, the stone and its water, the lamps, the
 * lights over the sea. The layers are those of the game; this file only says how things stand (parameters: `photo-params.ts`).
 */
import type { EncounterGuide } from '@ronnage/content-schema';
import { bakedEncounterGuide } from '../../encounters/encounter-guide';
import { fightKindOf } from '../../encounters/fight-kind';
import { bakedShoalGuide, shoalZoneOf } from '../../shoals/shoal-guide';
import { bakedTideGuide } from '../../tide/tide-now';
import { EncounterStage } from '../encounters';
import { LampPosts } from '../lamps';
import { SeaLights } from '../lights';
import type { LayerContext, LayerFrame, WorldLayer } from '../world-layer';

export const PHOTO_WORDS = ['calls', 'fight', 'over', 'said'] as const;
export interface PhotoShoals {
  /** Until Pan domácí strikes (s); 4 = one has just knocked; Infinity = nobody has. Null = no cabin. */
  readonly cabinS: number | null;
  readonly word: (typeof PHOTO_WORDS)[number] | null;
  /** 0 = the first phase, 1 = the last one. */
  readonly heat: number;
  /** So many lamps of a group burn, and how much of their time is left (0–1). */
  readonly lamps: number | null;
  readonly left: number;
  /** So many of the nine lights hang there. */
  readonly lights: number;
  /** Pan domácí walks far away. */
  readonly far: boolean;
}

const HEALTH = [1, 0.12] as const;

export function photoShoals(
  shoals: PhotoShoals,
  zoneId: string,
  ctx: LayerContext,
): { update(frame: LayerFrame): void } {
  const layers: WorldLayer[] = [];
  const guide = bakedEncounterGuide();
  const { cabinS, far, heat, lamps, left, lights, word } = shoals;
  const zone = shoalZoneOf(bakedShoalGuide(), zoneId);
  const kinds: ('cabin' | 'stone')[] = [
    ...(cabinS === null ? [] : (['cabin'] as const)),
    ...(word === null ? [] : (['stone'] as const)),
  ];
  for (const kind of kinds) {
    const index = guide.findIndex((one: EncounterGuide) => fightKindOf(one) === kind);
    const own = guide[index];
    if (!own) continue;
    const fights = kind === 'cabin' ? cabinS !== Infinity : word === 'fight';
    const stage = new EncounterStage(ctx, {
      ...{ label: () => '', atHand: () => null, fighters: () => [], guardian: () => null },
      own: () =>
        fights
          ? {
              fightInMs: kind === 'cabin' ? cabinS! * 1000 : 0,
              health: HEALTH[0] + (HEALTH[1] - HEALTH[0]) * heat,
            }
          : null,
      calm: false,
    });
    stage.setEncounters([{ guide: own, index }]);
    const calls = kind === 'cabin' || word === 'calls';
    stage.setBowl(own.id, fights ? 'empty' : calls ? 'calling' : 'quiet', true);
    if (fights) stage.setArena(own.id, heat);
    if (word === 'said' && kind === 'stone') stage.release(own.id);
    layers.push(stage);
  }
  if (lamps !== null && zone) {
    const posts = new LampPosts(ctx, {
      ...{ label: '', nameOf: () => '', atHand: () => null, busy: () => false, calm: false },
      leftMs: (id, point) =>
        point < lamps ? left * 1000 * (zone.lamps.find((one) => one.id === id)?.burn_s ?? 0) : 0,
    });
    posts.setLamps(zone.lamps);
    layers.push(posts);
  }
  if (lights > 0 || far) {
    const sea = new SeaLights(ctx);
    const all = bakedTideGuide()?.zones[zoneId]?.lights ?? [];
    sea.setString(all.slice(0, lights).map(({ at, id }) => ({ id, ...at })));
    if (far) sea.setFarLamp(zone?.tidal[0]?.at ?? null);
    layers.push(sea);
  }
  return {
    update(frame) {
      // The word is said to somebody.
      const self = word === 'said' ? frame.focus : frame.self;
      for (const layer of layers) layer.update?.({ ...frame, self });
    },
  };
}
