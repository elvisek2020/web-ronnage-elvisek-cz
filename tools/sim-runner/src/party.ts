/**
 * M6.4 (docs/milestones/M6.4.md §13): one fight of one or more careful players against one mob at a real place of that mob,
 * in the real simulation. Real content and GAME_MODULES; the other mobs of the place are left out (they are killed or pulled
 * away first). Nobody steps back or runs: a person who does has it easier; with `dodge` they leave marks on the ground.
 * T2 (docs/milestones/T2.md §8): members of different levels and gear, and a mage who walks away from a slow creature (`stepsBack`).
 */
import type {
  ClassId,
  ContentBundle,
  Item,
  Mob as MobTemplate,
  Zone,
} from '@ronnage/content-schema';
import type { AnswerNow } from '@ronnage/shared';
import {
  BRANCHES_COMMANDS,
  type BranchLendPayload,
  castingOf,
  COMBAT_COMMANDS,
  createRng,
  Dead,
  findPlayerEntity,
  GAME_MODULES,
  hasLineOfSight,
  HazardShelter,
  Health,
  INVENTORY_COMMANDS,
  isMoving,
  isWalkable,
  Mob,
  MOVEMENT_COMMANDS,
  navGridFor,
  nearestWalkable,
  Position,
  PRESENCE_COMMANDS,
  SKILLS_COMMANDS,
  SPAWN_COMMANDS,
  type EntityId,
  type Point2,
} from '@ronnage/sim';
import { autoCommitInventory, createTestSimulation } from '@ronnage/sim/testing';
import { holdsMark } from './answers-hands';
import { Dodger, hostileMarks } from './dodge';
import { buttonsOf, HANDS, nextButton, pressedOf } from './duel';
import { GEAR_TIERS, tierSet, type GearTier } from './economy';
import { whistleFor } from './whistle';

export const WARDEN = 'class.warden';
export const MAGE = 'class.rune_mage';
const DRAUGHT = 'item.grand_healing_draught';
const FIGHT_LIMIT_S = 240;
/** Directions tried for a clear spot around the mob. */
const DIRECTIONS = 32;
/** A mage who steps back: nearer than this he walks away, about so far, never farther than this from the place of the mob (m). */
const TOO_NEAR_M = 4.5;
const RETREATS_M = [9, 6.5] as const;
const HOME_M = 16;
/** Whoever did not notice him coming looks again after this long; a walk away lasts at most that long (ms). */
const LOOKS_AGAIN_MS = 3000;
const WALK_MS = 2500;

export interface PartyFight {
  content: ContentBundle;
  zoneId: string;
  mob: MobTemplate;
  party: readonly string[];
  level: number;
  /** Worn set by name (`GEAR_TIERS`). */
  gear: GearTier['name'];
  seed: number;
  /** Which of the real places of the mob (0 = the first). */
  place?: number;
  /** Grand healing draughts of everybody. */
  draughts?: number;
  /** R2.1: the share of marks everybody leaves (`Dodger`); absent = they stand still. */
  dodge?: number;
  /** T2: level and worn pieces of each member instead of `level` and `gear`; P6: and a lent answer. */
  members?: readonly { level: number; wear: readonly Item[]; answer?: AnswerNow | undefined }[];
  /** T2: whoever fights from afar walks away when the mob comes near, as often as he leaves a mark; a mace goes back to work after a walk. */
  stepsBack?: boolean;
  /** T2: they press the dear buttons (`Button.dear`) against a named creature too: right where the fight is shorter than the mana. */
  pressesAll?: boolean;
  /** K1: the first one has whistled for the companion before the creature is there. */
  companion?: boolean;
  /** Longest fight (s), absent = 240. */
  limitS?: number;
}

export interface PartyResult {
  won: boolean;
  seconds: number;
  /** Members alive at the end. */
  alive: number;
  /** Who of them, in the order of `party`. */
  standing: boolean[];
  /** Mean health of the living (0 when nobody is). */
  hpLeft: number;
  /** Health all blows took from the party. */
  taken: number;
  /** Marks that landed, and how often they hit a member. */
  marks: number;
  marked: number;
}

