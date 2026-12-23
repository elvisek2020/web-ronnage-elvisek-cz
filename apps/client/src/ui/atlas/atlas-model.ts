/**
 * M6.2 world atlas, the DOM-free parts (docs/milestones/M6.2.md §12.1): which labels to show at
 * which zoom, the state of every waystone marker, the stone the character stands at, the share of
 * the explored map and the pan/zoom view maths. Pure and unit-tested; `atlas.ts` draws.
 */
import {
  type ConBand,
  type ConBandRules,
  type WorldGuideArea,
  type WorldGuideRespawnPoint,
  type WorldGuideWaystone,
  type WorldGuideZone,
} from '@ronnage/content-schema';
import { conBand } from '@ronnage/shared';
import { isRegionArea } from '../nav/area-tracker';
import type { FogGrid } from '../nav/fog';

export { isRegionArea };

/** Zoom range of the atlas view relative to "whole zone fits". */
export const ATLAS_MIN_ZOOM = 1;
export const ATLAS_MAX_ZOOM = 8;

export type AtlasLabelKind = 'region' | 'town' | 'landmark' | 'vista' | 'hidden' | 'area';

export interface AtlasLabel {
  id: string;
  kind: AtlasLabelKind;
  nameKey: string;
  /** Anchor in metres. */
  x: number;
  z: number;
  levelRange: { min: number; max: number } | null;
  /** Shown from this zoom on (1 = always). */
  minZoom: number;
  /** Respawn point in this town. */
  respawn: boolean;
  /** North edge of the place (m): a town's name moves there while the people inside are shown. */
  topZ: number;
}

/**
 * Labels of the atlas in draw order (regions under towns under landmarks). Hidden places (areas
 * with `discover`) are shown only once discovered; vistas always (they are viewpoints to visit).
 * Small old areas of the valley appear only when zoomed in.
 */
export function atlasLabels(
  zone: Pick<WorldGuideZone, 'areas' | 'respawnPoints' | 'waystones'>,
  discoveredLandmarks: ReadonlySet<string>,
): AtlasLabel[] {
  const respawnAreas = new Set((zone.respawnPoints ?? []).map((point) => point.area));
  const out: AtlasLabel[] = [];
  const push = (area: WorldGuideArea, kind: AtlasLabelKind, minZoom: number) => {
    const { rect } = area;
    out.push({
      id: area.id,
      kind,
      nameKey: area.nameKey,
      x: rect.x + rect.width / 2,
      z: rect.z + rect.depth / 2,
      levelRange: area.levelRange,
      minZoom,
      respawn: respawnAreas.has(area.id),
      topZ: rect.z,
    });
  };
  for (const area of zone.areas) if (isRegionArea(area)) push(area, 'region', 1);
  // Region names step aside from towns, landmarks and stones inside them (no overlapping text).
  const obstacles = [
    ...zone.areas
      .filter((area) => area.kind !== 'wild')
      .map((area) => ({
        x: area.rect.x + area.rect.width / 2,
        z: area.rect.z + area.rect.depth / 2,
      })),
    ...(zone.waystones ?? []).map((stone) => ({ x: stone.x, z: stone.z })),
  ];
  for (const label of out) {
    const area = zone.areas.find((item) => item.id === label.id);
    if (area) Object.assign(label, regionLabelAnchor(area.rect, obstacles));
  }
  for (const area of zone.areas) if (area.kind === 'town') push(area, 'town', 1);
  for (const area of zone.areas) {
    if (area.kind === 'wild' && !isRegionArea(area)) push(area, 'area', 2.4);
  }
  for (const area of zone.areas) {
    if (area.kind !== 'landmark') continue;
    if (area.discover) {
      if (discoveredLandmarks.has(area.id)) push(area, 'hidden', 1.4);
    } else if (area.vista) push(area, 'vista', 1.4);
    else push(area, 'landmark', 1.8);
  }
  return out;
}

/**
 * Where to write a region's name: the rect centre, or a point a quarter of the rect away from it
 * (up, down, left, right), whichever lies farthest (relative to the rect size) from the towns,
 * landmarks and stones inside the rect. Ties keep the earlier candidate (the centre first). Pure.
 */
