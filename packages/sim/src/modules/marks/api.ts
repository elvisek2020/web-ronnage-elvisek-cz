import type { FloodGlow, MarkShape, SkillGround } from '@ronnage/content-schema';
import {
  type Crust,
  crustSpotOf,
  insideMark,
  onCrust,
  type PlacedMark,
  strikesAt,
  walkBeforeHitM,
  wayOut,
  wayToCrust,
} from '@ronnage/shared';
import type { ComponentDef, EntityId, SimContext, World } from '../../core';
import { mayMeet } from '../aoi';
import {
  addPatch,
  crustsFor,
  crustsOf,
  HazardPatch,
  holdCrusts,
  hurtingGroundBy,
  hurtingGroundIn,
  isShelteredFromMarks,
  layCrust,
  releaseCrusts,
} from '../hazards';
import { Immobile } from '../movement';
import { isBot, Player, Private } from '../presence';
import { InZone, isWalkable, navGridFor, type Point2, Position } from '../spatial';
import { Faction, Health, isAlive, isFoughtOver, mayHelp } from '../vitals';
import { GroundMark } from './components';
import type { MarkEnd, MarkLimit, MarkSide, MarkSpec } from './types';

/** @internal A mark as the arithmetic of @ronnage/shared takes it. */
function placedOf(world: World, mark: EntityId): PlacedMark {
  const { shape, heading } = world.require(mark, GroundMark);
  const { x, z } = world.require(mark, Position);
  return { shape, heading, x, z };
}

function sideOf(world: World, entity: EntityId): MarkSide {
  return world.get(entity, Faction)?.id === 'player' ? 'player' : 'mob';
}

/** Where a mark of `caster` lies: at itself along `heading`, or at `target`: where it stands now, or a place near it (`near`). */
export function aimMark(
  ground: SkillGround,
  caster: { x: number; z: number },
  target: { x: number; z: number },
  heading: number,
): PlacedMark {
  const { x, z } = ground.at === 'self' ? caster : target;
  return { shape: ground.shape, x, z, heading };
}

/** @internal Nobody is hit who cannot act: held by a web, away, or just arrived. Creatures have no such mercy. */
export function cannotAct(ctx: SimContext, player: EntityId): boolean {
  return ctx.world.has(player, Immobile) || isShelteredFromMarks(ctx, player);
}

/** What only touches the edge is not hit: a mercy for players, their own marks are as large as they look. */
const graceOf = (ctx: SimContext, side: MarkSide): number =>
  side === 'mob' ? (ctx.content.balance.marks?.grace_m ?? 0) : 0;

/** Somebody who may stand in a mark, where he stands now. */
interface Stander {
  entity: EntityId;
  x: number;
  z: number;
}

/** V1: the crusts a mark of `source` spares: only a flood asks for them. */
const crustsUnder = (world: World, source: EntityId, { shape }: PlacedMark): readonly Crust[] =>
  shape.kind === 'flood' ? crustsOf(world, source) : [];

const standersIn = (world: World, only: readonly ComponentDef[] = []): Stander[] =>
  world.query(...only, Faction, Position, InZone, Health).map((entity) => {
    const { x, z } = world.require(entity, Position);
    return { entity, x, z };
  });

/** Nothing of the shape lies farther from its origin (m). */
const reachM = (shape: MarkShape): number =>
  shape.kind === 'line' ? Math.hypot(shape.len, shape.w) : shape.r;

/**
 * Living entities of the other side inside the mark, ascending. `among` = `standersIn`, for many marks at once. R2.4: a private
 * fight stays between those it belongs to, so the mark hits only whom its `source` may meet.
 */
function insideOf(
  ctx: SimContext,
  source: EntityId,
  mark: PlacedMark,
  zoneId: string,
  side: MarkSide,
  graceM: number,
  // A private one has nobody but characters to meet: no need to look at a thousand creatures.
  among = standersIn(ctx.world, ctx.world.has(source, Private) ? [Player] : []),
): EntityId[] {
  const { world } = ctx;
  const reach = reachM(mark.shape);
  const near = among.filter(
    ({ x, z }) => Math.abs(x - mark.x) <= reach && Math.abs(z - mark.z) <= reach,
  );
  const crusts = crustsUnder(world, source, mark);
  const isHit = ({ entity, x, z }: Stander): boolean =>
    sideOf(world, entity) !== side &&
    isAlive(world, entity) &&
    world.require(entity, InZone).zoneId === zoneId &&
    strikesAt(mark, crusts, x, z, graceM) &&
    mayMeet(world, source, entity);
  return near.filter(isHit).map(({ entity }) => entity);
}

