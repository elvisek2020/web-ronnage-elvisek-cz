import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ContentBundle } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import {
  SKILL_TIMING,
  SkillController,
  addSkillCounters,
  damageSkillOf,
  emptySkillCounters,
  isSkillBot,
  type SkillInfo,
} from './skills';
import { botClassId } from './identity';
import { emptyLootCounters } from './loot';
import { summarize, formatSummary, type BotReport } from './summary';
import { emptyWalkCounters } from './walk';

/** Written by `pnpm content:build`. */
const BUNDLE = resolve(import.meta.dirname, '../../../content/dist/content.bundle.json');

const CATALOG: Record<string, SkillInfo> = {
  'skill.guard': { target: 'self', effects: [{ kind: 'buff' }] },
  'skill.heal': { target: 'ally', effects: [{ kind: 'heal' }] },
  'skill.slow': { target: 'enemy', effects: [{ kind: 'debuff' }] },
  'skill.strike': { target: 'enemy', effects: [{ kind: 'damage' }, { kind: 'debuff' }] },
  'skill.bolt': { target: 'enemy', effects: [{ kind: 'damage' }] },
};

const NO_COOLDOWNS = { gcdMs: 0, gcdTotalMs: 0, entries: [] };

describe('damageSkillOf', () => {
  it('picks the first known enemy skill with a damage effect', () => {
    expect(
      damageSkillOf(['skill.guard', 'skill.slow', 'skill.strike', 'skill.bolt'], CATALOG),
    ).toBe('skill.strike');
    expect(damageSkillOf(['skill.guard', 'skill.heal'], CATALOG)).toBeNull();
    expect(damageSkillOf(['skill.unknown', 'constructor'], CATALOG)).toBeNull();
  });

  it('leaves skills that wait for their moment to players (R2.2)', () => {
    const catalog: Record<string, SkillInfo> = {
      ...CATALOG,
      'skill.run': { target: 'enemy', effects: [{ kind: 'dash' }, { kind: 'damage' }] },
      'skill.end': { target: 'enemy', effects: [{ kind: 'damage' }], only_if: { hp_below: 0.35 } },
    };
    expect(damageSkillOf(['skill.run', 'skill.end'], catalog)).toBeNull();
    expect(damageSkillOf(['skill.run', 'skill.end', 'skill.bolt'], catalog)).toBe('skill.bolt');
  });

  it.skipIf(!existsSync(BUNDLE))(
    'of the game they press what they always did, at every level',
    () => {
      const { classes, skills } = JSON.parse(readFileSync(BUNDLE, 'utf8')) as ContentBundle;
      const pressed = Object.values(classes).flatMap((cls) =>
        [1, 10, 16, 18, 20].map((level) =>
          damageSkillOf(
            cls.skills.filter((id) => skills[id]!.level_required <= level),
            skills,
          ),
        ),
      );
      expect([...new Set(pressed)].sort()).toEqual(['skill.heavy_blow', 'skill.spark_rune']);
    },
  );
});

describe('isSkillBot', () => {
  it('spreads the share evenly like the running bots', () => {
    const picks = (share: number) =>
      Array.from({ length: 10 }, (_, i) => i).filter((i) => isSkillBot(i, share));
    expect(picks(0)).toEqual([]);
    expect(picks(1)).toHaveLength(10);
    expect(picks(0.5)).toHaveLength(5);
  });

  it('spreads over whole class rounds, so every class gets skill bots', () => {
    const classes = ['class.a', 'class.b'];
    const picked = Array.from({ length: 60 }, (_, i) => i).filter((i) => isSkillBot(i, 0.5, 2));
    expect(picked).toHaveLength(30);
    const byClass = (classId: string) =>
      picked.filter((i) => botClassId(classes, i) === classId).length;
    expect(byClass('class.a')).toBe(15);
    expect(byClass('class.b')).toBe(15);
    expect(Array.from({ length: 4 }, (_, i) => i).filter((i) => isSkillBot(i, 1, 2))).toEqual([
      0, 1, 2, 3,
    ]);
  });
});

