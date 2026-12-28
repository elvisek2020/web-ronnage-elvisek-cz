/**
 * M6.1 (docs/milestones/M6.1.md §4 "For the client"): everything the client needs about quests, built
 * from the content bundle at build time and served by the Vite virtual module
 * `virtual:ronnage-quests` (own chunk, loaded with the world). Presentation data only: the server
 * decides everything and never reads it. Pure, type-only imports, no I/O (vite.config.ts imports it by
 * path like npc-guide.ts).
 *
 * The parts keep their content shapes on purpose: the pure functions of `@ronnage/shared` `quests.ts`
 * take the bundle part and this catalog alike, so server and client answer the same.
 */
import type { Encounter } from './encounters';
import type { DropTable, Mob, Zone, ZoneSpawn } from './schemas';
import type { EventsContent } from './events';
import type { ZoneMap } from './maps';
import type { QuestObjective, QuestsContent } from './quests';

/** Where an objective can be done: drawn by minimap and atlas; the direction shown = `hintToward`. */
export type QuestHint =
  | { shape: 'circle'; zone: string; x: number; z: number; radius: number }
  /** `x`, `z` = the lowest corner, like `ZoneArea.rect`. */
  | { shape: 'rect'; zone: string; x: number; z: number; width: number; depth: number }
  /**
   * A stone, a person or (kind `use`, in the order of `QuestObject.points`) one object point. `npc` (M6.5) = somebody who
   * walks, or stands in one place before a quest and in another after it (P4, `zone.npcs[].when`): `x` and `z` are the first of
   * them, the client puts the place of the moment there. `inOrder` (H1, `QuestObject.in_order`): the first open one is shown, not the nearest.
   */
  | { shape: 'point'; zone: string; x: number; z: number; npc?: string; inOrder?: true };

export interface QuestCatalog extends QuestsContent {
  /**
   * Quest or contract id → objective id → hints, best first. `kill`: at most 3 circles from the
   * spawns of the wanted mobs, the one the goal names (`near`) first, then those at the area a `visit` of the same stage asks for, then many
   * mobs near the giver before few or distant ones; `deliver`: the same for mobs that drop the item
   * with at least 30 % at a level up to `min_level` + 2, nearest to the giver first, and for a thing nobody drops the person whose
   * contracts give it (`contractGiverOf`); `event`: the place of the step; `encounter`: where it begins; `answer`: where the two fights that lend an answer begin; empty = nothing to point at. The pairs of a band in
   * one camp are one circle (R2.2). Every objective has an entry.
   */
  hints: Record<string, Record<string, QuestHint[]>>;
  /**
   * M4.18: rare hunts by quest and objective id (`rareHuntsOf`): the client counts `QuestEntry.hunt` against `after`.
   * Optional in the type for fixtures; `questCatalogOf` always sets it.
   */
  hunts?: Record<string, Record<string, RareHunt>>;
}

/** The parts of a content bundle `questCatalogOf` reads. */
export interface QuestCatalogSource {
  quests?: QuestsContent;
  zones: Readonly<Record<string, Zone>>;
  /** Rectangles of `mob_area` spawns. */
  maps: Readonly<Record<string, ZoneMap>>;
  mobs: Readonly<Record<string, Mob>>;
  drop_tables: Readonly<Record<string, DropTable>>;
  /** R2.3: places of the events an objective asks for. */
  events?: Pick<EventsContent, 'invasions' | 'chains'> | undefined;
  /** R2.4: where a fight of one's own begins. */
  encounters?: Readonly<Record<string, Encounter>> | undefined;
}

/** Builds the catalog from a (validated) bundle; null for a bundle without quests. */
export function questCatalogOf(bundle: QuestCatalogSource): QuestCatalog | null {
  const { quests: content } = bundle;
  if (!content) return null;
  const hints: QuestCatalog['hints'] = {};
  const collect = (
    owner: { id: string; min_level: number },
    giver: string,
    stages: readonly (readonly QuestObjective[])[],
  ) => {
    hints[owner.id] = Object.fromEntries(
      stages.flatMap((stage) =>
        stage.map((objective) => [
          objective.id,
          hintsOf(objective, { stage, giver, minLevel: owner.min_level }, content, bundle),
        ]),
      ),
    );
  };
  for (const quest of content.quests) {
    collect(
      quest,
      quest.giver,
      quest.stages.map((stage) => stage.objectives),
    );
  }
  for (const board of content.boards) {
    for (const contract of board.contracts) collect(contract, board.npc, [[contract.objective]]);
  }
  return { ...content, hints, hunts: rareHuntsOf(content, bundle.zones) };
}