/**
 * May `source` lay this mark? A creature may not when some player inside could not leave it in time: walls close every way, or
 * another mark that fills up holds him too. The way has to end outside all of them, on ground that does not hurt, and crosses
 * none he does not stand in. Players may always: creatures get no promise. V1: out of a flood leads the way to a crust; `clods` = those that
 * would fall for it. HN: `beside` = other marks that would be laid together with this one: they close the way like those that lie there.
 */
export function isFairMark(
  ctx: SimContext,
  source: EntityId,
  mark: PlacedMark,
  warnMs: number,
  clods: readonly Crust[] = [],
  beside: readonly PlacedMark[] = [],
): boolean {
  const { world, content, clock } = ctx;
  const rules = content.balance.marks;
  const zoneId = world.get(source, InZone)?.zoneId;
  if (!rules || zoneId === undefined) return false;
  if (sideOf(world, source) === 'player') return true;
  const graceM = rules.grace_m;
  const players = insideOf(ctx, source, mark, zoneId, 'mob', graceM).filter(
    (player) => world.has(player, Player) && !cannotAct(ctx, player),
  );
  if (players.length === 0) return true;
  const others = world.query(GroundMark, InZone).flatMap((entity) => {
    const { side, landsMs, source: owner } = world.require(entity, GroundMark);
    if (side !== 'mob' || world.require(entity, InZone).zoneId !== zoneId) return [];
    const place = placedOf(world, entity);
    const crusts = crustsUnder(world, owner, place);
    const strikes = (x: number, z: number) => strikesAt(place, crusts, x, z, graceM);
    return [{ entity, strikes, leftMs: landsMs - clock.nowMs }];
  });
  const grid = navGridFor(content, zoneId);
  return players.every((player) => {
    const from = world.require(player, Position);
    const isIn = ({ strikes }: Pick<(typeof others)[number], 'strikes'>) => strikes(from.x, from.z);
    const own = others.filter(({ entity }) => mayMeet(world, player, entity));
    const together = beside.map((other) => ({
      strikes: (x: number, z: number) => strikesAt(other, [], x, z, graceM),
      leftMs: warnMs,
    }));
    const around = [...own, ...together].filter(isIn);
    const near = [...own, ...together].filter((other) => !isIn(other));
    const leftMs = Math.min(warnMs, ...around.map((other) => other.leftMs));
    const isFree = (x: number, z: number) => !around.some(({ strikes }) => strikes(x, z));
    const options = {
      // Another mark may land on whoever crosses it: only one he stands in already is walked through, in the time it has left.
      walkable: (x: number, z: number) =>
        isWalkable(grid, x, z) && !near.some(({ strikes }) => strikes(x, z)),
      maxM: Math.min(
        rules.max_way_out_m,
        walkBeforeHitM(leftMs, rules, content.balance.movement.player_speed_mps),
      ),
    };
    if (mark.shape.kind === 'flood') {
      const crusts = [...crustsOf(world, source), ...clods];
      return wayToCrust(crusts, from, { ...options, free: isFree }) !== null;
    }
    // V1: whoever has crusts gets a way he can see, onto one that still lies there when the mark lands.
    const byThen = hurtingGroundBy(ctx, zoneId, player, clock.nowMs + warnMs);
    const hurts = byThen ?? hurtingGroundIn(ctx, zoneId, player);
    const free = (x: number, z: number) => !hurts(x, z) && isFree(x, z);
    return wayOut(mark, from, { ...options, free, graceM: byThen ? 0 : graceM }) !== null;
  });
}

/**
 * R2.1: the marks of the other side that fill up around `entity`, ascending: whoever sees them stands in the drawn shape. D2: or around `at`, where somebody stands
 * who goes along with it and has no side of his own.
 */
