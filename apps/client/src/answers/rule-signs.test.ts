/** P6: „Given what the server says anyway, then what a rule had to do with it“; asleep nothing is touched. */
import type {
  BranchGuide,
  BranchRule,
  SkillCatalog,
  SkillCatalogEntry,
} from '@ronnage/content-schema';
import type { CombatEventMessage, EffectView } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import type { GroundMark } from '../fights/ground-marks';
import { TEST_SKILL_CATALOG } from '../skills/catalog';
import { TEST_BRANCH_GUIDE, withDeeper } from './answers-fixture';
import { RuleSigns, type RuleSignsWorld, type Spot } from './rule-signs';

const [ME, FRIEND, STRANGER, WOLF, CRAB, BULL, CHIEF] = [1, 2, 3, 100, 101, 102, 103];
const like = TEST_SKILL_CATALOG.skills['skill.heavy_blow']!;
const skill = (id: string, more: Partial<SkillCatalogEntry>): SkillCatalogEntry => ({
  ...like,
  ...more,
  id,
});
const shield = (durationS: number) =>
  ({ kind: 'shield', power: 10, scaling: 1, stat: 'matk', durationS }) as const;
const catalog: SkillCatalog = {
  ...TEST_SKILL_CATALOG,
  skills: {
    'skill.brace': skill('skill.brace', { effects: [{ ...shield(3), holdsStaggerS: 1 }] }),
    'skill.open_wound': skill('skill.open_wound', {
      effects: [
        { kind: 'dot', school: 'physical', power: 4, scaling: 0.1, ticks: 6, intervalS: 1.5 },
      ],
    }),
    'skill.thrown_shield': skill('skill.thrown_shield', {
      effects: [{ kind: 'interrupt', staggerS: 2 }],
    }),
    'skill.light_circle': skill('skill.light_circle', {
      effects: [shield(2.3)],
      ground: {
        ...{ shape: { kind: 'circle', r: 5 }, at: 'self', friends: true },
        ...{ pulses: 6, every_s: 2, max_targets: 5 },
      },
    }),
    'skill.lend_light': skill('skill.lend_light', { effects: [shield(8)] }),
  },
};
const RULES: Record<string, BranchRule> = {
  'skill.open_wound': { kind: 'fallen_passes', within_m: 8, most: 2 },
  'skill.come_here': { kind: 'turned_pulled', stop_m: 1.5, speed_mps: 14 },
  'skill.light_circle': { kind: 'stays_lit', within_m: 30 },
  'skill.lend_light': { kind: 'broken_staggers', stagger_s: 1.5 },
};
/** The ids of the game with rules by the button. */
function guideOf(open: number): BranchGuide {
  const guide = withDeeper(TEST_BRANCH_GUIDE, open);
  for (const { stay, go } of Object.values(guide.classes))
    for (const branch of [stay, go])
      for (const one of branch.deeper ?? []) one.rule = RULES[one.form] ?? one.rule;
  return guide;
}

function setup({ open = 3, own = [] as string[], ownShield = null as string | null } = {}) {
  const places = new Map<number, Spot>([
    [ME, { x: 0, z: 0 }],
    [FRIEND, { x: 12, z: 0 }],
    [STRANGER, { x: 1, z: 1 }],
    [WOLF, { x: 3, z: 0 }],
    [CRAB, { x: 5, z: 0 }],
    [BULL, { x: 30, z: 0 }],
    [CHIEF, { x: 2, z: 0 }],
  ]);
  const now = {
    ownShield,
    marks: [] as GroundMark[],
    used: {} as Record<string, number>,
  };
  const world: RuleSignsWorld = {
    catalog,
    guide: guideOf(open),
    selfId: () => ME,
    ownRule: (form) => (own.includes(form) ? RULES[form]! : null),
    placeOf: (id) => places.get(id) ?? null,
    isOrdinary: (id) => id >= WOLF && id !== CHIEF,
    marks: () => now.marks,
    ownShield: () => now.ownShield,
    usedAgoMs: (form) => now.used[form] ?? null,
  };
  return { signs: new RuleSigns(world), places, now };
}
const event = (more: Partial<CombatEventMessage>): CombatEventMessage => ({
  ...{ src: ME, dst: WOLF, dmg: 5, crit: false, miss: false, killed: false },
  ...more,
});
const tick = (dst: number, more: Partial<CombatEventMessage> = {}) =>
  event({ dst, skill: 'skill.open_wound', periodic: true, ...more });
