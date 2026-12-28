import type { EntityId, Rng, SimContext } from '../../core';
import { Player } from '../presence';
import { partyStateOf, rulesOf } from './state';

/** Money has its own turns, so whoever got the purse does not wait for the coat. */
export type TurnKind = 'money' | 'thing';

/**
 * Whose turn it is among `candidates`: whoever has waited longest, and among those who have waited equally long the roll of the kill decides (`rng`, asked only then).
 * With `rank` the smaller number goes first: a coat to whom it suits best. The turn is taken. Turns belong to the character, not to the bond: leaving and coming
 * back makes nobody the first again.
 */
export function takeTurn(
  { world, clock }: SimContext,
  kind: TurnKind,
  candidates: readonly EntityId[],
  rng: Rng,
  rank: (entity: EntityId) => number = () => 0,
): EntityId | null {
  const { turns } = partyStateOf(world);
  const waiting = candidates.flatMap((entity) => {
    const id = world.get(entity, Player)?.characterId;
    if (id === undefined) return [];
    return [{ entity, id, rank: rank(entity), last: turns[kind].get(id)?.at ?? 0 }];
  });
  const best = Math.min(...waiting.map((one) => one.rank));
  const suited = waiting.filter((one) => one.rank === best);
  const last = Math.min(...suited.map((one) => one.last));
  const first = suited.filter((one) => one.last === last);
  const next = first[first.length > 1 ? rng.int(0, first.length - 1) : 0];
  if (!next) return null;
  turns.count += 1;
  turns[kind].set(next.id, { at: turns.count, atMs: clock.nowMs });
  return next.entity;
}

/** @internal Turns of somebody nobody has shared anything with for a long time. */
export function forgetTurns(ctx: SimContext): void {
  const { turns } = partyStateOf(ctx.world);
  const keepMs = (rulesOf(ctx)?.remember_s ?? 0) * 1000;
  for (const known of [turns.money, turns.thing])
    for (const [id, { atMs }] of known) if (ctx.clock.nowMs - atMs > keepMs) known.delete(id);
}
