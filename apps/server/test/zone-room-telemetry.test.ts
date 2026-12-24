/**
 * P1.2 server telemetry through the zone room (docs/milestones/P1.2.md §5.2 item 6, §5.3): the
 * existing bus handlers feed ZoneTelemetry (first kill, level band and funnel, deaths by cause,
 * session length), the room steps sample players per area and the heat map, and no metric ever
 * carries an account id, character id or name.
 */
import {
  type CombatEventsMessage,
  type DiedMessage,
  type LevelUpMessage,
  type SelfMessage,
} from '@ronnage/protocol';
import type { ContentBundle } from '@ronnage/content-schema';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { CharacterRecord } from '../src/characters/types';
import { createMetrics } from '../src/metrics';
import type {
  HeatCellSample,
  HeatCellTotal,
  TelemetryHeatRepository,
} from '../src/telemetry/types';
import { createMemoryModerationRepository } from '../src/persistence/memory-moderation';
import { FakeBotsDirector } from './support-bots';
import {
  combatContent,
  COMBAT_ZONE,
  STRONG_MOB_AT,
  testDeps,
  WEAK_MOB,
  WEAK_MOB_AT,
} from './fixtures';
import {
  counterValue,
  eventually,
  gaugeValue,
  histogramCount,
  joinAs,
  mobsOf,
  type Player,
  playerOf,
  type RoomHarness,
  startRoomServer,
} from './support-room';

const ZONE = COMBAT_ZONE.id;
const TOWN = COMBAT_ZONE.spawn_point;

