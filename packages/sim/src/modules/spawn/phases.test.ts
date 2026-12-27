/** P3 (docs/milestones/T2.md §7.1, 1): given a creature that comes with the flood and leaves with the ebb, when the sea moves, it does. */
import type { SpawnPhase, ZoneTide } from '@ronnage/content-schema';
import { tidePeriodMs } from '@ronnage/shared';
import { describe, expect, it } from 'vitest';
import type { EntityId, Simulation } from '../../core';
import {
  contextOf,
  createTestContent,
  createTestMap,
  createTestMob,
  createTestSimulation,
  createTestZone,
  eventLog,
  runTicks,
  TEST_TIDE,
  TEST_TIDE_MS,
} from '../../testing';
import { seaByHand } from '../../testing/sea';
import { movementModule } from '../movement';
import { presenceModule } from '../presence';
import { spatialModule } from '../spatial';
import { applyDamage, vitalsModule } from '../vitals';
import { callRare, holdRespawns, Mob, SPAWN_COMMANDS, spawnModule } from './index';

const ZONE = 'zone.test_shore';
const LANDLORD = createTestMob({ id: 'mob.test_landlord', respawnS: 1 });
const CRAB = createTestMob({ id: 'mob.test_crab', respawnS: 1 });
const PERIOD = tidePeriodMs(TEST_TIDE);

interface Shore {
  sim: Simulation;
  /** Moves the sea to this time of the world and runs a tick. */
  at(worldMs: number): void;
  who(templateId?: string): EntityId[];
}

function shore(
  options: { phase?: SpawnPhase; startMs?: number; tide?: ZoneTide | null; count?: number } = {},
): Shore {
  const { phase = { from: 'flood', to: 'ebb' }, startMs = TEST_TIDE_MS.ebb, count = 1 } = options;
  const { tide = TEST_TIDE } = options;
  const map = createTestMap(
    'map.test_shore',
    Array.from({ length: 40 }, () => '.'.repeat(40)),
  );
  const zone = {
    ...createTestZone({ id: ZONE, spawn: { x: 1, z: 1 }, map }),
    spawns: [
      { mob: LANDLORD.id, count, center: { x: 14, z: 14 }, radius: 1, phase },
      { mob: CRAB.id, count: 1, center: { x: 6, z: 6 }, radius: 1 },
    ],
  };
  const base = createTestContent();
  const sim = createTestSimulation({
    modules: [spatialModule, presenceModule, movementModule, vitalsModule, spawnModule],
    content: createTestContent({
      maps: { [map.id]: map },
      zones: { [ZONE]: zone },
      mobs: { [LANDLORD.id]: LANDLORD, [CRAB.id]: CRAB },
      balance: { ...base.balance, spawn: { corpse_s: 4, spawn_attempts: 20 } },
    }),
  });
  const sea = seaByHand(sim, startMs, { tide });
  sim.enqueue({ type: SPAWN_COMMANDS.populate, actor: null, payload: { zoneId: ZONE } });
  sim.step();
  return {
    sim,
    at(ms) {
      sea.worldMs = ms;
      sim.step();
    },
    who: (templateId = LANDLORD.id) =>
      sim.world.query(Mob).filter((one) => sim.world.get(one, Mob)?.templateId === templateId),
  };
}

const beat = ({ sim }: Shore, mob: EntityId): void => {
  applyDamage(contextOf(sim), mob, 100_000, null);
};

describe('a spawn with a phase', () => {
  it('comes when its phase begins and goes when the other one does, the others stay', () => {
    const log = shore();
    expect(log.who()).toHaveLength(0);
    log.at(TEST_TIDE_MS.rising);
    expect(log.who()).toHaveLength(0);
    log.at(TEST_TIDE_MS.flood);
    const [here] = log.who();
    expect(here).toBeDefined();
    log.at(TEST_TIDE_MS.falling);
    expect(log.who()).toEqual([here]);
    log.at(PERIOD + 1);
    expect(log.who()).toHaveLength(0);
    expect(log.who(CRAB.id)).toHaveLength(1);
    log.at(PERIOD + TEST_TIDE_MS.flood);
    expect(log.who()).toHaveLength(1);
  });

  it('is there at once when the zone starts between the two, and never before the first tick', () => {
    expect(shore({ startMs: TEST_TIDE_MS.falling }).who()).toHaveLength(1);
    expect(shore({ startMs: TEST_TIDE_MS.warning }).who()).toHaveLength(0);
  });

  it('comes once a tide: beaten it stays away whatever respawn_s says, the next flood brings it again', () => {
    const log = shore({ startMs: TEST_TIDE_MS.flood, count: 2 });
    const [first, second] = log.who();
    beat(log, first!);
    runTicks(log.sim, 60); // its corpse is gone, `respawn_s` and `corpse_s` are over
    expect(log.who()).toEqual([second]);
    log.at(TEST_TIDE_MS.falling);
    expect(log.who()).toEqual([second]);
    log.at(PERIOD + TEST_TIDE_MS.flood);
    expect(log.who()).toHaveLength(2);
  });

  it('nobody comes twice after the clock jumped back, also when he has only gone home', () => {
    const log = shore({ startMs: TEST_TIDE_MS.flood });
    log.at(PERIOD + TEST_TIDE_MS.ebb);
    expect(log.who()).toHaveLength(0);
    log.at(TEST_TIDE_MS.falling);
    expect(log.who()).toHaveLength(0);
  });

  it('stays until its fight is over', () => {
    const log = shore({ startMs: TEST_TIDE_MS.falling });
    const [here] = log.who();
    applyDamage(contextOf(log.sim), here!, 1, null);
    log.at(PERIOD + 1);
    expect(log.who()).toEqual([here]);
    const after = eventLog(runTicks(log.sim, 81)); // `out_of_combat_s` 8
    expect(log.who()).toHaveLength(0);
    expect(after.filter(({ type }) => type === 'spawn.mob_removed')).toMatchObject([
      { payload: { entity: here, templateId: LANDLORD.id } },
    ]);
  });

  it('leaves its body for as long as every other', () => {
    const log = shore({ startMs: TEST_TIDE_MS.falling });
    beat(log, log.who()[0]!);
    log.at(PERIOD + 1);
    expect(log.who()).toHaveLength(1);
    runTicks(log.sim, 41);
    expect(log.who()).toHaveLength(0);
  });

  it('a window over low water belongs to the tide it opened in', () => {
    const log = shore({ phase: { from: 'falling', to: 'rising' }, startMs: TEST_TIDE_MS.falling });
    beat(log, log.who()[0]!);
    runTicks(log.sim, 45);
    log.at(PERIOD + TEST_TIDE_MS.ebb);
    expect(log.who()).toHaveLength(0);
    log.at(PERIOD + TEST_TIDE_MS.falling);
    expect(log.who()).toHaveLength(1);
  });

  it('waits while its slot is held, needs a sea, and is no place a hunter could call somebody to', () => {
    const held = shore();
    holdRespawns(held.sim.world, new Set([0]));
    held.at(TEST_TIDE_MS.flood);
    expect(held.who()).toHaveLength(0);
    holdRespawns(held.sim.world, new Set());
    held.at(TEST_TIDE_MS.flood);
    const [here] = held.who();
    expect(here).toBeDefined();
    beat(held, here!);
    expect(callRare(contextOf(held.sim), here!, CRAB.id, [0])).toBe(false);
    expect(shore({ startMs: TEST_TIDE_MS.flood, tide: null }).who()).toHaveLength(0);
  });
});
