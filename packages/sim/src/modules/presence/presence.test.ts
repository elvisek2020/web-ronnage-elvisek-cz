/**
 * Scenario tests for `presence` (docs/milestones/M1.md §5.2): "given seed 42 + a small zone and
 * class, when spawn/despawn commands run, then these events and components follow".
 */
import type { CharacterClass, MapFloor, Zone } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import type { Command, Simulation } from '../../core';
import {
  createTestContent,
  createTestMap,
  createTestSimulation,
  createTestZone,
  eventLog,
  runTicks,
  TEST_CLASS_APPEARANCE,
} from '../../testing';
import { InZone, Position, spatialModule } from '../spatial';
import {
  findPlayerEntity,
  isBot,
  Player,
  PRESENCE_COMMANDS,
  PRESENCE_ERRORS,
  presenceModule,
  type DespawnPayload,
  type SpawnPayload,
} from './index';

const ZONE: Zone = {
  id: 'zone.test_meadow',
  name_key: 'zone.test_meadow.name',
  size: { width: 100, depth: 80 },
  spawn_point: { x: 50, z: 40 },
  spawns: [],
  npcs: [],
  areas: [],
};

const CLASS: CharacterClass = {
  id: 'class.test_fighter',
  name_key: 'class.test_fighter.name',
  description_key: 'class.test_fighter.description',
  appearance: { ...TEST_CLASS_APPEARANCE, color: '#336699' },
  attributes: { str: 10, dex: 10, con: 10, int: 10, wis: 10, will: 10 },
  base_hp: 100,
  base_mp: 10,
  hp_per_level: 10,
  mp_per_level: 1,
  combat: { patk: 10, pdef: 10, matk: 0, mdef: 0, atk_speed: 1, attack_range: 2 },
  growth: { patk: 0, pdef: 0, matk: 0, mdef: 0 },
  starting_zone: 'zone.test_meadow',
  starting_items: [],
  skills: [],
};

const MODULES = [spatialModule, presenceModule];

function newSim(): Simulation {
  return createTestSimulation({
    modules: MODULES,
    seed: 42,
    content: createTestContent({ zones: { [ZONE.id]: ZONE }, classes: { [CLASS.id]: CLASS } }),
  });
}

function spawnPayload(overrides: Partial<SpawnPayload> = {}): SpawnPayload {
  return {
    characterId: 'char-a',
    name: 'Bořivoj',
    classId: CLASS.id,
    zoneId: ZONE.id,
    position: { x: 10, z: 20, heading: 1.5 },
    ...overrides,
  };
}

const spawn = (payload: unknown, actor: number | null = null): Command => ({
  type: PRESENCE_COMMANDS.spawn,
  actor,
  payload,
});

const despawn = (payload: unknown, actor: number | null = null): Command => ({
  type: PRESENCE_COMMANDS.despawn,
  actor,
  payload,
});

const leave = (characterId: string): DespawnPayload => ({ characterId, reason: 'leave' });

