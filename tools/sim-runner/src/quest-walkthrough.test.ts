/**
 * The whole story can be walked (docs/milestones/M6.1.md §3 rule 11, §20): one character of each class at
 * the level cap, in the staff test mode (speed, endless health, one hit), takes and finishes every quest
 * of the content except the rare hunts, only by walking, talking, killing, using and handing in, in the
 * real zone with the real modules. R2.4: also the top of Černá Hláska, by its portals, with its guardian; the embers that a week
 * of contracts brings lie in its bag from the beginning. A person nobody can reach, a place outside its area, goods nothing
 * drops, a point off the grid or a broken chain stops the walk.
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import type { ContentBundle } from '@ronnage/content-schema';
import {
  findPlayerEntity,
  GAME_MODULES,
  GM_COMMANDS,
  INVENTORY_COMMANDS,
  LOCOMOTION_COMMANDS,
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
/** Two simulated hours; a walk takes about one. */
const MAX_TICKS = 72_000;
const DECISION_TICKS = 2;
/** Only the daily contracts of Ignác give it. */
const EMBER = 'item.turquoise_ember';

let content: ContentBundle;

beforeAll(async () => {
  const result = await checkContent(CONTENT_DIR);
  if (!result.ok) throw new Error(`content invalid: ${JSON.stringify(result.issues.slice(0, 5))}`);
  content = result.bundle;
});

describe('the story from the first to the last quest', () => {
  it.each(['class.warden', 'class.rune_mage'])(
    '%s finishes every quest',
    (classId) => {
      const quests = content.quests!;
      const zoneId = pickScenarioZone(content);
      const zone = content.zones[zoneId]!;
      const grid = scenarioGrid(content, zoneId);
      const map: QuestMapping = {
        content,
        zone,
        grid,
        reachable: reachableInZone(grid, zone),
        onFoot: reachableFrom(grid, zone.spawn_point.x, zone.spawn_point.z),
        chapters: new Set(quests.chapters.map((chapter) => chapter.id)),
        people: new Set(quests.quests.map((quest) => quest.giver)),
        everything: true,
      };
      const sim = createTestSimulation({ modules: GAME_MODULES, seed: 42, content });
      autoCommitInventory(sim);
      const player = { index: 0, characterId: 'staff', classId, curious: true, seq: 0 };
      sim.enqueue({ type: SPAWN_COMMANDS.populate, actor: null, payload: { zoneId } });
      const spawn: SpawnPayload = {
        characterId: player.characterId,
        name: 'Zkouška',
        classId,
        zoneId,
        position: null,
        progress: { level: content.balance.xp_curve.max_level, xp: 0, sp: 0 },
      };
      sim.enqueue({ type: PRESENCE_COMMANDS.spawn, actor: null, payload: spawn });
      sim.step();
      const entity = findPlayerEntity(sim.world, player.characterId)!;
      const mode = { entity, speedFactor: 3, health: true, oneHit: true };
      sim.enqueue({ type: GM_COMMANDS.super, actor: null, payload: mode });
      sim.enqueue({ type: LOCOMOTION_COMMANDS.setRun, actor: entity, payload: { run: true } });
      const rows = { entity, active: [], done: [], doneToday: [], unpaid: [] };
      sim.enqueue({ type: QUESTS_COMMANDS.restore, actor: null, payload: rows });
      // P3: nor for the pearls of Háta.
      for (const itemId of [EMBER, 'item.sea_pearl']) {
        const qty = quests.quests
          .flatMap(({ stages }) => stages.flatMap(({ objectives }) => objectives))
          .reduce((sum, o) => sum + (o.kind === 'deliver' && o.item === itemId ? o.count : 0), 0);
        sim.enqueue({
          type: INVENTORY_COMMANDS.grant,
          actor: null,
          payload: { entity, itemId, qty },
        });
        // One change of the bag at a time.
        sim.step();
        sim.step();
      }

      const wanted = quests.quests
        .filter((quest) => !quest.rare_hunt)
        .filter((quest) => !quest.classes || quest.classes.some((id) => id === classId))
        .map((quest) => quest.id);
      const missing = () => {
        const done = questLogOf(sim.world, entity)!.done;
        return wanted.filter((id) => !done.has(id));
      };
      const invariants = createQuestInvariants(content);
      const violations: string[] = [];
      for (let tick = 0; tick < MAX_TICKS && violations.length === 0; tick++) {
        if (tick % DECISION_TICKS === 0) playStep(sim, map, player, entity);
        const report = sim.step();
        for (const invariant of invariants) {
          const message = invariant.check(sim, report);
          if (message !== null) violations.push(`${invariant.id}: ${message}`);
        }
        if (
          report.events.some((event) => event.type === 'quests.completed') &&
          missing().length === 0
        )
          break;
      }
      expect(violations).toEqual([]);
      expect(
        missing(),
        `running: ${[...questLogOf(sim.world, entity)!.active.keys()].join(', ')}`,
      ).toEqual([]);
      expect(wanted.length).toBeGreaterThanOrEqual(62);
    },
    // Two to four minutes alone, seven and more on a server that runs four such checks at once; `MAX_TICKS` ends a walk that goes nowhere.
    1_200_000,
  );
});