export function marksAround(
  { world }: Pick<SimContext, 'world'>,
  entity: EntityId,
  at: Point2 = world.require(entity, Position),
): EntityId[] {
  const { x, z } = at;
  const zoneId = world.get(entity, InZone)?.zoneId;
  const side = sideOf(world, entity);
  return world.query(GroundMark, InZone).filter((mark) => {
    const laid = world.require(mark, GroundMark);
    if (laid.side === side || world.require(mark, InZone).zoneId !== zoneId) return false;
    const place = placedOf(world, mark);
    const crusts = crustsUnder(world, laid.source, place);
    return strikesAt(place, crusts, x, z, 0) && mayMeet(world, entity, mark);
  });
}

/** HN: the marks of the other side that fill up now and could hit `entity` wherever it goes, ascending. */
export function marksAgainst({ world }: Pick<SimContext, 'world'>, entity: EntityId): EntityId[] {
  const zoneId = world.get(entity, InZone)?.zoneId;
  const side = sideOf(world, entity);
  return world
    .query(GroundMark, InZone)
    .filter(
      (mark) =>
        world.require(mark, GroundMark).side !== side &&
        world.require(mark, InZone).zoneId === zoneId &&
        mayMeet(world, entity, mark),
    );
}

/**
 * D2: the shortest way for somebody at `at`, who goes along with `entity`, out of every mark that is drawn for it; null = none within `maxM`, or he stands in none.
 * It ends `beyondM` behind the edge when that is as free. No blow hits him: this is only for the look of it.
 */
export function wayOutBeside(
  ctx: Pick<SimContext, 'world'>,
  entity: EntityId,
  at: Point2,
  options: { walkable: (at: Point2) => boolean; maxM: number; beyondM: number },
): Point2 | null {
  const { world } = ctx;
  const { walkable, maxM, beyondM } = options;
  const [first] = marksAround(ctx, entity, at);
  // Out of a flood leads no way: it is as wide as the arena of a private fight.
  if (first === undefined || world.require(first, GroundMark).shape.kind === 'flood') return null;
  const free = (x: number, z: number) => marksAround(ctx, entity, { x, z }).length === 0;
  const way = wayOut(placedOf(world, first), at, {
    walkable: (x, z) => walkable({ x, z }),
    ...{ maxM, graceM: 0, free },
  });
  if (!way) return null;
  const metres = Math.hypot(way.x - at.x, way.z - at.z);
  if (metres === 0) return null;
  const share = (metres + beyondM) / metres;
  const beyond = { x: at.x + (way.x - at.x) * share, z: at.z + (way.z - at.z) * share };
  const { x, z } = walkable(beyond) && free(beyond.x, beyond.z) ? beyond : way;
  return { x, z };
}

/** V1: the floods `entity` stands in the reach of, on a crust or not: those that are announced and those that glow, ascending. */
export function floodsAround(
  { world, clock }: Pick<SimContext, 'world' | 'clock'>,
  entity: EntityId,
): EntityId[] {
  const { x, z } = world.require(entity, Position);
  const zoneId = world.get(entity, InZone)?.zoneId;
  const side = sideOf(world, entity);
  const isAround = (flood: EntityId, { shape }: { shape: MarkShape }): boolean => {
    const { x: ox, z: oz } = world.require(flood, Position);
    return (
      world.require(flood, InZone).zoneId === zoneId &&
      insideMark({ shape, x: ox, z: oz, heading: 0 }, x, z, 0) &&
      mayMeet(world, entity, flood)
    );
  };
  const announced = world.query(GroundMark, InZone).filter((mark) => {
    const laid = world.require(mark, GroundMark);
    return laid.glow !== undefined && laid.side !== side && isAround(mark, laid);
  });
  const glowing = world.query(HazardPatch, InZone).filter((patch) => {
    const laid = world.require(patch, HazardPatch);
    return laid.glow !== undefined && clock.nowMs < laid.untilMs && isAround(patch, laid);
  });
  return [...announced, ...glowing].sort((a, b) => a - b);
}

/** V1: does `entity` stand on a crust while a flood is announced or glows? Then nothing but an own step leads it away from there. */
export function isOnIsland(ctx: SimContext, entity: EntityId): boolean {
  if (floodsAround(ctx, entity).length === 0) return false;
  const { x, z } = ctx.world.require(entity, Position);
  const graceM = ctx.content.balance.marks?.grace_m ?? 0;
  return crustsFor(ctx.world, entity).some((crust) => onCrust(crust, x, z, graceM));
}