describe('presence.spawn', () => {
  it('given a saved position inside the zone, spawns there and keeps the heading', () => {
    const sim = newSim();
    sim.enqueue(spawn(spawnPayload()));
    const report = sim.step();

    expect(report.commands.map((c) => c.result)).toEqual([{ ok: true }]);
    const entity = findPlayerEntity(sim.world, 'char-a');
    expect(entity).toBe(1);
    expect(eventLog([report])).toEqual([
      { type: 'entity.created', payload: { entity: 1 } },
      {
        type: 'presence.player_entered',
        payload: {
          entity: 1,
          characterId: 'char-a',
          name: 'Bořivoj',
          classId: CLASS.id,
          x: 10,
          z: 20,
          heading: 1.5,
        },
      },
    ]);
    expect(sim.world.get(1, Player)).toEqual({
      characterId: 'char-a',
      name: 'Bořivoj',
      classId: CLASS.id,
    });
    expect(sim.world.get(1, Position)).toEqual({ x: 10, z: 20, heading: 1.5 });
  });

  it('accepts a saved position exactly on the zone edge', () => {
    const sim = newSim();
    sim.enqueue(spawn(spawnPayload({ position: { x: 100, z: 0, heading: 0.25 } })));
    sim.step();
    expect(sim.world.get(1, Position)).toEqual({ x: 100, z: 0, heading: 0.25 });
  });

  it.each([
    ['null', null],
    ['outside the zone', { x: 150, z: 20, heading: 2 }],
    ['negative', { x: 10, z: -5, heading: 2 }],
    ['NaN', { x: Number.NaN, z: 20, heading: 2 }],
    ['Infinity', { x: 10, z: Number.POSITIVE_INFINITY, heading: 2 }],
  ])('given a %s saved position, falls back to the zone spawn point with heading 0', (_, pos) => {
    const sim = newSim();
    sim.enqueue(spawn(spawnPayload({ position: pos })));
    const report = sim.step();

    expect(report.commands[0]?.result).toEqual({ ok: true });
    expect(sim.world.get(1, Position)).toEqual({ x: 50, z: 40, heading: 0 });
    expect(report.events.find((e) => e.type === 'presence.player_entered')?.payload).toMatchObject({
      x: 50,
      z: 40,
      heading: 0,
    });
  });

  it('given a usable saved position with a non-finite heading, keeps x/z and faces heading 0', () => {
    const sim = newSim();
    sim.enqueue(spawn(spawnPayload({ position: { x: 10, z: 20, heading: Number.NaN } })));
    sim.step();
    expect(sim.world.get(1, Position)).toEqual({ x: 10, z: 20, heading: 0 });
  });

  it('does not alias the payload position object', () => {
    const sim = newSim();
    const payload = spawnPayload();
    sim.enqueue(spawn(payload));
    sim.step();
    if (payload.position) payload.position.x = 99;
    expect(sim.world.get(1, Position)?.x).toBe(10);
  });

  it('given an unknown zone or class, rejects without creating an entity', () => {
    const sim = newSim();
    sim.enqueue(spawn(spawnPayload({ zoneId: 'zone.nowhere' })));
    sim.enqueue(spawn(spawnPayload({ classId: 'class.nobody' })));
    // Inherited object keys must not count as content entries.
    sim.enqueue(spawn(spawnPayload({ zoneId: 'toString' })));
    sim.enqueue(spawn(spawnPayload({ classId: 'constructor' })));
    // Zone is checked before class.
    sim.enqueue(spawn(spawnPayload({ zoneId: 'zone.nowhere', classId: 'class.nobody' })));
    const report = sim.step();

    expect(report.commands.map((c) => c.result)).toEqual([
      { ok: false, reason: PRESENCE_ERRORS.unknown_zone },
      { ok: false, reason: PRESENCE_ERRORS.unknown_class },
      { ok: false, reason: PRESENCE_ERRORS.unknown_zone },
      { ok: false, reason: PRESENCE_ERRORS.unknown_class },
      { ok: false, reason: PRESENCE_ERRORS.unknown_zone },
    ]);
    expect(report.events).toEqual([]);
    expect(sim.world.entityCount).toBe(0);
  });

  it('given the character is already present, rejects the second spawn', () => {
    const sim = newSim();
    sim.enqueue(spawn(spawnPayload()));
    sim.enqueue(spawn(spawnPayload({ name: 'Jiný', position: null })));
    const reports = runTicks(sim, 1);
    sim.enqueue(spawn(spawnPayload()));
    reports.push(sim.step());

    expect(reports.flatMap((r) => r.commands.map((c) => c.result))).toEqual([
      { ok: true },
      { ok: false, reason: PRESENCE_ERRORS.already_present },
      { ok: false, reason: PRESENCE_ERRORS.already_present },
    ]);
    expect(sim.world.query(Player)).toEqual([1]);
    expect(eventLog(reports).filter((e) => e.type === 'presence.player_entered')).toHaveLength(1);
  });

  it('given two different characters, spawns both with distinct entities', () => {
    const sim = newSim();
    sim.enqueue(spawn(spawnPayload()));
    sim.enqueue(spawn(spawnPayload({ characterId: 'char-b', name: 'Ludmila', position: null })));
    sim.step();

    expect(findPlayerEntity(sim.world, 'char-a')).toBe(1);
    expect(findPlayerEntity(sim.world, 'char-b')).toBe(2);
    expect(findPlayerEntity(sim.world, 'char-c')).toBeUndefined();
  });

  it('given a non-null actor, rejects as forbidden before validating the payload', () => {
    const sim = newSim();
    sim.enqueue(spawn(spawnPayload()));
    sim.step();
    sim.enqueue(spawn(spawnPayload({ characterId: 'char-b' }), 1));
    sim.enqueue(spawn({ garbage: true }, 1));
    const report = sim.step();

    expect(report.commands.map((c) => c.result)).toEqual([
      { ok: false, reason: PRESENCE_ERRORS.forbidden },
      { ok: false, reason: PRESENCE_ERRORS.forbidden },
    ]);
    expect(findPlayerEntity(sim.world, 'char-b')).toBeUndefined();
  });

  it.each([
    ['null payload', null],
    ['empty characterId', spawnPayload({ characterId: '' })],
    ['empty name', spawnPayload({ name: '' })],
    ['empty classId', spawnPayload({ classId: '' })],
    ['empty zoneId', spawnPayload({ zoneId: '' })],
    ['missing position', { ...spawnPayload(), position: undefined }],
    ['string coordinate', { ...spawnPayload(), position: { x: '10', z: 20, heading: 0 } }],
    ['missing heading', { ...spawnPayload(), position: { x: 10, z: 20 } }],
    ['numeric name', { ...spawnPayload(), name: 7 }],
  ])('given %s, rejects with invalid_payload (before content checks)', (_, payload) => {
    const sim = newSim();
    sim.enqueue(spawn(payload));
    const report = sim.step();
    expect(report.commands[0]?.result).toEqual({
      ok: false,
      reason: PRESENCE_ERRORS.invalid_payload,
    });
    expect(sim.world.entityCount).toBe(0);
  });

  it('checks the payload before the zone and the zone before presence', () => {
    const sim = newSim();
    sim.enqueue(spawn(spawnPayload()));
    sim.step();
    sim.enqueue(spawn(spawnPayload({ zoneId: '', classId: 'class.nobody' })));
    sim.enqueue(spawn(spawnPayload({ zoneId: 'zone.nowhere' })));
    const report = sim.step();
    expect(report.commands.map((c) => c.result)).toEqual([
      { ok: false, reason: PRESENCE_ERRORS.invalid_payload },
      { ok: false, reason: PRESENCE_ERRORS.unknown_zone },
    ]);
  });
});

