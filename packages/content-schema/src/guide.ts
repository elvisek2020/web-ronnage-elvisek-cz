/**
 * M4.5 (docs/milestones/M4.5.md §5.4): the "world guide" the client build bakes in as
 * `__WORLD_GUIDE__` (apps/client/vite.config.ts): named zone areas for the area banner, the map
 * and the compass town marker, plus the difficulty colour bands. Derived from the content bundle;
 * presentation data only (the server never reads it). Pure, no I/O.
 */
import type { ConBandRules, ZoneArea, ZoneAreaKind } from './schemas';
import type { Portal } from './portals';
import type { RespawnPoint, Waystone } from './world';

export interface WorldGuideArea {
  id: string;
  nameKey: string;
  kind: ZoneAreaKind;
  /** Recommended levels, null when the area has none (town, most landmarks). */
  levelRange: { min: number; max: number } | null;
  /** North-west corner and size in metres. */
  rect: { x: number; z: number; width: number; depth: number };
  /** M6.2 (optional in the type for fixtures; `worldGuideOf` always sets it): one-time discovery XP of the area (hidden place), null when it is no discovery. */
  discover?: { xp: number } | null;
  /** M6.2: viewpoint camera move on the first entry, null when the area is no vista. */
  vista?: { yawDeg: number; tiltDeg: number; distanceM: number } | null;
  /** H1: whoever stands in `from` is led to this point first (`ZoneArea.way_in`); absent = straight there. */
  wayIn?: { x: number; z: number; from: WorldGuideArea['rect'] };
}

/** M6.2: a waystone for the atlas, the minimap and the travel panel. */
export interface WorldGuideWaystone {
  id: string;
  nameKey: string;
  x: number;
  z: number;
  /** Known without discovering it (Lipovec). */
  knownByDefault: boolean;
  /** A quest teaches it: who knows it has perhaps never been there (the map, `ui/nav/known-regions.ts`). */
  taught?: true;
}

/** M6.2: a respawn point (atlas marker); unlocked by its waystone. */
export interface WorldGuideRespawnPoint {
  id: string;
  area: string;
  x: number;
  z: number;
  waystone: string;
}

/** R2.4: a portal; the server decides who may go through (`travel_rejected`), the client knows the quest from the log. */
export interface WorldGuidePortal {
  id: string;
  nameKey: string;
  x: number;
  z: number;
  useRadiusM: number;
  /** Where it leads. */
  arrive: { x: number; z: number };
  /** Asleep without it, calls while it runs, open after it; null = always open. */
  quest: string | null;
  /** P1: a boat at a pier instead of an arch; absent = an arch. */
  boat?: true;
}

export interface WorldGuideZone {
  /** In content order: the first area containing a point wins (`areaAt` in @ronnage/shared). */
  areas: WorldGuideArea[];
  /** Centre of the first `town` area (compass and map marker), null when the zone has none. */
  town: { x: number; z: number } | null;
  /** M6.2: waystones in content order (empty for zones without). */
  waystones?: WorldGuideWaystone[];
  /** M6.2: respawn points in content order (empty = the zone spawn point only). */
  respawnPoints?: WorldGuideRespawnPoint[];
  /** R2.4: portals in content order, absent = none. */
  portals?: WorldGuidePortal[];
}

/** M6.2: waystone numbers of `balance.world` the client UI predicts (the server decides). */
export interface WorldGuideTravel {
  /** `balance.world.waystone_use_radius_m`: "standing at a stone" (travel panel, atlas "here"). */
  waystoneUseRadiusM: number;
}

/** M4.18: a hazard as the client words it (`hazard.<id>.*`); the server decides every burn. */
export interface WorldGuideHazard {
  /** Share of the maximum HP per second. */
  hpPctPerS: number;
}

