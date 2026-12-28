import type { SkillCatalog, SkillCatalogEntry } from '@ronnage/content-schema';
import type { CombatEventMessage } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import type { GroundMark } from '../fights/ground-marks';
import { TEST_SKILL_CATALOG } from '../skills/catalog';
import { heaviestBlow, type MarkBlows } from './mark-blows';
import { markBlowsOf } from './mark-blows-build';
import { holdsNow, RuneCount } from './moments';

const like = TEST_SKILL_CATALOG.skills['skill.heavy_blow']!;
const skill = (id: string, more: Partial<SkillCatalogEntry>): SkillCatalogEntry => ({
  ...like,
  ...more,
  id,
});
const magic = { kind: 'damage', school: 'magic', power: 10, scaling: 1 } as const;
const circle = { shape: { kind: 'circle', r: 3 }, at: 'self' } as const;
const catalog: SkillCatalog = {
  ...TEST_SKILL_CATALOG,
  skills: {
    'skill.spark': skill('skill.spark', { effects: [magic] }),
    'skill.frost': skill('skill.frost', { effects: [magic] }),
    'skill.hush': skill('skill.hush', { effects: [magic] }),
    'skill.trap': skill('skill.trap', { effects: [magic], ground: circle }),
    'skill.chain': skill('skill.chain', {
      effects: [{ ...magic, jump: { range_m: 8, shares: [0.7, 0.5] } }],
    }),
    'skill.club': like,
    'skill.bolt': skill('skill.bolt', {
      effects: [{ ...magic, perRune: { within_s: 8, share: 0.35, max: 3 } }],
    }),
    'skill.hold': skill('skill.hold', {
      effects: [
        { kind: 'shield', power: 40, scaling: 1, stat: 'pdef', durationS: 3, holdsStaggerS: 1.5 },
      ],
    }),
    'skill.plain': skill('skill.plain', {
      effects: [{ kind: 'shield', power: 900, scaling: 1, stat: 'pdef', durationS: 8 }],
    }),
    'skill.share': skill('skill.share', {
      effects: [{ ...magic, power: 0, scaling: 0, hpShare: 0.22 }],
      ground: circle,
    }),
    'skill.great': skill('skill.great', {
      effects: [{ ...magic, power: 0, scaling: 0, hpShare: 0.45 }],
      ground: circle,
    }),
    'skill.stomp': skill('skill.stomp', {
      effects: [{ kind: 'damage', school: 'physical', power: 60, scaling: 1 }],
      ground: circle,
    }),
    'skill.stranger': skill('skill.stranger', { effects: [magic], ground: circle }),
  },
};

