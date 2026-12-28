/** PV1 (ADR 0103): why a draught does not go down now, in the words of a module above `inventory`. */
import type { EntityId, SimContext, World } from '../../core';
import type { InventoryError } from './types';

/** The refusal of `inventory.use` for this character now, null = nothing against it. Pure; nothing is taken from the bag when it refuses. */
export type UseGate = (ctx: SimContext, entity: EntityId) => InventoryError | null;

const gates = new WeakMap<World, UseGate[]>();

/** Adds a reason; modules above `inventory` call it from their own `subscribe`. The first one that refuses counts. */
export function registerUseGate(world: World, gate: UseGate): void {
  const list = gates.get(world);
  if (list) list.push(gate);
  else gates.set(world, [gate]);
}

/** @internal */
export function useRefusal(ctx: SimContext, entity: EntityId): InventoryError | null {
  for (const gate of gates.get(ctx.world) ?? []) {
    const reason = gate(ctx, entity);
    if (reason !== null) return reason;
  }
  return null;
}
