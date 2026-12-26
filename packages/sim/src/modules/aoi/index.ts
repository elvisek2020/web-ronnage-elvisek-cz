/**
 * `aoi`: area of interest on a square cell grid (docs/modules/aoi.md). Every entity with a
 * Position gets a cell; every player is an observer that sees the entities in the cells around
 * its own. The server mirrors `aoi.entered` / `aoi.left` into Colyseus StateViews.
 */
import { BalanceSchema } from '@ronnage/content-schema';
import { z } from 'zod';
import type { GameModule } from '../../core';
import './events';
import { AoiCell, AoiObserver } from './components';
import { updateSystem } from './systems';

export { AoiCell, AoiObserver } from './components';
export { aoiStats, mayMeet, visibleTo, type AoiStats } from './queries';

export const aoiModule: GameModule = {
  id: 'aoi',
  dependsOn: ['spatial', 'presence'],
  contentSchemas: {
    balance: z.looseObject({ aoi: BalanceSchema.shape.aoi }),
  },
  components: [AoiCell, AoiObserver],
  systems: [updateSystem],
  subscribe(bus, { world }) {
    // Every player observes its surroundings from its first `aoi.update` on (same tick as spawn).
    bus.on('presence.player_entered', ({ entity }) => {
      if (world.exists(entity) && !world.has(entity, AoiObserver)) {
        world.add(entity, AoiObserver, { visible: [] });
      }
    });
    // A destroyed entity drops out of every visible set silently (no `aoi.left`): the server
    // removes its state, which removes it from every StateView.
    bus.on('entity.destroyed', ({ entity }) => {
      for (const observer of world.query(AoiObserver)) {
        const { visible } = world.require(observer, AoiObserver);
        if (visible.includes(entity)) {
          world.add(observer, AoiObserver, { visible: visible.filter((id) => id !== entity) });
        }
      }
    });
  },
};