describe('points of the runes', () => {
  const blow = (skillId: string, more: Partial<CombatEventMessage> = {}): CombatEventMessage => ({
    ...{ src: 1, dst: 9, skill: skillId, dmg: 5, crit: false, miss: false, killed: false },
    ...more,
  });
  const after = (...blows: (readonly [CombatEventMessage, number])[]) => {
    const runes = new RuneCount(catalog);
    for (const [event, atMs] of blows) runes.hit(event, atMs);
    return (target: number | null, nowMs: number) => runes.of('skill.bolt', target, nowMs);
  };

  it('every different rune of the last eight seconds, at most three', () => {
    const of = after(
      [blow('skill.spark'), 0],
      [blow('skill.spark'), 1000],
      [blow('skill.frost'), 2000],
      [blow('skill.hush'), 3000],
      [blow('skill.trap'), 4000],
    );
    expect(of(9, 4000)).toBe(3);
    expect(of(9, 10_500)).toBe(2);
    expect(of(9, 13_000)).toBe(0);
    expect(of(8, 4000)).toBe(0);
    expect(of(null, 4000)).toBe(0);
  });

  it('a chain counts for the enemy it was thrown at, whomever it jumps to, and leads nowhere when it missed him', () => {
    const chain = (atMs: number, first = 9, miss = false) =>
      [
        blow('skill.chain', { dst: first, miss }),
        blow('skill.chain', { dst: 8 }),
        blow('skill.chain', { dst: 7 }),
      ].map((event) => [event, atMs] as const);
    const of = after([blow('skill.frost'), 0], ...chain(1000));
    expect([of(9, 1000), of(8, 1000), of(7, 1000)]).toEqual([2, 0, 0]);
    expect(after([blow('skill.frost'), 0], ...chain(1000, 9, true))(9, 1000)).toBe(1);
    // Thrown at somebody else it begins anew.
    const other = after([blow('skill.frost'), 0], ...chain(1000, 6));
    expect([other(9, 1000), other(6, 1000)]).toEqual([0, 1]);
  });

  it('what hits by hand, misses, heals or burns on does not count', () => {
    const of = after(
      [blow('skill.club'), 0],
      [blow('skill.spark', { miss: true }), 0],
      [blow('skill.frost', { periodic: true }), 0],
      [blow('skill.hush', { heal: true }), 0],
      [{ src: 1, dst: 9, dmg: 5, crit: false, miss: false, killed: false }, 0],
    );
    expect(of(9, 0)).toBe(0);
  });

  it('the blow that counts them uses them up, one at somebody else begins anew, a trap does not', () => {
    const used = after([blow('skill.spark'), 0], [blow('skill.bolt'), 100]);
    expect(used(9, 200)).toBe(0);
    const trapped = after([blow('skill.spark'), 0], [blow('skill.trap', { dst: 8 }), 100]);
    expect(trapped(9, 200)).toBe(1);
    expect(trapped(8, 200)).toBe(0);
    const other = after([blow('skill.spark'), 0], [blow('skill.frost', { dst: 8 }), 100]);
    expect(other(9, 200)).toBe(0);
    expect(other(8, 200)).toBe(1);
  });

  it('a rune counts only while it still counts when the blow lands, not when it is begun', () => {
    const slow = { ...catalog.skills['skill.bolt']!, castTimeS: 1 };
    const runes = new RuneCount({
      ...catalog,
      skills: { ...catalog.skills, 'skill.bolt': slow },
    });
    runes.hit(blow('skill.spark'), 0);
    runes.hit(blow('skill.frost'), 3000);
    expect(runes.of('skill.bolt', 9, 6900)).toBe(2);
    // Begun now it lands after 8.5 s: the first one is over by then.
    expect(runes.of('skill.bolt', 9, 7500)).toBe(1);
    // In the middle of the cast what counts is its end.
    expect(runes.of('skill.bolt', 9, 7500, 300)).toBe(2);
  });

  it('P6: one rune is all of them while the own buff lasts until the blow, none stays none', () => {
    const slow = { ...catalog.skills['skill.bolt']!, castTimeS: 1 };
    const runes = new RuneCount({ ...catalog, skills: { ...catalog.skills, 'skill.bolt': slow } });
    const rules = { oneRuneUntilMs: 5000, swiftUntilMs: 0 };
    const of = (nowMs: number, now = rules, landsInMs?: number) =>
      runes.of('skill.bolt', 9, nowMs, landsInMs, now);
    expect(of(0)).toBe(0);
    runes.hit(blow('skill.spark'), 0);
    expect(of(100)).toBe(3);
    // Begun now it would land after the buff; in the middle of the cast it still comes in time.
    expect(of(4500)).toBe(1);
    expect(of(4500, rules, 300)).toBe(3);
    // A cast that lands at once does, too.
    expect(of(4500, { ...rules, swiftUntilMs: 9000 })).toBe(3);
  });

  it('P6: a rune still counts for a blow that lands at once', () => {
    const slow = { ...catalog.skills['skill.bolt']!, castTimeS: 1 };
    const runes = new RuneCount({ ...catalog, skills: { ...catalog.skills, 'skill.bolt': slow } });
    runes.hit(blow('skill.spark'), 0);
    const of = (swiftUntilMs: number) =>
      runes.of('skill.bolt', 9, 7500, undefined, { oneRuneUntilMs: 0, swiftUntilMs });
    expect([of(0), of(8000), of(7000)]).toEqual([0, 1, 0]);
  });

  it('other buttons count none', () => {
    expect(new RuneCount(catalog).of('skill.spark', 9, 0)).toBeNull();
  });
});

const { combat, skills } = {
  combat: { defense_constant: 50, damage_variance: 0.15, min_damage: 1, miss_chance: 0.05 },
  skills: { miss_chance: 0.05, magic_crit_chance: 0.05 },
};
const blows = {
  rules: { combat, skills },
  attack: { 'skill.stomp': 40, 'skill.share': 0 },
} as unknown as MarkBlows;
/** Shield of 40 + 160 = 200 points. */
const body = { maxHp: 600, pdef: 160, mdef: 50, matk: 0 };

