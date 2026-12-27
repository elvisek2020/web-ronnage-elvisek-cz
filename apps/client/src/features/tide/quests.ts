/**
 * P3 (docs/milestones/T2.md §7.1, 4): the own quests know the sea. A thing with `under_water` is there while the tide stands over it: in the world, on the
 * maps and in the tracker, by the one rule of the server.
 */
import { isUnderWater } from '@ronnage/shared';
import type { WorldContext } from '../../host/context';
import type { TideSource } from '../../tide/tide-now';
import { QUESTS_IN_TALK } from '../npc/public';
import type { TidePart } from './part';

/** The sea rises a few centimetres in a second. */
const LOOK_EVERY_MS = 500;

export function tideQuests(ctx: WorldContext, tide: TideSource): TidePart {
  const store = ctx.find(QUESTS_IN_TALK)?.store;
  if (!store) return {};
  store.setSea((at) => {
    const { ground, rules, zone } = tide;
    return ground !== null && zone !== null
      ? isUnderWater(ground, zone, rules, ctx.clock.worldMs(), at)
      : false;
  });
  let lookedAtMs = Number.NEGATIVE_INFINITY;
  return {
    frame(nowMs) {
      if (nowMs - lookedAtMs < LOOK_EVERY_MS) return;
      lookedAtMs = nowMs;
      store.lookAtSea();
    },
    dispose: () => store.setSea(() => false),
  };
}
