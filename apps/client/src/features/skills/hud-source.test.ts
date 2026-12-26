import { expect, it } from 'vitest';
import type { Cast, CastsView } from '../../fights/casts';
import type { WorldContext } from '../../host/context';
import { TEST_SKILL_CATALOG } from '../../skills/catalog';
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

it('R2.2: a skill that asks something of the target waits for it, and calls once it is weak or staggers', () => {
  const like = TEST_SKILL_CATALOG.skills['skill.heavy_blow']!;
  const run = { kind: 'dash', minM: 4 } as const;
  const catalog = {
    ...TEST_SKILL_CATALOG,
    skills: {
      'skill.end': { ...like, id: 'skill.end', onlyIf: { hpBelow: 0.35, orStaggered: true } },
      'skill.run': { ...like, id: 'skill.run', effects: [run] },
      'skill.plain': { ...like, id: 'skill.plain' },
    },
  };
  const wolf = { x: 6, z: 0, hpPct: 80, dead: false };
  let mob: typeof wolf | null = wolf;
  let stagger = false;
  const state = {
    catalog,
    known: Object.keys(catalog.skills),
    approach: null,
    cooldownsAt: () => ({}),
    gcdAt: () => null,
    castAt: () => null,
    effectsOf: () => (stagger ? [{ stagger: true }] : []),
  };
  const source = createHudSource(
    {
      around: { targetId: 9, mob: () => mob },
      me: { id: 1, pose: () => ({ x: 0, z: 0, heading: 0 }) },
      find: () => null,
    } as unknown as WorldContext,
    state as unknown as SkillClientState,
    { cooldown: { at: () => null } } as never,
    { viewAt: () => null },
    () => null,
  );
  const asked = () => {
    const { calls, waits } = source.timers(1000);
    return { calls, waits };
  };
  expect(asked()).toEqual({ calls: [], waits: ['skill.end'] });
  wolf.x = 3;
  expect(asked().waits).toEqual(['skill.end', 'skill.run']);
  wolf.hpPct = 36;
  expect(asked().calls).toEqual([]);
  // The state rounds up: 34.1 % is told as 35, and the server lets the blow through.
  wolf.hpPct = 35;
  expect(asked()).toEqual({ calls: ['skill.end'], waits: ['skill.run'] });
  wolf.hpPct = 80;
  stagger = true;
  expect(asked().calls).toEqual(['skill.end']);
  wolf.dead = true;
  expect(asked()).toEqual({ calls: [], waits: [] });
  mob = null;
  expect(asked()).toEqual({ calls: [], waits: [] });
});