class RecordingHeat implements TelemetryHeatRepository {
  readonly rows: HeatCellSample[] = [];
  addSamples(rows: readonly HeatCellSample[]): Promise<void> {
    this.rows.push(...rows);
    return Promise.resolve();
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

/** The combat zone with a town area around the spawn point; the weak mob gives a level-up. */
function telemetryContent(): ContentBundle {
  const base = combatContent();
  return {
    ...base,
    zones: {
      [ZONE]: {
        ...COMBAT_ZONE,
        areas: [
          {
            id: 'town',
            name_key: 'area.test.town',
            kind: 'town',
            rect: { x: TOWN.x - 20, z: TOWN.z - 20, width: 40, depth: 40 },
          },
        ],
      },
    },
    mobs: { ...base.mobs, [WEAK_MOB.id]: { ...WEAK_MOB, xp: 150 } },
  };
}

let harness: RoomHarness;
const director = new FakeBotsDirector();
const moderation = createMemoryModerationRepository();
const heat = new RecordingHeat();
const metrics = createMetrics();

beforeAll(async () => {
  harness = await startRoomServer(({ tokens, characters }) =>
    testDeps({
      tokens,
      characters,
      zoneId: ZONE,
      content: telemetryContent(),
      metrics,
      moderation,
      bots: director,
      telemetry: {
        settings: { enabled: true, sampleIntervalMs: 200, heatFlushIntervalMs: 400 },
        heat,
      },
    }),
  );
});
afterEach(async () => {
  await harness.colyseus.cleanup();
});
afterAll(async () => {
  await harness.colyseus.shutdown();
});

type Joined = Player & { self: number; character: CharacterRecord };
let names = 0;

async function joinAt(x: number, z: number, overrides: Partial<CharacterRecord> = {}) {
  names += 1;
  const character = harness.characters.add({
    name: `Pruzkum${names}`,
    zoneId: ZONE,
    x,
    z,
    ...overrides,
  });
  const player = await joinAs(harness, character);
  const { entityId } = await player.log.next<SelfMessage>('self');
  await eventually(() => expect(playerOf(player.room, entityId)).toBeDefined());
  return { ...player, self: entityId, character } satisfies Joined;
}

const funnel = (step: string) => counterValue(metrics.newcomerFunnel, { step });

describe('ZoneRoom telemetry', () => {
  it('counts the first kill, the level band and the level funnel of a fresh character', async () => {
    const [kills, level2, band] = await Promise.all([
      funnel('first_kill'),
      funnel('level_2'),
      counterValue(metrics.levelUpsByBand, { band: '2-5' }),
    ]);
    const fighter = await joinAt(WEAK_MOB_AT.x + 2, WEAK_MOB_AT.z);
    let mobId = 0;
    await eventually(() => {
      const mob = mobsOf(fighter.room).find((m) => m.templateId === WEAK_MOB.id && !m.dead);
      expect(mob).toBeDefined();
      mobId = mob!.id;
    });
    fighter.room.send('attack', { entityId: mobId, seq: 1 });
    await expect(fighter.log.next<LevelUpMessage>('level_up', 1, 10_000)).resolves.toEqual({
      level: 2,
    });
    await eventually(async () => {
      expect(await funnel('first_kill')).toBe(kills + 1);
      expect(await funnel('level_2')).toBe(level2 + 1);
      expect(await counterValue(metrics.levelUpsByBand, { band: '2-5' })).toBe(band + 1);
    });
    expect(
      fighter.log.all<CombatEventsMessage>('combat_events').flatMap((m) => m.events),
    ).toContainEqual(expect.objectContaining({ dst: mobId, killed: true }));
    await fighter.room.leave();
  }, 20_000);

  it('does not count a first kill for a character that already has XP', async () => {
    const kills = await funnel('first_kill');
    const veteran = await joinAt(WEAK_MOB_AT.x - 2, WEAK_MOB_AT.z, { xp: 50 });
    let mobId = 0;
    await eventually(() => {
      const mob = mobsOf(veteran.room).find((m) => m.templateId === WEAK_MOB.id && !m.dead);
      expect(mob).toBeDefined();
      mobId = mob!.id;
    }, 6000);
    veteran.room.send('attack', { entityId: mobId, seq: 1 });
    await veteran.log.next('xp_gain', 1, 10_000);
    expect(await funnel('first_kill')).toBe(kills);
    await veteran.room.leave();
  }, 20_000);

  it('does not count the funnel of an alternative character of an account (M4.9)', async () => {
    const [kills, level2] = await Promise.all([funnel('first_kill'), funnel('level_2')]);
    // The account's first character exists (never joins); the fresh alt is not a newcomer.
    const first = harness.characters.add({ name: `Prvni${names}`, zoneId: ZONE });
    const alt = await joinAt(WEAK_MOB_AT.x + 2, WEAK_MOB_AT.z, { accountId: first.accountId });
    let mobId = 0;
    await eventually(() => {
      const mob = mobsOf(alt.room).find((m) => m.templateId === WEAK_MOB.id && !m.dead);
      expect(mob).toBeDefined();
      mobId = mob!.id;
    }, 6000);
    alt.room.send('attack', { entityId: mobId, seq: 1 });
    await alt.log.next<LevelUpMessage>('level_up', 1, 10_000);
    expect(await funnel('first_kill')).toBe(kills);
    expect(await funnel('level_2')).toBe(level2);
    await alt.room.leave();
  }, 20_000);

  it('counts a death by a mob and the session length', async () => {
    const [deaths, sessions] = await Promise.all([
      counterValue(metrics.playerDeaths, { cause: 'mob' }),
      histogramCount(metrics.sessionDuration),
    ]);
    const victim = await joinAt(STRONG_MOB_AT.x, STRONG_MOB_AT.z + 4);
    await victim.log.next<DiedMessage>('died', 1, 8000);
    await eventually(async () =>
      expect(await counterValue(metrics.playerDeaths, { cause: 'mob' })).toBe(deaths + 1),
    );
    await victim.room.leave();
    await eventually(async () =>
      expect(await histogramCount(metrics.sessionDuration)).toBe(sessions + 1),
    );
  }, 15_000);

  it('leaves the bots of the server out of everything about players (M4.19)', async () => {
    const numbers = async () => ({
      kills: await funnel('first_kill'),
      level2: await funnel('level_2'),
      band: await counterValue(metrics.levelUpsByBand),
      levelUps: await counterValue(metrics.levelUps),
      died: await counterValue(metrics.deaths, { kind: 'player' }),
      deaths: await counterValue(metrics.playerDeaths),
      sessions: await histogramCount(metrics.sessionDuration),
      samples: await counterValue(metrics.telemetryHeatSamples),
      money: await counterValue(metrics.currencyFlow),
    });
    const before = await numbers();
    const [hunter, victim] = [
      harness.characters.add({
        name: 'Botlovec',
        zoneId: ZONE,
        x: WEAK_MOB_AT.x + 2,
        z: WEAK_MOB_AT.z,
      }),
      harness.characters.add({
        name: 'Botobet',
        zoneId: ZONE,
        x: STRONG_MOB_AT.x,
        z: STRONG_MOB_AT.z + 4,
      }),
    ];
    for (const bot of [hunter, victim]) {
      moderation.setBot(bot.accountId);
      director.roster.push(bot.id);
    }
    director.want({ mode: 'life', count: 2, regions: [] });
    const join = (bot: CharacterRecord) =>
      joinAs(harness, bot, { token: harness.tokens.issueBot(bot.accountId) });
    const [first, second] = [await join(hunter), await join(victim)];
    let mobId = 0;
    await eventually(() => {
      const mob = mobsOf(first.room).find((m) => m.templateId === WEAK_MOB.id && !m.dead);
      expect(mob).toBeDefined();
      mobId = mob!.id;
    }, 6000);
    first.room.send('attack', { entityId: mobId, seq: 1 });
    await first.log.next<LevelUpMessage>('level_up', 1, 10_000);
    await second.log.next<DiedMessage>('died', 1, 8000);
    expect(await gaugeValue(metrics.playersByArea, { zone: ZONE, area: 'none' })).toBe(0);
    director.want({ mode: 'off', count: 0 });
    await eventually(async () => expect(await counterValue(metrics.bots.online)).toBe(0));
    expect(await numbers()).toEqual(before);
  }, 25_000);

  it('samples players per area and the heat map without any ids', async () => {
    const player = await joinAt(TOWN.x + 1, TOWN.z + 1);
    await eventually(async () => {
      expect(await gaugeValue(metrics.playersByArea, { zone: ZONE, area: 'town' })).toBe(1);
    });
    expect(await gaugeValue(metrics.playersByArea, { zone: ZONE, area: 'none' })).toBe(0);
    const cell = { cellX: Math.floor((TOWN.x + 1) / 8), cellZ: Math.floor((TOWN.z + 1) / 8) };
    await eventually(() =>
      expect(heat.rows).toContainEqual(expect.objectContaining({ zoneId: ZONE, ...cell })),
    );
    for (const row of heat.rows) {
      expect(Object.keys(row).sort()).toEqual([
        'bucketStart',
        'cellX',
        'cellZ',
        'samples',
        'zoneId',
      ]);
      expect(row.bucketStart.getUTCMinutes()).toBe(0);
      expect(row.samples).toBeGreaterThan(0);
    }
    const text = await metrics.registry.metrics();
    expect(text).not.toContain(player.character.id);
    expect(text).not.toContain(player.character.accountId);
    expect(text).not.toContain(player.character.name);
    await player.room.leave();
  }, 10_000);
});
