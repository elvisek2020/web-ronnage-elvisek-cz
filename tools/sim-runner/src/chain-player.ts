/**
 * R2.3 (docs/milestones/R2.md §20.2): a party of careful players plays a chain of events of the real content from its first step to
 * what stays after it, in the real simulation at the real places. They read the ground (dodge.ts), break what can be broken, go
 * from fire to fire, rest between two fights and lose a step on purpose when they are told to. With `restarts` the server falls
 * once in the middle of every step and once in the aftermath: a new simulation gets only what a database holds.
 *
 * Used by chain.test.ts and by `sim:run --scenario chain` (chain-scenario.ts). Decisions read only the state of the simulation.
 */
import {
  chainOf,
  type ChainStep,
  type ClassId,
  type ContentBundle,
  type EventChain,
  type Zone,
} from '@ronnage/content-schema';
import {
  autoAttackTargetOf,
  chainRunOf,
  chainStateOf,
  COMBAT_COMMANDS,
  Dead,
  DISCOVERY_COMMANDS,
  EventMob,
  EVENTS_COMMANDS,
  findPlayerEntity,
  GAME_MODULES,
  Health,
  INVENTORY_COMMANDS,
  isInCombat,
  isMoving,
  isSitting,
  isUsingQuestObject,
  LOCOMOTION_COMMANDS,
  Mana,
  Mob,
  MOVEMENT_COMMANDS,
  NPC_WALK_COMMANDS,
  pendingEventRewards,
  Position,
  PRESENCE_COMMANDS,
  progressOf,
  QUESTS_COMMANDS,
  REST_COMMANDS,
  SKILLS_COMMANDS,
  SPAWN_COMMANDS,
  VITALS_COMMANDS,
  type ChainState,
  type EntityId,
  type Point2,
  type Simulation,
  type TickReport,
} from '@ronnage/sim';
import type { InventorySnapshot } from '@ronnage/shared';
import { autoCommitInventory, type AutoCommitInventory } from '@ronnage/sim/testing';
import { Dodger } from './dodge';
import { buttonsOf, HANDS, nextButton, type Button } from './duel';
import { GEAR_TIERS, tierSet, type GearTier } from './economy';
import {
  DEFAULT_INVARIANTS,
  runSimulation,
  type Invariant,
  type InvariantViolation,
} from './index';
import { createInventoryInvariants } from './invariants';
import { scenarioInvariants } from './scenario';
import { hourOf } from './tide-hour';

export const FOREIGN_FIRE = 'event.foreign_fire';
/** P5: the chain the sea begins and ends. */
export const HIGH_WATER = 'event.high_water';
const DRAUGHT = 'item.grand_healing_draught';
/** Creatures farther than this from every place of the chain are left out (m); they would only sleep. */
const FIELD_M = 90;

/** What a party knows of the land of a chain. */
interface ChainLand {
  /** Where they wait for it. */
  readonly waits: Point2;
  /** A step that nobody may win: they leave it alone from here. */
  readonly away: Point2;
  /** Where they wait for the target of a hunt, out of its sight; absent = in the middle of the mark. */
  readonly beforeHunt?: Point2;
  /** The way there leads through here for whoever is east of it. */
  readonly via?: Point2;
  /** Stones they know: where a beaten one comes back. */
  readonly stones?: readonly string[];
}
const LANDS: Readonly<Record<string, ChainLand>> = {
  [FOREIGN_FIRE]: {
    // On the road beside the smoke.
    waits: { x: 839, z: 656 },
    away: { x: 838, z: 690 },
    beforeHunt: { x: 706, z: 628 },
    // The way that Hanuš tells: along the cliff, not through the hounds of `ash_watch`.
    via: { x: 768, z: 633 },
  },
  // P5: from the edge of Brodec, where nobody counts for a step.
  [HIGH_WATER]: {
    waits: { x: 444, z: 1663 },
    away: { x: 442, z: 1666 },
    stones: ['brodec'],
  },
};
/** How near an enemy is their business (m). */
const ENGAGE_M = 26;
/** Nobody douses while an enemy stands this near (m). */
const CLEAR_M = 12;
/** They rest below this share of the health (a mage of the mana) and get up above the other one. */
const REST = { below: 0.65, above: 0.92 } as const;
/** A dead one looks at the screen for a moment (ms). */
const LIE_MS = 3000;
/** Beginning of the ids the stand-in of the database gives to new things (`fakeInstanceId`). */
const MADE_BY_DATABASE = '00000000-0000-4000-8000-';
/** So long the server is down after it fell (ms). */
const DOWN_MS = 20_000;
/** One step with everything around it is over long before (s). */
const LIMIT_S = 3600;

