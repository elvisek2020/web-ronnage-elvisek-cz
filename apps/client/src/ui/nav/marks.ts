/**
 * Map marks of the minimap and the zone map (docs/milestones/M4.5.md §7.3–7.4). Pure: which
 * dots to draw, where and how. Only entities from `NavSource.entities()` (the client's AOI state)
 * become dots, so the map never shows more than the 3D view could.
 */
import type { ConBandRules, NpcRole } from '@ronnage/content-schema';
import { conBand, type QuestMarkKind } from '@ronnage/shared';
import { shownMetres } from '../../quests/quest-target';
import { MINIMAP_ZOOM_RADII_M } from '../../settings/settings-schema';
import { leadsToEvent, metresToEvent, type EventPlace } from './event-places';
import { FIND_COLOR, type FindPlace } from './find-draw';
import type { FriendPlace } from './friend-draw';
import { clampToRadius, distance, projectToCircle, type CircleView } from './geometry';
import {
  BOT_COLOR,
  CON_COLORS,
  DESTINATION_COLOR,
  EVENT_COLOR,
  GOAL_COLOR,
  PERSON_COLOR,
  PLAYER_COLOR,
  RARE_COLOR,
  TOWN_COLOR,
  WAYSTONE_KNOWN_COLOR,
} from './palette';

/**
 * The fields of a map entity the marks read; `MarkEntity` (index.ts) has exactly this shape. Kept
 * structural so the pure modules never import the facade (no import cycle).
 */
export interface MarkEntity {
  id: number;
  kind: 'player' | 'mob';
  x: number;
  z: number;
  dead: boolean;
  level: number;
  aggressive: boolean;
  /** M4.19: a bot of the server, never drawn like a player. */
  bot?: boolean;
}

/**
 * M6.2 adds `waystone` (a standing stone the character knows), M4.15 `flag` (where
 * the character is walking to), M6 `person` (somebody to talk to: the drawing of the role in a disc),
 * M6.1 `quest` (a quest mark: on a person instead of the role, or the goal of the tracked quest), M4.18
 * `rare` (the rare creature of an own hunt), ADR 0065 `totem` (a totem of the hall of fame), R2.3 `event` (the step of an
 * event that runs now) and `fire` (one of its fires that still burns), R2.4 `portal` (an open arch, only on the atlas),
 * P1 `find` (what the ebb left for the character today), D1 `friend` (somebody of the own bond, or where he called).
 */
export type MarkShape =
  | 'diamond'
  | 'circle'
  | 'triangle'
  | 'town'
  | 'waystone'
  | 'flag'
  | 'person'
  | 'quest'
  | 'rare'
  | 'totem'
  | 'event'
  | 'fire'
  | 'dark_lamp' // P5
  | 'portal'
  | 'find'
  | 'friend';

export interface MarkStyle {
  shape: MarkShape;
  color: string;
  /** Dead mob: drawn faded. */
  faded: boolean;
  /** The selected target: ring around the dot. */
  ring: boolean;
  /** M4.19: smaller than the others (bots). */
  small?: boolean;
  /** M6, shape `person`: which drawing (`role-icons.ts`). */
  role?: NpcRole;
  /** M6.1, shape `quest`: which drawing (`paintQuestMark`). */
  quest?: QuestMarkKind;
  /** D1, shape `friend`: the letter in it, and on the rim the angle on the screen towards him (rad). */
  sign?: string;
  toward?: number;
}

/** Shape and colour of an entity dot: players blue diamonds, mobs by difficulty, aggressive = ▲. */
export function entityMarkStyle(
  entity: MarkEntity,
  selfLevel: number,
  conBands: ConBandRules | null,
  targetId: number | null,
): MarkStyle {
  const ring = targetId !== null && entity.id === targetId;
  if (entity.bot) {
    return { shape: 'diamond', color: BOT_COLOR, faded: entity.dead, ring, small: true };
  }
  if (entity.kind === 'player') {
    return { shape: 'diamond', color: PLAYER_COLOR, faded: entity.dead, ring };
  }
  const band = conBands ? conBand(selfLevel, entity.level, conBands) : 'even';
  return {
    shape: entity.aggressive ? 'triangle' : 'circle',
    color: CON_COLORS[band],
    faded: entity.dead,
    ring,
  };
}