export function regionLabelAnchor(
  rect: { x: number; z: number; width: number; depth: number },
  obstacles: ReadonlyArray<{ x: number; z: number }>,
): { x: number; z: number } {
  const cx = rect.x + rect.width / 2;
  const cz = rect.z + rect.depth / 2;
  const inside = obstacles.filter(
    (p) => p.x >= rect.x && p.x < rect.x + rect.width && p.z >= rect.z && p.z < rect.z + rect.depth,
  );
  const candidates = [
    { x: cx, z: cz },
    { x: cx, z: cz - rect.depth * 0.25 },
    { x: cx, z: cz + rect.depth * 0.25 },
    { x: cx - rect.width * 0.25, z: cz },
    { x: cx + rect.width * 0.25, z: cz },
  ];
  if (inside.length === 0) return { x: cx, z: cz };
  const clearance = (c: { x: number; z: number }) => {
    let best = Number.POSITIVE_INFINITY;
    for (const p of inside) {
      const d = Math.hypot((p.x - c.x) / rect.width, ((p.z - c.z) / rect.depth) * 2.5);
      if (d < best) best = d;
    }
    return best;
  };
  // The centre wins while it is clear enough; otherwise the clearest candidate.
  if (clearance(candidates[0] as { x: number; z: number }) >= 0.22) return { x: cx, z: cz };
  let pick = candidates[0] as { x: number; z: number };
  let pickClear = clearance(pick);
  for (const candidate of candidates.slice(1)) {
    const c = clearance(candidate);
    if (c > pickClear + 1e-9) {
      pick = candidate;
      pickClear = c;
    }
  }
  return pick;
}

/** Difficulty colour band of a level range for the own level (by its lowest level). */
export function rangeBand(
  range: { min: number; max: number } | null,
  selfLevel: number,
  bands: ConBandRules | null,
): ConBand | null {
  if (!range || !bands) return null;
  return conBand(selfLevel, range.min, bands);
}

export type WaystoneState = 'here' | 'travel' | 'known' | 'unknown';

export interface WaystoneMark {
  stone: WorldGuideWaystone;
  state: WaystoneState;
}

/** Discovered = stored or known by default (Lipovec). */
export function isWaystoneKnown(
  stone: Pick<WorldGuideWaystone, 'id' | 'knownByDefault'>,
  discovered: ReadonlySet<string>,
): boolean {
  return stone.knownByDefault || discovered.has(stone.id);
}

/**
 * State of each stone: `here` = the stone the character stands at, `travel` = another known stone
 * it can travel to right now (it stands at a known stone), `known`, `unknown`.
 */
export function waystoneMarks(
  stones: readonly WorldGuideWaystone[],
  discovered: ReadonlySet<string>,
  nearId: string | null,
): WaystoneMark[] {
  return stones.map((stone) => {
    const known = isWaystoneKnown(stone, discovered);
    let state: WaystoneState = known ? 'known' : 'unknown';
    if (known && nearId !== null) state = stone.id === nearId ? 'here' : 'travel';
    return { stone, state };
  });
}

/**
 * The known stone within `radiusM` of (x, z), nearest first (ties: content order); null when the
 * character stands at none. Client-side hint only: the server decides (`not_at_waystone`).
 */
export function nearWaystone(
  stones: readonly WorldGuideWaystone[],
  discovered: ReadonlySet<string>,
  x: number,
  z: number,
  /** `balance.world.waystone_use_radius_m` (`WorldGuide.travel`, baked into the build). */
  radiusM: number,
): WorldGuideWaystone | null {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
  let best: WorldGuideWaystone | null = null;
  let bestD = radiusM * radiusM;
  for (const stone of stones) {
    if (!isWaystoneKnown(stone, discovered)) continue;
    const d = (stone.x - x) ** 2 + (stone.z - z) ** 2;
    if (d <= bestD && (best === null || d < bestD)) {
      best = stone;
      bestD = d;
    }
  }
  return best;
}

/** A compass waystone marker is left out within this distance of the character or the town (m). */
export const COMPASS_WAYSTONE_SKIP_M = 30;

