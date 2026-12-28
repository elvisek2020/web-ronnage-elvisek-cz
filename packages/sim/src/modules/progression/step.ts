/** D1 „Srovnat krok“ (docs/milestones/D1.md §4.5): the request, and the level of the body that follows the friend. Beside whom somebody steps is written in `party`. */
import { activeParty } from '@ronnage/shared';
import { z } from 'zod';
import type { CommandHandler, EntityId, EventBus, SimContext, World } from '../../core';
import { partyOf, refuseParty, setStep, stepRefusal, stepsWith, type PartyError } from '../party';
import { findPlayerEntity, isBot, Player } from '../presence';
import { InZone, Position } from '../spatial';
import { isAlive, isInCombat } from '../vitals';
import { setBody } from './api';
import { Body, Level } from './components';
import { PROGRESSION_COMMANDS, type StepPayload } from './types';

const PayloadSchema = z.strictObject({ member: z.number().int().min(1).nullable() });

function isWithin(world: World, a: EntityId, b: EntityId, rangeM: number): boolean {
  const [p, q] = [world.get(a, Position), world.get(b, Position)];
  if (!p || !q || world.get(a, InZone)?.zoneId !== world.get(b, InZone)?.zoneId) return false;
  return Math.hypot(p.x - q.x, p.z - q.z) <= rangeM;
}

/**
 * `progression.step {member | null}` = protocol `party_step`. Checks in the order of docs/milestones/D1.md §4.3; every refusal is one `party.rejected`. The friend's real
 * level counts, also when he is in step himself. The way back is never refused: in a fight it waits until it is over.
 */
export const stepCommand: CommandHandler<StepPayload> = {
  type: PROGRESSION_COMMANDS.step,
  handle({ actor, payload }, ctx) {
    const { world, content } = ctx;
    const own = actor !== null && world.exists(actor) ? world.get(actor, Player) : undefined;
    const level = own && actor !== null ? world.get(actor, Level)?.level : undefined;
    if (actor === null || !own || level === undefined) return { ok: false, reason: 'invalid' };
    const refuse = (reason: PartyError) => refuseParty(ctx, actor, 'step', reason);
    const parsed = PayloadSchema.safeParse(payload);
    if (!parsed.success || isBot(world, actor)) return refuse('invalid');
    const rules = activeParty(content.balance);
    if (!rules) return refuse('unavailable');
    const { member } = parsed.data;
    if (member === null) {
      setStep(ctx, actor, null, 'asked');
      return { ok: true };
    }
    const friend = partyOf(world, own.characterId).find((one) => one.member === member);
    if (!friend || friend.characterId === own.characterId) return refuse('no_member');
    if (friend.entity === null) return refuse('away');
    if (!isAlive(world, actor)) return refuse('dead');
    // Beside the same friend already: nothing changes but a wait for the own strength, and that is safe in a fight.
    const isSame = stepsWith(world, actor) === friend.characterId;
    if (!isSame && isInCombat(ctx, actor)) return refuse('in_combat');
    const against = stepRefusal(ctx, actor);
    if (against) return refuse(against);
    if ((world.get(friend.entity, Level)?.level ?? 1) >= level) return refuse('not_weaker');
    if (!isWithin(world, actor, friend.entity, rules.step.range_m)) return refuse('too_far');
    setStep(ctx, actor, friend.characterId);
    return { ok: true };
  },
};

/** @internal */
export function subscribeStep(bus: EventBus, ctx: SimContext): void {
  const { world, content } = ctx;
  if (!activeParty(content.balance)) return;

  bus.on('party.step_changed', ({ entity, with: friend }) => {
    if (friend === null) {
      if (world.exists(entity) && world.has(entity, Body)) setBody(ctx, entity, null);
      return;
    }
    if (world.get(entity, Body)?.friend === friend) return;
    const other = findPlayerEntity(world, friend);
    if (other === undefined) return;
    setBody(ctx, entity, { friend, level: world.get(other, Level)?.level ?? 1 });
  });

  // Whoever steps beside him rises with him, without being filled up; and nobody steps beside somebody who is as strong as himself.
  bus.on('progression.leveled_up', ({ entity, level }) => {
    const friend = world.get(entity, Player)?.characterId;
    for (const one of world.query(Body)) {
      if (world.require(one, Body).friend !== friend) continue;
      setBody(ctx, one, { friend, level });
      if (level >= (world.get(one, Level)?.level ?? 1)) setStep(ctx, one, null, 'level');
    }
  });
}