describe('presence.spawn on a zone with a map (M2)', () => {
  // 4 x 4 m (8 x 8 cells); a 1 x 1 m "house" in cells (2..3, 2..3), spawn point (3.25, 3.25).
  const MAP = createTestMap('map.test_yard', [
    '........',
    '........',
    '..##....',
    '..##....',
    '........',
    '........',
    '........',
    '........',
  ]);
  const YARD = createTestZone({ id: 'zone.test_yard', spawn: { x: 3.25, z: 3.25 }, map: MAP });

  function yardSim(): Simulation {
    return createTestSimulation({
      modules: MODULES,
      seed: 42,
      content: createTestContent({
        zones: { [YARD.id]: YARD },
        maps: { [MAP.id]: MAP },
        classes: { [CLASS.id]: CLASS },
      }),
    });
  }

  it('given seed 42 and a saved position on a walkable cell, spawns there', () => {
    const sim = yardSim();
    sim.enqueue(spawn(spawnPayload({ zoneId: YARD.id, position: { x: 0.6, z: 3.9, heading: 1 } })));
    sim.step();
    expect(sim.world.get(1, Position)).toEqual({ x: 0.6, z: 3.9, heading: 1 });
  });

  it('given a saved position on a blocked cell, falls back to the spawn point with heading 0', () => {
    const sim = yardSim();
    sim.enqueue(spawn(spawnPayload({ zoneId: YARD.id, position: { x: 1.2, z: 1.4, heading: 1 } })));
    const report = sim.step();
    expect(report.commands[0]?.result).toEqual({ ok: true });
    expect(sim.world.get(1, Position)).toEqual({ x: 3.25, z: 3.25, heading: 0 });
    expect(report.events.find((e) => e.type === 'presence.player_entered')?.payload).toMatchObject({
      x: 3.25,
      z: 3.25,
      heading: 0,
    });
  });
});

