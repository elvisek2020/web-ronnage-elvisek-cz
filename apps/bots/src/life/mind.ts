/**
 * M4.19 (docs/modules/bots.md, „Služba“): the mind of one bot of the life. Pure: what it sees comes in, one
 * intent comes out, time and randomness are injected. `life-bot.ts` carries the intents to the server.
 *
 * Order of every decision: death → real players come first → invasion → defence → the fight → own loot →
 * recovering → what it is doing → what to do next. Real players are always `!other.bot`.
 */
import type { Point, Random } from '@ronnage/loadtest/kit';
import type { Commons } from './commons';
import type { QuestStep } from './errand';
import { distance, type Ground, type LifeWorld, type Person } from './world';

export interface Creature extends Point {
  id: number;
  templateId: string;
  level: number;
  dead: boolean;
  /** Below full health. */
  hurt: boolean;
  /** Whom it fights, 0 = nobody. */
  targetId: number;
  /** Rare, or of an invasion: never for a bot. */
  special: boolean;
  /** Stands on ground that hurts: whoever goes for it burns. */
  burning: boolean;
}

export interface Other extends Point {
  id: number;
  bot: boolean;
  dead: boolean;
  targetId: number;
}

/** A drop only this bot may take now. */
export interface OwnDrop extends Point {
  id: number;
}

export type WalkStatus = 'none' | 'going' | 'arrived' | 'failed';
export type TalkStatus = 'none' | 'waiting' | 'open' | 'over';

export interface Sight {
  nowMs: number;
  own: Point & {
    id: number;
    level: number;
    dead: boolean;
    sitting: boolean;
    /** Share of health, 0–1. */
    hp: number;
  };
  others: readonly Other[];
  creatures: readonly Creature[];
  drops: readonly OwnDrop[];
  /** Creature it is attacking. */
  target: number | null;
  /** Casting, or the server walks it into range: everything of its own would end that. */
  casting: boolean;
  walk: WalkStatus;
  talk: TalkStatus;
  /** Shopping or a visit at a quest giver runs. */
  errand: boolean;
  /** Event id of an announced or running invasion. */
  invasion: string | null;
  /** R2.3: `chainPlaceKey` of an announced or running step of a chain; absent = none. */
  chain?: string | null;
  /** Instance id of a better piece in the bag, and of a draught it may drink now. */
  better: string | null;
  draught: string | null;
}

export type Intent =
  | { do: 'go'; x: number; z: number; run: boolean }
  /** Stops walking and fighting. */
  | { do: 'halt' }
  | { do: 'attack'; id: number }
  | { do: 'sit' }
  | { do: 'stand' }
  | { do: 'respawn' }
  | { do: 'pick'; id: number }
  | { do: 'talk'; npcId: string }
  | { do: 'bye' }
  | { do: 'errand'; what: 'shop' | 'quests' }
  | { do: 'use'; objectId: string }
  | { do: 'equip'; id: string }
  | { do: 'drink'; id: string };

type Doing =
  | { kind: 'pause'; untilMs: number }
  | { kind: 'go'; to: Point; run: boolean; then: Doing | null; tries: number; sent: boolean }
  | {
      kind: 'hunt';
      ground: Ground;
      only: ReadonlySet<string> | null;
      /** Quest objective it hunts for (`QuestStep`): the hunt ends with it. */
      objective: string | null;
      untilMs: number;
      empty: number;
    }
  | { kind: 'rest'; untilMs: number }
  | { kind: 'talk'; npcId: string; untilMs: number; asked: boolean; listening: boolean }
  | { kind: 'errand'; what: 'shop' | 'quests'; untilMs: number; begun: boolean }
  | { kind: 'use'; objectId: string; untilMs: number; begun: boolean }
  /** Out of somebody's way. */
  | { kind: 'away'; to: Point; tries: number; sent: boolean };

type HuntStep = Extract<QuestStep, { kind: 'hunt' }>;

export interface MindDeps {
  slot: number;
  world: LifeWorld;
  commons: Commons;
  /** Regions the admin chose; empty = all. */
  regions: () => readonly string[];
  /** What the bot could do for its quests now, best first. */
  questSteps: (sight: Sight) => readonly QuestStep[];
  random: Random;
}