/**
 * The one hint of an objective that tracker, minimap, compass and window point at. Points (for `use`
 * pass only the open ones): the nearest, or the first where the content wrote a way round. Grounds: the one the character stands in, else the first, which
 * is the one the quest means. Never the nearest ground: right behind the gate there is often a small one
 * that the text says nothing about.
 */
export function hintToward(
  hints: readonly QuestHint[],
  from: { x: number; z: number },
): QuestHint | null {
  const at = { ...from, width: 0, depth: 0 };
  const metres = (hint: QuestHint) =>
    hint.shape === 'rect'
      ? edgeDistance({ ...from, radius: 0 }, hint)
      : edgeDistance({ radius: 0, ...hint }, at);
  const [first] = hints;
  if (!first) return null;
  if (first.shape === 'point' && first.inOrder) return first;
  if (first.shape !== 'point') return hints.find((hint) => metres(hint) === 0) ?? first;
  return hints.reduce((best, hint) => (metres(hint) < metres(best) ? hint : best));
}

/**
 * Who gives an item for daily contracts (the turquoise embers: Ignác), null = nobody. The way to a goal that asks for something no
 * creature drops, and the name that stands beside it.
 */
export function contractGiverOf(
  { boards }: Pick<QuestsContent, 'boards'>,
  itemId: string,
): string | null {
  const gives = ({ contracts }: QuestsContent['boards'][number]) =>
    contracts.some(({ rewards }) => rewards.items?.some(({ item }) => item === itemId));
  return boards.find(gives)?.npc ?? null;
}

/** Circles of one objective. */
const MAX_CIRCLES = 3;
/** A mob drops the wanted item at least this often... */
const MIN_DROP_CHANCE = 0.3;
/** ...and is at most this many levels above the quest. */
const MAX_LEVELS_ABOVE = 2;
/** Kill grounds rank by mobs per (metres from the giver + this): beside the giver only the count counts. */
const NEARBY_M = 20;

interface HintContext {
  /** All objectives of the stage. */
  stage: readonly QuestObjective[];
  giver: string;
  minLevel: number;
}
interface ZoneEntry {
  id: string;
  zone: Zone;
}
type PointHint = Extract<QuestHint, { shape: 'point' }>;
type CircleHint = Extract<QuestHint, { shape: 'circle' }>;

/** One hint per zone, however many places the person has there. */
const personHints = (zones: readonly ZoneEntry[], npcId: string): PointHint[] =>
  zones.flatMap(({ id, zone }) => {
    const places = zone.npcs.filter((placement) => placement.npc === npcId);
    const [first] = places;
    if (!first) return [];
    const { npc, x, z } = first;
    const comesAndGoes = places.some(({ route, when }) => route ?? when);
    return [{ ...{ shape: 'point', zone: id, x, z }, ...(comesAndGoes && { npc }) }];
  });

const areaHints = (zones: readonly ZoneEntry[], areaId: string) =>
  zones.flatMap(({ id, zone }) =>
    zone.areas
      .filter((area) => area.id === areaId)
      .map(({ rect }) => ({ shape: 'rect' as const, zone: id, ...rect })),
  );

