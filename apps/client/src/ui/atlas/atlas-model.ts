/**
 * M6.2 world atlas, the DOM-free parts (docs/milestones/M6.2.md §12.1): which labels to show at
 * which zoom, the state of every waystone marker, the stone the character stands at, the share of
 * the explored map and the pan/zoom view maths. Pure and unit-tested; `atlas.ts` draws.
 */
import {
  type ConBand,
  type ConBandRules,
  type QuestHint,
  type WorldGuideArea,
  type WorldGuideRespawnPoint,
  type WorldGuideWaystone,
  type WorldGuideZone,
} from '@ronnage/content-schema';
import { conBand, type QuestMarkKind } from '@ronnage/shared';
import { isRegionArea } from '../nav/area-tracker';
import type { FogGrid } from '../nav/fog';
import type { ShownFog } from '../nav/known-regions';
import type { MapRights } from './types';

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
  /** M6.3: the name appears once one of these points (m) is explored. */
  seenAt: readonly { x: number; z: number }[];
  /**
   * M6.3: the painting itself shows the place (`atlasDrawings`): the name stands beside this box (middle
   * and half size in metres, `x`/`z` are its middle), at every zoom and without an icon.
   */
  drawing: { halfX: number; halfZ: number } | null;
}

/** M6.3: what the painting shows of an area (`atlas-town.ts`): a box around it in metres. */
export interface AtlasDrawing {
  x: number;
  z: number;
  halfX: number;
  halfZ: number;
}

/**
 * Labels of the atlas in draw order (regions under towns under landmarks). Hidden places (areas
 * with `discover`) are shown only once discovered; vistas always (they are viewpoints to visit).
 * Small old areas of the valley appear only when zoomed in.
 */
