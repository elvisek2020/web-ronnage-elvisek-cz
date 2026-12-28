/** D1 (ADR 0099): the world of the traces with „Družina“ awake, by the numbers of content/balance.yaml but for the times nobody wants to wait for. */
import type { ContentBundle, PartyRules } from '@ronnage/content-schema';
import { createGuestDoor } from '../src/guests/door';
import { TEST_GUESTS } from './support-guests';
import { type Link, type Trace, type TraceOptions } from './support-trace';
import { TRACE_CONTENT } from './support-trace-world';

export const TEST_PARTY: PartyRules = {
  enabled: true,
  max: 3,
  invite: {
    answer_s: 2,
    per_window: 5,
    guest_per_window: 3,
    window_s: 60,
    refusals: 2,
    unanswered: 2,
    silence_s: 30,
  },
  away_s: 6,
  again_s: 20,
  remember_s: 40,
  hand: { radius_m: 60, within_s: 20 },
  reward: {
    ordinary_xp: 18,
    ordinary_exponent: 1.45,
    above_own_level: 2,
    by_hands: [1, 0.8, 0.7],
    carried: { above: 1, times: 1.34, least: 0.4 },
    in_step_share: 0.25,
    in_step_worth_max: 3,
  },
  loot: { wear_above_level: 2 },
  step: { range_m: 40, gone_s: 2 },
  meet: { channel_s: 1, cooldown_s: 10, near_m: 20 },
  calls: { every_s: 2, burst: 3, mark_s: 60 },
};

/** A copy with the bond awake. */
export function withTestParty(
  content: ContentBundle = TRACE_CONTENT,
  change: Partial<PartyRules> = {},
): ContentBundle {
  const { balance } = content;
  return { ...content, balance: { ...balance, party: { ...TEST_PARTY, ...change } } };
}

/** A room with the bond awake and with places for guests. */
export function partyOptions(content = withTestParty()): TraceOptions {
  return {
    guests: createGuestDoor({ content: TEST_GUESTS, max: 5, perDay: 200 }),
    deps: { content: { ...content, guests: TEST_GUESTS } },
  };
}

/** Steps after which the next message of the same kind passes the limit of the room (1/s). */
export const NEXT_MESSAGE_STEPS = 11;

/** One asks, the other says yes. */
export async function bind(t: Trace, from: Link, to: Link): Promise<void> {
  await t.step(NEXT_MESSAGE_STEPS);
  t.say(from, 'party_invite', { name: to.character.name });
  await t.step(1);
  const { invite } = t.last<{ invite: { id: number } }>(to, 'party_invited');
  t.say(to, 'party_answer', { id: invite.id, yes: true });
  await t.step(2);
}

/** A bot of the server in the world. */
export async function joinBot(t: Trace, name: string, at: { x: number; z: number }): Promise<Link> {
  const bot = t.character(name, at);
  t.moderation.setBot(bot.accountId);
  t.bots.roster.push(bot.id);
  t.bots.want({ mode: 'life', count: 1, regions: [] });
  return t.join(bot, { bot: true });
}
