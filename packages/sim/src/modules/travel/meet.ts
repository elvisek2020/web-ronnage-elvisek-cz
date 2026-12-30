/** D1b „Sejít se“ (docs/milestones/D1.md §4.5): from anywhere to the own known stone nearest to a friend. The strong one comes to the weak one: nobody gets to a stone he does not know. */
import { activeParty } from '@ronnage/shared';
import { z } from 'zod';
import type { CommandHandler, EntityId, SimContext, World } from '../../core';
import { discoveriesOf } from '../discovery';
import { partyOf, refuseParty, type PartyError } from '../party';
import { isBot, Player } from '../presence';
import { InZone, Position } from '../spatial';
import { blockOf, startChannel } from './commands';
import { distance, nearestKnownStone, wayFromStone, zoneOf } from './helpers';
import { TRAVEL_COMMANDS, type TravelMeetPayload } from './types';

const PayloadSchema = z.strictObject({ member: z.number().int().min(1) });

/** When a character may do it again (`clock.nowMs`), by character: neither a new join nor another bond resets it. */
const clocks = new WeakMap<World, Map<string, number>>();

/** @internal Somebody arrived at a friend. */
export function startMeetCooldown({ world, content, clock }: SimContext, entity: EntityId): void {
  const characterId = world.get(entity, Player)?.characterId;
  const rules = activeParty(content.balance)?.meet;
  if (characterId === undefined || !rules) return;
  let known = clocks.get(world);
  if (!known) clocks.set(world, (known = new Map<string, number>()));
  for (const [id, untilMs] of known) if (untilMs <= clock.nowMs) known.delete(id);
  known.set(characterId, clock.nowMs + rules.cooldown_s * 1000);
}

/** `travel.meet {member}` = protocol `party_meet`: checks in the order of docs/milestones/D1.md §4.3, every refusal is one `party.rejected`. */
export const meetCommand: CommandHandler<TravelMeetPayload> = {
  type: TRAVEL_COMMANDS.meet,
  handle({ actor, payload }, ctx) {
    const { world, content, clock } = ctx;
    const own = actor !== null && world.exists(actor) ? world.get(actor, Player) : undefined;
    const at = own && actor !== null ? world.get(actor, Position) : undefined;
    if (actor === null || !own || !at) return { ok: false, reason: 'invalid' };
    const refuse = (reason: PartyError, seconds?: number) =>
      refuseParty(ctx, actor, 'meet', reason, seconds);
    const parsed = PayloadSchema.safeParse(payload);
    const zone = zoneOf(ctx, actor);
    if (!parsed.success || !zone || isBot(world, actor)) return refuse('invalid');
    const rules = activeParty(content.balance)?.meet;
    if (!rules || !content.balance.world) return refuse('unavailable');
    const friend = partyOf(world, own.characterId).find(
      (one) => one.member === parsed.data.member && one.characterId !== own.characterId,
    );
    if (!friend) return refuse('no_member');
    const his = friend.entity === null ? undefined : world.get(friend.entity, Position);
    if (friend.entity === null || !his) return refuse('away');
    const way = distance(at.x, at.z, his.x, his.z);
    const isSameZone = world.get(friend.entity, InZone)?.zoneId === zone.id;
    const block = blockOf(ctx, actor);
    if (block) return refuse(block);
    if (isSameZone && way <= rules.near_m) return refuse('near');
    const untilMs = clocks.get(world)?.get(own.characterId) ?? 0;
    if (untilMs > clock.nowMs) {
      return refuse('cooldown', Math.ceil((untilMs - clock.nowMs) / 1000));
    }
    if (!isSameZone) return refuse('no_closer');
    const known = discoveriesOf(world, content, actor).waystones;
    const stone = nearestKnownStone(zone, known, his.x, his.z, Infinity);
    if (!stone || wayFromStone(zone, stone, his.x, his.z) >= way) return refuse('no_closer');
    return startChannel(ctx, actor, { from: stone.id, to: stone.id, meet: true }, rules.channel_s);
  },
};
