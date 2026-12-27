/**
 * M4.13 hunting check (docs/milestones/M4.13.md §2.7, ADR 0046): the real content (`checkContent`
 * on `content/`) through the real GAME_MODULES, one player against one mob at a real spawn of that
 * mob. Every fight that a standing player started must end: the mob never heals while it is being
 * fought, takes fright at most once and comes back, and the player's auto-attack is never lost. The
 * kite tests at the end prove the one anti-abuse rule: ordinary mobs keep their wounds, strong mobs
 * (`rank: rare`, `ai.leash_reset`) give up at `leash_range` and heal. Mob ids are read from the
 * content; only the named examples of the spec are fixed here.
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import type { ClassId, ContentBundle, Mob as MobTemplate, Zone } from '@ronnage/content-schema';
import {
  applyDamage,
  AutoAttack,
  Brain,
  Casting,
  COMBAT_COMMANDS,
  Dead,
  findPlayerEntity,
  GAME_MODULES,
  hasLineOfSight,
  healFull,
  Health,
  Mob,
  navGridFor,
  nearestWalkable,
  Position,
  PRESENCE_COMMANDS,
  SkillApproach,
  SKILLS_COMMANDS,
  SPAWN_COMMANDS,
  type AttackPayload,
  type EntityId,
  type Point2,
  type PopulatePayload,
  type Simulation,
  type SpawnPayload,
} from '@ronnage/sim';
import { contextOf, createTestSimulation } from '@ronnage/sim/testing';
import { beforeAll, describe, expect, it } from 'vitest';
import { GEAR_TIERS, tierSet } from './economy';

const CONTENT_DIR = resolve(import.meta.dirname, '../../../content');
const MAGE = 'class.rune_mage';
const WARDEN = 'class.warden';
/** Attack skills of the "simple skills" player, tried in this order whenever nothing is cast. */
const SIMPLE_SKILLS: Readonly<Record<string, readonly string[]>> = {
  [MAGE]: ['skill.frost_rune', 'skill.spark_rune'],
  [WARDEN]: ['skill.heavy_blow'],
};
/** Spec §2.7: a fight of the level-4 mage lasts at most this long. */
const FIGHT_LIMIT_S = 60;
/** The wide duel matrix also has mobs two levels above a player in starter gear. */
const MATRIX_LIMIT_S = 180;
/** Spec §2.7: from the start of a scare the mob is dead or back in reach within this time. */
const SCARE_LIMIT_S = 6;
const PLACEMENT_DIRECTIONS = 32;

let content: ContentBundle;
let zone: Zone;

beforeAll(async () => {
  const result = await checkContent(CONTENT_DIR);
  if (!result.ok) throw new Error(`content invalid: ${JSON.stringify(result.issues.slice(0, 5))}`);
  content = result.bundle;
  const spawning = Object.values(content.zones).find((z) => z.map && z.spawns.length > 0);
  if (!spawning) throw new Error('no zone with a map and mobs');
  zone = spawning;
});

const mobById = (id: string): MobTemplate => {
  const mob = content.mobs[id];
  if (!mob) throw new Error(`unknown mob ${id}`);
  return mob;
};
const isStrong = (mob: MobTemplate): boolean => mob.rank === 'rare' || mob.ai.leash_reset === true;

/** Centres of the real spawns of a mob (event mobs have none: every spawn of the zone then). */
function spawnCentres(mobId: string): Point2[] {
  const map = content.maps[zone.map as string];
  const own = zone.spawns.filter((s) => s.mob === mobId || s.rare?.mob === mobId);
  return (own.length > 0 ? own : zone.spawns).flatMap((s) => {
    if (s.rare?.mob === mobId && s.rare.lair) return [s.rare.lair.center];
    if ('center' in s) return [{ x: s.center.x, z: s.center.z }];
    const area = map?.areas.find((a) => a.name === s.area);
    return area ? [{ x: area.x + area.width / 2, z: area.z + area.depth / 2 }] : [];
  });
}