/**
 * The known stone the compass points to: the nearest one farther than `COMPASS_WAYSTONE_SKIP_M`
 * from the character (it does not point at the stone it stands at) and from the town marker (no
 * double marker over Lipovec); null when none. Pure.
 */
export function nearestCompassWaystone(
  zone: Pick<WorldGuideZone, 'waystones'>,
  discovered: ReadonlySet<string>,
  from: { x: number; z: number },
  town: { x: number; z: number } | null,
  skipM = COMPASS_WAYSTONE_SKIP_M,
): WorldGuideWaystone | null {
  let best: WorldGuideWaystone | null = null;
  let bestD = Number.POSITIVE_INFINITY;
  const skip2 = skipM * skipM;
  for (const stone of zone.waystones ?? []) {
    if (!isWaystoneKnown(stone, discovered)) continue;
    const d = (stone.x - from.x) ** 2 + (stone.z - from.z) ** 2;
    if (d <= skip2) continue;
    if (town && (stone.x - town.x) ** 2 + (stone.z - town.z) ** 2 <= skip2) continue;
    if (d < bestD) {
      best = stone;
      bestD = d;
    }
  }
  return best;
}

/** Respawn points whose stone is known (atlas flame markers). */
export function unlockedRespawnPoints(
  points: readonly WorldGuideRespawnPoint[],
  stones: readonly WorldGuideWaystone[],
  discovered: ReadonlySet<string>,
): WorldGuideRespawnPoint[] {
  const byId = new Map(stones.map((stone) => [stone.id, stone]));
  return points.filter((point) => {
    const stone = byId.get(point.waystone);
    return stone ? isWaystoneKnown(stone, discovered) : false;
  });
}

/** Share of explored fog cells (0–1); 1 without fog (photo mode). */
export function exploredShare(fog: FogGrid | null): number {
  if (!fog) return 1;
  const total = fog.cols * fog.rows;
  if (total <= 0) return 0;
  let count = 0;
  for (let i = 0; i < total; i++) {
    if (((fog.bits[i >> 3] as number) & (1 << (i & 7))) !== 0) count++;
  }
  return count / total;
}

// --- clicks (M4.15) -------------------------------------------------------------------------

export type AtlasClickAction =
  | { kind: 'travel'; waystoneId: string }
  | { kind: 'walk'; x: number; z: number }
  | { kind: 'set_pin'; x: number; z: number }
  | { kind: 'clear_pin' };

/**
 * What a click on the atlas does (docs/milestones/M4.15.md §7.2, D8). Left: travel to a stone that
 * offers it now, else walk there (to a stone: to the stone itself). Right: remove the pin that was
 * hit, else put the pin there. Null outside the zone.
 */
export function atlasClickAction(
  click: {
    button: 'left' | 'right';
    point: { x: number; z: number };
    stone: WaystoneMark | null;
    onPin: boolean;
  },
  zone: { width: number; depth: number },
): AtlasClickAction | null {
  const { button, point, stone } = click;
  if (button === 'right' && click.onPin) return { kind: 'clear_pin' };
  if (button === 'left' && stone) {
    return stone.state === 'travel'
      ? { kind: 'travel', waystoneId: stone.stone.id }
      : { kind: 'walk', x: stone.stone.x, z: stone.stone.z };
  }
  if (point.x < 0 || point.z < 0 || point.x > zone.width || point.z > zone.depth) return null;
  return { kind: button === 'left' ? 'walk' : 'set_pin', x: point.x, z: point.z };
}

// --- view maths -----------------------------------------------------------------------------

/** What the atlas shows: world point at the viewport centre and the zoom (1 = whole zone fits). */
export interface AtlasView {
  cx: number;
  cz: number;
  zoom: number;
}

export interface AtlasViewport {
  /** Viewport size in CSS px. */
  width: number;
  height: number;
  /** Zone size in metres. */
  zoneWidth: number;
  zoneDepth: number;
  /** Highest zoom for this viewport (default `ATLAS_MAX_ZOOM`); see `maxZoomFor`. */
  maxZoom?: number;
}

