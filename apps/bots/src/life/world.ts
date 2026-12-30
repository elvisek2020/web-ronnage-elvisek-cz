/**
 * M4.19 (docs/modules/bots.md, „Služba“): what a bot of the life knows about a zone, computed once from the
 * content bundle: hunting grounds, places worth a walk, people, regions, and where one can stand. Pure.
 */
import {
  type BotsLife,
  castlesOf,
  type ContentBundle,
  isInCastle,
  type Item,
  questCatalogOf,
  type QuestCatalog,
  type ZoneArea,
} from '@ronnage/content-schema';
import {
  type BotGrid,
  botGridFor,
  type HurtingGround,
  hurtingGroundOf,
  hurtsAt,
  isReachable,
  type Point,
  type QuestWorld,
  questWorldOf,
  type Random,
  type ShopWorld,
  shopWorldOf,
} from '@ronnage/loadtest/kit';
import { areaAt, isPlacedFor } from '@ronnage/shared';
import { contentForBots, creaturePeopleOf } from '../rare';

/** Half extents, like a rectangle; a round spawn has both equal to its radius. */
export interface Ground extends Point {
  halfW: number;
  halfD: number;
  /** Level of the creatures; null = whatever the bot may hunt (grounds of quests). */
  level: number | null;
  /** Level of the strongest creature around that attacks by itself, 0 = none does (or a quest leads there). */
  danger: number;
  /** Region it lies in. */
  region: string | null;
}

export interface Place extends Point {
  /** Region around it (also around a settlement). */
  region: string | null;
  /** Settlement it lies in. */
  town: string | null;
}

export interface Person extends Place {
  npcId: string;
  trader: boolean;
}

export interface Region {
  id: string;
  min: number;
  max: number;
}

type Rect = ZoneArea['rect'];

export const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.z - b.z);

/** Distance of a point from a rectangle, 0 inside. */
const rectDistance = (rect: Rect, at: Point): number =>
  Math.hypot(
    Math.max(rect.x - at.x, 0, at.x - rect.x - rect.width),
    Math.max(rect.z - at.z, 0, at.z - rect.z - rect.depth),
  );

type Box = Pick<Ground, 'x' | 'z' | 'halfW' | 'halfD'>;

/** M4.18 mixes the herds: creatures of two spawns share the ground. */
const overlap = (a: Box, b: Box): boolean =>
  Math.abs(a.x - b.x) < a.halfW + b.halfW && Math.abs(a.z - b.z) < a.halfD + b.halfD;

/** R2.3: a step of a chain in `isInvaded`. */
export const chainPlaceKey = (chainId: string, step: string): string => `${chainId}/${step}`;

export class LifeWorld {
  readonly zoneId: string;
  readonly rules: BotsLife;
  /** Where one can walk to and stay: without burning ground and its edge. */
  readonly grid: BotGrid;
  readonly hazards: HurtingGround | null;
  readonly grounds: readonly Ground[];
  /** Crossroads, stones and sights: where a walk leads. */
  readonly places: readonly Place[];
  /** Middle of every settlement. */
  readonly towns: readonly Place[];
  readonly people: readonly Person[];
  /** What players come to click on: people, waystones, things of quests. */
  private readonly clickable: readonly Point[];
  readonly regions: ReadonlyMap<string, Region>;
  readonly items: Readonly<Record<string, Item>>;
  readonly quests: QuestCatalog | null;
  readonly questWorld: QuestWorld | undefined;
  readonly shopWorld: ShopWorld;
  readonly currencyId: string;
  /** Between two draughts (the common wait of all consumables). */
  readonly drinkEveryMs: number;
  /** Farthest `npc_interact` with a reserve. */
  readonly approachM: number;
  /** R2.2: templates of creatures that are people, never prey. */
  readonly creaturePeople: ReadonlySet<string>;
  private readonly wild: readonly ZoneArea[];
  private readonly townAreas: readonly ZoneArea[];
  /** Settlement attacked by an invasion, by event id; places of the steps of chains by `chainPlaceKey`. */
  private readonly invaded: Map<string, Rect>;

