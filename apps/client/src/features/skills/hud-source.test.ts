import { describe, expect, it, vi } from 'vitest';
import type { Cast, CastsView } from '../../fights/casts';
import type { WorldContext } from '../../host/context';
import { TEST_SKILL_CATALOG } from '../../skills/catalog';
import type { ActiveEffect, SkillClientState } from '../../skills/skill-state';
import { createHudSource, withShield } from './hud-source';

let catalogOf: unknown = null;
vi.mock('../../render/assets/catalog', () => ({ renderCatalog: () => catalogOf }));

const effect = (skillId: string, endsAtMs: number): ActiveEffect => ({
  skillId,
  kind: 'buff',
  endsAtMs,
  totalMs: 8000,
  root: false,
});
const shield = { points: 30, remainingMs: 6000, totalMs: 8000, skillId: 'skill.stance' };

const NO_ANSWER = {
  formOf: (place: string) => place,
  moments: () => ({ calls: [], points: {} }),
};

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
      NO_ANSWER,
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
    castBarAt: () => null,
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
    NO_ANSWER,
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

describe('R3: „Uhni!“ and a shield that holds whole marks', () => {
  const like = TEST_SKILL_CATALOG.skills['skill.heavy_blow']!;
  const wall = { kind: 'shield', power: 1, scaling: 1, stat: 'pdef', durationS: 3 } as const;
  const catalog = {
    ...TEST_SKILL_CATALOG,
    skills: {
      'skill.old': { ...like, id: 'skill.old' },
      'skill.wall': { ...like, id: 'skill.wall', effects: [{ ...wall, holdsStaggerS: 1.5 }] },
      'skill.rune': { ...like, id: 'skill.rune', effects: [wall] },
    },
  };
  const word = ({
    calls = [] as string[],
    points = 0,
    of = 'skill.wall',
    waits = false,
    known = ['skill.old'],
    says = 'dodge',
  }) => {
    const state = {
      ...{ catalog, known, approach: null, gcdAt: () => null, castAt: () => null },
      castBarAt: () => null,
      cooldownsAt: () => (waits ? { 'skill.old': { remainingMs: 900, totalMs: 20_000 } } : {}),
    };
    const fights = { word: () => says, shield: () => ({ points, skillId: of }) };
    const source = createHudSource(
      { find: () => fights, around: {}, me: {} } as unknown as WorldContext,
      state as unknown as SkillClientState,
      { cooldown: { at: () => null } } as never,
      { viewAt: () => null },
      () => null,
      { formOf: () => 'skill.wall', moments: () => ({ calls, points: {} }) },
    );
    return source.word?.(1000);
  };

  it('nobody is told to run while the button says „stay“, or while the shield is up', () => {
    expect(word({})).toBe('dodge');
    expect(word({ calls: ['skill.old'] })).toBeNull();
    expect(word({ points: 90 })).toBeNull();
  });

  it('but whoever cannot press it, or has another shield, is', () => {
    expect(word({ calls: ['skill.old'], waits: true })).toBe('dodge');
    expect(word({ calls: ['skill.old'], known: [] })).toBe('dodge');
    expect(word({ points: 90, of: 'skill.rune' })).toBe('dodge');
  });

  it('V1: „Na kůru!“ is said behind such a shield too: no shield lasts as long as a glow', () => {
    expect(word({ points: 90, says: 'crust' })).toBe('crust');
  });
});

it('R3: the own second shadow lies down, only a fire goes out', () => {
  const people = (mirror: boolean) => ({ defeat: 'fade', ...(mirror ? { mirror } : {}) });
  catalogOf = {
    ...{ people: { 'mob.shadow': people(true), 'mob.flame': people(false) } },
    visuals: { characters: { people: { fade: {} } } },
  };
  const goes = (templateId: string, model = 'beetle') =>
    createHudSource(
      {
        around: { targetId: 9, mob: () => ({ dead: true, templateId, model }) },
        me: { id: 1 },
      } as unknown as WorldContext,
      ...([{}, {}, {}, () => null, NO_ANSWER] as unknown as [
        SkillClientState,
        never,
        never,
        () => null,
        typeof NO_ANSWER,
      ]),
    ).targetGoes?.();
  expect(goes('mob.shadow')).toBe('lies');
  expect(goes('mob.flame')).toBe('fades');
  // P4: a stone was never alive.
  expect(goes('mob.word_stone', 'stone')).toBe('stills');
  catalogOf = null;
});

it('R3: everything is asked of the form, and the bar hears of its place', () => {
  const like = TEST_SKILL_CATALOG.skills['skill.heavy_blow']!;
  const catalog = {
    ...TEST_SKILL_CATALOG,
    skills: {
      'skill.old': { ...like, id: 'skill.old' },
      'skill.new': {
        ...like,
        id: 'skill.new',
        effects: [{ kind: 'interrupt', staggerS: 2 } as const],
      },
    },
  };
  const state = {
    catalog,
    known: ['skill.old'],
    approach: { skillId: 'skill.old', targetId: 9, seq: 1 },
    cooldownsAt: () => ({}),
    gcdAt: () => null,
    castAt: () => null,
    castBarAt: () => null,
  };
  const source = createHudSource(
    {
      around: { targetId: 9, mob: () => ({ x: 0, z: 0, hpPct: 80, dead: false }) },
      me: { id: 1, pose: () => null },
      find: () => null,
    } as unknown as WorldContext,
    state as unknown as SkillClientState,
    { cooldown: { at: () => null } } as never,
    { viewAt: () => null },
    () => ({ of: () => ({ interruptible: true }) }) as unknown as CastsView,
    {
      formOf: () => 'skill.new',
      moments: () => ({ calls: ['skill.other'], points: { 'skill.other': 2 } }),
    },
  );
  expect(source.timers(0)).toMatchObject({
    approaching: 'skill.old',
    calls: ['skill.old', 'skill.other'],
    points: { 'skill.other': 2 },
  });
  // „Jdeš na dosah“ names what will happen.
  expect(source.ownCast(0)).toMatchObject({ skillId: 'skill.new', walking: true });
});
