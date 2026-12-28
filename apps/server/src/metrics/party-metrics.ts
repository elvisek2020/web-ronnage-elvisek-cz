/** D1 (ADR 0099): metrics of the bond. Label values are fixed enums and small numbers, never a name, an id or an account. */
import { Counter, Gauge, type Registry } from '@prometheus-io/client';

/** `unseen` = the invited one or somebody of the bond blocked the other: nobody was asked. `limited` = refused, too many. */
export type PartyInviteResult = 'accepted' | 'declined' | 'expired' | 'gone' | 'unseen' | 'limited';

export interface PartyMetrics {
  /** Bonds with somebody in the game, by characters. */
  readonly bonds: Gauge<'size'>;
  /** What became of an invitation; from: player | guest */
  readonly invites: Counter<'from' | 'result'>;
  /** Creatures felled by somebody in a bond, by members with a hand. */
  readonly kills: Counter<'hands'>;
  /** end: PartyStepEnd */
  readonly steps: Counter<'end'>;
  /** result: arrived | interrupted */
  readonly meets: Counter<'result'>;
  /** call: PARTY_CALLS */
  readonly calls: Counter<'call'>;
}

export function createPartyMetrics(registers: Registry[]): PartyMetrics {
  return {
    bonds: new Gauge({
      name: 'ronnage_parties',
      help: 'Bonds with somebody in the game by characters (D1)',
      labelNames: ['size'],
      registers,
    }),
    invites: new Counter({
      name: 'ronnage_party_invites_total',
      help: 'Invitations by who sent them (player, guest) and result: accepted, declined, expired, gone, unseen, limited (D1)',
      labelNames: ['from', 'result'],
      registers,
    }),
    kills: new Counter({
      name: 'ronnage_party_kills_total',
      help: 'Creatures felled by somebody in a bond by members with a hand (D1)',
      labelNames: ['hands'],
      registers,
    }),
    steps: new Counter({
      name: 'ronnage_party_steps_total',
      help: 'Ended steps beside a friend by reason: asked, parted, far, away, level, private_fight, left (D1)',
      labelNames: ['end'],
      registers,
    }),
    meets: new Counter({
      name: 'ronnage_party_meets_total',
      help: 'Channels to a member by result: arrived, interrupted (D1b)',
      labelNames: ['result'],
      registers,
    }),
    calls: new Counter({
      name: 'ronnage_party_calls_total',
      help: 'Calls to the bond by call (D1b)',
      labelNames: ['call'],
      registers,
    }),
  };
}
