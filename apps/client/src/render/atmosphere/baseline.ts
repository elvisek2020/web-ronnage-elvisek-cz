/**
 * M6.2 baseline atmosphere (docs/milestones/M6.2.md §11, ADR 0041): the M4.3.1 lights, sky dome
 * and linear fog (same look, same numbers as before M6.2), behind the `Atmosphere` contract.
 * Used when the build has no `visuals.atmosphere` (content/visuals/atmosphere.yaml) - bundles
 * before M6.2 and unit tests without a render catalog. The day cycle lives in ./atmosphere.ts.
 */
import type { Biome, EnvironmentVisuals, WeatherKind } from '@ronnage/content-schema';
import {
  AmbientLight,
  Color,
  DirectionalLight,
  Fog,
  HemisphereLight,
  Mesh,
  Vector2,
  Vector3,
  type Material,
  type Object3D,
  type Scene,
} from 'three';
import {
  SHADOW_DEPTH_MARGIN_M,
  SUN_DISTANCE_M,
  shadowRadiusOf,
  snapShadowCenter,
  sunDirection,
} from '../lighting';
import { DEFAULT_RENDER_QUALITY, type RenderQuality } from '../render-quality';
import { createSkyDome, type SkyDome } from '../sky';
import { createPostLook } from './post';
import type { Atmosphere, AtmosphereState, AtmosphereUniforms } from './types';

const SKY = 0x9cc3d9;
/** Offset of the sun from the point it lights (shadow camera follows the camera target). */
const SUN_OFFSET = { x: 20, y: 35, z: 12 } as const;
/** Half extent of the sun's shadow frustum around the focus (m). */
const SHADOW_EXTENT = 45;
/** Sky dome radius as a share of the camera's far plane (it must stay inside the frustum). */
const SKY_RADIUS_SHARE = 0.9;

function markMaterialsForUpdate(root: Object3D): void {
  const seen = new Set<Material>();
  root.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    const material = (object as Mesh).material;
    const list = Array.isArray(material) ? material : [material];
    for (const entry of list) {
      if (seen.has(entry)) continue;
      seen.add(entry);
      entry.needsUpdate = true;
    }
  });
}

