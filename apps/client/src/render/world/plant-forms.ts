/**
 * A plant or a stone has two forms: far away a picture or a simple shape (`tree-impostors.ts`, `scatter-merge.ts`), near the whole
 * model (`scatter-layer.ts`, near set). They change places over a stretch of the way, point by point: the pattern of the far form is
 * the opposite of the near one, so together they always cover the plant once and nothing has to be sorted. How far the change has come
 * depends only on where the plant stands (`nearShare`), in every frame anew: standing still nothing moves, and the way back looks like
 * the way there. The near set is rebuilt every few metres and always reaches so much farther, so what comes and goes with a rebuild
 * is not drawn yet. The functions here have a twin in GLSL.
 */
import { Vector4, type Vector3 } from 'three';
import type { SharedUniform } from '../atmosphere/types';

/** The near set is rebuilt after the point near the character moved this far (m). */
export const NEAR_MOVE_M = 1.5;
/** … or the camera, which goes a long way when it only turns round the character, so it gets more room (m). */
export const CAMERA_MOVE_M = 3;
const CAMERA_MORE_M = CAMERA_MOVE_M - NEAR_MOVE_M;
/** The change of form takes this much of the way (m); the shadow of a tree grows over the same metres. */
export const CHANGE_M = 7;
/** Bushes and reeds are models only this near to the camera: farther their leaves turn to black specks (m). */
export const LOW_NEAR_M = 26;
/** The near circle grows by at most this much per metre walked (it shrinks at once). */
const GROW = 0.5;
/** A longer way than this in one frame is a journey: nothing has to be smooth (m). */
const JOURNEY_M = 12;

/** Where the near forms are, live in every frame. */
export interface NearCircles {
  /** xy = point near the character, zw = the camera (world xz). */
  readonly at: SharedUniform<Vector4>;
  /** Radius of both circles (m), 0 = there are no near forms. */
  readonly reach: SharedUniform<number>;
}

export const createNearCircles = (): NearCircles => ({
  at: { value: new Vector4() },
  reach: { value: 0 },
});

/** What a near form knows about the far one whose place it takes. */
export interface PlantForm {
  readonly circles: NearCircles;
  /** Where the plant stands, in the space of the drawn geometry: both forms have to count from the same point. */
  readonly at: Vector3;
  /** The far form does not sway. */
  readonly still: boolean;
  /** −1 = a stone, 0 = leaves, a stem = 1 + the radius of its stump per metre of the stump's height. */
  readonly stem: number;
  /** Its leaves turn green in the distance (`GREEN_BUSH_M`). */
  readonly greens: boolean;
}

/**
 * The leaves of the shipped bush are nearly black: far away it was a hole in the meadow, so on the way from the camera it turns green (m).
 * Both forms do, by the same rule: nobody sees one take the place of the other.
 */
export const GREEN_BUSH_M: readonly [number, number] = [19, 33];
/** One looks down on a bush, its picture was taken from the side, where less of the sun lies: so much lighter it is drawn. */
export const BUSH_LIGHT = 1.2;
/** Fragment shader: turns the leaves in `colour` (rgb of the texture) green by the share `green`; blossoms stay. `light` = what it is lit with. */
export const greenLeaves = (colour: string, green: string, light: number): string => /* glsl */ `
if ( ${green} > 0.0 && ${colour}.g > ${colour}.r ) {
  float leafLight = clamp( dot( ${colour}.rgb, vec3( 0.2126, 0.7152, 0.0722 ) ) / 0.05, 0.45, 1.5 );
  ${colour}.rgb = mix( ${colour}.rgb, vec3( ${[0.1, 0.205, 0.048].map((v) => (v * light).toFixed(4)).join(', ')} ) * leafLight, ${green} );
}`;

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

/** How much of the near form is drawn, 0–1, `body` and `camera` = metres of the plant from the middle of the two circles. */
export function nearShare(body: number, camera: number, reach: number, low: boolean): number {
  if (reach <= 0) return 0;
  const inside = low ? Math.min(reach - body, LOW_NEAR_M - camera) : reach - Math.min(body, camera);
  return clamp01(inside / CHANGE_M);
}

/**
 * Does the near set have to hold this plant, so that nobody misses it before the next rebuild? Its place in the queue (m), the
 * nearest first; `null` = no.
 */