function hintsOf(
  objective: QuestObjective,
  context: HintContext,
  content: QuestsContent,
  source: QuestCatalogSource,
): QuestHint[] {
  const zones: ZoneEntry[] = Object.keys(source.zones)
    .sort()
    .flatMap((id) => {
      const zone = source.zones[id];
      return zone ? [{ id, zone }] : [];
    });
  const giver = personHints(zones, context.giver)[0];
  /** Metres from the giver to the edge of a ground. */
  const distance = ({ circle }: SpawnGround) =>
    giver?.zone === circle.zone
      ? edgeDistance(circle, { ...giver, width: 0, depth: 0 })
      : Number.MAX_VALUE;
  switch (objective.kind) {
    case 'talk':
      return personHints(zones, objective.npc);
    case 'visit':
      return areaHints(zones, objective.area);
    case 'waystone':
      return zones.flatMap(({ id, zone }) =>
        (zone.waystones ?? [])
          .filter((stone) => stone.id === objective.waystone)
          .map(({ x, z }): QuestHint => ({ shape: 'point', zone: id, x, z })),
      );
    case 'use': {
      const object = content.objects.find(({ id }) => id === objective.object);
      // Quest objects have no zone of their own: all of them lie in the only zone there is.
      const zone = zones[0]?.id;
      if (zone === undefined) return [];
      const inOrder = object?.in_order && { inOrder: true as const };
      return (object?.points ?? []).map(({ x, z }): QuestHint => ({
        ...{ shape: 'point', zone, x, z },
        ...inOrder,
      }));
    }
    case 'event': {
      // The place of the step it asks for, else the one where a chain begins (the client points at the step that runs).
      const chain = source.events?.chains?.find(({ id }) => id === objective.event);
      const step = chain?.steps[objective.step ?? chain.start];
      if (chain && step) {
        const { center, radius } = step.place;
        return [{ shape: 'circle', zone: chain.zone, ...center, radius }];
      }
      const raid = source.events?.invasions.find(({ id }) => id === objective.event);
      return raid
        ? [{ shape: 'circle', zone: raid.zone, ...raid.spawn.center, radius: raid.spawn.radius }]
        : [];
    }
    case 'encounter': {
      const encounter = source.encounters?.[objective.encounter];
      return encounter ? [{ shape: 'point', zone: encounter.zone, ...encounter.object.at }] : [];
    }
    case 'answer': {
      const lamp = Object.values(source.encounters ?? {}).find(({ lends }) => lends !== undefined);
      return lamp ? [{ shape: 'point', zone: lamp.zone, ...lamp.object.at }] : [];
    }
    case 'kill': {
      // „Prořeď smečku na dně Kotle“ next to „Sejdi do Popelného kotle“ means the pack down there.
      const visited = context.stage.flatMap((other) =>
        other.kind === 'visit' ? areaHints(zones, other.area) : [],
      );
      const isVisited = ({ circle }: SpawnGround) =>
        visited.some((rect) => rect.zone === circle.zone && edgeDistance(circle, rect) === 0);
      const { near } = objective;
      const isNamed = ({ circle }: SpawnGround) =>
        near !== undefined && edgeDistance(circle, { ...near, width: 0, depth: 0 }) === 0;
      const rank = (ground: SpawnGround) => (isNamed(ground) ? 2 : isVisited(ground) ? 1 : 0);
      const worth = (ground: SpawnGround) => ground.count / (distance(ground) + NEARBY_M);
      return spawnGrounds(zones, new Set(objective.mobs), source)
        .sort((a, b) => rank(b) - rank(a) || worth(b) - worth(a))
        .slice(0, MAX_CIRCLES)
        .map(({ circle }) => circle);
    }
    case 'deliver': {
      const wanted = new Set(
        Object.keys(source.mobs).filter((id) => {
          const mob = source.mobs[id];
          return (
            mob !== undefined &&
            mob.level <= context.minLevel + MAX_LEVELS_ABOVE &&
            dropChance(mob, objective.item, source.drop_tables) >= MIN_DROP_CHANCE
          );
        }),
      );
      const grounds = spawnGrounds(zones, wanted, source, { rare: false })
        .sort((a, b) => distance(a) - distance(b) || b.count - a.count)
        .slice(0, MAX_CIRCLES)
        .map(({ circle }) => circle);
      const from = grounds.length === 0 ? contractGiverOf(content, objective.item) : null;
      return from === null ? grounds : personHints(zones, from);
    }
  }
}

/** One spawn ground: how many wanted mobs live there at once. */
interface SpawnGround {
  circle: CircleHint;
  count: number;
  /** R2.2: `ai.pack_call.band` of who lives there. */
  band?: string;
}

/** Pairs of one band this near each other stand in the same camp (m between their middles). */
const CAMP_M = 20;

/**
 * R2.2: a band stands in pairs, each in a circle of a metre. Nobody finds that on a map, and the compass would point at one pair
 * while the player fights another: a camp is one ground with everybody in it.
 */
