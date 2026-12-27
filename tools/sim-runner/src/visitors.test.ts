/**
 * P3 (docs/milestones/T2.md §7.1, 1) on the real content: Pan domácí comes to Dvorek with every flood and leaves with the ebb, over three tides and through a
 * server that starts in the middle of one; his lamps quiet him.
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import type { ContentBundle } from '@ronnage/content-schema';
import { TIDE_PHASES, tidePeriodMs, type TidePhase } from '@ronnage/shared';
import {
  applyDamage,
  castingOf,
  GAME_MODULES,
  Health,
  isAlive,
  lampsIn,
  lightLamp,
  Mob,
  NPC_WALK_COMMANDS,
  SPAWN_COMMANDS,
  type EntityId,
  type Simulation,
} from '@ronnage/sim';
import { contextOf, createTestSimulation } from '@ronnage/sim/testing';
import { beforeAll, describe, expect, it } from 'vitest';
import { hourOf } from './tide-hour';
import { createTideInvariants } from './tide-invariants';
import { SHOALS_ZONE, tideOfZone, visitorAt } from './tide-testing';

const LANDLORD = 'mob.landlord';
let content: ContentBundle;
beforeAll(async () => {
  const result = await checkContent(resolve(import.meta.dirname, '../../../content'));
  if (!result.ok) throw new Error(JSON.stringify(result.issues.slice(0, 5)));
  // He alone: what the others do is not asked here.
  const zone = result.bundle.zones[SHOALS_ZONE]!;
  const spawns = zone.spawns.filter(({ mob }) => mob === LANDLORD);
  content = { ...result.bundle, zones: { [SHOALS_ZONE]: { ...zone, spawns } } };
});

const landlords = ({ world }: Simulation): EntityId[] =>
  world
    .query(Mob)
    .filter((one) => world.require(one, Mob).templateId === LANDLORD && isAlive(world, one));
const setClock = (sim: Simulation, epochMs: number) =>
  sim.enqueue({ type: NPC_WALK_COMMANDS.worldClock, actor: null, payload: { epochMs } });
const open = (phase: TidePhase, intoS: number): Simulation => {
  const sim = createTestSimulation({ modules: GAME_MODULES, seed: 5, content });
  sim.enqueue({ type: SPAWN_COMMANDS.populate, actor: null, payload: { zoneId: SHOALS_ZONE } });
  setClock(sim, hourOf(tideOfZone(content), phase, intoS));
  sim.step();
  return sim;
};

describe('Pan domácí and the sea', () => {
  it('is there from the flood to the ebb of every tide, whenever the server starts', () => {
    const there = TIDE_PHASES.map((phase) => landlords(open(phase, 1)).length);
    expect(there).toEqual([0, 0, 1, 1]);
  });

  it('comes once in each of three tides, beaten or not, and no invariant is hurt', () => {
    const sim = open('rising', 140);
    const tide = tideOfZone(content);
    const invariants = createTideInvariants(content);
    const seen = new Set<EntityId>();
    const perTide: number[] = [];
    for (let n = 0; n < 3; n++) {
      const before = seen.size;
      for (let i = 0; i < tidePeriodMs(tide) / 100; i++) {
        const report = sim.step();
        for (const invariant of invariants) expect(invariant.check(sim, report)).toBeNull();
        for (const one of landlords(sim)) seen.add(one);
        // In the second tide he is beaten after a minute.
        if (n === 1 && i === 700)
          for (const one of landlords(sim)) applyDamage(contextOf(sim), one, 1_000_000, null);
      }
      perTide.push(seen.size - before);
    }
    expect(perTide).toEqual([1, 1, 1]);
  });

  it('does not turn his light while both lamps burn', () => {
    const cast = (lit: boolean): Set<string> => {
      const at = { x: 436, z: 1786 };
      const visitor = visitorAt({
        ...{ content, ...at, level: 23 },
        worldMs: hourOf(tideOfZone(content), 'flood', 1),
      });
      const { sim, entity } = visitor;
      sim.enqueue({ type: SPAWN_COMMANDS.populate, actor: null, payload: { zoneId: SHOALS_ZONE } });
      const [group] = content.zones[SHOALS_ZONE]!.lamps!;
      const names = new Set<string>();
      for (let i = 0; i < 1500; i++) {
        const ctx = contextOf(sim);
        if (lit && i % 300 === 0)
          group!.points.forEach((_, point) => lightLamp(ctx, SHOALS_ZONE, group!.id, point));
        sim.step();
        for (const one of landlords(sim)) {
          const casting = castingOf(sim.world, one);
          if (casting) names.add(casting.skillId);
        }
        // Whoever stands still there would not stand for long.
        if (sim.world.exists(entity)) sim.world.add(entity, Health, { hp: 9999, maxHp: 9999 });
      }
      expect(lampsIn(contextOf(sim), SHOALS_ZONE)[0]!.lit).toHaveLength(lit ? 2 : 0);
      return names;
    };
    const { quiets } = content.zones[SHOALS_ZONE]!.lamps![0]!;
    expect(cast(false)).toContain(quiets.skill);
    const quiet = cast(true);
    expect(quiet).not.toContain(quiets.skill);
    expect(quiet.size).toBeGreaterThan(1);
  });
});
