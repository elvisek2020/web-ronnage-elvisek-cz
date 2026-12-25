/**
 * Tests of the sim-runner scenario `chest` and its invariants (M6.5, docs/modules/chest.md). Test content only: the open zone with
 * one keeper.
 */
import type { ContentBundle } from '@ronnage/content-schema';
import { snapshotTotals, type ChestSnapshot } from '@ronnage/shared';
import { ChestView, GAME_MODULES, type Simulation, type TickReport } from '@ronnage/sim';
import {
  autoCommitInventory,
  createTestSimulation,
  TEST_CHEST_RULES,
  withTestChests,
  withTestPeople,
} from '@ronnage/sim/testing';
import { describe, expect, it } from 'vitest';
import { defaultTicks, defaultWalkers, parseCliArgs } from './args';
import { createChestInvariants, MAX_BEHIND_TICKS } from './chest-invariants';
import {
  CHEST_DEFAULTS,
  createChestScenario,
  evaluateChest,
  formatChestStats,
} from './chest-scenario';
import { DEFAULT_INVARIANTS, runSimulation } from './index';
import type { ChestStats } from './scenario';
import { OPEN_ZONE, testContent } from './testing';

const content = (enabled: boolean): ContentBundle => {
  const zone = { ...OPEN_ZONE, spawns: [] };
  return withTestChests(withTestPeople({ ...testContent(), zones: { [zone.id]: zone } }, zone.id), {
    enabled,
  });
};

function run(seed: number, ticks: number) {
  // Switched off in the content: the scenario tries the chests all the same.
  const scenario = createChestScenario({ content: content(false), seed, walkers: 8 });
  const result = runSimulation({
    ticks,
    seed,
    tickMs: 100,
    content: scenario.content!,
    modules: GAME_MODULES,
    invariants: [...DEFAULT_INVARIANTS, ...scenario.invariants],
    beforeTick: (sim, tick) => scenario.beforeTick(sim, tick),
    afterTick: (sim, report) => scenario.afterTick(sim, report),
  });
  return { result, stats: scenario.summary().chest! };
}

describe('scenario chest', () => {
  it('every kind of move happens, nothing is made or lost', () => {
    const { result, stats } = run(42, 1500);
    expect(result.violations).toEqual([]);
    expect(evaluateChest(stats)).toEqual([]);
    expect(stats).toMatchObject({ accounts: 4, keepers: 1 });
    expect(stats.returns).toBeGreaterThan(0);
    expect(formatChestStats(stats)).toContain('4 accounts, opened');
  });

  it('is the same with the same seed', () => {
    const [a, b] = [run(7, 300), run(7, 300)];
    expect(a.result.digest).toBe(b.result.digest);
    expect(a.result.violations).toEqual([]);
  });

  it('has its own size on the command line', () => {
    expect([defaultWalkers('chest'), defaultTicks('chest')]).toEqual([
      CHEST_DEFAULTS.walkers,
      CHEST_DEFAULTS.ticks,
    ]);
    expect(parseCliArgs(['--scenario', 'chest'], 'x').scenario).toBe('chest');
  });

  it('names what never happened and what failed without a reason', () => {
    const good: ChestStats = {
      ...{ accounts: 1, opened: 1, keepers: 1, lines: 1, goldIn: 1, goldOut: 1 },
      moves: { put: 1, take: 1, move: 1, sort: 1 },
      shared: { put: 1, take: 1 },
      ...{ seenOfSibling: 1, lostAnswers: 1, staleBags: 1, returns: 1 },
      rejected: { changed: 1, level_too_low: 1, failed: 2 },
    };
    expect(evaluateChest(good)).toEqual([]);
    expect(
      evaluateChest({
        ...good,
        moves: { ...good.moves, sort: 0 },
        rejected: { changed: 1, failed: 4 },
      }),
    ).toEqual([
      'no "sort" ever happened',
      'nobody was ever refused with "level_too_low"',
      '2 moves failed without a reason',
    ]);
  });
});

describe('the invariants notice', () => {
  /** One character with its chests open, and what each invariant says about a changed picture. */
  function look(change: (view: ChestView, sim: Simulation) => void, ticks = 1): string[] {
    const sim = createTestSimulation({ modules: GAME_MODULES, content: content(true) });
    const service = autoCommitInventory(sim);
    const inventory = { revision: 1, currency: 5, items: [] };
    sim.enqueue({
      type: 'presence.spawn',
      actor: null,
      payload: {
        ...{ characterId: 'one', name: 'One', classId: Object.keys(sim.content.classes)[0] },
        ...{ zoneId: OPEN_ZONE.id, position: { x: 57, z: 50, heading: 0 }, inventory },
      },
    });
    sim.step();
    const [entity] = sim.world.query();
    const player = entity as number;
    const chest = (kind: 'own' | 'shared'): ChestSnapshot => service.chestOf('one', kind);
    const view = { own: chest('own'), shared: chest('shared') };
    sim.world.add(player, ChestView, view);
    change(view, sim);
    const checks = createChestInvariants({ get: () => service }, ['one'], () =>
      snapshotTotals(inventory),
    );
    let found: string[] = [];
    for (let i = 0; i < ticks; i++) {
      const report: TickReport = sim.step();
      found = checks.flatMap((check) => (check.check(sim, report) === null ? [] : [check.id]));
    }
    return found;
  }

  it('a picture ahead of the database, one that differs, and one that stays behind', () => {
    expect(look(() => undefined)).toEqual([]);
    expect(look((view) => void view.own.revision++)).toEqual(['chest_view_matches_db']);
    expect(look((view) => void (view.shared.currency = 9))).toEqual(['chest_view_matches_db']);
    const behind = (view: ChestView) => void (view.own.revision = -1);
    expect(look(behind)).toEqual([]);
    expect(look(behind, MAX_BEHIND_TICKS + 2)).toEqual(['chest_view_matches_db']);
  });

  it('things that were made', () => {
    const service = {
      snapshotOf: () => ({ revision: 1, currency: 6, items: [] }),
      ledgerOf: () => [],
      chests: () => [],
    };
    const found = createChestInvariants({ get: () => service as never }, ['one'], () =>
      snapshotTotals({ currency: 5, items: [] }),
    ).map((check) =>
      check.id === 'chest_view_matches_db' ? null : check.check({} as never, {} as never),
    );
    expect(found).toEqual(['chests: one: ledger != things', 'made or lost: , money 6 of 5', null]);
  });
  expect(TEST_CHEST_RULES.enabled).toBe(true);
});
