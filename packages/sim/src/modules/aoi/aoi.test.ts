/**
 * Scenario tests for `aoi` (docs/milestones/M2.md §5.4): "given seed 42 + players at these
 * positions, when they move/leave, then these aoi.entered / aoi.left events follow".
 * Positions are written directly between ticks (what movement.advance does in the game).
 */
import type { Balance, CharacterClass } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import type { EntityId, Simulation, TickReport } from '../../core';
import {
  createTestContent,
  createTestSimulation,
  createTestZone,
  eventLog,
  TEST_CLASS_APPEARANCE,
} from '../../testing';
import { PRESENCE_COMMANDS, presenceModule } from '../presence';
import { Position, spatialModule } from '../spatial';
import { AoiCell, AoiObserver, aoiModule, aoiStats, visibleTo } from './index';

// 10 x 10 AOI cells of 32 m (balance.aoi: cell 32, radius 1, hysteresis 2).
const ZONE = createTestZone({
  id: 'zone.test_plains',
  spawn: { x: 16, z: 16 },
  size: { width: 320, depth: 320 },
});

const CLASS: CharacterClass = {
  id: 'class.test_scout',
  name_key: 'class.test_scout.name',
  description_key: 'class.test_scout.description',
  appearance: { ...TEST_CLASS_APPEARANCE, color: '#669933' },
  attributes: { str: 10, dex: 10, con: 10, int: 10, wis: 10, will: 10 },
  base_hp: 100,
  base_mp: 10,
  hp_per_level: 10,
  mp_per_level: 1,
  combat: { patk: 10, pdef: 10, matk: 0, mdef: 0, atk_speed: 1, attack_range: 2 },
  growth: { patk: 0, pdef: 0, matk: 0, mdef: 0 },
  starting_zone: ZONE.id,
  starting_items: [],
  skills: [],
};

const MODULES = [spatialModule, presenceModule, aoiModule];

function newSim(aoi: Partial<Balance['aoi']> = {}): Simulation {
  const base = createTestContent();
  return createTestSimulation({
    modules: MODULES,
    seed: 42,
    content: createTestContent({
      zones: { [ZONE.id]: ZONE },
      classes: { [CLASS.id]: CLASS },
      balance: { ...base.balance, aoi: { ...base.balance.aoi, ...aoi } },
    }),
  });
}

function enqueueSpawn(sim: Simulation, characterId: string, x: number, z: number): void {
  sim.enqueue({
    type: PRESENCE_COMMANDS.spawn,
    actor: null,
    payload: {
      characterId,
      name: characterId,
      classId: CLASS.id,
      zoneId: ZONE.id,
      position: { x, z, heading: 0 },
    },
  });
}

function enqueueDespawn(sim: Simulation, characterId: string): void {
  sim.enqueue({
    type: PRESENCE_COMMANDS.despawn,
    actor: null,
    payload: { characterId, reason: 'leave' },
  });
}

const moveTo = (sim: Simulation, entity: EntityId, x: number, z: number) =>
  sim.world.add(entity, Position, { x, z, heading: 0 });

type AoiTuple = readonly ['+' | '-', EntityId, EntityId];

/** AOI events as compact tuples: ['+' | '-', observer, entity]. */
function aoi(reports: TickReport | readonly TickReport[]): AoiTuple[] {
  const list: readonly TickReport[] = Array.isArray(reports) ? reports : [reports as TickReport];
  return eventLog(list).flatMap((e): AoiTuple[] => {
    if (e.type === 'aoi.entered') return [['+', e.payload.observer, e.payload.entity]];
    if (e.type === 'aoi.left') return [['-', e.payload.observer, e.payload.entity]];
    return [];
  });
}