function campsOf(grounds: readonly SpawnGround[]): SpawnGround[] {
  const metres = (a: CircleHint, b: CircleHint) => Math.hypot(a.x - b.x, a.z - b.z);
  const camps: SpawnGround[][] = [];
  for (const ground of grounds) {
    const camp = camps.find((members) =>
      members.some(
        ({ band, circle }) =>
          band !== undefined &&
          band === ground.band &&
          circle.zone === ground.circle.zone &&
          metres(circle, ground.circle) <= CAMP_M,
      ),
    );
    if (camp) camp.push(ground);
    else camps.push([ground]);
  }
  return camps.map((members) => {
    const [first, ...others] = members as [SpawnGround, ...SpawnGround[]];
    if (others.length === 0) return first;
    const sum = (of: (ground: SpawnGround) => number) =>
      members.reduce((total, ground) => total + of(ground), 0);
    const circle: CircleHint = {
      ...first.circle,
      x: Math.round(sum((ground) => ground.circle.x) / members.length),
      z: Math.round(sum((ground) => ground.circle.z) / members.length),
    };
    circle.radius = Math.ceil(
      Math.max(...members.map((own) => metres(own.circle, circle) + own.circle.radius)),
    );
    return { ...first, circle, count: sum(({ count }) => count) };
  });
}

/** Where the wanted mobs live; several spawns of one mob area are one ground, the pairs of a camp too (zone order). */
function spawnGrounds(
  zones: readonly ZoneEntry[],
  wanted: ReadonlySet<string>,
  { maps, mobs }: Pick<QuestCatalogSource, 'maps' | 'mobs'>,
  { rare } = { rare: true },
): SpawnGround[] {
  const grounds = new Map<string, SpawnGround>();
  for (const { id, zone } of zones) {
    const map = zone.map === undefined ? undefined : maps[zone.map];
    for (const spawn of zone.spawns) {
      const common = wanted.has(spawn.mob);
      if (!common && !(rare && spawn.rare && wanted.has(spawn.rare.mob))) continue;
      let ground: Omit<CircleHint, 'shape' | 'zone'>;
      if ('area' in spawn) {
        const area = map?.areas.find((candidate) => candidate.name === spawn.area);
        if (!area) continue;
        const { x, z, width, depth } = area;
        // The circle with the area of the rectangle: neither the corners nor much beside it.
        const radius = Math.round(Math.sqrt((width * depth) / Math.PI));
        ground = { x: x + width / 2, z: z + depth / 2, radius };
      } else {
        ground = { ...spawn.center, radius: spawn.radius };
      }
      const key = `${id}|${ground.x}|${ground.z}|${ground.radius}`;
      const known = grounds.get(key);
      // A rare mob takes the place of a common one now and then: less than one at a time.
      const count = common ? spawn.count : (spawn.rare?.chance ?? 0);
      if (known) known.count += count;
      else {
        const circle: CircleHint = { shape: 'circle', zone: id, ...ground };
        grounds.set(key, { circle, count, band: mobs[spawn.mob]?.ai.pack_call?.band });
      }
    }
  }
  return campsOf([...grounds.values()]);
}

/** Metres between the edges of a circle and a rectangle (0 = they touch). */
function edgeDistance(
  circle: { x: number; z: number; radius: number },
  rect: { x: number; z: number; width: number; depth: number },
): number {
  const dx = Math.max(rect.x - circle.x, 0, circle.x - (rect.x + rect.width));
  const dz = Math.max(rect.z - circle.z, 0, circle.z - (rect.z + rect.depth));
  return Math.max(0, Math.hypot(dx, dz) - circle.radius);
}

/** Chance that one kill drops at least one piece of the item. */
function dropChance(mob: Mob, itemId: string, tables: QuestCatalogSource['drop_tables']): number {
  const table = mob.drop_table === undefined ? undefined : tables[mob.drop_table];
  let none = 1;
  for (const group of table?.groups ?? []) {
    let total = 0;
    let own = 0;
    for (const entry of group.items) {
      total += entry.weight;
      if (entry.item === itemId) own += entry.weight;
    }
    if (total > 0) none *= 1 - (group.chance * own) / total;
  }
  return 1 - none;
}

// --- rare hunts (M4.18) ------------------------------------------------------------------------------
//
// docs/milestones/M4.18.md §4: the ground a named rare mob comes to and how many ordinary kills there bring it at the
// latest. One rule for the simulation (module `quests`), the client build and content-build. Here and not in a file of its
// own: the Vite config of the client loads this file without a bundler.

