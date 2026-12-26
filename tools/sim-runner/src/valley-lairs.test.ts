/**
 * The valley around Lipovec, where everybody learns to fight (docs/modules/spawn.md, „Doupata“): whoever hunts the ordinary
 * creatures of a ground never wakes a much stronger one. Real content. First the rule for every pair of homes, then a
 * character that stands at the worst spot of the ground while the strong one is at home.
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import type { ContentBundle, Mob as MobTemplate, Zone, ZoneSpawn } from '@ronnage/content-schema';
import {
  autoAttackTargetOf,
  findPlayerEntity,
  GAME_MODULES,
  isStrongMob,
  livingMobOf,
  Mob,
  nearestWalkable,
  navGridFor,
  PRESENCE_COMMANDS,
  SPAWN_COMMANDS,
  type EntityId,
} from '@ronnage/sim';
import { createTestSimulation } from '@ronnage/sim/testing';
import { beforeAll, describe, expect, it } from 'vitest';

const ZONE_ID = 'zone.greenhollow';
/** The valley is the north-west corner of the zone. */
const VALLEY_M = 256;
/** A creature this many levels above another one is no company for it, a strong one (rare, mini-boss) never is. */
const LEVEL_GAP = 3;
/** Two minutes at the edge of the ground. */
const WATCH_TICKS = 1200;

let content: ContentBundle;
let zone: Zone;

beforeAll(async () => {
  const result = await checkContent(resolve(import.meta.dirname, '../../../content'));
  if (!result.ok) throw new Error(`content invalid: ${JSON.stringify(result.issues.slice(0, 5))}`);
  content = result.bundle;
  zone = content.zones[ZONE_ID] as Zone;
}, 900_000);

/** A home: a rectangle grown by `radius` (a circle = a point grown by its radius). */
interface Home {
  mob: MobTemplate;
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  radius: number;
}

function homesOf(spawn: ZoneSpawn): Home[] {
  const round = (id: string, { center, radius }: { center: Point; radius: number }): Home => ({
    ...{ mob: content.mobs[id]!, x0: center.x, x1: center.x, z0: center.z, z1: center.z, radius },
  });
  const own = (id: string): Home => {
    if ('center' in spawn) return round(id, spawn);
    const area = content.maps[zone.map!]!.areas.find(({ name }) => name === spawn.area)!;
    const [x1, z1] = [area.x + area.width, area.z + area.depth];
    return { mob: content.mobs[id]!, x0: area.x, z0: area.z, x1, z1, radius: 0 };
  };
  const { rare } = spawn;
  return [
    own(spawn.mob),
    ...(rare ? [rare.lair ? round(rare.mob, rare.lair) : own(rare.mob)] : []),
  ];
}
type Point = { x: number; z: number };

const gapOf = (a: Home, b: Home): number =>
  Math.hypot(Math.max(a.x0 - b.x1, 0, b.x0 - a.x1), Math.max(a.z0 - b.z1, 0, b.z0 - a.z1)) -
  a.radius -
  b.radius;

describe('the strong creatures of the valley live apart', () => {
  it('nobody hunting the weaker ones stands within reach of a strong aggressive one', () => {
    const homes = zone.spawns.flatMap(homesOf);
    const wander = content.balance.ai.wander_radius_m;
    const wild = homes.filter(
      ({ mob, x0, z0 }) => mob.ai.type === 'aggressive' && x0 < VALLEY_M && z0 < VALLEY_M,
    );
    const pairs = wild.flatMap((strong) =>
      homes
        .filter(({ mob }) => {
          const gap = strong.mob.level - mob.level;
          return gap >= LEVEL_GAP || (gap > 0 && isStrongMob(strong.mob) && !isStrongMob(mob));
        })
        .map((weak) => ({ strong, weak })),
    );
    expect([...new Set(pairs.map(({ strong }) => strong.mob.id))].sort()).toEqual([
      'mob.ancient_stoneshell',
      'mob.greyfang_elder',
      'mob.silkmother',
    ]);
    const close = pairs.flatMap(({ strong, weak }) => {
      // Both stroll from home, the strong one sees or is called over its own reach.
      const { aggro_range, pack_call } = strong.mob.ai;
      const reach = Math.max(aggro_range, pack_call?.radius_m ?? 0) + 2 * wander;
      const gap = gapOf(strong, weak);
      return gap < reach ? [`${strong.mob.id} – ${weak.mob.id}: ${gap.toFixed(1)} < ${reach}`] : [];
    });
    expect(close).toEqual([]);
  });

  it.each([
    ['mob.forest_weaver', 'mob.silkmother', { x: 171, z: 12 }],
    ['mob.grey_wolf', 'mob.greyfang_elder', { x: 219, z: 36 }],
  ])('%s: %s comes to its lair and leaves the hunters alone', (common, rareId, at) => {
    // Only this ground, and the rare mob comes at once: one of it, and nobody is missing among the ordinary ones.
    const spawns = zone.spawns
      .filter(({ mob, rare }) => mob === common && rare?.mob === rareId)
      .map((spawn) => ({ ...spawn, rare: { ...spawn.rare!, chance: 1 } }));
    expect(spawns).toHaveLength(1);
    const sim = createTestSimulation({
      modules: GAME_MODULES,
      seed: 7,
      content: { ...content, zones: { ...content.zones, [ZONE_ID]: { ...zone, spawns } } },
    });
    sim.enqueue({ type: SPAWN_COMMANDS.populate, actor: null, payload: { zoneId: ZONE_ID } });
    const spot = nearestWalkable(navGridFor(content, ZONE_ID), at.x, at.z, 3)!;
    sim.enqueue({
      type: PRESENCE_COMMANDS.spawn,
      actor: null,
      payload: {
        ...{ characterId: 'char-hunter', name: 'Lovec', zoneId: ZONE_ID },
        classId: 'class.warden',
        position: { ...spot, heading: 0 },
      },
    });
    sim.step();
    const { world } = sim;
    const rare = livingMobOf(world, ZONE_ID, rareId) as EntityId;
    const templates = world.query(Mob).map((entity) => world.require(entity, Mob).templateId);
    expect(templates.filter((id) => id === common)).toHaveLength(spawns[0]!.count);
    const lair = spawns[0]!.rare.lair!;
    const { homeX, homeZ } = world.require(rare, Mob);
    expect(Math.hypot(homeX - lair.center.x, homeZ - lair.center.z)).toBeLessThanOrEqual(
      lair.radius,
    );
    expect(findPlayerEntity(world, 'char-hunter')).toBeDefined();
    for (let i = 0; i < WATCH_TICKS; i++) {
      sim.step();
      expect(autoAttackTargetOf(world, rare)).toBeNull();
    }
  });
});
