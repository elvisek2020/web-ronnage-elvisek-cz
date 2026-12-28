/**
 * Who had a hand in a kill (docs/milestones/D1.md §4.5). Written down by character on the creature itself, and only for whoever is in a bond or in a crew of it.
 * A miss, a blow into a shield and an attack or a spell that has begun are a hand; healing oneself is none, and whoever only helps a helper has none either. Being struck is one
 * only for somebody who does something himself.
 */
import type { EntityId, SimContext, World } from '../../core';
import { findPlayerEntity, isBot, Player, Private } from '../presence';
import { InZone, Position } from '../spatial';
import { Dead, Faction, hasOneHit } from '../vitals';
import { Hands, type Crew, type Hand } from './components';
import { bondOf, idsOf, partyStateOf, rulesOf } from './state';

const NOBODY: Hands = { byCharacter: {}, crews: [] };

const isCreature = (world: World, entity: EntityId): boolean =>
  world.exists(entity) && world.get(entity, Faction)?.id === 'monster';

const characterOf = (world: World, entity: EntityId): string | undefined =>
  world.exists(entity) ? world.get(entity, Player)?.characterId : undefined;

const withinMs = (ctx: SimContext): number => (rulesOf(ctx)?.hand.within_s ?? 0) * 1000;

/** Had he a hand in it lately? */
function isRecent(ctx: SimContext, characterId: string, hand: Hand | undefined): boolean {
  if (!hand) return false;
  const isLately = (atMs: number | undefined) =>
    atMs !== undefined && ctx.clock.nowMs - atMs <= withinMs(ctx);
  if (isLately(hand.foughtMs) || isLately(hand.helpedMs)) return true;
  return isLately(hand.struckMs) && isLately(partyStateOf(ctx.world).deeds.get(characterId));
}

/** Is this creature fighting him, whatever he does himself? Then helping him is a hand in it. */
const isFighting = (ctx: SimContext, hand: Hand | undefined): boolean =>
  [hand?.foughtMs, hand?.struckMs].some(
    (atMs) => atMs !== undefined && ctx.clock.nowMs - atMs <= withinMs(ctx),
  );

/** @internal Deeds nobody asks for any more. */
export function forgetDeeds(ctx: SimContext): void {
  const { deeds } = partyStateOf(ctx.world);
  for (const [id, atMs] of deeds) if (ctx.clock.nowMs - atMs > withinMs(ctx)) deeds.delete(id);
}

/** Crews with somebody who still has a hand; the others are forgotten. */
const livingCrews = (ctx: SimContext, { byCharacter, crews }: Hands): readonly Crew[] =>
  crews.filter(({ characterIds }) => characterIds.some((id) => isRecent(ctx, id, byCharacter[id])));

/** @internal The crew this character is in at this creature. */
export function crewAt(ctx: SimContext, mob: EntityId, characterId: string): Crew | null {
  const hands = ctx.world.exists(mob) ? ctx.world.get(mob, Hands) : undefined;
  if (!hands) return null;
  return livingCrews(ctx, hands).find((crew) => crew.characterIds.includes(characterId)) ?? null;
}

/** `struck` = by the creature, `began` = set out at it, `blow` = he gave it one or turned it: with the first one of a bond its crew is remembered. */
function fought(
  ctx: SimContext,
  mob: EntityId,
  characterId: string,
  how: 'struck' | 'began' | 'blow',
): void {
  const { world, clock } = ctx;
  const bond = bondOf(world, characterId);
  const before = world.get(mob, Hands) ?? NOBODY;
  const living = livingCrews(ctx, before);
  const isIn = (id: string) => living.some((crew) => crew.characterIds.includes(id));
  if (!bond && !isIn(characterId)) return;
  if (how !== 'struck') partyStateOf(world).deeds.set(characterId, clock.nowMs);
  const fresh =
    bond && how === 'blow' && !isIn(characterId) ? idsOf(bond).filter((id) => !isIn(id)) : [];
  world.add(mob, Hands, {
    byCharacter: {
      ...before.byCharacter,
      [characterId]: {
        ...before.byCharacter[characterId],
        ...(how === 'struck' ? { struckMs: clock.nowMs } : { foughtMs: clock.nowMs }),
      },
    },
    // Whoever came into the bond after its first blow fights for himself.
    crews: bond && fresh.length > 1 ? [...living, { characterIds: fresh }] : living,
  });
}

/** @internal A blow, a miss, a tick of poison, a mark: whoever of the two is a character had a hand in the other. */
export function noteBlow(ctx: SimContext, src: EntityId | null, dst: EntityId): void {
  const { world } = ctx;
  if (src === null) return;
  const [striker, struck] = [characterOf(world, src), characterOf(world, dst)];
  if (striker !== undefined && isCreature(world, dst)) fought(ctx, dst, striker, 'blow');
  else if (struck !== undefined && isCreature(world, src)) fought(ctx, src, struck, 'struck');
}

/** @internal He set out at a creature: a spell, a skill or an attack. Beside somebody who kills with one blow the first one of a weak friend would always come too late. */
export function noteStart(ctx: SimContext, entity: EntityId, target: EntityId): void {
  const characterId = characterOf(ctx.world, entity);
  if (characterId !== undefined && isCreature(ctx.world, target))
    fought(ctx, target, characterId, 'began');
}

/** @internal Somebody healed, shielded or helped a friend: a hand in everything the friend himself fights. */
export function noteHelp(ctx: SimContext, src: EntityId | null, dst: EntityId): void {
  const { world, clock } = ctx;
  if (src === null || src === dst) return;
  const [helper, friend] = [characterOf(world, src), characterOf(world, dst)];
  if (helper === undefined || friend === undefined) return;
  const bond = bondOf(world, helper);
  const isBound = bond !== undefined && idsOf(bond).includes(friend);
  for (const mob of world.query(Hands)) {
    const hands = world.require(mob, Hands);
    if (!isFighting(ctx, hands.byCharacter[friend])) continue;
    if (!isBound && !crewAt(ctx, mob, friend)?.characterIds.includes(helper)) continue;
    const hand: Hand = { ...hands.byCharacter[helper], helpedMs: clock.nowMs };
    world.add(mob, Hands, { ...hands, byCharacter: { ...hands.byCharacter, [helper]: hand } });
    partyStateOf(world).deeds.set(helper, clock.nowMs);
  }
}

/** Contract: see `withAHand` in ./api. */
export function handsOf(ctx: SimContext, mob: EntityId, characterId: string): EntityId[] {
  const { world } = ctx;
  const rules = rulesOf(ctx);
  const crew = rules && crewAt(ctx, mob, characterId);
  const at = crew && world.get(mob, Position);
  if (!rules || !crew || !at) return [];
  // Killed by one blow of the staff's test mode: nobody else had anything to do with it.
  const killer = world.get(mob, Dead)?.killer ?? null;
  if (killer !== null && hasOneHit(world, killer)) return [];
  const { byCharacter } = world.require(mob, Hands);
  const zoneId = world.get(mob, InZone)?.zoneId;
  const circle = world.get(mob, Private)?.characterIds;
  return [...crew.characterIds].sort().flatMap((id) => {
    const entity = findPlayerEntity(world, id);
    const own = entity === undefined ? undefined : world.get(entity, Position);
    if (entity === undefined || !own || isBot(world, entity)) return [];
    if (!isRecent(ctx, id, byCharacter[id]) || (circle && !circle.includes(id))) return [];
    const isNear = Math.hypot(own.x - at.x, own.z - at.z) <= rules.hand.radius_m;
    return isNear && world.get(entity, InZone)?.zoneId === zoneId ? [entity] : [];
  });
}
