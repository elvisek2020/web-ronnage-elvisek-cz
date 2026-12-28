/**
 * Compass ribbon model (docs/milestones/M4.5.md §7.2): a window of `windowDeg` (180°) centred on
 * the camera bearing, ticks every 15°, the 8 cardinal labels, and markers (target, town, goal)
 * clamped to the edges. Pure: offsets are fractions of the half width (−1 = left edge, 0 =
 * centre, +1 = right edge), the view converts them to pixels.
 */
import { bearingTo, distance, wrapPi } from './geometry';

export const COMPASS_WINDOW_DEG = 180;
export const COMPASS_TICK_DEG = 15;

/** The 8 points of the ribbon (i18n keys of `ui.nav`), north emphasised. */
export const COMPASS_POINTS: ReadonlyArray<{ deg: number; key: string; major: boolean }> = [
  { deg: 0, key: 'ui.nav.dir_n', major: true },
  { deg: 45, key: 'ui.nav.dir_ne', major: false },
  { deg: 90, key: 'ui.nav.dir_e', major: false },
  { deg: 135, key: 'ui.nav.dir_se', major: false },
  { deg: 180, key: 'ui.nav.dir_s', major: false },
  { deg: 225, key: 'ui.nav.dir_sw', major: false },
  { deg: 270, key: 'ui.nav.dir_w', major: false },
  { deg: 315, key: 'ui.nav.dir_nw', major: false },
];

/**
 * M6.2 adds `waystone`: the nearest known waystone (when the character does not stand at it), M4.15
 * `route`: the end of the running walk (farther than `COMPASS_ROUTE_MIN_M`), M6.1 `quest`: the
 * first goal of the tracker the character is not at, R2.3 `event`: the step of an event that runs now, P1 `find`: what
 * the ebb left for the character today.
 */
export type CompassMarkerId =
  'target' | 'town' | 'waystone' | 'route' | 'quest' | 'event' | 'find' | FriendMarkerId;
/** D1: somebody of the own bond, by the key of his mark (`FriendPlace`). */
export type FriendMarkerId = `friend:${string}`;

/** M4.15: a nearer destination is in sight anyway (the marker on the ground). */
export const COMPASS_ROUTE_MIN_M = 40;

/** Marker priority for overlapping distance labels (first wins). */
const MARKER_PRIORITY: readonly (Exclude<CompassMarkerId, FriendMarkerId> | 'friend')[] = [
  'target',
  'route',
  'quest',
  'event',
  'friend',
  'find',
  'waystone',
  'town',
];

/** D1: a friend has a disc of his own beside his metres, and they give way sooner: his frame says them as well. */
const FRIEND_GAP_TIMES = 2;

/** Minimum distance between two distance labels, as a fraction of the half width (~25 px). */
export const COMPASS_DISTANCE_GAP = 0.14;

export interface CompassMarkerInput {
  id: CompassMarkerId;
  x: number;
  z: number;
  /** M6.1: metres to show when they are not those to the point (edge of an area). */
  metres?: number;
}

export interface CompassTick {
  /** Direction of the tick in whole degrees, [0, 360). */
  deg: number;
  /** −1 … +1 across the ribbon. */
  offset: number;
  /** i18n key of the cardinal label at this tick, null for a plain tick. */
  labelKey: string | null;
  /** North. */
  major: boolean;
}

export interface CompassMarker {
  id: CompassMarkerId;
  /** −1 … +1; ±1 when clamped to an edge. */
  offset: number;
  /** 0 inside the window, −1 / +1 when the marker lies beyond the left / right edge. */
  edge: -1 | 0 | 1;
  /** Rounded distance from the own character in metres. */
  distanceM: number;
  /**
   * False when a more important marker (`MARKER_PRIORITY`) sits closer than `distanceGap`:
   * its distance label would overlap.
   */
  showDistance: boolean;
}

export interface CompassModel {
  ticks: CompassTick[];
  markers: CompassMarker[];
}

const DEG = Math.PI / 180;

/**
 * @param bearing camera bearing (radians, clockwise from north)
 * @param self own position; null = no markers (the ribbon still turns)
 * @param distanceGap see `CompassMarker.showDistance`
 */
export function compassModel(
  bearing: number,
  self: { x: number; z: number } | null,
  markers: readonly CompassMarkerInput[],
  windowDeg = COMPASS_WINDOW_DEG,
  distanceGap = COMPASS_DISTANCE_GAP,
): CompassModel {
  const half = Math.max(1, windowDeg / 2);
  const centerDeg = Number.isFinite(bearing) ? bearing / DEG : 0;
  const ticks: CompassTick[] = [];
  const first = Math.ceil((centerDeg - half) / COMPASS_TICK_DEG) * COMPASS_TICK_DEG;
  for (let deg = first; deg <= centerDeg + half + 1e-9; deg += COMPASS_TICK_DEG) {
    const norm = ((Math.round(deg) % 360) + 360) % 360;
    const point = COMPASS_POINTS.find((p) => p.deg === norm);
    ticks.push({
      deg: norm,
      offset: (deg - centerDeg) / half,
      labelKey: point?.key ?? null,
      major: point?.major ?? false,
    });
  }

  const out: CompassMarker[] = [];
  if (self) {
    const halfRad = half * DEG;
    for (const marker of markers) {
      if (!Number.isFinite(marker.x) || !Number.isFinite(marker.z)) continue;
      const toward = bearingTo(self.x, self.z, marker.x, marker.z);
      const delta = wrapPi(toward - (Number.isFinite(bearing) ? bearing : 0));
      const edge: -1 | 0 | 1 = delta < -halfRad ? -1 : delta > halfRad ? 1 : 0;
      out.push({
        id: marker.id,
        offset: edge === 0 ? delta / halfRad : edge,
        edge,
        distanceM: Math.round(marker.metres ?? distance(self.x, self.z, marker.x, marker.z)),
        showDistance: true,
      });
    }
  }
  const shown: CompassMarker[] = [];
  for (const id of MARKER_PRIORITY) {
    const isFriend = id === 'friend';
    const some = out.filter((one) => (isFriend ? one.id.startsWith('friend:') : one.id === id));
    // At the same edge the metres are those of the nearer one, and his disc lies on top.
    if (isFriend) some.sort((a, b) => a.distanceM - b.distanceM);
    for (const marker of some) {
      const gap = distanceGap * (isFriend ? FRIEND_GAP_TIMES : 1);
      marker.showDistance = shown.every((other) => Math.abs(other.offset - marker.offset) >= gap);
      if (marker.showDistance) shown.push(marker);
    }
  }
  return { ticks, markers: out };
}

/** True when the bearing moved by more than `thresholdDeg` (compass refresh between nav ticks). */
export function bearingChanged(previous: number | null, next: number, thresholdDeg = 0.5): boolean {
  if (previous === null) return true;
  return Math.abs(wrapPi(next - previous)) > thresholdDeg * DEG || !Number.isFinite(previous);
}