interface Arena {
  /** The real content with this one mob as the only spawn. */
  content: ContentBundle;
  mobPoint: Point2;
  playerPoint: Point2;
}
const arenas = new Map<string, Arena>();

/**
 * The first real spawn of `mob` (from number `skip` on) with a clear, walkable place for a player
 * `distance` m away.
 */
function arenaOf(mob: MobTemplate, distance: number, skip = 0): Arena {
  const key = `${mob.id}@${distance}#${skip}`;
  const cached = arenas.get(key);
  if (cached) return cached;
  const grid = navGridFor(content, zone.id);
  for (const centre of spawnCentres(mob.id).slice(skip)) {
    const mobPoint = nearestWalkable(grid, centre.x, centre.z, 8);
    if (!mobPoint) continue;
    for (let i = 0; i < PLACEMENT_DIRECTIONS; i++) {
      const angle = (2 * Math.PI * i) / PLACEMENT_DIRECTIONS;
      const x = mobPoint.x + distance * Math.sin(angle);
      const z = mobPoint.z + distance * Math.cos(angle);
      const p = nearestWalkable(grid, x, z, 0);
      if (!p || !hasLineOfSight(grid, mobPoint, p)) continue;
      const solo: Zone = {
        ...zone,
        spawns: [{ mob: mob.id, count: 1, center: mobPoint, radius: 0 }],
      };
      const arena: Arena = {
        content: { ...content, zones: { ...content.zones, [zone.id]: solo } },
        mobPoint,
        playerPoint: { x, z },
      };
      arenas.set(key, arena);
      return arena;
    }
  }
  throw new Error(`no place for a player ${distance} m from ${mob.id}`);
}

type TierName = (typeof GEAR_TIERS)[number]['name'];
/** A whole set of one tier for a class. */
const tierIds = (name: TierName, classId: string): string[] =>
  tierSet(
    content,
    GEAR_TIERS.find((tier) => tier.name === name)!,
    classId as ClassId,
  ).map((item) => item.id);

/** The starter kit of the class, or a whole set of `tier`: worn pieces on the paper doll, the rest in the bag. */
function inventoryOf(classId: string, tier?: TierName): NonNullable<SpawnPayload['inventory']> {
  const cls = content.classes[classId];
  let bag = 0;
  const items = [...(tier ? tierIds(tier, classId) : (cls?.starting_items ?? []))].map(
    (itemId, i) => {
      const slot = content.items[itemId]?.slot;
      return {
        slot: slot ? `equip:${slot}` : `bag:${bag++}`,
        instanceId: `i-${i}`,
        itemId,
        qty: 1,
      };
    },
  );
  return { revision: 1, currency: 0, items };
}

interface HuntOptions {
  classId: string;
  level: number;
  mob: MobTemplate;
  seed: number;
  /** Auto-attack only (false) or also the `SIMPLE_SKILLS` of the class. */
  skills: boolean;
  /** Metres between the player and the mob at the start (default: the auto-attack stand-off). */
  distance?: number;
  limitS?: number;
  /** Wears a whole set of this tier instead of the starter kit. */
  tier?: TierName;
  /** Which of the real spawns of the mob (0 = the first). */
  spawn?: number;
}

interface Started {
  sim: Simulation;
  player: EntityId;
  mob: EntityId;
}

function start(options: HuntOptions): Started {
  const cls = content.classes[options.classId];
  if (!cls) throw new Error(`unknown class ${options.classId}`);
  const distance =
    options.distance ?? cls.combat.attack_range - content.balance.combat.approach_margin_m;
  const arena = arenaOf(options.mob, distance, options.spawn);
  const sim = createTestSimulation({
    modules: GAME_MODULES,
    seed: options.seed,
    content: arena.content,
  });
  sim.enqueue({
    type: SPAWN_COMMANDS.populate,
    actor: null,
    payload: { zoneId: zone.id } satisfies PopulatePayload,
  });
  sim.enqueue({
    type: PRESENCE_COMMANDS.spawn,
    actor: null,
    payload: {
      characterId: 'hunter',
      name: 'Lovec',
      classId: options.classId,
      zoneId: zone.id,
      position: { ...arena.playerPoint, heading: 0 },
      progress: { level: options.level, xp: 0, sp: 0 },
      inventory: inventoryOf(options.classId, options.tier),
    } satisfies SpawnPayload,
  });
  for (const c of sim.step().commands) expect(c.result, c.command.type).toEqual({ ok: true });
  const player = findPlayerEntity(sim.world, 'hunter');
  const [mob] = sim.world.query(Mob);
  if (player === undefined || mob === undefined) throw new Error('spawn failed');
  return { sim, player, mob };
}

