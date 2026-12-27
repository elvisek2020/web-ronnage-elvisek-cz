/**
 * P1 (ADR 0095, docs/milestones/T1.md §4.4): ground that costs a walker more time now than its length says, told by a module that stands above
 * `movement` (the water of `tide`). A clicked path goes round it while the detour is shorter; it is never a wall. What the codes of the cells mean
 * never changes, their price may change every tick.
 */
import type { EntityId, SimContext, World } from '../../core';
import type { AvoidedGround, SearchWindow } from './pathfinding';

export interface GroundPrice {
  /** 0 = ordinary ground, else a code; same index as `NavGrid.blocked`. The same array for ever: what was computed from it is kept. */
  readonly cells: Uint8Array;
  /** First and last cell with a code: a search that never comes near does not ask. */
  readonly bounds: Pick<SearchWindow, 'c0' | 'r0' | 'c1' | 'r1'>;
  /** By code: how many more metres one metre costs this walker in this tick, 0 = nothing. `[0]` is not read. */
  extraMetres(ctx: SimContext, entity: EntityId): readonly number[];
}

/** Null = nothing in this zone. Asked once for every search, so it must answer from memory. */
export type GroundPriceProvider = (ctx: SimContext, zoneId: string) => GroundPrice | null;

const providers = new WeakMap<World, GroundPriceProvider>();

/** Called by the module from its own `subscribe`, like `registerDialogueFacts` of `npc`. One per world, the last one counts. */
export function registerGroundPrice(world: World, provider: GroundPriceProvider): void {
  providers.set(world, provider);
}

/** @internal */
export const groundPriceIn = (ctx: SimContext, zoneId: string): GroundPrice | null =>
  providers.get(ctx.world)?.(ctx, zoneId) ?? null;

const merged = new WeakMap<Uint8Array, WeakMap<Uint8Array, Uint8Array>>();

/** @internal Two sorts of avoided ground in one search: the codes of `second` follow those of `first`, which wins where both have one. */
export function joinAvoided(first: AvoidedGround, second: AvoidedGround): AvoidedGround {
  let byFirst = merged.get(first.cells);
  if (!byFirst) merged.set(first.cells, (byFirst = new WeakMap()));
  let cells = byFirst.get(second.cells);
  const shift = first.extra.length - 1;
  if (!cells) {
    cells = first.cells.map((code, i) => {
      const other = second.cells[i] as number;
      return code > 0 || other === 0 ? code : other + shift;
    });
    byFirst.set(second.cells, cells);
  }
  return { cells, extra: [...first.extra, ...second.extra.slice(1)] };
}
