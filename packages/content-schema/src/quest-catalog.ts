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
import type { DropTable, Mob, Zone } from './schemas';
import type { ZoneMap } from './maps';
import type { QuestObjective, QuestsContent } from './quests';

/** Where an objective can be done: drawn by minimap and atlas; the direction shown = `hintToward`. */
export type QuestHint =
  | { shape: 'circle'; zone: string; x: number; z: number; radius: number }
  /** `x`, `z` = the lowest corner, like `ZoneArea.rect`. */
  | { shape: 'rect'; zone: string; x: number; z: number; width: number; depth: number }
  /** A stone, a person or (kind `use`, in the order of `QuestObject.points`) one object point. */
  | { shape: 'point'; zone: string; x: number; z: number };

export interface QuestCatalog extends QuestsContent {
  /**
   * Quest or contract id → objective id → hints, best first. `kill`: at most 3 circles from the
   * spawns of the wanted mobs, those at the area a `visit` of the same stage asks for first, then many
   * mobs near the giver before few or distant ones; `deliver`: the same for mobs that drop the item
   * with at least 30 % at a level up to `min_level` + 2, nearest to the giver first; empty = nothing to point at. Every objective has an
   * entry.
   */
  hints: Record<string, Record<string, QuestHint[]>>;
}

/** The parts of a content bundle `questCatalogOf` reads. */
export interface QuestCatalogSource {
  quests?: QuestsContent;
  zones: Readonly<Record<string, Zone>>;
  /** Rectangles of `mob_area` spawns. */
  maps: Readonly<Record<string, ZoneMap>>;
  mobs: Readonly<Record<string, Mob>>;
  drop_tables: Readonly<Record<string, DropTable>>;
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
  return { ...content, hints };
}

/**
 * The one hint of an objective that tracker, minimap, compass and window point at. Points (for `use`
 * pass only the open ones): the nearest. Grounds: the one the character stands in, else the first, which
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
  if (first.shape !== 'point') return hints.find((hint) => metres(hint) === 0) ?? first;
  return hints.reduce((best, hint) => (metres(hint) < metres(best) ? hint : best));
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

const personHints = (zones: readonly ZoneEntry[], npcId: string): PointHint[] =>
  zones.flatMap(({ id, zone }) =>
    zone.npcs
      .filter((placement) => placement.npc === npcId)
      .map(({ x, z }): PointHint => ({ shape: 'point', zone: id, x, z })),
  );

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
      const points = content.objects.find((object) => object.id === objective.object)?.points;
      // Quest objects have no zone of their own: all of them lie in the only zone there is.
      const zone = zones[0]?.id;
      if (zone === undefined) return [];
      return (points ?? []).map(({ x, z }): QuestHint => ({ shape: 'point', zone, x, z }));
    }
    case 'kill': {
      // „Prořeď smečku na dně Kotle“ next to „Sejdi do Popelného kotle“ means the pack down there.
      const visited = context.stage.flatMap((other) =>
        other.kind === 'visit' ? areaHints(zones, other.area) : [],
      );
      const near = ({ circle }: SpawnGround) =>
        visited.some((rect) => rect.zone === circle.zone && edgeDistance(circle, rect) === 0);
      const worth = (ground: SpawnGround) => ground.count / (distance(ground) + NEARBY_M);
      return spawnGrounds(zones, new Set(objective.mobs), source.maps)
        .sort((a, b) => Number(near(b)) - Number(near(a)) || worth(b) - worth(a))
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
      return spawnGrounds(zones, wanted, source.maps, { rare: false })
        .sort((a, b) => distance(a) - distance(b) || b.count - a.count)
        .slice(0, MAX_CIRCLES)
        .map(({ circle }) => circle);
    }
  }
}

/** One spawn ground: how many wanted mobs live there at once. */
interface SpawnGround {
  circle: CircleHint;
  count: number;
}

/** Where the wanted mobs live; several spawns of one mob area are one ground (zone order). */
function spawnGrounds(
  zones: readonly ZoneEntry[],
  wanted: ReadonlySet<string>,
  maps: QuestCatalogSource['maps'],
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
      else grounds.set(key, { circle: { shape: 'circle', zone: id, ...ground }, count });
    }
  }
  return [...grounds.values()];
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
