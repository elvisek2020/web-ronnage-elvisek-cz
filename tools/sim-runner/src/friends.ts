/**
 * D1 (docs/milestones/D1.md §8): characters of different levels against ordinary or strong creatures at a real place of theirs, in the real simulation with the rules of
 * „Družina“ themselves: the bond, who had a hand in it, the reward and „Srovnat krok“ come out of the engine. The method is the one of the design: everybody strikes the same
 * creature, nobody steps back; an hour is the fight, ten seconds of looting and walking, and sitting until all is back.
 */
import type { ClassId, ContentBundle } from '@ronnage/content-schema';
import {
  autoAttackTargetOf,
  castingOf,
  COMBAT_COMMANDS,
  Dead,
  findPlayerEntity,
  GAME_MODULES,
  hasLineOfSight,
  HazardShelter,
  Health,
  INVENTORY_COMMANDS,
  Mana,
  Mob,
  navGridFor,
  nearestWalkable,
  PARTY_COMMANDS,
  partyInviteOf,
  partyOf,
  Position,
  PRESENCE_COMMANDS,
  PROGRESSION_COMMANDS,
  SKILLS_COMMANDS,
  SPAWN_COMMANDS,
  type EntityId,
} from '@ronnage/sim';
import { autoCommitInventory, createTestSimulation } from '@ronnage/sim/testing';
import { Dodger } from './dodge';
import { buttonsOf, HANDS, nextButton, pressedOf } from './duel';
import { BETWEEN_FIGHTS_S, boughtSet } from './economy';
import { MAGE, placesOf, WARDEN } from './party';
import { whistleFor } from './whistle';

const ZONE = 'zone.greenhollow';

export interface Friend {
  classId: ClassId;
  level: number;
  /** Level whose best gear of the shops he wears; absent = his own. */
  gear?: number;
  /** In step with the friend at this place of the list. */
  step?: number;
  /** Only stands there: a second device nobody touches. */
  idle?: true;
}
export const mage = (level: number, rest: Partial<Friend> = {}): Friend => ({
  ...{ classId: MAGE, level },
  ...rest,
});
export const warden = (level: number, rest: Partial<Friend> = {}): Friend => ({
  ...{ classId: WARDEN, level },
  ...rest,
});

export interface FriendsFight {
  content: ContentBundle;
  who: readonly Friend[];
  mob: string;
  count?: number;
  /** Share of the marks on the ground everybody leaves, and draughts of everybody, against a strong creature. */
  dodge?: number;
  draughts?: number;
  /** False = they fight side by side without a bond: the rules of today. */
  bond?: boolean;
  /** K1: the first one has whistled for the companion, who is there when it begins (with a bond he sits at home). */
  companion?: boolean;
  limitS?: number;
}

export interface FriendsResult {
  won: number;
  seconds: number;
  /** By the order of `who`: stands at the end, his part of the damage, experience and skill points of the fight. */
  stands: number[];
  dealt: number[];
  xp: number[];
  sp: number[];
  /** K1: buns and loaves of the companion in one fight. */
  buns: number;
  loaves: number;
  /** Kills and experience an hour. */
  kills: number;
  xpPerHour: number[];
  /** For a message of a test. */
  line: string;
}

/** The content with the bond awake; the file itself sleeps until the release. */
export function awake(content: ContentBundle): ContentBundle {
  const { party } = content.balance;
  if (!party) throw new Error('the content has no balance.party');
  return { ...content, balance: { ...content.balance, party: { ...party, enabled: true } } };
}

