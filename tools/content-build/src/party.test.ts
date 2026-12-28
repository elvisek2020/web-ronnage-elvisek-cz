/** D1 (docs/milestones/D1.md, ADR 0099): the numbers of `balance.party` and what `checkParty` refuses. */
import { resolve } from 'node:path';
import {
  type Balance,
  type ContentBundle,
  PARTY_LIMITS,
  type PartyRules,
  PartyRulesSchema,
} from '@ronnage/content-schema';
import { PARTY_WIRE_LIMITS } from '@ronnage/protocol';
import { activeParty } from '@ronnage/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { checkContent } from './index';
import { checkParty } from './party';

let bundle: ContentBundle;
let rules: PartyRules;
beforeAll(async () => {
  const result = await checkContent(resolve(import.meta.dirname, '../../../content'));
  if (!result.ok) throw new Error(JSON.stringify(result.issues.slice(0, 5)));
  bundle = result.bundle;
  rules = bundle.balance.party!;
});

/** Messages for the real content with other rules; `undefined` = without the part. */
const issuesOf = (party: PartyRules | undefined, more: Partial<Balance> = {}) => {
  const value: Balance = { ...bundle.balance, ...more, party };
  const source = { file: 'balance.yaml', lineOf: () => 1 } as never;
  return checkParty({ balance: { value, source }, quests: bundle.quests }).map(
    ({ message }) => message,
  );
};

describe('content/balance.yaml, party', () => {
  it('is awake, and one word puts it to sleep: whoever asks gets no rules then', () => {
    expect(activeParty(bundle.balance)).toMatchObject({ enabled: true, max: 3 });
    expect(activeParty({ party: { ...rules, enabled: false } })).toBeUndefined();
    expect(activeParty({})).toBeUndefined();
  });

  it('fits the wire', () => {
    expect(PARTY_WIRE_LIMITS.maxMembers).toBe(PARTY_LIMITS.maxMembers);
  });

  it('the ladder is the one of the ordinary creatures that live in the zone', () => {
    const { ordinary_xp, ordinary_exponent } = rules.reward;
    const lives = new Set(
      Object.values(bundle.zones)
        .flatMap((zone) => zone.spawns)
        .map((s) => s.mob),
    );
    const ordinary = Object.values(bundle.mobs).filter(
      ({ ai, id, level, rank }) =>
        rank === 'normal' && !ai.leash_reset && level >= 5 && lives.has(id),
    );
    expect(ordinary.length).toBeGreaterThan(30);
    for (const { id, level, xp } of ordinary)
      expect(xp / (ordinary_xp * level ** ordinary_exponent), id).toBeCloseTo(1, 1);
  });

  it('the real numbers and a content without the part have nothing to say', () => {
    expect(issuesOf({ ...rules, enabled: true })).toEqual([]);
    expect(issuesOf(undefined)).toEqual([]);
  });

  it.each([
    [
      'another distance than the quests',
      (r: PartyRules) => ({ ...r, hand: { ...r.hand, radius_m: 40 } }),
    ],
    [
      'a step shorter than the hand',
      (r: PartyRules) => ({ ...r, step: { ...r.step, range_m: 50 } }),
    ],
    [
      'guests before players',
      (r: PartyRules) => ({ ...r, invite: { ...r.invite, guest_per_window: 9 } }),
    ],
    [
      'a card beyond the limit',
      (r: PartyRules) => ({ ...r, invite: { ...r.invite, answer_s: 900 } }),
    ],
    ['a client that forgets first', (r: PartyRules) => ({ ...r, remember_s: 60 })],
  ] as const)('refuses %s', (_, change) => {
    expect(issuesOf(change(rules))).toHaveLength(1);
  });

  it('„Sejít se“ needs stones', () => {
    expect(issuesOf(rules, { world: undefined })).toHaveLength(1);
    const { meet: _meet, ...without } = rules;
    expect(issuesOf(without, { world: undefined })).toEqual([]);
  });

  it.each([[[1, 0.8]], [[0.9, 0.8, 0.7]], [[1, 0.7, 0.8]]])(
    'refuses the shares %j for three',
    (by_hands) => {
      const wrong = { ...rules, reward: { ...rules.reward, by_hands } };
      expect(PartyRulesSchema.safeParse(wrong).success).toBe(false);
    },
  );
});