/** Technical times of the conversation with the server, not of the behaviour. */
const RETRY_MS = 3_000;
const RESPAWN_RETRY_MS = 5_000;
const TALK_WAIT_MS = 25_000;
const ERRAND_MAX_MS = 180_000;
const USE_MAX_MS = 8_000;
const FIGHT_MAX_MS = 90_000;
/** A creature on burning ground: this near it is struck without a step, and this long it is waited for. */
const IN_REACH_M = 2;
const COMES_MS = 5_000;
const MAX_TRIES = 3;
/** Fruitless looks around on a ground before it is given up. */
const MAX_EMPTY = 4;
/** How often it does the next step of its quests right after the last one. */
const QUEST_GOES_ON = 0.6;

/** An event goes on around this place: it belongs to players, a bot neither goes nor stays there. */
const isEventAt = (
  sight: Pick<Sight, 'invasion' | 'chain'>,
  world: LifeWorld,
  at: Point,
): boolean =>
  [sight.invasion, sight.chain].some((event) => event != null && world.isInvaded(event, at));

export class LifeMind {
  private doing: Doing;
  private readonly avoid: { at: Point; untilMs: number }[] = [];
  private respawnAtMs: number | null = null;
  private retryAtMs = 0;
  private nextBlowMs = 0;
  private nextStrollMs = 0;
  private nextStrikeMs = 0;
  /** Attacks per creature: one it cannot get at is left alone. */
  private readonly strikes = new Map<number, number>();
  private fight: { id: number; sinceMs: number } | null = null;
  private recovering = false;
  /** Since when it waits for an attacker to leave burning ground. */
  private fireSinceMs: number | null = null;
  /** Tries to get out of the way before it sits down hurt. */
  private asides = 0;
  /** The last thing it did was for a quest: it rather goes on with it. */
  private onQuest = false;
  private readonly picks = new Map<number, number>();
  private nextPickMs = 0;
  private nextEquipMs = 0;
  private nextDrinkMs = 0;

  constructor(
    private readonly deps: MindDeps,
    nowMs: number,
  ) {
    this.doing = { kind: 'pause', untilMs: nowMs + this.ms(deps.world.rules.pause_s) };
  }

  /** What it is busy with (logs, tests). */
  get activity(): string {
    const { doing } = this;
    return doing.kind === 'go' && doing.then ? `go:${doing.then.kind}` : doing.kind;
  }

  /** May leave the game without looking strange or lingering after a fight. */
  get calm(): boolean {
    return this.fight === null && this.doing.kind !== 'hunt' && this.respawnAtMs === null;
  }

  private ms({ min, max }: { min: number; max: number }): number {
    return Math.round((min + this.deps.random() * (max - min)) * 1000);
  }

  private pause(nowMs: number): Doing {
    return { kind: 'pause', untilMs: nowMs + this.ms(this.deps.world.rules.pause_s) };
  }

  tick(sight: Sight): Intent | null {
    const { nowMs, own } = sight;
    const { commons, slot } = this.deps;
    if (!this.isHunting) commons.leaveBeginners(slot);
    if (own.dead) return this.dead(sight);
    this.respawnAtMs = null;
    this.trackFight(sight);
    const { doing } = this;
    commons.settle(slot, doing.kind === 'go' || doing.kind === 'away' ? doing.to : own);

    const yielding = this.giveWay(sight);
    if (yielding) return yielding.intent;
    if (this.doing.kind === 'away') return this.stepAway(sight, this.doing);
    if (sight.casting) return null;
    if (sight.target !== null) return this.fighting(sight);

    const loot = this.pickUp(sight);
    if (loot) return loot.intent;
    if (this.recover(sight)) {
      if (own.sitting || nowMs < this.retryAtMs) return null;
      this.retryAtMs = nowMs + RETRY_MS;
      return this.stepAside(sight) ?? { do: 'sit' };
    }
    this.asides = 0;
    if (
      sight.better !== null &&
      nowMs >= this.nextEquipMs &&
      (this.doing.kind === 'pause' || this.doing.kind === 'rest')
    ) {
      this.nextEquipMs = nowMs + RETRY_MS;
      return { do: 'equip', id: sight.better };
    }
    return this.step(sight);
  }

