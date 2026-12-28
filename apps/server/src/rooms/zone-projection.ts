import type { ContentBundle } from '@ronnage/content-schema';
import { lootKey, mobKey, playerKey } from '@ronnage/protocol';
import {
  AutoAttack,
  Casting,
  Dead,
  type EntityId,
  Health,
  hpPercent,
  isDormant,
  isMoving,
  isSitting,
  Level,
  Mob,
  Position,
  type SimEvents,
  Target,
  type World,
} from '@ronnage/sim';
import { castProjectionOf } from './skill-messages';
import { type LootState, MobState, PlayerState, type ZoneState } from './zone-state';

/**
 * Projection of the sim into `state.players` and `state.mobs`: creates their entries, copies after every step what changed and
 * finds the entry of an entity. Everything else about them (what is worn, the answer, an event creature) is written by the feature
 * it belongs to, into the same entries.
 *
 * It runs for every creature of the zone in every tick, so it compares component OBJECTS before it looks inside: a module never
 * changes a component in place, it always puts a new object there (`world.add`). The same object = nothing in it changed.
 */

/**
 * What was copied into an entry last. Quantised Schema fields read back the dequantised value, so a change is detected against
 * these numbers, never against the entry: comparing with it would mark every position dirty in every tick.
 */
interface Projected<S> {
  readonly entity: EntityId;
  /** The entry in the state, the same object for as long as the entity is in the zone. */
  readonly state: S;
  /** The components `x`, `z`, `heading` and `hpPct` were taken from (undefined = not looked at yet). */
  position: Position | undefined;
  health: Health | undefined;
  /** The cast `casting` and `castMs` were taken from. */
  cast: Casting | undefined;
  x: number;
  z: number;
  heading: number;
  moving: boolean;
  hpPct: number;
  dead: boolean;
  casting: string;
  castMs: number;
  targetId: number;
}

interface ProjectedPlayer extends Projected<PlayerState> {
  level: number;
  /** M4.8: others see the posture; never true together with `dead`. */
  sitting: boolean;
}

interface ProjectedMob extends Projected<MobState> {
  /** M4.18: it slept (`isDormant`) and stood still when it was projected last. Most of the creatures of the zone do. */
  asleep: boolean;
}

/** What the sim does not know about a new character. */
export interface PlayerExtras {
  /** M4.3 (ADR 0015 §5): encoded appearance, static. */
  readonly appearance: string;
  /** M4.19: a bot of the server, static. */
  readonly bot: boolean;
  /** Level while the sim has none (the one of the record). */
  readonly level: number;
}

/** `PlayerState.level` of an entity (uint8): the sim's Level, `fallback` without one. */
export function levelOf(world: World, entity: EntityId, fallback: number): number {
  return byteOf(world.get(entity, Level)?.level ?? fallback);
}

const byteOf = (level: number): number => Math.min(255, Math.max(0, Math.trunc(level)));

/** `hpPct` of an entity; `fallbackPct` when it has no Health (yet). */
function hpPctOf(health: Health | undefined, dead: boolean, fallbackPct: number): number {
  if (dead) return 0;
  return health ? hpPercent(health.hp, health.maxHp) : fallbackPct;
}

export class ZoneProjection {
  /** From `player_entered` to `player_left`. */
  private readonly players = new Map<EntityId, ProjectedPlayer>();
  /** From `mob_spawned` to `mob_removed`. */
  private readonly mobs = new Map<EntityId, ProjectedMob>();
  /** M4.19: entities of bots, not in `state.playerCount`. */
  private readonly bots = new Set<EntityId>();

  constructor(
    private readonly world: World,
    private readonly content: Pick<ContentBundle, 'mobs'>,
    private readonly state: ZoneState,
  ) {}

  /** A new character. Invisible to every client until AOI adds it to their views (same tick, post_update). */
  playerEntered(event: SimEvents['presence.player_entered'], extras: PlayerExtras): void {
    const { entity, name, classId, x, z, heading } = event;
    // `vitals` and `progression` subscribed before the room: Health and Level already exist (absent: full until projected).
    const dead = this.world.has(entity, Dead);
    const hpPct = hpPctOf(this.world.get(entity, Health), dead, 100);
    const level = levelOf(this.world, entity, extras.level);
    const state = new PlayerState({
      id: entity,
      name,
      classId,
      x,
      z,
      heading,
      moving: false,
      level,
      hpPct,
      dead,
      sitting: false, // M4.8: a spawned character always stands (posture is never persisted)
      appearance: extras.appearance,
      // M5: set from the spawn inventory / equipment events by zone-inventory.ts (writer W2).
      weapon: '',
      offhand: '',
      casting: '',
      castMs: 0,
      targetId: 0,
      bot: extras.bot,
    });
    this.state.players.set(playerKey(entity), state);
    const last = { ...freshOf(entity, state, event), hpPct, dead, level, sitting: false };
    this.players.set(entity, last);
    if (extras.bot) this.bots.add(entity);
    this.countPlayers();
  }

  /** Deleting the entry removes it from every client's view. */
  playerLeft(entity: EntityId): void {
    this.state.players.delete(playerKey(entity));
    this.players.delete(entity);
    this.bots.delete(entity);
    this.countPlayers();
  }

