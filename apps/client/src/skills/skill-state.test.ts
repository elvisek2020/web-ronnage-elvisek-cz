import { SPEED_FACTOR_LIMITS } from '@ronnage/shared';
import { describe, expect, it } from 'vitest';
import { TEST_SKILL_CATALOG } from './catalog';
import {
  CAST_INTERRUPTED_SHOW_MS,
  CAST_STALE_SLACK_MS,
  SkillClientState,
  effectRowModel,
  predictedSpeedMps,
  remainingLabel,
  timerFraction,
} from './skill-state';

const state = () => new SkillClientState(TEST_SKILL_CATALOG, 'class.warden');

describe('SkillClientState', () => {
  it('starts with the default bar and takes the server bar', () => {
    const skills = state();
    expect(skills.hotbar[0]).toEqual({ type: 'skill', id: 'skill.heavy_blow' });
    expect(skills.hotbarFromServer).toBe(false);
    skills.setHotbar([{ type: 'action', id: 'sit' }, null]);
    // M4.9: padded to the ten slots of the content.
    expect(skills.hotbar).toEqual([{ type: 'action', id: 'sit' }, ...Array<null>(9).fill(null)]);
    expect(skills.slotCount).toBe(10);
    expect(skills.hotbarFromServer).toBe(true);
  });

  it('tells which skills the server put on the bar by itself (R2.1)', () => {
    const skills = state();
    const at = (...ids: string[]) =>
      ids.map((id) => ({ type: 'skill' as const, id: `skill.${id}` }));
    // The first bar of a room is no news, nor is the same one after `self`.
    expect(skills.setHotbar(at('heavy_blow'))).toEqual([]);
    expect(skills.setHotbar(at('heavy_blow'))).toEqual([]);
    expect(skills.setHotbar([...at('heavy_blow'), null, ...at('iron_skin')])).toEqual([
      { skillId: 'skill.iron_skin', place: 2 },
    ]);
    // An own change: neither its answer nor a late one.
    skills.changeHotbar([{ slot: 4, entry: { type: 'skill', id: 'skill.battle_cry' } }]);
    expect(skills.setHotbar([null, null, null, null, ...at('battle_cry')])).toEqual([]);
    // Taken off and back again.
    expect(skills.setHotbar(at('heavy_blow', 'iron_skin'))).toEqual([]);
    skills.resetRoom();
    expect(skills.setHotbar(at('second_wind'))).toEqual([]);
  });

  it('the guess of the bar follows what is known until the stored one is here (R2.1)', () => {
    const entry = TEST_SKILL_CATALOG.skills['skill.heavy_blow'];
    if (!entry) throw new Error('fixture');
    const ids = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => `skill.${id}`);
    const catalog = {
      ...TEST_SKILL_CATALOG,
      hotbarSlots: 20,
      skills: Object.fromEntries(ids.map((id) => [id, { ...entry, id }])),
      classes: { 'class.warden': ids },
    };
    const skills = new SkillClientState(catalog, 'class.warden');
    expect(skills.hotbar).toHaveLength(20);
    expect(skills.hotbar[5]).toBeNull();
    skills.changeHotbar([{ slot: 9, entry: { type: 'draught', id: 'mana' } }]);
    skills.setKnown(ids);
    expect(skills.hotbar[5]).toEqual({ type: 'skill', id: 'skill.f' });
    expect(skills.hotbar[9]).toEqual({ type: 'draught', id: 'mana' });
    skills.setHotbar([null]);
    skills.setKnown(ids);
    expect(skills.hotbar[5]).toBeNull();
  });

  it('reverts optimistic changes to the last confirmed bar', () => {
    const skills = state();
    skills.setHotbar([null, null, null, null, { type: 'action', id: 'attack' }]);
    skills.changeHotbar([{ slot: 4, entry: null }]);
    expect(skills.hotbar[4]).toBeNull();
    expect(skills.flushHotbar(0, () => true)).not.toBeNull();
    skills.hotbarRejected(4);
    expect(skills.hotbar[4]).toEqual({ type: 'action', id: 'attack' });
  });

  it('reports learned skills only after the first list of a room', () => {
    const skills = state();
    expect(skills.setKnown(['skill.heavy_blow'])).toEqual([]);
    expect(skills.setKnown(['skill.heavy_blow', 'skill.battle_cry'])).toEqual(['skill.battle_cry']);
    skills.resetRoom();
    expect(skills.known).toBeNull();
    expect(skills.setKnown(['skill.heavy_blow', 'skill.battle_cry'])).toEqual([]);
  });

  it('counts cooldowns and the GCD down from the receive time', () => {
    const skills = state();
    skills.setCooldowns(
      {
        gcdMs: 1000,
        gcdTotalMs: 1000,
        entries: [{ skillId: 'skill.heavy_blow', remainingMs: 5000, totalMs: 6000 }],
      },
      10_000,
    );
    expect(skills.cooldownOf('skill.heavy_blow', 11_000)).toEqual({
      remainingMs: 4000,
      totalMs: 6000,
    });
    expect(skills.gcdAt(10_500)).toEqual({ remainingMs: 500, totalMs: 1000 });
    expect(skills.gcdAt(11_000)).toBeNull();
    expect(skills.cooldownsAt(14_999)).toEqual({
      'skill.heavy_blow': { remainingMs: 1, totalMs: 6000 },
    });
    expect(skills.anyTimerRunning(14_999)).toBe(true);
    expect(skills.anyTimerRunning(15_000)).toBe(false);
    // A new snapshot replaces the old one.
    skills.setCooldowns({ gcdMs: 0, gcdTotalMs: 0, entries: [] }, 12_000);
    expect(skills.cooldownOf('skill.heavy_blow', 12_000)).toBeNull();
  });

  it('own cast bar: progress, completion, interrupted flash', () => {
    const skills = state();
    skills.startCast({ skillId: 'skill.spark_rune', targetId: 5, castMs: 1500 }, 1000);
    expect(skills.castBarAt(1750)).toEqual({
      skillId: 'skill.spark_rune',
      fraction: 0.5,
      remainingMs: 750,
      interrupted: false,
    });
    skills.endCast({ skillId: 'skill.spark_rune', result: 'interrupted', reason: 'moved' }, 1800);
    expect(skills.cast).toBeNull();
    expect(skills.castBarAt(1900)).toMatchObject({ interrupted: true, fraction: 1 });
    expect(skills.castBarAt(1800 + CAST_INTERRUPTED_SHOW_MS)).toBeNull();
    skills.startCast({ skillId: 'skill.spark_rune', targetId: 5, castMs: 1500 }, 2000);
    skills.endCast({ skillId: 'skill.spark_rune', result: 'completed' }, 3500);
    expect(skills.castBarAt(3600)).toBeNull();
  });

  it('knows a cast for a friend, also while the server has not answered yet', () => {
    const skills = state();
    expect(skills.helping(1000)).toBe(false);
    skills.aidAskedMs = 1000;
    expect(skills.helping(1300)).toBe(true);
    skills.startCast({ skillId: 'skill.mending_rune', targetId: 5, castMs: 1000 }, 1300);
    expect(skills.helping(2200)).toBe(true);
    skills.endCast({ skillId: 'skill.mending_rune', result: 'completed' }, 2300);
    expect(skills.helping(2300)).toBe(false);
    // Refused: over soon, and a cast on an enemy is no help.
    skills.aidAskedMs = 3000;
    expect(skills.helping(4000)).toBe(false);
    skills.startCast({ skillId: 'skill.spark_rune', targetId: 5, castMs: 1500 }, 5000);
    expect(skills.helping(5100)).toBe(false);
    skills.aidAskedMs = 6000;
    skills.resetRoom();
    expect(skills.helping(6000)).toBe(false);
  });

  it('drops the own cast on `self` (reconnection) and after a lost cast_end', () => {
    const skills = state();
    skills.startCast({ skillId: 'skill.spark_rune', targetId: 5, castMs: 1500 }, 1000);
    skills.resyncOwner();
    expect(skills.cast).toBeNull();
    expect(skills.castBarAt(1200)).toBeNull();
    // No cast_end at all: still casting shortly after the planned end, over after the slack.
    skills.startCast({ skillId: 'skill.spark_rune', targetId: 5, castMs: 1500 }, 5000);
    expect(skills.castAt(6500 + CAST_STALE_SLACK_MS)?.skillId).toBe('skill.spark_rune');
    expect(skills.castAt(6501 + CAST_STALE_SLACK_MS)).toBeNull();
    expect(skills.cast).toBeNull();
    expect(skills.castBarAt(6600 + CAST_STALE_SLACK_MS)).toBeNull();
  });

  it('ignores the end of another cast', () => {
    const skills = state();
    skills.startCast({ skillId: 'skill.spark_rune', targetId: 5, castMs: 1500 }, 0);
    skills.endCast({ skillId: 'skill.other', result: 'completed' }, 10);
    expect(skills.cast?.skillId).toBe('skill.spark_rune');
  });

  it('effects: per entity, expiry, root, own moveFactor, pruning on target change', () => {
    const skills = state();
    skills.setEffects(
      {
        entity: 1,
        moveFactor: 0.5,
        list: [{ skillId: 'skill.frost_rune', kind: 'debuff', remainingMs: 6000, totalMs: 6000 }],
      },
      0,
      1,
    );
    skills.setEffects(
      {
        entity: 9,
        list: [
          {
            skillId: 'skill.weaver_web',
            kind: 'debuff',
            remainingMs: 2500,
            totalMs: 2500,
            root: true,
          },
        ],
      },
      0,
      1,
    );
    expect(skills.moveFactor).toBe(0.5);
    expect(skills.rooted(9, 1000)).toBe(true);
    expect(skills.rooted(9, 2500)).toBe(false);
    expect(skills.effectsOf(1, 5999)).toHaveLength(1);
    expect(skills.effectsOf(1, 6000)).toHaveLength(0);
    skills.keepEffectsOf(1, null);
    expect(skills.effectsOf(9, 0)).toEqual([]);
    skills.setEffects({ entity: 1, list: [] }, 0, 1);
    expect(skills.moveFactor).toBe(1);
    expect(skills.effectsOf(1, 0)).toEqual([]);
  });
});