const attack = (sim: Simulation, player: EntityId, mob: EntityId): void => {
  sim.enqueue({
    type: COMBAT_COMMANDS.attack,
    actor: player,
    payload: { entityId: mob } satisfies AttackPayload,
  });
};

const gap = (sim: Simulation, a: EntityId, b: EntityId): number => {
  const p = sim.world.require(a, Position);
  const q = sim.world.require(b, Position);
  return Math.hypot(p.x - q.x, p.z - q.z);
};

interface HuntResult {
  outcome: 'killed' | 'died' | 'timeout';
  seconds: number;
  /** Player HP share at the end. */
  hpLeft: number;
  /** Times the wounded mob was back at full health. */
  fullHeals: number;
  /** Ticks on which the mob's HP rose although it was hit within `out_of_combat_s`. */
  hpRises: number;
  scares: number;
  /** Longest time from the start of a scare until the mob was dead or back in its reach (s). */
  scareS: number;
  /** Ticks after the first hit without the player's auto-attack (a cast or a walk to a skill pauses it on purpose). */
  attackLost: number;
}

/**
 * One fight: the player starts it once (attack, or the first skill when it is out of auto-attack
 * range) and then never gives another movement or attack order, it only repeats its skills.
 */
function hunt(options: HuntOptions): HuntResult {
  const { sim, player, mob } = start(options);
  const { world } = sim;
  const reach = options.mob.stats.attack_range + content.balance.combat.range_tolerance_m;
  const quietMs = content.balance.regen.out_of_combat_s * 1000;
  const skills = options.skills ? (SIMPLE_SKILLS[options.classId] ?? []) : [];
  const pull = options.distance !== undefined;
  const maxTicks = ((options.limitS ?? FIGHT_LIMIT_S) * 1000) / sim.tickMs;
  const startMs = sim.clock.nowMs;

  let ordered = !pull;
  if (ordered) attack(sim, player, mob);
  let hitAtMs = Number.NEGATIVE_INFINITY;
  let hp = world.require(mob, Health).hp;
  let state = world.require(mob, Brain).state;
  let scaredAtMs: number | null = null;
  const result: HuntResult = {
    outcome: 'timeout',
    seconds: 0,
    hpLeft: 1,
    fullHeals: 0,
    hpRises: 0,
    scares: 0,
    scareS: 0,
    attackLost: 0,
  };

  for (let tick = 0; tick < maxTicks; tick++) {
    if (!world.has(player, Casting)) {
      for (const skillId of skills) {
        sim.enqueue({
          type: SKILLS_COMMANDS.use,
          actor: player,
          payload: { skillId, targetId: mob },
        });
      }
    }
    const report = sim.step();
    const now = sim.clock.nowMs;
    result.seconds = (now - startMs) / 1000;
    for (const e of report.events) {
      if (e.type === 'vitals.damaged' && e.payload.entity === mob) hitAtMs = now;
    }
    if (!ordered && Number.isFinite(hitAtMs)) {
      // The pull landed: now the player also swings, like a click on the selected mob.
      ordered = true;
      attack(sim, player, mob);
    }
    const dead = !world.exists(mob) || world.has(mob, Dead);
    const back = dead || gap(sim, player, mob) <= reach;
    if (scaredAtMs !== null) {
      result.scareS = Math.max(result.scareS, (now - scaredAtMs) / 1000);
      if (back) scaredAtMs = null;
    }
    if (dead) {
      result.outcome = 'killed';
      break;
    }
    const health = world.require(mob, Health);
    if (health.hp > hp) {
      if (now - hitAtMs < quietMs) result.hpRises += 1;
      if (health.hp === health.maxHp) result.fullHeals += 1;
    }
    hp = health.hp;
    const brain = world.require(mob, Brain).state;
    if (brain === 'fleeing' && state !== 'fleeing') {
      result.scares += 1;
      scaredAtMs = now;
    }
    state = brain;
    if (world.has(player, Dead)) {
      result.outcome = 'died';
      break;
    }
    if (hitAtMs < now && Number.isFinite(hitAtMs) && ordered) {
      // M4.16: walking into the range of a skill pauses it like a cast, both give it back.
      const paused = world.has(player, Casting) || world.has(player, SkillApproach);
      if (!world.has(player, AutoAttack) && !paused) result.attackLost += 1;
    }
  }
  const own = world.require(player, Health);
  result.hpLeft = own.hp / own.maxHp;
  return result;
}

