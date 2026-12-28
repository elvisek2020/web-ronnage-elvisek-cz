/**
 * M6.3 §11: where a character wakes up after death on the REAL map, with the port town Kotvín known by
 * default. Nearest respawn point (straight line) whose stone the character knows; so a death in the far
 * south of the old lands now leads to the coast instead of to Lipovec (release note). M6.4: and every stone can be travelled to.
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import type { ContentBundle } from '@ronnage/content-schema';
import {
  applyDamage,
  DISCOVERY_COMMANDS,
  findPlayerEntity,
  GAME_MODULES,
  Position,
  PRESENCE_COMMANDS,
  TRAVEL_COMMANDS,
  VITALS_COMMANDS,
  type DiscoveryRestorePayload,
  type SpawnPayload,
} from '@ronnage/sim';
import { contextOf, createTestSimulation } from '@ronnage/sim/testing';
import { beforeAll, describe, expect, it } from 'vitest';
import { cellIndexAt, scenarioGrid } from './nav';

const ZONE_ID = 'zone.greenhollow';
let content: ContentBundle;

beforeAll(async () => {
  const result = await checkContent(resolve(import.meta.dirname, '../../../content'));
  if (!result.ok) throw new Error(`content invalid: ${JSON.stringify(result.issues.slice(0, 5))}`);
  content = result.bundle;
});

/** Dies at the point knowing the default stones plus `known`; the id of the respawn point used. */
function wakeUp(at: { x: number; z: number }, known: readonly string[] = []): string {
  const sim = createTestSimulation({ modules: GAME_MODULES, seed: 7, content });
  sim.enqueue({
    type: PRESENCE_COMMANDS.spawn,
    actor: null,
    payload: {
      characterId: 'char-a',
      name: 'Poutnik',
      classId: 'class.warden',
      zoneId: ZONE_ID,
      position: { ...at, heading: 0 },
    } satisfies SpawnPayload,
  });
  sim.step();
  const hero = findPlayerEntity(sim.world, 'char-a');
  if (hero === undefined) throw new Error('the character did not spawn');
  sim.enqueue({
    type: DISCOVERY_COMMANDS.restore,
    actor: null,
    payload: {
      entity: hero,
      waystones: [...known],
      landmarks: [],
    } satisfies DiscoveryRestorePayload,
  });
  for (const { result, command } of sim.step().commands)
    expect(result, command.type).toEqual({ ok: true });
  applyDamage(contextOf(sim), hero, 1_000_000, null);
  sim.step();
  sim.enqueue({ type: VITALS_COMMANDS.respawn, actor: hero, payload: {} });
  const { events } = sim.step();
  const used = events.filter((event) => event.type === 'travel.respawn_point');
  expect(used).toHaveLength(1);
  const { pointId, x, z } = used[0]!.payload as { pointId: string; x: number; z: number };
  const position = sim.world.require(hero, Position);
  expect(Math.hypot(position.x - x, position.z - z)).toBeLessThan(0.1);
  const point = content.zones[ZONE_ID]!.respawn_points!.find(({ id }) => id === pointId)!.point;
  expect(Math.hypot(x - point.x, z - point.z)).toBeLessThan(1);
  const grid = scenarioGrid(content, ZONE_ID);
  expect(grid.blocked[cellIndexAt(grid, x, z)]).toBe(0);
  return pointId;
}