export type StepOrder = 'win' | 'lose';
/** What a party does with the steps; one that is not named is won. */
export type Orders = Readonly<Record<string, StepOrder>>;

export interface ChainPlayOptions {
  content: ContentBundle;
  party: readonly string[];
  level: number;
  /** Worn set by name (`GEAR_TIERS`). */
  gear: GearTier['name'];
  /** T2: level and set of each of the party instead of `level` and `gear`; `null` = wears nothing. */
  members?: readonly { level: number; gear: GearTier['name'] | null }[];
  seed: number;
  orders?: Orders;
  chainId?: string;
  /** Grand healing draughts of everybody for the whole chain (default 1). */
  draughts?: number;
  /** Share of the marks everybody leaves (default 0.8). */
  dodge?: number;
  /** The server falls once in every step and in the aftermath. */
  restarts?: boolean;
  /** Only this step, as after a restart: the chain begins there and they stop when it is over (its reward is not waited for). */
  only?: string;
  /** With every creature of the zone (default: only those around the places). */
  wholeZone?: boolean;
  /** P5: seconds after the beginning of an ebb at which a chain with a window begins to be waited for (default: two minutes before the window). */
  tideIntoS?: number;
  /** Others of the same level who stand here from the beginning to the end and do nothing (a town is full of them). */
  bystanders?: readonly Point2[];
}

export interface PlayedStep {
  step: string;
  outcome: 'success' | 'failure';
  /** From the end of the announcement, without the time before a restart. */
  seconds: number;
  deaths: number;
  /** Lowest share of health of anybody who was alive. */
  lowest: number;
  mostAlive: number;
  /** T2: the longest time in a row with nobody of the chain alive (s): nothing to do but wait. */
  quietS: number;
}
export interface PlayedReward {
  step: string;
  characterId: string;
  xp: number;
  currency: number;
  partial: boolean;
}
export interface ChainPlay {
  steps: PlayedStep[];
  aftermath: string | null;
  rewards: PlayedReward[];
  /** Kills of creatures of the chain, all together. */
  kills: number;
  draughtsLeft: number;
  /** Simulations it took: one more for every restart. */
  lives: number;
  ticks: number;
  digest: string;
  violations: InvariantViolation[];
  /** What a character holds at the end differs from what it was paid, or was paid twice. */
  problems: string[];
}

interface Member {
  readonly id: string;
  readonly classId: string;
  readonly buttons: Button[];
  /** What the database knows of it. */
  progress: { level: number; xp: number; sp: number };
  inventory: InventorySnapshot;
  at: Point2;
  seq: number;
  target: EntityId | null;
  dodger: Dodger | null;
  drinkAgainMs: number;
  diedAtMs: number | null;
}

/** What a server that fell leaves behind. */
interface Stored {
  state: ChainState;
  /** Clock of the simulation that wrote it. */
  atMs: number;
}

const metres = (a: Point2, b: Point2): number => Math.hypot(a.x - b.x, a.z - b.z);

function landOf({ chainId = FOREIGN_FIRE }: Pick<ChainPlayOptions, 'chainId'>): ChainLand {
  const land = LANDS[chainId];
  if (!land) throw new Error(`nobody knows the land of ${chainId}`);
  return land;
}

