import { expect, it } from 'vitest';
import type { Cast, CastsView } from '../../fights/casts';
import type { WorldContext } from '../../host/context';
import type { ActiveEffect, SkillClientState } from '../../skills/skill-state';
import { createHudSource, withShield } from './hud-source';

const effect = (skillId: string, endsAtMs: number): ActiveEffect => ({
  skillId,
  kind: 'buff',
  endsAtMs,
  totalMs: 8000,
  root: false,
});
const shield = { points: 30, remainingMs: 6000, totalMs: 8000, skillId: 'skill.stance' };

it('the shield is an icon among the own effects, one for a skill that also does something else', () => {
  const cry = effect('skill.cry', 9000);
  const [first, second] = withShield([cry], shield, 1000);
  expect(first).toBe(cry);
  expect(second).toMatchObject({ skillId: 'skill.stance', endsAtMs: 7000 });
  // The immunity of the same skill ends sooner or later: the longer one counts.
  expect(withShield([effect('skill.stance', 4000)], shield, 1000)).toMatchObject([
    { endsAtMs: 7000 },
  ]);
  const longer = [effect('skill.stance', 9000)];
  expect(withShield(longer, shield, 1000)).toBe(longer);
  for (const none of [undefined, { ...shield, points: 0 }, { ...shield, skillId: null }])
    expect(withShield([cry], none, 1000)).toEqual([cry]);
});

it('gold or grey is a matter of creatures: nobody would interrupt another player', () => {
  const cast: Cast = { skillId: 'skill.a', castMs: 2000, seenAtMs: 1000, interruptible: false };
  const casts = {
    of: () => cast,
    brokenOf: () => null,
    held: () => true,
  } as unknown as CastsView;
  const ctx = (creature: boolean) =>
    ({
      around: { targetId: 9, mob: () => (creature ? {} : null) },
      me: { id: 1 },
      find: () => null,
    }) as unknown as WorldContext;
  const barOf = (creature: boolean) =>
    createHudSource(
      ctx(creature),
      {} as SkillClientState,
      { cooldown: { at: () => null } } as never,
      { viewAt: () => null },
      () => casts,
    ).targetCast(2000);
  expect(barOf(true)).toMatchObject({ fraction: 0.5, interruptible: false, held: true });
  expect(barOf(false)).toMatchObject({ fraction: 0.5 });
  expect(barOf(false)).not.toHaveProperty('interruptible');
  expect(barOf(false)).not.toHaveProperty('held');
});