/** A mark placed on a round map: pixel offset from the circle centre. */
export interface CircleMark extends MarkStyle {
  key: string;
  sx: number;
  sy: number;
  /** Pulled onto the rim because the point lies outside (town, goal and destination only). */
  clamped: boolean;
  /** M4.15: metres from the centre, shown next to a destination flag on the rim. */
  distanceM?: number;
}

export interface CircleMarkOptions {
  selfLevel: number;
  conBands: ConBandRules | null;
  targetId: number | null;
  town: { x: number; z: number } | null;
  /** Rim inset in pixels for clamped marks (so the icon stays fully inside). */
  rimInsetPx?: number;
  /** M6.2: the waystones the character knows (`shownWaystones`); inside only. */
  waystones?: ReadonlyArray<{ id: string; x: number; z: number }>;
  /** M6: the people of the zone (npc guide); inside the circle only, never on the rim. */
  people?: ReadonlyArray<{ id: string; x: number; z: number; role: NpcRole }>;
  /** ADR 0065: the totems of the hall of fame; inside the circle only, spread with the people. */
  totems?: ReadonlyArray<{ index: number; x: number; z: number }>;
  /** M6.1: quest marks of people, by id: they stand in place of the role. */
  questMarks?: ReadonlyMap<string, QuestMarkKind>;
  /** M6.1: the first goal of the tracker the character is not at (on the rim with its distance, else on the map). */
  goal?: { x: number; z: number; kind: QuestMarkKind; metres: number; rare?: true } | null;
  /** M4.18: rare creatures of the own hunts that live now; on the rim when they are farther. */
  rares?: ReadonlyArray<{ mobId: string; at: { x: number; z: number } | null }>;
  /** R2.3: the step of an event on the rim or in its middle, its fires inside the circle. */
  events?: readonly EventPlace[];
  /** P1: today's find, on the rim or where it lies. */
  find?: FindPlace | null;
  /** D1: the own bond, over people and creatures; on the rim with a point towards him. */
  friends?: readonly FriendPlace[];
  /** D2: the own companion on the way; a small dot inside the circle, he waits somewhere now and then. */
  companion?: { x: number; z: number } | null;
  /** M4.15: where the character is walking to (gold flag, on the rim with its distance). */
  destination?: { x: number; z: number } | null;
}

/** M6: free place around the own arrow, a town and a stone, and between two people (px, centres). */
const SELF_CLEAR_PX = 15;
const MARK_CLEAR_PX = 13;
const PEOPLE_CLEAR_PX = 17;
const SPREAD_ROUNDS = 6;

/** A mark nobody may cover; `clear` = how far the middle of a person's mark stays away. */
export interface FixedMark {
  readonly sx: number;
  readonly sy: number;
  readonly clear: number;
}

/**
 * M6: moves the marks of people apart, so that every drawing can be read: away from the fixed marks
 * (the own arrow first) and from each other. They move only as far as needed; a map with room for
 * everybody stays exact. Deterministic, `points` are changed in place.
 */