/** The zone with only what lives around the places of the chain. */
export function fieldOf(content: ContentBundle, chain: EventChain): ContentBundle {
  const zone = content.zones[chain.zone]!;
  const map = content.maps[zone.map!]!;
  const places = Object.values(chain.steps).map(({ place }) => place.center);
  const spawns = zone.spawns.filter((spawn) => {
    const area = 'center' in spawn ? null : map.areas.find(({ name }) => name === spawn.area)!;
    const at = area
      ? { x: area.x + area.width / 2, z: area.z + area.depth / 2 }
      : (spawn as { center: Point2 }).center;
    return places.some((place) => metres(place, at) <= FIELD_M);
  });
  const field: Zone = { ...zone, spawns };
  return { ...content, zones: { ...content.zones, [zone.id]: field } };
}

function newMember(options: ChainPlayOptions, classId: string, i: number): Member {
  const { content, draughts = 1 } = options;
  const { gear, level } = options.members?.[i] ?? options;
  const land = landOf(options);
  const tier = GEAR_TIERS.find(({ name }) => name === gear);
  const items = [
    ...(tier ? tierSet(content, tier, classId as ClassId) : []).map((item) => ({
      slot: `equip:${item.slot!}`,
      instanceId: `worn-${i}-${item.slot!}`,
      itemId: item.id,
      qty: 1,
    })),
    ...(draughts > 0
      ? [{ slot: 'bag:0', instanceId: `draught-${i}`, itemId: DRAUGHT, qty: draughts }]
      : []),
  ];
  return {
    id: `hero-${i}`,
    classId,
    buttons: buttonsOf(content, classId, level),
    progress: { level, xp: 0, sp: 0 },
    inventory: { revision: 1, currency: 0, items },
    at: { x: land.waits.x, z: land.waits.z + 1.5 * i },
    seq: 0,
    target: null,
    dodger: null,
    drinkAgainMs: 0,
    diedAtMs: null,
  };
}

/** The party with one simulation: what it sees and does before every tick. */
class PartyHands {
  private readonly land: ChainLand;

  constructor(
    private readonly sim: Simulation,
    private readonly chain: EventChain,
    private readonly members: readonly Member[],
    private readonly options: ChainPlayOptions,
  ) {
    this.land = landOf(options);
  }

  act(): void {
    const { sim, chain, members } = this;
    const run = chainRunOf(sim.world);
    const step = run ? chain.steps[run.step] : undefined;
    for (const member of members) {
      const entity = findPlayerEntity(sim.world, member.id);
      if (entity === undefined) continue;
      if (sim.world.has(entity, Dead)) this.lie(member, entity);
      else this.play(member, entity, run && step ? { run, step } : null);
    }
  }

  private send(entity: EntityId, type: string, payload: unknown): void {
    this.sim.enqueue({ type, actor: entity, payload });
  }

  private lie(member: Member, entity: EntityId): void {
    const { nowMs } = this.sim.clock;
    member.target = null;
    member.dodger = null;
    member.diedAtMs ??= nowMs;
    if (nowMs - member.diedAtMs < LIE_MS) return;
    member.diedAtMs = null;
    this.send(entity, VITALS_COMMANDS.respawn, {});
  }

  /** Living creatures of the chain within `reach` of a place, the weakest first. */
  private raiders(at: Point2, reach: number): EntityId[] {
    const { world } = this.sim;
    return world
      .query(EventMob, Position, Health)
      .filter((mob) => !world.has(mob, Dead) && metres(world.require(mob, Position), at) <= reach)
      .sort((a, b) => world.require(a, Health).maxHp - world.require(b, Health).maxHp || a - b);
  }

  private attackersOf(entity: EntityId): EntityId[] {
    const { world } = this.sim;
    return world
      .query(Mob, Position)
      .filter((mob) => !world.has(mob, Dead) && autoAttackTargetOf(world, mob) === entity);
  }

