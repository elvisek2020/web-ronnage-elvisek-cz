/**
 * D2 (docs/milestones/D2.md §8): hours of somebody who hunts ordinary creatures on their real ground, with everything between two fights in it: he picks up what falls (on
 * foot), rests when he needs it and looks for the next one. For what somebody beside him is worth; one fight alone says little about that (companion-gate.test.ts).
 */
import type { ClassId, ContentBundle, Mob as MobTemplate, Zone } from '@ronnage/content-schema';
import {
  autoAttackTargetOf,
  castingOf,
  COMBAT_COMMANDS,
  companionOf,
  COMPANIONS_COMMANDS,
  Dead,
  dropsToFetch,
  findPlayerEntity,
  GAME_MODULES,
  Health,
  INVENTORY_COMMANDS,
  isInCombat,
  isMoving,
  isSitting,
  isStrongMob,
  LOCOMOTION_COMMANDS,
  Loot,
  Mana,
  Mob,
  MOVEMENT_COMMANDS,
  navGridFor,
  nearestWalkable,
  Position,
  PRESENCE_COMMANDS,
  QUESTS_COMMANDS,
  REST_COMMANDS,
  SKILLS_COMMANDS,
  SPAWN_COMMANDS,
  VITALS_COMMANDS,
  type EntityId,
  type Point2,
} from '@ronnage/sim';
import { autoCommitInventory, contextOf, createTestSimulation } from '@ronnage/sim/testing';
import { Dodger } from './dodge';
import { buttonsOf, HANDS, nextButton, pressedOf } from './duel';
import { boughtSet, preyOf } from './economy';

const ZONE_ID = 'zone.greenhollow';
/** Everything that lives so near to the middle of the ground is at home (m). */
const GROUND_M = 70;
/** He sits down below these shares and gets up above that one. */
const REST = { hp: 0.6, mp: 0.4, until: 0.95 } as const;
/** A mage begins from where he stands when the next one is so near (m). */
const CASTS_FROM_M = 18;
/** Nobody walks farther than this for something on the ground (m). */
const DROPS_WITHIN_M = 40;

/** Creatures notice somebody from about this far (m). */
const PARKED_AMONG_M = 8;

const metres = (a: Point2, b: Point2): number => Math.hypot(a.x - b.x, a.z - b.z);

export interface Ground {
  mob: MobTemplate;
  at: Point2;
}

/** Up to `most` grounds where many ordinary creatures of about this level live, each of another kind, the fullest first. */
export function groundsOf(content: ContentBundle, level: number, most: number): Ground[] {
  const zone = content.zones[ZONE_ID]!;
  const areas = content.maps[zone.map!]!.areas;
  const prey = new Set(preyOf(content, level).map(({ id }) => id));
  const rows = zone.spawns.flatMap((spawn) => {
    if (!prey.has(spawn.mob) || spawn.phase) return [];
    const mob = content.mobs[spawn.mob]!;
    // The band of a camp is no hunt, and he does not go there.
    if (mob.ai.pack_call?.band !== undefined) return [];
    if ('center' in spawn) return [{ mob, count: spawn.count, at: spawn.center }];
    const area = areas.find(({ name }) => name === spawn.area);
    return area
      ? [
          {
            mob,
            count: spawn.count,
            at: { x: area.x + area.width / 2, z: area.z + area.depth / 2 },
          },
        ]
      : [];
  });
  const found: Ground[] = [];
  for (const { mob, at } of rows.sort((a, b) => b.count - a.count || a.at.x - b.at.x)) {
    if (found.length < most && !found.some((ground) => ground.mob.id === mob.id)) {
      found.push({ mob, at: { x: at.x, z: at.z } });
    }
  }
  return found;
}

