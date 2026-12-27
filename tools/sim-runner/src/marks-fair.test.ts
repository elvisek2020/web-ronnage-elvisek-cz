/**
 * R2.1 (docs/milestones/R2.md §2.2): whoever sees a mark can leave it. Every mark of the content is laid by its creature at a real
 * place of it, players stand all over the shape, also at its worst point. Each sees it after half a round trip, needs a moment,
 * and his click or key arrives another half later. Real content, GAME_MODULES and map.
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import type { ContentBundle, Mob as MobTemplate, Skill, Zone } from '@ronnage/content-schema';
import { insideMark, type PlacedMark } from '@ronnage/shared';
import {
  applyDamage,
  findPlayerEntity,
  GAME_MODULES,
  hasLineOfSight,
  HazardShelter,
  isWalkable,
  Mob,
  MOVEMENT_COMMANDS,
  navGridFor,
  nearestWalkable,
  Position,
  PRESENCE_COMMANDS,
  SPAWN_COMMANDS,
  useSkill,
  type EntityId,
  type Point2,
} from '@ronnage/sim';
import { contextOf, createTestSimulation } from '@ronnage/sim/testing';
import { beforeAll, describe, expect, it } from 'vitest';
import { nearestWayOut } from './dodge';
import { placesOf } from './party';

const ZONE_ID = 'zone.greenhollow';
const DIRECTIONS = [0.4, 1.9, 3.5, 5.1];
const PLACES = 3;
/** Metres between two players in a shape. */
const GRID_M = 1;
/** Keys send their direction again this often (ms). */
const HEARTBEAT_MS = 200;
const TICK_MS = 100;

type Hands = 'click' | 'keys';
interface Player {
  /** ms; Infinity = never moves. */
  roundTrip: number;
  reaction: number;
  hands: Hands;
}

let content: ContentBundle;
let marks: { mob: MobTemplate; skill: Skill }[];

beforeAll(async () => {
  const result = await checkContent(resolve(import.meta.dirname, '../../../content'));
  if (!result.ok) throw new Error(`content invalid: ${JSON.stringify(result.issues.slice(0, 5))}`);
  content = result.bundle;
  marks = Object.values(content.mobs).flatMap((mob) =>
    mob.skills.flatMap((id) => {
      const skill = content.skills[id]!;
      return skill.ground ? [{ mob, skill }] : [];
    }),
  );
});

/** Points all over the judged shape, and the one from which the way out is longest. */
function pointsIn(mark: PlacedMark, graceM: number): Point2[] {
  const { shape } = mark;
  const reach = shape.kind === 'line' ? shape.len : shape.r;
  const lattice = (step: number): Point2[] => {
    const points: Point2[] = [];
    for (let dx = -reach; dx <= reach; dx += step) {
      for (let dz = -reach; dz <= reach; dz += step) {
        const point = { x: mark.x + dx, z: mark.z + dz };
        if (insideMark(mark, point.x, point.z, graceM)) points.push(point);
      }
    }
    return points;
  };
  const depthOf = ({ x, z }: Point2) => {
    let depth = graceM;
    while (insideMark(mark, x, z, depth + 0.02)) depth += 0.02;
    return depth;
  };
  const deepest = lattice(GRID_M / 4)
    .map((point) => ({ point, depth: depthOf(point) }))
    .reduce((a, b) => (b.depth > a.depth ? b : a));
  return [deepest.point, ...lattice(GRID_M)];
}

