/**
 * M4.5 (docs/milestones/M4.5.md §5.4): the "world guide" the client build bakes in as
 * `__WORLD_GUIDE__` (apps/client/vite.config.ts): named zone areas for the area banner, the map
 * and the compass town marker, plus the difficulty colour bands. Derived from the content bundle;
 * presentation data only (the server never reads it). Pure, no I/O.
 */
import type { ConBandRules, ZoneArea, ZoneAreaKind } from './schemas';

export interface WorldGuideArea {
  id: string;
  nameKey: string;
  kind: ZoneAreaKind;
  /** Recommended levels, null when the area has none (town, most landmarks). */
  levelRange: { min: number; max: number } | null;
  /** North-west corner and size in metres. */
  rect: { x: number; z: number; width: number; depth: number };
}

export interface WorldGuideZone {
  /** In content order: the first area containing a point wins (`areaAt` in @ronnage/shared). */
  areas: WorldGuideArea[];
  /** Centre of the first `town` area (compass and map marker), null when the zone has none. */
  town: { x: number; z: number } | null;
}

export interface WorldGuide {
  conBands: ConBandRules;
  /** Keyed by zone id (`zone.greenhollow`); every zone of the bundle, also those without areas. */
  zones: Record<string, WorldGuideZone>;
}

/** The parts of a content bundle `worldGuideOf` reads. */
export interface WorldGuideSource {
  zones: Record<string, { areas?: readonly ZoneArea[] }>;
  balance: { ui: { con_bands: ConBandRules } };
}

function guideArea(area: ZoneArea): WorldGuideArea {
  return {
    id: area.id,
    nameKey: area.name_key,
    kind: area.kind,
    levelRange: area.level_range ? { min: area.level_range.min, max: area.level_range.max } : null,
    rect: { x: area.rect.x, z: area.rect.z, width: area.rect.width, depth: area.rect.depth },
  };
}

/** Builds the guide from a (validated) bundle; zone keys sorted for a deterministic build. */
export function worldGuideOf(bundle: WorldGuideSource): WorldGuide {
  const zones: Record<string, WorldGuideZone> = {};
  for (const zoneId of Object.keys(bundle.zones).sort()) {
    const areas = (bundle.zones[zoneId]?.areas ?? []).map(guideArea);
    const town = areas.find((area) => area.kind === 'town');
    zones[zoneId] = {
      areas,
      town: town
        ? { x: town.rect.x + town.rect.width / 2, z: town.rect.z + town.rect.depth / 2 }
        : null,
    };
  }
  const { trivial_max, easy_max, even_max, hard_max } = bundle.balance.ui.con_bands;
  return { conBands: { trivial_max, easy_max, even_max, hard_max }, zones };
}