/** Two moments of a flood that says how it glows: when the glow ends if it begins at `fromMs`, and what a crust carries of it. */
const floodTimes = ({ s, carries_s }: FloodGlow, fromMs: number) => ({
  glowEndsMs: fromMs + Math.round(s * 1000),
  carriesMs: Math.round(carries_s * 1000),
});

/** Puts a mark on the ground (`isFairMark` was asked before); null when its caster stands in no zone. */
export function layMark(ctx: SimContext, spec: MarkSpec): EntityId | null {
  const { world, clock } = ctx;
  const { source, skillId, shape, x, z, heading, warnMs, waitMs, leaves, pulses, limit, friends } =
    spec;
  const { hardens, feet, glow, clods, loose } = spec;
  const zoneId = world.get(source, InZone)?.zoneId;
  if (zoneId === undefined) return null;
  const mark = world.createEntity();
  world.add(mark, Position, { x, z, heading });
  world.add(mark, InZone, { zoneId });
  const owners = world.get(source, Private);
  if (owners) world.add(mark, Private, owners);
  const spot = hardens && crustSpotOf(spec, feet ?? spec);
  world.add(mark, GroundMark, {
    source,
    skillId,
    side: sideOf(world, source),
    shape,
    heading,
    fromMs: clock.nowMs,
    landsMs: clock.nowMs + warnMs + (waitMs ?? 0),
    ...(waitMs === undefined ? {} : { armsMs: clock.nowMs + warnMs }),
    ...(leaves ? { leaves } : {}),
    ...(pulses ? { again: { left: pulses.count - 1, everyMs: pulses.everyMs } } : {}),
    ...(limit ? { limit } : {}),
    ...(friends === undefined ? {} : { friends }),
    ...(hardens && spot ? { hardens: { ...hardens, ...spot } } : {}),
    ...(glow ? { glow } : {}),
    ...(loose ? { loose } : {}),
    spared: [],
  });
  if (glow) {
    const flood = floodTimes(glow, clock.nowMs + warnMs);
    holdCrusts(ctx, { source, skillId, zoneId }, flood, clods);
  }
  return mark;
}

/** Of those inside whom a mark with a limit hits, ascending: nobody asleep is woken by accident. */
function chosenOf(
  { world }: SimContext,
  { x, z }: PlacedMark,
  limit: MarkLimit | undefined,
  inside: EntityId[],
): EntityId[] {
  if (!limit) return inside;
  const { most, target } = limit;
  const distance = (entity: EntityId) => {
    const at = world.require(entity, Position);
    return Math.hypot(at.x - x, at.z - z);
  };
  return inside
    .filter((entity) => entity === target || isFoughtOver(world, entity))
    .sort(
      (a, b) => Number(b === target) - Number(a === target) || distance(a) - distance(b) || a - b,
    )
    .slice(0, most)
    .sort((a, b) => a - b);
}

/**
 * R3: whom a light reaches, ascending: its owner when he stands in it, and the nearest of his people who may be helped, bots of the server last. P6: with `litWithinM`
 * also whoever it has reached before and who is no farther than that from its owner now; of people they go first.
 */
function friendsIn(
  { world }: SimContext,
  { source, friends: most = 0, lit = [] }: GroundMark,
  place: PlacedMark,
  zoneId: string,
  litWithinM: number | undefined,
): EntityId[] {
  const owner = world.get(source, Position);
  const isLit = (entity: EntityId): boolean => {
    if (litWithinM === undefined || !owner || !lit.includes(entity)) return false;
    const at = world.require(entity, Position);
    return Math.hypot(at.x - owner.x, at.z - owner.z) <= litWithinM;
  };
  const distance = (entity: EntityId) => {
    const at = world.require(entity, Position);
    return Math.hypot(at.x - place.x, at.z - place.z);
  };
  const inside = world.query(Player, Position, InZone, Health).filter((entity) => {
    const { x, z } = world.require(entity, Position);
    return (
      (insideMark(place, x, z, 0) || isLit(entity)) &&
      isAlive(world, entity) &&
      world.require(entity, InZone).zoneId === zoneId &&
      mayMeet(world, source, entity) &&
      mayHelp(world, source, entity)
    );
  });
  const others = inside
    .filter((entity) => entity !== source)
    .sort(
      (a, b) =>
        Number(isBot(world, a)) - Number(isBot(world, b)) ||
        Number(isLit(b)) - Number(isLit(a)) ||
        distance(a) - distance(b) ||
        a - b,
    )
    .slice(0, most);
  return [...(inside.includes(source) ? [source] : []), ...others].sort((a, b) => a - b);
}