export function createBaselineAtmosphere(
  scene: Scene,
  environment: EnvironmentVisuals | null,
): Atmosphere {
  const horizon = environment ? environment.sky.horizon : SKY;
  scene.background = new Color(horizon);
  const fog = new Fog(environment ? environment.fog.color : SKY, 55, 150);
  scene.fog = fog;

  const lighting = environment?.lighting ?? null;
  const shadowExtent = lighting ? lighting.shadow.extent_m : SHADOW_EXTENT;
  const sunDir = lighting ? sunDirection(lighting) : null;
  if (lighting) {
    const { hemisphere, ambient } = lighting;
    scene.add(new HemisphereLight(hemisphere.sky, hemisphere.ground, hemisphere.intensity));
    if (ambient.intensity > 0) scene.add(new AmbientLight(ambient.color, ambient.intensity));
  } else {
    scene.add(new HemisphereLight(0xdfefff, 0x4a5a33, 1.2));
    scene.add(new AmbientLight(0xffffff, 0.25));
  }
  const sun = lighting
    ? new DirectionalLight(lighting.sun.color, lighting.sun.intensity)
    : new DirectionalLight(0xfff1d6, 2.2);
  sun.position.set(20, 35, 12);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, {
    left: -shadowExtent,
    right: shadowExtent,
    top: shadowExtent,
    bottom: -shadowExtent,
    far: 120,
  });
  if (lighting) {
    sun.shadow.bias = lighting.shadow.bias;
    sun.shadow.normalBias = lighting.shadow.normal_bias;
    sun.shadow.radius = shadowRadiusOf(lighting, DEFAULT_RENDER_QUALITY.shadowSoftness);
    // Tight depth range around the focus: better depth precision, less acne.
    sun.shadow.camera.near = Math.max(SUN_DISTANCE_M - shadowExtent - SHADOW_DEPTH_MARGIN_M, 0.5);
    sun.shadow.camera.far = SUN_DISTANCE_M + shadowExtent + SHADOW_DEPTH_MARGIN_M;
  }
  sun.shadow.camera.updateProjectionMatrix();
  scene.add(sun, sun.target);

  // M4.3.1 sky dome (one draw call, drawn first); the flat horizon colour behind it otherwise.
  const sky: SkyDome | null = environment
    ? createSkyDome(environment.sky, environment.lighting)
    : null;
  if (sky) scene.add(sky.mesh);

  const uniforms: AtmosphereUniforms = {
    uSunDirection: { value: (sunDir ?? new Vector3(20, 35, 12)).clone().normalize() },
    uSunColor: { value: sun.color.clone().multiplyScalar(sun.intensity) },
    uFogColor: { value: fog.color.clone() },
    uFogDensity: { value: 0 },
    uFogHeightFalloff: { value: 1 },
    uCloudOffset: { value: new Vector2() },
    uCloudScale: { value: 1 },
    uCloudCoverage: { value: 0 },
    uCloudShadow: { value: 0 },
    uTime: { value: 0 },
    uWind: { value: new Vector3(1, 0, 0) },
    uNightLights: { value: 0 },
    uWetness: { value: 0 },
    uSkyZenith: { value: fog.color.clone().multiply(new Color(0.55, 0.72, 1.05)) },
    uSkyHorizon: { value: fog.color.clone() },
    uSkyGlow: { value: new Color(0, 0, 0) },
    uFires: { value: 1 },
  };
  let biomeAt: ((x: number, z: number) => Biome) | null = null;
  let timeOverride: number | null = null;
  let weatherOverride: WeatherKind | null = null;
  const current: AtmosphereState = {
    timeOfDay: 0.5,
    weather: 'clear',
    biome: 'valley',
    exposure: lighting?.exposure ?? 1,
  };
  const shadowCenter = new Vector3();

  const focus = (x: number, z: number, y = 0) => {
    if (sunDir) {
      // Texel-snapped frustum centre: shadow edges stay still while the camera glides.
      const texel = (shadowExtent * 2) / sun.shadow.mapSize.x;
      snapShadowCenter(x, z, sunDir, texel, shadowCenter);
      shadowCenter.y += y;
      sun.target.position.copy(shadowCenter);
      sun.position.copy(shadowCenter).addScaledVector(sunDir, SUN_DISTANCE_M);
    } else {
      sun.target.position.set(x, y, z);
      sun.position.set(x + SUN_OFFSET.x, y + SUN_OFFSET.y, z + SUN_OFFSET.z);
    }
  };
  focus(0, 0);

  const post = createPostLook();
  post.bloomStrength = 0;
  post.vignetteDarkness = 0;
  return {
    sun,
    uniforms,
    post,
    dynamic: false,
    focus,
    update(camera, target, nowMs) {
      sky?.follow(camera);
      uniforms.uTime.value = nowMs / 1000;
      current.timeOfDay = timeOverride ?? 0.5;
      current.weather = weatherOverride ?? 'clear';
      current.biome = biomeAt ? biomeAt(target.x, target.z) : 'valley';
    },
    setQuality(quality: RenderQuality) {
      fog.near = quality.fogNear;
      fog.far = quality.fogFar;
      if (sky) {
        sky.mesh.visible = quality.skyDome;
        sky.setRadius(quality.viewDistance * SKY_RADIUS_SHARE);
      }
      // PCF in three r187 (PCFSoft was removed): softness = the filter radius.
      if (lighting) sun.shadow.radius = shadowRadiusOf(lighting, quality.shadowSoftness);
      const size = quality.shadowMapSize;
      const shadowsChanged = sun.castShadow !== quality.shadows;
      const sizeChanged = sun.shadow.mapSize.x !== size || sun.shadow.mapSize.y !== size;
      sun.castShadow = quality.shadows;
      sun.shadow.mapSize.set(size, size);
      // A null map is recreated by the renderer at the new size; without shadows it frees memory.
      if (sizeChanged || !quality.shadows) {
        sun.shadow.map?.dispose();
        sun.shadow.map = null;
      }
      // Shadow state is compiled into the shader programs: recompile every material once.
      if (shadowsChanged) markMaterialsForUpdate(scene);
    },
    setBiomeSampler(sampler) {
      biomeAt = sampler;
    },
    setFireflyMask() {},
    setAir() {},
    setTimeOverride(timeOfDay) {
      timeOverride = timeOfDay;
    },
    setWeatherOverride(weather) {
      weatherOverride = weather;
    },
    setAnimationTime() {},
    setPixelScale() {},
    playAwakening() {},
    state() {
      return current;
    },
    dispose() {
      sky?.dispose();
    },
  };
}
