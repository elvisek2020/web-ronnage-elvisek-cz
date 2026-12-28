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
  burningOn,
  castingOf,
  EncounterRun,
  ENCOUNTERS_COMMANDS,
  encounterStateOf,
  endCrustsOf,
  endPatchesOf,
  findPlayerEntity,
  GAME_MODULES,
  hasLineOfSight,
  HazardCrust,
  HazardPatch,
  HazardShelter,
  Health,
  layCrust,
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
import { hostileMarks, nearestWayOut } from './dodge';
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

describe('every flood of a dream can be stood (V1, ADR 0096)', () => {
  /** What lies there when it is announced, seen from the middle of the arena. */
  const CRUSTS: Record<string, readonly Point2[]> = {
    none: [],
    'one at the edge': [{ x: 9.5, z: 0 }],
    'five along the edge': [0, 1, 2, 3, 4].map((i) => ({
      x: 9.5 * Math.sin(1.25 * i),
      z: 9.5 * Math.cos(1.25 * i),
    })),
  };

  /** The fight at its place, begun, with a creature that does nothing by itself, only what `announce` says. */
  function fightOf(encounterId: string) {
    const encounter = content.encounters![encounterId]!;
    const { zone: zoneId, object, phases } = encounter;
    const last = phases.at(-1)!.moves.flatMap(({ skills }) => skills);
    const long = last.find((id) => content.skills[id]!.ground?.glow)!;
    const blow = last.find((id) => content.skills[id]!.ground?.hardens)!;
    const zone = content.zones[zoneId]!;
    const sim = createTestSimulation({
      modules: GAME_MODULES,
      seed: 1,
      content: { ...content, zones: { ...content.zones, [zoneId]: { ...zone, spawns: [] } } },
    });
    const { world, clock } = sim;
    const ctx = contextOf(sim);
    sim.enqueue({
      type: PRESENCE_COMMANDS.spawn,
      actor: null,
      payload: {
        ...{ characterId: 'hero', name: 'Zkouska', classId: 'class.warden', zoneId },
        position: { ...object.at, heading: 0 },
        progress: { level: 20, xp: 0, sp: 0 },
      },
    });
    sim.step();
    const hero = findPlayerEntity(world, 'hero')!;
    world.remove(hero, HazardShelter);
    const payload = { id: encounterId, staff: true };
    sim.enqueue({ type: ENCOUNTERS_COMMANDS.start, actor: hero, payload });
    sim.step();
    const mob = encounterStateOf(sim, hero)!.mob;
    world.add(mob, EncounterRun, { ...world.require(mob, EncounterRun), moveAtMs: Infinity });
    while (encounterStateOf(sim, hero)!.preludeMs !== undefined) sim.step();
    return {
      ...{ encounter, sim, world, clock, ctx, hero, mob, long, blow },
      grid: navGridFor(content, zoneId),
      put: ({ x, z }: Point2) => world.add(hero, Position, { x, z, heading: 0 }),
      heal: () => {
        const health = world.require(hero, Health);
        world.add(hero, Health, { ...health, hp: health.maxHp });
      },
      /** Nothing lies there but these crusts (their middles, in the world). */
      lay: (crusts: readonly Point2[]) => {
        endCrustsOf(ctx, mob);
        endPatchesOf(ctx, mob);
        const { crusts: rules } = content.balance.marks!;
        for (const { x, z } of crusts) {
          layCrust(ctx, { x, z, r: 3, ms: 45_000, zoneId, source: mob, skillId: blow }, 5, rules!);
        }
      },
      /** The creature begins this in the next step, or leaves it out. */
      announce: (skillId: string) => {
        const now = clock.nowMs;
        world.add(mob, EncounterRun, {
          ...world.require(mob, EncounterRun),
          startedMs: now,
          turn: { skills: [skillId], next: 0, atMs: now, gapMs: 0 },
        });
      },
    };
  }

  /** From everywhere in the arena, also its very edge; the answer comes as late as in the tables above. */
  function stands(encounterId: string, lying: readonly Point2[], player: Player) {
    const { encounter, sim, world, clock, hero, mob, long, grid, ...fight } = fightOf(encounterId);
    const { center, radius } = encounter.arena;
    let hit: boolean | undefined;
    sim.bus.on('marks.ended', ({ source, hit: whom }) => {
      if (source === mob) hit = whom.includes(hero);
    });
    const spots: Point2[] = Array.from({ length: 24 }, (_, i) => ({
      x: center.x + (radius - 0.1) * Math.sin((i * Math.PI) / 12),
      z: center.z + (radius - 0.1) * Math.cos((i * Math.PI) / 12),
    }));
    for (let dx = -radius; dx <= radius; dx += 2.5) {
      for (let dz = -radius; dz <= radius; dz += 2.5) {
        if (Math.hypot(dx, dz) < radius) spots.push({ x: center.x + dx, z: center.z + dz });
      }
    }
    const result = { stood: 0, hit: 0, skipped: 0, clods: 0 };
    let seq = 0;
    for (const spot of spots.filter(({ x, z }) => isWalkable(grid, x, z))) {
      fight.lay(lying.map(({ x, z }) => ({ x: center.x + x, z: center.z + z })));
      fight.put(spot);
      fight.heal();
      fight.announce(long);
      hit = undefined;
      sim.step();
      if (hit !== undefined) throw new Error('something else struck');
      const laid = world.query(HazardCrust);
      if (world.get(mob, EncounterRun)!.turn !== null) throw new Error('nothing was announced');
      if (laid.every((id) => !world.require(id, HazardCrust).clod) && lying.length === 0) {
        result.skipped += 1;
        continue;
      }
      result.clods += laid.filter((id) => world.require(id, HazardCrust).clod).length;
      const startMs = clock.nowMs;
      const way = nearestWayOut(sim, hero);
      const wayM = way ? Math.hypot(way.x - spot.x, way.z - spot.z) : 0;
      const arrivesMs = startMs + player.roundTrip + player.reaction;
      let sentMs = -Infinity;
      while (hit === undefined) {
        const heardMs = clock.nowMs + TICK_MS;
        const isFirst = sentMs === -Infinity;
        const isKeys = player.hands === 'keys' && way && hasLineOfSight(grid, spot, way);
        const isDue = isFirst || (isKeys && heardMs - sentMs >= HEARTBEAT_MS);
        if (way && wayM > 0 && heardMs >= arrivesMs && isDue) {
          sentMs = heardMs;
          if (isFirst) seq += 1;
          const turn = Math.atan2(way.x - spot.x, way.z - spot.z) / (2 * Math.PI);
          const angle = Math.round((turn + 1) * 65_536) % 65_536;
          // He lets go of the key in the middle of the crust.
          const own = world.require(hero, Position);
          const isThere = Math.hypot(own.x - spot.x, own.z - spot.z) > wayM + 1;
          if (isKeys && isThere) seq += 1;
          sim.enqueue(
            isKeys
              ? {
                  type: MOVEMENT_COMMANDS.steer,
                  actor: hero,
                  payload: { angle: isThere ? null : angle, seq },
                }
              : { type: MOVEMENT_COMMANDS.moveTo, actor: hero, payload: { ...way, seq } },
          );
        }
        sim.step();
      }
      sim.enqueue({ type: MOVEMENT_COMMANDS.stop, actor: hero, payload: {} });
      sim.step();
      result.stood += 1;
      result.hit += Number(hit);
    }
    return result;
  }

  const dreams = () =>
    Object.values(content.encounters!).filter(({ phases }) =>
      phases.some(({ moves }) =>
        moves.some(({ skills }) => skills.some((id) => content.skills[id]!.ground?.glow)),
      ),
    );

  it('there is one dream so far', () => {
    expect(dreams().map(({ id }) => id)).toEqual(['encounter.dream_hlaska']);
  });

  describe.each(Object.keys(CRUSTS))('crusts: %s', (layout) => {
    it.each<Player>([
      { hands: 'click', roundTrip: 200, reaction: 600 },
      { hands: 'keys', roundTrip: 200, reaction: 600 },
    ])('with $hands nobody is hit who answers', (player) => {
      for (const { id } of dreams()) {
        const { stood, hit, skipped, clods } = stands(id, CRUSTS[layout]!, player);
        expect({ hit, skipped }, `${id} ${layout}`).toEqual({ hit: 0, skipped: 0 });
        expect(stood).toBeGreaterThan(80);
        expect(clods).toBeGreaterThan(0);
      }
    });
  });

  /**
   * A blow in the middle of the long glow, at the moment the rhythm of the dream has for it. He stood on one crust and has hopped to the
   * second one `hopMs` after the first crack; there he stands all over it.
   */
  function blowInGlow(encounterId: string, hopMs: number, player: Player) {
    const { encounter, sim, world, clock, hero, mob, long, blow, ...fight } = fightOf(encounterId);
    const { center } = encounter.arena;
    const { every_s } = encounter.phases.at(-1)!;
    const afterMs = 1000 * (every_s - content.skills[long]!.cast_time_s);
    const [first, second] = [
      { x: center.x - 3.5, z: center.z },
      { x: center.x + 3.5, z: center.z },
    ];
    let struck: { hit: boolean } | undefined;
    sim.bus.on('marks.ended', ({ source, skillId, hit }) => {
      if (source === mob && skillId === blow) struck = { hit: hit.includes(hero) };
    });
    const result = { laid: 0, skipped: 0, hit: 0, burning: 0 };
    let seq = 0;
    for (const m of [0, 1, 2, 2.9]) {
      for (let i = 0; i < 8; i++) {
        const spot = {
          x: second.x + m * Math.sin((i * Math.PI) / 4),
          z: second.z + m * Math.cos((i * Math.PI) / 4),
        };
        fight.lay([first, second]);
        fight.put(first);
        fight.heal();
        fight.announce(long);
        while (!world.query(HazardPatch).length) sim.step();
        const landedMs = clock.nowMs;
        while (clock.nowMs - landedMs < afterMs) {
          if (clock.nowMs - landedMs === hopMs) fight.put(spot);
          sim.step();
        }
        fight.heal();
        fight.announce(blow);
        struck = undefined;
        sim.step();
        if (castingOf(world, mob)?.skillId !== blow) {
          result.skipped += 1;
          continue;
        }
        result.laid += 1;
        const startMs = clock.nowMs;
        const way = nearestWayOut(sim, hero);
        let isSent = false;
        while (struck === undefined) {
          const isHeard = clock.nowMs + TICK_MS >= startMs + player.roundTrip + player.reaction;
          if (way && !isSent && isHeard) {
            isSent = true;
            seq += 1;
            const payload = { x: way.x, z: way.z, seq };
            sim.enqueue({ type: MOVEMENT_COMMANDS.moveTo, actor: hero, payload });
          }
          sim.step();
        }
        result.hit += Number((struck as { hit: boolean }).hit);
        result.burning += Number(burningOn(world, hero) !== null);
      }
    }
    return result;
  }

  it.each([200, 1000, 1500, 2700, 3300])(
    'a blow during the long glow, for whoever hopped %i ms after the first crack: who answers is neither hit nor burns',
    (hopMs) => {
      for (const { id } of dreams()) {
        const seen = blowInGlow(id, hopMs, { hands: 'click', roundTrip: 200, reaction: 600 });
        expect(seen, id).toMatchObject({ hit: 0, burning: 0 });
        // Too early: the second crust is gone when it lands, so it does not come. Else it does, but where it would cover all of his crust.
        if (hopMs < 1500) expect(seen.laid, id).toBe(0);
        else expect(seen.laid, id).toBeGreaterThan(seen.skipped);
      }
    },
  );

  it('it hits whoever stays where he is, off every crust', () => {
    for (const { id } of dreams()) {
      const stays = stands(id, [], { hands: 'click', roundTrip: Infinity, reaction: 0 });
      // The second clod falls beside the first one, now and then over his feet.
      expect(stays.hit / stays.stood).toBeGreaterThan(0.9);
    }
  });
});

