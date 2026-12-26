/**
 * Beginner balance (docs/milestones/M4.2.md §4.2, §10): a fresh level-1 character of every class
 * beats every mob of the beginner area 1v1 with a comfortable HP margin, reaches level 2 in 5-8
 * kills, and no aggressive mob lives there. Runs the real content (`checkContent` on
 * `content/`) through the real GAME_MODULES; every id and number comes from the content, only the
 * area name and the acceptance thresholds below are fixed here.
 *
 * M4.13 (docs/milestones/M4.13.md §3.5): the peaceful level 1-3 wildlife of the circle spawns around
 * the town passes the same comfort rule against a character of the mob's own level.
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import type { ContentBundle, Mob as MobTemplate, Zone } from '@ronnage/content-schema';
import {
  COMBAT_COMMANDS,
  Dead,
  findPlayerEntity,
  GAME_MODULES,
  hasLineOfSight,
  Health,
  Mob,
  navGridFor,
  nearestWalkable,
  PRESENCE_COMMANDS,
  SPAWN_COMMANDS,
  type AttackPayload,
  type EntityId,
  type NavGrid,
  type Point2,
  type PopulatePayload,
  type Simulation,
  type SpawnPayload,
} from '@ronnage/sim';
import { createTestSimulation } from '@ronnage/sim/testing';
import { killReward } from '@ronnage/shared';
import { beforeAll, describe, expect, it } from 'vitest';

/** Mob area of the beginner region (frozen name, docs/milestones/M4.2.md §13). */
const BEGINNER_AREA = 'honey_meadow';
/**
 * "Comfortable" win (playtest finding 1): the player ends the fight with at least half of its
 * maximum HP. The only tuning threshold of this test.
 */
const COMFORTABLE_HP_SHARE = 0.5;
/** M4.13: circle spawns up to this level are wildlife for newcomers and follow the comfort rule. */
const NEWCOMER_MAX_LEVEL = 3;
/** M4.13: the strongest valley wildlife is winnable alone too, even without gear, skills or potions. */
const VALLEY_MAX_LEVEL = 4;
/** Seeds of the simulation's Rng (miss / crit / variance rolls, mob wandering). */
const SEEDS = Array.from({ length: 50 }, (_, i) => i + 1);
/** Accepted number of beginner kills from level 1 to level 2 (M4.2 goal: roughly 5-8). */
const KILLS_TO_LEVEL_2 = { min: 5, max: 8 } as const;
/** Upper bound of one simulated fight (M4.2.md §10: at most 60 simulated seconds). */
const FIGHT_LIMIT_MS = 60_000;
/** Directions tried around the mob when placing the player (every 22.5°). */
const PLACEMENT_DIRECTIONS = 16;

const CONTENT_DIR = resolve(import.meta.dirname, '../../../content');

interface Beginner {
  zone: Zone;
  grid: NavGrid;
  /** Mob spot: the walkable cell nearest to the area centre. */
  mobPoint: Point2;
  mobs: MobTemplate[];
}

let content: ContentBundle;
let beginner: Beginner;

beforeAll(async () => {
  const result = await checkContent(CONTENT_DIR);
  if (!result.ok) throw new Error(`content invalid: ${JSON.stringify(result.issues.slice(0, 5))}`);
  content = result.bundle;
  const zone = Object.values(content.zones).find((z) =>
    z.spawns.some((s) => 'area' in s && s.area === BEGINNER_AREA),
  );
  if (!zone?.map) throw new Error(`no zone spawns mobs in ${BEGINNER_AREA}`);
  const area = content.maps[zone.map]?.areas.find((a) => a.name === BEGINNER_AREA);
  if (!area) throw new Error(`map ${zone.map} has no area ${BEGINNER_AREA}`);
  const grid = navGridFor(content, zone.id);
  const radius = Math.max(area.width, area.depth) / 2;
  const mobPoint = nearestWalkable(grid, area.x + area.width / 2, area.z + area.depth / 2, radius);
  if (!mobPoint) throw new Error(`${BEGINNER_AREA} has no walkable cell`);
  const ids = new Set<string>();
  for (const spawn of zone.spawns) {
    if ('area' in spawn && spawn.area === BEGINNER_AREA) ids.add(spawn.mob);
  }
  const mobs = [...ids].map((id) => content.mobs[id] as MobTemplate);
  beginner = { zone, grid, mobPoint, mobs };
}, 900_000);

/** First walkable spot `distance` m from `from` with a clear line, trying fixed directions. */
function placeAt(grid: NavGrid, from: Point2, distance: number): Point2 {
  for (let i = 0; i < PLACEMENT_DIRECTIONS; i++) {
    const angle = (2 * Math.PI * i) / PLACEMENT_DIRECTIONS;
    const p = { x: from.x + distance * Math.sin(angle), z: from.z + distance * Math.cos(angle) };
    const snapped = nearestWalkable(grid, p.x, p.z, 0);
    if (snapped && hasLineOfSight(grid, from, p)) return p;
  }
  throw new Error(`no walkable spot ${distance} m around (${from.x}, ${from.z})`);
}

interface FightResult {
  mobDead: boolean;
  playerDead: boolean;
  hp: number;
  maxHp: number;
  seconds: number;
}

