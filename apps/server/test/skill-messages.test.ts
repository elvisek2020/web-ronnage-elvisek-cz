import { CAST_INTERRUPT_REASONS, SKILL_REJECT_REASONS } from '@ronnage/protocol';
import { type ActiveEffect, SKILLS_ERRORS } from '@ronnage/sim';
import { describe, expect, it } from 'vitest';
import {
  castEndMessageOf,
  castMessageOf,
  castProjectionOf,
  carriedCooldownsOf,
  cooldownSnapshotAt,
  cooldownsMessageOf,
  effectsDigest,
  effectsMessageOf,
  effectViewOf,
  freshSkillSent,
  knownSkillsChanged,
  periodicEventOf,
  resumedCastMessageOf,
  skillHealEventOf,
  skillHitEventOf,
  skillLabelOf,
  skillRejectedMessage,
  skillRejectReasonOf,
  skillsMessageOf,
} from '../src/rooms/skill-messages';
import { combatEventOf } from '../src/rooms/combat-messages';
import { burnEventOf } from '../src/rooms/zone-hazards';

/** An active effect with plausible defaults (a 10 s pdef buff applied at t = 1000). */
function effect(overrides: Partial<ActiveEffect> = {}): ActiveEffect {
  return {
    skillId: 'skill.iron_skin',
    index: 0,
    kind: 'buff',
    source: 7,
    durationMs: 10_000,
    modifiers: [{ stat: 'pdef', factor: 1.35 }],
    root: false,
    perTick: 0,
    ticks: 0,
    intervalMs: 0,
    key: 'skill.iron_skin#0',
    appliedAtMs: 1000,
    expiresAtMs: 11_000,
    nextTickMs: Infinity,
    ticksLeft: 0,
    ...overrides,
  };
}

describe('skill_rejected', () => {
  it('maps every sim reason with a protocol twin 1:1 and the rest to invalid', () => {
    for (const code of Object.values(SKILLS_ERRORS)) {
      const expected = Object.hasOwn(SKILL_REJECT_REASONS, code) ? code : 'invalid';
      expect(skillRejectReasonOf(code)).toBe(expected);
    }
    expect(skillRejectReasonOf(SKILLS_ERRORS.invalid_actor)).toBe('invalid');
    expect(skillRejectReasonOf(SKILLS_ERRORS.invalid_payload)).toBe('invalid');
    expect(skillRejectReasonOf('not_implemented')).toBe('invalid');
    expect(skillRejectReasonOf('toString')).toBe('invalid');
  });

  it('covers every protocol reason except invalid from the sim side', () => {
    const fromSim = new Set(Object.values(SKILLS_ERRORS).map(skillRejectReasonOf));
    for (const reason of Object.keys(SKILL_REJECT_REASONS))
      expect(fromSim.has(reason as never)).toBe(true);
  });

  it('attaches the i18n key and echoes seq only when given', () => {
    expect(skillRejectedMessage('skill.heavy_blow', SKILLS_ERRORS.cooldown, 12)).toEqual({
      skillId: 'skill.heavy_blow',
      reason: 'cooldown',
      i18nKey: 'error.skill_cooldown',
      seq: 12,
    });
    expect(skillRejectedMessage('skill.heavy_blow', SKILLS_ERRORS.out_of_range)).toEqual({
      skillId: 'skill.heavy_blow',
      reason: 'out_of_range',
      i18nKey: 'error.skill_out_of_range',
    });
    expect(skillRejectedMessage('skill.x', 'invalid_actor', 0).seq).toBe(0);
    // R2.2: out of range, because no straight way leads there; the rest has reasons of its own.
    expect(skillRejectedMessage('skill.charge', SKILLS_ERRORS.no_run, 3)).toEqual({
      skillId: 'skill.charge',
      reason: 'out_of_range',
      i18nKey: 'error.skill_no_run',
      seq: 3,
    });
    // A creature that is still getting up.
    expect(skillRejectedMessage('skill.charge', SKILLS_ERRORS.not_risen, 4)).toEqual({
      skillId: 'skill.charge',
      reason: 'invalid_target',
      i18nKey: 'error.target_not_risen',
      seq: 4,
    });
    // A heal for somebody who has to fight alone.
    expect(skillRejectedMessage('skill.mend', SKILLS_ERRORS.fights_alone)).toEqual({
      skillId: 'skill.mend',
      reason: 'invalid_target',
      i18nKey: 'error.target_fights_alone',
    });
    for (const reason of ['too_close', 'not_yet'] as const) {
      expect(skillRejectedMessage('skill.x', SKILLS_ERRORS[reason])).toMatchObject({
        reason,
        i18nKey: `error.skill_${reason}`,
      });
    }
  });

  it('labels metrics only with content skill ids', () => {
    const content = { skills: { 'skill.spark_rune': {} } } as never;
    expect(skillLabelOf('skill.spark_rune', content)).toBe('skill.spark_rune');
    expect(skillLabelOf('skill.made_up_by_a_client', content)).toBe('unknown');
    expect(skillLabelOf('constructor', content)).toBe('unknown');
    expect(skillLabelOf(undefined, content)).toBe('unknown');
  });
});