const effect = (skillId: string, more: Partial<EffectView> = {}): EffectView => ({
  ...{ skillId, kind: 'buff', remainingMs: 8000, totalMs: 8000 },
  ...more,
});

it('asleep and without a rule every list is the very same one', () => {
  const { signs, now } = setup();
  now.ownShield = 'skill.lend_light';
  const blows = [
    tick(WOLF, { killed: true }),
    event({ skill: 'skill.light_circle', heal: true, dst: FRIEND }),
    event({ src: WOLF, dst: ME, absorbed: 4 }),
  ];
  expect(signs.blows(blows, 0)).toBe(blows);
  const list = [effect('skill.light_circle'), effect('skill.lend_light', { stagger: true })];
  expect(signs.effects(ME, list, 0)).toBe(list);
  expect(signs.slid(WOLF, { x: 0, z: 0 }, 100)).toBeNull();
});

describe('Krvavá stopa', () => {
  const own = ['skill.open_wound'];
  const from = (signs: RuleSigns, one: CombatEventMessage, atMs: number) =>
    signs.blows([one], atMs)[0]!.passedFrom ?? null;

  it('the first tick, one interval after the fall, comes from the fallen one', () => {
    const { signs } = setup({ own });
    from(signs, tick(WOLF), 0);
    from(signs, event({ killed: true }), 1000);
    expect(from(signs, tick(CRAB), 2550)).toEqual({ x: 3, z: 0 });
    // The next one is only blood.
    expect(from(signs, tick(CRAB), 4050)).toBeNull();
  });

  it('also when the next one is the target, whose effects are told at once', () => {
    const { signs } = setup({ own });
    signs.effects(WOLF, [effect('skill.open_wound', { kind: 'dot' })], 0);
    from(signs, event({ killed: true }), 700);
    signs.effects(CRAB, [effect('skill.open_wound', { kind: 'dot' })], 750);
    expect(from(signs, tick(CRAB), 2200)).toEqual({ x: 3, z: 0 });
  });

  it('not one he wounded himself, too far away, or beside somebody who did not bleed', () => {
    const { signs } = setup({ own });
    from(signs, tick(WOLF), 0);
    from(signs, event({ killed: true }), 1000);
    expect(from(signs, tick(BULL), 2500)).toBeNull();
    expect(from(signs, tick(CRAB), 3200)).toBeNull();
    const dry = setup({ own }).signs;
    from(dry, event({ killed: true }), 1000);
    expect(from(dry, tick(CRAB), 2500)).toBeNull();
  });

  it('of others only once the ranks are open', () => {
    const seen = (open: number) => {
      const { signs } = setup({ open, own: open === 3 ? own : [] });
      from(signs, tick(WOLF, { src: STRANGER }), 0);
      from(signs, event({ killed: true, src: STRANGER }), 1000);
      return from(signs, tick(CRAB, { src: STRANGER }), 2500);
    };
    expect([seen(3), seen(4)]).toEqual([null, { x: 3, z: 0 }]);
  });
});

describe('Světlo na cestu', () => {
  const light = (source: number, nextAtMs: number, left: number): GroundMark => ({
    ...{ id: 1, source, skillId: 'skill.light_circle', kind: 'pulse', side: 'player', own: false },
    ...{ shape: { kind: 'circle', r: 5 }, x: 0, z: 0, heading: 0, hazard: null, armedAtMs: null },
    ...{ heardAtMs: 0, heardFilled: 0, fullAtMs: 0, goneAtMs: 99_999 },
    pulse: { nextAtMs, everyMs: 2000, left },
  });
  const heal = (src: number, dst: number) =>
    event({ src, dst, skill: 'skill.light_circle', heal: true });
  const lit = (signs: RuleSigns, one: CombatEventMessage, atMs: number) =>
    signs.blows([one], atMs)[0]!.litMs ?? 0;

  it('whomever the own light reaches is lit until the next strike, after the last one nobody', () => {
    const { signs } = setup({ own: ['skill.light_circle'] });
    signs.effects(ME, [effect('skill.light_circle', { remainingMs: 4000 })], 0);
    expect(lit(signs, heal(ME, FRIEND), 0)).toBeGreaterThan(2000);
    expect(lit(signs, heal(ME, STRANGER), 2000)).toBe(2000);
    signs.effects(ME, [], 4000);
    expect(lit(signs, heal(ME, FRIEND), 4000)).toBe(0);
  });

  it('by somebody else only who is healed far from his light, and only once the ranks are open', () => {
    const by = (open: number, dst: number) => {
      const { signs, now } = setup({ open });
      now.marks = [light(STRANGER, 2000, 5)];
      return lit(signs, heal(STRANGER, dst), 2000) > 0;
    };
    expect([by(6, FRIEND), by(6, ME), by(3, FRIEND)]).toEqual([true, false, false]);
  });

  it('the list of effects says it of the own character and the target', () => {
    const { signs } = setup({ own: ['skill.light_circle'] });
    expect(signs.effects(ME, [effect('skill.light_circle')], 0)).toMatchObject([{ lit: true }]);
  });
});

