/** What every companion does in one tick (docs/milestones/D2.md §3). */
import type { EntityId, SimContext, SystemDef, World } from '../../core';
import { encounterStateOf } from '../encounters';
import { dropsToFetch, HELPER_REACH_M, autoLootEnabled } from '../loot';
import { marksAround, wayOutBeside } from '../marks';
import { isMoving, MovePath } from '../movement';
import { Player } from '../presence';
import { InZone, navGridFor, Position, type NavGrid, type Point2 } from '../spatial';
import { isAlive, isInCombat } from '../vitals';
import { hasCompany } from './api';
import { mayHaveHim } from './commands';
import {
  APPEARS_WITHIN_M,
  follow,
  goTo,
  halt,
  hurry,
  metresBetween,
  SEARCH_EVERY_MS,
  turnUp,
} from './follow';
import { gridNow, groundFor, isOpen, placeBehind, refusalAt, type CompanionGround } from './ground';
import { giveFood, watchFight } from './food';
import { throwPebble } from './pebble';
import {
  comeOnFoot,
  companionsStateOf,
  freshSearch,
  removeBody,
  sendHome,
  tell,
  type CompanionsState,
  type Walk,
} from './state';
import { COMPANIONS_SYSTEMS } from './types';

/** Everything one thought about one companion needs. */
interface Moment {
  readonly ctx: SimContext;
  readonly state: CompanionsState;
  readonly walk: Walk;
  readonly zoneId: string;
  readonly ground: CompanionGround;
  readonly grid: NavGrid;
  readonly friendAt: Position;
}

/** Somewhere behind his friend. False = nothing around is open to him, he tries again. */
function appear({ ctx, state, walk, zoneId, grid, friendAt }: Moment): boolean {
  const { clock, content } = ctx;
  if (clock.nowMs < walk.search.nextAtMs) return false;
  const nav = navGridFor(content, zoneId);
  const at = placeBehind(nav, grid, friendAt, APPEARS_WITHIN_M);
  walk.search = { ...freshSearch(), nextAtMs: clock.nowMs + SEARCH_EVERY_MS };
  if (!at) return false;
  const heading = Math.atan2(friendAt.x - at.x, friendAt.z - at.z);
  turnUp(ctx, state, walk, zoneId, { ...at, heading });
  return true;
}

/** His friend is on ground he does not enter: he stands outside, wherever he is. After a journey there he is nowhere near and not to be seen. */
function stayOut(
  { ctx, state, walk, friendAt }: Moment,
  refusal: string,
  hasJumped: boolean,
): void {
  const own = walk.entity === null ? undefined : ctx.world.get(walk.entity, Position);
  if (hasJumped && own && metresBetween(own, friendAt) > state.rules.follow.lost_m) {
    removeBody(ctx, walk);
  }
  if (walk.mood === 'stays_out' && walk.refusal === refusal) return;
  const isNew = walk.mood !== 'stays_out';
  walk.mood = 'stays_out';
  walk.refusal = refusal;
  walk.fetches = null;
  if (walk.entity !== null) halt(ctx, walk, walk.entity);
  tell(ctx, walk, isNew ? 'refuses' : undefined);
}

/** The ground is over: he goes on, or turns up when he had no place at all. */
function comeBack(moment: Moment): void {
  const { ctx, state, walk, friendAt } = moment;
  const own = walk.entity === null ? undefined : ctx.world.get(walk.entity, Position);
  if (own && metresBetween(own, friendAt) > state.rules.follow.lost_m) {
    return comeOnFoot(ctx, state, walk);
  }
  if (!own && !appear(moment)) return;
  walk.mood = 'with';
  walk.refusal = null;
  walk.search = freshSearch();
  tell(ctx, walk, 'back');
}

/** The fight of his friend: he keeps off its middle. */
function keepOff({ ctx, state, walk, grid }: Moment, entity: EntityId, middle: Point2): void {
  const own = ctx.world.require(entity, Position);
  const {
    waits_off_m: offM,
    follow: { near_m },
  } = state.rules;
  const metres = metresBetween(own, middle);
  if (metres >= offM) {
    if (ctx.world.has(entity, MovePath)) halt(ctx, walk, entity);
    return;
  }
  const [dx, dz] = metres > 0 ? [(own.x - middle.x) / metres, (own.z - middle.z) / metres] : [0, 1];
  hurry(ctx, state, entity, walk.friend);
  // Not free: he stands where he is.
  const out = offM + near_m;
  goTo(ctx, walk, entity, grid, { x: middle.x + dx * out, z: middle.z + dz * out });
}