  // --- death and fights --------------------------------------------------------------------------

  private dead({ nowMs }: Sight): Intent | null {
    const { commons, slot, world } = this.deps;
    if (this.respawnAtMs === null) {
      commons.release(slot);
      this.fight = null;
      this.recovering = false;
      this.respawnAtMs = nowMs + this.ms(world.rules.death_pause_s);
      this.doing = { kind: 'pause', untilMs: this.respawnAtMs + this.ms(world.rules.pause_s) };
      return null;
    }
    if (nowMs < this.respawnAtMs) return null;
    this.respawnAtMs = nowMs + RESPAWN_RETRY_MS;
    return { do: 'respawn' };
  }

  private trackFight({ nowMs, target }: Sight): void {
    if (target !== null) {
      if (this.fight?.id !== target) this.fight = { id: target, sinceMs: nowMs };
      return;
    }
    if (this.fight === null) return;
    this.fight = null;
    this.deps.commons.release(this.deps.slot);
    this.nextBlowMs = nowMs + this.ms(this.deps.world.rules.kill_pause_s);
    this.nextStrollMs = nowMs + this.ms(this.deps.world.rules.pause_s);
  }

  private fighting({ nowMs, own, draught }: Sight): Intent | null {
    if (own.hp < this.deps.world.rules.rest_below_hp && draught && nowMs >= this.nextDrinkMs) {
      this.nextDrinkMs = nowMs + this.deps.world.drinkEveryMs;
      return { do: 'drink', id: draught };
    }
    if (!this.fight || nowMs - this.fight.sinceMs <= FIGHT_MAX_MS) return null;
    this.strikes.set(this.fight.id, MAX_TRIES);
    return { do: 'halt' };
  }

  // --- real players come first -------------------------------------------------------------------

  /** Null = nothing to give way to; `intent` null = it does, but there is nothing to send now. */
  private giveWay(sight: Sight): { intent: Intent | null } | null {
    const { nowMs, own, creatures, target } = sight;
    const { world } = this.deps;
    const { creature_m: creatureM, fight_m: fightM } = world.rules.yield;
    const players = sight.others.filter((other) => !other.bot);
    const engagedBy = (creature: Creature): Other | undefined =>
      players.find((p) => p.targetId === creature.id || creature.targetId === p.id);
    const beside = (at: Point): Other | undefined =>
      players.find((p) => distance(p, at) <= creatureM);
    const isAway = this.doing.kind === 'away';

    const prey = target === null ? undefined : creatures.find((c) => c.id === target);
    if (prey && !prey.dead) {
      const rival = engagedBy(prey);
      if (rival) return { intent: this.moveAway(sight, rival, true) };
      // Not touched yet, and somebody came near: it is theirs.
      if (!prey.hurt && prey.targetId !== own.id && beside(prey)) {
        this.nextBlowMs = nowMs + this.ms(world.rules.pause_s);
        return { intent: { do: 'halt' } };
      }
    }
    // Whoever only passes by, talks or sits in a settlement is in nobody's way.
    const idle = this.doing.kind === 'pause' || this.doing.kind === 'rest';
    if (!isAway && (target !== null || this.isHunting || (idle && world.townAt(own) === null))) {
      const fighter = players.find(
        (p) =>
          distance(p, own) <= fightM &&
          creatures.some(
            (c) => !c.dead && (c.targetId === p.id || (p.targetId === c.id && c.hurt)),
          ),
      );
      if (fighter) return { intent: this.moveAway(sight, fighter, true) };
    }
    if (isAway) return null;
    if (isEventAt(sight, world, own)) {
      return { intent: this.moveAway(sight, own, false) };
    }
    if (target === null && !sight.casting) {
      const attacker = creatures.find((c) => !c.dead && c.targetId === own.id);
      if (!attacker?.burning) this.fireSinceMs = null;
      if (attacker) {
        const rival = engagedBy(attacker) ?? beside(attacker);
        if (rival) return { intent: this.moveAway(sight, rival, true) };
        if (
          attacker.special ||
          attacker.level > own.level + 2 * world.rules.prey.above + 1 ||
          // It cannot get at it (over a river): better to go.
          (this.strikes.get(attacker.id) ?? 0) > 2 * MAX_TRIES
        ) {
          return { intent: this.moveAway(sight, attacker, false) };
        }
        this.recovering = false;
        if (attacker.burning && distance(attacker, own) > IN_REACH_M) {
          // It comes by itself; one that strikes from there is left alone.
          this.fireSinceMs ??= nowMs;
          return nowMs - this.fireSinceMs < COMES_MS
            ? { intent: null }
            : { intent: this.moveAway(sight, attacker, false) };
        }
        return { intent: this.strike(sight, attacker) };
      }
    }
    return null;
  }