describe('„Zbraň ven!“ of Nikdo can be left from everywhere (HN, ADR 0103)', () => {
  const ENCOUNTER = 'encounter.nobody';
  /** The hall on the open top of Hláska: its corners are the worst places of the real armoury. */
  const HALL = { x: 734, z: 590.5, width: 24, depth: 14 };
  const CORNERS: Point2[] = [0, 1].flatMap((i) =>
    [0, 1].map((j) => ({ x: HALL.x + i * HALL.width, z: HALL.z + j * HALL.depth })),
  );

  /** Whoever stands at `spots` when the walls are told to strike, one after another. */
  function speared(spots: readonly Point2[], { hands, reaction, roundTrip }: Player) {
    const encounter = content.encounters![ENCOUNTER]!;
    const { arena, object, phases, zone: zoneId } = encounter;
    const called = phases.findIndex(({ special }) => special?.from);
    const { skill: skillId, from } = phases[called]!.special!;
    const zone = content.zones[zoneId]!;
    const grid = navGridFor(content, zoneId);
    const sim = createTestSimulation({
      modules: GAME_MODULES,
      seed: 1,
      content: { ...content, zones: { ...content.zones, [zoneId]: { ...zone, spawns: [] } } },
    });
    const { world, clock } = sim;
    sim.enqueue({
      type: PRESENCE_COMMANDS.spawn,
      actor: null,
      payload: {
        ...{ characterId: 'hero', name: 'Zkouska', classId: 'class.warden', zoneId },
        position: { ...object.at, heading: 0 },
        progress: { level: 20, xp: 0, sp: 0 },
      },
    });
    sim.step();
    const hero = findPlayerEntity(world, 'hero')!;
    world.remove(hero, HazardShelter);
    const payload = { id: ENCOUNTER, staff: true };
    sim.enqueue({ type: ENCOUNTERS_COMMANDS.start, actor: hero, payload });
    sim.step();
    const mob = encounterStateOf(sim, hero)!.mob;
    const write = (change: Partial<EncounterRun>) =>
      world.add(mob, EncounterRun, { ...world.require(mob, EncounterRun), ...change });
    // In the phase that has them, and nothing else comes.
    write({ phase: called, moveAtMs: Infinity, specialAtMs: Infinity });
    while (encounterStateOf(sim, hero)!.preludeMs !== undefined) sim.step();
    let struck: boolean[] = [];
    sim.bus.on('marks.ended', ({ source, hit, result }) => {
      if (source === mob && result === 'landed') struck.push(hit.includes(hero));
    });
    const isInside = ({ x, z }: Point2) =>
      Math.hypot(x - arena.center.x, z - arena.center.z) <= arena.radius - 0.05;
    const result = { laid: 0, leftOut: 0, hit: 0, inside: 0 };
    let seq = 0;
    for (const spot of spots) {
      sim.enqueue({ type: MOVEMENT_COMMANDS.stop, actor: hero, payload: {} });
      sim.step();
      world.add(hero, Position, { ...spot, heading: 0 });
      const health = world.require(hero, Health);
      world.add(hero, Health, { ...health, hp: health.maxHp });
      struck = [];
      write({ specialAtMs: clock.nowMs });
      const startMs = clock.nowMs;
      sim.step();
      if (hostileMarks(world).length === 0) {
        result.leftOut += 1;
        continue;
      }
      expect(hostileMarks(world)).toHaveLength(from!.length);
      result.laid += 1;
      result.inside += Number(hostileMarks(world).some(({ hits }) => hits(spot.x, spot.z)));
      const way = nearestWayOut(sim, hero, undefined, isInside);
      const isKeys = hands === 'keys' && way !== null && hasLineOfSight(grid, spot, way);
      let sentMs = -Infinity;
      while (struck.length === 0) {
        // The way out of them is no way out of the fight.
        if (!encounterStateOf(sim, hero)) throw new Error(`left from ${spot.x}, ${spot.z}`);
        const heardMs = clock.nowMs + TICK_MS;
        const isFirst = sentMs === -Infinity;
        const isDue = isFirst || (isKeys && heardMs - sentMs >= HEARTBEAT_MS);
        if (way && isDue && heardMs >= startMs + roundTrip + reaction) {
          sentMs = heardMs;
          if (isFirst) seq += 1;
          const turn = Math.atan2(way.x - spot.x, way.z - spot.z) / (2 * Math.PI);
          const angle = Math.round((turn + 1) * 65_536) % 65_536;
          // He lets go of the key half a metre behind the edge.
          const own = world.require(hero, Position);
          const isOut =
            Math.hypot(own.x - spot.x, own.z - spot.z) >
            Math.hypot(way.x - spot.x, way.z - spot.z) + 0.5;
          if (isKeys && isOut) seq += 1;
          sim.enqueue(
            isKeys
              ? {
                  type: MOVEMENT_COMMANDS.steer,
                  actor: hero,
                  payload: { angle: isOut ? null : angle, seq },
                }
              : { type: MOVEMENT_COMMANDS.moveTo, actor: hero, payload: { ...way, seq } },
          );
        }
        sim.step();
      }
      expect(struck, skillId).toHaveLength(from!.length);
      result.hit += Number(struck.includes(true));
    }
    return result;
  }

  /** All over the arena, its very edge and the ropes too. */
  function everywhere(): Point2[] {
    const { arena, drops, zone } = content.encounters![ENCOUNTER]!;
    const { center, radius } = arena;
    const spots: Point2[] = drops!.places.map(({ rope }) => rope);
    for (let i = 0; i < 36; i++) {
      const angle = (i * Math.PI) / 18;
      spots.push({
        x: center.x + (radius - 0.1) * Math.sin(angle),
        z: center.z + (radius - 0.1) * Math.cos(angle),
      });
    }
    for (let dx = -radius; dx <= radius; dx += 2) {
      for (let dz = -radius; dz <= radius; dz += 2) {
        if (Math.hypot(dx, dz) < radius - 0.1) spots.push({ x: center.x + dx, z: center.z + dz });
      }
    }
    const grid = navGridFor(content, zone);
    return spots.filter(({ x, z }) => isWalkable(grid, x, z));
  }

  const ANSWERS = (['click', 'keys'] as const).flatMap((hands) =>
    [0, 100, 200, 300].flatMap((roundTrip) =>
      [400, 600].map((reaction): Player => ({ hands, roundTrip, reaction })),
    ),
  );

  it.each(ANSWERS)(
    'from the corners of the hall, $hands, round trip $roundTrip ms, reaction $reaction ms: nobody is hit',
    (player) => {
      const { hit, inside, laid } = speared(CORNERS, player);
      expect({ hit, inside, laid }).toEqual({ hit: 0, inside: 4, laid: 4 });
    },
  );

  // A key is let go a step too late. Behind the walls of the real hall nobody stands; on the open top that step may lead out of the arena there.
  const isInHall = ({ x, z }: Point2): boolean =>
    x >= HALL.x && x <= HALL.x + HALL.width && z >= HALL.z && z <= HALL.z + HALL.depth;

  it.each(ANSWERS)(
    'from everywhere, $hands, round trip $roundTrip ms, reaction $reaction ms',
    (player) => {
      const spots = everywhere().filter((spot) => player.hands === 'click' || isInHall(spot));
      const { hit, inside, laid, leftOut } = speared(spots, player);
      expect(spots.length).toBeGreaterThan(80);
      expect({ laid, leftOut }, JSON.stringify({ hit, inside })).toEqual({
        laid: spots.length,
        leftOut: 0,
      });
      expect(inside).toBeGreaterThan(laid / 3);
      if (player.roundTrip <= 200) expect(hit).toBe(0);
      else expect(hit / inside).toBeLessThanOrEqual(0.1);
    },
  );

  it('they hit whoever stays', () => {
    const { hit, inside } = speared(everywhere(), {
      ...{ hands: 'click', roundTrip: Infinity, reaction: 0 },
    });
    // The last hand's breadth of a drawn mark is forgiven (`grace_m`).
    expect(hit).toBeGreaterThan(0.9 * inside);
  });
});