export function nearQueue(
  body: number,
  camera: number,
  reach: number,
  low: boolean,
): number | null {
  const place = low ? body : Math.min(body, camera - CAMERA_MORE_M);
  if (place >= reach + NEAR_MOVE_M || (low && camera >= LOW_NEAR_M + CAMERA_MOVE_M)) return null;
  return place;
}

/** How much of its room the near set has used up, from how far both points are from where it was built (m); new at `NEAR_MOVE_M`. */
export const nearUsed = (body: number, camera: number): number =>
  Math.max(body, camera - CAMERA_MORE_M);

/**
 * Radius of the near circles in this frame. `full` = place in the queue up to which the near set holds everything, `used` = `nearUsed`,
 * `moved` = metres since the last frame. In a thicket the set is full early: the circle follows softly.
 */
export function nextReach(
  before: number,
  wanted: number,
  full: number,
  used: number,
  moved: number,
): number {
  const most = Math.max(0, Math.min(wanted, full - Math.max(used, 0)));
  if (before <= 0 || moved > JOURNEY_M) return most;
  return Math.min(most, before + moved * GROW);
}

/** Trees and low plants: from where on some are left out, and where only the share of the preset is left (m). */
const THIN_TREES_M: readonly [number, number] = [50, 110];
const THIN_LOW_M: readonly [number, number] = [28, 60];
/** Share of the plants at the end of that stretch and at the end of the view. */
const FAR_SHARE: readonly [number, number] = [0.95, 0.6];
/** A plant that is left out goes over this much of the share. */
const LEAVE = 0.04;

/** Share of the painted plants drawn `distance` m away, `density` = `vegetationDensity`, `viewM` = `propViewM`. */
export function farShare(distance: number, low: boolean, density: number, viewM: number): number {
  const [from, to] = low ? THIN_LOW_M : THIN_TREES_M;
  const thin = clamp01((distance - from) / (to - from));
  const far = clamp01((distance - to) / Math.max(viewM - to, 1));
  const rest = density * (FAR_SHARE[0] + (FAR_SHARE[1] - FAR_SHARE[0]) * far);
  return 1 + (rest - 1) * thin;
}

/** How much of the plant with the rank `rank` (0–1, the last ones go first) is drawn where `share` of them are. */
export const presentShare = (rank: number, share: number): number =>
  clamp01((share - rank * (1 - LEAVE)) / LEAVE);

const f = (value: number) => value.toFixed(3);

/** Vertex shader: `plantNear`, the twin of `nearShare`. */
export const PLANT_NEAR_PARS = /* glsl */ `
uniform vec4 wNearAt;
uniform float wNearReach;
float plantNear( vec2 at, float low ) {
  if ( wNearReach <= 0.0 ) return 0.0;
  float body = distance( at, wNearAt.xy );
  float eye = distance( at, wNearAt.zw );
  float inside = low > 0.5 ? min( wNearReach - body, ${f(LOW_NEAR_M)} - eye ) : wNearReach - min( body, eye );
  return clamp( inside / ${f(CHANGE_M)}, 0.0, 1.0 );
}`;

/** Vertex shader: `plantPresent`, the twins of `farShare` and `presentShare`; `wThin` = density and view distance. */
export const PLANT_PRESENT_PARS = /* glsl */ `
uniform vec2 wThin;
float plantPresent( float rank, float dist, float low ) {
  vec2 span = low > 0.5 ? vec2( ${THIN_LOW_M.map(f).join(', ')} ) : vec2( ${THIN_TREES_M.map(f).join(', ')} );
  float thin = clamp( ( dist - span.x ) / ( span.y - span.x ), 0.0, 1.0 );
  float rest = wThin.x * mix( ${FAR_SHARE.map(f).join(', ')}, clamp( ( dist - span.y ) / max( wThin.y - span.y, 1.0 ), 0.0, 1.0 ) );
  return clamp( ( mix( 1.0, rest, thin ) - rank * ${f(1 - LEAVE)} ) / ${f(LEAVE)}, 0.0, 1.0 );
}`;

/** Fragment shader: the grain both forms share (interleaved gradient noise, as everything that gives way). */
export const PLANT_GRAIN =
  'fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) )';
/** The near form keeps the points the far one leaves, at the same share. */
export const dropNear = (share: string): string =>
  `if ( ${share} < 1.0 && ${PLANT_GRAIN} >= ${share} ) discard;`;
export const dropFar = (gone: string): string =>
  `if ( ${gone} > 0.0 && ${PLANT_GRAIN} < ${gone} ) discard;`;
