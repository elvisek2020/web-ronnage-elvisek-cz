/**
 * M6.4 (docs/milestones/M6.4.md §13): one fight of one or more careful players against one mob at a real place of that mob,
 * in the real simulation. Real content and GAME_MODULES; the other mobs of the place are left out (they are killed or pulled
 * away first). Nobody steps back or runs: a person who does has it easier; with `dodge` they leave marks on the ground.
 */
import type { ClassId, ContentBundle, Mob as MobTemplate, Zone } from '@ronnage/content-schema';
import {
  COMBAT_COMMANDS,
  Dead,
  findPlayerEntity,
  GAME_MODULES,
  hasLineOfSight,
  HazardShelter,
  Health,
  INVENTORY_COMMANDS,
  Mob,
  navGridFor,
  nearestWalkable,
  PRESENCE_COMMANDS,
  SKILLS_COMMANDS,
  SPAWN_COMMANDS,
  type EntityId,
  type Point2,
} from '@ronnage/sim';
import { autoCommitInventory, createTestSimulation } from '@ronnage/sim/testing';
import { Dodger } from './dodge';
import { buttonsOf, HANDS, nextButton, pressedOf } from './duel';
import { GEAR_TIERS, tierSet, type GearTier } from './economy';

export const WARDEN = 'class.warden';
export const MAGE = 'class.rune_mage';
const DRAUGHT = 'item.grand_healing_draught';
const FIGHT_LIMIT_S = 240;
/** Directions tried for a clear spot around the mob. */
const DIRECTIONS = 32;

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
}

export interface PartyResult {
  won: boolean;
  seconds: number;
  /** Members alive at the end. */
  alive: number;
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
  const { content, zoneId, mob, party, level, seed, draughts = 1, dodge } = options;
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
  sim.enqueue({ type: SPAWN_COMMANDS.populate, actor: null, payload: { zoneId } });
  party.forEach((classId, i) => {
    const items = [
      ...tierSet(content, tier, classId as ClassId).map((item) => ({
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
        progress: { level, xp: 0, sp: 0 },
        inventory: { revision: 1, currency: 0, items },
      },
    });
  });
  for (const { command, result } of sim.step().commands) {
    if (!result.ok) throw new Error(`${command.type}: ${result.reason}`);
  }
  const target = world.query(Mob)[0]!;
  const members = party.map((classId, i) => ({
    classId,
    entity: findPlayerEntity(world, `hero-${i}`)!,
    dodger:
      dodge === undefined
        ? null
        : new Dodger(sim, findPlayerEntity(world, `hero-${i}`)!, dodge, 10 * seed + i),
    buttons: buttonsOf(content, classId, level),
    draught: `draught-${i}`,
    left: draughts,
    drinkAgainMs: 0,
    swinging: false,
  }));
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
  const end = (won: boolean): PartyResult => {
    const living = members.filter(({ entity }) => !world.has(entity, Dead));
    const sum = living.reduce((total, { entity }) => total + share(entity), 0);
    return {
      won,
      seconds: (sim.clock.nowMs - startMs) / 1000,
      alive: living.length,
      hpLeft: living.length === 0 ? 0 : sum / living.length,
      taken,
      marks,
      marked,
    };
  };
  while (sim.clock.nowMs - startMs < FIGHT_LIMIT_S * 1000) {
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
      if (member.dodger?.act()) continue;
      const button = nextButton({
        sim,
        player: entity,
        target,
        mob,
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
      } else if (!member.swinging && classId === WARDEN) {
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
