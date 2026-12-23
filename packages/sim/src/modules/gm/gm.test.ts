/**
 * Scenario tests for `gm` (docs/milestones/M4.7.md §7.2, ADR 0024 §8) with the real modules
 * spatial, presence, movement, aoi and gm: "given seed 42, a test zone with a walled block and a
 * test fighter, when `gm.teleport` runs, then this position, these events and this AOI follow".
 * Never uses real game content.
 */
import { describe, expect, it } from 'vitest';
import type { Command, EmittedEvent, EntityId, Simulation } from '../../core';
import {
  createTestClass,
  createTestContent,
  createTestMap,
  createTestSimulation,
  createTestZone,
} from '../../testing';
import { aoiModule, visibleTo } from '../aoi';
import { isMoving, MOVEMENT_COMMANDS, movementModule, steerStateOf } from '../movement';
import { findPlayerEntity, PRESENCE_COMMANDS, presenceModule } from '../presence';
import { InZone, Position, spatialModule } from '../spatial';
import { vitalsModule } from '../vitals';
import { GM_COMMANDS, GM_ERRORS, gmModule } from './index';

const MODULES = [spatialModule, presenceModule, movementModule, aoiModule, vitalsModule, gmModule];

/** 100 x 100 m (200 x 200 cells of 0.5 m); a 10 x 10 m block at x, z in [40, 50). */
const ROWS = Array.from({ length: 200 }, (_, row) =>
  Array.from({ length: 200 }, (_, col) =>
    row >= 80 && row < 100 && col >= 80 && col < 100 ? '#' : '.',
  ).join(''),
);
const MAP = createTestMap('map.test_gm', ROWS);
const ZONE = createTestZone({ id: 'zone.test_gm', spawn: { x: 10, z: 10 }, map: MAP });
const CLASS = createTestClass({ id: 'class.test_fighter', zoneId: ZONE.id });

function newSim(seed = 42): Simulation {
  return createTestSimulation({
    modules: MODULES,
    seed,
    content: createTestContent({
      zones: { [ZONE.id]: ZONE },
      classes: { [CLASS.id]: CLASS },
      maps: { [MAP.id]: MAP },
    }),
  });
}

function spawnPlayer(sim: Simulation, characterId: string, x: number, z: number): EntityId {
  sim.enqueue({
    type: PRESENCE_COMMANDS.spawn,
    actor: null,
    payload: {
      characterId,
      name: 'Poutník',
      classId: CLASS.id,
      zoneId: ZONE.id,
      position: { x, z, heading: 1.25 },
    },
  });
  sim.step();
  const entity = findPlayerEntity(sim.world, characterId);
  if (entity === undefined) throw new Error('player expected');
  return entity;
}

const teleport = (payload: unknown, actor: EntityId | null = null): Command => ({
  type: GM_COMMANDS.teleport,
  actor,
  payload,
});

function run(sim: Simulation, command: Command) {
  sim.enqueue(command);
  const report = sim.step();
  const result = report.commands.find((c) => c.command === command)?.result;
  return { report, result };
}

function ofType<K extends EmittedEvent['type']>(events: EmittedEvent[], type: K) {
  return events.filter((e): e is Extract<EmittedEvent, { type: K }> => e.type === type);
}

