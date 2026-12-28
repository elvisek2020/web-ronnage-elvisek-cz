/** R2.1 (docs/milestones/R2.md §2, §3): what the schema lets a skill say about marks, interrupts, shields and areas. */
import { describe, expect, it } from 'vitest';
import { MarkRulesSchema, MarkShapeSchema, SkillGroundSchema } from './marks';
import { skillCatalogOf } from './skill-catalog';
import { SkillSchema } from './skills';

const damage = { kind: 'damage', school: 'physical', power: 180, scaling: 1 };
const sweep = {
  id: 'skill.test_sweep',
  name_key: 'skill.test_sweep.name',
  desc_key: 'skill.test_sweep.desc',
  icon: 'strike',
  level_required: 1,
  mp_cost: 0,
  cooldown_s: 8,
  cast_time_s: 2,
  range_m: 6,
  target: 'enemy',
  ground: { shape: { kind: 'cone', r: 6, deg: 90 }, at: 'self' },
  effects: [damage],
};
/** "" = accepted, else the paths that were refused. */
const refused = (skill: object) =>
  SkillSchema.safeParse(skill)
    .error?.issues.map(({ path }) => path.join('.'))
    .join(' ') ?? '';
const own = { target: 'self', range_m: 0, cast_time_s: 0, ground: undefined };

describe('shapes', () => {
  it('are the four of R2.1 and the flood of V1, each with its own measures', () => {
    for (const shape of [
      { kind: 'circle', r: 3 },
      { kind: 'cone', r: 7, deg: 100 },
      { kind: 'line', len: 16, w: 3 },
      { kind: 'ring', inner: 5, r: 12 },
      { kind: 'flood', r: 30 },
    ]) {
      expect(MarkShapeSchema.parse(shape)).toEqual(shape);
      expect(MarkShapeSchema.safeParse({ ...shape, extra: 1 }).success).toBe(false);
    }
    expect(MarkShapeSchema.safeParse({ kind: 'ring', inner: 5, r: 5 }).success).toBe(false);
    expect(MarkShapeSchema.safeParse({ kind: 'cone', r: 5, deg: 200 }).success).toBe(false);
    expect(MarkShapeSchema.safeParse({ kind: 'outside', r: 5 }).success).toBe(false);
  });

  it('R2.4: near the target lies the middle of a ring, and says how near', () => {
    const ok = (ground: object) => SkillGroundSchema.safeParse(ground).success;
    const ring = { kind: 'ring', inner: 4, r: 36 };
    expect(ok({ shape: ring, at: 'near', near_m: 9 })).toBe(true);
    expect(ok({ shape: ring, at: 'near' })).toBe(false);
    expect(ok({ shape: ring, at: 'self', near_m: 9 })).toBe(false);
    expect(ok({ shape: { kind: 'circle', r: 4 }, at: 'near', near_m: 9 })).toBe(false);
  });

  it('only a circle lies at the target; a trap has both of its times', () => {
    const ok = (ground: object) => SkillGroundSchema.safeParse(ground).success;
    const circle = { kind: 'circle', r: 2.5 };
    expect(ok({ shape: circle, at: 'target', leaves: { hazard: 'ember', s: 4 } })).toBe(true);
    expect(ok({ shape: { kind: 'line', len: 9, w: 3 }, at: 'target' })).toBe(false);
    expect(ok({ shape: circle, at: 'self', arm_s: 1, wait_s: 20 })).toBe(true);
    expect(ok({ shape: circle, at: 'self', arm_s: 1 })).toBe(false);
    expect(ok({ shape: circle, at: 'self', wait_s: 20 })).toBe(false);
  });
});