  constructor(bundle: ContentBundle, zoneId: string, rules: BotsLife) {
    const content = contentForBots(bundle);
    this.creaturePeople = creaturePeopleOf(content);
    this.zoneId = zoneId;
    this.rules = rules;
    const grid = botGridFor(content, zoneId);
    this.hazards = hurtingGroundOf(content, grid);
    this.grid = this.hazards?.grid ?? grid;
    const zone = content.zones[zoneId];
    if (!zone) throw new Error(`unknown zone ${zoneId}`);
    const map = zone.map === undefined ? undefined : content.maps[zone.map];
    const cap = content.balance.xp_curve.max_level;
    this.wild = zone.areas.filter((area) => area.kind === 'wild');
    this.townAreas = zone.areas.filter((area) => area.kind === 'town');
    this.regions = new Map(
      this.wild.map(({ id, level_range: range }) => [
        id,
        { id, min: range?.min ?? 1, max: range?.max ?? cap },
      ]),
    );
    this.items = content.items;
    this.quests = questCatalogOf(content);
    this.questWorld = questWorldOf(content);
    this.shopWorld = shopWorldOf(content);
    this.currencyId = content.balance.currency.id;
    this.drinkEveryMs = content.balance.inventory.use_cooldown_s * 1000;
    this.approachM = this.shopWorld.approachM;

    const spawns = zone.spawns.flatMap((spawn) => {
      const mob = content.mobs[spawn.mob];
      if (!mob) return [];
      let box: Box;
      if ('area' in spawn) {
        const area = map?.areas.find(({ name }) => name === spawn.area);
        if (!area) return [];
        const { width, depth } = area;
        box = {
          x: area.x + width / 2,
          z: area.z + depth / 2,
          halfW: width / 2,
          halfD: depth / 2,
        };
      } else {
        box = { ...spawn.center, halfW: spawn.radius, halfD: spawn.radius };
      }
      return [{ mob, box }];
    });
    const fierce = spawns.filter(({ mob }) => mob.ai.type === 'aggressive');
    this.grounds = spawns
      // Rare and strong creatures are for players, and so are those that are people (R2.2).
      .filter(({ mob }) => mob.rank === 'normal' && mob.ai.leash_reset !== true)
      .filter(({ mob }) => !this.creaturePeople.has(mob.id))
      .map(({ mob, box }) => ({
        ...box,
        level: mob.level,
        danger: Math.max(
          0,
          ...fierce.filter((other) => overlap(other.box, box)).map((other) => other.mob.level),
        ),
        region: this.regionAt(box),
      }));

    const place = (at: Point): Place => ({
      x: at.x,
      z: at.z,
      region: this.regionAt(at),
      town: this.townAt(at),
    });
    const middle = ({ rect }: ZoneArea): Point => ({
      x: rect.x + rect.width / 2,
      z: rect.z + rect.depth / 2,
    });
    // One entry per crossroads: a signpost has several boards.
    const signs = new Map(
      (map?.props ?? [])
        .filter((prop) => prop.model === 'signpost')
        .map((prop) => [`${prop.x}:${prop.z}`, place(prop)]),
    );
    // H1: a castle belongs to the players.
    const castles = castlesOf(content, zone);
    const sights = zone.areas.filter((area) => area.kind === 'landmark' && !castles.includes(area));
    this.places = [
      ...signs.values(),
      ...(zone.waystones ?? []).filter((stone) => !isInCastle(castles, stone)).map(place),
      ...sights.map((area) => place(middle(area))),
    ].filter((at) => this.near(at, 6, () => 0.5) !== null);
    this.towns = this.townAreas.map((area) => place(middle(area)));
    // Nobody visits people who walk (M6.5): a bot would hold them, and the road belongs to players. Their stops stay free.
    this.people = zone.npcs
      // P4: where a person stands before any story; a bot finishes none of those.
      .filter((npc) => !npc.route && isPlacedFor(npc, () => false))
      .filter((npc) => !isInCastle(castles, npc))
      .map((npc) => ({
        ...place(npc),
        npcId: npc.npc,
        trader: content.npcs[npc.npc]?.shop !== undefined,
      }));
    this.clickable = [
      ...this.people,
      ...zone.npcs.flatMap(({ route }) => route?.stops ?? []),
      ...(zone.waystones ?? []),
      ...(content.quests?.objects ?? []).flatMap((object) => object.points),
    ].map(({ x, z }) => ({ x, z }));
    this.invaded = new Map(
      (content.events?.invasions ?? []).flatMap((event) => {
        const area = zone.areas.find(({ id }) => id === event.area);
        return area && event.zone === zoneId ? [[event.id, area.rect] as const] : [];
      }),
    );
    for (const { id, zone: zoneOf, steps } of content.events?.chains ?? []) {
      if (zoneOf !== zoneId) continue;
      for (const [step, { place }] of Object.entries(steps)) {
        const { center, radius } = place;
        this.invaded.set(chainPlaceKey(id, step), {
          x: center.x - radius,
          z: center.z - radius,
          width: 2 * radius,
          depth: 2 * radius,
        });
      }
    }
  }