  private get isHunting(): boolean {
    const { doing } = this;
    return doing.kind === 'hunt' || (doing.kind === 'go' && doing.then?.kind === 'hunt');
  }

  /**
   * Leaves whatever it does and walks off, `retreat_m` from `from` or farther. `remember` = stays away from
   * there for `away_s`.
   */
  private moveAway(sight: Sight, from: Point, remember: boolean): Intent | null {
    const { world, random, commons, slot } = this.deps;
    const { nowMs, own } = sight;
    const { retreat_m: retreatM, away_s: awayS } = world.rules.yield;
    commons.release(slot);
    this.recovering = false;
    if (remember) {
      this.avoid.push({ at: { x: from.x, z: from.z }, untilMs: nowMs + awayS * 1000 });
    }
    const spots: Point[] = [];
    for (let i = 0; i < 24; i++) {
      const spot = world.near(from, 2 * retreatM, random, retreatM + 5);
      if (
        spot &&
        distance(spot, from) >= retreatM &&
        world.safe(world.regionAt(spot), own.level) &&
        !this.isAvoided(spot, nowMs) &&
        !isEventAt(sight, world, spot)
      ) {
        spots.push(spot);
      }
    }
    // The nearest of them never leads past the player: the way there would be longer.
    spots.sort((a, b) => distance(a, own) - distance(b, own));
    const [to] = spots;
    if (!to) {
      // Nowhere to go: at least it stops.
      this.doing = this.pause(nowMs);
      return { do: 'halt' };
    }
    this.doing = { kind: 'away', to, tries: 0, sent: false };
    commons.settle(slot, to);
    return this.stepAway(sight, this.doing);
  }

  private stepAway(sight: Sight, doing: Extract<Doing, { kind: 'away' }>): Intent | null {
    const { nowMs, own, walk } = sight;
    if (!doing.sent) {
      if (nowMs < this.retryAtMs) return null;
      if (own.sitting) return { do: 'stand' };
      doing.sent = true;
      return { do: 'go', ...point(doing.to), run: true };
    }
    if (walk === 'going') return null;
    if (walk === 'arrived' || doing.tries >= MAX_TRIES) {
      this.doing = this.pause(nowMs);
      return null;
    }
    doing.tries++;
    doing.sent = false;
    this.retryAtMs = nowMs + 1000;
    return null;
  }

  private isAvoided(at: Point, nowMs: number): boolean {
    for (let i = this.avoid.length - 1; i >= 0; i--) {
      if (nowMs >= (this.avoid[i]?.untilMs ?? 0)) this.avoid.splice(i, 1);
    }
    return this.avoid.some((spot) => distance(spot.at, at) < this.deps.world.rules.yield.retreat_m);
  }

  // --- small things between ----------------------------------------------------------------------

  /** `intent` null = it is on the way to a drop. */
  private pickUp({ nowMs, own, drops, errand }: Sight): { intent: Intent | null } | null {
    if (errand) return null;
    const [drop] = drops
      .filter(({ id }) => (this.picks.get(id) ?? 0) < MAX_TRIES)
      .sort((a, b) => distance(a, own) - distance(b, own));
    if (!drop) {
      if (drops.length === 0) this.picks.clear();
      return null;
    }
    if (nowMs < this.nextPickMs) return { intent: null };
    if (own.sitting) return { intent: { do: 'stand' } };
    this.picks.set(drop.id, (this.picks.get(drop.id) ?? 0) + 1);
    this.nextPickMs = nowMs + 1000 + distance(drop, own) * 250;
    // The way to the drop replaces the running one.
    if (this.doing.kind === 'go') this.doing.sent = false;
    return { intent: { do: 'pick', id: drop.id } };
  }

