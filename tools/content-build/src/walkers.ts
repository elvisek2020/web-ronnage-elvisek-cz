/**
 * M6.5 (ADR 0085, docs/milestones/M6.5.md §3.3): people who walk. Compiles `zone.npcs[].route` into `bundle.walks` and
 * refuses what would not work: no way, a day that does not fit together, a way past creatures, clothes that hang from
 * somebody who stands, a role that needs a fixed place. Where the stops may be is checked with everybody's place in
 * maps/npc-places.ts, the timetable itself (order, first and last stop) by the schema.
 */
import {
  WALK_ROAD,
  type Atmosphere,
  type Balance,
  type Dialogue,
  type DialogueCondition,
  type Mob,
  type Npc,
  type NpcLook,
  type NpcPlacement,
  type NpcRoute,
  type NpcRouteStop,
  type QuestsContent,
  type WalkLeg,
  type WalkPlan,
  type Zone,
  type ZoneMap,
} from '@ronnage/content-schema';
import type { ContentIssue } from './issues';
import { issueAt, type Loaded } from './loaded';
import { roundMm } from './maps/import';
import { nearestThreat, NPC_SPACING_M } from './maps/npc-places';
import {
  blockedOn,
  findWalk,
  walkGroundOf,
  type KeepOff,
  type WalkGround,
  type WalkPoint,
} from './maps/walk-routes';

/** A walker passes everybody who stands no nearer than this (m). */
export const WALK_PERSON_CLEARANCE_M = 2;
/** … and a waystone no nearer than this (m). */
export const WALK_STONE_CLEARANCE_M = 3;
/** The way keeps this far from the sight of aggressive creatures (m). */
export const WALK_AGGRO_CLEARANCE_M = 6;
/** Shortest way between two stops (m): longer than anybody walks behind (`behind_m` ≤ 6), and two stops on one place are none. */
export const WALK_MIN_LEG_M = 8;
/** Hung on the figure for somebody who stands: they do not move with the legs. */
const STIFF_CLOTHES: ReadonlySet<string> = new Set(['skirt', 'apron']);
/** Held upright beside somebody who stands. */
const UPRIGHT = /(?:^|[._])(?:staff|spear)(?:_|$)/;

type Collection<T> = ReadonlyMap<string, Loaded<T>>;

export interface WalkersInput {
  npcs: Collection<Npc>;
  dialogues: Collection<Dialogue>;
  zones: Collection<Zone>;
  mobs: Collection<Mob>;
  maps: ReadonlyMap<string, ZoneMap>;
  /** Undefined when the file is missing or broken. */
  balance: Balance | undefined;
  atmosphere: Pick<Atmosphere, 'day_length_s' | 'time_offset_s'> | undefined;
  quests: Pick<QuestsContent, 'quests' | 'boards'> | undefined;
}

/** `walks` by NPC id in the order of the ids (empty = nobody walks) and every problem of the walkers. */
export function compileWalks(input: WalkersInput): {
  walks: Record<string, WalkPlan>;
  issues: ContentIssue[];
} {
  const issues: ContentIssue[] = [];
  const walks: [string, WalkPlan][] = [];
  const routes = new Map<string, NpcRoute>();
  for (const { value: zone, source } of input.zones.values()) {
    zone.npcs.forEach((placement, i) => {
      const { npc: npcId, route } = placement;
      if (!route) return;
      routes.set(npcId, route);
      const at = (path: PropertyKey[], message: string) =>
        issues.push(issueAt(source, ['npcs', i, 'route', ...path], message));
      checkWalker(npcId, placement, route, input, at);
      const plan = compileRoute(zone, placement, route, input, at);
      if (plan) walks.push([npcId, plan]);
    });
  }
  issues.push(...checkStopConditions(input, routes));
  walks.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return { walks: Object.fromEntries(walks), issues };
}

type Report = (path: PropertyKey[], message: string) => void;

/** Who may walk at all. */
function checkWalker(
  npcId: string,
  { x, z, face }: NpcPlacement,
  route: NpcRoute,
  { npcs, quests, balance, atmosphere }: WalkersInput,
  at: Report,
): void {
  const first = route.stops[0];
  if (
    first &&
    (first.x !== x || first.z !== z || first.face.x !== face.x || first.face.z !== face.z)
  )
    at(['stops', 0], `the first stop must be the place of ${npcId} itself (x, z, face)`);
  if (!balance?.npc.walk) at([], 'balance.yaml needs npc.walk, somebody walks');
  if (!atmosphere)
    at([], 'visuals/atmosphere.yaml is needed: the timetable counts in hours of its day');
  for (const { id, category, giver } of quests?.quests ?? []) {
    if (giver === npcId && category === 'main')
      at([], `${npcId} gives the main quest ${id}: the story needs somebody who stands`);
  }
  for (const { id, npc } of quests?.boards ?? []) {
    if (npc === npcId) at([], `${npcId} keeps the board "${id}": a board stands`);
  }
  const { companion } = route;
  if (companion?.kind === 'person')
    checkLook(companion.look, (what) => at(['companion', 'look'], what));
  const person = npcs.get(npcId)?.value;
  if (!person) return;
  if (person.chest) at([], `${npcId} keeps the chests: a keeper never walks`);
  if (person.kit !== 'none') at([], `${npcId} has the kit "${person.kit}": things do not walk`);
  checkLook(person.look, (what) => at([], `${npcId} ${what}`));
}