describe('the shield that holds whole marks', () => {
  const mark = (skillId: string, more: Partial<GroundMark> = {}): GroundMark => ({
    ...{ id: 1, source: 5, skillId, kind: 'warning', side: 'mob', own: false, x: 0, z: 0 },
    ...{ shape: { kind: 'circle', r: 3 }, heading: 0, hazard: null, armedAtMs: null },
    ...{ heardAtMs: 0, heardFilled: 0, fullAtMs: 2000, goneAtMs: 2400 },
    ...more,
  });
  const at = { x: 1, z: 0 };
  const calls = (marks: GroundMark[], nowMs = 500, form = 'skill.hold', where = at) =>
    holdsNow(catalog, blows, form, body, where, marks, nowMs);

  it('calls while he stands in one that it can hold', () => {
    expect(calls([])).toBe(false);
    expect(calls([mark('skill.share')])).toBe(true);
    expect(calls([mark('skill.share')], 500, 'skill.hold', { x: 9, z: 0 })).toBe(false);
    expect(calls([mark('skill.share', { side: 'player' })])).toBe(false);
    expect(calls([mark('skill.share')], 500, 'skill.plain')).toBe(false);
    expect(holdsNow(catalog, blows, 'skill.hold', null, at, [mark('skill.share')], 500)).toBe(
      false,
    );
    expect(holdsNow(catalog, blows, 'skill.hold', body, null, [mark('skill.share')], 500)).toBe(
      false,
    );
  });

  it('never for one that is too big, nor for two that are too much together', () => {
    // 45 % of 600 are 270 points.
    expect(calls([mark('skill.great')])).toBe(false);
    expect(calls([mark('skill.share'), mark('skill.great', { id: 2 })])).toBe(false);
    expect(calls([mark('skill.share'), mark('skill.share', { id: 2 })])).toBe(false);
  });

  it('not before its three seconds reach the blow', () => {
    const late = mark('skill.share', { fullAtMs: 3400, goneAtMs: 3700 });
    expect(calls([late], 0)).toBe(false);
    expect(calls([late], 700)).toBe(true);
    // One that comes later is another matter.
    expect(calls([mark('skill.share'), mark('skill.great', { id: 2, fullAtMs: 6000 })])).toBe(true);
  });

  it('not any more once a press would come after the blow (the mark is full one way there and back before it)', () => {
    const slow = mark('skill.share', { fullAtMs: 2000, goneAtMs: 2500 });
    expect(calls([slow], 1900)).toBe(true);
    expect(calls([slow], 2050)).toBe(false);
  });

  it('a mark that strikes again counts with its next blow, a trap and embers never', () => {
    const pulse = { nextAtMs: 1000, everyMs: 5000, left: 2 };
    const again = mark('skill.share', { kind: 'pulse', pulse, fullAtMs: 6000 });
    expect(calls([again], 0)).toBe(true);
    expect(calls([again], 1500)).toBe(false);
    expect(calls([again], 4000)).toBe(true);
    expect(calls([again], 6500)).toBe(false);
    expect(calls([mark('skill.share', { kind: 'patch' })])).toBe(false);
    expect(calls([mark('skill.share', { kind: 'trap', armedAtMs: 0 })])).toBe(false);
  });

  it('a blow by attack counts with the strongest creature and the worst of its spread', () => {
    // (60 + 40) * 50 / 210 * 1.15
    expect(heaviestBlow(catalog.skills['skill.stomp'], blows, body)).toBe(27);
    expect(calls([mark('skill.stomp')])).toBe(true);
    // Nobody has it, so nobody can say.
    expect(heaviestBlow(catalog.skills['skill.stranger'], blows, body)).toBeNull();
    expect(calls([mark('skill.stranger')])).toBe(false);
    expect(calls([mark('skill.gone')])).toBe(false);
  });
});

it('the build looks for the strongest creature of every mark', () => {
  const damage = { kind: 'damage', school: 'physical', power: 1, scaling: 1 };
  const bundle = {
    balance: { combat, skills },
    skills: {
      'skill.stomp': { ground: {}, effects: [damage] },
      'skill.share': { ground: {}, effects: [{ ...damage, hp_share: 0.2 }] },
      'skill.claw': { effects: [damage] },
    },
    mobs: {
      'mob.a': { skills: ['skill.stomp', 'skill.claw'], stats: { patk: 40, matk: 90 } },
      'mob.b': { skills: ['skill.stomp', 'skill.share'], stats: { patk: 60, matk: 0 } },
      'mob.c': { stats: { patk: 900, matk: 0 } },
    },
  } as unknown as Parameters<typeof markBlowsOf>[0];
  expect(markBlowsOf(bundle)).toEqual({ rules: { combat, skills }, attack: { 'skill.stomp': 60 } });
});