  private play(member: Member, entity: EntityId, active: Active | null): void {
    const { sim, members, options } = this;
    const { world } = sim;
    const own = world.require(entity, Position);
    this.drink(member, entity);
    if (member.dodger?.act()) return;
    if (isUsingQuestObject(world, entity)) return;

    const attackers = this.attackersOf(entity);
    const helped = members.flatMap(({ id }) => {
      const friend = findPlayerEntity(world, id);
      return friend === undefined || friend === entity ? [] : this.attackersOf(friend);
    });
    const goal = active ? this.goalOf(active) : this.afterTheFall();
    const prey = goal?.fights
      ? this.raiders(goal.at, ENGAGE_M).filter(
          (mob) => metres(world.require(mob, Position), own) <= ENGAGE_M,
        )
      : [];
    const isUp = (mob: EntityId) => world.exists(mob) && !world.has(mob, Dead);
    const isOurs = (mob: EntityId) =>
      attackers.includes(mob) || helped.includes(mob) || prey.includes(mob);
    if (member.target === null || !isUp(member.target) || !isOurs(member.target)) {
      const weakest = (mobs: EntityId[]) =>
        mobs.sort((a, b) => world.require(a, Health).hp - world.require(b, Health).hp || a - b)[0];
      member.target =
        weakest(attackers) ??
        weakest(helped.filter((mob) => metres(world.require(mob, Position), own) <= ENGAGE_M)) ??
        prey[0] ??
        null;
      member.dodger =
        member.target === null
          ? null
          : new Dodger(sim, entity, options.dodge ?? 0.8, options.seed * 31 + member.seq);
    }
    // Nobody walks into the next fight half dead; whoever is attacked has no choice.
    if (attackers.length === 0 && this.rests(member, entity, helped.length > 0)) return;
    if (member.target !== null) return this.fight(member, entity, member.target, attackers);
    if (goal) this.follow(member, entity, goal);
  }

  private drink(member: Member, entity: EntityId): void {
    const { sim, options } = this;
    const { hp, maxHp } = sim.world.require(entity, Health);
    const { nowMs } = sim.clock;
    const flask = member.inventory.items.find(({ itemId }) => itemId === DRAUGHT);
    if (!flask || nowMs < member.drinkAgainMs || hp / maxHp >= HANDS[member.classId]!.drinkBelow) {
      return;
    }
    member.drinkAgainMs = nowMs + 1000 * options.content.balance.inventory.use_cooldown_s + 200;
    this.send(entity, INVENTORY_COMMANDS.use, { instanceId: flask.instanceId });
  }

  /** Sits down below `REST.below` and stays there until `REST.above`; true = does nothing else. */
  private rests(member: Member, entity: EntityId, areOthersFighting: boolean): boolean {
    const { world } = this.sim;
    const { hp, maxHp } = world.require(entity, Health);
    const { mp, maxMp } = world.require(entity, Mana);
    const sits = isSitting(world, entity);
    const left = Math.min(hp / maxHp, member.classId === 'class.rune_mage' ? mp / maxMp : 1);
    if (areOthersFighting || left >= (sits ? REST.above : REST.below)) {
      if (sits) this.send(entity, REST_COMMANDS.sit, { sit: false });
      return false;
    }
    if (isInCombat(this.sim, entity)) return false;
    if (!sits) this.send(entity, REST_COMMANDS.sit, { sit: true });
    member.target = null;
    return true;
  }

  private fight(
    member: Member,
    entity: EntityId,
    target: EntityId,
    attackers: readonly EntityId[],
  ): void {
    const { sim, options } = this;
    const { world } = sim;
    const own = world.require(entity, Position);
    const button = nextButton({
      sim,
      player: entity,
      target,
      mob: options.content.mobs[world.require(target, Mob).templateId]!,
      buttons: member.buttons,
      foes: attackers.map((mob) => metres(own, world.require(mob, Position))),
      reads: true,
    });
    if (button) {
      const targetId = button.on === 'self' ? entity : target;
      this.send(entity, SKILLS_COMMANDS.use, { skillId: button.skill, targetId });
    } else if (
      member.classId === 'class.warden' &&
      autoAttackTargetOf(world, entity) !== target &&
      !isMoving(world, entity)
    ) {
      this.send(entity, COMBAT_COMMANDS.attack, { entityId: target, seq: ++member.seq });
    }
  }