describe('SkillController', () => {
  function ready() {
    const controller = new SkillController(CATALOG);
    controller.onSkills(['skill.guard', 'skill.bolt']);
    return controller;
  }

  it('uses nothing before it knows a damage skill and has a target', () => {
    const controller = new SkillController(CATALOG);
    expect(controller.tick(0, 7)).toBeNull();
    controller.onSkills(['skill.bolt']);
    expect(controller.skill).toBe('skill.bolt');
    expect(controller.tick(0, null)).toBeNull();
    expect(controller.tick(0, 7)).toEqual({ skillId: 'skill.bolt', targetId: 7 });
    expect(controller.counters.uses).toBe(1);
  });

  it('waits for the answer, then respects the GCD and the skill cooldown', () => {
    const controller = ready();
    expect(controller.tick(1000, 7)).not.toBeNull();
    expect(controller.tick(1100, 7)).toBeNull(); // pending
    controller.onCooldowns(1200, {
      gcdMs: 900,
      gcdTotalMs: 1000,
      entries: [{ skillId: 'skill.bolt', remainingMs: 1900, totalMs: 2000 }],
    });
    expect(controller.tick(2500, 7)).toBeNull();
    expect(controller.tick(3099, 7)).toBeNull();
    expect(controller.tick(3100, 7)).toEqual({ skillId: 'skill.bolt', targetId: 7 });
  });

  it('gives an unanswered use up after the timeout', () => {
    const controller = ready();
    controller.tick(0, 7);
    expect(controller.tick(SKILL_TIMING.answerTimeoutMs - 1, 7)).toBeNull();
    expect(controller.tick(SKILL_TIMING.answerTimeoutMs, 7)).not.toBeNull();
  });

  it('backs off after a refusal and counts it', () => {
    const controller = ready();
    controller.tick(0, 7);
    controller.onRejected(100, 'out_of_range');
    expect(controller.counters.rejected).toEqual({ out_of_range: 1 });
    expect(controller.tick(100 + SKILL_TIMING.retryAfterRejectMs - 1, 7)).toBeNull();
    expect(controller.tick(100 + SKILL_TIMING.retryAfterRejectMs, 7)).not.toBeNull();
  });

  it('holds the bot while a use awaits its answer or the own cast runs', () => {
    const controller = ready();
    expect(controller.holding(0)).toBe(false);
    controller.tick(0, 7);
    expect(controller.holding(10)).toBe(true); // pending
    controller.onCast(50, 1500);
    controller.onCooldowns(60, { ...NO_COOLDOWNS, gcdMs: 1000, gcdTotalMs: 1000 });
    expect(controller.holding(1549)).toBe(true); // casting
    expect(controller.holding(1550)).toBe(false);
    controller.tick(2000, 7);
    controller.onCast(2050, 1500);
    controller.onCastEnd({ skillId: 'skill.bolt', result: 'interrupted', reason: 'target_lost' });
    expect(controller.holding(2100)).toBe(false); // the cast ended: free to walk again
  });

  it('leaves the character alone while the server walks it into range (M4.16)', () => {
    const controller = ready();
    controller.tick(0, 7);
    controller.onApproach(100, { approach: { skillId: 'skill.bolt', targetId: 7, seq: 0 } });
    expect(controller.approaching(5000)).toBe(true);
    expect(controller.holding(5000)).toBe(true);
    expect(controller.tick(5000, 7)).toBeNull();
    controller.onApproach(5100, { approach: null });
    expect(controller.holding(5100)).toBe(false);
    expect(controller.counters.approaches).toBe(1);
    // A lost end does not block the bot for ever.
    controller.onApproach(6000, { approach: { skillId: 'skill.bolt', targetId: 7, seq: 0 } });
    expect(controller.approaching(6000 + SKILL_TIMING.approachTimeoutMs)).toBe(false);
  });

  it('does not use while casting and counts cast results, hits and misses', () => {
    const controller = ready();
    controller.tick(0, 7);
    controller.onCast(50, 1500);
    controller.onCooldowns(60, { ...NO_COOLDOWNS, gcdMs: 1000, gcdTotalMs: 1000 });
    expect(controller.tick(1200, 7)).toBeNull();
    controller.onCastEnd({ skillId: 'skill.bolt', result: 'completed' });
    controller.onHit(false);
    controller.onHit(true);
    controller.onCooldowns(1550, NO_COOLDOWNS);
    expect(controller.tick(1600, 7)).not.toBeNull();
    controller.onCastEnd({ skillId: 'skill.bolt', result: 'interrupted', reason: 'moved' });
    expect(controller.counters).toMatchObject({
      uses: 2,
      hits: 2,
      misses: 1,
      castsCompleted: 1,
      castsInterrupted: 1,
    });
  });
});

describe('skill counters in the summary', () => {
  function report(label: string, skills?: BotReport['skills']): BotReport {
    return {
      label,
      joined: true,
      walk: { ...emptyWalkCounters(), sent: 0, paths: 0, partial: 0, rejected: {}, unanswered: 0 },
      combat: {
        attacks: 0,
        started: 0,
        stopped: 0,
        kills: 0,
        deaths: 0,
        respawns: 0,
        rejected: {},
      },
      speeds: { walk: 0, run: 0, other: 0, retimed: 0, otherSpeeds: [] },
      running: false,
      chat: { sent: 0, echoed: 0, received: 0, rejected: {} },
      loot: emptyLootCounters(),
      autoLoot: true,
      ...(skills ? { skills } : {}),
      errors: {},
      drops: 0,
      unexpectedLeave: false,
    };
  }

  it('sums the skill bots and prints a line only when there are any', () => {
    const a = { ...emptySkillCounters(), uses: 3, hits: 2, rejected: { target_dead: 1 } };
    const b = {
      ...emptySkillCounters(),
      uses: 1,
      misses: 1,
      hits: 1,
      rejected: { target_dead: 2 },
    };
    const summary = summarize([report('a', a), report('b', b), report('c')], [], {
      tickP99Ms: null,
      durationS: 1,
    });
    expect(summary.skills).toEqual({
      bots: 2,
      uses: 4,
      approaches: 0,
      hits: 3,
      misses: 1,
      rejected: { target_dead: 3 },
      castsCompleted: 0,
      castsInterrupted: 0,
    });
    expect(formatSummary(summary).some((line) => line.startsWith('skills: 2/3 bots, 4 uses'))).toBe(
      true,
    );
    const none = summarize([report('c')], [], { tickP99Ms: null, durationS: 1 });
    expect(none.skills.bots).toBe(0);
    expect(formatSummary(none).some((line) => line.startsWith('skills:'))).toBe(false);

    const into = emptySkillCounters();
    addSkillCounters(into, a);
    addSkillCounters(into, a);
    expect(into.rejected).toEqual({ target_dead: 2 });
  });
});
