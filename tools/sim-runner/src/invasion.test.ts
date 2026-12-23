/**
 * M5.1 (docs/milestones/M5.1.md §6.6): the sim-runner scenario `invasion` on the real content
 * (`checkContent` on content/): seeded, the town invasion succeeds, every eligible contributor
 * (the leaver after its rejoin too) is rewarded exactly once, the idle character gets nothing and
 * the fake ledger agrees; plus the pure `evaluateInvasion` rules and the event invariants.
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import type { ContentBundle } from '@ronnage/content-schema';
import { GAME_MODULES, type Simulation, type TickReport } from '@ronnage/sim';
import { beforeAll, describe, expect, it } from 'vitest';
import { defaultTicks, parseCliArgs } from './args';
import { DEFAULT_INVARIANTS, runSimulation } from './index';
import { createEventInvariants } from './invariants';
import {
  createInvasionScenario,
  evaluateInvasion,
  formatInvasionStats,
  INVASION_DEFAULTS,
  type InvasionEvaluationInput,
} from './invasion-scenario';

const CONTENT_DIR = resolve(import.meta.dirname, '../../../content');
let content: ContentBundle;

beforeAll(async () => {
  const result = await checkContent(CONTENT_DIR);
  if (!result.ok) throw new Error(result.issues.map((i) => i.message).join('\n'));
  content = result.bundle;
});

function runInvasion(seed: number) {
  const scenario = createInvasionScenario({ content, seed });
  const result = runSimulation({
    ticks: INVASION_DEFAULTS.maxTicks,
    seed,
    tickMs: 100,
    content,
    modules: GAME_MODULES,
    invariants: [...DEFAULT_INVARIANTS, ...scenario.invariants],
    beforeTick: (sim, tick) => scenario.beforeTick(sim, tick),
    afterTick: (sim, report) => scenario.afterTick(sim, report),
    stopWhen: (sim) => scenario.done?.(sim) === true,
  });
  return { result, summary: scenario.summary() };
}

describe('scenario invasion on the real content', () => {
  it('succeeds with seed 42: rewards == eligible contributors, leaver held and rewarded', () => {
    const { result, summary } = runInvasion(42);
    expect(result.violations).toEqual([]);
    expect(result.ticks).toBeLessThan(INVASION_DEFAULTS.maxTicks);
    const stats = summary.invasion;
    expect(stats?.problems).toEqual([]);
    expect(stats).toMatchObject({
      eventId: 'event.ashen_raid',
      outcome: 'success',
      waves: 3,
      wavesCleared: 3,
      // 4 wardens + 2 mages + the leaver; the idle character has no points.
      contributors: 7,
      eligible: 7,
      rewarded: 7,
      held: 1,
      forfeited: 0,
      leaverLeft: true,
      leaverBack: true,
    });
    expect(stats?.points['idle-0']).toBeUndefined();
    expect(Object.keys(stats?.points ?? {}).sort()).toEqual([
      'leaver-0',
      'mage-0',
      'mage-1',
      'warden-0',
      'warden-1',
      'warden-2',
      'warden-3',
    ]);
    expect(formatInvasionStats(stats!, 100)).toMatch(
      /^invasion: success waves 3\/3 contributors 7 rewarded 7 held 1 forfeited 0 duration \d+(\.\d)?s$/,
    );
  });

  // Two full runs over the 1 km world (M6.2): well over the 5 s default on a loaded machine.
  it('is deterministic: the same seed gives the same digest', { timeout: 60_000 }, () => {
    expect(runInvasion(42).result.digest).toBe(runInvasion(42).result.digest);
  });
});

describe('evaluateInvasion', () => {
  const ok: InvasionEvaluationInput = {
    startResult: 'ok',
    outcome: 'success',
    eligibleAtSuccess: ['a', 'b'],
    planned: ['a', 'b'],
    delivered: [
      { characterId: 'a', currency: 120, inventoryFailed: false },
      { characterId: 'b', currency: 120, inventoryFailed: false },
    ],
    forfeited: [],
    idle: ['i'],
    leaver: 'b',
    ledgerOf: (id) =>
      id === 'i'
        ? []
        : [
            {
              reason: 'event_reward',
              mutationId: id === 'a' ? 1 : 2,
              op: 'currency',
              currencyDelta: 120,
            },
          ],
    currencyOf: () => 120,
  };

  it('accepts a clean run', () => {
    expect(evaluateInvasion(ok)).toEqual([]);
  });

  it('reports failures, mismatches, duplicates, idle rewards and ledger problems', () => {
    expect(
      evaluateInvasion({
        ...ok,
        startResult: 'event_running',
        outcome: 'failure',
        eligibleAtSuccess: ['a', 'b', 'c'],
        delivered: [...ok.delivered, { characterId: 'a', currency: 120, inventoryFailed: false }],
        forfeited: ['c'],
        idle: ['a'],
        ledgerOf: (id) =>
          id === 'a'
            ? [
                { reason: 'event_reward', mutationId: 1, op: 'currency', currencyDelta: 120 },
                { reason: 'event_reward', mutationId: 3, op: 'currency', currencyDelta: 120 },
              ]
            : [],
      }),
    ).toEqual([
      'events.start answered event_running',
      'outcome failure, not success',
      'planned rewards [a, b] != eligible contributors [a, b, c]',
      'a character was rewarded twice',
      'forfeited rewards: c',
      'the idle character a got a reward',
      'the idle character a has event_reward ledger rows',
      'a: 2 event_reward ledger groups',
      'a: event_reward currency 240, expected 120',
      'b: 0 event_reward ledger groups',
      'b: event_reward currency 0, expected 120',
      'a: 2 event_reward ledger groups',
      'a: event_reward currency 240, expected 120',
    ]);
  });
});

describe('event invariants', () => {
  it('flag a reward without a plan and a reward that ends twice', () => {
    const [, once] = createEventInvariants(content);
    const sim = {} as Simulation;
    const report = (events: TickReport['events']): TickReport => ({
      tick: 1,
      nowMs: 100,
      commands: [],
      events,
    });
    const delivered = {
      type: 'events.reward_delivered' as const,
      payload: {
        runId: 1,
        eventId: 'event.x',
        characterId: 'a',
        entity: 5,
        xp: 1,
        sp: 0,
        currency: 0,
        items: [],
        itemsForfeited: false,
        inventoryFailed: false,
        xpForfeited: false,
      },
    };
    expect(once?.check(sim, report([delivered]))).toMatch(/1:a ended without a plan/);
    const planned = {
      type: 'events.rewards_planned' as const,
      payload: {
        runId: 2,
        eventId: 'event.x',
        rewards: [
          { runId: 2, eventId: 'event.x', characterId: 'b', xp: 1, sp: 0, currency: 0, items: [] },
        ],
      },
    };
    const second = { ...delivered, payload: { ...delivered.payload, runId: 2, characterId: 'b' } };
    expect(once?.check(sim, report([planned, second]))).toBeNull();
    expect(once?.check(sim, report([second]))).toMatch(/2:b ended twice/);
  });
});

describe('CLI defaults of the invasion scenario', () => {
  it('runs up to maxTicks by default (it stops when done), --ticks still wins', () => {
    expect(defaultTicks('invasion')).toBe(INVASION_DEFAULTS.maxTicks);
    expect(defaultTicks('walkers')).toBe(1000);
    expect(parseCliArgs(['--scenario', 'invasion'], '/b.json').ticks).toBe(12_000);
    expect(parseCliArgs(['--scenario', 'invasion', '--ticks', '50'], '/b.json').ticks).toBe(50);
  });
});