/** How many players stood in the mark and how many it hit; null when the creature would not lay it here. */
function stand(
  { mob, skill }: { mob: MobTemplate; skill: Skill },
  place: number,
  heading: number,
  { roundTrip, reaction, hands }: Player,
): { inside: number; hit: number } | null {
  const grid = navGridFor(content, ZONE_ID);
  const middle = placesOf(content, ZONE_ID, mob.id)[place]!;
  const home = nearestWalkable(grid, middle.x, middle.z, 8)!;
  const ahead = (m: number) => ({
    x: home.x + m * Math.sin(heading),
    z: home.z + m * Math.cos(heading),
  });
  const { ground } = skill;
  if (!ground) return null;
  // The enemy it aims at stands in the middle of what the shape covers in front of it.
  const { shape } = ground;
  const aim = ahead(
    shape.kind === 'ring' ? (shape.inner + shape.r) / 2 : Math.min(skill.range_m, 3),
  );
  const at = ground.at === 'target' ? aim : home;
  const mark: PlacedMark = { shape, ...at, heading };
  const graceM = content.balance.marks!.grace_m;
  const spots = [aim, ...pointsIn(mark, graceM)].filter(({ x, z }) => isWalkable(grid, x, z));
  if (spots[0] !== aim || !hasLineOfSight(grid, home, aim)) return null;

  const zone = content.zones[ZONE_ID]!;
  const solo: Zone = { ...zone, spawns: [{ mob: mob.id, count: 1, center: home, radius: 0 }] };
  const sim = createTestSimulation({
    modules: GAME_MODULES,
    seed: 1,
    content: { ...content, zones: { ...content.zones, [ZONE_ID]: solo } },
  });
  const { world, clock } = sim;
  sim.enqueue({ type: SPAWN_COMMANDS.populate, actor: null, payload: { zoneId: ZONE_ID } });
  spots.forEach((spot, i) => {
    sim.enqueue({
      type: PRESENCE_COMMANDS.spawn,
      actor: null,
      payload: {
        characterId: `hero-${i}`,
        name: `Zkouska${i}`,
        classId: 'class.warden',
        zoneId: ZONE_ID,
        position: { ...spot, heading: 0 },
        progress: { level: 20, xp: 0, sp: 0 },
      },
    });
  });
  sim.step();
  const players = spots.map((_, i) => findPlayerEntity(world, `hero-${i}`)!);
  // They walked there: no shelter of an arrival.
  for (const player of players) world.remove(player, HazardShelter);
  const creature = world.query(Mob)[0]!;
  world.add(creature, Position, { ...home, heading });
  applyDamage(contextOf(sim), creature, 1, players[0]!);
  let hit: readonly EntityId[] | undefined;
  sim.bus.on('marks.ended', ({ source, result, hit: whom }) => {
    if (source === creature && result === 'landed') hit = whom;
  });
  const laid = useSkill(contextOf(sim), creature, skill.id, { targetId: players[0]! });
  if (!laid.ok) return null;
  const startMs = clock.nowMs;
  const arrivesMs = startMs + roundTrip + reaction;
  const ways = players.map((player) => nearestWayOut(sim, player));
  let seq = 0;
  let sentMs = -Infinity;
  while (hit === undefined && clock.nowMs - startMs < 10_000) {
    // What arrives between two ticks is heard in the next one.
    const heardMs = clock.nowMs + TICK_MS;
    const isFirst = sentMs === -Infinity;
    if (
      heardMs >= arrivesMs &&
      (isFirst || (hands === 'keys' && heardMs - sentMs >= HEARTBEAT_MS))
    ) {
      sentMs = heardMs;
      if (isFirst) seq += 1;
      players.forEach((player, i) => {
        const [from, to] = [spots[i]!, ways[i]];
        if (!to) return;
        const isKeys = hands === 'keys' && hasLineOfSight(grid, from, to);
        if (isKeys) {
          const turn = Math.atan2(to.x - from.x, to.z - from.z) / (2 * Math.PI);
          const angle = Math.round((turn + 1) * 65_536) % 65_536;
          sim.enqueue({ type: MOVEMENT_COMMANDS.steer, actor: player, payload: { angle, seq } });
        } else if (isFirst) {
          sim.enqueue({ type: MOVEMENT_COMMANDS.moveTo, actor: player, payload: { ...to, seq } });
        }
      });
    }
    sim.step();
  }
  if (hit === undefined) throw new Error(`${skill.id} of ${mob.id} never landed`);
  return { inside: players.length, hit: hit.length };
}