/** Goes for what lies around while his friend stands. True = he is busy with it. */
function bring({ ctx, state, walk, grid }: Moment, entity: EntityId): boolean {
  const { world } = ctx;
  const { friend, leaves } = walk;
  const stands = !isMoving(world, friend) && isAlive(world, friend);
  const drops =
    stands && autoLootEnabled(world, friend)
      ? dropsToFetch(ctx, friend, state.rules.bring_m).filter(
          (drop) => !leaves.has(drop.entity) && isOpen(grid, drop),
        )
      : [];
  if (!stands) leaves.clear();
  const own = world.require(entity, Position);
  const nearest = drops.sort(
    (a, b) => metresBetween(own, a) - metresBetween(own, b) || a.entity - b.entity,
  )[0];
  const drop = drops.find((one) => one.entity === walk.fetches) ?? nearest;
  if (!drop) {
    if (walk.fetches !== null) walk.search = { ...freshSearch(), nextAtMs: walk.search.nextAtMs };
    walk.fetches = null;
    return false;
  }
  if (walk.fetches !== drop.entity) {
    walk.fetches = drop.entity;
    walk.search = freshSearch();
  }
  if (metresBetween(own, drop) <= HELPER_REACH_M) {
    // `loot.auto_pickup` of this tick, or the first one the bag is free in.
    halt(ctx, walk, entity);
    return true;
  }
  hurry(ctx, state, entity, friend);
  const result = goTo(ctx, walk, entity, grid, drop);
  // No way there, or one that ends too far from it.
  if (result !== 'there' || !(world.has(entity, MovePath) || walk.search.goal === null)) {
    leaves.add(drop.entity);
    walk.fetches = null;
    walk.search = freshSearch();
  }
  return true;
}

/** Longest way out of a mark he takes (m), and how far behind its edge he stands: with less he seems to have a foot in it. */
const STEPS_OUT_M = 12;
const BEHIND_EDGE_M = 0.6;

/**
 * Nothing hits him, but whoever shouts „Uhni!“ does not stand in it himself: he steps out of a mark that is drawn for his friend, looks once at each, and stands
 * outside until it is over. True = he is busy with it.
 */
function stepAside({ ctx, state, walk, grid }: Moment, entity: EntityId): boolean {
  const { world } = ctx;
  const { friend, marks } = walk;
  for (const mark of marks) if (!world.exists(mark)) marks.delete(mark);
  const own = world.require(entity, Position);
  const news = marksAround(ctx, friend, own).filter((mark) => !marks.has(mark));
  if (news.length > 0) {
    for (const mark of news) marks.add(mark);
    const walkable = (at: Point2) => isOpen(grid, at);
    const out = wayOutBeside(ctx, friend, own, {
      ...{ walkable, maxM: STEPS_OUT_M, beyondM: BEHIND_EDGE_M },
    });
    walk.fetches = null;
    if (out) {
      hurry(ctx, state, entity, friend);
      walk.search = freshSearch();
      goTo(ctx, walk, entity, grid, out);
    }
  }
  return marks.size > 0;
}

function goAlong(moment: Moment, entity: EntityId): void {
  const { ctx, state, walk, grid, friendAt } = moment;
  const { world, content } = ctx;
  const own = world.require(entity, Position);
  // The gullies began to run while he stood in one.
  if (!isOpen(grid, own)) return comeOnFoot(ctx, state, walk, true);
  watchFight(ctx, state, walk);
  const fight = encounterStateOf(ctx, walk.friend);
  if (fight) {
    walk.fetches = null;
    const arena = content.encounters?.[fight.id]?.arena;
    if (arena) keepOff(moment, entity, arena.center);
    return;
  }
  if (metresBetween(own, friendAt) > state.rules.follow.lost_m) {
    return comeOnFoot(ctx, state, walk, true);
  }
  giveFood(ctx, state, walk, entity);
  throwPebble(ctx, state, walk, entity);
  if (stepAside(moment, entity)) return;
  if (bring(moment, entity)) return;
  if (follow(ctx, state, walk, entity, grid) === 'lost') comeOnFoot(ctx, state, walk, true);
}