export interface HuntOptions {
  content: ContentBundle;
  classId: ClassId;
  level: number;
  ground: Ground;
  seed: number;
  hours: number;
  /** He whistled before he began (the content has to be awake). */
  companion?: boolean;
  /** With a companion: he stands and lets him bring what lies within `bring_m`, instead of going for it as ever. */
  lets?: boolean;
  /**
   * K1: nobody holds the tablet. `stands` = he does nothing at all; `strikes` = he strikes back, as the client does by itself („další útočník“): the ordinary attack at
   * whoever is at him, no skill, no step, no draught. Whoever fell lies there.
   */
  parked?: 'stands' | 'strikes';
}

export interface Hunt {
  killsPerHour: number;
  /** Drops that went into the bag, of all that were his. */
  picked: number;
  brought: number;
  pebbles: number;
  /** K1: what he gave to eat. */
  buns: number;
  loaves: number;
  deaths: number;
  /** Healing draughts he drank. */
  draughts: number;
  /** How long he stood until he fell for the first time (h); the whole time when he never did. */
  stoodH: number;
}

/** The ground alone, with its people as they are, and nobody ever reaches the next level. */
function groundOnly(content: ContentBundle, { at }: Ground): ContentBundle {
  const zone = content.zones[ZONE_ID]!;
  const areas = content.maps[zone.map!]!.areas;
  const isNear = (spawn: Zone['spawns'][number]): boolean => {
    if (isStrongMob(content.mobs[spawn.mob]!) || spawn.phase) return false;
    if ('center' in spawn) return metres(spawn.center, at) <= GROUND_M;
    const area = areas.find(({ name }) => name === spawn.area);
    return (
      area !== undefined &&
      metres({ x: area.x + area.width / 2, z: area.z + area.depth / 2 }, at) <= GROUND_M
    );
  };
  const spawns = zone.spawns.filter(isNear).map(({ rare: _, ...spawn }) => spawn);
  const { balance } = content;
  const { progression } = balance;
  return {
    ...content,
    zones: { ...content.zones, [ZONE_ID]: { ...zone, spawns } },
    balance: {
      ...balance,
      progression: { ...progression, xp_to_next: progression.xp_to_next.map((xp) => xp * 1e4) },
      inventory: { ...balance.inventory, slots: 100 },
    },
  };
}