describe('skills / cooldowns diff', () => {
  it('starts fresh: everything is sent on the next step', () => {
    expect(freshSkillSent()).toEqual({
      known: null,
      cooldownsDirty: true,
      effectsSelf: null,
      effectsTarget: null,
    });
  });

  it('detects changes of the known list (order matters, null = never sent)', () => {
    expect(knownSkillsChanged(null, [])).toBe(true);
    expect(knownSkillsChanged([], [])).toBe(false);
    expect(knownSkillsChanged(['a', 'b'], ['a', 'b'])).toBe(false);
    expect(knownSkillsChanged(['a'], ['a', 'b'])).toBe(true);
    expect(knownSkillsChanged(['b', 'a'], ['a', 'b'])).toBe(true);
  });

  it('copies the known list and the cooldown snapshot', () => {
    const known = ['skill.a'];
    const message = skillsMessageOf(known);
    known.push('skill.b');
    expect(message).toEqual({ known: ['skill.a'] });

    const snapshot = {
      gcdMs: 400,
      gcdTotalMs: 1000,
      entries: [{ skillId: 'skill.a', remainingMs: 5600, totalMs: 6000 }],
    };
    const cooldowns = cooldownsMessageOf(snapshot);
    expect(cooldowns).toEqual(snapshot);
    expect(cooldowns.entries[0]).not.toBe(snapshot.entries[0]);
    expect(cooldownsMessageOf({ gcdMs: 0, gcdTotalMs: 0, entries: [] })).toEqual({
      gcdMs: 0,
      gcdTotalMs: 0,
      entries: [],
    });
  });
});