describe('timers and effect rows', () => {
  it('timerFraction', () => {
    expect(timerFraction({ remainingMs: 250, totalMs: 1000 })).toBe(0.25);
    expect(timerFraction({ remainingMs: 2000, totalMs: 1000 })).toBe(1);
    expect(timerFraction({ remainingMs: 5, totalMs: 0 })).toBe(0);
    expect(timerFraction(null)).toBe(0);
  });

  it('remainingLabel: seconds rounded up, minutes from two minutes on', () => {
    expect(remainingLabel(4100)).toEqual({ key: 'ui.buffs.remaining_s', params: { seconds: 5 } });
    expect(remainingLabel(0)).toEqual({ key: 'ui.buffs.remaining_s', params: { seconds: 0 } });
    expect(remainingLabel(119_000)).toEqual({
      key: 'ui.buffs.remaining_s',
      params: { seconds: 119 },
    });
    expect(remainingLabel(150_000)).toEqual({
      key: 'ui.buffs.remaining_min',
      params: { minutes: 3 },
    });
  });

  it('orders helpful before harmful, longest first; drops expired', () => {
    const row = effectRowModel(
      [
        { skillId: 'skill.a', kind: 'debuff', endsAtMs: 5000, totalMs: 5000, root: true },
        { skillId: 'skill.b', kind: 'buff', endsAtMs: 2000, totalMs: 4000, root: false },
        { skillId: 'skill.c', kind: 'hot', endsAtMs: 9000, totalMs: 10_000, root: false },
        { skillId: 'skill.d', kind: 'dot', endsAtMs: 500, totalMs: 1000, root: false },
      ],
      1000,
    );
    expect(row.map((icon) => icon.skillId)).toEqual(['skill.c', 'skill.b', 'skill.a']);
    expect(row[1]).toEqual({
      skillId: 'skill.b',
      kind: 'buff',
      harmful: false,
      root: false,
      remaining: { key: 'ui.buffs.remaining_s', params: { seconds: 1 } },
      fraction: 0.25,
    });
    expect(row[2]).toMatchObject({ harmful: true, root: true });
  });
});