  private recover({ own, errand }: Sight): boolean {
    const { rest_below_hp: below, rested_hp: rested } = this.deps.world.rules;
    if (errand) return false;
    if (own.hp < below) {
      this.recovering = true;
      if (this.doing.kind === 'go') this.doing.sent = false;
    } else if (own.hp >= rested) this.recovering = false;
    return this.recovering;
  }

  /** Hurt beside a person or a stone: a few steps first, it will sit there for a while. */
  private stepAside({ nowMs, own }: Sight): Intent | null {
    if (this.asides >= MAX_TRIES || !this.deps.world.isInTheWay(own)) return null;
    const to = this.restSpot(own, 25, 10);
    if (!to) return null;
    this.asides++;
    this.retryAtMs = nowMs + 1000 + distance(to, own) * 250;
    return { do: 'go', ...point(to), run: false };
  }

  /** A spot to sit on `min … max` metres from `at`, out of the way of players. */
  private restSpot(at: Point, max: number, min: number): Point | null {
    const { world, random } = this.deps;
    for (let i = 0; i < 8; i++) {
      const spot = world.near(at, max, random, min);
      if (spot && !world.isInTheWay(spot)) return spot;
    }
    return null;
  }

  // --- activities --------------------------------------------------------------------------------

  private step(sight: Sight): Intent | null {
    const { nowMs, own } = sight;
    const { doing } = this;
    switch (doing.kind) {
      case 'pause':
        if (nowMs < doing.untilMs) return null;
        this.doing = this.plan(sight);
        return null;
      case 'away':
        return this.stepAway(sight, doing);
      case 'go': {
        if (!doing.sent) {
          if (nowMs < this.retryAtMs) return null;
          if (own.sitting) return { do: 'stand' };
          doing.sent = true;
          return { do: 'go', ...point(doing.to), run: doing.run };
        }
        if (sight.walk === 'going') return null;
        if (sight.walk === 'arrived') {
          this.doing = doing.then ?? this.pause(nowMs);
          // Somebody was faster: a quiet place is somewhere else.
          if (doing.then === null && this.isCrowded(sight, own)) this.doing = this.plan(sight);
          return null;
        }
        if (++doing.tries > MAX_TRIES) this.doing = this.pause(nowMs);
        doing.sent = false;
        this.retryAtMs = nowMs + 1000 + Math.round(this.deps.random() * RETRY_MS);
        return null;
      }
      case 'hunt':
        return this.stepHunt(sight, doing);
      case 'rest':
        if (nowMs >= doing.untilMs || this.isCrowded(sight, own)) {
          this.doing = this.pause(nowMs);
          return null;
        }
        if (own.sitting || nowMs < this.retryAtMs) return null;
        this.retryAtMs = nowMs + RETRY_MS;
        return { do: 'sit' };
      case 'talk':
        if (!doing.asked) {
          if (own.sitting) return { do: 'stand' };
          doing.asked = true;
          doing.untilMs = nowMs + TALK_WAIT_MS;
          return { do: 'talk', npcId: doing.npcId };
        }
        if (sight.talk === 'open' && !doing.listening) {
          doing.listening = true;
          doing.untilMs = nowMs + this.ms(this.deps.world.rules.talk_s);
          return null;
        }
        if (sight.talk !== 'over' && nowMs < doing.untilMs) return null;
        this.doing = this.pause(nowMs);
        return sight.talk === 'over' ? null : { do: 'bye' };
      case 'errand':
        if (!doing.begun) {
          if (own.sitting) return { do: 'stand' };
          doing.begun = true;
          doing.untilMs = nowMs + ERRAND_MAX_MS;
          return { do: 'errand', what: doing.what };
        }
        if (sight.errand && nowMs < doing.untilMs) return null;
        this.doing = this.pause(nowMs);
        return sight.errand ? { do: 'halt' } : null;
      case 'use':
        if (!doing.begun) {
          if (own.sitting) return { do: 'stand' };
          doing.begun = true;
          doing.untilMs = nowMs + USE_MAX_MS;
          return { do: 'use', objectId: doing.objectId };
        }
        if (nowMs >= doing.untilMs) this.doing = this.pause(nowMs);
        return null;
    }
  }