describe('presence.spawn where a wall was built (H1)', () => {
  // The character logged out at (1.75, 0.75): a tower now. North of it an island one reaches only through a portal.
  const MAP = createTestMap('map.test_wall', [
    '..#.....',
    '#######.',
    '..####..',
    '..####..',
    '........',
    '........',
  ]);
  const zone = createTestZone({ id: 'zone.test_wall', spawn: { x: 3.75, z: 2.75 }, map: MAP });
  const wakes = (
    position: { x: number; z: number; heading: number },
    radius?: number,
    floors?: MapFloor[],
  ) => {
    const content = createTestContent({
      zones: { [zone.id]: zone },
      maps: { [MAP.id]: { ...MAP, ...(floors && { floors }) } },
      classes: { [CLASS.id]: CLASS },
    });
    const movement = {
      ...content.balance.movement,
      ...(radius !== undefined && { saved_place_radius_m: radius }),
    };
    const sim = createTestSimulation({
      ...{ modules: MODULES, seed: 42 },
      content: { ...content, balance: { ...content.balance, movement } },
    });
    sim.enqueue(spawn(spawnPayload({ zoneId: zone.id, position })));
    sim.step();
    return sim.world.get(1, Position);
  };

  it('wakes the character on the nearest open ground, facing as before', () => {
    expect(wakes({ x: 1.2, z: 1.2, heading: 2 }, 40)).toEqual({ x: 0.75, z: 1.25, heading: 2 });
    // Equally near on both sides: always the first one from the north-west.
    expect(wakes({ x: 2, z: 1.75, heading: 2 }, 40)).toEqual({ x: 1.75, z: 2.25, heading: 2 });
    expect(wakes({ x: 1.2, z: 1.2, heading: Number.NaN }, 40)?.heading).toBe(0);
  });

  it('never on ground nobody walks to from the spawn point', () => {
    // (0.75, 0.25) is nearer, but an island.
    expect(wakes({ x: 0.75, z: 0.6, heading: 1 }, 40)).toEqual({ x: 0.75, z: 1.25, heading: 1 });
  });

  it('on the land rather than on a floor over it, unless it stood on one or nothing else is near', () => {
    // The nearest open ground, (0.75, 1.25), is the way on a wall.
    const floor = (width: number): MapFloor => ({ x: 0, z: 1, width, depth: 2, y: 5 });
    expect(wakes({ x: 1.2, z: 1.2, heading: 2 }, 40, [floor(1)])).toEqual({
      ...{ x: 1.25, z: 2.25 },
      heading: 2,
    });
    expect(wakes({ x: 1.2, z: 1.2, heading: 2 }, 40, [floor(2)])).toMatchObject({ x: 0.75 });
    expect(wakes({ x: 1.2, z: 1.2, heading: 2 }, 0.7, [floor(1)])).toMatchObject({ x: 0.75 });
  });

  it('at the spawn point when nothing is near enough, or without the rule', () => {
    const home = { x: 3.75, z: 2.75, heading: 0 };
    expect(wakes({ x: 1.2, z: 1.2, heading: 2 }, 0.3)).toEqual(home);
    expect(wakes({ x: 1.2, z: 1.2, heading: 2 })).toEqual(home);
    expect(wakes({ x: -5, z: 1.2, heading: 2 }, 40)).toEqual(home);
  });
});