const seeds = (count: number): number[] => Array.from({ length: count }, (_, i) => i + 1);
const label = (o: HuntOptions): string =>
  `${o.classId.slice(6)} L${o.level} vs ${o.mob.id.slice(4)} L${o.mob.level}${o.skills ? ' +skills' : ''}`;

/** The rules every started fight obeys, whoever wins it. */
function brokenRules(r: HuntResult): string[] {
  const broken: string[] = [];
  if (r.outcome === 'timeout') broken.push(`not finished in ${r.seconds} s`);
  if (r.fullHeals > 0) broken.push(`${r.fullHeals}x back at full health`);
  if (r.hpRises > 0) broken.push(`HP rose ${r.hpRises}x within the quiet time`);
  if (r.scares > 1) broken.push(`${r.scares} scares`);
  if (r.scareS > SCARE_LIMIT_S) broken.push(`scare of ${r.scareS} s`);
  if (r.attackLost > 0) broken.push(`auto-attack missing for ${r.attackLost} ticks`);
  return broken;
}

/** Runs the fights and returns every broken rule with its fight. */
function failuresOf(fights: readonly HuntOptions[]): string[] {
  return fights.flatMap((o) => {
    const broken = brokenRules(hunt(o));
    return broken.length > 0 ? [`${label(o)} seed ${o.seed}: ${broken.join(', ')}`] : [];
  });
}

/** Both classes at levels 1–8 against every normal-rank mob within ±2 levels. */
const LEVELS = [1, 2, 3, 4, 5, 6, 7, 8];
const normalMobs = (level: number): MobTemplate[] =>
  Object.values(content.mobs).filter((m) => m.rank === 'normal' && Math.abs(m.level - level) <= 2);

