import type { ContentBundle } from '@ronnage/content-schema';
import { pino } from 'pino';
import { beforeEach, describe, expect, it } from 'vitest';
import { createMetrics, type ServerMetrics } from '../src/metrics';
import {
  MAX_PENDING_HEAT_KEYS,
  type TelemetryPlayer,
  ZoneTelemetry,
  type ZoneTelemetryHost,
} from '../src/rooms/zone-telemetry';
import type {
  HeatCellSample,
  HeatCellTotal,
  TelemetryHeatRepository,
  TelemetrySettings,
} from '../src/telemetry/types';
import { histogramCount, counterValue, gaugeValue } from './support-room';
import { TEST_ZONE, testContent } from './fixtures';

/**
 * P1.2 (docs/milestones/P1.2.md §5.3): ZoneTelemetry with a fake host and an in-test fake heat
 * repository (independent of the memory/Drizzle repositories).
 */
const ZONE = TEST_ZONE.id;
const HOUR = Date.UTC(2026, 11, 21, 22);
const SETTINGS: TelemetrySettings = {
  enabled: true,
  sampleIntervalMs: 10_000,
  heatFlushIntervalMs: 60_000,
};

class FakeHeat implements TelemetryHeatRepository {
  readonly batches: HeatCellSample[][] = [];
  fail = 0;
  private release: (() => void) | null = null;
  hold = false;

  async addSamples(rows: readonly HeatCellSample[]): Promise<void> {
    if (this.hold) await new Promise<void>((resolve) => (this.release = resolve));
    if (this.fail > 0) {
      this.fail--;
      throw new Error('database unavailable');
    }
    this.batches.push([...rows]);
  }
  open(): void {
    this.hold = false;
    this.release?.();
  }
  deleteOlderThan(): Promise<number> {
    return Promise.resolve(0);
  }
  totals(): Promise<HeatCellTotal[]> {
    return Promise.resolve([]);
  }
  stats() {
    return Promise.resolve({ oldest: null, newest: null, rows: 0 });
  }
}

class FakeHost implements ZoneTelemetryHost {
  players: TelemetryPlayer[] = [];
  readonly mobs = new Set<number>();
  /** M4.9: character ids that are NOT their account's first character (default: all newcomers). */
  readonly alts = new Set<string>();
  livePlayers(): Iterable<TelemetryPlayer> {
    return this.players;
  }
  isMob(entity: number): boolean {
    return this.mobs.has(entity);
  }
  isFunnelNewcomer(characterId: string): boolean {
    return !this.alts.has(characterId);
  }
  /** M4.15: entities with the staff test mode on. */
  readonly testing = new Set<number>();
  isSuperMode(entity: number): boolean {
    return this.testing.has(entity);
  }
}

/** TEST_ZONE with two areas (town first wins where they overlap) and max level 12. */
function content(): ContentBundle {
  const base = testContent();
  return {
    ...base,
    balance: { ...base.balance, xp_curve: { ...base.balance.xp_curve, max_level: 12 } },
    zones: {
      [ZONE]: {
        ...TEST_ZONE,
        areas: [
          {
            id: 'town',
            name_key: 'area.t.town',
            kind: 'town',
            rect: { x: 0, z: 0, width: 20, depth: 20 },
          },
          {
            id: 'meadow',
            name_key: 'area.t.meadow',
            kind: 'wild',
            level_range: { min: 1, max: 3 },
            rect: { x: 10, z: 10, width: 40, depth: 40 },
          },
        ],
      },
    },
  };
}

let metrics: ServerMetrics;
let host: FakeHost;
let heat: FakeHeat;
let telemetry: ZoneTelemetry;

function make(heatRepo: TelemetryHeatRepository | null = heat): ZoneTelemetry {
  return new ZoneTelemetry(
    {
      zoneId: ZONE,
      content: content(),
      metrics,
      log: pino({ level: 'silent' }),
      settings: SETTINGS,
      heat: heatRepo,
    },
    host,
  );
}

beforeEach(() => {
  metrics = createMetrics();
  host = new FakeHost();
  heat = new FakeHeat();
  telemetry = make();
});

