import type { SystemDef } from '../../core';
import { Position } from '../spatial';
import { isAlive } from '../vitals';
import { PendingTurnIn, QuestLog, QuestUse } from './components';
import { settlePlaces } from './progress';
import { processTurnIn } from './turn-in';
import { QUESTS_SYSTEMS } from './types';
import { completeUse, dropUnneededUse, isTidal } from './use';

/** `quests.process`: hand-ins that wait for their transaction, before `loot.auto_pickup`. */
export const processSystem: SystemDef = {
  ...QUESTS_SYSTEMS.process,
  run(ctx) {
    for (const entity of ctx.world.query(PendingTurnIn)) processTurnIn(ctx, entity);
  },
};

/** `quests.use`: channels that ran through, and P3: those whose water is gone. */
export const useSystem: SystemDef = {
  ...QUESTS_SYSTEMS.use,
  run(ctx) {
    for (const entity of ctx.world.query(QuestUse)) {
      // R2.3: gone when somebody else finished the same point of an event a moment ago.
      const use = ctx.world.get(entity, QuestUse);
      if (!use) continue;
      if (use.endsMs <= ctx.clock.nowMs) completeUse(ctx, entity);
      else if (isTidal(ctx, use.objectId)) dropUnneededUse(ctx, entity);
    }
  },
};

/**
 * `quests.scan`: places and stones of living characters, in the ticks of `discovery.scan` and right
 * after it, so a stone found now counts now. Without `balance.world` every tick.
 */
export const scanSystem: SystemDef = {
  ...QUESTS_SYSTEMS.scan,
  run(ctx) {
    const { world, content, clock } = ctx;
    if (!content.quests) return;
    const interval = content.balance.world?.discovery_check_interval_ticks ?? 1;
    if (clock.tick % interval !== 0) return;
    for (const entity of world.query(QuestLog, Position)) {
      if (isAlive(world, entity)) settlePlaces(ctx, entity);
    }
  },
};