export interface WorldGuide {
  conBands: ConBandRules;
  /** M4.18: by id (= ground type), absent for content without hazards. */
  hazards?: Record<string, WorldGuideHazard>;
  /** M6.2 (optional in the type for fixtures; `worldGuideOf` sets it when the balance has `world`). */
  travel?: WorldGuideTravel;
  /** Keyed by zone id (`zone.greenhollow`); every zone of the bundle, also those without areas. */
  zones: Record<string, WorldGuideZone>;
}

/** The parts of a content bundle `worldGuideOf` reads. */
export interface WorldGuideSource {
  quests?: { quests: readonly { teaches?: string | undefined }[] } | undefined;
  zones: Record<
    string,
    {
      areas?: readonly ZoneArea[];
      waystones?: readonly Waystone[];
      respawn_points?: readonly RespawnPoint[];
      portals?: readonly Portal[] | undefined;
    }
  >;
  balance: {
    ui: { con_bands: ConBandRules };
    world?: { waystone_use_radius_m: number };
    hazards?: { grounds: Partial<Record<string, { hp_pct_per_s: number }>> };
  };
}

function guideArea(area: ZoneArea): WorldGuideArea {
  return {
    id: area.id,
    nameKey: area.name_key,
    kind: area.kind,
    levelRange: area.level_range ? { min: area.level_range.min, max: area.level_range.max } : null,
    rect: { x: area.rect.x, z: area.rect.z, width: area.rect.width, depth: area.rect.depth },
    discover: area.discover ? { xp: area.discover.xp } : null,
    vista: area.vista
      ? {
          yawDeg: area.vista.yaw_deg,
          tiltDeg: area.vista.tilt_deg,
          distanceM: area.vista.distance_m,
        }
      : null,
    ...(area.way_in && { wayIn: area.way_in }),
  };
}

/** Builds the guide from a (validated) bundle; zone keys sorted for a deterministic build. */
export function worldGuideOf(bundle: WorldGuideSource): WorldGuide {
  const zones: Record<string, WorldGuideZone> = {};
  const taught = new Set(bundle.quests?.quests.flatMap(({ teaches }) => teaches ?? []));
  for (const zoneId of Object.keys(bundle.zones).sort()) {
    const zone = bundle.zones[zoneId];
    const areas = (zone?.areas ?? []).map(guideArea);
    const town = areas.find((area) => area.kind === 'town');
    zones[zoneId] = {
      areas,
      town: town
        ? { x: town.rect.x + town.rect.width / 2, z: town.rect.z + town.rect.depth / 2 }
        : null,
      waystones: (zone?.waystones ?? []).map((stone) => ({
        id: stone.id,
        nameKey: stone.name_key,
        x: stone.x,
        z: stone.z,
        knownByDefault: stone.known_by_default,
        ...(taught.has(stone.id) ? { taught: true as const } : {}),
      })),
      respawnPoints: (zone?.respawn_points ?? []).map((point) => ({
        id: point.id,
        area: point.area,
        x: point.point.x,
        z: point.point.z,
        waystone: point.waystone,
      })),
      ...(zone?.portals && {
        portals: zone.portals.map((portal) => ({
          id: portal.id,
          nameKey: portal.name_key,
          ...portal.at,
          useRadiusM: portal.use_radius_m,
          arrive: { ...portal.arrive },
          quest: portal.requires?.quest ?? null,
          ...(portal.look === 'boat' ? { boat: true as const } : {}),
        })),
      }),
    };
  }
  const { trivial_max, easy_max, even_max, hard_max } = bundle.balance.ui.con_bands;
  const { hazards, world } = bundle.balance;
  return {
    conBands: { trivial_max, easy_max, even_max, hard_max },
    zones,
    ...(world ? { travel: { waystoneUseRadiusM: world.waystone_use_radius_m } } : {}),
    ...(hazards
      ? {
          hazards: Object.fromEntries(
            Object.entries(hazards.grounds).flatMap(([id, rule]) =>
              rule ? [[id, { hpPctPerS: rule.hp_pct_per_s }]] : [],
            ),
          ),
        }
      : {}),
  };
}