describe('presence.spawn InZone (M2)', () => {
  it('given seed 42, adds InZone with the spawn zone next to Player and Position', () => {
    const sim = newSim();
    sim.enqueue(spawn(spawnPayload()));
    sim.enqueue(spawn(spawnPayload({ characterId: 'char-b', name: 'Ludmila', position: null })));
    sim.step();
    expect(sim.world.get(1, InZone)).toEqual({ zoneId: ZONE.id });
    expect(sim.world.get(2, InZone)).toEqual({ zoneId: ZONE.id });
    expect(sim.world.query(Player, Position, InZone)).toEqual([1, 2]);
  });

  it('removes InZone with the entity on despawn', () => {
    const sim = newSim();
    sim.enqueue(spawn(spawnPayload()));
    sim.enqueue(despawn(leave('char-a')));
    sim.step();
    expect(sim.world.query(InZone)).toEqual([]);
  });
});

describe('presence.despawn', () => {
  it('emits player_left with the last position BEFORE entity.destroyed, then removes the entity', () => {
    const sim = newSim();
    sim.enqueue(spawn(spawnPayload()));
    sim.step();
    // Something (movement in M2) changed the position meanwhile.
    sim.world.add(1, Position, { x: 33, z: 44, heading: -0.5 });

    let componentsSeenByListener: unknown;
    sim.bus.on('presence.player_left', ({ entity }) => {
      componentsSeenByListener = {
        player: sim.world.get(entity, Player),
        position: sim.world.get(entity, Position),
      };
    });
    sim.enqueue(despawn({ characterId: 'char-a', reason: 'kicked' } satisfies DespawnPayload));
    const report = sim.step();

    expect(report.commands[0]?.result).toEqual({ ok: true });
    expect(report.events).toEqual([
      {
        type: 'presence.player_left',
        payload: {
          entity: 1,
          characterId: 'char-a',
          x: 33,
          z: 44,
          heading: -0.5,
          reason: 'kicked',
        },
      },
      { type: 'entity.destroyed', payload: { entity: 1 } },
    ]);
    expect(componentsSeenByListener).toEqual({
      player: { characterId: 'char-a', name: 'Bořivoj', classId: CLASS.id },
      position: { x: 33, z: 44, heading: -0.5 },
    });
    expect(sim.world.exists(1)).toBe(false);
    expect(findPlayerEntity(sim.world, 'char-a')).toBeUndefined();
  });

  it.each(['leave', 'kicked', 'shutdown'] as const)('accepts reason %s', (reason) => {
    const sim = newSim();
    sim.enqueue(spawn(spawnPayload()));
    sim.enqueue(despawn({ characterId: 'char-a', reason }));
    const report = sim.step();
    expect(report.commands.map((c) => c.result)).toEqual([{ ok: true }, { ok: true }]);
  });

  it('given an absent character, rejects with not_present', () => {
    const sim = newSim();
    sim.enqueue(despawn(leave('char-a')));
    const report = sim.step();
    expect(report.commands[0]?.result).toEqual({
      ok: false,
      reason: PRESENCE_ERRORS.not_present,
    });
    expect(report.events).toEqual([]);
  });

  it('given a non-null actor, rejects as forbidden and keeps the player', () => {
    const sim = newSim();
    sim.enqueue(spawn(spawnPayload()));
    sim.step();
    sim.enqueue(despawn(leave('char-a'), 1));
    const report = sim.step();
    expect(report.commands[0]?.result).toEqual({ ok: false, reason: PRESENCE_ERRORS.forbidden });
    expect(findPlayerEntity(sim.world, 'char-a')).toBe(1);
  });

  it.each([
    ['null payload', null],
    ['empty characterId', { characterId: '', reason: 'leave' }],
    ['unknown reason', { characterId: 'char-a', reason: 'vanished' }],
    ['missing reason', { characterId: 'char-a' }],
  ])('given %s, rejects with invalid_payload', (_, payload) => {
    const sim = newSim();
    sim.enqueue(spawn(spawnPayload()));
    sim.enqueue(despawn(payload));
    const report = sim.step();
    expect(report.commands[1]?.result).toEqual({
      ok: false,
      reason: PRESENCE_ERRORS.invalid_payload,
    });
    expect(findPlayerEntity(sim.world, 'char-a')).toBe(1);
  });

  it('given spawn and despawn in one tick, both succeed in FIFO order', () => {
    const sim = newSim();
    sim.enqueue(spawn(spawnPayload()));
    sim.enqueue(despawn(leave('char-a')));
    const report = sim.step();

    expect(report.commands.map((c) => c.result)).toEqual([{ ok: true }, { ok: true }]);
    expect(report.events.map((e) => e.type)).toEqual([
      'entity.created',
      'presence.player_entered',
      'presence.player_left',
      'entity.destroyed',
    ]);
    expect(report.events[2]?.payload).toEqual({
      entity: 1,
      characterId: 'char-a',
      x: 10,
      z: 20,
      heading: 1.5,
      reason: 'leave',
    });
    expect(sim.world.entityCount).toBe(0);
  });

  it('given despawn then spawn of the same character, rejoins as a new entity', () => {
    const sim = newSim();
    sim.enqueue(spawn(spawnPayload()));
    sim.step();
    sim.enqueue(despawn(leave('char-a')));
    sim.enqueue(spawn(spawnPayload({ position: { x: 70, z: 5, heading: 3 } })));
    const report = sim.step();

    expect(report.commands.map((c) => c.result)).toEqual([{ ok: true }, { ok: true }]);
    // Entity ids are never reused.
    expect(findPlayerEntity(sim.world, 'char-a')).toBe(2);
    expect(sim.world.get(2, Position)).toEqual({ x: 70, z: 5, heading: 3 });
  });
});