/** Where the steps of the chains of events bring the mob (R2.3); it lives nowhere. */
const chainPlacesOf = (content: ContentBundle, zoneId: string, mobId: string): Point2[] =>
  (content.events?.chains ?? [])
    .filter(({ zone }) => zone === zoneId)
    .flatMap(({ steps }) => Object.values(steps))
    .flatMap((step) => {
      const has = (mobs: readonly { mob: string }[]) => mobs.some(({ mob }) => mob === mobId);
      if (step.kind === 'douse') {
        return has([...step.guards.mobs, ...(step.relief?.mobs ?? [])]) ? step.object.points : [];
      }
      if (step.kind === 'hunt') {
        return step.target === mobId || has(step.companions) ? [step.spawn.center] : [];
      }
      return step.waves.some(({ mobs }) => has(mobs)) ? [step.spawn.center, step.target] : [];
    });

/** Middles of all places where the mob lives, also as the rare guest of another one or in a step of a chain of events. */
export function placesOf(content: ContentBundle, zoneId: string, mobId: string): Point2[] {
  const zone = content.zones[zoneId]!;
  const map = content.maps[zone.map!]!;
  const homes = zone.spawns
    .filter((spawn) => spawn.mob === mobId || spawn.rare?.mob === mobId)
    .map((spawn) => {
      if (spawn.rare?.mob === mobId && spawn.rare.lair) return spawn.rare.lair.center;
      if ('center' in spawn) return { x: spawn.center.x, z: spawn.center.z };
      const area = map.areas.find(({ name }) => name === spawn.area)!;
      return { x: area.x + area.width / 2, z: area.z + area.depth / 2 };
    });
  return [...homes, ...chainPlacesOf(content, zoneId, mobId)];
}

/** The mob near the middle of its place and a clear spot for every member. */
function arena({ content, zoneId, mob, party, place = 0 }: PartyFight) {
  const zone = content.zones[zoneId]!;
  const grid = navGridFor(content, zoneId);
  const middle = placesOf(content, zoneId, mob.id)[place]!;
  const at = nearestWalkable(grid, middle.x, middle.z, 8);
  if (!at) throw new Error(`${mob.id}: nobody can stand at (${middle.x}, ${middle.z})`);
  const taken = new Set<number>();
  const spots = party.map((classId) => {
    const { distance } = HANDS[classId]!;
    for (let i = 0; i < DIRECTIONS; i++) {
      if (taken.has(i)) continue;
      const angle = (2 * Math.PI * i) / DIRECTIONS;
      const x = at.x + distance * Math.sin(angle);
      const z = at.z + distance * Math.cos(angle);
      if (!nearestWalkable(grid, x, z, 0) || !hasLineOfSight(grid, at, { x, z })) continue;
      for (let k = -3; k <= 3; k++) taken.add((i + k + DIRECTIONS) % DIRECTIONS);
      return { x, z };
    }
    throw new Error(`${mob.id}: no clear spot ${distance} m from (${at.x}, ${at.z})`);
  });
  const solo: Zone = { ...zone, spawns: [{ mob: mob.id, count: 1, center: at, radius: 0 }] };
  return { solo, spots };
}

