import type { SystemDef } from '../../core';
import { setWadeStep } from '../locomotion';
import { Player } from '../presence';
import { InZone, Position } from '../spatial';
import { ridesOn, waitForCurrent } from './current';
import { floodedAt, seaOf, stepInWater, type Sea } from './sea';
import { TIDE_SYSTEMS } from './types';

/**
 * `tide.water` (pre_update, order 19: before `locomotion.unlock` 20, so one tick has one factor of running). Players only, bots too: the water slows
 * whoever runs through it, a running gully takes whoever stands in it for `carry_after_s` along (bots never). It looks where the step of this tick
 * begins; the client predicts its steps from the same place.
 */
export const waterSystem: SystemDef = {
  id: TIDE_SYSTEMS.water,
  phase: 'pre_update',
  order: 19,
  run(ctx) {
    const { content, world } = ctx;
    if (!content.balance.tide) return;
    const seas = new Map<string, Sea | null>();
    for (const entity of world.query(Player, Position, InZone)) {
      const { zoneId } = world.require(entity, InZone);
      let sea = seas.get(zoneId);
      if (sea === undefined) seas.set(zoneId, (sea = seaOf(ctx, zoneId)));
      const rides = ridesOn(ctx, sea, entity);
      if (!sea) continue;
      const position = world.require(entity, Position);
      const isWading = !rides && floodedAt(sea, position) !== 'none';
      setWadeStep(ctx, entity, isWading ? stepInWater(ctx, sea, entity) : null);
      if (!rides) waitForCurrent(ctx, sea, zoneId, entity, position);
    }
  },
};