  regionAt(at: Point): string | null {
    return areaAt(this.wild, at.x, at.z)?.id ?? null;
  }

  townAt(at: Point): string | null {
    return areaAt(this.townAreas, at.x, at.z)?.id ?? null;
  }

  /** Burning ground. */
  hurts(at: Point): boolean {
    return this.hazards !== null && hurtsAt(this.hazards, at.x, at.z);
  }

  /** Somebody standing here would cover what players come for. */
  isInTheWay(at: Point): boolean {
    return this.clickable.some((point) => distance(point, at) < this.rules.clear_m);
  }

  /** Creatures of the first levels live here (`life.beginners`): people who start hunt them. */
  isForBeginners(at: Point): boolean {
    const highest = this.rules.beginners?.level ?? 0;
    return this.grounds.some(
      (ground) =>
        ground.level !== null &&
        ground.level <= highest &&
        Math.abs(at.x - ground.x) <= ground.halfW &&
        Math.abs(at.z - ground.z) <= ground.halfD,
    );
  }

  /** The invasion or the step of a chain reaches this place. */
  isInvaded(eventId: string, at: Point): boolean {
    const rect = this.invaded.get(eventId);
    return rect !== undefined && rectDistance(rect, at) <= this.rules.yield.retreat_m;
  }

  /** A region a bot of this level may hunt in. */
  suits(region: string | null, level: number): boolean {
    const range = region === null ? undefined : this.regions.get(region);
    const { below, above } = this.rules.prey;
    return range !== undefined && range.min <= level + above && range.max >= level - below;
  }

  /** A region that is not too dangerous to walk through. */
  safe(region: string | null, level: number): boolean {
    const range = region === null ? undefined : this.regions.get(region);
    return range !== undefined && range.min <= level + this.rules.prey.above;
  }

  /** Random spot of a ground, null when no try hits walkable land. */
  spotIn(ground: Ground, random: Random): Point | null {
    for (let i = 0; i < 24; i++) {
      const at = {
        x: round(ground.x + (random() * 2 - 1) * ground.halfW),
        z: round(ground.z + (random() * 2 - 1) * ground.halfD),
      };
      if (isReachable(this.grid, at.x, at.z)) return at;
    }
    return null;
  }

  /** Random walkable point `min … max` metres from `at`, null when no try succeeds. */
  near(at: Point, max: number, random: Random, min = 0): Point | null {
    for (let i = 0; i < 32; i++) {
      // The first tries aim at the wanted ring, the later ones anywhere in the circle.
      const angle = random() * 2 * Math.PI + i * 2.4;
      const metres = min + (max - min) * (i < 16 ? random() : i / 32);
      const spot = {
        x: round(at.x + Math.sin(angle) * metres),
        z: round(at.z + Math.cos(angle) * metres),
      };
      if (isReachable(this.grid, spot.x, spot.z)) return spot;
    }
    return null;
  }
}

/** Centimetres keep the messages short. */
const round = (value: number): number => Math.round(value * 100) / 100;