  /** Where the party goes in this step; `use` = there is something to put out. Null = it waits where it is. */
  private goalOf({ run, step }: Active): Goal | null {
    const order = this.options.orders?.[run.step] ?? 'win';
    if (run.phase === 'announced') {
      // They hear of it and set out: whoever is there when it begins counts for the size of the step.
      if (order === 'lose') return null;
      if (step.kind === 'douse') return { at: step.place.center, fights: false };
      if (step.kind === 'defend') return { at: step.target, fights: false };
      return this.around({ at: this.land.beforeHunt ?? step.place.center, fights: false });
    }
    if (run.phase !== 'running') return null;
    if (step.kind === 'douse') {
      // Whoever loses it on purpose puts one fire out, so that the lost step has a reward, and goes.
      if (order === 'lose' && run.out.length > 0) return { at: this.land.away, fights: false };
      const from = this.whereWeAre();
      const [fire] = step.object.points
        .filter((_, point) => !run.out.includes(point))
        .sort((a, b) => metres(a, from) - metres(b, from));
      return { at: fire ?? step.place.center, fights: true, use: step.object.id };
    }
    if (order === 'lose') {
      // The first wave is fought, then they let the others through.
      return step.kind === 'defend' && run.wave < 2
        ? { at: step.target, fights: true }
        : { at: this.land.away, fights: false };
    }
    if (step.kind === 'defend') return { at: step.target, fights: true };
    return this.around({ at: step.spawn.center, fights: true });
  }

  private around(goal: Goal): Goal {
    const { via } = this.land;
    return via ? { ...goal, via } : goal;
  }

  /** After a restart the step goes on once somebody is there: they walk back to its place. */
  private afterTheFall(): Goal | null {
    const { step } = chainStateOf(this.sim.world, this.chain.id) ?? {};
    const place = step == null ? undefined : this.chain.steps[step]?.place;
    return place ? { at: place.center, fights: false } : null;
  }

  private whereWeAre(): Point2 {
    const { world } = this.sim;
    for (const { id } of this.members) {
      const entity = findPlayerEntity(world, id);
      if (entity !== undefined && !world.has(entity, Dead)) return world.require(entity, Position);
    }
    return this.land.waits;
  }

  private follow(member: Member, entity: EntityId, goal: Goal): void {
    const { sim } = this;
    const { world } = sim;
    const own = world.require(entity, Position);
    const reach = goal.use === undefined ? 5 : 2;
    if (metres(own, goal.at) > reach) {
      if (isMoving(world, entity)) return;
      const isRound = goal.via !== undefined && own.x > goal.via.x + 3;
      const { x, z } = isRound && goal.via ? goal.via : goal.at;
      return this.send(entity, MOVEMENT_COMMANDS.moveTo, { x, z, seq: ++member.seq });
    }
    if (goal.use === undefined || isInCombat(sim, entity) || isMoving(world, entity)) return;
    if (this.raiders(goal.at, CLEAR_M).length > 0) return;
    this.send(entity, QUESTS_COMMANDS.use, { objectId: goal.use });
  }
}
type Run = NonNullable<ReturnType<typeof chainRunOf>>;
interface Active {
  run: Run;
  step: ChainStep;
}
interface Goal {
  at: Point2;
  fights: boolean;
  use?: string;
  /** Through here first, from the east. */
  via?: Point2;
}