  private stepHunt(sight: Sight, doing: Extract<Doing, { kind: 'hunt' }>): Intent | null {
    const { nowMs, own } = sight;
    const { world, random } = this.deps;
    if (nowMs >= doing.untilMs || this.isCrowded(sight, own)) {
      this.doing = this.pause(nowMs);
      return null;
    }
    if (nowMs >= this.nextBlowMs) {
      const { objective } = doing;
      const isOpen = (step: QuestStep) => step.kind === 'hunt' && step.objective === objective;
      if (objective !== null && !this.deps.questSteps(sight).some(isOpen)) {
        this.doing = this.pause(nowMs);
        return null;
      }
      const prey = this.prey(sight, doing);
      if (prey) {
        doing.empty = 0;
        return this.strike(sight, prey);
      }
    }
    // Between two creatures, or without any: a few steps, then it looks around again.
    if (nowMs < this.nextStrollMs) return null;
    this.nextStrollMs = nowMs + 2 * this.ms(world.rules.pause_s);
    if (nowMs >= this.nextBlowMs) doing.empty++;
    const spot = doing.empty > MAX_EMPTY ? null : world.spotIn(doing.ground, random);
    this.doing =
      spot === null || this.isAvoided(spot, nowMs)
        ? this.pause(nowMs)
        : { kind: 'go', to: spot, run: false, then: doing, tries: 0, sent: false };
    return null;
  }

  /** The nearest free creature of its level that no real player and no other bot has an eye on. */
  private prey(
    { nowMs, own, creatures, others }: Sight,
    { ground, only }: Extract<Doing, { kind: 'hunt' }>,
  ): Creature | null {
    const { world, commons, slot } = this.deps;
    const { prey, sight_m: sightM, leave_creatures: leave } = world.rules;
    const { creature_m: creatureM } = world.rules.yield;
    const free = creatures.filter(
      (c) =>
        !c.dead &&
        !c.special &&
        !c.burning &&
        !c.hurt &&
        c.targetId === 0 &&
        c.level >= own.level - prey.below &&
        c.level <= own.level + prey.above &&
        distance(c, own) <= sightM &&
        Math.abs(c.x - ground.x) <= ground.halfW + sightM / 2 &&
        Math.abs(c.z - ground.z) <= ground.halfD + sightM / 2 &&
        !commons.isTaken(slot, c.id, nowMs) &&
        (this.strikes.get(c.id) ?? 0) < MAX_TRIES &&
        others.every(
          (other) =>
            other.targetId !== c.id && (other.bot || other.dead || distance(other, c) > creatureM),
        ),
    );
    if (free.length <= leave) return null;
    return (
      free
        .filter((c) => only === null || only.has(c.templateId))
        .sort((a, b) => distance(a, own) - distance(b, own))[0] ?? null
    );
  }

  private strike({ nowMs, own }: Sight, creature: Creature): Intent | null {
    const { commons, slot } = this.deps;
    if (own.sitting) return { do: 'stand' };
    if (nowMs < this.nextStrikeMs || !commons.claim(slot, creature.id, nowMs)) return null;
    this.nextStrikeMs = nowMs + 1000;
    if (this.strikes.size > 100) this.strikes.clear();
    this.strikes.set(creature.id, (this.strikes.get(creature.id) ?? 0) + 1);
    if (this.doing.kind === 'go') this.doing.sent = false;
    return { do: 'attack', id: creature.id };
  }

  private isCrowded(sight: Sight, at: Point): boolean {
    const { radius_m: radiusM, max } = this.deps.world.rules.crowd;
    const real = sight.others.filter((o) => !o.bot && distance(o, at) <= radiusM).length;
    return real + this.deps.commons.around(this.deps.slot, at, radiusM) >= max;
  }

  // --- what next ---------------------------------------------------------------------------------