describe('gm.teleport', () => {
  it('moves a player and keeps its heading', () => {
    const sim = newSim();
    const e = spawnPlayer(sim, 'c1', 10, 10);
    const { report, result } = run(sim, teleport({ entity: e, x: 80.25, z: 70.75 }));
    expect(result).toEqual({ ok: true });
    expect(sim.world.get(e, Position)).toEqual({ x: 80.25, z: 70.75, heading: 1.25 });
    expect(sim.world.get(e, InZone)).toEqual({ zoneId: ZONE.id });
    expect(ofType(report.events, 'gm.teleported')).toEqual([
      { type: 'gm.teleported', payload: { entity: e, x: 80.25, z: 70.75, heading: 1.25 } },
    ]);
  });

  it('refuses commands with an actor (clients can never teleport)', () => {
    const sim = newSim();
    const e = spawnPlayer(sim, 'c1', 10, 10);
    expect(run(sim, teleport({ entity: e, x: 20, z: 20 }, e)).result).toEqual({
      ok: false,
      reason: GM_ERRORS.forbidden,
    });
    expect(sim.world.get(e, Position)).toMatchObject({ x: 10, z: 10 });
  });

  it.each([
    ['NaN', { x: Number.NaN, z: 1 }],
    ['infinite', { x: 1, z: Number.POSITIVE_INFINITY }],
    ['missing z', { x: 1 }],
    ['extra key', { x: 1, z: 1, heading: 0 }],
    ['string x', { x: '1', z: 1 }],
  ])('refuses an invalid payload (%s)', (_label, extra) => {
    const sim = newSim();
    const e = spawnPlayer(sim, 'c1', 10, 10);
    expect(run(sim, teleport({ entity: e, ...extra })).result).toEqual({
      ok: false,
      reason: GM_ERRORS.invalid_payload,
    });
    expect(run(sim, teleport({ entity: 0, x: 1, z: 1 })).result).toEqual({
      ok: false,
      reason: GM_ERRORS.invalid_payload,
    });
    expect(run(sim, teleport(null)).result).toEqual({
      ok: false,
      reason: GM_ERRORS.invalid_payload,
    });
  });

  it('answers not_found for unknown entities and non-players', () => {
    const sim = newSim();
    spawnPlayer(sim, 'c1', 10, 10);
    expect(run(sim, teleport({ entity: 999, x: 20, z: 20 })).result).toEqual({
      ok: false,
      reason: GM_ERRORS.not_found,
    });
    // A mob-like entity: Position + InZone, no presence.player.
    const mob = sim.world.createEntity();
    sim.world.add(mob, Position, { x: 30, z: 30, heading: 0 });
    sim.world.add(mob, InZone, { zoneId: ZONE.id });
    expect(run(sim, teleport({ entity: mob, x: 20, z: 20 })).result).toEqual({
      ok: false,
      reason: GM_ERRORS.not_found,
    });
    expect(sim.world.get(mob, Position)).toEqual({ x: 30, z: 30, heading: 0 });
  });

  it('answers not_found for a player in an unknown zone', () => {
    const sim = newSim();
    const e = spawnPlayer(sim, 'c1', 10, 10);
    sim.world.add(e, InZone, { zoneId: 'zone.gone' });
    expect(run(sim, teleport({ entity: e, x: 20, z: 20 })).result).toEqual({
      ok: false,
      reason: GM_ERRORS.not_found,
    });
  });

  it('refuses destinations outside the zone or deep inside a wall', () => {
    const sim = newSim();
    const e = spawnPlayer(sim, 'c1', 10, 10);
    for (const [x, z] of [
      [-1, 10],
      [10, 100.5],
      [45, 45], // centre of the block: 5 m from the nearest walkable cell, snap radius 2 m
    ] as const) {
      const { report, result } = run(sim, teleport({ entity: e, x, z }));
      expect(result).toEqual({ ok: false, reason: GM_ERRORS.blocked });
      expect(ofType(report.events, 'gm.teleported')).toEqual([]);
    }
    expect(sim.world.get(e, Position)).toEqual({ x: 10, z: 10, heading: 1.25 });
  });

  it('snaps a destination just inside a wall to the nearest walkable cell', () => {
    const sim = newSim();
    const e = spawnPlayer(sim, 'c1', 10, 10);
    // 0.6 m inside the west face of the block (x = 40): the nearest walkable centre is x = 39.75.
    const { result } = run(sim, teleport({ entity: e, x: 40.6, z: 45.1 }));
    expect(result).toEqual({ ok: true });
    expect(sim.world.get(e, Position)).toEqual({ x: 39.75, z: 45.25, heading: 1.25 });
  });

  it('stops a walking player first (movement.stopped before gm.teleported)', () => {
    const sim = newSim();
    const e = spawnPlayer(sim, 'c1', 10, 10);
    sim.enqueue({ type: MOVEMENT_COMMANDS.moveTo, actor: e, payload: { x: 30, z: 10, seq: 1 } });
    sim.step();
    expect(isMoving(sim.world, e)).toBe(true);
    const { report, result } = run(sim, teleport({ entity: e, x: 70, z: 80 }));
    expect(result).toEqual({ ok: true });
    const types = report.events
      .map((ev) => ev.type)
      .filter((t) => t === 'movement.stopped' || t === 'gm.teleported');
    expect(types).toEqual(['movement.stopped', 'gm.teleported']);
    expect(isMoving(sim.world, e)).toBe(false);
    sim.step();
    expect(sim.world.get(e, Position)).toMatchObject({ x: 70, z: 80 });
  });

  it('ends keyboard steering (superseded) so old-seq heartbeats do not walk the player away', () => {
    const sim = newSim();
    const e = spawnPlayer(sim, 'c1', 10, 10);
    const steer = (angle: number | null, seq: number): Command => ({
      type: MOVEMENT_COMMANDS.steer,
      actor: e,
      payload: { angle, seq },
    });
    sim.enqueue(steer(16_384, 5)); // +X
    sim.step();
    expect(steerStateOf(sim.world, e)).toMatchObject({ active: true, seq: 5 });
    const { report, result } = run(sim, teleport({ entity: e, x: 70, z: 80 }));
    expect(result).toEqual({ ok: true });
    expect(ofType(report.events, 'movement.steer_ended').map((ev) => ev.payload)).toEqual([
      expect.objectContaining({ entity: e, reason: 'superseded' }),
    ]);
    expect(steerStateOf(sim.world, e)).toMatchObject({
      active: false,
      seq: 5,
      ended: 'superseded',
    });
    expect(sim.world.get(e, Position)).toMatchObject({ x: 70, z: 80 });
    // Heartbeats of the old intent (same seq) must not revive it.
    for (let i = 0; i < 5; i += 1) {
      sim.enqueue(steer(16_384, 5));
      sim.step();
    }
    expect(sim.world.get(e, Position)).toMatchObject({ x: 70, z: 80 });
    expect(steerStateOf(sim.world, e)).toMatchObject({ active: false, seq: 5 });
    // A new intent (new seq) steers again.
    sim.enqueue(steer(16_384, 6));
    sim.step();
    expect(steerStateOf(sim.world, e)).toMatchObject({ active: true, seq: 6 });
  });

  it('lets AOI see the new cell in the same tick', () => {
    const sim = newSim();
    const a = spawnPlayer(sim, 'a', 10, 10);
    const b = spawnPlayer(sim, 'b', 90, 90);
    expect(visibleTo(sim.world, a)).not.toContain(b);
    const { report } = run(sim, teleport({ entity: a, x: 88, z: 88 }));
    expect(visibleTo(sim.world, a)).toContain(b);
    expect(visibleTo(sim.world, b)).toContain(a);
    expect(ofType(report.events, 'aoi.entered')).toEqual(
      expect.arrayContaining([
        { type: 'aoi.entered', payload: { observer: a, entity: b } },
        { type: 'aoi.entered', payload: { observer: b, entity: a } },
      ]),
    );
  });

  it('is deterministic', () => {
    const scenario = () => {
      const sim = newSim(7);
      const e = spawnPlayer(sim, 'c1', 10, 10);
      sim.enqueue({ type: MOVEMENT_COMMANDS.moveTo, actor: e, payload: { x: 30, z: 30, seq: 1 } });
      sim.step();
      sim.step();
      const { report } = run(sim, teleport({ entity: e, x: 40.6, z: 45.1 }));
      sim.step();
      return { events: report.events, position: sim.world.get(e, Position) };
    };
    expect(scenario()).toEqual(scenario());
  });
});