/** Share of all players in one mark, over its places and directions, who were not hit. */
function escaped(mark: { mob: MobTemplate; skill: Skill }, player: Player): number {
  const places = Math.min(PLACES, placesOf(content, ZONE_ID, mark.mob.id).length);
  let [inside, hit, laid] = [0, 0, 0];
  for (let place = 0; place < places; place++) {
    for (const heading of DIRECTIONS) {
      const result = stand(mark, place, heading, player);
      if (!result) continue;
      laid += 1;
      inside += result.inside;
      hit += result.hit;
    }
  }
  expect(laid, `${mark.skill.id}: laid too rarely`).toBeGreaterThanOrEqual(2);
  expect(inside / laid, `${mark.skill.id}: hardly anybody inside`).toBeGreaterThan(5);
  return 1 - hit / inside;
}

/** Two creatures may share a skill, each lays it at its own places. */
const nameOf = ({ mob, skill }: (typeof marks)[number]): string => `${mob.id} ${skill.id}`;
const table = (player: Player): Record<string, number> =>
  Object.fromEntries(marks.map((mark) => [nameOf(mark), escaped(mark, player)]));

describe('every mark of the content can be left (R2.1)', () => {
  it('the strong creatures have one to three, some of the Popeláři (R2.2) and of the Bdělí (T2) one, as their twins of the chains', () => {
    expect(marks.map(nameOf).sort()).toEqual([
      'mob.ancient_stoneshell skill.stone_rain',
      'mob.arch_warden skill.stone_ring',
      'mob.ash_brander skill.ash_brand',
      'mob.ash_foreman skill.foreman_sweep',
      'mob.ash_lord skill.ash_furrow',
      'mob.ash_lord skill.ash_pillar',
      'mob.ash_master skill.foreman_sweep',
      'mob.ash_shieldbearer skill.ash_rush',
      'mob.flood_foreman skill.vigil_beam',
      'mob.flood_foreman skill.vigil_pole',
      'mob.flood_lamplighter skill.vigil_beam',
      'mob.flood_poler skill.vigil_pole',
      'mob.landlord skill.landlord_barrel',
      'mob.landlord skill.landlord_claw',
      'mob.landlord skill.landlord_lamp',
      'mob.raid_brander skill.ash_brand',
      'mob.raid_master skill.foreman_sweep',
      'mob.raid_shieldbearer skill.ash_rush',
      'mob.stoneback_colossus skill.ground_stomp',
      'mob.storm_aurochs skill.storm_charge',
      'mob.vigil_lamplighter skill.vigil_beam',
      'mob.vigil_poler skill.vigil_pole',
    ]);
    // The others are blows of the body: no interrupt stops them.
    expect(
      marks
        .filter(({ skill }) => skill.interruptible)
        .map(({ skill }) => skill.id)
        .sort(),
    ).toEqual(['skill.ash_pillar', 'skill.stone_ring']);
  });

  it('hits everybody who stays', () => {
    const shares = table({ roundTrip: Infinity, reaction: 0, hands: 'click' });
    expect(Object.values(shares)).toEqual(marks.map(() => 0));
  });

  describe.each<Hands>(['click', 'keys'])('with %s', (hands) => {
    it.each([0, 100, 200].flatMap((rtt) => [400, 600].map((reaction) => [rtt, reaction] as const)))(
      'round trip %i ms, reaction %i ms: nobody is hit',
      (roundTrip, reaction) => {
        const shares = table({ roundTrip, reaction, hands });
        expect(shares).toEqual(Object.fromEntries(marks.map((mark) => [nameOf(mark), 1])));
      },
      120_000,
    );

    it.each([400, 600])(
      'round trip 300 ms, reaction %i ms: at least nine of ten leave',
      (reaction) => {
        const shares = table({ roundTrip: 300, reaction, hands });
        for (const [id, share] of Object.entries(shares)) {
          expect(share, id).toBeGreaterThanOrEqual(0.9);
        }
      },
      120_000,
    );
  });
});