  /** A new creature: static fields from the content template. False = the content has no such template. */
  mobSpawned(event: SimEvents['spawn.mob_spawned']): boolean {
    const { entity, templateId, x, z, heading } = event;
    const { mobs } = this.content;
    const template = Object.hasOwn(mobs, templateId) ? mobs[templateId] : undefined;
    if (!template) return false;
    const dead = this.world.has(entity, Dead);
    const hpPct = hpPctOf(this.world.get(entity, Health), dead, 100);
    // PV1: it may have the level of whoever called it.
    const own = this.world.get(entity, Mob)?.level;
    const state = new MobState({
      id: entity,
      templateId,
      nameKey: template.name_key,
      level: Math.min(255, Math.max(0, own ?? template.level)),
      model: template.appearance.model,
      color: template.appearance.color,
      scale: template.appearance.scale,
      x,
      z,
      heading,
      moving: false,
      hpPct,
      dead,
      aggressive: template.ai.type === 'aggressive',
      targetId: 0,
      rare: template.rank === 'rare',
      casting: '',
      castMs: 0,
      // M5.1: set to true by ZoneEvents on `events.mob_spawned` (same tick).
      eventMob: false,
    });
    this.state.mobs.set(mobKey(entity), state);
    this.mobs.set(entity, { ...freshOf(entity, state, event), hpPct, dead, asleep: false });
    return true;
  }

  /** The corpse is gone: deleting the entry removes it from every client's view. */
  mobRemoved(entity: EntityId): void {
    this.state.mobs.delete(mobKey(entity));
    this.mobs.delete(entity);
  }

  /** The Schema entry of a player, mob or (M5) ground drop; ids are unique across the three. */
  entryOf(entity: EntityId): PlayerState | MobState | LootState | undefined {
    const known = this.mobs.get(entity) ?? this.players.get(entity);
    return known ? known.state : this.state.loot.get(lootKey(entity));
  }

  /** After a step: every player of the zone, also those nobody sees. The order of the fields is the order in the patch. */
  projectPlayers(): void {
    const { world } = this;
    for (const last of this.players.values()) {
      const { entity, state } = last;
      this.projectBody(last);
      const level = levelOf(world, entity, last.level);
      if (last.level !== level) state.level = last.level = level;
      const sitting = isSitting(world, entity);
      if (last.sitting !== sitting) state.sitting = last.sitting = sitting;
      this.projectCast(last);
      const targetId = world.get(entity, Target)?.entity ?? 0;
      if (last.targetId !== targetId) state.targetId = last.targetId = targetId;
    }
  }

  /** The same for creatures; returns the number of living ones (metric). */
  projectMobs(): number {
    const { world } = this;
    let alive = 0;
    for (const last of this.mobs.values()) {
      const { entity, state } = last;
      const dormant = isDormant(world, entity);
      // Whoever sleeps on with the same components has nothing new to show.
      if (
        !dormant ||
        !last.asleep ||
        last.position !== world.get(entity, Position) ||
        last.health !== world.get(entity, Health)
      ) {
        this.projectBody(last);
        // M4.5.md §3.3: whom it auto-attacks, 0 = nobody. While it casts, `features/fights/zone-aims.ts` writes the field too:
        // compared is what the sim said last, never the entry.
        const targetId = world.get(entity, AutoAttack)?.target ?? 0;
        if (last.targetId !== targetId) state.targetId = last.targetId = targetId;
        this.projectCast(last);
        last.asleep = dormant && !last.moving;
      }
      if (!last.dead) alive++;
    }
    return alive;
  }

  /** Position, `isMoving`, `hpPercent` and `Dead`; assigns only what changed. */
  private projectBody(last: Projected<PlayerState | MobState>): void {
    const { world } = this;
    const { entity, state } = last;
    const position = world.get(entity, Position);
    if (!position) return;
    if (last.position !== position) {
      last.position = position;
      if (last.x !== position.x) state.x = last.x = position.x;
      if (last.z !== position.z) state.z = last.z = position.z;
      if (last.heading !== position.heading) state.heading = last.heading = position.heading;
    }
    const moving = isMoving(world, entity);
    if (last.moving !== moving) state.moving = last.moving = moving;
    const health = world.get(entity, Health);
    const dead = world.has(entity, Dead);
    if (last.health !== health || last.dead !== dead) {
      last.health = health;
      const hpPct = hpPctOf(health, dead, last.hpPct);
      if (last.hpPct !== hpPct) state.hpPct = last.hpPct = hpPct;
      if (last.dead !== dead) state.dead = last.dead = dead;
    }
  }

  /** M7 (M7.md §8.2): others see a cast bar. */
  private projectCast(last: Projected<PlayerState | MobState>): void {
    const cast = this.world.get(last.entity, Casting);
    if (last.cast === cast) return;
    last.cast = cast;
    const { casting, castMs } = castProjectionOf(cast ?? null);
    if (last.casting !== casting) last.state.casting = last.casting = casting;
    if (last.castMs !== castMs) last.state.castMs = last.castMs = castMs;
  }

  /** `state.playerCount`: characters of real players (M4.19: bots do not count); `characterCount`: everybody. */
  private countPlayers(): void {
    this.state.characterCount = this.state.players.size;
    this.state.playerCount = this.state.players.size - this.bots.size;
  }
}

/** All that a new entry of either kind starts with; no component was looked at yet, so the first step compares every number. */
function freshOf<S>(
  entity: EntityId,
  state: S,
  { x, z, heading }: Position,
): Omit<Projected<S>, 'hpPct' | 'dead'> {
  return {
    entity,
    state,
    position: undefined,
    health: undefined,
    cast: undefined,
    x,
    z,
    heading,
    moving: false,
    casting: '',
    castMs: 0,
    targetId: 0,
  };
}