describe('presence determinism', () => {
  it('given seed 42 and the same command log, two runs produce identical reports', () => {
    const script: [tick: number, command: Command][] = [
      [1, spawn(spawnPayload())],
      [1, spawn(spawnPayload({ characterId: 'char-b', name: 'Ludmila', position: null }))],
      [2, spawn(spawnPayload())],
      [
        3,
        spawn(
          spawnPayload({
            characterId: 'char-c',
            name: 'Čeněk',
            position: { x: -1, z: 0, heading: 1 },
          }),
        ),
      ],
      [5, despawn(leave('char-b'))],
      [6, despawn({ characterId: 'char-a', reason: 'shutdown' })],
      [6, despawn(leave('char-a'))],
      [
        8,
        spawn(
          spawnPayload({
            characterId: 'char-b',
            name: 'Ludmila',
            position: { x: 1, z: 2, heading: 0 },
          }),
        ),
      ],
      [9, spawn(spawnPayload({ classId: 'class.nobody', characterId: 'char-d' }))],
    ];
    const run = () => {
      const sim = newSim();
      const reports = [];
      for (let tick = 1; tick <= 12; tick++) {
        for (const [at, command] of script) if (at === tick) sim.enqueue(command);
        reports.push(sim.step());
      }
      return { reports, players: sim.world.query(Player).map((e) => sim.world.get(e, Player)) };
    };

    const first = run();
    const second = run();
    expect(second).toEqual(first);
    expect(eventLog(first.reports).map((e) => e.type)).toEqual([
      'entity.created',
      'presence.player_entered',
      'entity.created',
      'presence.player_entered',
      'entity.created',
      'presence.player_entered',
      'presence.player_left',
      'entity.destroyed',
      'presence.player_left',
      'entity.destroyed',
      'entity.created',
      'presence.player_entered',
    ]);
    expect(first.players).toEqual([
      { characterId: 'char-c', name: 'Čeněk', classId: CLASS.id },
      { characterId: 'char-b', name: 'Ludmila', classId: CLASS.id },
    ]);
  });
});