describe('cast messages', () => {
  it('builds cast from cast_started, seq 0 = none', () => {
    expect(
      castMessageOf({ entity: 3, skillId: 'skill.spark_rune', target: 9, castMs: 1500, seq: 4 }),
    ).toEqual({ skillId: 'skill.spark_rune', targetId: 9, castMs: 1500, seq: 4 });
    expect(
      castMessageOf({ entity: 3, skillId: 'skill.spark_rune', target: 3, castMs: 1500, seq: 0 }),
    ).toEqual({ skillId: 'skill.spark_rune', targetId: 3, castMs: 1500 });
  });

  it('re-announces a running cast with the time left', () => {
    const cast = { skillId: 'skill.rune_burst', target: 9, startedMs: 1000, endsMs: 3500, seq: 2 };
    expect(resumedCastMessageOf(cast, 2000)).toEqual({
      skillId: 'skill.rune_burst',
      targetId: 9,
      castMs: 1500,
      seq: 2,
    });
    expect(resumedCastMessageOf({ ...cast, seq: 0 }, 4000)).toEqual({
      skillId: 'skill.rune_burst',
      targetId: 9,
      castMs: 0,
    });
  });

  it('builds cast_end with a reason only when interrupted', () => {
    expect(
      castEndMessageOf({ entity: 3, skillId: 'skill.spark_rune', result: 'completed' }),
    ).toEqual({ skillId: 'skill.spark_rune', result: 'completed' });
    for (const reason of CAST_INTERRUPT_REASONS) {
      expect(
        castEndMessageOf({ entity: 3, skillId: 'skill.spark_rune', result: 'interrupted', reason }),
      ).toEqual({ skillId: 'skill.spark_rune', result: 'interrupted', reason });
    }
    expect(
      castEndMessageOf({
        entity: 3,
        skillId: 'skill.spark_rune',
        result: 'completed',
        reason: 'moved',
      }),
    ).toEqual({ skillId: 'skill.spark_rune', result: 'completed' });
  });

  it('projects the cast into casting/castMs (full length, uint16)', () => {
    expect(castProjectionOf(null)).toEqual({ casting: '', castMs: 0 });
    expect(
      castProjectionOf({ skillId: 'skill.a', target: 1, startedMs: 500, endsMs: 2000, seq: 0 }),
    ).toEqual({ casting: 'skill.a', castMs: 1500 });
    expect(
      castProjectionOf({ skillId: 'skill.a', target: 1, startedMs: 0, endsMs: 1e6, seq: 0 }).castMs,
    ).toBe(0xffff);
  });
});

describe('effects messages', () => {
  it('digests keys and times, independent of order and of the clock', () => {
    const a = effect();
    const b = effect({ key: 'skill.frost_rune#1', skillId: 'skill.frost_rune', kind: 'debuff' });
    expect(effectsDigest([a, b])).toBe(effectsDigest([b, a]));
    expect(effectsDigest([])).toBe('');
    expect(effectsDigest([a])).not.toBe(effectsDigest([a, b]));
    // A refresh changes the times.
    expect(effectsDigest([a])).not.toBe(
      effectsDigest([effect({ appliedAtMs: 3000, expiresAtMs: 13_000 })]),
    );
  });

  it('shows remaining and total time, root only when rooted', () => {
    expect(effectViewOf(effect(), 4000)).toEqual({
      skillId: 'skill.iron_skin',
      kind: 'buff',
      remainingMs: 7000,
      totalMs: 10_000,
    });
    expect(effectViewOf(effect({ kind: 'debuff', root: true, modifiers: [] }), 12_000)).toEqual({
      skillId: 'skill.iron_skin',
      kind: 'debuff',
      remainingMs: 0,
      totalMs: 10_000,
      root: true,
    });
    // R2.1
    expect(
      effectViewOf(effect({ kind: 'debuff', stagger: true, modifiers: [] }), 4000),
    ).toMatchObject({ stagger: true, remainingMs: 7000 });
  });

  it('R2.1: a debuff that loses its root is another one', () => {
    const web = effect({ kind: 'debuff', root: true });
    expect(effectsDigest([web])).not.toBe(effectsDigest([{ ...web, root: false }]));
  });

  it('carries moveFactor only when given (own entity)', () => {
    expect(effectsMessageOf(5, [effect()], 1000, 0.5)).toEqual({
      entity: 5,
      list: [{ skillId: 'skill.iron_skin', kind: 'buff', remainingMs: 10_000, totalMs: 10_000 }],
      moveFactor: 0.5,
    });
    expect(effectsMessageOf(9, [], 1000)).toEqual({ entity: 9, list: [] });
  });
});