function fightOnce(options: FriendsFight, seed: number) {
  const { who, count = 1, dodge, draughts = 0, bond = true, companion, limitS = 240 } = options;
  const content = awake(options.content);
  const mob = content.mobs[options.mob]!;
  const zone = content.zones[ZONE]!;
  const grid = navGridFor(content, ZONE);
  const middle = placesOf(content, ZONE, mob.id)[0]!;
  const at = nearestWalkable(grid, middle.x, middle.z, 8)!;
  const spawns = [{ mob: mob.id, count, center: at, radius: count > 1 ? 2 : 0 }];
  const sim = createTestSimulation({
    ...{ modules: GAME_MODULES, seed },
    content: { ...content, zones: { ...content.zones, [ZONE]: { ...zone, spawns } } },
  });
  autoCommitInventory(sim);
  const { world } = sim;
  const run = (type: string, actor: EntityId | null, payload: unknown) => {
    sim.enqueue({ type, actor, payload });
    const { result } = sim.step().commands[0]!;
    if (!result.ok) throw new Error(`${type}: ${result.reason}`);
  };
  const me = who.map(({ classId, level, gear }, i) => {
    const { distance } = HANDS[classId]!;
    let spot: { x: number; z: number } | null = null;
    for (let k = 0; k < 32 && !spot; k++) {
      const angle = (2 * Math.PI * ((k + i * 5) % 32)) / 32;
      const x = at.x + distance * Math.sin(angle);
      const z = at.z + distance * Math.cos(angle);
      if (nearestWalkable(grid, x, z, 0) && hasLineOfSight(grid, at, { x, z })) spot = { x, z };
    }
    if (!spot) throw new Error(`${mob.id}: no clear spot`);
    const items = boughtSet(content, classId, gear ?? level).map((item) => ({
      ...{ slot: `equip:${item.slot}`, instanceId: `worn-${i}-${item.slot}` },
      ...{ itemId: item.id, qty: 1 },
    }));
    if (draughts > 0) {
      const itemId = level >= 14 ? 'item.grand_healing_draught' : 'item.healing_draught';
      items.push({ slot: 'bag:0', instanceId: `draught-${i}`, itemId, qty: draughts });
    }
    run(PRESENCE_COMMANDS.spawn, null, {
      ...{ characterId: `hero-${i}`, name: `Zkouska${'abc'[i]}`, classId, zoneId: ZONE },
      ...{ position: { ...spot, heading: 0 }, progress: { level, xp: 0, sp: 0 } },
      inventory: { revision: 1, currency: 0, items },
    });
    const entity = findPlayerEntity(world, `hero-${i}`)!;
    world.remove(entity, HazardShelter);
    return {
      ...{ i, entity, classId, buttons: buttonsOf(content, classId, level) },
      dodger: dodge === undefined ? null : new Dodger(sim, entity, dodge, 10 * seed + i),
      ...{ left: draughts, drinkAgainMs: 0, dealt: 0, taken: 0, xp: 0, sp: 0 },
    };
  });
  if (bond) {
    for (const { entity, i } of me.slice(1)) {
      run(PARTY_COMMANDS.invite, me[0]!.entity, { characterId: `hero-${i}` });
      const { id } = partyInviteOf(world, `hero-${i}`)!;
      run(PARTY_COMMANDS.answer, entity, { id, yes: true });
    }
    who.forEach(({ step }, i) => {
      if (step === undefined) return;
      const friend = partyOf(world, `hero-${i}`).find((one) => one.characterId === `hero-${step}`)!;
      run(PROGRESSION_COMMANDS.step, me[i]!.entity, { member: friend.member });
    });
  }
  const eaten = { bun: 0, loaf: 0 };
  if (companion) {
    // On ground he refuses the first one is alone, as in the game.
    whistleFor(sim, me[0]!.entity, 'hero-0');
    sim.bus.on('companions.food', ({ kind }) => void (eaten[kind] += 1));
  }
  run(SPAWN_COMMANDS.populate, null, { zoneId: ZONE });
  const mobs = world.query(Mob);
  const startMs = sim.clock.nowMs;
  const isDead = (entity: EntityId) => !world.exists(entity) || world.has(entity, Dead);
  sim.bus.on('vitals.damaged', ({ entity, source, amount }) => {
    for (const one of me) {
      if (one.entity === entity) one.taken += amount;
      if (one.entity === source) one.dealt += amount;
    }
  });
  sim.bus.on('progression.xp_gained', ({ entity, xp, sp, source }) => {
    const one = source === null ? undefined : me.find((m) => m.entity === entity);
    if (!one) return;
    one.xp += xp;
    one.sp += sp;
  });
  while (sim.clock.nowMs - startMs < limitS * 1000) {
    const { nowMs } = sim.clock;
    const target = mobs.find((entity) => !isDead(entity));
    if (target === undefined || me.every(({ entity }) => isDead(entity))) break;
    for (const one of me) {
      const { entity, classId, buttons, dodger } = one;
      if (isDead(entity) || who[one.i]!.idle) continue;
      const { hp, maxHp } = world.require(entity, Health);
      if (one.left > 0 && nowMs >= one.drinkAgainMs && hp / maxHp < HANDS[classId]!.drinkBelow) {
        one.left -= 1;
        one.drinkAgainMs = nowMs + 1000 * content.balance.inventory.use_cooldown_s + 200;
        const payload = { instanceId: `draught-${one.i}` };
        sim.enqueue({ type: INVENTORY_COMMANDS.use, actor: entity, payload });
      }
      if (dodger?.act()) continue;
      const own = world.require(entity, Position);
      const foes = mobs
        .filter((other) => !isDead(other) && autoAttackTargetOf(world, other) === entity)
        .map((other) => {
          const { x, z } = world.require(other, Position);
          return Math.hypot(x - own.x, z - own.z);
        });
      const reads = dodger !== null;
      const button = nextButton({ sim, player: entity, target, mob, buttons, foes, reads });
      if (button) {
        const payload = {
          skillId: pressedOf(button),
          targetId: button.on === 'self' ? entity : target,
        };
        sim.enqueue({ type: SKILLS_COMMANDS.use, actor: entity, payload });
      } else if (autoAttackTargetOf(world, entity) !== target && !castingOf(world, entity)) {
        sim.enqueue({ type: COMBAT_COMMANDS.attack, actor: entity, payload: { entityId: target } });
      }
    }
    sim.step();
  }
  const total = me.reduce((sum, { dealt }) => sum + dealt, 0) || 1;
  return {
    won: mobs.every(isDead),
    eaten,
    seconds: (sim.clock.nowMs - startMs) / 1000,
    who: me.map(({ entity, dealt, taken, xp, sp }) => {
      const { mp, maxMp } = world.require(entity, Mana);
      return {
        ...{ stands: !isDead(entity), dealt: dealt / total, xp, sp },
        lost: taken / world.require(entity, Health).maxHp,
        mana: maxMp > 0 ? 1 - mp / maxMp : 0,
      };
    }),
  };
}