describe('Oslnění', () => {
  const broke = (signs: RuleSigns, dst: number, more: Partial<CombatEventMessage> = {}) =>
    signs.blows([event({ src: WOLF, dst, absorbed: 9, ...more })], 1000)[0]!.breaks ?? null;
  const own = ['skill.lend_light'];

  it('the own light round the own character: whichever of the two it was', () => {
    const { signs, now } = setup({ own });
    expect(broke(signs, ME)).toBeNull();
    for (now.ownShield of ['skill.lend_light', 'skill.light_circle'])
      expect(broke(signs, ME)).toBe('skill.lend_light');
    now.ownShield = 'skill.rune_shield';
    expect(broke(signs, ME)).toBeNull();
  });

  it('not while it holds, not by poison, a miss or the ground, not for a strong one', () => {
    const { signs } = setup({ own, ownShield: 'skill.lend_light' });
    expect(broke(signs, ME, { dmg: 0 })).toBeNull();
    expect(broke(signs, ME, { periodic: true })).toBeNull();
    expect(broke(signs, ME, { miss: true })).toBeNull();
    expect(broke(signs, ME, { hazard: 'ember' })).toBeNull();
    expect(broke(signs, ME, { src: CHIEF })).toBeNull();
  });

  it('round a friend while the own light can still be there', () => {
    const { signs, now } = setup({ own });
    expect(broke(signs, FRIEND)).toBeNull();
    now.used = { 'skill.lend_light': 5000 };
    expect(broke(signs, FRIEND)).toBe('skill.lend_light');
    // It lies round the own character, so it is not the friend's.
    now.ownShield = 'skill.lend_light';
    expect(broke(signs, FRIEND)).toBeNull();
    now.used = { 'skill.lend_light': 8500 };
    now.ownShield = null;
    expect(broke(signs, FRIEND)).toBeNull();
    signs.blows([event({ dst: FRIEND, skill: 'skill.light_circle', heal: true })], 500);
    expect(broke(signs, FRIEND)).toBe('skill.lend_light');
  });

  it('a stagger its skill cannot make is drawn as a stagger, any other as before', () => {
    const { signs } = setup({ own });
    const list = ['skill.lend_light', 'skill.thrown_shield', 'skill.brace'].map((id) =>
      effect(id, { kind: 'debuff', stagger: true }),
    );
    expect(signs.effects(WOLF, list, 0).map(({ dazed }) => dazed ?? false)).toEqual([
      ...[true, false, false],
    ]);
  });
});

describe('Rovnou sem', () => {
  it('who comes sliding faster than anybody runs leaves dust once, who runs leaves none', () => {
    const { signs } = setup({ own: ['skill.come_here'] });
    expect(signs.slid(WOLF, { x: 8, z: 0 }, 0)).toBeNull();
    signs.effects(ME, [effect('skill.come_here')], 100);
    signs.slid(WOLF, { x: 8, z: 0 }, 100);
    signs.slid(CRAB, { x: 8, z: 0 }, 100);
    const dust = signs.slid(WOLF, { x: 6.6, z: 0 }, 200);
    expect(dust).toMatchObject({ form: 'skill.come_here', x: 8, z: 0 });
    expect(dust!.heading).toBeCloseTo(-Math.PI / 2);
    expect(signs.slid(WOLF, { x: 5, z: 0 }, 300)).toBeNull();
    expect(signs.slid(CRAB, { x: 7.5, z: 0 }, 200)).toBeNull();
    expect(signs.slid(BULL, { x: 5, z: 0 }, 900)).toBeNull();
    expect(signs.slid(BULL, { x: 1, z: 0 }, 1000)).toBeNull();
  });
});