describe('predictedSpeedMps (steering prediction, §9.10)', () => {
  it('composes the effects factor with running like the server', () => {
    expect(predictedSpeedMps(5, 1.8, 0.5, true)).toBeCloseTo(4.5);
    expect(predictedSpeedMps(5, 1.8, 0.5, false)).toBeCloseTo(2.5);
    expect(predictedSpeedMps(5, 1.8, 1, true)).toBeCloseTo(9);
    expect(predictedSpeedMps(5, 1.8, Number.NaN, false)).toBe(5);
  });

  it('M4.15: the staff super speed is the same double the sim multiplies together', () => {
    // The sim: 1 × factor of every source in source-id order, clamped, then base × product.
    const server = (factors: Record<string, number>) => {
      let product = 1;
      for (const source of Object.keys(factors).sort()) product *= factors[source] as number;
      return 5 * Math.min(SPEED_FACTOR_LIMITS.max, Math.max(SPEED_FACTOR_LIMITS.min, product));
    };
    for (const effects of [1, 0.7, 1.15, 1.3]) {
      expect(predictedSpeedMps(5, 1.8, effects, true, 3)).toBe(
        server({ locomotion: 1.8, gm: 3, effects }),
      );
      expect(predictedSpeedMps(5, 1.8, effects, false, 3)).toBe(
        server({ locomotion: 1, gm: 3, effects }),
      );
    }
    expect(predictedSpeedMps(5, 1.8, 1, true, 3)).toBeCloseTo(27);
  });
});

it('R3: tells which skills are ready again although they had to wait on', () => {
  const skills = new SkillClientState(TEST_SKILL_CATALOG, 'class.warden');
  const entry = (skillId: string, remainingMs: number) => ({
    skillId,
    remainingMs,
    totalMs: 20_000,
  });
  const say = (nowMs: number, ...entries: ReturnType<typeof entry>[]) =>
    skills.setCooldowns({ gcdMs: 0, gcdTotalMs: 0, entries }, nowMs);
  expect(say(0, entry('skill.a', 20_000), entry('skill.b', 5000))).toEqual([]);
  // Its time was over a moment later anyway.
  expect(say(4800, entry('skill.a', 15_200))).toEqual([]);
  // Used again, and one that still runs.
  expect(say(5000, entry('skill.a', 20_000), entry('skill.b', 5000))).toEqual([]);
  expect(say(6000, entry('skill.b', 4000))).toEqual(['skill.a']);
  expect(say(7000)).toEqual(['skill.b']);
  expect(say(8000)).toEqual([]);
});