describe('presence.spawn saved vitals (M3)', () => {
  const enteredPayload = (report: ReturnType<Simulation['step']>) =>
    report.events.find((e) => e.type === 'presence.player_entered')?.payload;

  it('given saved vitals with hp > 0, keeps the saved position and passes vitals on', () => {
    const sim = newSim();
    sim.enqueue(spawn(spawnPayload({ vitals: { hp: 42, mp: 3 } })));
    const report = sim.step();
    expect(report.commands[0]?.result).toEqual({ ok: true });
    expect(sim.world.get(1, Position)).toEqual({ x: 10, z: 20, heading: 1.5 });
    expect(enteredPayload(report)).toEqual({
      entity: 1,
      characterId: 'char-a',
      name: 'Bořivoj',
      classId: CLASS.id,
      x: 10,
      z: 20,
      heading: 1.5,
      vitals: { hp: 42, mp: 3 },
    });
  });

  it.each([
    ['hp 0', { hp: 0, mp: 5 }],
    ['negative hp', { hp: -3, mp: 5 }],
  ])('given a dead save (%s), spawns at the zone spawn point without vitals', (_, vitals) => {
    const sim = newSim();
    sim.enqueue(spawn(spawnPayload({ vitals })));
    const report = sim.step();
    expect(report.commands[0]?.result).toEqual({ ok: true });
    expect(sim.world.get(1, Position)).toEqual({ x: 50, z: 40, heading: 0 });
    const payload = enteredPayload(report);
    expect(payload).toMatchObject({ x: 50, z: 40, heading: 0 });
    expect(payload).not.toHaveProperty('vitals');
  });

  it('given null vitals, behaves like absent vitals (no field in the event)', () => {
    const sim = newSim();
    sim.enqueue(spawn(spawnPayload({ vitals: null })));
    const report = sim.step();
    expect(report.commands[0]?.result).toEqual({ ok: true });
    expect(enteredPayload(report)).not.toHaveProperty('vitals');
    expect(sim.world.get(1, Position)).toEqual({ x: 10, z: 20, heading: 1.5 });
  });

  it.each([
    ['NaN hp', { hp: Number.NaN, mp: 1 }],
    ['infinite mp', { hp: 10, mp: Number.POSITIVE_INFINITY }],
    ['string hp', { hp: '10', mp: 1 }],
    ['missing mp', { hp: 10 }],
  ])('given %s, rejects as invalid_payload', (_, vitals) => {
    const sim = newSim();
    sim.enqueue(spawn({ ...spawnPayload(), vitals }));
    const report = sim.step();
    expect(report.commands[0]?.result).toEqual({
      ok: false,
      reason: PRESENCE_ERRORS.invalid_payload,
    });
    expect(sim.world.entityCount).toBe(0);
  });
});

describe('presence.spawn saved progress (M4)', () => {
  const enteredPayload = (report: ReturnType<Simulation['step']>) =>
    report.events.find((e) => e.type === 'presence.player_entered')?.payload;

  it('given saved progress, passes it on unchanged in player_entered', () => {
    const sim = newSim();
    sim.enqueue(spawn(spawnPayload({ progress: { level: 3, xp: 12.5, sp: 7 } })));
    const report = sim.step();
    expect(report.commands[0]?.result).toEqual({ ok: true });
    expect(enteredPayload(report)).toMatchObject({ progress: { level: 3, xp: 12.5, sp: 7 } });
  });

  it('given a character saved dead, still passes progress on (vitals are dropped)', () => {
    const sim = newSim();
    sim.enqueue(
      spawn(spawnPayload({ vitals: { hp: 0, mp: 0 }, progress: { level: 2, xp: 5, sp: 1 } })),
    );
    const payload = enteredPayload(sim.step());
    expect(payload).not.toHaveProperty('vitals');
    expect(payload).toMatchObject({ progress: { level: 2, xp: 5, sp: 1 } });
  });

  it.each([
    ['absent', undefined],
    ['null', null],
  ])('given %s progress, emits no progress field', (_, progress) => {
    const sim = newSim();
    const payload = spawnPayload();
    sim.enqueue(spawn(progress === undefined ? payload : { ...payload, progress }));
    const report = sim.step();
    expect(report.commands[0]?.result).toEqual({ ok: true });
    expect(enteredPayload(report)).not.toHaveProperty('progress');
  });

  it.each([
    ['NaN level', { level: Number.NaN, xp: 0, sp: 0 }],
    ['infinite xp', { level: 1, xp: Number.POSITIVE_INFINITY, sp: 0 }],
    ['string sp', { level: 1, xp: 0, sp: '3' }],
    ['missing sp', { level: 1, xp: 0 }],
  ])('given %s, rejects as invalid_payload', (_, progress) => {
    const sim = newSim();
    sim.enqueue(spawn({ ...spawnPayload(), progress }));
    const report = sim.step();
    expect(report.commands[0]?.result).toEqual({
      ok: false,
      reason: PRESENCE_ERRORS.invalid_payload,
    });
    expect(sim.world.entityCount).toBe(0);
  });
});