export function atlasLabels(
  zone: Pick<WorldGuideZone, 'areas' | 'respawnPoints' | 'waystones'>,
  discoveredLandmarks: ReadonlySet<string>,
  /** M6.3: by area id. */
  drawings: ReadonlyMap<string, AtlasDrawing> = new Map(),
): AtlasLabel[] {
  const stones = zone.waystones ?? [];
  const respawnAreas = new Set((zone.respawnPoints ?? []).map((point) => point.area));
  const out: AtlasLabel[] = [];
  const push = (area: WorldGuideArea, kind: AtlasLabelKind, minZoom: number) => {
    const { rect } = area;
    const drawing = drawings.get(area.id);
    const x = drawing?.x ?? rect.x + rect.width / 2;
    const z = drawing?.z ?? rect.z + rect.depth / 2;
    out.push({
      id: area.id,
      kind,
      nameKey: area.nameKey,
      x,
      z,
      levelRange: area.levelRange,
      minZoom: drawing ? 1 : minZoom,
      respawn: respawnAreas.has(area.id),
      topZ: drawing ? drawing.z - drawing.halfZ : rect.z,
      // Who arrives at the stone of a town knows where it is, whatever lies in its middle.
      seenAt: [
        { x, z },
        ...(kind === 'town' ? stones.filter((stone) => inRect(rect, stone.x, stone.z)) : []),
      ],
      drawing: drawing ? { halfX: drawing.halfX, halfZ: drawing.halfZ } : null,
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
    ...stones.map((stone) => ({ x: stone.x, z: stone.z })),
  ];
  const towns = zone.areas.filter((area) => area.kind === 'town').map((area) => area.rect);
  for (const label of out) {
    const area = zone.areas.find((item) => item.id === label.id);
    if (area) Object.assign(label, regionLabelAnchor(area.rect, obstacles, towns));
  }
  for (const area of zone.areas) if (area.kind === 'town') push(area, 'town', 1);
  for (const area of zone.areas) {
    if (area.kind === 'wild' && !isRegionArea(area)) push(area, 'area', 2.4);
  }
  const isPart = ({ id, rect: { x, z, width, depth } }: WorldGuideArea) =>
    zone.areas.some(
      (whole) =>
        whole.kind === 'landmark' &&
        whole.id !== id &&
        inRect(whole.rect, x, z) &&
        x + width <= whole.rect.x + whole.rect.width &&
        z + depth <= whole.rect.z + whole.rect.depth,
    );
  for (const area of zone.areas) {
    if (area.kind !== 'landmark') continue;
    if (area.discover) {
      if (discoveredLandmarks.has(area.id)) push(area, 'hidden', 1.4);
    } else if (area.vista) push(area, 'vista', 1.4);
    else if (!isPart(area)) push(area, 'landmark', 1.8);
  }
  // R2.4: the top of Černá Hláska lies in the middle of Černá Hláska. The whole keeps its name; its part is named from near, at its
  // south edge, out of the way of the other name.
  for (const area of zone.areas) {
    if (area.kind !== 'landmark' || area.discover || area.vista || !isPart(area)) continue;
    push(area, 'landmark', 4);
    Object.assign(out.at(-1)!, { z: area.rect.z + area.rect.depth });
  }
  return out;
}

function inRect(
  rect: { x: number; z: number; width: number; depth: number },
  x: number,
  z: number,
): boolean {
  return x >= rect.x && x < rect.x + rect.width && z >= rect.z && z < rect.z + rect.depth;
}

/**
 * Where to write a region's name: the rect centre, or a point a quarter of the rect away from it
 * (up, down, left, right), whichever lies farthest (relative to the rect size) from the towns,
 * landmarks and stones inside the rect. Ties keep the earlier candidate (the centre first). M6.3: a
 * point inside a town never counts as clear (a big town reaches far beyond its middle). Pure.
 */
export function regionLabelAnchor(
  rect: { x: number; z: number; width: number; depth: number },
  obstacles: ReadonlyArray<{ x: number; z: number }>,
  towns: ReadonlyArray<{ x: number; z: number; width: number; depth: number }> = [],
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
  const inTown = (c: { x: number; z: number }) =>
    towns.some((t) => c.x >= t.x && c.x < t.x + t.width && c.z >= t.z && c.z < t.z + t.depth);
  const clearance = (c: { x: number; z: number }) => {
    if (inTown(c)) return 0;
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
 * The stones a map or a list may show: those the character knows. Where the others stand is for the one who walks the world
 * (the owner, 30 December 2026); quests lead to theirs with their own mark. Staff see every stone on the atlas, they jump there. Pure.
 */
export function shownWaystones(
  zone: Pick<WorldGuideZone, 'waystones'>,
  waystones: ReadonlySet<string>,
  isStaff = false,
): readonly WorldGuideWaystone[] {
  const stones = zone.waystones ?? [];
  return isStaff ? stones : stones.filter((stone) => isWaystoneKnown(stone, waystones));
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

/**
 * Share of explored fog cells (0–1); 1 without fog (photo mode). M4.17: what the map shows everybody from the
 * start (`ShownFog.given`) counts neither way, so a new character begins at nothing.
 */
export function exploredShare(fog: FogGrid | ShownFog | null): number {
  if (!fog) return 1;
  const given = 'given' in fog ? fog.given : 0;
  const cells = fog.cols * fog.rows;
  const total = cells - given;
  if (total <= 0) return 0;
  let count = 0;
  for (let i = 0; i < cells; i++) {
    if (((fog.bits[i >> 3] as number) & (1 << (i & 7))) !== 0) count++;
  }
  return Math.max(0, count - given) / total;
}

// --- clicks (M4.15) -------------------------------------------------------------------------

export type AtlasClickAction =
  | { kind: 'travel'; waystoneId: string }
  /** M4.17: staff travel. */
  | { kind: 'jump'; waystoneId: string }
  /** M4.17: the stone stays marked in the map and in the side list. */
  | { kind: 'select'; waystoneId: string }
  | { kind: 'walk'; x: number; z: number };

/**
 * What a left click on the atlas does (docs/milestones/M4.15.md §7.2, D8; M4.17 §M5, §M24). On a stone:
 * staff jump there, everybody else travels when the stone offers it now, else selects it. On the
 * ground: nothing, with `rights.walk` (staff test mode) walk there. Null = nothing (also outside the zone).
 */
export function atlasClickAction(
  click: {
    point: { x: number; z: number };
    stone: WaystoneMark | null;
  },
  zone: { width: number; depth: number },
  rights: MapRights,
): AtlasClickAction | null {
  const { point, stone } = click;
  if (stone) {
    const waystoneId = stone.stone.id;
    if (rights.jump) return { kind: 'jump', waystoneId };
    return { kind: stone.state === 'travel' ? 'travel' : 'select', waystoneId };
  }
  if (!rights.walk) return null;
  if (point.x < 0 || point.z < 0 || point.x > zone.width || point.z > zone.depth) return null;
  return { kind: 'walk', x: point.x, z: point.z };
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
  most = ATLAS_MAX_ZOOM,
): number {
  const fit = fitScale(vp);
  if (!(fit > 0)) return most;
  return Math.max(ATLAS_MIN_ZOOM, Math.min(most, (pxPerM * oversample) / fit));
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

/**
 * M4.15: the view of an opening atlas: the own character in the middle, the last zoom or closer. `leastPxPerM` = not smaller than
 * that, whatever the page: on a phone the whole zone is so small that three times as near would still be one heap of signs.
 */
export function openingView(
  last: AtlasView,
  self: { x: number; z: number },
  vp: AtlasViewport,
  leastPxPerM = 0,
): AtlasView {
  const zoom = Math.max(last.zoom, ATLAS_OPEN_ZOOM, leastPxPerM / fitScale(vp));
  return clampView({ cx: self.x, cz: self.z, zoom }, vp);
}

/** Two fingers on the map: where they went down and where they are now (viewport px). */
export type FingerPair = readonly [
  { readonly sx: number; readonly sy: number },
  { readonly sx: number; readonly sy: number },
];

/** The view after two fingers moved apart, together or along: what was under their middle stays there. `from` = as they went down. */
export function pinchView(
  from: AtlasView,
  vp: AtlasViewport,
  start: FingerPair,
  now: FingerPair,
): AtlasView {
  const spread = ([a, b]: FingerPair) => Math.max(1, Math.hypot(a.sx - b.sx, a.sy - b.sy));
  const middle = ([a, b]: FingerPair) => ({ sx: (a.sx + b.sx) / 2, sy: (a.sy + b.sy) / 2 });
  const [at, to] = [middle(start), middle(now)];
  const near = zoomAt(from, vp, spread(now) / spread(start), at.sx, at.sy);
  return panBy(near, vp, to.sx - at.sx, to.sy - at.sy);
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

/** M6.1: marks worth a trip show in the whole view, too; the others from `PERSON_MIN_ZOOM` on. */
export function personShown(zoom: number, mark: QuestMarkKind | undefined): boolean {
  return zoom >= PERSON_MIN_ZOOM || mark === 'ready' || mark === 'main';
}

/** M6.1: how much of the shorter side of the map the area of a quest takes when it is shown. */
const FOCUS_SHARE = 0.4;

/** M6.1: the view of „Ukázat na mapě“: the place in the middle, its whole area in sight. */
export function placeView(
  target: { x: number; z: number; radiusM: number },
  vp: AtlasViewport,
  nearest = PLACE_MAX_ZOOM,
): AtlasView {
  const wanted = (Math.min(vp.width, vp.height) * FOCUS_SHARE) / (2 * Math.max(target.radiusM, 1));
  const zoom = Math.max(PERSON_MIN_ZOOM, Math.min(wanted / fitScale(vp), nearest));
  return clampView({ cx: target.x, cz: target.z, zoom }, vp);
}
/** Not closer than this: the way there should stay in sight. */
const PLACE_MAX_ZOOM = 4;

/** M6.1: a label on the screen: its middle and size (px). */
export interface LabelBox {
  readonly cx: number;
  readonly cy: number;
  readonly w: number;
  readonly h: number;
}
/** M6.1: something a label may not cover (px). */
export interface LabelObstacle {
  readonly sx: number;
  readonly sy: number;
  readonly r: number;
}

const CLEAR_STEP_PX = 4;
const LABEL_GAP_PX = 3;

const hitsCircle = ({ cx, cy, w, h }: LabelBox, { sx, sy, r }: LabelObstacle): boolean => {
  const dx = Math.max(Math.abs(sx - cx) - w / 2, 0);
  const dy = Math.max(Math.abs(sy - cy) - h / 2, 0);
  return dx * dx + dy * dy < r * r;
};
const hitsBox = (a: LabelBox, b: LabelBox): boolean =>
  Math.abs(a.cx - b.cx) * 2 < a.w + b.w + LABEL_GAP_PX * 2 &&
  Math.abs(a.cy - b.cy) * 2 < a.h + b.h + LABEL_GAP_PX * 2;

/**
 * M4.17: the nearest free place of a label within `limitX` × `limitY` px of its own, sideways too (`dx`): names of
 * regions, which nobody may miss. Null = everything around is taken.
 */
export function clearLabelPlace(
  box: LabelBox,
  obstacles: readonly LabelObstacle[],
  placed: readonly LabelBox[],
  limitX: number,
  limitY: number,
): { dx: number; dy: number } | null {
  let best: { dx: number; dy: number } | null = null;
  let far = Infinity;
  for (let away = 0; away <= limitX; away += CLEAR_STEP_PX * 2) {
    for (const dx of away === 0 ? [0] : [-away, away]) {
      if (away >= far) return best;
      const moved = { ...box, cx: box.cx + dx };
      const dy = clearLabelShift(moved, obstacles, placed, Math.min(limitY, far - away));
      if (dy === null || away + Math.abs(dy) >= far) continue;
      best = { dx, dy };
      far = away + Math.abs(dy);
    }
  }
  return best;
}

/**
 * M6.1: how far a label moves up or down (px) to leave the own arrow, the numbers of the quests and the
 * labels placed before it free; null = there is no room within `limit`.
 */
export function clearLabelShift(
  box: LabelBox,
  obstacles: readonly LabelObstacle[],
  placed: readonly LabelBox[],
  limit: number,
): number | null {
  for (let away = 0; away <= limit; away += CLEAR_STEP_PX) {
    for (const dy of away === 0 ? [0] : [-away, away]) {
      const moved = { ...box, cy: box.cy + dy };
      if (obstacles.some((obstacle) => hitsCircle(moved, obstacle))) continue;
      if (placed.some((other) => hitsBox(moved, other))) continue;
      return dy;
    }
  }
  return null;
}

/** M6.1: metres from a point to the edge of an area, 0 = inside. */
export function metresToHint(hint: QuestHint, x: number, z: number): number {
  if (hint.shape === 'rect') {
    const dx = Math.max(hint.x - x, 0, x - (hint.x + hint.width));
    const dz = Math.max(hint.z - z, 0, z - (hint.z + hint.depth));
    return Math.hypot(dx, dz);
  }
  const radius = hint.shape === 'circle' ? hint.radius : 0;
  return Math.max(0, Math.hypot(hint.x - x, hint.z - z) - radius);
}

/**
 * M6.1: the places that carry the number of their quest: every area, and of the points of a quest the one
 * next to where it goes on (`aims`: tracker, compass and „Ukázat na mapě“ point there), else the first.
 */
export function leadingPlaces<Place extends { readonly questId: string; readonly hint: QuestHint }>(
  places: readonly Place[],
  aims: ReadonlyMap<string, { readonly x: number; readonly z: number }>,
): Set<Place> {
  const leading = new Set<Place>();
  const points = new Map<string, { place: Place; metres: number }>();
  for (const place of places) {
    const { questId, hint } = place;
    if (hint.shape !== 'point') {
      leading.add(place);
      continue;
    }
    const aim = aims.get(questId);
    const metres = aim ? Math.hypot(hint.x - aim.x, hint.z - aim.z) : 0;
    const best = points.get(questId);
    if (!best || metres < best.metres) points.set(questId, { place, metres });
  }
  for (const { place } of points.values()) leading.add(place);
  return leading;
}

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