describe('hunting: a started fight always ends (M4.13 F6)', () => {
  it.each([
    { classId: MAGE, skills: false },
    { classId: MAGE, skills: true },
    { classId: WARDEN, skills: false },
    { classId: WARDEN, skills: true },
  ])(
    '$classId (skills: $skills), levels 1–8, every normal mob within ±2 levels: no healing, one scare, attack kept',
    ({ classId, skills }) => {
      const fights = LEVELS.flatMap((level) =>
        normalMobs(level).flatMap((mob) =>
          seeds(4).map((seed) => ({ classId, level, mob, seed, skills, limitS: MATRIX_LIMIT_S })),
        ),
      );
      expect(new Set(fights.map((f) => f.mob.id)).size).toBeGreaterThanOrEqual(15);
      expect(failuresOf(fights)).toEqual([]);
    },
    180_000,
  );

  it('a mage who opens with a rune from 17.5 m keeps the fight as well', () => {
    const fights = LEVELS.flatMap((level) =>
      normalMobs(level).flatMap((mob) =>
        seeds(4).map((seed) => ({
          classId: MAGE,
          level,
          mob,
          seed,
          skills: true,
          distance: 17.5,
          limitS: MATRIX_LIMIT_S,
        })),
      ),
    );
    expect(failuresOf(fights)).toEqual([]);
  });

  it('with the simple skills both classes up to level 6 kill every ordinary mob of at most their level', () => {
    const lost: string[] = [];
    for (const classId of [MAGE, WARDEN]) {
      for (const level of LEVELS.filter((l) => l <= 6)) {
        for (const mob of normalMobs(level).filter((m) => m.level <= level && !isStrong(m))) {
          for (const seed of seeds(6)) {
            const o = { classId, level, mob, seed, skills: true };
            const r = hunt(o);
            if (r.outcome !== 'killed') lost.push(`${label(o)} seed ${seed}: ${r.outcome}`);
          }
        }
      }
    }
    expect(lost).toEqual([]);
  });

  it('a standing level-4 character kills every timid mob up to level 4 in 50 of 50 fights', () => {
    const timid = Object.values(content.mobs).filter((m) => m.ai.flee && m.level <= 4);
    expect(timid.map((m) => m.id)).toContain('mob.field_longear');
    const failures: string[] = [];
    let scares = 0;
    for (const mob of timid) {
      for (const [classId, skills] of [
        [MAGE, false],
        [MAGE, true],
        [WARDEN, false],
      ] as const) {
        for (const seed of seeds(50)) {
          const o = { classId, level: 4, mob, seed, skills };
          const r = hunt(o);
          scares += r.scares;
          const broken = brokenRules(r);
          if (r.outcome === 'died') broken.push('player died');
          if (broken.length > 0) failures.push(`${label(o)} seed ${seed}: ${broken.join(', ')}`);
        }
      }
    }
    expect(failures).toEqual([]);
    // The rules were really exercised: mobs did take fright.
    expect(scares).toBeGreaterThan(20);
  });

  it('the stronger timid mobs never heal in a fight with a level-4 character', () => {
    const fights = ['mob.glade_doe', 'mob.russet_fox', 'mob.heath_vole'].flatMap((id) =>
      ([MAGE, WARDEN] as const).flatMap((classId) =>
        [false, true].flatMap((skills) =>
          seeds(50).map((seed) => ({ classId, level: 4, mob: mobById(id), seed, skills })),
        ),
      ),
    );
    expect(failuresOf(fights)).toEqual([]);
  });

  it('is deterministic: the same seed gives the same fight', () => {
    const o = { classId: MAGE, level: 4, mob: mobById('mob.glade_doe'), seed: 7, skills: true };
    expect(hunt(o)).toEqual(hunt(o));
  });
});

describe('hunting on the coast (M6.3 §8)', () => {
  /** Spawns of harbor_vale: area names or circles beyond the old southern rim. */
  const coastMobs = (): MobTemplate[] => {
    const ids = zone.spawns
      .filter((s) =>
        'center' in s
          ? s.center.z >= 1024 && s.center.z < 1536 && s.center.x > 326 && s.center.x < 750
          : s.area.startsWith('harbor_vale_'),
      )
      .flatMap((s) => (s.rare ? [s.mob, s.rare.mob] : [s.mob]));
    return [...new Set(ids)].map(mobById);
  };

  it('both classes in shop gear win their quest fights at every place where the animals live', () => {
    const mobs = coastMobs().filter((mob) => !isStrong(mob));
    expect(mobs.map((mob) => mob.id).sort()).toEqual([
      'mob.grain_vole',
      'mob.orchard_wasp',
      'mob.stray_bull',
      'mob.vale_boar',
      'mob.vale_doe',
    ]);
    const broken: string[] = [];
    const table: string[] = [];
    for (const mob of mobs) {
      for (const classId of [MAGE, WARDEN]) {
        for (let spawn = 0; spawn < spawnCentres(mob.id).length; spawn++) {
          // The warden at the level of the animal; the mage at the top of the region (12–14), opening from
          // afar. Neither drinks nor steps back, so a real player has it easier.
          const own = classId === MAGE ? { level: 14, distance: 17.5 } : { level: mob.level };
          const tier = own.level >= 14 ? ('highland' as const) : ('lakeside' as const);
          const fights = seeds(10).map((seed) => ({
            classId,
            mob,
            seed,
            skills: true,
            tier,
            spawn,
            ...own,
          }));
          const results = fights.map(hunt);
          const won = results.filter((r) => r.outcome === 'killed').length;
          table.push(`${classId} ${mob.id} place ${spawn}: ${won}/${fights.length}`);
          if (won < fights.length * 0.7) broken.push(table.at(-1)!);
          results.forEach((r, i) => {
            const rules = brokenRules(r);
            if (rules.length > 0)
              broken.push(`${label(fights[i]!)} seed ${i + 1}: ${rules.join(', ')}`);
          });
        }
      }
    }
    expect(broken, table.join('; ')).toEqual([]);
  });

  it('the rare golden bull is a real fight, but one a warden of its level can win alone', () => {
    const mob = mobById('mob.goldhorn_bull');
    expect(coastMobs()).toContain(mob);
    const won = seeds(12)
      .map((seed) =>
        hunt({ classId: WARDEN, level: 15, mob, seed, skills: true, tier: 'highland' }),
      )
      .filter((r) => r.outcome === 'killed');
    expect(won.length).toBeGreaterThanOrEqual(6);
    expect(Math.min(...won.map((r) => r.seconds))).toBeGreaterThan(10);
  });
});

