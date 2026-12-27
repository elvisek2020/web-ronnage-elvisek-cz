/**
 * T2.3 (docs/milestones/T2.md §7.3): chapter 9 alone, from level 20 to 23, by each class over the real content and the real sea. The levels between
 * the quests are hunted for on the way, so one run meets every part of the tide more than once. The creatures fall by the staff test mode here:
 * whether they are good fights say `landlord.test.ts` and `one-word.test.ts`. The open Pan domácí may stand there or not, nobody asks for him.
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import type { ContentBundle, TidePhase } from '@ronnage/content-schema';
import { TIDE_PHASES, tideAt } from '@ronnage/shared';
import {
  findPlayerEntity,
  GAME_MODULES,
  GM_COMMANDS,
  Level,
  LOCOMOTION_COMMANDS,
  PRESENCE_COMMANDS,
  questLogOf,
  QUESTS_COMMANDS,
  SPAWN_COMMANDS,
} from '@ronnage/sim';
import { autoCommitInventory, createTestSimulation } from '@ronnage/sim/testing';
import { beforeAll, describe, expect, it } from 'vitest';
import { reachableFrom, reachableInZone, scenarioGrid } from './nav';
import { playStep, type QuestMapping } from './quest-player';
import { setHour, SHOALS_ZONE, tideOfZone } from './tide-testing';

const CHAPTER = 'where_the_sea_goes';
const VAVRINEC = { x: 533.5, z: 1394, heading: 0 };
/** Two simulated hours. */
const MAX_TICKS = 72_000;

let content: ContentBundle;
beforeAll(async () => {
  const result = await checkContent(resolve(import.meta.dirname, '../../../content'));
  if (!result.ok) throw new Error(JSON.stringify(result.issues.slice(0, 5)));
  content = result.bundle;
});

describe('chapter 9 „Kam chodí moře“', () => {
  it.each<[classId: string, starts: TidePhase]>([
    ['class.warden', 'ebb'],
    ['class.rune_mage', 'flood'],
  ])(
    '%s goes from 20 to 23 alone, whatever the sea does (begins at %s)',
    (classId, starts) => {
      const quests = content.quests!;
      const zone = content.zones[SHOALS_ZONE]!;
      const grid = scenarioGrid(content, SHOALS_ZONE);
      const own = quests.quests.filter(({ chapter }) => chapter === CHAPTER).map(({ id }) => id);
      const map: QuestMapping = {
        ...{ content, zone, grid, everything: true, people: new Set<string>() },
        reachable: reachableInZone(grid, zone),
        onFoot: reachableFrom(grid, zone.spawn_point.x, zone.spawn_point.z),
        chapters: new Set([CHAPTER]),
      };
      const tide = tideOfZone(content);
      const before = TIDE_PHASES.slice(0, TIDE_PHASES.indexOf(starts));
      const startMs = before.reduce((sum, phase) => sum + tide.phases_s[phase], 0) * 1000 + 1000;

      const sim = createTestSimulation({ modules: GAME_MODULES, seed: 21, content });
      autoCommitInventory(sim);
      const trusted = (type: string, payload: unknown) =>
        sim.enqueue({ type, actor: null, payload });
      setHour(sim, startMs);
      trusted(SPAWN_COMMANDS.populate, { zoneId: SHOALS_ZONE });
      trusted(PRESENCE_COMMANDS.spawn, {
        ...{ characterId: 'a', name: 'Zkouška', classId, zoneId: SHOALS_ZONE, position: VAVRINEC },
        progress: { level: 20, xp: 0, sp: 0 },
      });
      sim.step();
      const entity = findPlayerEntity(sim.world, 'a')!;
      const done = quests.quests.map(({ id }) => id).filter((id) => !own.includes(id));
      trusted(QUESTS_COMMANDS.restore, { entity, active: [], done, doneToday: [], unpaid: [] });
      trusted(GM_COMMANDS.super, { entity, speedFactor: 3, health: true, oneHit: true });
      sim.enqueue({ type: LOCOMOTION_COMMANDS.setRun, actor: entity, payload: { run: true } });

      const player = { index: 0, characterId: 'a', classId, curious: false, seq: 0 };
      const finished: string[] = [];
      const levels: number[] = [];
      const phases = new Set<TidePhase>();
      const { nowMs: beganMs } = sim.clock;
      for (let tick = 0; tick < MAX_TICKS && finished.length < own.length; tick++) {
        if (tick % 2 === 0) playStep(sim, map, player, entity);
        for (const event of sim.step().events) {
          if (event.type !== 'quests.completed') continue;
          finished.push((event.payload as { questId: string }).questId);
          levels.push(sim.world.require(entity, Level).level);
          phases.add(tideAt(tide, startMs + sim.clock.nowMs - beganMs).phase);
        }
      }
      const running = [...questLogOf(sim.world, entity)!.active.keys()].join(', ');
      expect(finished, `running: ${running}`).toEqual(own);
      expect([levels[0], levels.at(-1)]).toEqual([20, 23]);
      expect(phases.size).toBeGreaterThan(1);
    },
    300_000,
  );
});
