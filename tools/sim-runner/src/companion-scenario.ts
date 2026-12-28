/**
 * D2 (docs/milestones/D2.md §8): the scenario `walkers` with companions beside the first of them (`--companions <n>`), on the content as it is once they are awake. For the
 * time of a tick: the walkers go the very same ways without them.
 */
import {
  companionOf,
  COMPANIONS_COMMANDS,
  companionsOut,
  findPlayerEntity,
  QUESTS_COMMANDS,
} from '@ronnage/sim';
import { withCompanionsAwake } from '@ronnage/sim/testing';
import { createWalkersScenario, type Scenario, type WalkersOptions } from './scenario';

/** A walker without one whistles this often (ticks). */
const WHISTLES_EVERY = 50;

export function createCompanionScenario(options: WalkersOptions, companions: number): Scenario {
  const most = options.content.balance.companions?.max_in_zone ?? 1;
  const content = withCompanionsAwake(options.content, {
    max_in_zone: Math.max(most, companions),
  });
  const walkers = createWalkersScenario({ ...options, content });
  const quests = Object.values(content.companions ?? {}).map(({ quest }) => quest.id);
  const friends = Array.from({ length: companions }, (_, i) => `walker-${i}`);
  return {
    ...walkers,
    content,
    beforeTick(sim, tick) {
      walkers.beforeTick(sim, tick);
      if (tick !== 2 && tick % WHISTLES_EVERY !== 0) return;
      for (const id of friends) {
        const entity = findPlayerEntity(sim.world, id);
        if (entity === undefined) continue;
        if (tick === 2) {
          const none = { active: [], doneToday: [], unpaid: [] };
          const payload = { entity, done: quests, ...none };
          sim.enqueue({ type: QUESTS_COMMANDS.restore, actor: null, payload });
        } else if (companionOf(sim.world, id)?.mood === 'home') {
          sim.enqueue({
            type: COMPANIONS_COMMANDS.order,
            actor: entity,
            payload: { do: 'whistle' },
          });
        }
      }
    },
    afterTick(sim, report) {
      walkers.afterTick(sim, report);
      if (companionsOut(sim.world).length > Math.max(most, companions)) {
        throw new Error('more companions than the content allows');
      }
    },
  };
}