export interface RareGround {
  /** `RareSpawn.after`; the smallest one when several spawns bring the same mob. */
  after: number;
  /**
   * Indices into `zone.spawns` of every spawn on the same ground (same `area`, or same circle): any ordinary mob of
   * these spawns counts, not only the one the rare mob replaces.
   */
  spawns: number[];
}

const groundKey = (spawn: ZoneSpawn): string =>
  'area' in spawn ? spawn.area : `${spawn.center.x}|${spawn.center.z}|${spawn.radius}`;

/** Content never changes while it is in use, and the simulation asks at every kill: each answer is worked out once. */
const groundsOfSpawns = new WeakMap<Zone['spawns'], ReadonlyMap<string, RareGround>>();
const huntsOfZones = new WeakMap<object, WeakMap<QuestObjective, RareHunt | null>>();

/** Grounds of the zone's rare mobs that have `after`, by mob id. */
export function rareGroundsOf(zone: Pick<Zone, 'spawns'>): ReadonlyMap<string, RareGround> {
  const known = groundsOfSpawns.get(zone.spawns);
  if (known) return known;
  const grounds = findRareGrounds(zone);
  groundsOfSpawns.set(zone.spawns, grounds);
  return grounds;
}

function findRareGrounds(zone: Pick<Zone, 'spawns'>): Map<string, RareGround> {
  const grounds = new Map<string, RareGround>();
  for (const { rare, ...spawn } of zone.spawns) {
    if (rare?.after === undefined) continue;
    const key = groundKey(spawn);
    const known = grounds.get(rare.mob);
    const spawns = zone.spawns.flatMap((other, index) => (groundKey(other) === key ? [index] : []));
    grounds.set(rare.mob, {
      after: Math.min(rare.after, known?.after ?? Infinity),
      spawns: [...new Set([...(known?.spawns ?? []), ...spawns])].sort((a, b) => a - b),
    });
  }
  return grounds;
}

/** One rare mob an objective waits for. */
export interface RareHunt {
  mobId: string;
  after: number;
}

/**
 * The hunt behind an objective: `kill` that only a rare mob with a known ground can fulfil, else null. Pass the `zones` of
 * the content itself, not a new object: the answer is remembered by both.
 */
export function rareHuntOf(
  objective: QuestObjective,
  zones: Readonly<Record<string, Pick<Zone, 'spawns'>>>,
): RareHunt | null {
  if (objective.kind !== 'kill') return null;
  let hunts = huntsOfZones.get(zones);
  if (!hunts) huntsOfZones.set(zones, (hunts = new WeakMap()));
  let hunt = hunts.get(objective);
  if (hunt === undefined) hunts.set(objective, (hunt = findRareHunt(objective, zones)));
  return hunt;
}

function findRareHunt(
  objective: Extract<QuestObjective, { kind: 'kill' }>,
  zones: Readonly<Record<string, Pick<Zone, 'spawns'>>>,
): RareHunt | null {
  const all = Object.values(zones);
  // A mob that always stands somewhere needs no waiting.
  if (all.some(({ spawns }) => spawns.some(({ mob }) => objective.mobs.includes(mob)))) return null;
  for (const zone of all) {
    const grounds = rareGroundsOf(zone);
    for (const mobId of objective.mobs) {
      const ground = grounds.get(mobId);
      if (ground) return { mobId, after: ground.after };
    }
  }
  return null;
}

/** Quest or contract id → objective id → hunt; quests without one are left out. */
export function rareHuntsOf(
  content: Pick<QuestsContent, 'quests' | 'boards'>,
  zones: Readonly<Record<string, Pick<Zone, 'spawns'>>>,
): Record<string, Record<string, RareHunt>> {
  const result: Record<string, Record<string, RareHunt>> = {};
  const collect = (id: string, objectives: readonly QuestObjective[]) => {
    const hunts = objectives.flatMap((objective): [string, RareHunt][] => {
      const hunt = rareHuntOf(objective, zones);
      return hunt ? [[objective.id, hunt]] : [];
    });
    if (hunts.length > 0) result[id] = Object.fromEntries(hunts);
  };
  for (const quest of content.quests) {
    collect(
      quest.id,
      quest.stages.flatMap((stage) => stage.objectives),
    );
  }
  for (const board of content.boards) {
    for (const contract of board.contracts) collect(contract.id, [contract.objective]);
  }
  return result;
}