export function partyFight(options: PartyFight): PartyResult {
  const { content, zoneId, mob, party, seed, draughts = 1, dodge } = options;
  const { stepsBack = false, limitS = FIGHT_LIMIT_S } = options;
  /** What the hands take it for. */
  const seen: MobTemplate = options.pressesAll ? { ...mob, rank: 'normal' } : mob;
  const { solo, spots } = arena(options);
  const sim = createTestSimulation({
    modules: GAME_MODULES,
    seed,
    content: {
      ...content,
      mobs: { ...content.mobs, [mob.id]: mob },
      zones: { ...content.zones, [zoneId]: solo },
    },
  });
  autoCommitInventory(sim);
  const { world } = sim;
  const tier = GEAR_TIERS.find(({ name }) => name === options.gear)!;
  const levelOf = (i: number): number => options.members?.[i]!.level ?? options.level;
  const populate = () =>
    sim.enqueue({ type: SPAWN_COMMANDS.populate, actor: null, payload: { zoneId } });
  if (!options.companion) populate();
  party.forEach((classId, i) => {
    const worn = options.members?.[i]!.wear ?? tierSet(content, tier, classId as ClassId);
    const items = [
      ...worn.map((item) => ({
        slot: `equip:${item.slot!}`,
        instanceId: `worn-${i}-${item.slot!}`,
        itemId: item.id,
        qty: 1,
      })),
      ...(draughts > 0
        ? [{ slot: 'bag:0', instanceId: `draught-${i}`, itemId: DRAUGHT, qty: draughts }]
        : []),
    ];
    sim.enqueue({
      type: PRESENCE_COMMANDS.spawn,
      actor: null,
      payload: {
        characterId: `hero-${i}`,
        name: `Zkouska${'abcdef'[i]}`,
        classId,
        zoneId,
        position: { ...spots[i]!, heading: 0 },
        progress: { level: levelOf(i), xp: 0, sp: 0 },
        inventory: { revision: 1, currency: 0, items },
      },
    });
  });
  for (const { command, result } of sim.step().commands) {
    if (!result.ok) throw new Error(`${command.type}: ${result.reason}`);
  }
  if (options.companion) {
    whistleFor(sim, findPlayerEntity(world, 'hero-0')!, 'hero-0');
    populate();
    sim.step();
  }
  const target = world.query(Mob)[0]!;
  party.forEach((_, i) => {
    const answer = options.members?.[i]!.answer;
    if (!answer) return;
    const payload: BranchLendPayload = {
      entity: findPlayerEntity(world, `hero-${i}`)!,
      ...answer,
    };
    // Counts from the first step of the fight.
    sim.enqueue({ type: BRANCHES_COMMANDS.lend, actor: null, payload });
  });
  const members = party.map((classId, i) => ({
    classId,
    entity: findPlayerEntity(world, `hero-${i}`)!,
    dodger:
      dodge === undefined
        ? null
        : new Dodger(sim, findPlayerEntity(world, `hero-${i}`)!, dodge, 10 * seed + i),
    buttons: buttonsOf(content, classId, levelOf(i), undefined, options.members?.[i]!.answer),
    draught: `draught-${i}`,
    left: draughts,
    drinkAgainMs: 0,
    swinging: false,
    // Whether he notices in time that the mob comes near, by a stream of his own.
    rng: createRng(7919 * seed + i),
    looksAgainMs: 0,
    walksUntilMs: 0,
  }));
  type Member = (typeof members)[number];
  // They walked there: no shelter of an arrival.
  for (const { entity } of members) world.remove(entity, HazardShelter);
  const share = (entity: EntityId): number => {
    const { hp, maxHp } = world.require(entity, Health);
    return hp / maxHp;
  };
  const startMs = sim.clock.nowMs;
  const isMember = (entity: EntityId) => members.some((member) => member.entity === entity);
  let [taken, marks, marked] = [0, 0, 0];
  sim.bus.on('vitals.damaged', ({ entity, amount }) => {
    if (isMember(entity)) taken += amount;
  });
  sim.bus.on('marks.ended', ({ source, result, hit }) => {
    if (source !== target || result !== 'landed') return;
    marks += 1;
    marked += hit.length;
  });
  const home = { ...world.require(target, Position) };
  /** Walks away from the mob when it stands too near; true while he walks. */
  const walksAway = (member: Member): boolean => {
    const { entity, rng } = member;
    const { nowMs } = sim.clock;
    if (nowMs < member.walksUntilMs && isMoving(world, entity)) return true;
    const [own, his] = [world.require(entity, Position), world.require(target, Position)];
    const away = Math.hypot(own.x - his.x, own.z - his.z);
    if (away >= TOO_NEAR_M || nowMs < member.looksAgainMs || castingOf(world, entity)) return false;
    member.looksAgainMs = nowMs + LOOKS_AGAIN_MS;
    if (rng.next() >= (dodge ?? 0)) return false;
    const grid = navGridFor(content, zoneId);
    const marks = hostileMarks(world);
    let best: { to: Point2; m: number } | null = null;
    for (let i = 0; i < 24; i++) {
      for (const far of RETREATS_M) {
        const x = own.x + far * Math.sin((i * Math.PI) / 12);
        const z = own.z + far * Math.cos((i * Math.PI) / 12);
        const isStruck = marks.some(
          ({ hits }) => hits(x, z) || hits((own.x + x) / 2, (own.z + z) / 2),
        );
        if (isStruck || Math.hypot(x - home.x, z - home.z) > HOME_M) continue;
        if (!isWalkable(grid, x, z) || !hasLineOfSight(grid, own, { x, z })) continue;
        const m = Math.hypot(x - his.x, z - his.z);
        if (m > (best?.m ?? away + 2)) best = { to: { x, z }, m };
      }
    }
    if (!best) return false;
    member.walksUntilMs = nowMs + WALK_MS;
    member.swinging = false;
    const payload = { ...best.to, seq: 1 };
    sim.enqueue({ type: MOVEMENT_COMMANDS.moveTo, actor: entity, payload });
    return true;
  };
  const end = (won: boolean): PartyResult => {
    const living = members.filter(({ entity }) => !world.has(entity, Dead));
    const sum = living.reduce((total, { entity }) => total + share(entity), 0);
    return {
      won,
      seconds: (sim.clock.nowMs - startMs) / 1000,
      alive: living.length,
      standing: members.map(({ entity }) => !world.has(entity, Dead)),
      hpLeft: living.length === 0 ? 0 : sum / living.length,
      taken,
      marks,
      marked,
    };
  };
  while (sim.clock.nowMs - startMs < limitS * 1000) {
    const { nowMs } = sim.clock;
    for (const member of members) {
      const { classId, entity } = member;
      if (world.has(entity, Dead)) continue;
      if (
        member.left > 0 &&
        nowMs >= member.drinkAgainMs &&
        share(entity) < HANDS[classId]!.drinkBelow
      ) {
        member.left -= 1;
        member.drinkAgainMs = nowMs + 1000 * content.balance.inventory.use_cooldown_s + 200;
        const payload = { instanceId: member.draught };
        sim.enqueue({ type: INVENTORY_COMMANDS.use, actor: entity, payload });
      }
      // P6: without it a shield that holds marks would stay unused in these fights.
      if (holdsMark(sim, entity, member.buttons, member.dodger)) continue;
      if (member.dodger?.act()) {
        if (stepsBack) member.swinging = false;
        continue;
      }
      if (stepsBack && HANDS[classId]!.distance > TOO_NEAR_M && walksAway(member)) continue;
      const button = nextButton({
        sim,
        player: entity,
        target,
        mob: seen,
        buttons: member.buttons,
        // One enemy: nothing for a group.
        foes: [],
        reads: member.dodger !== null,
      });
      if (button) {
        const payload = {
          skillId: pressedOf(button),
          targetId: button.on === 'self' ? entity : target,
        };
        sim.enqueue({ type: SKILLS_COMMANDS.use, actor: entity, payload });
      } else if (!member.swinging && (stepsBack ? !castingOf(world, entity) : classId === WARDEN)) {
        member.swinging = true;
        sim.enqueue({ type: COMBAT_COMMANDS.attack, actor: entity, payload: { entityId: target } });
      }
    }
    sim.step();
    if (!world.exists(target) || world.has(target, Dead)) return end(true);
    if (members.every(({ entity }) => world.has(entity, Dead))) return end(false);
  }
  return end(false);
}