describe('aoi.update', () => {
  it('given seed 42, the first update makes every player see itself and its neighbours', () => {
    const sim = newSim();
    enqueueSpawn(sim, 'a', 10, 10); // entity 1, cell (0, 0)
    enqueueSpawn(sim, 'b', 40, 10); // entity 2, cell (1, 0)
    enqueueSpawn(sim, 'c', 200, 200); // entity 3, cell (6, 6)
    const report = sim.step();

    expect(aoi(report)).toEqual([
      ['+', 1, 1],
      ['+', 1, 2],
      ['+', 2, 1],
      ['+', 2, 2],
      ['+', 3, 3],
    ]);
    expect(visibleTo(sim.world, 1)).toEqual([1, 2]);
    expect(visibleTo(sim.world, 2)).toEqual([1, 2]);
    expect(visibleTo(sim.world, 3)).toEqual([3]);
    expect(sim.world.get(3, AoiCell)).toEqual({ cx: 6, cz: 6 });
    // No changes -> no events.
    expect(aoi(sim.step())).toEqual([]);
  });

  it('given a neighbour walking two cells away, both lose each other (symmetric)', () => {
    const sim = newSim();
    enqueueSpawn(sim, 'a', 10, 10);
    enqueueSpawn(sim, 'b', 40, 10);
    sim.step();
    moveTo(sim, 2, 70, 10); // cell (2, 0): beyond 64 + 2 m hysteresis
    const report = sim.step();
    expect(aoi(report)).toEqual([
      ['-', 1, 2],
      ['-', 2, 1],
    ]);
    expect(visibleTo(sim.world, 1)).toEqual([1]);
    expect(visibleTo(sim.world, 2)).toEqual([2]);

    moveTo(sim, 2, 50, 10); // back to cell (1, 0): 50 < 64 - 2
    expect(aoi(sim.step())).toEqual([
      ['+', 1, 2],
      ['+', 2, 1],
    ]);
  });

  it('given a jump across several cells, switches at once', () => {
    const sim = newSim();
    enqueueSpawn(sim, 'a', 10, 10);
    enqueueSpawn(sim, 'b', 300, 300);
    sim.step();
    moveTo(sim, 2, 33, 33);
    expect(aoi(sim.step())).toEqual([
      ['+', 1, 2],
      ['+', 2, 1],
    ]);
    expect(sim.world.get(2, AoiCell)).toEqual({ cx: 1, cz: 1 });
  });

  it('applies hysteresis: oscillating around a border emits nothing, a clear crossing switches', () => {
    const sim = newSim();
    enqueueSpawn(sim, 'a', 16, 16); // cell (0, 0) sees cells -1..1
    enqueueSpawn(sim, 'b', 95, 16); // cell (2, 0): out of sight
    sim.step();
    expect(visibleTo(sim.world, 1)).toEqual([1]);

    // Border between cells 1 and 2 is x = 64. B oscillates ±1 m around it after entering cell 1.
    moveTo(sim, 2, 61.5, 16); // 61.5 < 64 - 2 -> switches to cell (1, 0)
    expect(aoi(sim.step())).toEqual([
      ['+', 1, 2],
      ['+', 2, 1],
    ]);
    const quiet: TickReport[] = [];
    for (const x of [65, 63, 65.9, 63, 65, 62.5]) {
      moveTo(sim, 2, x, 16);
      quiet.push(sim.step());
    }
    expect(aoi(quiet)).toEqual([]);
    expect(sim.world.get(2, AoiCell)).toEqual({ cx: 1, cz: 0 });

    moveTo(sim, 2, 66, 16); // exactly 64 + 2: outside the expanded cell -> cell (2, 0)
    expect(aoi(sim.step())).toEqual([
      ['-', 1, 2],
      ['-', 2, 1],
    ]);
    moveTo(sim, 2, 63, 16); // back in raw cell 1, but within cell 2's band (>= 62)
    expect(aoi(sim.step())).toEqual([]);
    expect(sim.world.get(2, AoiCell)).toEqual({ cx: 2, cz: 0 });
    moveTo(sim, 2, 61.9, 16);
    expect(aoi(sim.step())).toEqual([
      ['+', 1, 2],
      ['+', 2, 1],
    ]);
  });

  it('given an observer walking away and back, it loses and regains everybody it passes', () => {
    const sim = newSim();
    enqueueSpawn(sim, 'a', 100, 100); // cell (3, 3)
    enqueueSpawn(sim, 'b', 110, 100);
    enqueueSpawn(sim, 'c', 120, 130); // cell (3, 4)
    sim.step();
    moveTo(sim, 1, 100, 250); // cell (3, 7)
    expect(aoi(sim.step())).toEqual([
      ['-', 1, 2],
      ['-', 1, 3],
      ['-', 2, 1],
      ['-', 3, 1],
    ]);
    moveTo(sim, 1, 100, 100);
    expect(aoi(sim.step())).toEqual([
      ['+', 1, 2],
      ['+', 1, 3],
      ['+', 2, 1],
      ['+', 3, 1],
    ]);
  });

  it('emits left before entered per observer, observers and entities ascending', () => {
    const sim = newSim();
    enqueueSpawn(sim, 'a', 10, 10); // 1: west group
    enqueueSpawn(sim, 'b', 20, 10); // 2: west group
    enqueueSpawn(sim, 'c', 300, 300); // 3: east group
    enqueueSpawn(sim, 'd', 290, 300); // 4: east group
    sim.step();
    moveTo(sim, 2, 295, 295); // b jumps from west to east
    expect(aoi(sim.step())).toEqual([
      ['-', 1, 2],
      ['-', 2, 1],
      ['+', 2, 3],
      ['+', 2, 4],
      ['+', 3, 2],
      ['+', 4, 2],
    ]);
    expect(visibleTo(sim.world, 2)).toEqual([2, 3, 4]);
  });

  it('given a destroyed entity, drops it from every visible set without aoi.left', () => {
    const sim = newSim();
    enqueueSpawn(sim, 'a', 10, 10);
    enqueueSpawn(sim, 'b', 20, 10);
    enqueueSpawn(sim, 'c', 30, 10);
    sim.step();
    enqueueDespawn(sim, 'b');
    const report = sim.step();
    expect(aoi(report)).toEqual([]);
    expect(report.events.map((e) => e.type)).toEqual(['presence.player_left', 'entity.destroyed']);
    expect(visibleTo(sim.world, 1)).toEqual([1, 3]);
    expect(visibleTo(sim.world, 3)).toEqual([1, 3]);
    expect(visibleTo(sim.world, 2)).toEqual([]);
  });

  it('given a spawn and despawn in one tick, nobody ever sees the short-lived player', () => {
    const sim = newSim();
    enqueueSpawn(sim, 'a', 10, 10);
    sim.step();
    enqueueSpawn(sim, 'b', 12, 10);
    enqueueDespawn(sim, 'b');
    enqueueSpawn(sim, 'c', 14, 10);
    expect(aoi(sim.step())).toEqual([
      ['+', 1, 3],
      ['+', 3, 1],
      ['+', 3, 3],
    ]);
    expect(visibleTo(sim.world, 1)).toEqual([1, 3]);
  });

  it('tracks entities without an observer (e.g. future mobs): visible to players, see nothing', () => {
    const sim = newSim();
    enqueueSpawn(sim, 'a', 10, 10);
    const mob = sim.world.createEntity(); // entity 1 (created before the spawn runs)
    sim.world.add(mob, Position, { x: 20, z: 20, heading: 0 });
    const report = sim.step();
    expect(aoi(report)).toEqual([
      ['+', 2, 1],
      ['+', 2, 2],
    ]);
    expect(sim.world.has(mob, AoiObserver)).toBe(false);
    expect(sim.world.get(mob, AoiCell)).toEqual({ cx: 0, cz: 0 });
    expect(visibleTo(sim.world, mob)).toEqual([]);

    // An entity that loses its Position loses its cell and drops out of sight.
    sim.world.remove(mob, Position);
    expect(aoi(sim.step())).toEqual([['-', 2, 1]]);
    expect(sim.world.has(mob, AoiCell)).toBe(false);
  });

  it('honours radius_cells from balance', () => {
    const sim = newSim({ radius_cells: 2 });
    enqueueSpawn(sim, 'a', 10, 10); // cell (0, 0)
    enqueueSpawn(sim, 'b', 70, 70); // cell (2, 2)
    enqueueSpawn(sim, 'c', 100, 10); // cell (3, 0)
    sim.step();
    expect(visibleTo(sim.world, 1)).toEqual([1, 2]);
    expect(visibleTo(sim.world, 2)).toEqual([1, 2, 3]);
    expect(visibleTo(sim.world, 3)).toEqual([2, 3]);
  });

  it('aoiStats counts tracked entities, occupied cells and observers', () => {
    const sim = newSim();
    expect(aoiStats(sim.world)).toEqual({ tracked: 0, occupiedCells: 0, observers: 0 });
    enqueueSpawn(sim, 'a', 10, 10);
    enqueueSpawn(sim, 'b', 20, 10);
    enqueueSpawn(sim, 'c', 200, 10);
    const mob = sim.world.createEntity();
    sim.world.add(mob, Position, { x: 300, z: 300, heading: 0 });
    sim.step();
    expect(aoiStats(sim.world)).toEqual({ tracked: 4, occupiedCells: 3, observers: 3 });
  });

  it('given seed 42 and the same script, two runs produce identical reports', () => {
    const run = () => {
      const sim = newSim();
      const reports: TickReport[] = [];
      for (let tick = 1; tick <= 40; tick++) {
        if (tick === 1) {
          enqueueSpawn(sim, 'a', 10, 10);
          enqueueSpawn(sim, 'b', 150, 150);
          enqueueSpawn(sim, 'c', 300, 20);
        }
        if (tick === 20) enqueueDespawn(sim, 'c');
        if (tick === 25) enqueueSpawn(sim, 'c', 160, 150);
        // b walks diagonally towards a at 5 m per tick
        if (tick > 1 && sim.world.exists(2)) {
          const { x, z } = sim.world.require(2, Position);
          moveTo(sim, 2, Math.max(10, x - 5), Math.max(10, z - 5));
        }
        reports.push(sim.step());
      }
      return { reports, visible: [1, 2, 4].map((e) => visibleTo(sim.world, e)) };
    };
    const first = run();
    expect(run()).toEqual(first);
    expect(aoi(first.reports).length).toBeGreaterThan(4);
  });
});
