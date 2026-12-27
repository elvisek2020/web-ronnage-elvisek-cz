/**
 * P4 (docs/milestones/T2.md §4.2, `encounter.stands`): given a creature that is a stone on closed ground, when somebody goes round it and strikes, then it
 * stays exactly where it is, never turns, and both reach each other.
 */
import { describe, expect, it } from 'vitest';
import type { EmittedEvent } from '../../core';
import {
  contextOf,
  createTestMap,
  TEST_ENCOUNTER_ID,
  TEST_ENCOUNTER_QUEST_ID,
  TEST_ENCOUNTER_SKILLS,
  TEST_HAZARD_RULES,
  TEST_MARK_RULES,
  withTestEncounter,
  WORLD_TEST_ZONE_ID,
} from '../../testing';
import { questWorld } from '../../testing/quest-world';
import { COMBAT_COMMANDS } from '../combat';
import { GroundMark } from '../marks';
import { MOVEMENT_COMMANDS, MovePath, planMove } from '../movement';
import { Position } from '../spatial';
import { Health } from '../vitals';
import { ENCOUNTERS_COMMANDS, encounterStateOf } from './index';

/** Not in the middle of a cell on purpose. */
const STONE = { x: 100.1, z: 60.2 };
const RADIUS = 1.3;
const HALF_CELL = 0.25;
const WAITING = {
  active: [{ questId: TEST_ENCOUNTER_QUEST_ID, period: '', stage: 0, counts: {}, points: {} }],
};
/** 200 × 200 m, open but for the stone. */
const ROWS = Array.from({ length: 400 }, (_, row) =>
  Array.from({ length: 400 }, (_, col) => {
    const [x, z] = [col / 2 + HALF_CELL, row / 2 + HALF_CELL];
    return Math.hypot(x - STONE.x, z - STONE.z) <= RADIUS ? '#' : '.';
  }).join(''),
);

function stoneWorld(stands = true) {
  const map = createTestMap('map.test_stone', ROWS);
  const world = questWorld({
    change: (base) => {
      const { balance } = base;
      const full = withTestEncounter(
        {
          ...base,
          maps: { ...base.maps, [map.id]: map },
          zones: {
            ...base.zones,
            [WORLD_TEST_ZONE_ID]: { ...base.zones[WORLD_TEST_ZONE_ID]!, map: map.id },
          },
          balance: {
            ...balance,
            marks: TEST_MARK_RULES,
            hazards: { ...TEST_HAZARD_RULES },
            combat: { ...balance.combat, miss_chance: 0 },
          },
        },
        WORLD_TEST_ZONE_ID,
        STONE,
      );
      const encounter = full.encounters![TEST_ENCOUNTER_ID]!;
      const line = full.skills[TEST_ENCOUNTER_SKILLS.spark]!;
      return {
        ...full,
        encounters: {
          [TEST_ENCOUNTER_ID]: {
            ...encounter,
            ...(stands ? { stands: true } : {}),
            spawn: { at: STONE, face: { x: STONE.x, z: STONE.z + 10 } },
            object: { ...encounter.object, use_radius_m: 4 },
          },
        },
        skills: {
          ...full.skills,
          [line.id]: { ...line, ground: { shape: { kind: 'line', len: 20, w: 5 }, at: 'self' } },
        },
      };
    },
  });
  const { sim } = world;
  const events: EmittedEvent[] = [];
  sim.bus.onAny((event) => events.push(event));
  const hero = world.join('hero', { at: { x: STONE.x, z: STONE.z + 3 }, rows: WAITING });
  expect(world.run(ENCOUNTERS_COMMANDS.start, hero, { id: TEST_ENCOUNTER_ID })).toEqual({
    ok: true,
  });
  const { mob } = encounterStateOf(sim, hero)!;
  for (let i = 0; i < 11; i++) sim.step();
  const strong = () => {
    const { maxHp } = sim.world.require(hero, Health);
    sim.world.add(hero, Health, { hp: maxHp, maxHp });
  };
  return { ...world, events, hero, mob, strong };
}

describe('encounter.stands', () => {
  it('stands exactly there on closed ground, looks where the content says, and never moves or turns', () => {
    const world = stoneWorld();
    const { sim, hero, mob, strong } = world;
    const at = sim.world.require(mob, Position);
    expect(at).toEqual({ ...STONE, heading: 0 });
    expect(planMove(contextOf(sim), mob, { x: 110, z: 60 }, {})).toMatchObject({ ok: false });
    world.run(COMBAT_COMMANDS.attack, hero, { entityId: mob, seq: 1 });
    let seq = 1;
    for (const [dx, dz] of [
      [6, 0],
      [0, -6],
      [-6, 0],
    ] as const) {
      seq += 1;
      world.run(MOVEMENT_COMMANDS.moveTo, hero, { x: STONE.x + dx, z: STONE.z + dz, seq });
      for (let i = 0; i < 40; i++) {
        strong();
        sim.step();
        expect(sim.world.require(mob, Position)).toEqual(at);
        expect(sim.world.has(mob, MovePath)).toBe(false);
      }
    }
  });

  it('without the field it steps on open ground and turns', () => {
    const { sim, mob } = stoneWorld(false);
    const { x, z } = sim.world.require(mob, Position);
    expect(Math.hypot(x - STONE.x, z - STONE.z)).toBeGreaterThan(1);
  });

  it('is reached by the blows of a player from every side, and reaches him', () => {
    const world = stoneWorld();
    const { sim, hero, mob, strong, events } = world;
    for (let i = 0; i < 16; i++) {
      const angle = (i * Math.PI) / 8;
      world.place(hero, { x: STONE.x + 6 * Math.sin(angle), z: STONE.z + 6 * Math.cos(angle) });
      world.run(COMBAT_COMMANDS.attack, hero, { entityId: mob, seq: i + 1 });
      events.length = 0;
      const { maxHp } = sim.world.require(mob, Health);
      for (let tick = 0; tick < 45; tick++) {
        strong();
        sim.world.add(mob, Health, { hp: maxHp, maxHp });
        sim.step();
      }
      const blows = (src: number) =>
        events.filter((e) => e.type === 'combat.attack_resolved' && e.payload.src === src);
      expect(blows(hero).length, `the hero from ${i}`).toBeGreaterThan(0);
      expect(blows(mob).length, `the stone towards ${i}`).toBeGreaterThan(0);
    }
  });

  it('its mark goes to the player although it does not turn', () => {
    const world = stoneWorld();
    const { sim, hero, mob, strong } = world;
    // The first one was laid at the end of the prelude, when he stood south of it.
    const before = new Set(sim.world.query(GroundMark));
    world.place(hero, { x: STONE.x - 8, z: STONE.z });
    let headings: number[] = [];
    for (let i = 0; i < 80 && headings.length === 0; i++) {
      strong();
      sim.step();
      headings = sim.world
        .query(GroundMark)
        .filter((one) => !before.has(one))
        .filter((one) => sim.world.require(one, GroundMark).source === mob)
        .map((one) => sim.world.require(one, GroundMark).heading);
    }
    const { x, z } = sim.world.require(hero, Position);
    expect(headings).toEqual([Math.atan2(x - STONE.x, z - STONE.z)]);
    expect(sim.world.require(mob, Position).heading).toBe(0);
  });
});
