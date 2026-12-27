/** P1: the module knows the sea of its zone. What the water does: water.test.ts, current.test.ts. */
import { ZoneMapSchema, ZoneSchema } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import type { EntityId } from '../../core';
import {
  contextOf,
  createTestClass,
  createTestContent,
  createTestMap,
  createTestSimulation,
  createTestZone,
  runTicks,
  TEST_TIDE_MS,
  withTestTide,
} from '../../testing';
import { findPlayerEntity, PRESENCE_COMMANDS } from '../presence';
import { GAME_MODULES } from '../registry';
import { floodedKindAt } from '@ronnage/shared';
import { isRiding, tideCarryOf, tideGroundFor, tideNowIn } from './index';

const ZONE = 'zone.shoals';

function make(hasTide = true) {
  const map = createTestMap(
    'map.shoals',
    Array.from({ length: 200 }, () => '.'.repeat(200)),
  );
  const base = createTestContent({
    maps: { [map.id]: map },
    zones: { [ZONE]: createTestZone({ id: ZONE, spawn: { x: 10, z: 50 }, map }) },
    classes: { 'class.t': createTestClass({ id: 'class.t', zoneId: ZONE }) },
  });
  const content = hasTide ? withTestTide(base, ZONE) : base;
  const sim = createTestSimulation({ modules: GAME_MODULES, content });
  const position = { x: 50, z: 50, heading: 0 };
  const payload = { characterId: 'c1', name: 'Test', classId: 'class.t', zoneId: ZONE, position };
  sim.enqueue({ type: PRESENCE_COMMANDS.spawn, actor: null, payload });
  runTicks(sim, 1);
  return { content, entity: findPlayerEntity(sim.world, 'c1') as EntityId, sim };
}

describe('tide', () => {
  it('the test content is content the schemas take', () => {
    const { content } = make();
    expect(ZoneSchema.safeParse(content.zones[ZONE]).error).toBeUndefined();
    expect(ZoneMapSchema.safeParse(content.maps['map.shoals']).error).toBeUndefined();
  });

  it('opens the ground of a zone once and knows what stands under water at high tide', () => {
    const { content } = make();
    const ground = tideGroundFor(content, ZONE)!;
    expect(tideGroundFor(content, ZONE)).toBe(ground);
    const kinds = (share: number) =>
      [50, 60, 80].map((x) => floodedKindAt(ground, { share }, x, 50));
    expect(kinds(1)).toEqual(['gully', 'shoal', 'none']);
    expect(kinds(0)).toEqual(['none', 'none', 'none']);
    expect(tideGroundFor(content, 'zone.elsewhere')).toBeNull();
  });

  it('a zone without a tide has none', () => {
    const { content, entity, sim } = make(false);
    expect(tideGroundFor(content, ZONE)).toBeNull();
    expect(tideNowIn(contextOf(sim), ZONE)).toBeNull();
    expect(tideCarryOf(sim, entity)).toBeNull();
    expect(isRiding(sim.world, entity)).toBe(false);
  });

  it('the sea follows the world time, without a clock of the server the one of the simulation', () => {
    const { sim } = make();
    expect(tideNowIn(contextOf(sim), ZONE)).toMatchObject({ phase: 'ebb', tide: 0 });
    runTicks(sim, TEST_TIDE_MS.warning / sim.tickMs);
    expect(tideNowIn(contextOf(sim), ZONE)).toMatchObject({ phase: 'ebb', warning: true });
  });
});