function checkLook({ wear, weapon, offhand }: NpcLook, report: (what: string) => void): void {
  for (const { piece } of wear ?? []) {
    if (STIFF_CLOTHES.has(piece)) report(`wears "${piece}", which is made for people who stand`);
  }
  for (const asset of [weapon, offhand]) {
    if (asset && UPRIGHT.test(asset))
      report(`carries "${asset}", which is made for people who stand`);
  }
}

/** `h:mm` of a game hour. */
function clock(hour: number): string {
  const minutes = Math.round((((hour % 24) + 24) % 24) * 60) % 1440;
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`;
}

const lengthOf = (path: readonly WalkPoint[]): number =>
  path.slice(1).reduce((sum, b, i) => {
    const a = path[i] as WalkPoint;
    return sum + Math.hypot(b.x - a.x, b.z - a.z);
  }, 0);

/** The way of every leg, by map and everything else that decides it: `checkContent` runs often in one process. */
const FOUND = new WeakMap<ZoneMap, Map<string, WalkPoint[] | null>>();

function wayOf(
  map: ZoneMap,
  ground: WalkGround,
  keepOff: readonly KeepOff[],
  points: readonly WalkPoint[],
): WalkPoint[] | null {
  let found = FOUND.get(map);
  if (!found) FOUND.set(map, (found = new Map<string, WalkPoint[] | null>()));
  const key = JSON.stringify([points, keepOff]);
  let way = found.get(key);
  if (way === undefined) found.set(key, (way = findWalk(ground, points)));
  return way;
}

function compileRoute(
  zone: Zone,
  placement: NpcPlacement,
  route: NpcRoute,
  { maps, mobs, balance, atmosphere }: WalkersInput,
  at: Report,
): WalkPlan | null {
  if (zone.map === undefined) {
    at([], 'walking needs a zone with a map');
    return null;
  }
  const map = maps.get(zone.map);
  // Unknown or broken: the map says so itself, not everybody who would walk on it.
  if (!map) return null;
  const rules = balance?.npc.walk;
  // A map of another size has no matching coordinates (reported by checkZoneAgainstMap).
  if (!rules || !atmosphere || map.width_m !== zone.size.width) return null;
  const stopOf = (id: string) => route.stops.find((stop) => stop.id === id) as NpcRouteStop;
  const point = ({ x, z }: WalkPoint): WalkPoint => ({ x: roundMm(x), z: roundMm(z) });
  const keepOff: KeepOff[] = [
    ...zone.npcs.flatMap(({ npc, x, z, route: other }) =>
      npc === placement.npc || other ? [] : [{ x, z, radius: WALK_PERSON_CLEARANCE_M }],
    ),
    ...(zone.waystones ?? []).map(({ x, z }) => ({ x, z, radius: WALK_STONE_CLEARANCE_M })),
  ].filter(({ x, z }) =>
    // Too near to a stop is a problem of the stop (npc-places.ts), it must not hide the way.
    route.stops.every((stop) => Math.hypot(stop.x - x, stop.z - z) >= NPC_SPACING_M),
  );
  const ground = walkGroundOf(map, keepOff);

  const dayMs = atmosphere.day_length_s * 1000;
  const minStayMs = Math.round(rules.min_stay_s * 1000);
  const inCycle = (ms: number) => ((Math.round(ms) % dayMs) + dayMs) % dayMs;
  const legs: WalkLeg[] = [];
  const timetable: string[] = [];
  let from = stopOf((route.stops[0] as NpcRouteStop).id);
  for (const [i, trip] of route.trips.entries()) {
    const to = stopOf(trip.to);
    const points = [from, ...(trip.via ?? []), to].map(point);
    const closed = points.findIndex((p) => !ground.free(p.x, p.z));
    if (closed >= 0) {
      const { x, z } = points[closed] as WalkPoint;
      at(['trips', i], `(${x}, ${z}) has no 0.6 m of free ground around it`);
      return null;
    }
    const way = wayOf(map, ground, keepOff, points);
    if (!way) {
      at(['trips', i], `no way from "${from.id}" to "${to.id}"`);
      return null;
    }
    if (lengthOf(way) < WALK_MIN_LEG_M) {
      const metres = lengthOf(way).toFixed(1);
      at(
        ['trips', i],
        `only ${metres} m from "${from.id}" to "${to.id}" (min ${WALK_MIN_LEG_M} m)`,
      );
      return null;
    }
    const broken = way
      .slice(1)
      .findIndex((b, k) => blockedOn(ground, way[k] as WalkPoint, b) !== null);
    if (broken >= 0) throw new Error(`the way of ${placement.npc} is not free at piece ${broken}`);
    checkCreatures(zone, map, mobs, way, (message) => at(['trips', i], message));
    const depart_ms = inCycle((trip.departs / 24) * dayMs - atmosphere.time_offset_s * 1000);
    const durationMs = Math.max(1, Math.round((lengthOf(way) / route.speed_mps) * 1000));
    legs.push({
      depart_ms,
      arrive_ms: depart_ms + durationMs,
      from: from.id,
      to: to.id,
      path: way.map(({ x, z }) => [x, z] as [number, number]),
    });
    const arrives = trip.departs + (durationMs / dayMs) * 24;
    timetable.push(`${clock(trip.departs)} "${from.id}" → "${to.id}" ${clock(arrives)}`);
    from = to;
  }
  let fits = true;
  legs.forEach((leg, i) => {
    const next = legs[(i + 1) % legs.length] as WalkLeg;
    // The only leg of a day waits for itself.
    const until = legs.length === 1 ? dayMs : inCycle(next.depart_ms - leg.depart_ms);
    const stayMs = until - (leg.arrive_ms - leg.depart_ms);
    if (stayMs >= minStayMs) return;
    fits = false;
    at(
      ['trips', (i + 1) % legs.length, 'departs'],
      `stays ${(stayMs / 1000).toFixed(0)} s at "${leg.to}" (min ${rules.min_stay_s} s): ${timetable.join(', ')}`,
    );
  });
  if (!fits) return null;
  return {
    cycle_ms: dayMs,
    min_stay_ms: minStayMs,
    stops: route.stops.map(({ id, x, z, face }) => ({
      id,
      ...point({ x, z }),
      heading: Math.atan2(face.x - x, face.z - z),
    })),
    legs: legs.sort((a, b) => a.depart_ms - b.depart_ms),
  };
}

/** The way keeps away from the sight of aggressive creatures; the nearest place is named. */
function checkCreatures(
  zone: Zone,
  map: ZoneMap,
  mobs: Collection<Mob>,
  way: readonly WalkPoint[],
  report: (message: string) => void,
): void {
  let nearest: { mob: string; gap: number; at: WalkPoint } | undefined;
  for (let i = 1; i < way.length; i++) {
    const [a, b] = [way[i - 1] as WalkPoint, way[i] as WalkPoint];
    const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z)));
    for (let k = 0; k <= steps; k++) {
      const at = { x: a.x + ((b.x - a.x) * k) / steps, z: a.z + ((b.z - a.z) * k) / steps };
      const threat = nearestThreat(zone, map, mobs, at);
      if (threat && (!nearest || threat.gap < nearest.gap)) nearest = { ...threat, at };
    }
  }
  if (!nearest || nearest.gap >= WALK_AGGRO_CLEARANCE_M) return;
  const { mob, gap, at } = nearest;
  report(
    `passes ${Math.max(0, gap).toFixed(1)} m from the sight of ${mob} at (${at.x.toFixed(0)}, ${at.z.toFixed(0)}) (min ${WALK_AGGRO_CLEARANCE_M} m)`,
  );
}

/** `at_stop` names a stop of everybody who uses the dialogue, or the road. */
function checkStopConditions(
  { npcs, dialogues }: WalkersInput,
  routes: ReadonlyMap<string, NpcRoute>,
): ContentIssue[] {
  const issues: ContentIssue[] = [];
  for (const { value: dialogue, source } of dialogues.values()) {
    const speakers = [...npcs.values()].filter(({ value }) => value.dialogue === dialogue.id);
    const check = (when: DialogueCondition | undefined, path: PropertyKey[]): void => {
      const stop = when?.at_stop;
      if (stop === undefined) return;
      const at = (message: string) =>
        issues.push(issueAt(source, [...path, 'when', 'at_stop'], message));
      for (const { value: npc } of speakers) {
        const route = routes.get(npc.id);
        if (!route) at(`${npc.id} does not walk: never true`);
        else if (stop !== WALK_ROAD && !route.stops.some(({ id }) => id === stop))
          at(`${npc.id} has no stop "${stop}": never true`);
      }
    };
    dialogue.start.forEach(({ when }, i) => check(when, ['start', i]));
    for (const [id, { options }] of Object.entries(dialogue.nodes))
      options.forEach(({ when }, i) => check(when, ['nodes', id, 'options', i]));
  }
  return issues;
}
