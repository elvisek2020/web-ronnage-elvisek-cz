/**
 * Colour pipeline and light setup shared by the world (`world-scene.ts`, `renderer.ts`) and the
 * lobby preview (`character-preview.ts`), M4.3.1 (docs/milestones/M4.3.1.md §4.1).
 *
 * The numbers live in `content/visuals/environment.yaml` (`EnvironmentVisuals`, baked into the
 * render catalog). Without an environment (bundles before M4.3.1, unit tests) every function keeps
 * the M4.3 look: no tone mapping, the fixed M4.3 lights of the callers.
 *
 * CONTRACT (designer): signatures are final; W2 owns the bodies and may add helpers. W4 calls
 * `applyColorPipeline` (and may call `sunDirection`) from the lobby preview.
 */
import type { EnvironmentVisuals, Lighting, ToneMappingName } from '@ronnage/content-schema';
import {
  ACESFilmicToneMapping,
  AgXToneMapping,
  NeutralToneMapping,
  NoToneMapping,
  SRGBColorSpace,
  Vector3,
  type ToneMapping,
  type WebGLRenderer,
} from 'three';
import { renderCatalog } from './assets/catalog';

/** three.js constant of a content tone mapping name. Pure. */
export function toneMappingOf(name: ToneMappingName): ToneMapping {
  switch (name) {
    case 'aces':
      return ACESFilmicToneMapping;
    case 'agx':
      return AgXToneMapping;
    case 'neutral':
      return NeutralToneMapping;
    case 'none':
      return NoToneMapping;
  }
}

/** The baked environment (null without a catalog or before M4.3.1). */
export function defaultEnvironment(): EnvironmentVisuals | null {
  return renderCatalog()?.visuals.environment ?? null;
}

/**
 * sRGB output, tone mapping and exposure of `environment.lighting` (no tone mapping without an
 * environment). Call once after creating a renderer; materials need no recompilation when it is
 * called before the first frame.
 */
export function applyColorPipeline(
  renderer: WebGLRenderer,
  environment: EnvironmentVisuals | null,
): void {
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = environment
    ? toneMappingOf(environment.lighting.tone_mapping)
    : NoToneMapping;
  renderer.toneMappingExposure = environment ? environment.lighting.exposure : 1;
}

/**
 * Unit vector from a lit point towards the sun: `azimuth_deg` 0 = north (−z), 90 = east (+x),
 * `elevation_deg` above the horizon. Pure (tested).
 */
export function sunDirection(lighting: Lighting, out = new Vector3()): Vector3 {
  const azimuth = (lighting.sun.azimuth_deg * Math.PI) / 180;
  const elevation = (lighting.sun.elevation_deg * Math.PI) / 180;
  const flat = Math.cos(elevation);
  return out
    .set(Math.sin(azimuth) * flat, Math.sin(elevation), -Math.cos(azimuth) * flat)
    .normalize();
}

/** Distance of the sun from the point it lights (m): the shadow camera sits there. */
export const SUN_DISTANCE_M = 80;
/** Extra depth around the shadow frustum (tall trees, the gate towers, terrain dips). */
export const SHADOW_DEPTH_MARGIN_M = 20;
/** PCF radius (shadow-map texels) of the `hard` shadow preset. */
export const HARD_SHADOW_RADIUS = 1;

const WORLD_UP = new Vector3(0, 1, 0);
const ORIGIN = new Vector3();
const scratchRight = new Vector3();
const scratchUp = new Vector3();

/**
 * Centre of the sun's shadow frustum for a focus at (x, y, z), moved to the shadow map's texel
 * grid (`texelM` = frustum width / map size): the light-space position of the frustum changes in
 * whole texels only, so shadow edges do not shimmer while the camera follows the character. The height of the ground belongs in
 * here: added afterwards it moves the grid by a part of a texel with every bump, and all edges crawl.
 * `anchor` = where the grid is counted from. The sun moves on with every frame and turns the grid round that point: counted from the
 * corner of the world the grid in Kotvín (1 400 m away) jumped by half a texel a frame, also under somebody who stands still.
 * `direction` points from the ground towards the sun (`sunDirection`). Pure (tested).
 */
export function snapShadowCenter(
  x: number,
  z: number,
  direction: Vector3,
  texelM: number,
  out = new Vector3(),
  y = 0,
  anchor: Readonly<Vector3> = ORIGIN,
): Vector3 {
  out.set(x, y, z);
  if (!(texelM > 0)) return out;
  out.sub(anchor);
  // Axes of the shadow camera (three's lookAt from the sun towards the target, up = +Y).
  const right = scratchRight.crossVectors(WORLD_UP, direction);
  if (right.lengthSq() < 1e-8) right.set(1, 0, 0);
  right.normalize();
  const up = scratchUp.crossVectors(direction, right).normalize();
  const r = out.dot(right);
  const u = out.dot(up);
  const snap = (value: number) => Math.round(value / texelM) * texelM;
  return out
    .addScaledVector(right, snap(r) - r)
    .addScaledVector(up, snap(u) - u)
    .add(anchor);
}

/** Shadow PCF radius (texels) of a softness preset: the YAML radius when soft, 1 when hard. */
export function shadowRadiusOf(lighting: Lighting, softness: 'hard' | 'soft'): number {
  return softness === 'soft'
    ? Math.max(lighting.shadow.radius, HARD_SHADOW_RADIUS)
    : HARD_SHADOW_RADIUS;
}