describe('hunting: kiting (the anti-abuse rule, M4.13 §2.4)', () => {
  /** Longest leash of the content × max_leash_factor and some room for the player. */
  const FIELD_M = 78;
  let field: { from: Point2; dir: Point2 };

  beforeAll(() => {
    const grid = navGridFor(content, zone.id);
    for (const spawn of zone.spawns) {
      for (const centre of spawnCentres(spawn.mob)) {
        const from = nearestWalkable(grid, centre.x, centre.z, 8);
        if (!from) continue;
        for (let i = 0; i < PLACEMENT_DIRECTIONS; i++) {
          const angle = (2 * Math.PI * i) / PLACEMENT_DIRECTIONS;
          const dir = { x: Math.sin(angle), z: Math.cos(angle) };
          const to = { x: from.x + FIELD_M * dir.x, z: from.z + FIELD_M * dir.z };
          if (!nearestWalkable(grid, to.x, to.z, 0) || !hasLineOfSight(grid, from, to)) continue;
          field = { from, dir };
          return;
        }
      }
    }
    throw new Error(`no straight walk of ${FIELD_M} m in ${zone.id}`);
  });

  interface Kite extends Started {
    ctx: ReturnType<typeof contextOf>;
    fromHome: () => number;
    state: () => string;
    hp: () => Health;
    /** One tick; the hunter stays 6–8 m ahead of the mob on the straight line and is never hurt. */
    step: () => void;
  }

  function kite(mobTemplate: MobTemplate): Kite {
    // T2: the leash and what it heals are tested here, not the skill with which Pan domácí mends himself on the way.
    const skills = mobTemplate.skills.filter(
      (id) => !content.skills[id]!.effects.some(({ kind }) => kind === 'heal'),
    );
    const solo: Zone = {
      ...zone,
      spawns: [{ mob: mobTemplate.id, count: 1, center: field.from, radius: 0 }],
    };
    const sim = createTestSimulation({
      modules: GAME_MODULES,
      seed: 5,
      content: {
        ...content,
        mobs: { ...content.mobs, [mobTemplate.id]: { ...mobTemplate, skills } },
        zones: { ...content.zones, [zone.id]: solo },
      },
    });
    sim.enqueue({ type: SPAWN_COMMANDS.populate, actor: null, payload: { zoneId: zone.id } });
    const at = (m: number) => ({
      x: field.from.x + m * field.dir.x,
      z: field.from.z + m * field.dir.z,
      heading: 0,
    });
    sim.enqueue({
      type: PRESENCE_COMMANDS.spawn,
      actor: null,
      payload: {
        characterId: 'hunter',
        name: 'Lovec',
        classId: WARDEN,
        zoneId: zone.id,
        position: at(6),
        // The cap: three levels below the mob it would give the fight up for another reason (`chase.evade_level_gap`).
        progress: { level: content.balance.xp_curve.max_level, xp: 0, sp: 0 },
      } satisfies SpawnPayload,
    });
    sim.step();
    const player = findPlayerEntity(sim.world, 'hunter') as EntityId;
    const [mob] = sim.world.query(Mob);
    if (mob === undefined) throw new Error('spawn failed');
    const ctx = contextOf(sim);
    const home = sim.world.require(mob, Brain);
    const fromHome = () => {
      const p = sim.world.require(mob, Position);
      return Math.hypot(p.x - home.homeX, p.z - home.homeZ);
    };
    // R2.2: whoever strikes from afar follows only when the hunter is out of its reach.
    const lead = Math.max(7, mobTemplate.stats.attack_range + 2);
    let ahead = lead - 1;
    return {
      sim,
      player,
      mob,
      ctx,
      fromHome,
      state: () => sim.world.require(mob, Brain).state,
      hp: () => sim.world.require(mob, Health),
      step: () => {
        // Placed, not walked: the leash is what is tested here, not the player's speed.
        ahead = Math.min(FIELD_M, Math.max(ahead, fromHome() + lead));
        sim.world.add(player, Position, at(ahead));
        healFull(ctx, player);
        sim.step();
      },
    };
  }

  /** Hits the mob for 1 % every 2 s until it gives up; returns how far it came and its HP then. */
  function kiteUntilItGivesUp(k: Kite): { farthest: number; hpBefore: number } {
    const hit = Math.max(1, Math.floor(k.hp().maxHp / 100));
    applyDamage(k.ctx, k.mob, Math.ceil(k.hp().maxHp * 0.1), k.player);
    let farthest = 0;
    for (let tick = 1; tick <= 900; tick++) {
      if (tick % 20 === 0) applyDamage(k.ctx, k.mob, hit, k.player);
      const hpBefore = k.hp().hp;
      k.step();
      farthest = Math.max(farthest, k.fromHome());
      if (k.state() === 'returning') return { farthest, hpBefore };
      expect(k.hp().hp, 'HP in the chase').toBeLessThanOrEqual(hpBefore);
    }
    throw new Error(`never gave up, ${k.fromHome()} m from home`);
  }

  it('every ordinary mob follows past leash_range, then walks home wounded and can be re-engaged', () => {
    const factor = content.balance.ai.chase.max_leash_factor;
    for (const mob of Object.values(content.mobs).filter((m) => !isStrong(m))) {
      const k = kite(mob);
      const leash = mob.ai.leash_range;
      const { farthest, hpBefore } = kiteUntilItGivesUp(k);
      expect(farthest, mob.id).toBeGreaterThan(leash * factor);
      expect(farthest, mob.id).toBeLessThan(leash * factor + mob.stats.move_speed);
      expect(k.hp().hp, mob.id).toBe(hpBefore);
      expect(k.hp().hp, mob.id).toBeLessThan(k.hp().maxHp);
      for (let i = 0; i < 400 && k.fromHome() > leash; i++) k.step();
      expect(k.state(), mob.id).toBe('returning');
      applyDamage(k.ctx, k.mob, 1, k.player);
      expect(k.state(), mob.id).toBe('engaged');
    }
  });

  it('every strong mob gives up at leash_range, heals to full and cannot be pulled back', () => {
    // T2: what stands (`encounter.stands`) neither chases nor walks home; its fight ends with the arena.
    const stands = new Set<string>(
      Object.values(content.encounters ?? {}).flatMap((one) => (one.stands ? [one.mob] : [])),
    );
    const strong = Object.values(content.mobs).filter(
      (mob) => isStrong(mob) && !stands.has(mob.id),
    );
    expect(strong.map((m) => m.id)).toEqual(
      expect.arrayContaining(['mob.ash_foreman', 'mob.ashen_whelp', 'mob.ancient_stoneshell']),
    );
    for (const mob of strong) {
      const k = kite(mob);
      const { farthest } = kiteUntilItGivesUp(k);
      expect(farthest, mob.id).toBeGreaterThan(mob.ai.leash_range);
      expect(farthest, mob.id).toBeLessThan(mob.ai.leash_range + mob.stats.move_speed);
      expect(k.hp().hp, mob.id).toBe(k.hp().maxHp);
      while (k.fromHome() > mob.ai.leash_range / 2) k.step();
      applyDamage(k.ctx, k.mob, 5, k.player);
      expect(k.state(), mob.id).toBe('returning');
      for (let i = 0; i < 400 && k.state() === 'returning'; i++) k.step();
      expect(k.hp().hp, mob.id).toBe(k.hp().maxHp);
    }
  });

  /** Spots of the real map from where a mob is in bow range but more than 60 m away on foot. */
  it.each([
    // M4.17 opened the old spots: across the Bystřina and across the Mlžná.
    ['mob.ridge_wolf', { x: 860.25, z: 461.25 }, { x: 860.25, z: 471.25 }],
    ['mob.granite_shell', { x: 860.25, z: 461.25 }, { x: 860.25, z: 471.25 }],
    ['mob.dusk_wolf', { x: 260.25, z: 640.25 }, { x: 264.75, z: 649.25 }],
    ['mob.grove_weaver', { x: 260.25, z: 640.25 }, { x: 264.75, z: 649.25 }],
  ])('a level-4 mage cannot shoot a much stronger %s from a safe spot', (id, from, home) => {
    const template = mobById(id);
    expect(template.level - 4).toBeGreaterThanOrEqual(content.balance.ai.chase.evade_level_gap);
    const solo: Zone = {
      ...zone,
      spawns: [{ mob: template.id, count: 1, center: home, radius: 0 }],
    };
    const sim = createTestSimulation({
      modules: GAME_MODULES,
      seed: 3,
      content: { ...content, zones: { ...content.zones, [zone.id]: solo } },
    });
    sim.enqueue({ type: SPAWN_COMMANDS.populate, actor: null, payload: { zoneId: zone.id } });
    sim.enqueue({
      type: PRESENCE_COMMANDS.spawn,
      actor: null,
      payload: {
        characterId: 'hunter',
        name: 'Lovec',
        classId: MAGE,
        zoneId: zone.id,
        position: { ...from, heading: 0 },
        progress: { level: 4, xp: 0, sp: 0 },
        inventory: inventoryOf(MAGE),
      } satisfies SpawnPayload,
    });
    sim.step();
    const player = findPlayerEntity(sim.world, 'hunter') as EntityId;
    const [mob] = sim.world.query(Mob);
    if (mob === undefined) throw new Error('spawn failed');
    let hits = 0;
    let lowest = 1;
    for (let tick = 0; tick < 3000; tick++) {
      if (!sim.world.has(player, AutoAttack) && gap(sim, player, mob) <= 10.5) {
        attack(sim, player, mob);
      }
      const { events } = sim.step();
      hits += events.filter((e) => e.type === 'vitals.damaged' && e.payload.entity === mob).length;
      expect(sim.world.exists(mob) && !sim.world.has(mob, Dead), `alive at ${tick}`).toBe(true);
      const { hp, maxHp } = sim.world.require(mob, Health);
      lowest = Math.min(lowest, hp / maxHp);
    }
    expect(hits).toBeGreaterThan(20);
    expect(lowest).toBeGreaterThan(0.5);
  });

  it('the content flags its strong mobs: invasion mobs and elites, none of them timid', () => {
    const invaders = Object.values(content.events?.invasions ?? {}).flatMap((invasion) =>
      invasion.waves.flatMap((wave) => wave.mobs.map((m) => m.mob)),
    );
    expect(invaders.length).toBeGreaterThan(0);
    for (const id of ['mob.ash_foreman', 'mob.ancient_stoneshell', ...invaders]) {
      expect(isStrong(mobById(id)), id).toBe(true);
    }
    const timidStrong = Object.values(content.mobs).filter((m) => isStrong(m) && m.ai.flee);
    expect(timidStrong.map((m) => m.id)).toEqual([]);
  });
});
