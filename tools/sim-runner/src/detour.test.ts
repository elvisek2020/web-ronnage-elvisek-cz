/**
 * Long walks on the real map (M4.15, ADR 0048, docs/milestones/M4.15.md §7): the click pairs the E2E
 * scenario `play` uses and walks across the whole zone, on the real content and navigation grid
 * through the real GAME_MODULES. Before M4.15 (ADR 0012) these clicks were cut (`partial`) or
 * refused (`detour`, `too_far`); now the character walks all the way.
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import type { ContentBundle, Zone } from '@ronnage/content-schema';
import {
  findPlayerEntity,
  GAME_MODULES,
  MOVEMENT_COMMANDS,
  MovePath,
  Position,
  PRESENCE_COMMANDS,
  setSpeedFactor,
  type CommandResult,
  type EntityId,
  type MoveToPayload,
  type SimEvents,
  type Simulation,
  type SpawnPayload,
} from '@ronnage/sim';
import { contextOf, createTestSimulation } from '@ronnage/sim/testing';
import { beforeAll, describe, expect, it } from 'vitest';
import { createMovementInvariants } from './invariants';

const CONTENT_DIR = resolve(import.meta.dirname, '../../../content');

let content: ContentBundle;
let zone: Zone;

beforeAll(async () => {
  const result = await checkContent(CONTENT_DIR);
  if (!result.ok) throw new Error(`content invalid: ${JSON.stringify(result.issues.slice(0, 5))}`);
  content = result.bundle;
  const [first] = Object.values(content.zones).filter((z) => z.map !== undefined);
  if (!first) throw new Error('no zone with a map');
  zone = first;
}, 900_000);

interface Clicked {
  sim: Simulation;
  player: EntityId;
  result: CommandResult | undefined;
  started: SimEvents['movement.started'] | undefined;
}

/** A fresh player of the first class at (x, z) clicks (tx, tz); no mobs in the zone. */
function click(from: { x: number; z: number }, to: { x: number; z: number }, factor = 1): Clicked {
  const sim = createTestSimulation({ modules: GAME_MODULES, content });
  const classId = Object.keys(content.classes).sort()[0] as string;
  sim.enqueue({
    type: PRESENCE_COMMANDS.spawn,
    actor: null,
    payload: {
      characterId: 'detour',
      name: 'Zkousec',
      classId,
      zoneId: zone.id,
      position: { x: from.x, z: from.z, heading: 0 },
    } satisfies SpawnPayload,
  });
  sim.step();
  const player = findPlayerEntity(sim.world, 'detour') as EntityId;
  if (factor !== 1) setSpeedFactor(contextOf(sim), player, factor);
  sim.enqueue({
    type: MOVEMENT_COMMANDS.moveTo,
    actor: player,
    payload: { x: to.x, z: to.z, seq: 1 } satisfies MoveToPayload,
  });
  const report = sim.step();
  const event = report.events.find((e) => e.type === 'movement.started');
  return {
    sim,
    player,
    result: report.commands[0]?.result,
    started: event?.type === 'movement.started' ? event.payload : undefined,
  };
}

/** Walks to the end of the path; the invariants hold in every tick and nothing stops on the way. */
function walk({ sim, player }: Clicked): { legs: number; walkedM: number; stops: string[] } {
  const invariants = createMovementInvariants(content);
  const stops: string[] = [];
  let legs = 0;
  let walkedM = 0;
  let at = sim.world.require(player, Position);
  for (let tick = 0; sim.world.has(player, MovePath); tick++) {
    if (tick > 20_000) throw new Error('never arrived');
    const report = sim.step();
    for (const event of report.events) {
      if (event.type === 'movement.extended') legs += 1;
      if (event.type === 'movement.stopped') stops.push(event.payload.reason);
      if (event.type === 'movement.route_ended') stops.push(`route ${event.payload.reason}`);
    }
    for (const invariant of invariants) expect(invariant.check(sim, report)).toBeNull();
    const to = sim.world.require(player, Position);
    walkedM += Math.hypot(to.x - at.x, to.z - at.z);
    at = to;
  }
  return { legs, walkedM, stops };
}

describe('long walks on the real map (M4.15)', () => {
  it('goes all the way around the town wall, where M4.2 stopped after 160 m or refused', () => {
    for (const [from, to] of [
      [zone.spawn_point, { x: 20, z: 140 }],
      [
        { x: 28, z: 140 },
        { x: 10, z: 140 },
      ],
      [
        { x: 112, z: 250 },
        { x: 126, z: 250 },
      ],
    ] as const) {
      const clicked = click(from, to);
      expect(clicked.result).toEqual({ ok: true });
      expect(clicked.started?.partial).toBeUndefined();
      expect(walk(clicked).stops).toEqual(['arrived']);
      const { x, z } = clicked.sim.world.require(clicked.player, Position);
      expect(Math.hypot(x - to.x, z - to.z)).toBeLessThanOrEqual(
        content.balance.movement.snap_radius_m,
      );
    }
  });

  it.each([
    ['walking', 1],
    ['in the super mode', 5.4],
  ])(
    'crosses the zone from every corner to a waystone %s',
    (_name, factor) => {
      const stones = zone.waystones ?? [];
      expect(stones.length).toBeGreaterThan(4);
      const far = [...stones].sort(
        (a, b) =>
          Math.hypot(b.x - zone.spawn_point.x, b.z - zone.spawn_point.z) -
          Math.hypot(a.x - zone.spawn_point.x, a.z - zone.spawn_point.z),
      );
      for (const stone of far.slice(0, 3)) {
        const clicked = click(zone.spawn_point, stone, factor);
        expect(clicked.result).toEqual({ ok: true });
        const estimate = clicked.started?.route?.remainingM ?? 0;
        expect(estimate).toBeGreaterThan(500);
        const { legs, walkedM, stops } = walk(clicked);
        expect(stops).toEqual(['arrived']);
        expect(legs).toBeGreaterThan(3);
        expect(walkedM / estimate).toBeGreaterThan(0.85);
        expect(walkedM / estimate).toBeLessThan(1.15);
      }
    },
    60_000,
  );
});