  private plan(sight: Sight): Doing {
    const { random, world } = this.deps;
    const weights: Record<string, number> = { ...world.rules.activities };
    const goesOn = this.onQuest && random() < QUEST_GOES_ON;
    this.onQuest = false;
    const next = goesOn && weights.quest ? this.choose('quest', sight) : null;
    if (next) return next;
    // One after another by weight until something is possible.
    for (;;) {
      const entries = Object.entries(weights);
      const total = entries.reduce((sum, [, weight]) => sum + weight, 0);
      if (!(total > 0)) return this.pause(sight.nowMs);
      let roll = random() * total;
      const [name] = entries.find(([, weight]) => (roll -= weight) < 0) ?? entries[0] ?? ['rest'];
      const next = this.choose(name as keyof typeof world.rules.activities, sight);
      if (next) return next;
      weights[name] = 0;
    }
  }

  private choose(what: keyof LifeWorld['rules']['activities'], sight: Sight): Doing | null {
    const { world, random } = this.deps;
    const { nowMs, own } = sight;
    const { rules } = world;
    switch (what) {
      case 'hunt': {
        const grounds = world.grounds.filter(
          (g) =>
            g.level !== null &&
            g.level >= own.level - rules.prey.below &&
            g.level <= own.level + rules.prey.above &&
            // A herd of its level with a stronger hunter in it is no place for one alone.
            g.danger <= own.level + rules.prey.above &&
            this.isAllowed(g.region) &&
            world.suits(g.region, own.level),
        );
        // Grown out of the region it is in: one long walk to the nearest that fits.
        const ground =
          this.nearby(grounds, own) ??
          [...grounds].sort((a, b) => distance(a, own) - distance(b, own))[0];
        if (!ground) return null;
        return this.huntOn({ ground, only: null, objective: null }, sight);
      }
      case 'walk': {
        const place = this.nearby(
          world.places.filter(
            (p) => this.mayVisit(p, sight) && distance(p, own) > rules.yield.fight_m,
          ),
          own,
        );
        const to = place && world.near(place, 6, random, 1);
        return to ? this.go(to, null, sight) : null;
      }
      case 'rest': {
        const stays = !this.isCrowded(sight, own) && !world.isInTheWay(own);
        const to = stays ? own : this.restSpot(own, 50, 25);
        const rest: Doing = { kind: 'rest', untilMs: nowMs + this.ms(rules.rest_s) };
        if (!to || this.isAvoided(to, nowMs) || this.isCrowded(sight, to)) return null;
        return to === own ? rest : this.go(to, rest, sight);
      }
      case 'home': {
        const town = this.nearby(
          world.towns.filter((t) => this.mayVisit(t, sight)),
          own,
        );
        const to = town && this.restSpot(town, 24, 4);
        if (!to || this.isCrowded(sight, to)) return null;
        return this.go(to, { kind: 'rest', untilMs: nowMs + this.ms(rules.rest_s) }, sight);
      }
      case 'talk':
        return this.approach(this.nearby(this.peopleFor(sight), own), sight, (person) => ({
          kind: 'talk',
          npcId: person.npcId,
          untilMs: 0,
          asked: false,
          listening: false,
        }));
      case 'shop': {
        // The nearest trader is the one the errand goes to.
        const [trader] = this.peopleFor(sight)
          .filter((person) => person.trader)
          .sort((a, b) => distance(a, own) - distance(b, own));
        return this.approach(trader ?? null, sight, () => errand('shop'));
      }
      case 'quest':
        for (const step of this.deps.questSteps(sight)) {
          const doing = this.follow(step, sight);
          if (!doing) continue;
          this.onQuest = true;
          return doing;
        }
        return null;
    }
  }