export function playChain(options: ChainPlayOptions): ChainPlay {
  const { content, party, seed, chainId = FOREIGN_FIRE, restarts = false } = options;
  const chain = chainOf(content.events, chainId);
  if (!chain) throw new Error(`the content has no chain ${chainId}`);
  const field = options.wholeZone ? content : fieldOf(content, chain);
  const members = party.map((classId, i) => newMember(options, classId, i));
  const play: ChainPlay = {
    steps: [],
    aftermath: null,
    rewards: [],
    kills: 0,
    draughtsLeft: 0,
    lives: 0,
    ticks: 0,
    digest: '',
    violations: [],
    problems: [],
  };
  const digests: string[] = [];
  let stored: Stored | null =
    options.only === undefined
      ? null
      : { state: { step: options.only, aftermath: null, nextAtMs: 0 }, atMs: 0 };
  /** Steps (and `rest`) the server has already fallen in. */
  const fallenIn = new Set<string>();
  /** Gold the ledger has for the rewards of the event, by character. */
  const ledger = new Map<string, number>();
  // P5: the sea goes on while the server is down.
  const { tide } = content.zones[chain.zone]!;
  const intoS = options.tideIntoS ?? Math.max(0, (chain.start_tide?.from_s ?? 0) - 120);
  let worldMs = tide && chain.start_tide ? hourOf(tide, 'ebb', intoS) : null;

  for (let isOver = false; !isOver;) {
    const life = liveOnce({
      content: field,
      chain,
      members,
      options,
      seed: seed + 1000 * play.lives,
      stored,
      play,
      ledger,
      worldMs,
      // P5: whoever loses the server in the first step of a chain with a window waits for the next tide and longer than it lives.
      mayFall: (where) =>
        restarts && !fallenIn.has(where) && !(chain.start_tide && where === chain.start),
    });
    if (worldMs !== null) worldMs += life.ticks * 100 + DOWN_MS;
    play.lives += 1;
    play.ticks += life.ticks;
    digests.push(life.digest);
    play.violations.push(...life.violations);
    stored = life.stored;
    if (life.fellIn !== null) fallenIn.add(life.fellIn);
    isOver = life.fellIn === null;
    if (life.violations.length > 0) break;
    if (life.ranOut) {
      play.problems.push('the chain did not come to its end');
      break;
    }
  }
  play.digest = digests.join('-');
  play.draughtsLeft = members.reduce(
    (sum, { inventory }) =>
      sum +
      inventory.items
        .filter(({ instanceId }) => instanceId.startsWith('draught-'))
        .reduce((all, { qty }) => all + qty, 0),
    0,
  );
  for (const { id } of members) {
    const paid = play.rewards.filter(({ characterId }) => characterId === id);
    const gold = paid.reduce((sum, { currency }) => sum + currency, 0);
    const booked = ledger.get(id) ?? 0;
    if (booked !== gold) play.problems.push(`${id}: ${booked} gold in the ledger, ${gold} paid`);
    if (new Set(paid.map(({ step }) => step)).size !== paid.length) {
      play.problems.push(`${id} was paid twice for a step`);
    }
  }
  return play;
}

interface LifeOptions {
  content: ContentBundle;
  chain: EventChain;
  members: Member[];
  options: ChainPlayOptions;
  seed: number;
  stored: Stored | null;
  play: ChainPlay;
  ledger: Map<string, number>;
  /** P5: the time of the world when it starts, null = nobody asks. */
  worldMs: number | null;
  mayFall(where: string): boolean;
}