/**
 * Highest useful zoom: the painted map (`pxPerM` px per metre) is shown at most `oversample`
 * times enlarged, and never beyond `ATLAS_MAX_ZOOM` (a small zone stops earlier). At least 1.
 */
export function maxZoomFor(
  vp: Omit<AtlasViewport, 'maxZoom'>,
  pxPerM: number,
  oversample = 3.2,
): number {
  const fit = fitScale(vp);
  if (!(fit > 0)) return ATLAS_MAX_ZOOM;
  return Math.max(ATLAS_MIN_ZOOM, Math.min(ATLAS_MAX_ZOOM, (pxPerM * oversample) / fit));
}

/** CSS px per metre at zoom 1 (the whole zone fits the viewport). */
export function fitScale(vp: AtlasViewport): number {
  if (vp.width <= 0 || vp.height <= 0 || vp.zoneWidth <= 0 || vp.zoneDepth <= 0) return 1;
  return Math.min(vp.width / vp.zoneWidth, vp.height / vp.zoneDepth);
}

export function viewScale(view: AtlasView, vp: AtlasViewport): number {
  return fitScale(vp) * view.zoom;
}

/** M4.15 (H1): the atlas opens at least this close. */
export const ATLAS_OPEN_ZOOM = 3;

/**
 * Keeps the zoom in range and the zone in sight. Zoomed out, the zone covers the viewport (centred
 * when it is smaller); from `ATLAS_OPEN_ZOOM` on any point of the zone may be in the middle (M4.15,
 * H1: the character also in Lipovec, 60 m from the edge), the mountains around the sheet fill the
 * rest. In between the allowed margin grows with the zoom, so zooming never jumps.
 */
export function clampView(view: AtlasView, vp: AtlasViewport): AtlasView {
  const zoom = Math.min(
    vp.maxZoom ?? ATLAS_MAX_ZOOM,
    Math.max(ATLAS_MIN_ZOOM, Number.isFinite(view.zoom) ? view.zoom : 1),
  );
  const scale = fitScale(vp) * zoom;
  const halfW = vp.width / 2 / scale;
  const halfD = vp.height / 2 / scale;
  const share = Math.min(1, (zoom - ATLAS_MIN_ZOOM) / (ATLAS_OPEN_ZOOM - ATLAS_MIN_ZOOM));
  const axis = (centre: number, half: number, size: number) => {
    const low = half * (1 - share);
    if (low >= size - low || !Number.isFinite(centre)) return size / 2;
    return Math.min(size - low, Math.max(low, centre));
  };
  return { cx: axis(view.cx, halfW, vp.zoneWidth), cz: axis(view.cz, halfD, vp.zoneDepth), zoom };
}

export function worldToScreen(
  view: AtlasView,
  vp: AtlasViewport,
  x: number,
  z: number,
): { sx: number; sy: number } {
  const scale = viewScale(view, vp);
  return { sx: vp.width / 2 + (x - view.cx) * scale, sy: vp.height / 2 + (z - view.cz) * scale };
}

export function screenToWorld(
  view: AtlasView,
  vp: AtlasViewport,
  sx: number,
  sy: number,
): { x: number; z: number } {
  const scale = viewScale(view, vp);
  return { x: view.cx + (sx - vp.width / 2) / scale, z: view.cz + (sy - vp.height / 2) / scale };
}

/** What `localPointOf` reads of the viewport element. */
export interface ScaledBox {
  /** `getBoundingClientRect()`: screen px, after the HUD zoom. */
  rect: { left: number; top: number; width: number };
  /** `offsetWidth`, `clientLeft`, `clientTop`: the element's own px, before the HUD zoom. */
  offsetWidth: number;
  clientLeft: number;
  clientTop: number;
}

/** Screen px per local px of an element inside the zoomed HUD (`.hud { zoom: --ui-scale }`). */
export function uiScaleOf(box: Pick<ScaledBox, 'rect' | 'offsetWidth'>): number {
  const scale = box.offsetWidth > 0 ? box.rect.width / box.offsetWidth : 1;
  return scale > 0 ? scale : 1;
}