export function spreadPeople(
  points: readonly { sx: number; sy: number }[],
  fixed: readonly FixedMark[],
  between: number = PEOPLE_CLEAR_PX,
): void {
  const away = (from: { sx: number; sy: number }, to: { sx: number; sy: number }, i: number) => {
    const dx = to.sx - from.sx;
    const dy = to.sy - from.sy;
    const length = Math.hypot(dx, dy);
    // Exactly on top of each other: any direction will do, but always the same one.
    return length > 0.01
      ? { x: dx / length, y: dy / length, length }
      : { x: Math.cos(i * 2.4), y: Math.sin(i * 2.4), length: 0 };
  };
  for (let round = 0; round < SPREAD_ROUNDS; round += 1) {
    points.forEach((a, i) => {
      for (const b of points.slice(i + 1)) {
        const { x, y, length } = away(a, b, i);
        const push = (between - length) / 2;
        if (push <= 0) continue;
        a.sx -= x * push;
        a.sy -= y * push;
        b.sx += x * push;
        b.sy += y * push;
      }
    });
    // The fixed marks have the last word, the own arrow (first in the list) the very last.
    for (const mark of [...fixed].reverse()) {
      points.forEach((point, i) => {
        const { x, y, length } = away(mark, point, i);
        if (length >= mark.clear) return;
        point.sx = mark.sx + x * mark.clear;
        point.sy = mark.sy + y * mark.clear;
      });
    }
  }
}

/** M6.1: a person on a map: the quest mark says more than the role. */
export const personStyle = (
  role: NpcRole,
  quest: QuestMarkKind | undefined,
): Pick<MarkStyle, 'shape' | 'role' | 'quest'> =>
  quest ? { shape: 'quest', quest } : { shape: 'person', role };

/** Marks of a quest that runs, not of one that is only offered. */
const RUNNING: ReadonlySet<QuestMarkKind> = new Set(['ready', 'main_run', 'daily_run', 'active']);

/** The small map of a phone: people of the running quests alone. */
export const peopleOfQuests = <T extends { readonly id: string }>(
  people: readonly T[],
  marks: ReadonlyMap<string, QuestMarkKind> | undefined,
): T[] =>
  people.filter(({ id }) => {
    const mark = marks?.get(id);
    return mark !== undefined && RUNNING.has(mark);
  });

/** M6.1: rim inset of the goal of a quest (its drawing is 20 px wide). */
const GOAL_INSET_PX = 12;

/** R2.3: two distances on the rim nearer than this lie over each other. */
const DISTANCES_APART_PX = 36;

/** D1: rim inset of a friend: the disc and its point. */
const FRIEND_INSET_PX = 13;

/** D1: how a friend is drawn. */
export const friendStyle = (friend: FriendPlace, ring: boolean): MarkStyle => ({
  shape: 'friend',
  color: friend.color,
  sign: friend.sign,
  faded: friend.faded,
  ring,
});

/** M4.15: rim inset of the destination flag (its cloth stands above the point). */
const FLAG_INSET_PX = 14;

/**
 * Marks of a round map in draw order (town, people, entities, quests, target, destination last): entities
 * outside the circle are left out; the town and the destination stick to the rim.
 */