function think(ctx: SimContext, state: CompanionsState, walk: Walk): void {
  const { world, clock, content } = ctx;
  const { friend } = walk;
  const friendAt = world.get(friend, Position);
  const zoneId = world.get(friend, InZone)?.zoneId;
  const ground =
    zoneId === undefined ? null : groundFor(content, zoneId, state.companion, state.rules);
  if (!friendAt || zoneId === undefined || !ground) return sendHome(ctx, state, walk);
  if (hasCompany(world, walk.characterId)) return sendHome(ctx, state, walk, 'company');
  if (isAlive(world, friend) && (isMoving(world, friend) || isInCombat(ctx, friend))) {
    walk.busyAtMs = clock.nowMs;
  }
  if (walk.isAway) return;

  // A current takes his friend away: nobody carries him, he comes after it is over.
  const isCarried = world.get(friend, MovePath)?.ride === true;
  if (isCarried) {
    walk.isCarried = true;
    if (walk.mood === 'with' || walk.mood === 'stays_out') comeOnFoot(ctx, state, walk);
    if (walk.mood === 'comes') {
      walk.arrivesAtMs = clock.nowMs + state.rules.follow.late_s * 1000;
    }
    return;
  }
  if (walk.isCarried) {
    walk.isCarried = false;
    if (walk.mood === 'comes') tell(ctx, walk);
  }
  const { hasJumped } = walk;
  walk.hasJumped = false;

  const grid = gridNow(ctx, zoneId, ground);
  if (walk.grid !== grid && walk.entity !== null) halt(ctx, walk, walk.entity);
  walk.grid = grid;
  const moment: Moment = { ctx, state, walk, zoneId, ground, grid, friendAt };
  if (walk.mood === 'waits') {
    const at = walk.entity === null ? undefined : world.get(walk.entity, Position);
    if (!at || !isOpen(grid, at)) comeOnFoot(ctx, state, walk, true);
    return;
  }
  if (walk.mood === 'comes' && clock.nowMs < walk.arrivesAtMs) return;
  // Whoever walks along the edge of such ground does not call him back with every step.
  const moreM = walk.mood === 'stays_out' ? state.rules.follow.far_m : 0;
  const refusal = refusalAt(ground, friendAt, moreM);
  if (refusal !== null) return stayOut(moment, refusal, hasJumped);
  if (walk.mood === 'stays_out') {
    // Out of it by a stone: he has the same way to go as after any other journey.
    return hasJumped ? comeOnFoot(ctx, state, walk) : comeBack(moment);
  }
  if (walk.mood === 'comes') {
    if (!appear(moment)) return;
    walk.mood = 'with';
    return tell(ctx, walk);
  }
  if (hasJumped || walk.entity === null) return comeOnFoot(ctx, state, walk);
  goAlong(moment, walk.entity);
}

/** Who has finished the quest since the last tick (also by a log that was just read) hears of it. */
function meetFriends(ctx: SimContext, state: CompanionsState): void {
  const { world, bus } = ctx;
  for (const entity of world.query(Player)) {
    const { characterId } = world.require(entity, Player);
    if (state.friends.get(characterId) === entity || !mayHaveHim(ctx, state, entity)) continue;
    state.friends.set(characterId, entity);
    bus.emit('companions.changed', { owner: entity });
  }
}

/** `companions.lead`: ascending by the entity of the friend. */
export const leadSystem: SystemDef = {
  ...COMPANIONS_SYSTEMS.lead,
  run(ctx) {
    const state = companionsStateOf(ctx.world);
    if (!state) return;
    meetFriends(ctx, state);
    const walks = [...state.walks.values()].sort((a, b) => a.friend - b.friend);
    for (const walk of walks) think(ctx, state, walk);
  },
};

/** @internal Who fetches for this player now (`registerHelper` of `loot`). */
export function fetcherOf(world: World, player: EntityId): EntityId | null {
  const state = companionsStateOf(world);
  if (!state || state.walks.size === 0) return null;
  const characterId = world.get(player, Player)?.characterId;
  const walk = characterId === undefined ? undefined : state.walks.get(characterId);
  return walk && !walk.isAway && walk.mood === 'with' && walk.fetches !== null ? walk.entity : null;
}