  private follow(step: QuestStep, sight: Sight): Doing | null {
    const { world } = this.deps;
    const { own } = sight;
    if (step.kind === 'visit' || step.kind === 'talk') {
      if (!this.mayVisit(step.person, sight)) return null;
      return this.approach(step.person, sight, ({ npcId }) =>
        step.kind === 'visit'
          ? errand('quests')
          : { kind: 'talk', npcId, untilMs: 0, asked: false, listening: false },
      );
    }
    if (step.kind === 'hunt') {
      const { ground } = step;
      return this.isAllowed(ground.region) &&
        world.suits(ground.region, own.level) &&
        distance(ground, own) <= world.rules.trip_m
        ? this.huntOn(step, sight)
        : null;
    }
    const at = { ...point(step), region: world.regionAt(step), town: world.townAt(step) };
    if (!this.mayVisit(at, sight)) return null;
    const to = world.near(step, step.kind === 'use' ? 1.5 : 5, this.deps.random);
    return to
      ? this.go(
          to,
          step.kind === 'use'
            ? { kind: 'use', objectId: step.objectId, untilMs: 0, begun: false }
            : null,
          sight,
        )
      : null;
  }

  private huntOn(
    { ground, only, objective }: Pick<HuntStep, 'ground' | 'only'> & { objective: string | null },
    sight: Sight,
  ): Doing | null {
    const { world, random } = this.deps;
    const { nowMs, own } = sight;
    const spot = world.spotIn(ground, random);
    if (!spot || this.isAvoided(spot, nowMs) || this.isCrowded(sight, spot)) return null;
    if (isEventAt(sight, world, spot)) return null;
    // Last: whoever gets a turn here really goes.
    const { beginners } = world.rules;
    if (beginners && world.isForBeginners(spot)) {
      if (!this.deps.commons.huntWithBeginners(this.deps.slot, beginners.hunters)) return null;
    }
    const travelMs = (distance(spot, own) / 4) * 1000;
    return this.go(
      spot,
      {
        kind: 'hunt',
        ground,
        only,
        objective,
        untilMs: nowMs + travelMs + this.ms(world.rules.hunt_s),
        empty: 0,
      },
      sight,
    );
  }

  /** Walks near a person; the last metres belong to the conversation. */
  private approach(
    person: Person | null,
    sight: Sight,
    then: (person: Person) => Doing,
  ): Doing | null {
    const { world, random } = this.deps;
    if (!person || this.isCrowded(sight, person)) return null;
    const next = then(person);
    if (distance(person, sight.own) <= world.approachM / 2) return next;
    const to = world.near(person, 9, random, 3);
    return to ? this.go(to, next, sight) : null;
  }

  private go(to: Point, then: Doing | null, sight: Sight): Doing {
    const { random, world, commons, slot } = this.deps;
    commons.settle(slot, to);
    // A short way is never worth running.
    const run = distance(to, sight.own) > 15 && random() < world.rules.run_share;
    return { kind: 'go', to: point(to), run, then, tries: 0, sent: false };
  }

  private peopleFor(sight: Sight): Person[] {
    return this.deps.world.people.filter((person) => this.mayVisit(person, sight));
  }

  private isAllowed(region: string | null): boolean {
    const chosen = this.deps.regions();
    return chosen.length === 0 || (region !== null && chosen.includes(region));
  }

  /** Settlements are open to every bot, everything else only in the chosen regions. */
  private mayVisit(
    at: { x: number; z: number; region: string | null; town: string | null },
    sight: Sight,
  ): boolean {
    const { world } = this.deps;
    return (
      (at.town !== null || this.isAllowed(at.region)) &&
      world.safe(at.region, sight.own.level) &&
      distance(at, sight.own) <= world.rules.trip_m &&
      !this.isAvoided(at, sight.nowMs) &&
      !isEventAt(sight, world, at) &&
      !this.isCrowded(sight, at)
    );
  }

  /** Random one, near ones more often. */
  private nearby<T extends Point>(list: readonly T[], own: Point): T | null {
    const inReach = list.filter((at) => distance(at, own) <= this.deps.world.rules.trip_m);
    const weights = inReach.map((at) => 1 / (120 + distance(at, own)));
    let roll = this.deps.random() * weights.reduce((sum, weight) => sum + weight, 0);
    return inReach.find((_, i) => (roll -= weights[i] ?? 0) < 0) ?? inReach.at(-1) ?? null;
  }
}

const point = ({ x, z }: Point): Point => ({ x, z });

const errand = (what: 'shop' | 'quests'): Doing => ({
  kind: 'errand',
  what,
  untilMs: 0,
  begun: false,
});