/** Comes back by itself between two fights, and a second of sitting (shares of the whole). */
const COMES_BACK = 0.16;
const SITTING_PER_S = 0.06;

/** Mean over the seeds. */
export function friendsFight(options: FriendsFight, fights: number): FriendsResult {
  const all = Array.from({ length: fights }, (_, i) => fightOnce(options, 100 + 7 * i));
  type Fight = (typeof all)[number];
  const mean = (of: (fight: Fight) => number) =>
    all.reduce((sum, fight) => sum + of(fight), 0) / fights;
  const each = (of: (one: Fight['who'][number]) => number) =>
    options.who.map((_, i) => mean(({ who }) => of(who[i]!)));
  const seconds = mean((fight) => fight.seconds);
  const rest = Math.max(
    0,
    ...[...each((o) => o.lost), ...each((o) => o.mana)].map((x) => x - COMES_BACK),
  );
  const cycle = seconds + BETWEEN_FIGHTS_S + rest / SITTING_PER_S;
  const xp = each((one) => one.xp);
  const result = {
    ...{ won: mean(({ won }) => (won ? 1 : 0)), seconds, xp, sp: each((one) => one.sp) },
    ...{ stands: each(({ stands }) => (stands ? 1 : 0)), dealt: each((one) => one.dealt) },
    buns: mean(({ eaten }) => eaten.bun),
    loaves: mean(({ eaten }) => eaten.loaf),
    kills: (3600 / cycle) * (options.count ?? 1),
    xpPerHour: xp.map((one) => (3600 / cycle) * one),
  };
  const pct = (values: readonly number[]) => values.map((v) => `${Math.round(100 * v)}%`).join('/');
  const names = options.who.map(
    ({ classId, level, step, idle }) =>
      `${classId === MAGE ? 'M' : 'W'}${level}${step === undefined ? '' : `>${options.who[step]!.level}`}${idle ? ' idle' : ''}`,
  );
  return {
    ...result,
    line:
      `${names.join('+')} vs ${options.count ?? 1}x ${options.mob}: won ${pct([result.won])} in ` +
      `${seconds.toFixed(1)} s, dealt ${pct(result.dealt)}, stand ${pct(result.stands)}, ` +
      `XP/h ${result.xpPerHour.map((one) => `${(one / 1000).toFixed(1)}k`).join('/')}`,
  };
}