const entered = (entity: number, progress?: { level: number; xp: number; sp: number }) => ({
  entity,
  characterId: `c${entity}`,
  name: `Hrac${entity}`,
  classId: 'class.test_fighter',
  x: 1,
  z: 1,
  heading: 0,
  ...(progress ? { progress } : {}),
});
const left = (entity: number) => ({
  entity,
  characterId: `c${entity}`,
  x: 1,
  z: 1,
  heading: 0,
  reason: 'leave' as const,
});
const funnel = (step: string) => counterValue(metrics.newcomerFunnel, { step });

describe('ZoneTelemetry', () => {
  it('pre-creates zero series for bands, causes, funnel steps and areas', async () => {
    const bands = (await metrics.levelUpsByBand.get()).values.map((v) => v.labels.band);
    expect(bands).toEqual(['2-5', '6-10', '11-12']);
    const causes = (await metrics.playerDeaths.get()).values.map((v) => v.labels.cause);
    expect(causes).toEqual(['mob', 'other']);
    expect((await metrics.newcomerFunnel.get()).values).toHaveLength(6);
    for (const area of ['town', 'meadow', 'none']) {
      expect(await gaugeValue(metrics.playersByArea, { zone: ZONE, area })).toBe(0);
    }
  });

  it('observes one session from enter to leave', async () => {
    telemetry.playerEntered(entered(1), HOUR);
    telemetry.playerLeft(left(1), HOUR + 90_000);
    telemetry.playerLeft(left(1), HOUR + 99_000); // untracked now: ignored
    expect(await histogramCount(metrics.sessionDuration)).toBe(1);
    const { values } = await metrics.sessionDuration.get();
    expect(values.find((v) => v.metricName?.endsWith('_sum'))?.value).toBe(90);
  });

  it('counts deaths of tracked players by cause', async () => {
    host.mobs.add(50);
    telemetry.playerEntered(entered(1), HOUR);
    telemetry.died({ entity: 1, killer: 50, x: 0, z: 0 });
    telemetry.died({ entity: 1, killer: null, x: 0, z: 0 });
    telemetry.died({ entity: 1, killer: 2, x: 0, z: 0 });
    telemetry.died({ entity: 50, killer: 1, x: 0, z: 0 }); // a mob: not a player death
    expect(await counterValue(metrics.playerDeaths, { cause: 'mob' })).toBe(1);
    expect(await counterValue(metrics.playerDeaths, { cause: 'other' })).toBe(2);
  });

  it('counts first_kill once, only for fresh characters and kill XP', async () => {
    telemetry.playerEntered(entered(1), HOUR); // no progress = fresh
    telemetry.playerEntered(entered(2, { level: 1, xp: 0, sp: 0 }), HOUR);
    telemetry.playerEntered(entered(3, { level: 1, xp: 40, sp: 2 }), HOUR); // killed before
    const xp = (entity: number, source: number | null) => ({
      entity,
      xp: 10,
      sp: 1,
      source,
      level: 1,
      totalXpInLevel: 10,
    });
    telemetry.xpGained(xp(1, null)); // not a kill
    expect(await funnel('first_kill')).toBe(0);
    telemetry.xpGained(xp(1, 50));
    telemetry.xpGained(xp(1, 51));
    telemetry.xpGained(xp(2, 50));
    telemetry.xpGained(xp(3, 50));
    expect(await funnel('first_kill')).toBe(2);
  });

  it('counts level-ups by band and the level funnel steps', async () => {
    telemetry.playerEntered(entered(1, { level: 1, xp: 0, sp: 0 }), HOUR);
    telemetry.playerEntered(entered(2, { level: 11, xp: 0, sp: 0 }), HOUR);
    telemetry.leveledUp({ entity: 1, level: 2, previousLevel: 1 });
    telemetry.leveledUp({ entity: 1, level: 6, previousLevel: 4 });
    telemetry.leveledUp({ entity: 2, level: 12, previousLevel: 11 });
    expect(await counterValue(metrics.levelUpsByBand, { band: '2-5' })).toBe(1);
    expect(await counterValue(metrics.levelUpsByBand, { band: '6-10' })).toBe(1);
    expect(await counterValue(metrics.levelUpsByBand, { band: '11-12' })).toBe(1);
    expect(await funnel('level_2')).toBe(1);
    expect(await funnel('level_5')).toBe(1);
    // The room counts the other funnel steps elsewhere.
    expect(await funnel('account_created')).toBe(0);
  });

  it('never counts funnel steps of an alternative character (M4.9)', async () => {
    host.alts.add('c2');
    telemetry.playerEntered(entered(1, { level: 1, xp: 0, sp: 0 }), HOUR); // first character
    telemetry.playerEntered(entered(2, { level: 1, xp: 0, sp: 0 }), HOUR); // an alt
    const kill = (entity: number) => ({
      entity,
      xp: 10,
      sp: 1,
      source: 50,
      level: 1,
      totalXpInLevel: 10,
    });
    telemetry.xpGained(kill(1));
    telemetry.xpGained(kill(2));
    telemetry.leveledUp({ entity: 1, level: 2, previousLevel: 1 });
    telemetry.leveledUp({ entity: 2, level: 5, previousLevel: 1 });
    expect(await funnel('first_kill')).toBe(1);
    expect(await funnel('level_2')).toBe(1);
    expect(await funnel('level_5')).toBe(0);
    // Level bands still count every character.
    expect(await counterValue(metrics.levelUpsByBand, { band: '2-5' })).toBe(2);
    // An untracked entity (never entered) counts no funnel step either.
    telemetry.leveledUp({ entity: 9, level: 5, previousLevel: 4 });
    expect(await funnel('level_5')).toBe(0);
  });

  it('M4.15: a session that used the staff test mode leaves the funnel, bands pause while it is on', async () => {
    const kill = { entity: 1, xp: 10, sp: 1, source: 50, level: 1, totalXpInLevel: 10 };
    telemetry.playerEntered(entered(1, { level: 1, xp: 0, sp: 0 }), HOUR);
    host.testing.add(1);
    telemetry.superUsed(1);
    telemetry.xpGained(kill);
    telemetry.leveledUp({ entity: 1, level: 2, previousLevel: 1 });
    expect(await counterValue(metrics.levelUpsByBand, { band: '2-5' })).toBe(0);
    // Off again: the bands count, the funnel never does in this session.
    host.testing.delete(1);
    telemetry.leveledUp({ entity: 1, level: 5, previousLevel: 2 });
    expect(await counterValue(metrics.levelUpsByBand, { band: '2-5' })).toBe(1);
    for (const step of ['first_kill', 'level_2', 'level_5']) expect(await funnel(step)).toBe(0);
  });

  it('M4.15: counts a testing player in the area gauge but not in the heat map', async () => {
    host.players = [
      { x: 5, z: 5, superMode: true },
      { x: 15, z: 15, superMode: false },
    ];
    telemetry.tick(HOUR);
    telemetry.tick(HOUR + 10_000);
    expect(await gaugeValue(metrics.playersByArea, { zone: ZONE, area: 'town' })).toBe(2);
    expect(await counterValue(metrics.telemetryHeatSamples)).toBe(1);
  });

  it('samples players per area one interval after the first tick', async () => {
    host.players = [
      { x: 5, z: 5 }, // town
      { x: 15, z: 15 }, // town and meadow: town is first
      { x: 30, z: 30 }, // meadow
      { x: 90, z: 90 }, // none
    ];
    telemetry.tick(HOUR);
    expect(await counterValue(metrics.telemetryHeatSamples)).toBe(0);
    telemetry.tick(HOUR + 9_999);
    expect(await counterValue(metrics.telemetryHeatSamples)).toBe(0);
    telemetry.tick(HOUR + 10_000);
    expect(await gaugeValue(metrics.playersByArea, { zone: ZONE, area: 'town' })).toBe(2);
    expect(await gaugeValue(metrics.playersByArea, { zone: ZONE, area: 'meadow' })).toBe(1);
    expect(await gaugeValue(metrics.playersByArea, { zone: ZONE, area: 'none' })).toBe(1);
    expect(await counterValue(metrics.telemetryHeatSamples)).toBe(4);
    host.players = [];
    telemetry.tick(HOUR + 20_000);
    expect(await gaugeValue(metrics.playersByArea, { zone: ZONE, area: 'town' })).toBe(0);
  });

  it('aggregates heat cells per hour and flushes on the flush interval', async () => {
    host.players = [
      { x: 1, z: 1 },
      { x: 7, z: 7 },
      { x: 9, z: 1 },
    ];
    telemetry.tick(HOUR);
    telemetry.tick(HOUR + 10_000);
    telemetry.tick(HOUR + 20_000);
    expect(heat.batches).toEqual([]);
    telemetry.tick(HOUR + 60_000); // sample + flush
    await telemetry.flush();
    expect(heat.batches).toHaveLength(1);
    const rows = [...heat.batches[0]!].sort((a, b) => a.cellX - b.cellX);
    expect(rows).toEqual([
      { zoneId: ZONE, bucketStart: new Date(HOUR), cellX: 0, cellZ: 0, samples: 6 },
      { zoneId: ZONE, bucketStart: new Date(HOUR), cellX: 1, cellZ: 0, samples: 3 },
    ]);
    // Nothing pending: no empty write.
    await telemetry.flush();
    expect(heat.batches).toHaveLength(1);
    expect(await counterValue(metrics.telemetryHeatFlushes, { result: 'ok' })).toBe(1);
  });

  it('merges a failed flush back and writes it with the next one', async () => {
    host.players = [{ x: 1, z: 1 }];
    telemetry.tick(HOUR);
    telemetry.tick(HOUR + 10_000);
    heat.fail = 1;
    await telemetry.flush();
    expect(heat.batches).toEqual([]);
    expect(await counterValue(metrics.telemetryHeatFlushes, { result: 'error' })).toBe(1);
    telemetry.tick(HOUR + 20_000);
    await telemetry.flush();
    expect(heat.batches).toEqual([
      [{ zoneId: ZONE, bucketStart: new Date(HOUR), cellX: 0, cellZ: 0, samples: 2 }],
    ]);
  });

  it('never overlaps flushes', async () => {
    host.players = [{ x: 1, z: 1 }];
    telemetry.tick(HOUR);
    telemetry.tick(HOUR + 10_000);
    heat.hold = true;
    const first = telemetry.flush();
    expect(telemetry.flush()).toBe(first);
    heat.open();
    await first;
    expect(heat.batches).toHaveLength(1);
  });

  it('drops the aggregate when a failed flush exceeds the bound', async () => {
    const many: TelemetryPlayer[] = [];
    // 8 m cells: one player per cell, more cells than the bound.
    for (let i = 0; i <= MAX_PENDING_HEAT_KEYS; i++)
      many.push({ x: (i % 400) * 8, z: Math.floor(i / 400) * 8 });
    host.players = many;
    telemetry.tick(HOUR);
    telemetry.tick(HOUR + 10_000);
    heat.fail = 1;
    await telemetry.flush();
    await telemetry.flush();
    expect(heat.batches).toEqual([]);
  });

  it('works without a heat repository', async () => {
    const plain = make(null);
    host.players = [{ x: 1, z: 1 }];
    plain.tick(HOUR);
    plain.tick(HOUR + 60_000);
    await expect(plain.flush()).resolves.toBeUndefined();
    await plain.dispose();
  });

  it('flushes and removes its area series on dispose', async () => {
    host.players = [{ x: 1, z: 1 }];
    telemetry.tick(HOUR);
    telemetry.tick(HOUR + 10_000);
    await telemetry.dispose();
    expect(heat.batches).toHaveLength(1);
    expect(await gaugeValue(metrics.playersByArea, { zone: ZONE, area: 'town' })).toBeUndefined();
    telemetry.tick(HOUR + 100_000); // disposed: inert
    expect(heat.batches).toHaveLength(1);
  });
});