export function hunt(options: HuntOptions): Hunt {
  const { classId, level, ground, seed, hours, companion = false, lets = false, parked } = options;
  const content = groundOnly(options.content, ground);
  const sim = createTestSimulation({ modules: GAME_MODULES, seed, content });
  autoCommitInventory(sim);
  const { world } = sim;
  const grid = navGridFor(content, ZONE_ID);
  const start = nearestWalkable(grid, ground.at.x, ground.at.z, 12)!;
  const items = boughtSet(content, classId, level).map(({ id, slot }) => ({
    slot: `equip:${slot!}`,
    instanceId: `worn-${slot!}`,
    itemId: id,
    qty: 1,
  }));
  const [draught] = Object.values(content.items)
    .filter(({ use, req_level }) => use?.kind === 'restore_hp' && req_level <= level)
    .sort((a, b) => b.req_level - a.req_level || b.price - a.price);
  items.push({ slot: 'bag:0', instanceId: 'draught', itemId: draught!.id, qty: 999 });
  sim.enqueue({ type: SPAWN_COMMANDS.populate, actor: null, payload: { zoneId: ZONE_ID } });
  sim.enqueue({
    type: PRESENCE_COMMANDS.spawn,
    actor: null,
    payload: {
      ...{ characterId: 'hunter', name: 'Lovec', classId, zoneId: ZONE_ID },
      position: { ...start, heading: 0 },
      progress: { level, xp: 0, sp: 0 },
      inventory: { revision: 1, currency: 0, items },
    },
  });
  sim.step();
  const me = findPlayerEntity(world, 'hunter')!;
  const send = (type: string, payload: unknown): void => sim.enqueue({ type, actor: me, payload });
  send(LOCOMOTION_COMMANDS.setRun, { run: true });
  const done = Object.values(content.companions ?? {}).map(({ quest }) => quest.id);
  const none = { active: [], doneToday: [], unpaid: [] };
  sim.enqueue({
    ...{ type: QUESTS_COMMANDS.restore, actor: null },
    payload: { entity: me, done, ...none },
  });
  sim.step();
  if (parked) {
    // The best place there is to be left at: where most of them are at home so near that they come by themselves.
    const homes = world.query(Mob, Position).map((mob) => world.require(mob, Position));
    const near = (a: Point2) => homes.filter((b) => metres(a, b) <= PARKED_AMONG_M).length;
    const { x, z } = homes.reduce((best, one) => (near(one) > near(best) ? one : best));
    world.add(me, Position, { x, z, heading: 0 });
  }
  let kills = 0;
  let own = 0;
  let picked = 0;
  let brought = 0;
  let pebbles = 0;
  const eaten = { bun: 0, loaf: 0 };
  let deaths = 0;
  let draughts = 0;
  sim.bus.on('spawn.mob_killed', ({ killer }) => void (kills += killer === me ? 1 : 0));
  sim.bus.on('loot.dropped', ({ ownerEntity }) => void (own += ownerEntity === me ? 1 : 0));
  sim.bus.on('loot.picked_up', ({ by }) => void (picked += by === me ? 1 : 0));
  sim.bus.on('companions.brought', () => void (brought += 1));
  sim.bus.on('companions.pebble', () => void (pebbles += 1));
  sim.bus.on('companions.food', ({ kind }) => void (eaten[kind] += 1));
  let fellMs: number | null = null;
  const beganMs = sim.clock.nowMs;
  sim.bus.on('vitals.died', ({ entity }) => {
    if (entity !== me) return;
    deaths += 1;
    fellMs ??= sim.clock.nowMs;
  });

  const buttons = buttonsOf(content, classId, level);
  const dodger = new Dodger(sim, me, 0.8, seed);
  const share = (value: { now: number; max: number }) =>
    value.max > 0 ? value.now / value.max : 1;
  const hp = () => {
    const { hp: now, maxHp: max } = world.require(me, Health);
    return share({ now, max });
  };
  const mp = () => {
    const { mp: now, maxMp: max } = world.require(me, Mana);
    return share({ now, max });
  };
  const at = (entity: EntityId) => world.require(entity, Position);
  const isPrey = (mob: EntityId) => !world.has(mob, Dead);
  let target: EntityId | null = null;
  let resting = false;
  /** Drops he walked to in vain. */
  const givenUp = new Set<EntityId>();
  let walksTo: EntityId | null = null;
  let seq = 0;
  const walk = (to: Point2) => {
    seq += 1;
    send(MOVEMENT_COMMANDS.moveTo, { x: to.x, z: to.z, seq });
  };
  const bringM = content.balance.companions?.bring_m ?? 0;

  let drinkAgainMs = 0;
  const fight = (mob: EntityId, attackers: EntityId[]): void => {
    if (hp() < HANDS[classId]!.drinkBelow && sim.clock.nowMs >= drinkAgainMs) {
      drinkAgainMs = sim.clock.nowMs + 1000 * content.balance.inventory.use_cooldown_s + 200;
      draughts += 1;
      send(INVENTORY_COMMANDS.use, { instanceId: 'draught' });
    }
    if (dodger.act()) return;
    const template = content.mobs[world.require(mob, Mob).templateId]!;
    const foes = attackers.map((one) => metres(at(me), at(one)));
    const button = nextButton({
      sim,
      player: me,
      target: mob,
      mob: template,
      buttons,
      foes,
      reads: true,
    });
    if (button) {
      const targetId = button.on === 'self' ? me : mob;
      send(SKILLS_COMMANDS.use, { skillId: pressedOf(button), targetId });
    } else if (
      autoAttackTargetOf(world, me) !== mob &&
      !castingOf(world, me) &&
      !isMoving(world, me)
    ) {
      send(COMBAT_COMMANDS.attack, { entityId: mob });
    }
  };
  /** The next of the drops that are his. */
  const nextDrop = (withinM: number): EntityId | undefined =>
    world
      .query(Loot, Position)
      .filter((loot) => {
        const { ownerEntity, claimMutationId } = world.require(loot, Loot);
        return (
          ownerEntity === me &&
          claimMutationId === null &&
          !givenUp.has(loot) &&
          metres(at(me), at(loot)) <= withinM
        );
      })
      .sort((a, b) => metres(at(me), at(a)) - metres(at(me), at(b)))[0];

  const play = (): void => {
    if (world.has(me, Dead)) {
      if (parked) return;
      send(VITALS_COMMANDS.respawn, {});
      target = null;
      // Back to his ground: how long that takes belongs to the hour, but nobody walks through the whole zone here.
      return;
    }
    if (companion && companionOf(world, 'hunter')?.mood === 'home' && !isInCombat(sim, me)) {
      send(COMPANIONS_COMMANDS.order, { do: 'whistle' });
    }
    const mobs = world.query(Mob, Position).filter(isPrey);
    const attackers = mobs.filter((mob) => autoAttackTargetOf(world, mob) === me);
    if (target !== null && !(world.exists(target) && isPrey(target))) target = null;
    if (parked) {
      const [first] = attackers.sort((a, b) => metres(at(me), at(a)) - metres(at(me), at(b)));
      if (parked === 'strikes' && first !== undefined && autoAttackTargetOf(world, me) === null) {
        send(COMBAT_COMMANDS.attack, { entityId: first });
      }
      return;
    }
    if (attackers.length > 0) {
      resting = false;
      if (target === null || !attackers.includes(target)) {
        const [first] = attackers.sort((a, b) => metres(at(me), at(a)) - metres(at(me), at(b)));
        // He goes on with the one he began, also while it is still coming.
        target ??= first!;
      }
      return fight(target, attackers);
    }
    if (target !== null) return fight(target, []);
    if (metres(at(me), start) > 2 * GROUND_M) {
      if (!isMoving(world, me)) walk(start);
      return;
    }
    const next = mobs
      .filter((mob) => metres(at(mob), start) <= GROUND_M)
      .sort((a, b) => metres(at(me), at(a)) - metres(at(me), at(b)) || a - b)[0];
    const isLow = hp() < REST.hp || mp() < REST.mp;
    const waits =
      lets &&
      companionOf(world, 'hunter')?.mood === 'with' &&
      dropsToFetch(contextOf(sim), me, bringM).length > 0;
    // What he brings he brings while his friend stands, whatever else that one does.
    const castsOn =
      waits &&
      !isLow &&
      classId === 'class.rune_mage' &&
      next !== undefined &&
      metres(at(me), at(next)) <= CASTS_FROM_M;
    const drop = nextDrop(DROPS_WITHIN_M);
    if (!castsOn && !waits && drop !== undefined && !resting) {
      if (walksTo === drop && !isMoving(world, me)) givenUp.add(drop);
      else if (walksTo !== drop) {
        walksTo = drop;
        walk(at(drop));
      }
      return;
    }
    walksTo = null;
    if (resting || isLow) {
      resting = hp() < REST.until || mp() < REST.until;
      if (isMoving(world, me)) return;
      if (resting !== isSitting(world, me)) send(REST_COMMANDS.sit, { sit: resting });
      return;
    }
    if (waits && !castsOn) return;
    if (next === undefined) return;
    target = next;
    if (metres(at(me), at(next)) > 35) {
      target = null;
      if (!isMoving(world, me)) walk(at(next));
      return;
    }
    fight(next, []);
  };
  const ticks = Math.round(hours * 36_000);
  for (let tick = 0; tick < ticks; tick++) {
    play();
    sim.step();
  }
  return {
    killsPerHour: kills / hours,
    picked: own > 0 ? picked / own : 1,
    brought,
    pebbles,
    buns: eaten.bun,
    loaves: eaten.loaf,
    deaths,
    draughts,
    stoodH: fellMs === null ? hours : (fellMs - beganMs) / 3_600_000,
  };
}
