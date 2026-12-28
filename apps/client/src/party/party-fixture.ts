/** Test only: the rules of the bond as in content/balance.yaml, and two friends. */
import type { PartyRules } from '@ronnage/content-schema';
import type { PartyMember, PartyStateMessage } from '@ronnage/protocol';

export const TEST_PARTY_RULES: PartyRules = {
  enabled: true,
  max: 3,
  invite: {
    answer_s: 60,
    per_window: 5,
    guest_per_window: 3,
    window_s: 600,
    refusals: 2,
    unanswered: 2,
    silence_s: 600,
  },
  away_s: 600,
  again_s: 600,
  remember_s: 1800,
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
  step: { range_m: 120, gone_s: 60 },
  meet: { channel_s: 8, cooldown_s: 600, near_m: 60 },
  calls: { every_s: 2, burst: 3, mark_s: 60 },
};

export const MIKI: PartyMember = {
  member: 2,
  seat: 1,
  name: 'Miki',
  classId: 'class.warden',
  level: 20,
  hpPct: 80,
  mpPct: 40,
  at: { x: 100, z: 60 },
};
export const ANEZKA: PartyMember = {
  member: 3,
  seat: 2,
  name: 'Anežka',
  classId: 'class.rune_mage',
  level: 4,
  mine: true,
  hpPct: 100,
  mpPct: 100,
  at: { x: 30, z: 60 },
};
export const together = (
  ...members: readonly PartyMember[]
): PartyStateMessage & { own: NonNullable<PartyStateMessage['own']> } => ({
  own: { member: 1, seat: 0 },
  members: [...members],
});
