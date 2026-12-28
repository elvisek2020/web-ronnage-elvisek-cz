/** HN, PV1 (ADR 0103): who has to do without the help of others now, in the words of modules above `vitals`. */
import type { EntityId, World } from '../../core';

/** Does this character fight alone now? Pure; asked for everybody a heal, a shield or a buff of somebody else would reach. */
export type LoneGate = (entity: EntityId) => boolean;

const gates = new WeakMap<World, LoneGate[]>();

/** Adds a reason; modules above `vitals` call it from their own `subscribe`. */
export function registerLoneGate(world: World, gate: LoneGate): void {
  const list = gates.get(world);
  if (list) list.push(gate);
  else gates.set(world, [gate]);
}

/** May `helper` heal, shield or strengthen `entity`? Oneself always. */
export const mayHelp = (world: World, helper: EntityId, entity: EntityId): boolean =>
  helper === entity || !(gates.get(world) ?? []).some((isAlone) => isAlone(entity));