/** One simulation from its start to the end of the chain, or to the moment the server falls. */
function liveOnce(life: LifeOptions) {
  const { content, chain, members, options, seed, play } = life;
  let stored = life.stored;
  let service: AutoCommitInventory | undefined;
  let hands: PartyHands | undefined;
  let fellIn: string | null = null;
  let current: PlayedStep | null = null;
  let startedAtMs = 0;
  let restingSinceMs: number | null = null;
  let quietSinceMs: number | null = null;
  const stepOfRun = new Map<number, string>();
  const zoneId = chain.zone;
  // The stand-in of the database counts its ids from one in every life: what an older one made needs another name.
  const ofThisLife = (item: InventorySnapshot['items'][number]) => ({
    ...item,
    instanceId: item.instanceId.startsWith(MADE_BY_DATABASE)
      ? `life-${play.lives}-${item.slot}`
      : item.instanceId,
  });

  const enter = (sim: Simulation): void => {
    service = autoCommitInventory(sim);
    hands = new PartyHands(sim, chain, members, options);
    const system = (type: string, payload: unknown) => sim.enqueue({ type, actor: null, payload });
    if (life.worldMs !== null) system(NPC_WALK_COMMANDS.worldClock, { epochMs: life.worldMs });
    system(SPAWN_COMMANDS.populate, { zoneId });
    system(EVENTS_COMMANDS.chainHold, { hold: true });
    if (stored) {
      const { state, atMs } = stored;
      system(EVENTS_COMMANDS.chainRestore, {
        chainId: chain.id,
        step: state.step,
        aftermath: state.aftermath?.id ?? null,
        aftermathLeftMs: Math.max(0, (state.aftermath?.untilMs ?? 0) - atMs),
        nextInMs: Math.max(0, state.nextAtMs - atMs),
        ageMs: 0,
      });
    }
    system(EVENTS_COMMANDS.chainHold, { hold: false });
    for (const { id, classId, at, progress, inventory } of members) {
      system(PRESENCE_COMMANDS.spawn, {
        characterId: id,
        name: id,
        classId,
        zoneId,
        position: { ...at, heading: 0 },
        progress,
        inventory: { ...inventory, items: inventory.items.map(ofThisLife) },
      });
    }
    for (const [i, at] of (options.bystanders ?? []).entries()) {
      system(PRESENCE_COMMANDS.spawn, {
        characterId: `bystander-${i}`,
        name: `bystander-${i}`,
        classId: 'class.warden',
        zoneId,
        position: { ...at, heading: 0 },
        progress: { level: options.level, xp: 0, sp: 0 },
      });
    }
    // The database: it writes at once and answers in the next tick.
    sim.bus.on('events.chain_changed', ({ chainId, saveId, awaited, state }) => {
      if (chainId !== chain.id) return;
      stored = { state, atMs: sim.clock.nowMs };
      if (awaited) system(EVENTS_COMMANDS.chainSaved, { chainId, saveId });
    });
  };

  const remember = (sim: Simulation): void => {
    for (const member of members) {
      const entity = findPlayerEntity(sim.world, member.id);
      const snapshot = service?.snapshotOf(member.id);
      if (snapshot) member.inventory = snapshot;
      if (entity === undefined) continue;
      const progress = progressOf(sim.world, content, entity);
      if (progress) {
        member.progress = { level: progress.level, xp: progress.xp, sp: progress.sp };
      }
      const { x, z } = sim.world.require(entity, Position);
      member.at = { x, z };
    }
  };

  const observe = (sim: Simulation, report: TickReport): void => {
    const { world, clock } = sim;
    for (const { command, result } of report.commands) {
      if (command.actor === null && !result.ok && command.type !== INVENTORY_COMMANDS.commit) {
        play.problems.push(`${command.type}: ${result.reason}`);
      }
    }
    for (const event of report.events) {
      if (event.type === 'events.phase_changed' && event.payload.eventId === chain.id) {
        const { phase, runId, step } = event.payload;
        if (step === undefined) continue;
        stepOfRun.set(runId, step);
        if (phase === 'running') {
          startedAtMs = clock.nowMs;
          current = {
            step,
            outcome: 'failure',
            seconds: 0,
            deaths: 0,
            lowest: 1,
            mostAlive: 0,
            quietS: 0,
          };
        } else if ((phase === 'success' || phase === 'failure') && current) {
          play.steps.push({
            ...current,
            outcome: phase,
            seconds: (clock.nowMs - startedAtMs) / 1000,
          });
          current = null;
        }
      } else if (event.type === 'events.reward_delivered') {
        const { runId, characterId, xp, currency, partial, inventoryFailed } = event.payload;
        const step = stepOfRun.get(runId) ?? '?';
        if (inventoryFailed) play.problems.push(`${characterId}: the gold of ${step} was lost`);
        play.rewards.push({ step, characterId, xp, currency, partial: partial === true });
      } else if (event.type === 'vitals.died') {
        if (world.has(event.payload.entity, EventMob)) play.kills += 1;
        else if (
          current &&
          members.some(({ id }) => findPlayerEntity(world, id) === event.payload.entity)
        )
          current.deaths += 1;
      }
    }
    if (current) {
      const alive = chainRunOf(world)?.mobsLeft ?? 0;
      current.mostAlive = Math.max(current.mostAlive, alive);
      quietSinceMs = alive > 0 ? null : (quietSinceMs ?? clock.nowMs);
      if (quietSinceMs !== null)
        current.quietS = Math.max(current.quietS, (clock.nowMs - quietSinceMs) / 1000);
      for (const { id } of members) {
        const entity = findPlayerEntity(world, id);
        if (entity === undefined || world.has(entity, Dead)) continue;
        const { hp, maxHp } = world.require(entity, Health);
        current.lowest = Math.min(current.lowest, hp / maxHp);
      }
    }
  };

  /** Whether the server falls now: once in the middle of every step and once while the aftermath lasts. */
  const falls = (sim: Simulation): string | null => {
    const run = chainRunOf(sim.world);
    if (run?.phase === 'running') {
      const { duration_s, until } = chain.steps[run.step]!;
      // T2: where the sea ends the step, `duration_s` is only a limit for a clock that jumped, and one alone may be done in less than a tenth of it.
      const middleMs = until ? 20_000 : (duration_s * 1000) / 10;
      const isMiddle = run.done > 0 || sim.clock.nowMs - startedAtMs > middleMs;
      return isMiddle && life.mayFall(run.step) ? run.step : null;
    }
    const isResting = run === null && chainStateOf(sim.world, chain.id)?.aftermath != null;
    return isResting && restingSinceMs !== null && life.mayFall('rest') ? 'rest' : null;
  };

  let isDone = false;
  const holder = { get: () => service };
  const invariants: Invariant[] = [
    ...DEFAULT_INVARIANTS,
    ...scenarioInvariants(content),
    ...createInventoryInvariants(holder),
  ];
  const result = runSimulation({
    ticks: LIMIT_S * 10,
    seed,
    tickMs: 100,
    content,
    modules: GAME_MODULES,
    invariants,
    maxViolations: 5,
    beforeTick(sim, tick) {
      if (tick === 1) return enter(sim);
      if (tick === 2) {
        for (const { id } of members) {
          const entity = findPlayerEntity(sim.world, id);
          if (entity !== undefined)
            sim.enqueue({
              type: LOCOMOTION_COMMANDS.setRun,
              actor: entity,
              payload: { run: true },
            });
          const { stones } = landOf(options);
          if (entity !== undefined && stones)
            sim.enqueue({
              type: DISCOVERY_COMMANDS.restore,
              actor: null,
              payload: { entity, waystones: stones, landmarks: [] },
            });
        }
      }
      hands?.act();
    },
    afterTick(sim, report) {
      observe(sim, report);
      for (const member of members) {
        const snapshot = service?.snapshotOf(member.id);
        if (snapshot) member.inventory = snapshot;
      }
    },
    stopWhen(sim) {
      const { world, clock } = sim;
      const state = chainStateOf(world, chain.id);
      const isResting =
        play.steps.length > 0 &&
        chainRunOf(world) === null &&
        state?.step === null &&
        pendingEventRewards(world).length === 0;
      if (!isResting) restingSinceMs = null;
      else restingSinceMs ??= clock.nowMs;
      if (options.only !== undefined && play.steps.length > 0) return (isDone = true);
      fellIn = falls(sim);
      if (fellIn !== null) {
        remember(sim);
        current = null;
        return true;
      }
      // A moment longer: what stays afterwards has begun, and the last reward lies in the bag.
      isDone = restingSinceMs !== null && clock.nowMs - restingSinceMs > 2000;
      if (isDone) {
        play.aftermath = state?.aftermath?.id ?? null;
        remember(sim);
      }
      return isDone;
    },
  });
  // Every member begins the next life with empty hands.
  for (const member of members) {
    const booked = (service?.ledgerOf(member.id) ?? [])
      .filter(({ reason }) => reason === 'event_reward')
      .reduce((sum, { currencyDelta }) => sum + currencyDelta, 0);
    life.ledger.set(member.id, (life.ledger.get(member.id) ?? 0) + booked);
    member.target = null;
    member.dodger = null;
    member.drinkAgainMs = 0;
    member.diedAtMs = null;
  }
  return { ...result, stored, fellIn, ranOut: !isDone && fellIn === null };
}
