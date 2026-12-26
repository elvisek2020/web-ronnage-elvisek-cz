/**
 * The scenario `quests` (docs/milestones/M6.1.md §15) in small over the real content, its verdict and
 * the invariants it brings: each of them must catch the damage it is there for.
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import type { ContentBundle } from '@ronnage/content-schema';
import {
  createSimulation,
  Dead,
  findPlayerEntity,
  GAME_MODULES,
  PendingTurnIn,
  PRESENCE_COMMANDS,
  QuestLog,
  QUESTS_COMMANDS,
  QuestUse,
  type EntityId,
  type Simulation,
  type TickReport,
} from '@ronnage/sim';
import { beforeAll, describe, expect, it } from 'vitest';
import { defaultTicks, defaultWalkers, parseCliArgs } from './args';
import { createScenario } from './create-scenario';
import { DEFAULT_INVARIANTS, runSimulation, type Invariant } from './index';
import { createQuestInvariants } from './quest-invariants';
import {
  createQuestScenario,
  evaluateQuests,
  formatQuestStats,
  QUEST_DEFAULTS,
} from './quest-scenario';
import { pickScenarioZone, type QuestStats } from './scenario';

const CONTENT_DIR = resolve(import.meta.dirname, '../../../content');
let content: ContentBundle;

beforeAll(async () => {
  const result = await checkContent(CONTENT_DIR);
  if (!result.ok) throw new Error(`content invalid: ${JSON.stringify(result.issues.slice(0, 5))}`);
  content = result.bundle;
}, 900_000);

function play(walkers: number, seed: number, ticks: number = QUEST_DEFAULTS.ticks) {
  const scenario = createQuestScenario({ content, seed, walkers });
  const result = runSimulation({
    ticks,
    seed,
    tickMs: 100,
    content,
    modules: GAME_MODULES,
    invariants: [...DEFAULT_INVARIANTS, ...scenario.invariants],
    beforeTick: (sim, tick) => scenario.beforeTick(sim, tick),
    afterTick: (sim, report) => scenario.afterTick(sim, report),
    stopWhen: (sim) => scenario.done?.(sim) === true,
  });
  return { result, stats: scenario.summary().quests! };
}

describe('scenario quests', () => {
  it('four newcomers finish the first chapter, also across lost connections', () => {
    const { result, stats } = play(4, 42);
    expect(result.violations).toEqual([]);
    expect(evaluateQuests(stats), formatQuestStats(stats)).toEqual([]);
    expect(stats.finished).toBe(4);
    const story = content.quests!.quests.filter((quest) => quest.chapter === 'runes');
    expect(Object.keys(stats.quests)).toEqual(expect.arrayContaining(story.map((q) => q.id)));
    // One of them lost its connection behind every hand-in of the chapter.
    expect(stats.drops).toBeGreaterThanOrEqual(story.length);
    expect(stats.completed).toBeGreaterThanOrEqual(4 * story.length);
  }, 900_000);

  it('repeats itself for one seed', () => {
    const [a, b] = [play(3, 5, 1500), play(3, 5, 1500)];
    expect(a.result.digest).toBe(b.result.digest);
    expect(a.stats).toEqual(b.stats);
  }, 900_000);

  it('is known to the CLI', () => {
    expect(parseCliArgs(['--scenario', 'quests'], 'x')).toMatchObject({
      scenario: 'quests',
      ticks: QUEST_DEFAULTS.ticks,
      walkers: QUEST_DEFAULTS.walkers,
    });
    expect(defaultTicks('quests')).toBe(QUEST_DEFAULTS.ticks);
    expect(defaultWalkers('quests')).toBe(40);
    expect(createScenario('quests', { content, seed: 1, walkers: 0 }).name).toBe('quests');
    const { quests: _quests, ...bare } = content;
    expect(() => createQuestScenario({ content: bare, seed: 1 })).toThrow('no quests');
  });

  it('fails with too few finishers, a stuck reader or a failed transaction', () => {
    const good: QuestStats = {
      characters: 10,
      finished: 9,
      minutes: { p50: 1, p90: 1, max: 1 },
      quests: {},
      accepted: 1,
      completed: 1,
      contracts: 0,
      ready: 0,
      drops: 0,
      deaths: 0,
      kills: 0,
      extraKills: 0,
      rejected: { in_combat: 3 },
      failed: { bag_full: 1 },
      useEnds: {},
      problems: [],
    };
    expect(evaluateQuests(good)).toEqual([]);
    expect(evaluateQuests({ ...good, finished: 8 })).toHaveLength(1);
    expect(evaluateQuests({ ...good, problems: ['reader-1 is stuck'] })).toHaveLength(1);
    expect(evaluateQuests({ ...good, failed: { failed: 2 } })).toHaveLength(1);
  });
});

describe('invariants of the quests', () => {
  function setup(): {
    sim: Simulation;
    player: EntityId;
    check: (id: string, report?: Partial<TickReport>) => string | null;
  } {
    const sim = createSimulation({ modules: GAME_MODULES, seed: 1, tickMs: 100, content });
    const zoneId = pickScenarioZone(content);
    const payload = {
      characterId: 'reader',
      name: 'Čtenář',
      classId: 'class.warden',
      zoneId,
      position: null,
    };
    sim.enqueue({ type: PRESENCE_COMMANDS.spawn, actor: null, payload });
    sim.step();
    const player = findPlayerEntity(sim.world, 'reader')!;
    const rows = { entity: player, active: [], done: [], doneToday: [], unpaid: [] };
    sim.enqueue({ type: QUESTS_COMMANDS.restore, actor: null, payload: rows });
    const last = sim.step();
    const invariants = new Map<string, Invariant>(
      createQuestInvariants(content).map((invariant) => [invariant.id, invariant]),
    );
    return {
      sim,
      player,
      check: (id, report = {}) => invariants.get(id)!.check(sim, { ...last, ...report }),
    };
  }
  const progress = { stage: 0, counts: {}, points: {}, period: '' };

  it('quest_log_valid', () => {
    const { sim, player, check } = setup();
    const log = sim.world.require(player, QuestLog);
    const running = (id: string, over: object = {}, rest: Partial<QuestLog> = {}) => {
      sim.world.add(player, QuestLog, {
        ...log,
        ...rest,
        active: new Map([[id, { ...progress, ...over }]]),
      });
      return check('quest_log_valid');
    };
    expect(running('quest.honey_meadow', { counts: { a: 5 } })).toBeNull();
    expect(running('quest.honey_meadow', { counts: { a: 6 } })).toContain('6/5');
    expect(running('quest.honey_meadow', { stage: 1 })).toContain('in stage 1');
    expect(running('quest.nobody')).toContain('quest.nobody');
    const done = new Set(['quest.honey_meadow']);
    expect(running('quest.honey_meadow', {}, { done })).toContain('is finished');
    const { max_active: max } = content.quests!.rules;
    const ids = content.quests!.quests.slice(0, max + 1).map((quest) => quest.id);
    sim.world.add(player, QuestLog, { ...log, active: new Map(ids.map((id) => [id, progress])) });
    expect(check('quest_log_valid')).toContain(`runs ${max + 1} quests`);
  });

  it('quest_use_still and quest_turn_in_bounded', () => {
    const { sim, player, check } = setup();
    const { nowMs } = sim.clock;
    sim.world.add(player, QuestUse, {
      objectId: 'wild_thyme',
      point: 0,
      startedMs: nowMs,
      endsMs: nowMs + 2000,
    });
    expect(check('quest_use_still')).toBeNull();
    sim.world.add(player, Dead, sim.world.get(player, Dead) ?? ({} as never));
    expect(check('quest_use_still')).toContain('is dead');

    const pending = {
      questId: 'quest.honey_meadow',
      choice: null,
      mutationId: null,
      retried: false,
    };
    sim.world.add(player, PendingTurnIn, { ...pending, deadlineMs: nowMs - 1000 });
    expect(check('quest_turn_in_bounded')).toBeNull();
    sim.world.add(player, PendingTurnIn, { ...pending, deadlineMs: nowMs - 1100 });
    expect(check('quest_turn_in_bounded')).toContain('1100 ms late');
    sim.world.add(player, PendingTurnIn, { ...pending, deadlineMs: 0, mutationId: 7 });
    expect(check('quest_turn_in_bounded')).toBeNull();
  });

  it('quest_paid_once', () => {
    const { player, check } = setup();
    const granted = {
      type: 'quests.xp_granted' as const,
      payload: {
        entity: player,
        characterId: 'reader',
        questId: 'quest.honey_meadow',
        period: '',
        xp: 80,
        sp: 7,
      },
    };
    expect(check('quest_paid_once', { events: [granted] })).toBeNull();
    const other = { ...granted, payload: { ...granted.payload, period: '2026-12-24' } };
    expect(check('quest_paid_once', { events: [other] })).toBeNull();
    // Also for the entity the character comes back with.
    const again = { ...granted, payload: { ...granted.payload, entity: player + 1 } };
    expect(check('quest_paid_once', { events: [again] })).toContain('twice');
  });
});
