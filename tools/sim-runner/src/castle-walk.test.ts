/**
 * H1 (docs/milestones/H1.md §5): the four quests of the castle Strážov played one after the other by both classes, in the real zone with the real modules
 * and without the staff mode: from Rostislav at Sedlo over every spoon, fire and page to the banner over the hearth. Whoever comes has done everything
 * else, so nothing but the castle is open. Nobody attacks inside, so nobody may lose health there.
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import type { ContentBundle } from '@ronnage/content-schema';
import { CASTLE_LAND, inCastleRect } from '@ronnage/shared';
import {
  findPlayerEntity,
  GAME_MODULES,
  Health,
  LOCOMOTION_COMMANDS,
  Position,
  PRESENCE_COMMANDS,
  questLogOf,
  QUESTS_COMMANDS,
  SPAWN_COMMANDS,
  type SpawnPayload,
} from '@ronnage/sim';
import { autoCommitInventory, createTestSimulation } from '@ronnage/sim/testing';
import { beforeAll, describe, expect, it } from 'vitest';
import { reachableFrom, reachableInZone, scenarioGrid } from './nav';
import { createQuestInvariants } from './quest-invariants';
import { playStep, type QuestMapping } from './quest-player';
import { pickScenarioZone } from './scenario';

const CONTENT_DIR = resolve(import.meta.dirname, '../../../content');
const CASTLE = [
  'quest.light_in_the_castle',
  'quest.eight_spoons',
  'quest.the_round',
  'quest.fell_asleep',
];
/** Half an hour at ten ticks a second; it takes about eight minutes, half of it spoons. */
const MAX_TICKS = 18_000;

let content: ContentBundle;
beforeAll(async () => {
  const result = await checkContent(CONTENT_DIR);
  if (!result.ok) throw new Error(`content invalid: ${JSON.stringify(result.issues.slice(0, 5))}`);
  content = result.bundle;
});

describe('the castle from the first light to the banner', () => {
  it.each(['class.warden', 'class.rune_mage'])(
    '%s finishes all four and nobody hurts it within the walls',
    (classId) => {
      const quests = content.quests!;
      const zoneId = pickScenarioZone(content);
      const zone = content.zones[zoneId]!;
      const grid = scenarioGrid(content, zoneId);
      const map: QuestMapping = {
        ...{ content, zone, grid, everything: true, chapters: new Set<string>() },
        reachable: reachableInZone(grid, zone),
        onFoot: reachableFrom(grid, zone.spawn_point.x, zone.spawn_point.z),
        people: new Set(
          quests.quests.filter(({ id }) => CASTLE.includes(id)).map(({ giver }) => giver),
        ),
      };
      const sim = createTestSimulation({ modules: GAME_MODULES, seed: 7, content });
      autoCommitInventory(sim);
      const player = { index: 0, characterId: 'guest', classId, curious: true, seq: 0 };
      const level = 17;
      const spawn: SpawnPayload = {
        ...{ characterId: player.characterId, name: 'Zkouška', classId, zoneId },
        position: { x: 792, z: 414, heading: 0 },
        progress: { level, xp: 0, sp: 0 },
      };
      sim.enqueue({ type: SPAWN_COMMANDS.populate, actor: null, payload: { zoneId } });
      sim.enqueue({ type: PRESENCE_COMMANDS.spawn, actor: null, payload: spawn });
      sim.step();
      const entity = findPlayerEntity(sim.world, player.characterId)!;
      sim.enqueue({ type: LOCOMOTION_COMMANDS.setRun, actor: entity, payload: { run: true } });
      const done = quests.quests.map(({ id }) => id).filter((id) => !CASTLE.includes(id));
      const rows = { entity, active: [], done, doneToday: [], unpaid: [] };
      sim.enqueue({ type: QUESTS_COMMANDS.restore, actor: null, payload: rows });

      const invariants = createQuestInvariants(content);
      const violations: string[] = [];
      const finished: string[] = [];
      let ticks = 0;
      let before = Infinity;
      while (finished.length < CASTLE.length && ticks < MAX_TICKS && violations.length === 0) {
        if (ticks % 2 === 0) playStep(sim, map, player, entity);
        const report = sim.step();
        ticks++;
        for (const invariant of invariants) {
          const message = invariant.check(sim, report);
          if (message !== null) violations.push(`${invariant.id}: ${message}`);
        }
        const { hp } = sim.world.require(entity, Health);
        const { x, z } = sim.world.require(entity, Position);
        if (hp < before && inCastleRect(CASTLE_LAND, x, z)) violations.push(`hurt at ${x}, ${z}`);
        before = hp;
        for (const event of report.events)
          if (event.type === 'quests.completed') finished.push(event.payload.questId);
      }
      const log = questLogOf(sim.world, entity)!;
      const running = [...log.active].map(([id, { counts, stage }]) => ({ id, stage, counts }));
      expect(violations).toEqual([]);
      expect(finished, JSON.stringify(running)).toEqual(CASTLE);
      // The spoons are the walk through the whole castle, not an evening of their own.
      expect(ticks / 600, 'minutes').toBeLessThan(15);
    },
    120_000,
  );
});
