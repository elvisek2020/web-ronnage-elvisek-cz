/**
 * Map marks of the minimap and the zone map (docs/milestones/M4.5.md §7.3–7.4). Pure: which
 * dots to draw, where and how. Only entities from `NavSource.entities()` (the client's AOI state)
 * become dots, so the map never shows more than the 3D view could.
 */
import type { ConBandRules } from '@ronnage/content-schema';
import { conBand } from '@ronnage/shared';
import { MINIMAP_ZOOM_RADII_M } from '../../settings/settings-schema';
import { clampToRadius, distance, projectToCircle, type CircleView } from './geometry';
import {
  CON_COLORS,
  DESTINATION_COLOR,
  PIN_COLOR,
  PLAYER_COLOR,
  TOWN_COLOR,
  WAYSTONE_KNOWN_COLOR,
  WAYSTONE_UNKNOWN_COLOR,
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
}

/**
 * M6.2 adds `waystone` (a standing stone: known ones turquoise, unknown grey), M4.15 `flag` (where
 * the character is walking to).
 */
export type MarkShape = 'diamond' | 'circle' | 'triangle' | 'pin' | 'town' | 'waystone' | 'flag';

export interface MarkStyle {
  shape: MarkShape;
  color: string;
  /** Dead mob: drawn faded. */
  faded: boolean;
  /** The selected target: ring around the dot. */
  ring: boolean;
}

/** Shape and colour of an entity dot: players blue diamonds, mobs by difficulty, aggressive = ▲. */
export function entityMarkStyle(
  entity: MarkEntity,
  selfLevel: number,
  conBands: ConBandRules | null,
  targetId: number | null,
): MarkStyle {
  const ring = targetId !== null && entity.id === targetId;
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
  /** Pulled onto the rim because the point lies outside (town, pin and destination only). */
  clamped: boolean;
  /** M4.15: metres from the centre, shown next to a destination flag on the rim. */
  distanceM?: number;
}

export interface CircleMarkOptions {
  selfLevel: number;
  conBands: ConBandRules | null;
  targetId: number | null;
  pin: { x: number; z: number } | null;
  town: { x: number; z: number } | null;
  /** Rim inset in pixels for clamped marks (so the icon stays fully inside). */
  rimInsetPx?: number;
  /** M6.2: waystones of the zone (`known` = discovered or known by default); inside only. */
  waystones?: ReadonlyArray<{ id: string; x: number; z: number; known: boolean }>;
  /** M4.15: where the character is walking to (gold flag, on the rim with its distance). */
  destination?: { x: number; z: number } | null;
}

/** M4.15: rim inset of the destination flag (its cloth stands above the point). */
const FLAG_INSET_PX = 14;

/**
 * Marks of a round map in draw order (town, pin, entities, target, destination last): entities
 * outside the circle are left out; the town, the pin and the destination stick to the rim.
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
  if (options.pin) fixed('pin', options.pin, 'pin', PIN_COLOR);

  const r2 = view.radiusPx * view.radiusPx;
  for (const stone of options.waystones ?? []) {
    const { sx, sy } = projectToCircle(view, stone.x, stone.z);
    if (sx * sx + sy * sy > r2) continue;
    marks.push({
      key: `waystone:${stone.id}`,
      shape: 'waystone',
      color: stone.known ? WAYSTONE_KNOWN_COLOR : WAYSTONE_UNKNOWN_COLOR,
      faded: false,
      ring: false,
      sx,
      sy,
      clamped: false,
    });
  }
  let target: CircleMark | null = null;
  for (const entity of entities) {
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
  if (target) marks.push(target);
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

/** M4.15: hit radius of the pin on a map (px). */
export const PIN_HIT_PX = 12;
/** The head of a drawn pin stands this high above its point (px, `drawMark` with size 6). */
const PIN_HEAD_PX = 12;

/**
 * M4.15: true when a click at the offset (dx, dy) from the pin's point (px, y down) hits the drawn
 * pin: its point, its head above it or anything between, within `PIN_HIT_PX`.
 */
export function hitsPin(dx: number, dy: number): boolean {
  const along = Math.min(0, Math.max(-PIN_HEAD_PX, dy));
  return Math.hypot(dx, dy - along) <= PIN_HIT_PX;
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