describe('combat_events entries of skills', () => {
  it('turns a skill hit into an entry with skill', () => {
    expect(
      skillHitEventOf({
        src: 1,
        dst: 2,
        skillId: 'skill.heavy_blow',
        dmg: 33,
        crit: true,
        miss: false,
        killed: false,
      }),
    ).toEqual({
      src: 1,
      dst: 2,
      skill: 'skill.heavy_blow',
      dmg: 33,
      crit: true,
      miss: false,
      killed: false,
    });
  });

  it('R2.1: tells what a shield took, and nothing without one', () => {
    const hit = { src: 1, dst: 2, dmg: 4, crit: false, miss: false, killed: false };
    const skill = { ...hit, skillId: 'skill.smoke' };
    const tick = {
      entity: 2,
      source: 1,
      skillId: 'skill.poison',
      key: 'skill.poison#0',
      kind: 'dot' as const,
      amount: 4,
      killed: false,
    };
    const burn = { entity: 2, hazard: 'ember', amount: 4, killed: false };
    for (const entry of [
      skillHitEventOf({ ...skill, absorbed: 9 }),
      combatEventOf({ ...hit, absorbed: 9 }),
      periodicEventOf({ ...tick, absorbed: 9 }),
      burnEventOf({ ...burn, absorbed: 9 }),
    ]) {
      expect(entry).toMatchObject({ dmg: 4, absorbed: 9 });
    }
    for (const entry of [
      skillHitEventOf(skill),
      combatEventOf(hit),
      periodicEventOf(tick),
      burnEventOf(burn),
    ]) {
      expect(entry).not.toHaveProperty('absorbed');
    }
  });

  it('marks heals and periodic ticks', () => {
    expect(skillHealEventOf({ src: 1, dst: 1, skillId: 'skill.mending_rune', amount: 22 })).toEqual(
      {
        src: 1,
        dst: 1,
        skill: 'skill.mending_rune',
        dmg: 22,
        crit: false,
        miss: false,
        killed: false,
        heal: true,
      },
    );
    const tick = {
      entity: 4,
      source: 1,
      skillId: 'skill.second_wind',
      key: 'skill.second_wind#0',
      kind: 'hot' as const,
      amount: 9,
      killed: false,
    };
    expect(periodicEventOf(tick)).toEqual({
      src: 1,
      dst: 4,
      skill: 'skill.second_wind',
      dmg: 9,
      crit: false,
      miss: false,
      killed: false,
      periodic: true,
      heal: true,
    });
    expect(periodicEventOf({ ...tick, kind: 'dot', source: null, killed: true })).toEqual({
      src: 0,
      dst: 4,
      skill: 'skill.second_wind',
      dmg: 9,
      crit: false,
      miss: false,
      killed: true,
      periodic: true,
    });
  });
});

describe('carried cooldowns (review fix security-1)', () => {
  it('keeps running timers in absolute sim time and restores what is left', () => {
    const carried = carriedCooldownsOf(
      {
        gcdMs: 400,
        gcdTotalMs: 1000,
        entries: [
          { skillId: 'skill.second_wind', remainingMs: 30_000, totalMs: 40_000 },
          { skillId: 'skill.spark_rune', remainingMs: 0, totalMs: 3000 },
        ],
      },
      10_000,
    );
    expect(carried).toEqual({
      gcdUntilMs: 10_400,
      gcdTotalMs: 1000,
      entries: [{ skillId: 'skill.second_wind', readyAtMs: 40_000, totalMs: 40_000 }],
      untilMs: 40_000,
    });
    if (!carried) return;
    expect(cooldownSnapshotAt(carried, 25_000)).toEqual({
      gcdMs: 0,
      gcdTotalMs: 0,
      entries: [{ skillId: 'skill.second_wind', remainingMs: 15_000, totalMs: 40_000 }],
    });
    expect(cooldownSnapshotAt(carried, 40_000)).toEqual({ gcdMs: 0, gcdTotalMs: 0, entries: [] });
  });

  it('carries nothing when no timer runs', () => {
    expect(carriedCooldownsOf({ gcdMs: 0, gcdTotalMs: 0, entries: [] }, 5000)).toBeNull();
  });
});