export function circleMarks(
  view: CircleView,
  entities: Iterable<MarkEntity>,
  options: CircleMarkOptions,
): CircleMark[] {
  const marks: CircleMark[] = [];
  const rim = Math.max(0, view.radiusPx - (options.rimInsetPx ?? 6));
  const fixed = (key: string, point: { x: number; z: number }, shape: MarkShape, color: string) => {
    const offset = projectToCircle(view, point.x, point.z);
    const clamped = clampToRadius(offset.sx, offset.sy, rim);
    marks.push({ key, shape, color, faded: false, ring: false, ...clamped });
  };
  if (options.town) fixed('town', options.town, 'town', TOWN_COLOR);

  const r2 = view.radiusPx * view.radiusPx;
  for (const stone of options.waystones ?? []) {
    const { sx, sy } = projectToCircle(view, stone.x, stone.z);
    if (sx * sx + sy * sy > r2) continue;
    marks.push({
      key: `waystone:${stone.id}`,
      shape: 'waystone',
      color: WAYSTONE_KNOWN_COLOR,
      faded: false,
      ring: false,
      sx,
      sy,
      clamped: false,
    });
  }
  const obstacles: FixedMark[] = [
    { sx: 0, sy: 0, clear: SELF_CLEAR_PX },
    ...marks
      .filter(({ shape, clamped }) => !clamped && (shape === 'waystone' || shape === 'town'))
      .map(({ sx, sy }) => ({ sx, sy, clear: MARK_CLEAR_PX })),
  ];
  const inside = ({ sx, sy }: { sx: number; sy: number }) => sx * sx + sy * sy <= r2;
  const people = (options.people ?? [])
    .map(({ id, role, x, z }) => ({ id, role, ...projectToCircle(view, x, z) }))
    .filter(inside);
  const totems = (options.totems ?? [])
    .map(({ index, x, z }) => ({ index, ...projectToCircle(view, x, z) }))
    .filter(inside);
  spreadPeople([...people, ...totems], obstacles);
  for (const { index, sx, sy } of totems) {
    marks.push({
      key: `totem:${index}`,
      shape: 'totem',
      color: PERSON_COLOR,
      faded: false,
      ring: false,
      sx,
      sy,
      clamped: false,
    });
  }
  for (const { id, role, sx, sy } of people) {
    marks.push({
      key: id,
      color: PERSON_COLOR,
      ...personStyle(role, options.questMarks?.get(id)),
      faded: false,
      ring: false,
      sx,
      sy,
      clamped: false,
    });
  }
  if (options.goal && !options.goal.rare) {
    const { kind, metres } = options.goal;
    const offset = projectToCircle(view, options.goal.x, options.goal.z);
    const at = clampToRadius(offset.sx, offset.sy, Math.max(0, view.radiusPx - GOAL_INSET_PX));
    // A person with a mark stands there already.
    const known = marks.some(
      ({ shape, sx, sy }) =>
        shape === 'quest' && Math.hypot(sx - offset.sx, sy - offset.sy) < PEOPLE_CLEAR_PX,
    );
    // Inside its area there is nothing to point at.
    if (at.clamped || (metres > 0 && !known)) {
      marks.push({
        key: 'goal',
        shape: 'quest',
        color: GOAL_COLOR,
        quest: kind,
        faded: false,
        ring: false,
        ...at,
        ...(options.destination ? {} : { distanceM: shownMetres(metres) }),
      });
    }
  }
  // M6.1: creatures lie over the people, but never over what a quest marks.
  const quests = marks.filter(({ shape }) => shape === 'quest');
  let target: CircleMark | null = null;
  /** D1: friends the state has in sight: where they stand now is newer than what the bond says. */
  const seen = new Map<number, MarkEntity>();
  const friends = options.friends ?? [];
  for (const entity of entities) {
    if (friends.some((friend) => friend.entity === entity.id)) {
      seen.set(entity.id, entity);
      continue;
    }
    const { sx, sy } = projectToCircle(view, entity.x, entity.z);
    if (sx * sx + sy * sy > r2) continue;
    const style = entityMarkStyle(entity, options.selfLevel, options.conBands, options.targetId);
    const mark: CircleMark = {
      key: `${entity.kind}:${entity.id}`,
      sx,
      sy,
      clamped: false,
      ...style,
    };
    if (style.ring) target = mark;
    else marks.push(mark);
  }
  const under = marks.filter(({ shape }) => shape !== 'quest');
  marks.splice(0, marks.length, ...under, ...quests);
  for (const friend of friends) {
    const at = (friend.entity === null ? undefined : seen.get(friend.entity)) ?? friend;
    const offset = projectToCircle(view, at.x, at.z);
    const place = clampToRadius(offset.sx, offset.sy, Math.max(0, view.radiusPx - FRIEND_INSET_PX));
    marks.push({
      key: friend.key,
      ...friendStyle(friend, friend.entity !== null && friend.entity === options.targetId),
      ...place,
      ...(place.clamped && { toward: Math.atan2(offset.sy, offset.sx) }),
    });
  }
  if (target) marks.push(target);
  for (const { mobId, at } of options.rares ?? []) {
    if (!at) continue;
    const offset = projectToCircle(view, at.x, at.z);
    const place = clampToRadius(offset.sx, offset.sy, Math.max(0, view.radiusPx - GOAL_INSET_PX));
    const lead = options.goal?.rare && options.goal.x === at.x && options.goal.z === at.z;
    marks.push({
      key: `rare:${mobId}`,
      shape: 'rare',
      color: RARE_COLOR,
      faded: false,
      ring: false,
      ...place,
      ...(lead && !options.destination
        ? { distanceM: shownMetres(options.goal?.metres ?? 0) }
        : {}),
    });
  }
  const goalMark = marks.find(({ key }) => key === 'goal');
  for (const place of options.events ?? []) {
    const offset = projectToCircle(view, place.x, place.z);
    const at = clampToRadius(offset.sx, offset.sy, Math.max(0, view.radiusPx - GOAL_INSET_PX));
    const metres = metresToEvent(place, { x: view.centerX, z: view.centerZ });
    const fire = place.kind === 'fire';
    // A fire is no signpost, the step is one; inside of it, or where the goal of a quest leads anyway, nothing points at it.
    if (fire ? at.clamped : metres === 0 || leadsToEvent(options.goal, place)) continue;
    // Two numbers beside each other nobody can read: the one of the goal stays.
    const crowded =
      goalMark?.clamped === true &&
      Math.hypot(goalMark.sx - at.sx, goalMark.sy - at.sy) < DISTANCES_APART_PX;
    // It lies under a flame inside the circle, as if it were the way to the fire: the compass and the tracker say it anyway.
    if (crowded && !at.clamped) delete goalMark.distanceM;
    marks.push({
      key: place.key,
      shape: fire ? (place.dark ? 'dark_lamp' : 'fire') : 'event',
      color: EVENT_COLOR,
      faded: false,
      ring: false,
      ...at,
      ...(fire || crowded || options.destination ? {} : { distanceM: shownMetres(metres) }),
    });
  }
  if (options.companion) {
    const { sx, sy } = projectToCircle(view, options.companion.x, options.companion.z);
    if (sx * sx + sy * sy <= r2)
      marks.push({
        ...{ key: 'companion', shape: 'circle', color: PERSON_COLOR, faded: false, ring: false },
        ...{ sx, sy, clamped: false, small: true },
      });
  }
  if (options.find?.near) {
    const { x, z } = options.find;
    const offset = projectToCircle(view, x, z);
    marks.push({
      ...{ key: 'find', shape: 'find', color: FIND_COLOR, faded: false, ring: false },
      ...clampToRadius(offset.sx, offset.sy, Math.max(0, view.radiusPx - GOAL_INSET_PX)),
    });
  }
  if (options.destination) {
    const { x, z } = options.destination;
    const offset = projectToCircle(view, x, z);
    marks.push({
      key: 'destination',
      shape: 'flag',
      color: DESTINATION_COLOR,
      faded: false,
      ring: false,
      ...clampToRadius(offset.sx, offset.sy, Math.max(0, view.radiusPx - FLAG_INSET_PX)),
      distanceM: Math.round(distance(view.centerX, view.centerZ, x, z)),
    });
  }
  return marks;
}

/** Zoom index after `steps` (+1 = closer, −1 = farther), clamped to `MINIMAP_ZOOM_RADII_M`. */
export function stepMinimapZoom(current: number, steps: number): number {
  const max = MINIMAP_ZOOM_RADII_M.length - 1;
  const base = Number.isInteger(current) ? Math.min(Math.max(current, 0), max) : 1;
  // Index 0 is the closest view (smallest radius): zooming in moves towards 0.
  const next = base - Math.trunc(Number.isFinite(steps) ? steps : 0);
  return Math.min(Math.max(next, 0), max);
}

export function minimapRadiusM(zoom: number): number {
  const max = MINIMAP_ZOOM_RADII_M.length - 1;
  const index = Number.isInteger(zoom) ? Math.min(Math.max(zoom, 0), max) : 1;
  return MINIMAP_ZOOM_RADII_M[index] as number;
}