/** P6: the list of a light after a strike that reached `hit`; nothing for every other mark and every light without the rule. */
const litAfter = (
  { lit = [] }: GroundMark,
  hit: readonly EntityId[],
  litWithinM: number | undefined,
): Pick<GroundMark, 'lit'> =>
  litWithinM === undefined ? {} : { lit: [...new Set([...lit, ...hit])].sort((a, b) => a - b) };

function remove(ctx: SimContext, mark: EntityId, result: MarkEnd, hit: EntityId[]): void {
  const { source, skillId, glow } = ctx.world.require(mark, GroundMark);
  ctx.bus.emit('marks.ended', { mark, source, skillId, result, hit });
  ctx.world.destroyEntity(mark);
  if (glow && result === 'cancelled') releaseCrusts(ctx, source);
}

/** The cast was broken, or its caster is gone. */
export function cancelMark(ctx: SimContext, mark: EntityId): void {
  if (ctx.world.exists(mark)) remove(ctx, mark, 'cancelled', []);
}

/**
 * The warning is over: whom the mark hits, ascending (`skills` deals the blow). Whoever could not act at some moment while it
 * was filling is spared. Lays the patch or the crust the mark leaves behind, and the glow of a flood. `litWithinM` (P6, `stays_lit`): whom the light
 * reaches now is reached by its later strikes too, so near its owner.
 */
export function landMark(ctx: SimContext, mark: EntityId, litWithinM?: number): EntityId[] {
  const { world } = ctx;
  if (!world.exists(mark)) return [];
  const laid = world.require(mark, GroundMark);
  const { source, skillId, side, leaves, spared, again, limit, friends, hardens, glow } = laid;
  const { zoneId } = world.require(mark, InZone);
  const place = placedOf(world, mark);
  const isSpared = (entity: EntityId) =>
    side !== 'player' && (spared.includes(entity) || cannotAct(ctx, entity));
  const hit =
    friends === undefined
      ? chosenOf(
          ctx,
          place,
          limit,
          insideOf(ctx, source, place, zoneId, side, graceOf(ctx, side)).filter(
            (entity) => !isSpared(entity),
          ),
        )
      : friendsIn(ctx, laid, place, zoneId, litWithinM);
  remove(ctx, mark, 'landed', hit);
  if (again) {
    layStrikes(ctx, zoneId, place, { ...laid, ...litAfter(laid, hit, litWithinM) }, again);
  }
  if (leaves) {
    addPatch(ctx, {
      ...place,
      zoneId,
      hazard: leaves.hazard,
      ms: Math.round(leaves.s * 1000),
      source,
      skillId,
    });
  }
  if (glow) {
    const flood = floodTimes(glow, ctx.clock.nowMs);
    addPatch(ctx, {
      ...{ ...place, zoneId, source, skillId, hazard: glow.hazard },
      ms: flood.glowEndsMs - ctx.clock.nowMs,
      glow: { hpPctPerS: glow.hp_pct_per_s, carriesMs: flood.carriesMs },
    });
    holdCrusts(ctx, { source, skillId, zoneId }, flood);
  }
  const { crusts } = ctx.content.balance.marks ?? {};
  if (hardens && crusts) {
    const { x, z, r, s, most } = hardens;
    const crust = { ...{ x, z, r, zoneId, source, skillId }, ms: Math.round(s * 1000) };
    layCrust(ctx, crust, most, crusts);
  }
  return hit;
}

/** HN: does something `source` laid without a cast still fill up? */
export const hasLooseMarks = (world: World, source: EntityId): boolean =>
  world.query(GroundMark).some((mark) => {
    const laid = world.require(mark, GroundMark);
    return laid.loose === true && laid.source === source;
  });

/** HN: whatever `source` laid without a cast is gone and strikes nobody. */
export function cancelLooseMarks(ctx: SimContext, source: EntityId): void {
  for (const mark of ctx.world.query(GroundMark)) {
    const laid = ctx.world.get(mark, GroundMark);
    if (laid?.loose && laid.source === source) cancelMark(ctx, mark);
  }
}