describe('V1: crusts and floods (ADR 0096)', () => {
  const at = 'self';
  const refusedAt = (ground: object) =>
    SkillGroundSchema.safeParse(ground)
      .error?.issues.map(({ path }) => path.join('.'))
      .join(' ') ?? '';
  const hardens = { r: 3, s: 45, most: 5 };
  const glow = { hazard: 'ember', hp_pct_per_s: 0.04, s: 8, carries_s: 4 };
  const flood = { kind: 'flood', r: 30 };

  it('every blow that strikes once may leave a crust', () => {
    for (const shape of [
      { kind: 'circle', r: 3 },
      { kind: 'cone', r: 7, deg: 100 },
      { kind: 'line', len: 14, w: 3 },
    ])
      expect(refusedAt({ shape, at, hardens })).toBe('');
    const circle = { shape: { kind: 'circle', r: 3 }, at, hardens };
    expect(refusedAt({ ...circle, shape: { kind: 'ring', inner: 4, r: 9 } })).toBe('hardens');
    expect(refusedAt({ ...circle, leaves: { hazard: 'ember', s: 4 } })).toBe('hardens');
    expect(refusedAt({ ...circle, arm_s: 1, wait_s: 20 })).toBe('hardens');
    expect(refusedAt({ ...circle, pulses: 3, every_s: 1 })).toBe('hardens');
  });

  it('a flood has a glow of its own, and nothing else has one', () => {
    expect(refusedAt({ shape: flood, at, glow })).toBe('');
    expect(refusedAt({ shape: flood, at })).toBe('glow');
    expect(refusedAt({ shape: { kind: 'circle', r: 3 }, at, glow })).toBe('glow');
    expect(refusedAt({ shape: flood, at: 'target', glow })).toBe('at');
    expect(refusedAt({ shape: flood, at, glow, hardens })).toBe('hardens');
    expect(refusedAt({ shape: flood, at, glow, leaves: { hazard: 'ember', s: 4 } })).toBe('shape');
    expect(refusedAt({ shape: flood, at, glow, max_targets: 3 })).toBe('shape');
  });

  it('never asks for a third crust', () => {
    expect(refusedAt({ shape: flood, at, glow: { ...glow, s: 8.1 } })).toBe('glow.s');
  });
});

describe('a skill with a mark', () => {
  it('has a warning: the cast, or the arming of a trap', () => {
    expect(refused(sweep)).toBe('');
    expect(refused({ ...sweep, cast_time_s: 0 })).toBe('ground');
    const shape = { kind: 'circle', r: 2.5 };
    const trap = { ...sweep, ...own, ground: { shape, at: 'self', arm_s: 1, wait_s: 20 } };
    const root = { kind: 'debuff', root: true, duration_s: 3 };
    expect(refused({ ...trap, effects: [damage, root] })).toBe('');
    expect(refused({ ...trap, cast_time_s: 2 })).toBe('ground');
  });

  it('R2.4: takes a share of the health instead of its numbers, and only as a mark', () => {
    const share = { ...damage, power: 0, scaling: 0, hp_share: 0.22 };
    expect(refused({ ...sweep, effects: [share] })).toBe('');
    expect(refused({ ...sweep, effects: [{ ...share, power: 5 }] })).toBe('effects.0.hp_share');
    expect(refused({ ...sweep, effects: [{ ...share, hp_share: 0.5 }] })).toBe(
      'effects.0.hp_share',
    );
    const blow = { ...sweep, ground: undefined, effects: [share] };
    expect(refused({ ...blow, cast_time_s: 1.8, interruptible: true })).toBe('effects.0.hp_share');
    // HN, PV1: an instant one nobody casts; who may have it says content-build.
    expect(refused({ ...blow, cast_time_s: 0 })).toBe('');
  });

  it('hits enemies only, and lies at a target only when it has one', () => {
    const heal = { kind: 'heal', power: 5, scaling: 0 };
    expect(refused({ ...sweep, effects: [damage, heal] })).toBe('effects.1.kind');
    expect(refused({ ...sweep, effects: [damage, { ...heal, on: 'self' }] })).toBe('');
    const at = { shape: { kind: 'circle', r: 3 }, at: 'target' };
    expect(refused({ ...sweep, ground: at })).toBe('');
    expect(refused({ ...sweep, target: 'self', range_m: 0, ground: at })).toBe('ground.at');
  });
});