/** One `classId` of `level` without gear vs one `mob` of the beginner zone (the only mob spawned). */
function fight(classId: string, mob: MobTemplate, seed: number, level = 1): FightResult {
  const { zone, grid, mobPoint } = beginner;
  const cls = content.classes[classId];
  if (!cls) throw new Error(`unknown class ${classId}`);
  const solo: Zone = {
    ...zone,
    spawns: [{ mob: mob.id, count: 1, center: { x: mobPoint.x, z: mobPoint.z }, radius: 0 }],
  };
  const sim: Simulation = createTestSimulation({
    modules: GAME_MODULES,
    seed,
    content: { ...content, zones: { ...content.zones, [zone.id]: solo } },
  });
  // The player starts where an approach would end: attack_range - approach_margin_m away.
  const start = placeAt(
    grid,
    mobPoint,
    cls.combat.attack_range - content.balance.combat.approach_margin_m,
  );
  const characterId = `beginner-${classId}`;
  sim.enqueue({
    type: SPAWN_COMMANDS.populate,
    actor: null,
    payload: { zoneId: zone.id } satisfies PopulatePayload,
  });
  sim.enqueue({
    type: PRESENCE_COMMANDS.spawn,
    actor: null,
    payload: {
      characterId,
      name: 'Zkousec',
      classId,
      zoneId: zone.id,
      position: { x: start.x, z: start.z, heading: 0 },
      progress: { level, xp: 0, sp: 0 },
    } satisfies SpawnPayload,
  });
  const report = sim.step();
  for (const c of report.commands) expect(c.result, c.command.type).toEqual({ ok: true });
  const player = findPlayerEntity(sim.world, characterId) as EntityId;
  const [target] = sim.world.query(Mob);
  if (player === undefined || target === undefined) throw new Error('spawn failed');
  sim.enqueue({
    type: COMBAT_COMMANDS.attack,
    actor: player,
    payload: { entityId: target } satisfies AttackPayload,
  });
  const maxTicks = Math.ceil(FIGHT_LIMIT_MS / sim.tickMs);
  let ticks = 0;
  for (; ticks < maxTicks; ticks++) {
    const r = sim.step();
    if (ticks === 0) expect(r.commands[0]?.result).toEqual({ ok: true });
    if (sim.world.has(target, Dead) || sim.world.has(player, Dead)) break;
    if (!sim.world.exists(target)) break;
  }
  const health = sim.world.require(player, Health);
  return {
    mobDead: !sim.world.exists(target) || sim.world.has(target, Dead),
    playerDead: sim.world.has(player, Dead),
    hp: health.hp,
    maxHp: health.maxHp,
    seconds: ((ticks + 1) * sim.tickMs) / 1000,
  };
}

describe('beginner area (M4.2)', () => {
  it('has at least one mob template and no aggressive mob', () => {
    expect(beginner.mobs.length).toBeGreaterThan(0);
    for (const mob of beginner.mobs) {
      expect(mob.ai.type, mob.id).not.toBe('aggressive');
    }
  });

  it('takes 5-8 kills of every beginner mob from level 1 to level 2', () => {
    const progression = content.balance.progression;
    const needed = progression.xp_to_next[0] as number;
    for (const mob of beginner.mobs) {
      const reward = killReward(
        { xp: mob.xp, sp: mob.sp },
        1,
        mob.level,
        progression.level_diff_xp,
      );
      const kills = Math.ceil(needed / reward.xp);
      expect(kills, mob.id).toBeGreaterThanOrEqual(KILLS_TO_LEVEL_2.min);
      expect(kills, mob.id).toBeLessThanOrEqual(KILLS_TO_LEVEL_2.max);
    }
  });

  /** Every class (at `levelOf(mob)`) fights every mob with every seed; failures and a summary. */
  function comfort(
    mobs: readonly MobTemplate[],
    levelOf: (mob: MobTemplate) => number,
    minShare = COMFORTABLE_HP_SHARE,
  ) {
    const failures: string[] = [];
    const summary: string[] = [];
    for (const classId of Object.keys(content.classes).sort()) {
      for (const mob of mobs) {
        let lowest = 1;
        let maxSeconds = 0;
        for (const seed of SEEDS) {
          const r = fight(classId, mob, seed, levelOf(mob));
          const share = r.hp / r.maxHp;
          lowest = Math.min(lowest, share);
          maxSeconds = Math.max(maxSeconds, r.seconds);
          if (!r.mobDead || r.playerDead || share < minShare) {
            failures.push(
              `${classId} vs ${mob.id} seed ${seed}: mobDead ${r.mobDead}, playerDead ${r.playerDead}, hp ${r.hp}/${r.maxHp}`,
            );
          }
        }
        summary.push(
          `${classId} vs ${mob.id}: min HP ${(lowest * 100).toFixed(0)} %, longest ${maxSeconds.toFixed(1)} s`,
        );
      }
    }
    return { failures, summary: summary.join('\n') };
  }

  it('lets a level-1 character of every class beat every beginner mob 1v1 with >= half HP left', () => {
    const { failures, summary } = comfort(beginner.mobs, () => 1);
    expect(failures, summary).toEqual([]);
  }, 900_000);

  it('M4.13: the peaceful wildlife around the town is as comfortable at its own level', () => {
    const ids = new Set(beginner.zone.spawns.flatMap((s) => ('center' in s ? [s.mob] : [])));
    const mobs = [...ids].map((id) => content.mobs[id] as MobTemplate);
    const newcomers = mobs.filter((mob) => mob.level <= NEWCOMER_MAX_LEVEL);
    const strongest = mobs.filter((mob) => mob.level === VALLEY_MAX_LEVEL);
    expect(newcomers.length).toBeGreaterThan(0);
    expect(strongest.length).toBeGreaterThan(0);
    for (const mob of [...newcomers, ...strongest]) expect(mob.ai.type, mob.id).toBe('passive');
    const easy = comfort(newcomers, (mob) => mob.level);
    expect(easy.failures, easy.summary).toEqual([]);
    const hard = comfort(strongest, (mob) => mob.level, 0);
    expect(hard.failures, hard.summary).toEqual([]);
  }, 900_000);
});