describe('waystones of the real map (M6.4)', () => {
  it('from the first one to every other: known, travelled to, standing on free ground beside it', () => {
    const zone = content.zones[ZONE_ID]!;
    const grid = scenarioGrid(content, ZONE_ID);
    const [first, ...others] = zone.waystones!;
    expect(others.map(({ id }) => id)).toEqual(
      expect.arrayContaining(['rakosna_south', 'solnicky', 'podmajaci', 'utesy']),
    );
    for (const stone of others) {
      const sim = createTestSimulation({ modules: GAME_MODULES, seed: 11, content });
      const position = { x: first!.x, z: first!.z + 2.5, heading: 0 };
      const payload = {
        characterId: 'char-a',
        name: 'Poutnik',
        classId: 'class.warden',
        zoneId: ZONE_ID,
        position,
      } satisfies SpawnPayload;
      sim.enqueue({ type: PRESENCE_COMMANDS.spawn, actor: null, payload });
      sim.step();
      const hero = findPlayerEntity(sim.world, 'char-a')!;
      const restore = { entity: hero, waystones: [stone.id], landmarks: [] };
      sim.enqueue({ type: DISCOVERY_COMMANDS.restore, actor: null, payload: restore });
      sim.step();
      sim.enqueue({ type: TRAVEL_COMMANDS.start, actor: hero, payload: { to: stone.id } });
      for (const { result } of sim.step().commands) expect(result, stone.id).toEqual({ ok: true });
      for (let k = 0; k < 50; k++) sim.step();
      const { x, z } = sim.world.require(hero, Position);
      expect(Math.hypot(x - stone.x, z - stone.z), stone.id).toBeLessThan(4.6);
      expect(grid.blocked[cellIndexAt(grid, x, z)], stone.id).toBe(0);
    }
  });
});

describe('respawn on the real map (M6.3 §11)', () => {
  it('a newcomer who dies at (600, 800) wakes in Lipovec, in Kotvín or near Rákosná only when it knows them', () => {
    expect(wakeUp({ x: 600, z: 800 })).toBe('lipovec');
    expect(wakeUp({ x: 600, z: 800 }, ['kotvin'])).toBe('kotvin');
    expect(wakeUp({ x: 600, z: 800 }, ['rakosna'])).toBe('rakosna');
    expect(wakeUp({ x: 600, z: 800 }, ['rakosna', 'hlaska'])).toBe('hlaska');
  });

  it('everybody who dies in the meadows of Kotvín and knows its stone wakes there, whatever else they know', () => {
    const all = ['kotvin', 'rakosna', 'sedlo', 'hlaska'];
    for (const at of [
      { x: 516, z: 1438 },
      { x: 706, z: 1412 },
      { x: 360, z: 1294 },
      { x: 505, z: 1090 },
    ]) {
      expect(wakeUp(at, all), `(${at.x}, ${at.z})`).toBe('kotvin');
    }
  });

  it('Slaniska and Vraní útesy wake in their village once its stone is known, else in Kotvín (M6.4)', () => {
    const west = { x: 100, z: 1400 };
    const east = { x: 960, z: 1440 };
    expect(wakeUp(west, ['kotvin'])).toBe('kotvin');
    expect(wakeUp(west, ['kotvin', 'solnicky'])).toBe('solnicky');
    expect(wakeUp(east, ['kotvin'])).toBe('kotvin');
    expect(wakeUp(east, ['kotvin', 'podmajaci'])).toBe('podmajaci');
    // The stone of the cliffs and the one of Zvěd Vít are for travelling only.
    expect(wakeUp({ x: 905, z: 1252 }, ['kotvin', 'utesy'])).toBe('kotvin');
    expect(wakeUp({ x: 466, z: 594 }, ['rakosna_south'])).not.toBe('rakosna_south');
  });

  it('the alder wood wakes in its camp once its stone is known, else far away', () => {
    expect(wakeUp({ x: 200, z: 940 }, ['kotvin', 'rakosna', 'olsiny'])).toBe('olsiny');
    expect(wakeUp({ x: 200, z: 940 }, ['kotvin', 'rakosna'])).toBe('kotvin');
    expect(wakeUp({ x: 45, z: 895 }, ['olsiny'])).toBe('olsiny');
  });

  it('around Lipovec nothing changed: the glades, the heath and the lake wake there', () => {
    for (const at of [
      { x: 150, z: 136 },
      { x: 200, z: 316 },
      { x: 330, z: 140 },
      { x: 390, z: 405 },
    ]) {
      expect(wakeUp(at), `(${at.x}, ${at.z})`).toBe('lipovec');
    }
  });
});