/** HN: the marks nobody casts whose warning is over now, by who laid them and with what, ascending. */
export function dueLooseMarks({
  world,
  clock,
}: SimContext): { source: EntityId; skillId: string; marks: EntityId[] }[] {
  const due: { source: EntityId; skillId: string; marks: EntityId[] }[] = [];
  for (const mark of world.query(GroundMark, InZone)) {
    const { source, skillId, loose, landsMs } = world.require(mark, GroundMark);
    if (!loose || clock.nowMs < landsMs) continue;
    const own = due.find((one) => one.source === source && one.skillId === skillId);
    if (own) own.marks.push(mark);
    else due.push({ source, skillId, marks: [mark] });
  }
  return due;
}

/** R2.2: the warning has struck once; a mark of its own lies on for the strikes that follow. */
function layStrikes(
  { world, clock }: SimContext,
  zoneId: string,
  { x, z, heading }: PlacedMark,
  { again: _, ...warning }: GroundMark,
  { left, everyMs }: NonNullable<GroundMark['again']>,
): void {
  const { nowMs } = clock;
  const mark = world.createEntity();
  world.add(mark, Position, { x, z, heading });
  world.add(mark, InZone, { zoneId });
  world.add(mark, GroundMark, {
    ...warning,
    fromMs: nowMs,
    landsMs: nowMs + left * everyMs,
    pulses: { left, everyMs, nextMs: nowMs + everyMs },
  });
}

/** R2.2: the marks whose next strike is due now, ascending (`strikeAgain`). */
export function dueStrikes({ world, clock }: SimContext): EntityId[] {
  return world.query(GroundMark, InZone).filter((mark) => {
    const { pulses } = world.require(mark, GroundMark);
    return pulses !== undefined && clock.nowMs >= pulses.nextMs;
  });
}

/**
 * R2.2: one more strike: whom it hits, ascending: whoever stands inside now (P6: `litWithinM` as in `landMark`). After the last one the mark is gone.
 */
export function strikeAgain(ctx: SimContext, mark: EntityId, litWithinM?: number): EntityId[] {
  const { world } = ctx;
  const laid = world.get(mark, GroundMark);
  if (!laid?.pulses) return [];
  const { source, side, limit, friends, pulses } = laid;
  const place = placedOf(world, mark);
  const { zoneId } = world.require(mark, InZone);
  const hit =
    friends === undefined
      ? chosenOf(ctx, place, limit, insideOf(ctx, source, place, zoneId, side, graceOf(ctx, side)))
      : friendsIn(ctx, laid, place, zoneId, litWithinM);
  const { left, everyMs, nextMs } = pulses;
  if (left <= 1) remove(ctx, mark, 'over', hit);
  else {
    const next = { left: left - 1, everyMs, nextMs: nextMs + everyMs };
    world.add(mark, GroundMark, { ...laid, ...litAfter(laid, hit, litWithinM), pulses: next });
  }
  return hit;
}

/** R2.1: takes the traps of `source` with this skill away: a new one replaces the old one. */
export function endTraps(ctx: SimContext, source: EntityId, skillId: string): void {
  for (const mark of ctx.world.query(GroundMark)) {
    const laid = ctx.world.require(mark, GroundMark);
    if (laid.armsMs === undefined || laid.source !== source || laid.skillId !== skillId) continue;
    remove(ctx, mark, 'over', []);
  }
}

/** R2.1: the armed traps somebody stands in now, ascending (`skills` lands them). Those whose time is over are gone. */
export function sprungTraps(ctx: SimContext): EntityId[] {
  const { world, clock } = ctx;
  let standers: Stander[] | undefined;
  return world.query(GroundMark, InZone).filter((mark) => {
    const { source, armsMs, landsMs, side } = world.require(mark, GroundMark);
    if (armsMs === undefined || clock.nowMs < armsMs) return false;
    if (clock.nowMs >= landsMs) {
      remove(ctx, mark, 'over', []);
      return false;
    }
    const { zoneId } = world.require(mark, InZone);
    // Up to one trap for every player, each asks in every tick: looked up once for all.
    standers ??= standersIn(world);
    const place = placedOf(world, mark);
    return insideOf(ctx, source, place, zoneId, side, graceOf(ctx, side), standers).length > 0;
  });
}