describe('M5: spawn inventory', () => {
  const inventory = {
    revision: 4,
    currency: 12,
    items: [{ slot: 'bag:0', instanceId: 'i-1', itemId: 'item.test_fur', qty: 3 }],
  };

  it('copies a valid inventory into presence.player_entered', () => {
    const sim = newSim();
    const payload = spawnPayload({ inventory });
    sim.enqueue(spawn(payload));
    const report = sim.step();
    expect(report.commands[0]?.result).toEqual({ ok: true });
    const entered = report.events.find((e) => e.type === 'presence.player_entered');
    expect(entered?.type === 'presence.player_entered' && entered.payload.inventory).toEqual(
      inventory,
    );
    // A copy: later changes of the command payload never reach the sim.
    payload.inventory?.items.splice(0, 1);
    expect(
      entered?.type === 'presence.player_entered' && entered.payload.inventory?.items,
    ).toHaveLength(1);
  });

  it('accepts null / absent and refuses a malformed inventory', () => {
    for (const ok of [null, undefined]) {
      const sim = newSim();
      sim.enqueue(spawn(spawnPayload(ok === null ? { inventory: null } : {})));
      const report = sim.step();
      expect(report.commands[0]?.result).toEqual({ ok: true });
      const entered = report.events.find((e) => e.type === 'presence.player_entered');
      expect(entered?.type === 'presence.player_entered' && 'inventory' in entered.payload).toBe(
        false,
      );
    }
    const bad = [
      { ...inventory, revision: -1 },
      { ...inventory, currency: 1.5 },
      { ...inventory, items: [{ slot: '', instanceId: 'i', itemId: 'item.x', qty: 1 }] },
      { ...inventory, items: [{ slot: 'bag:0', instanceId: 'i', itemId: 'item.x', qty: 0 }] },
      {
        ...inventory,
        items: Array.from({ length: 257 }, (_, i) => ({
          slot: `bag:${i}`,
          instanceId: `i-${i}`,
          itemId: 'item.x',
          qty: 1,
        })),
      },
    ];
    for (const value of bad) {
      const sim = newSim();
      sim.enqueue(spawn({ ...spawnPayload(), inventory: value }));
      expect(sim.step().commands[0]?.result).toEqual({
        ok: false,
        reason: PRESENCE_ERRORS.invalid_payload,
      });
    }
  });

  it('M4.19: marks a bot of the server, and nobody else', () => {
    for (const [bot, expected] of [
      [true, true],
      [false, false],
      [undefined, false],
    ] as const) {
      const sim = newSim();
      const payload = spawnPayload();
      sim.enqueue(spawn({ ...payload, ...(bot === undefined ? {} : { bot }) }));
      sim.step();
      const entity = findPlayerEntity(sim.world, payload.characterId) ?? 0;
      expect(isBot(sim.world, entity)).toBe(expected);
      expect(sim.world.require(entity, Player)).toEqual({
        characterId: payload.characterId,
        name: payload.name,
        classId: payload.classId,
        ...(expected ? { bot: true } : {}),
      });
    }
    expect(isBot(newSim().world, 999)).toBe(false);
  });
});
