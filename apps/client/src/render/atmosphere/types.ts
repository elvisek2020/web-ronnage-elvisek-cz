/**
 * M6.2 (docs/milestones/M6.2.md §11, ADR 0041): the atmosphere of the world scene - sun, moon,
 * hemisphere light, sky, fog, day cycle, weather, region moods and the uniforms custom shaders
 * share. Owned by W4 (apps/client/src/render/atmosphere/**); `world-scene.ts` (W3) only creates
 * it, forwards focus / per-frame / quality calls and gives it the biome sampler.
 *
 * FINAL CONTRACT (designer). Add members only (W3 and W5 compile against this).
 */
import type {
  Atmosphere as AtmosphereVisuals,
  Biome,
  EnvironmentVisuals,
  WeatherKind,
} from '@ronnage/content-schema';
import type { Color, DirectionalLight, Scene, Vector2, Vector3 } from 'three';
import type { RenderQuality } from '../render-quality';
import type { Air } from './air';
import type { ParticleMask } from './particles';
import type { PostLook } from './post';

/** A `{ value }` uniform object shared by reference between materials (three convention). */
export interface SharedUniform<T> {
  value: T;
}

/**
 * Uniforms every custom world shader (terrain, water, vegetation wind, cloud shadows) may read.
 * W4 updates the values once per frame; W3 passes the SAME objects into its ShaderMaterials /
 * `onBeforeCompile` hooks (never copies), so they follow the day cycle for free.
 */
export interface AtmosphereUniforms {
  /**
   * Unit vector from the ground towards the key light (world space): the sun by day, the moon at
   * night (water glitter and rim light follow whichever lights the scene).
   */
  readonly uSunDirection: SharedUniform<Vector3>;
  /** Linear key light colour × intensity (sun by day, moon at night). */
  readonly uSunColor: SharedUniform<Color>;
  /** Linear fog colour at the camera. */
  readonly uFogColor: SharedUniform<Color>;
  /** Exponential height fog: density at y = 0 (per m) and falloff height (m). */
  readonly uFogDensity: SharedUniform<number>;
  readonly uFogHeightFalloff: SharedUniform<number>;
  /** Cloud shadow pattern offset (m, world xz), cell size (m), coverage 0–1, strength 0–1. */
  readonly uCloudOffset: SharedUniform<Vector2>;
  readonly uCloudScale: SharedUniform<number>;
  readonly uCloudCoverage: SharedUniform<number>;
  readonly uCloudShadow: SharedUniform<number>;
  /** Seconds since page load (wind, water flow, flicker). */
  readonly uTime: SharedUniform<number>;
  /**
   * Wind: `.x`/`.z` = unit direction in world xz, `.y` = strength 0–1 (vegetation sway, particles):
   * in GLSL `uWind.xz` is the direction and `uWind.y` the strength.
   */
  readonly uWind: SharedUniform<Vector3>;
  /** Night lights 0–1 (window / lantern emissive multiplier). */
  readonly uNightLights: SharedUniform<number>;
  /** Wet ground 0–1 (rain darkens and adds specular). */
  readonly uWetness: SharedUniform<number>;
  /**
   * Round 3: the sky's zenith, horizon and sun-glow colours of the day cycle (same space as
   * `uFogColor`), so the water reflects the real sky (sunset water takes the sunset colours).
   */
  readonly uSkyZenith: SharedUniform<Color>;
  readonly uSkyHorizon: SharedUniform<Color>;
  readonly uSkyGlow: SharedUniform<Color>;
  /** R2.3: how high open fires burn, 1 = as always (`setAir`). */
  readonly uFires: SharedUniform<number>;
}

/** What the atmosphere is showing right now (debug overlay, photo mode, tests). */
export interface AtmosphereState {
  /** Time of day 0–1 (0 = midnight). */
  timeOfDay: number;
  weather: WeatherKind;
  biome: Biome;
  /** Renderer exposure to apply this frame (tone mapping). */
  exposure: number;
}

export interface Atmosphere {
  /** The shadow-casting sun (W3 may read its direction; only the atmosphere moves it). */
  readonly sun: DirectionalLight;
  readonly uniforms: AtmosphereUniforms;
  /** W4 (M6.2): bloom, vignette and colour grade the renderer's post chain applies this frame. */
  readonly post: PostLook;
  /** W4: true when the day cycle runs (`visuals.atmosphere` present), false = M4.3.1 baseline. */
  readonly dynamic: boolean;
  /** Keeps the sun's shadow frustum around (x, y, z) - y = ground height at the focus. */
  focus(x: number, z: number, y?: number): void;
  /**
   * Once per frame: sky follows the camera, day cycle, weather, mood blending, uniforms. `worldMs` (M6.5) = the time of
   * the world the day and the weather follow, absent = the clock of the computer.
   */
  update(camera: Vector3, focus: Vector3, nowMs: number, worldMs?: number): void;
  /** Quality preset (shadows, fog distances, sky, effect levels). Recompiles materials if needed. */
  setQuality(quality: RenderQuality): void;
  /** Biome at a world point (from the zone scene); null = everything `valley`. */
  setBiomeSampler(sampler: ((x: number, z: number) => Biome) | null): void;
  /** M6.3: ground on which fireflies may glow; null = everywhere. */
  setFireflyMask(mask: ParticleMask | null): void;
  /** Photo mode / dev: fixed time of day 0–1, null = wall clock. */
  setTimeOverride(timeOfDay: number | null): void;
  /** Photo mode / dev: fixed weather, null = deterministic schedule. */
  setWeatherOverride(weather: WeatherKind | null): void;
  /**
   * R2.3: how the air lies over places while the aftermath of an event lasts (`air.ts`); empty = as always. It comes and goes
   * softly; `now` = it was there before the character came. R2.4: everybody who has something to say about the air (`owner`) speaks
   * only for himself.
   */
  setAir(airs: readonly Air[], now?: boolean, owner?: string): void;
  /** The current state (cheap; no allocation in the hot path is required of callers). */
  state(): AtmosphereState;
  /**
   * W4: photo mode `freeze=1` pins the animation time (clouds, wind, water, particles, flicker) to
   * `seconds`; null = real time.
   */
  setAnimationTime(seconds: number | null): void;
  /**
   * W4: point-sprite scale of particles and glows in px·m (drawing buffer height / (2 tan(fov/2)));
   * the renderer calls it on resize.
   */
  setPixelScale(scale: number): void;
  /**
   * W4 (M6.2 §10.4): the waystone awakening burst at a ground point (light column, ground ring,
   * sparks; `WorldView.playWaystoneAwakening` calls it). `holdAtS` freezes it that many seconds
   * in (photo mode). No-op in the baseline atmosphere.
   */
  playAwakening(x: number, y: number, z: number, holdAtS?: number): void;
  dispose(): void;
}

/**
 * Factory signature implemented in ./atmosphere.ts. `environment` = the M4.3.1 look
 * (environment.yaml; null in tests = the fixed M4.3 rig); the M6.2 day cycle reads
 * `visuals.atmosphere` from the render catalog itself.
 */
export type CreateAtmosphere = (
  scene: Scene,
  environment: EnvironmentVisuals | null,
  /** W4: `undefined` = the baked catalog's `visuals.atmosphere`, null = the M4.3.1 baseline. */
  visuals?: AtmosphereVisuals | null,
) => Atmosphere;