/** Pointer position (client px) in the viewport's own px, the unit of `AtlasViewport`. */
export function localPointOf(
  box: ScaledBox,
  clientX: number,
  clientY: number,
): { sx: number; sy: number } {
  const scale = uiScaleOf(box);
  return {
    sx: (clientX - box.rect.left) / scale - box.clientLeft,
    sy: (clientY - box.rect.top) / scale - box.clientTop,
  };
}

/** Zooms by `factor` keeping the world point under (sx, sy) in place. */
export function zoomAt(
  view: AtlasView,
  vp: AtlasViewport,
  factor: number,
  sx: number,
  sy: number,
): AtlasView {
  const before = screenToWorld(view, vp, sx, sy);
  const zoom = Math.min(vp.maxZoom ?? ATLAS_MAX_ZOOM, Math.max(ATLAS_MIN_ZOOM, view.zoom * factor));
  const scale = fitScale(vp) * zoom;
  return clampView(
    {
      zoom,
      cx: before.x - (sx - vp.width / 2) / scale,
      cz: before.z - (sy - vp.height / 2) / scale,
    },
    vp,
  );
}

/** M4.15: the view of an opening atlas: the own character in the middle, the last zoom or closer. */
export function openingView(
  last: AtlasView,
  self: { x: number; z: number },
  vp: AtlasViewport,
): AtlasView {
  const zoom = Math.max(last.zoom, ATLAS_OPEN_ZOOM);
  return clampView({ cx: self.x, cz: self.z, zoom }, vp);
}

/** M4.15: a screen point pulled inside the viewport (`inset` px from its edges). */
export function clampToViewport(
  sx: number,
  sy: number,
  vp: Pick<AtlasViewport, 'width' | 'height'>,
  inset: number,
): { sx: number; sy: number; clamped: boolean } {
  const x = Math.min(Math.max(sx, inset), Math.max(inset, vp.width - inset));
  const y = Math.min(Math.max(sy, inset), Math.max(inset, vp.height - inset));
  return { sx: x, sy: y, clamped: x !== sx || y !== sy };
}

/** Moves the view by a drag of (dx, dy) viewport px. */
export function panBy(view: AtlasView, vp: AtlasViewport, dx: number, dy: number): AtlasView {
  const scale = viewScale(view, vp);
  return clampView({ ...view, cx: view.cx - dx / scale, cz: view.cz - dy / scale }, vp);
}

/** Length of a "nice" scale bar (m) close to `targetPx` on screen. */
export function scaleBarMetres(scalePxPerM: number, targetPx = 110): number {
  const raw = targetPx / Math.max(scalePxPerM, 1e-6);
  const steps = [5, 10, 20, 25, 50, 100, 200, 250, 500, 1000];
  let best = steps[0] as number;
  for (const step of steps) if (Math.abs(step - raw) < Math.abs(best - raw)) best = step;
  return best;
}

/** M6: people are drawn from this zoom on; in the whole view a town would be one heap of discs. */
export const PERSON_MIN_ZOOM = 2;
/** M6: people this close to a waystone are listed with it (m, the reach of `npc_interact`). */
export const STONE_PEOPLE_M = 40;

/** M6: the `count` most frequent roles among the people, for the legend: the marks the map really has. */
export function commonRoles<Role extends string>(
  people: readonly { readonly role: Role }[],
  count: number,
): Role[] {
  const seen = new Map<Role, number>();
  for (const { role } of people) seen.set(role, (seen.get(role) ?? 0) + 1);
  return [...seen]
    .sort((a, b) => b[1] - a[1])
    .slice(0, count)
    .map(([role]) => role);
}

/** M6: who can be found at a waystone, nearest first. */
export function peopleAt<P extends { readonly x: number; readonly z: number }>(
  people: readonly P[],
  stone: { readonly x: number; readonly z: number },
): P[] {
  return people
    .map((person) => ({ person, d: Math.hypot(person.x - stone.x, person.z - stone.z) }))
    .filter(({ d }) => d <= STONE_PEOPLE_M)
    .sort((a, b) => a.d - b.d)
    .map(({ person }) => person);
}
