/** K1 (ADR 0104): the companion is there when a fight of a test begins, as for a player who whistled on the way. */
import {
  companionOf,
  COMPANIONS_COMMANDS,
  QUESTS_COMMANDS,
  type EntityId,
  type Simulation,
} from '@ronnage/sim';

/** Longer than he ever needs to come, and until he stands beside his friend (ticks). */
const COMES_TICKS = 300;
const NEAR_TICKS = 50;

/** Finishes his quest for the character, whistles and waits. False = nobody comes here: ground he refuses, or a friend of the bond. */
export function whistleFor(sim: Simulation, entity: EntityId, characterId: string): boolean {
  const done = Object.values(sim.content.companions ?? {}).map(({ quest }) => quest.id);
  const none = { active: [], doneToday: [], unpaid: [] };
  sim.enqueue({
    ...{ type: QUESTS_COMMANDS.restore, actor: null },
    payload: { entity, done, ...none },
  });
  sim.step();
  sim.enqueue({ type: COMPANIONS_COMMANDS.order, actor: entity, payload: { do: 'whistle' } });
  const isThere = () => companionOf(sim.world, characterId)?.mood === 'with';
  for (let i = 0; i < COMES_TICKS && !isThere(); i++) sim.step();
  for (let i = 0; i < NEAR_TICKS; i++) sim.step();
  return isThere();
}