describe('the other new kinds', () => {
  it('interrupt needs an enemy, `interruptible` a cast', () => {
    const slam = { ...sweep, cast_time_s: 0, ground: undefined };
    const interrupt = { kind: 'interrupt', stagger_s: 2 };
    expect(refused({ ...slam, effects: [damage, interrupt] })).toBe('');
    expect(refused({ ...slam, ...own, effects: [interrupt] })).toBe('effects.0.kind');
    expect(refused({ ...slam, interruptible: true })).toBe('interruptible');
    expect(refused({ ...slam, cast_time_s: 2.5, interruptible: true })).toBe('');
  });

  it('shield and cleanse are for the caster or an ally', () => {
    const shield = { kind: 'shield', power: 20, scaling: 0.6, stat: 'pdef', duration_s: 8 };
    const cleanse = { kind: 'cleanse', what: ['root', 'slow'], immune_s: 4 };
    expect(refused({ ...sweep, ...own, effects: [cleanse, shield] })).toBe('');
    expect(refused({ ...sweep, ground: undefined, effects: [cleanse, shield] })).toBe(
      'effects.0.kind effects.1.kind',
    );
    expect(refused({ ...sweep, ...own, effects: [{ ...cleanse, what: [] }] })).not.toBe('');
  });

  it('damage around the caster needs an area; an area needs the caster', () => {
    const area = { kind: 'cone', r: 3.5, deg: 140, max_targets: 4 };
    expect(refused({ ...sweep, ...own, effects: [damage] })).toBe('effects.0.kind');
    expect(refused({ ...sweep, ...own, effects: [{ ...damage, area }] })).toBe('');
    expect(refused({ ...sweep, effects: [{ ...damage, area }] })).toBe('effects.0.area');
  });

  it('dash goes to an enemy, also along a mark', () => {
    const dash = { kind: 'dash', min_m: 4, stop_m: 1.6, speed_mps: 18 };
    const line = { shape: { kind: 'line', len: 14, w: 3 }, at: 'self' };
    expect(refused({ ...sweep, ground: line, effects: [dash, damage] })).toBe('');
    expect(refused({ ...sweep, cast_time_s: 0, ground: undefined, effects: [dash] })).toBe('');
    // Nobody could tell where a run along a cone goes.
    expect(refused({ ...sweep, effects: [dash, damage] })).toBe('effects.0.kind');
    expect(refused({ ...sweep, ...own, effects: [dash] })).toBe('effects.0.kind');
    expect(refused({ ...sweep, ground: line, effects: [{ ...dash, min_m: 1 }] })).toBe(
      'effects.0.min_m',
    );
  });
});

it('the rules of the warning are all there or none', () => {
  const rules = {
    grace_m: 0.3,
    network_ms: 200,
    tick_ms: 100,
    reaction_ms: 600,
    reserve_ms: 200,
    min_warn_s: 1.5,
    min_warn_plain_s: 2,
    max_way_out_m: 8,
  };
  expect(MarkRulesSchema.parse(rules)).toEqual(rules);
  // V1: only a content with crusts needs theirs.
  const crusts = { breaks_m: 2.5, clods: { r: 3, near_m: 6, hop_m: 2 } };
  expect(MarkRulesSchema.parse({ ...rules, crusts })).toEqual({ ...rules, crusts });
  const { grace_m: _grace, ...rest } = rules;
  expect(MarkRulesSchema.safeParse(rest).success).toBe(false);
});

it('the catalog of the client carries them, and nothing new for a skill without', () => {
  const area = { kind: 'circle', r: 4, max_targets: 6 };
  const kinds = [
    { ...damage, area },
    { kind: 'shield', power: 20, scaling: 0.6, stat: 'matk', duration_s: 10 },
    { kind: 'cleanse', what: ['root'] },
  ];
  const parse = (id: string, extra: object) =>
    SkillSchema.parse({ ...sweep, id: `skill.${id}`, ...extra });
  const { skills } = skillCatalogOf({
    skills: {
      'skill.a': parse('a', { interruptible: true }),
      'skill.b': parse('b', { ...own, effects: kinds }),
    },
    classes: {},
    balance: { skills: { gcd_s: 1, hotbar_slots: 20 } },
  });
  expect(skills['skill.a']).toMatchObject({ interruptible: true, ground: sweep.ground });
  expect(skills['skill.b']).not.toHaveProperty('ground');
  expect(skills['skill.b']).not.toHaveProperty('interruptible');
  expect(skills['skill.b']?.effects).toEqual([
    { kind: 'damage', school: 'physical', power: 180, scaling: 1, area },
    { kind: 'shield', power: 20, scaling: 0.6, stat: 'matk', durationS: 10 },
    { kind: 'cleanse', what: ['root'], immuneS: 0 },
  ]);
});
