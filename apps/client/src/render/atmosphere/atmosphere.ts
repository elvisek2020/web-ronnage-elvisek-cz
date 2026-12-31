/**
 * M6.2 atmosphere (docs/milestones/M6.2.md §11, ADR 0041): the day cycle and everything that
 * hangs on it. Without `visuals.atmosphere` in the build it falls back to the M4.3.1 baseline
 * (./baseline.ts, same look as before M6.2).
 *
 * Per frame (`update`): time of day from the wall clock (or the photo-mode override) → keyframe
 * look; sun/moon directions; region mood blended over `mood_blend_m` around the focus and eased
 * over time; deterministic weather with its cross-fade; then lights, exposure, height fog, sky,
 * clouds and cloud shadows, night lights, particles and the post look. Colours of the sky and the
 * fog are authored as displayed colours: with the composer (`medium`/`high`) they are converted
 * with the inverse tone mapping (./tone.ts), so every preset shows the same palette.
 */
import {
  BIOMES,
  PARTICLE_KINDS,
  WEATHER_KINDS,
  type Atmosphere as AtmosphereVisuals,
  type Biome,
  type EnvironmentVisuals,
  type ToneMappingName,
  type WeatherKind,
} from '@ronnage/content-schema';
import {
  AmbientLight,
  Color,
  DirectionalLight,
  Fog,
  FogExp2,
  HemisphereLight,
  Mesh,
  Vector2,
  Vector3,
  type Material,
  type Object3D,
  type Scene,
} from 'three';
import { renderCatalog } from '../assets/catalog';
import { shadowRadiusOf, snapShadowCenter } from '../lighting';
import { DEFAULT_RENDER_QUALITY, type RenderQuality } from '../render-quality';
import { RELOCATE_M } from '../world-readiness';
import { AIR_LOOKS, applyAir, airShare, NO_AIR, type Air } from './air';
import { createBaselineAtmosphere } from './baseline';
import {
  createDayLook,
  elevationDeg,
  horizonFade,
  moonDirectionAt,
  parseKeyframes,
  sampleDayLook,
  sunDirectionAt,
} from './day-cycle';
import { heightFogUniforms } from './height-fog';
import {
  blendMoods,
  blendWeather,
  createBlendedWeather,
  createMoodLook,
  desaturate,
  dominantIndex,
  moodWeights,
  parseMood,
  type BiomeSampler,
  type MoodLook,
} from './moods';
import { followIndoors, indoorShare } from './indoors';
import { createNightLightPool, quietenLights } from './night-lights';
import { createWaystoneAwakening } from './awakening';
import { createAtmosphereParticles } from './particles';
import { createPostLook } from './post';
import { overlookHaze } from './overlook';
import { createRegionDay, regionDayShare } from './region-day';
import { createAtmosphereSky } from './sky-dome';
import { inverseToneMap, type Rgb } from './tone';
import type { Atmosphere, AtmosphereState, AtmosphereUniforms, CreateAtmosphere } from './types';
import { timeOfDayAt, weatherAt } from './world-time';

/** The atmosphere drawn into a scene (the renderer looks it up for exposure and post looks). */
const registry = new WeakMap<Scene, Atmosphere>();

/** The atmosphere created for `scene`, if any. */
export function atmosphereOf(scene: Scene): Atmosphere | null {
  return registry.get(scene) ?? null;
}

/** Fog visibility the YAML `fog.density` is tuned for (m): other presets scale it by 700 / fogFar. */
export const REFERENCE_FOG_FAR_M = 700;
/** Distance haze applied at any height, as a share of the ground density. */
const HAZE_FLOOR = 0.07;
/** The height fog base follows the ground under the focus, this far below it (m). */
const FOG_BASE_BELOW_FOCUS_M = 4;
/** Sun light fades out between these elevations (degrees); the moon fades in likewise. */
const SUN_FADE_DEG: readonly [number, number] = [-2.5, 5];
const MOON_FADE_DEG: readonly [number, number] = [-2, 10];
/** The shadow-casting key light never goes flatter than this (degrees). */
const MIN_LIGHT_ELEVATION_DEG = 7;
/** Sun at this distance from the shadow focus; depth margin for terrain relief (m). */
const SUN_DISTANCE = 160;
const DEPTH_MARGIN = 70;
/** Easing rates (1/s): mood across borders, weather across biomes, wetness, fog base. */
const MOOD_RATE = 0.8;
const WEATHER_RATE = 0.35;
const WETNESS_RATE = 0.08;
const FOG_BASE_RATE = 0.5;
/** R2.3: how fast the air of an aftermath comes and goes (1/s). */
const AIR_RATE = 0.4;
/** Mood weights are resampled this often (s). */
const MOOD_SAMPLE_S = 0.15;
/** HDR multipliers of the sun and moon discs on the composer path (they bloom). */
const SUN_DISC_HDR = 70;
const MOON_DISC_HDR = 4;
/** HDR multiplier of the waystone awakening light on the composer path. */
const AWAKENING_HDR = 2.4;
/** Largest sun-shadow half extent when the camera is far away (m). */
const MAX_SHADOW_EXTENT_M = 75;
/** The character may go this far before the grid of the shadow map is counted from a new place (m). */
const SHADOW_ANCHOR_M = 60;
/** Round 4: share of the shadow half-size the box leans forward along the view. */
const SHADOW_LEAN = 0.35;
/** Night tint mixed into the colour grade with the stars (cool moonlight). */
const NIGHT_GRADE = new Color('#c4d2ff');
const MOON_DISC_COLOR = new Color('#dfe6ff');
/** Night loses this share of the grade saturation (moonlight is nearly colourless). */
const NIGHT_DESATURATION = 0.4;
/** H1: share of the two that is taken back for whoever is in a room. */
const ROOM_KEEPS_WARM = 0.85;
const WHITE = new Color(1, 1, 1);
/**
 * Round 3: the blended region fog tint is pulled this share towards white before it multiplies
 * the day key's fog colour, so moods tint the haze instead of flooding the frame with one hue.
 */
const FOG_TINT_SOFTEN = 0.5;
/** Round 3: the height fog never starts closer than this (m): the near scene stays crisp. */
const FOG_START_MIN_M = 30;
/** Round 3: split tone strength multiplier under a low sun (golden hour, sunset). */
const LOW_SUN_SPLIT_BOOST = 1.2;
/** Round 3: warm cream of the light shafts. */
const SHAFT_WARM = new Color('#ffe6b0');
/** Round 3: budgets up to this (medium) draw 60 % of the ambient particles in fog weather. */
const FOG_THIN_BUDGET = 1500;
/** Wind (direction in degrees, heading convention, and strength 0–1). */
const WIND_HEADING_DEG = 62;
const WIND_STRENGTH = 0.45;

/** Clear regions (fog below this multiplier) open the linear fog of `low` much wider, up to this. */
const CLEAR_AIR = 0.45;
const CLEAR_AIR_REACH = 3;

/**
 * How far the linear fog (`low`) is pushed out for a fog multiplier. M6.3: the clear air of the coast
 * reaches far enough for the first view of the bay and the lighthouse; the older regions (0.45 and
 * more) keep the square root rule. Pure.
 */
export function linearFogReach(fogMul: number): number {
  if (fogMul >= CLEAR_AIR) return 1 / Math.sqrt(fogMul);
  const clear = (CLEAR_AIR / Math.max(fogMul, 0.05)) ** 1.1 / Math.sqrt(CLEAR_AIR);
  return Math.min(clear, CLEAR_AIR_REACH);
}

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

const ease = (current: number, target: number, rate: number, dtS: number) =>
  current + (target - current) * (1 - Math.exp(-rate * Math.max(dtS, 0)));

/** The full day-cycle atmosphere (`visuals` present). */
function createDynamicAtmosphere(
  scene: Scene,
  environment: EnvironmentVisuals | null,
  visuals: AtmosphereVisuals,
): Atmosphere {
  const lighting = environment?.lighting ?? null;
  const toneMapping: ToneMappingName = lighting?.tone_mapping ?? 'none';
  const baseExposure = lighting?.exposure ?? 1;
  const keys = parseKeyframes(visuals.keyframes);
  const moods: (MoodLook | null)[] = BIOMES.map((biome) => {
    const mood = visuals.moods[biome];
    return mood ? parseMood(mood) : null;
  });

  const regionDay = createRegionDay(visuals, BIOMES);

  // --- lights --------------------------------------------------------------------------------
  const hemi = new HemisphereLight(0xffffff, 0x444444, 1);
  const ambientBase = lighting?.ambient.intensity ?? 0;
  const ambient = ambientBase > 0 ? new AmbientLight(lighting?.ambient.color ?? 0xffffff, 0) : null;
  const sun = new DirectionalLight(0xffffff, 0);
  sun.name = 'atmosphere:sun';
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const baseExtent = lighting?.shadow.extent_m ?? 45;
  if (lighting) {
    sun.shadow.bias = lighting.shadow.bias;
    sun.shadow.normalBias = lighting.shadow.normal_bias;
    sun.shadow.radius = shadowRadiusOf(lighting, DEFAULT_RENDER_QUALITY.shadowSoftness);
  }
  const moon = new DirectionalLight(0x8fa8e0, 0);
  moon.name = 'atmosphere:moon';
  moon.castShadow = false;
  // Sun first: the shadow caster is directional light 0 (cloud shadows hook onto it).
  scene.add(hemi, sun, sun.target, moon, moon.target);
  if (ambient) scene.add(ambient);

  // --- fog, sky, particles, night lights -------------------------------------------------------
  const linearFog = new Fog(0xcccccc, 55, 150);
  const heightFog = new FogExp2(0xcccccc, 0.003);
  scene.fog = heightFog;
  const background = new Color();
  scene.background = background;
  const fogShared = heightFogUniforms();
  const sky = createAtmosphereSky();
  scene.add(sky.mesh);
  const particles = createAtmosphereParticles();
  scene.add(particles.points, particles.quads);
  const nightLights = createNightLightPool();
  scene.add(nightLights.group);
  const awakening = createWaystoneAwakening();
  scene.add(awakening.group);
  let pixelScale = 800;

  const uniforms: AtmosphereUniforms = {
    uSunDirection: { value: new Vector3(0, 1, 0) },
    uSunColor: { value: new Color() },
    uFogColor: { value: new Color() },
    uFogDensity: { value: 0 },
    uFogHeightFalloff: { value: visuals.fog.height_falloff_m },
    uCloudOffset: { value: new Vector2() },
    uCloudScale: { value: visuals.clouds.scale_m },
    uCloudCoverage: { value: visuals.clouds.coverage },
    uCloudShadow: { value: 0 },
    uTime: { value: 0 },
    uWind: { value: new Vector3() },
    uNightLights: { value: 0 },
    uWetness: { value: 0 },
    uSkyZenith: { value: new Color(0.2, 0.35, 0.7) },
    uSkyHorizon: { value: new Color(0.6, 0.7, 0.8) },
    uSkyGlow: { value: new Color(0, 0, 0) },
    uFires: { value: 1 },
  };
  const windHeading = (WIND_HEADING_DEG * Math.PI) / 180;
  uniforms.uWind.value.set(Math.sin(windHeading), WIND_STRENGTH, Math.cos(windHeading));

  // --- state -----------------------------------------------------------------------------------
  let quality: RenderQuality = DEFAULT_RENDER_QUALITY;
  let composer = quality.postProcessing !== 'none';
  let biomeAt: BiomeSampler | null = null;
  let timeOverride: number | null = null;
  let weatherOverride: WeatherKind | null = null;
  let frozenTime: number | null = null;
  let lastNowMs: number | null = null;
  let firstFrame = true;
  let sinceMoodS = Infinity;
  const look = createDayLook();
  const moodTarget = createMoodLook();
  const mood = createMoodLook();
  const weights = new Float32Array(BIOMES.length);
  const weatherTarget = new Float32Array(WEATHER_KINDS.length);
  const weatherWeights = new Float32Array(WEATHER_KINDS.length);
  const weather = createBlendedWeather();
  const sunDir = new Vector3();
  const moonDir = new Vector3();
  const keyDir = new Vector3();
  const lightDir = new Vector3(0.5, 0.7, 0.5).normalize();
  const shadowCenter = new Vector3();
  const focusPoint = new Vector3();
  const particleFocus = new Vector3();
  let focusGround = 0;
  let fogBase = 0;
  let wetness = 0;
  let airs: readonly Air[] = [];
  const airsOf = new Map<string, readonly Air[]>();
  /** It is there at once: it was so before the character came, or he comes from far away (the first look at a world, a journey). */
  let airNow = false;
  /** Where the last frame looked. */
  const seenFrom = new Vector3();
  /** The camps whose fires burn low; the last ones, until they burn as always again. */
  let quietPlaces: Air['places'] = [];
  /** How much of each look lies over the character now. */
  const airShares = { ...NO_AIR };
  let shadowExtent = baseExtent;
  const fogColor = new Color();
  const scatterColor = new Color();
  const tmp = new Color();
  const fogTint = new Color();
  const tmp2 = new Color();
  const rgbIn: Rgb = [0, 0, 0];
  const rgbOut: Rgb = [0, 0, 0];
  const post = createPostLook();
  const particleShares = new Float32Array(PARTICLE_KINDS.length);
  const particleVis = new Float32Array(PARTICLE_KINDS.length);
  const rainColor = new Color();
  const shaftColor = new Color();
  const particleLight = new Color();
  const mistColor = new Color();
  const current: AtmosphereState = {
    timeOfDay: 0.5,
    weather: 'clear',
    biome: 'valley',
    exposure: baseExposure,
  };

  /** Converts an authored (display, linear) colour into the space of the current pass. */
  const toPass = (color: Color, exposure: number, out: Color): Color => {
    if (!composer) return out.copy(color);
    rgbIn[0] = color.r;
    rgbIn[1] = color.g;
    rgbIn[2] = color.b;
    inverseToneMap(toneMapping, rgbIn, exposure, rgbOut);
    return out.setRGB(rgbOut[0], rgbOut[1], rgbOut[2]);
  };

  /** Round 4: the shadow box leans forward along the view (no texels wasted behind the camera). */
  const shadowLean = { x: 0, z: 0 };
  /** The grid of the shadow map is counted from here, near the character (`snapShadowCenter`). */
  const shadowAnchor = new Vector3();
  const placeShadow = () => {
    const texel = (shadowExtent * 2) / sun.shadow.mapSize.x;
    snapShadowCenter(
      focusPoint.x + shadowLean.x * shadowExtent,
      focusPoint.z + shadowLean.z * shadowExtent,
      lightDir,
      texel,
      shadowCenter,
      focusGround,
      shadowAnchor,
    );
    // The new one lies on the old grid, so the shadows stay where they are.
    const far = Math.hypot(focusPoint.x - shadowAnchor.x, focusPoint.z - shadowAnchor.z);
    if (far > SHADOW_ANCHOR_M) shadowAnchor.copy(shadowCenter);
    sun.target.position.copy(shadowCenter);
    sun.position.copy(shadowCenter).addScaledVector(lightDir, SUN_DISTANCE);
    moon.target.position.copy(shadowCenter);
    moon.position.copy(shadowCenter).addScaledVector(moonDir.y > 0 ? moonDir : lightDir, 50);
  };

  const applyShadowFrustum = (extent: number) => {
    shadowExtent = extent;
    Object.assign(sun.shadow.camera, {
      left: -extent,
      right: extent,
      top: extent,
      bottom: -extent,
      near: Math.max(SUN_DISTANCE - extent - DEPTH_MARGIN, 0.5),
      far: SUN_DISTANCE + extent + DEPTH_MARGIN,
    });
    sun.shadow.camera.updateProjectionMatrix();
  };
  applyShadowFrustum(baseExtent);

  const focus = (x: number, z: number, y?: number) => {
    focusPoint.set(x, 0, z);
    if (y !== undefined && Number.isFinite(y)) focusGround = y;
    placeShadow();
  };

  const updateWeather = (epochMs: number, dtS: number, biomeIndex: number, biome: Biome) => {
    weatherTarget.fill(0);
    if (weatherOverride) {
      weatherTarget[WEATHER_KINDS.indexOf(weatherOverride)] = 1;
    } else {
      const rules = visuals.weather;
      const biomeWeights = visuals.moods[biome]?.weather ?? { clear: 1 };
      const now = weatherAt(epochMs, rules, biomeIndex, biomeWeights);
      const slotMs = rules.slot_s * 1000;
      const slotEnd = (Math.floor(epochMs / slotMs) + 1) * slotMs;
      const next = weatherAt(slotEnd, rules, biomeIndex, biomeWeights);
      const blendMs = rules.blend_s * 1000;
      const f =
        blendMs > 0 ? Math.min(Math.max((epochMs - (slotEnd - blendMs)) / blendMs, 0), 1) : 0;
      const iNow = WEATHER_KINDS.indexOf(now);
      const iNext = WEATHER_KINDS.indexOf(next);
      weatherTarget[iNow] = (weatherTarget[iNow] ?? 0) + 1 - f;
      weatherTarget[iNext] = (weatherTarget[iNext] ?? 0) + f;
    }
    let best = 0;
    for (let i = 0; i < weatherWeights.length; i++) {
      weatherWeights[i] =
        firstFrame || weatherOverride
          ? (weatherTarget[i] ?? 0)
          : ease(weatherWeights[i] ?? 0, weatherTarget[i] ?? 0, WEATHER_RATE, dtS);
      if ((weatherWeights[i] ?? 0) > (weatherWeights[best] ?? 0)) best = i;
    }
    current.weather = WEATHER_KINDS[best] ?? 'clear';
    blendWeather(weatherWeights, weather);
  };

  const updateMood = (dtS: number) => {
    sinceMoodS += dtS;
    if (sinceMoodS >= MOOD_SAMPLE_S || firstFrame) {
      sinceMoodS = 0;
      moodWeights(biomeAt, focusPoint.x, focusPoint.z, visuals.mood_blend_m, weights);
      blendMoods(moods, weights, moodTarget);
    }
    if (firstFrame) {
      mood.fogTint.copy(moodTarget.fogTint);
      mood.gradeTint.copy(moodTarget.gradeTint);
      mood.fogDensity = moodTarget.fogDensity;
      mood.exposure = moodTarget.exposure;
      mood.particles.set(moodTarget.particles);
      regionDay.follow(weights, 1);
      return;
    }
    const k = 1 - Math.exp(-MOOD_RATE * Math.max(dtS, 0));
    mood.fogTint.lerp(moodTarget.fogTint, k);
    mood.gradeTint.lerp(moodTarget.gradeTint, k);
    mood.fogDensity += (moodTarget.fogDensity - mood.fogDensity) * k;
    mood.exposure += (moodTarget.exposure - mood.exposure) * k;
    regionDay.follow(weights, k);
    for (let i = 0; i < mood.particles.length; i++) {
      const from = mood.particles[i] ?? 0;
      mood.particles[i] = from + ((moodTarget.particles[i] ?? 0) - from) * k;
    }
  };

  /** R2.3: the aftermath of an event over the weather; nothing at all without one. */
  const updateAir = (dtS: number, t: number) => {
    let fires = 1;
    for (const { look: kind, shape } of AIR_LOOKS) {
      const here = airShare(airs, kind, focusPoint.x, focusPoint.z);
      const target = shape.dark ? here * (1 - regionDayShare(t)) : here;
      const share = firstFrame || airNow ? target : ease(airShares[kind], target, AIR_RATE, dtS);
      airShares[kind] = share < 0.002 && target === 0 ? 0 : share;
      if (airShares[kind] === 0) continue;
      applyAir(weather, shape, airShares[kind]);
      fires *= 1 + (shape.fires - 1) * airShares[kind];
    }
    uniforms.uFires.value = fires;
    quietenLights(quietPlaces, airShares.calm > 0 ? fires : 1);
  };

  const atmosphere: Atmosphere = {
    sun,
    uniforms,
    post,
    dynamic: true,
    focus,
    update(camera, target, nowMs, epochMs = Date.now()) {
      const dtS = lastNowMs === null ? 0 : Math.min(Math.max((nowMs - lastNowMs) / 1000, 0), 0.25);
      lastNowMs = nowMs;
      const timeS = frozenTime ?? nowMs / 1000;
      uniforms.uTime.value = timeS;
      // Focus height: the target's y (entities stand on the terrain; 0 on a flat map).
      if (Number.isFinite(target.y)) focusGround = target.y;
      const jumped = Math.hypot(target.x - seenFrom.x, target.z - seenFrom.z) > RELOCATE_M;
      if (jumped) airNow = true;
      followIndoors(target.x, target.z, dtS, firstFrame || jumped);
      const underSky = 1 - indoorShare();
      seenFrom.copy(target);
      focusPoint.set(target.x, 0, target.z);
      fogBase = firstFrame
        ? focusGround - FOG_BASE_BELOW_FOCUS_M
        : ease(fogBase, focusGround - FOG_BASE_BELOW_FOCUS_M, FOG_BASE_RATE, dtS);

      // Time of day and sky geometry.
      const t = timeOverride ?? timeOfDayAt(epochMs, visuals.day_length_s, visuals.time_offset_s);
      current.timeOfDay = t;
      sampleDayLook(keys, t, look);
      sunDirectionAt(t, sunDir);
      moonDirectionAt(t, moonDir);
      const sunElevation = elevationDeg(sunDir);
      const moonElevation = elevationDeg(moonDir);
      const sunVis = horizonFade(sunElevation, SUN_FADE_DEG[0], SUN_FADE_DEG[1]);
      const moonVis = horizonFade(moonElevation, MOON_FADE_DEG[0], MOON_FADE_DEG[1]);

      // Region mood and weather.
      updateMood(dtS);
      regionDay.apply(look, t);
      const biomeIndex = dominantIndex(weights);
      const biome = BIOMES[biomeIndex] ?? 'valley';
      current.biome = biome;
      updateWeather(epochMs, dtS, biomeIndex, biome);
      if (airs.length > 0 || Object.values(airShares).some((share) => share > 0)) updateAir(dtS, t);
      airNow = false;
      wetness =
        firstFrame || weatherOverride
          ? weather.wetness
          : ease(wetness, weather.wetness, WETNESS_RATE, dtS);

      // Exposure (the night floor keeps the moonlit world readable).
      const exposureMul = Math.max(
        visuals.night_exposure_floor,
        look.exposure * mood.exposure * weather.exposure,
      );
      const exposure = baseExposure * exposureMul;
      current.exposure = exposure;

      // Lights: the sun casts shadows by day; the key direction never goes flatter than 7°.
      const sunLight = look.sunIntensity * sunVis * weather.light;
      const moonLight = look.moonIntensity * moonVis * (0.45 + 0.55 * weather.light);
      sun.color.copy(look.sunColor);
      sun.intensity = sunLight;
      moon.color.copy(look.moonColor);
      moon.intensity = moonLight;
      const moonKey = moonLight > sunLight;
      keyDir.copy(moonKey ? moonDir : sunDir);
      lightDir.copy(sunDir);
      const minY = Math.sin((MIN_LIGHT_ELEVATION_DEG * Math.PI) / 180);
      if (lightDir.y < minY) {
        const flat = Math.hypot(lightDir.x, lightDir.z) || 1;
        const scale = Math.sqrt(1 - minY * minY) / flat;
        lightDir.set(lightDir.x * scale, minY, lightDir.z * scale);
      }
      hemi.color.copy(look.hemiSky);
      hemi.groundColor.copy(look.hemiGround);
      desaturate(hemi.color, weather.grey * 0.6);
      hemi.intensity = look.hemiIntensity * weather.ambient;
      if (ambient) ambient.intensity = ambientBase * Math.min(look.hemiIntensity, 1.2);
      // Bigger shadow frustum when the camera is far (vistas), in 10 m steps (no shimmer).
      const camDist = camera.distanceTo(target);
      const extent = Math.min(
        Math.max(Math.ceil((camDist * 0.6) / 10) * 10, baseExtent),
        MAX_SHADOW_EXTENT_M,
      );
      if (extent !== shadowExtent) applyShadowFrustum(extent);
      // Round 4: lean the box SHADOW_LEAN of its half-size along the horizontal view direction.
      const viewX = target.x - camera.x;
      const viewZ = target.z - camera.z;
      const viewLen = Math.hypot(viewX, viewZ);
      shadowLean.x = viewLen > 1e-3 ? (viewX / viewLen) * SHADOW_LEAN : 0;
      shadowLean.z = viewLen > 1e-3 ? (viewZ / viewLen) * SHADOW_LEAN : 0;
      placeShadow();
      if (moonKey) uniforms.uSunColor.value.copy(look.moonColor).multiplyScalar(moonLight);
      else uniforms.uSunColor.value.copy(look.sunColor).multiplyScalar(sunLight);
      uniforms.uSunDirection.value.copy(keyDir);

      // Fog colour: day key × mood tint, then the weather pulls it towards grey/rust.
      fogTint.copy(mood.fogTint).lerp(WHITE, FOG_TINT_SOFTEN);
      fogColor.copy(look.fogColor).multiply(fogTint);
      if (weather.tintAmount > 0) {
        const luma = 0.3 * look.fogColor.r + 0.59 * look.fogColor.g + 0.11 * look.fogColor.b;
        tmp.copy(weather.tint).multiplyScalar(luma + 0.15);
        fogColor.lerp(tmp, Math.min(weather.tintAmount, 1));
      }
      desaturate(fogColor, weather.grey * 0.5);
      // In-scattering colour: the sun glow by day, a faint moon glow at night.
      scatterColor.copy(look.sunGlow);
      desaturate(scatterColor, weather.grey);
      const scatterStrength =
        visuals.fog.sun_scatter * Math.max(sunVis * weather.light, moonVis * 0.25);

      const fogMul = mood.fogDensity * weather.fog * regionDay.fog(t);
      const overlook = overlookHaze(camera.y, camera.z, quality.fogFar, REFERENCE_FOG_FAR_M);
      if (quality.fogMode === 'height') {
        if (scene.fog !== heightFog) scene.fog = heightFog;
        const density =
          visuals.fog.density *
          (REFERENCE_FOG_FAR_M / Math.max(quality.fogFar, 1)) *
          fogMul *
          overlook;
        heightFog.density = density;
        toPass(fogColor, exposure, heightFog.color);
        fogShared.params[0] = 1 / visuals.fog.height_falloff_m;
        fogShared.params[1] = fogBase;
        fogShared.params[2] = scatterStrength;
        fogShared.params[3] = visuals.fog.haze_floor ?? HAZE_FLOOR;
        fogShared.sun[0] = keyDir.x;
        fogShared.sun[1] = keyDir.y;
        fogShared.sun[2] = keyDir.z;
        fogShared.sun[3] = quality.viewDistance * 0.98;
        // Denser fog (fog weather, marsh, forest) creeps closer than the preset's fog start.
        // Round 3: but never closer than FOG_START_MIN_M (crisp, saturated foreground).
        fogShared.extra[0] = Math.max(FOG_START_MIN_M, quality.fogNear / Math.max(fogMul, 1));
        uniforms.uFogDensity.value = density;
      } else {
        if (scene.fog !== linearFog) scene.fog = linearFog;
        const pull = linearFogReach(fogMul);
        linearFog.near = quality.fogNear * pull;
        linearFog.far = Math.max(quality.fogFar * pull, linearFog.near + 10);
        linearFog.color.copy(fogColor);
        uniforms.uFogDensity.value = 0;
      }
      uniforms.uFogHeightFalloff.value = visuals.fog.height_falloff_m;
      const passFog = quality.fogMode === 'height' ? heightFog.color : linearFog.color;
      uniforms.uFogColor.value.copy(passFog);
      background.copy(passFog);
      // Scatter colour in the output space of the pass (three converts fogColor itself).
      toPass(scatterColor, exposure, tmp);
      if (!composer) tmp.convertLinearToSRGB();
      fogShared.scatter[0] = tmp.r;
      fogShared.scatter[1] = tmp.g;
      fogShared.scatter[2] = tmp.b;
      // Round 2 aerial perspective: far fog takes the sky's horizon colour (pass space).
      tmp.copy(look.horizon).multiply(fogTint);
      desaturate(tmp, weather.grey);
      tmp.lerp(fogColor, Math.min(weather.tintAmount * 0.6, 1));
      toPass(tmp, exposure, tmp);
      if (!composer) tmp.convertLinearToSRGB();
      fogShared.horizon[0] = tmp.r;
      fogShared.horizon[1] = tmp.g;
      fogShared.horizon[2] = tmp.b;
      fogShared.horizon[3] =
        quality.fogMode === 'height' ? (visuals.fog.aerial_floor ?? 0) * overlook : 0;

      // Clouds and their shadows.
      const coverage = Math.min(visuals.clouds.coverage + weather.clouds, 0.97);
      const wind = uniforms.uWind.value;
      const drift = visuals.clouds.speed_mps * timeS;
      uniforms.uCloudOffset.value.set(-wind.x * drift, -wind.z * drift);
      uniforms.uCloudCoverage.value = coverage;
      uniforms.uCloudScale.value = visuals.clouds.scale_m;
      const overcast = 1 - Math.min(Math.max((coverage - 0.6) / 0.35, 0), 1);
      const shadowStrength = quality.cloudShadows
        ? visuals.clouds.shadow_strength * sunVis * overcast
        : 0;
      uniforms.uCloudShadow.value = shadowStrength;
      fogShared.scatter[3] = coverage;
      fogShared.clouds[0] = uniforms.uCloudOffset.value.x;
      fogShared.clouds[1] = uniforms.uCloudOffset.value.y;
      fogShared.clouds[2] = 1 / visuals.clouds.scale_m;
      fogShared.clouds[3] = shadowStrength;
      uniforms.uNightLights.value = look.lights;
      uniforms.uWetness.value = wetness;

      // Sky (colours in the space of the pass; without the composer the dome shows them as is).
      const c = sky.colors;
      tmp.copy(look.zenith);
      desaturate(tmp, weather.grey);
      tmp.lerp(fogColor, weather.tintAmount * 0.5);
      toPass(tmp, exposure, c.zenith);
      tmp.copy(look.horizon).multiply(fogTint);
      desaturate(tmp, weather.grey);
      tmp.lerp(fogColor, weather.tintAmount * 0.6);
      toPass(tmp, exposure, c.horizon);
      toPass(fogColor, exposure, c.fog);
      toPass(scatterColor, exposure, c.scatter);
      tmp.copy(look.sunGlow).multiplyScalar(0.55 * Math.max(sunVis, 0.15) * weather.light);
      toPass(tmp, exposure, c.glow);
      // Round 3: the water reflects these (same space as uFogColor).
      uniforms.uSkyZenith.value.copy(c.zenith);
      uniforms.uSkyHorizon.value.copy(c.horizon);
      uniforms.uSkyGlow.value.copy(c.glow);
      c.sunDisc
        .copy(look.sunColor)
        .multiplyScalar((composer ? SUN_DISC_HDR / exposure : 1.5) * sunVis * weather.light);
      c.moonDisc
        .copy(MOON_DISC_COLOR)
        .multiplyScalar(
          (composer ? MOON_DISC_HDR / exposure : 0.9) * moonVis * (1 - coverage * 0.6),
        );
      // Clouds: white by day, warm under a low sun, faintly moonlit at night.
      const warmth = 1 - horizonFade(sunElevation, 8, 32);
      tmp
        .copy(WHITE)
        .multiplyScalar(0.92)
        .lerp(look.sunColor, 0.25 + 0.55 * warmth);
      tmp.multiplyScalar(0.3 + 0.7 * sunVis * Math.max(weather.light, 0.45));
      tmp2.copy(look.moonColor).multiplyScalar(0.16);
      tmp.lerp(tmp2, 1 - sunVis);
      desaturate(tmp, weather.grey);
      toPass(tmp, exposure, c.cloudLit);
      tmp.copy(look.zenith).lerp(look.horizon, 0.4).multiplyScalar(0.72);
      desaturate(tmp, 0.3 + weather.grey * 0.4);
      toPass(tmp, exposure, c.cloudShade);
      sky.update({
        sunDir,
        moonDir,
        scatterStrength,
        stars: look.stars * (1 - coverage * 0.8),
        timeS,
        cloudOffset: uniforms.uCloudOffset.value,
        cloudInvScale: 1 / visuals.clouds.scale_m,
        cloudCoverage: coverage,
      });
      sky.follow(camera);

      // Night lights (real pool + glow sprites) and a waystone burst if one plays.
      nightLights.update(look.lights, target.x, target.z, timeS, dtS, 1 - underSky);
      if (awakening.playing) {
        awakening.setOutput(composer ? AWAKENING_HDR / exposure : 1, pixelScale);
        awakening.update(dtS, timeS);
      }

      // Particles.
      particleShares.set(mood.particles);
      const ashIndex = PARTICLE_KINDS.indexOf('ash');
      particleShares[ashIndex] = Math.min(1, (particleShares[ashIndex] ?? 0) + weather.ash);
      for (const { look: kind, shape } of AIR_LOOKS) {
        const share = airShares[kind];
        if (share === 0) continue;
        PARTICLE_KINDS.forEach((name, i) => {
          const { add = 0, keep = 1 } = shape.particles[name] ?? {};
          particleShares[i] = Math.min(
            1,
            (particleShares[i] ?? 0) * (1 + (keep - 1) * share) + add * share,
          );
        });
      }
      const night = Math.min(look.lights, 1);
      PARTICLE_KINDS.forEach((kind, i) => {
        particleVis[i] =
          kind === 'fireflies'
            ? // Rain keeps them in the grass.
              night * (1 - Math.min(weather.rain * 2, 1))
            : kind === 'pollen'
              ? sunVis
              : kind === 'mist'
                ? 0.45 + 0.55 * (sunVis + moonVis * 0.4)
                : kind === 'embers'
                  ? 1
                  : 0.35 + 0.65 * Math.max(sunVis, moonVis * 0.5);
        // Nothing drifts through a room.
        particleVis[i] = (particleVis[i] ?? 0) * underSky;
      });
      const leaves = particleShares[PARTICLE_KINDS.indexOf('leaves')] ?? 0;
      const lowSun = 1 - Math.min(Math.max((sunElevation - 8) / 40, 0), 1);
      const shafts =
        Math.min(leaves * 2.5, 1) *
        sunVis *
        weather.light *
        (0.4 + 0.6 * lowSun) *
        Math.min(1, 0.5 + 0.25 * mood.fogDensity * weather.fog);
      tmp.copy(fogColor).lerp(WHITE, 0.4);
      toPass(tmp, exposure, rainColor);
      // Round 3: a warm cream shaft colour (not the fog tint), still following the sun's hue.
      shaftColor
        .copy(SHAFT_WARM)
        .lerp(look.sunColor, 0.35)
        .multiplyScalar(composer ? 1.6 : 1);
      // Round 3: dense fog weather thins the ambient particles on small budgets (fill rate).
      particles.setActiveShare(
        quality.particleBudget > FOG_THIN_BUDGET
          ? 1
          : 1 - 0.4 * Math.min(Math.max((weather.fog - 1) / 3, 0), 1),
      );
      // Unlit particles: hemisphere sky light plus the sun/moon, scaled to the exposure.
      particleLight.copy(look.hemiSky).multiplyScalar(hemi.intensity * 0.35);
      particleLight.add(tmp2.copy(look.sunColor).multiplyScalar(Math.min(sunLight, 3) * 0.2));
      particleLight.add(tmp2.copy(look.moonColor).multiplyScalar(moonLight * 0.15));
      // The composer's OutputPass applies the exposure itself; the direct path does not.
      particleLight.multiplyScalar(composer ? 1 : exposure);
      particleLight.r = Math.min(particleLight.r, 1.2);
      particleLight.g = Math.min(particleLight.g, 1.2);
      particleLight.b = Math.min(particleLight.b, 1.2);
      tmp.copy(fogColor).lerp(WHITE, 0.15 * sunVis);
      toPass(tmp, exposure, mistColor);
      particles.update({
        timeS,
        camera,
        focus: particleFocus.set(target.x, focusGround, target.z),
        sunDir,
        wind,
        shares: particleShares,
        visibility: particleVis,
        rain: quality.weatherEffects ? weather.rain * underSky : 0,
        shafts: shafts * underSky,
        rainColor,
        shaftColor,
        ambient: particleLight,
        mist: mistColor,
      });

      // Post look: YAML grade × region tint × cool night.
      const p = visuals.post;
      post.bloomStrength = p.bloom.strength;
      post.bloomRadius = p.bloom.radius;
      post.bloomThreshold = p.bloom.threshold;
      post.vignetteOffset = p.vignette.offset;
      post.vignetteDarkness = p.vignette.darkness;
      post.grade.contrast = p.grade.contrast;
      // H1: the moon stays outside, by the hearth of a room its colours are those of the fire.
      const moonlit = look.stars * (1 - ROOM_KEEPS_WARM * (1 - underSky));
      post.grade.saturation =
        p.grade.saturation * (1 - weather.grey * 0.25) * (1 - NIGHT_DESATURATION * moonlit);
      post.grade.warmth = p.grade.warmth;
      post.grade.lift = p.grade.lift;
      // Round 3: complementary split tone, stronger under a low sun, off at night.
      const lowSunSplit = (1 - horizonFade(sunElevation, 6, 35)) * sunVis;
      post.grade.splitTone =
        (p.grade.split_tone ?? 0) *
        (1 + LOW_SUN_SPLIT_BOOST * lowSunSplit) *
        (1 - look.stars * 0.7);
      regionDay.applyPost(post, t);
      tmp.copy(mood.gradeTint).lerp(NIGHT_GRADE, moonlit * 0.4);
      post.grade.tintR = tmp.r;
      post.grade.tintG = tmp.g;
      post.grade.tintB = tmp.b;
      firstFrame = false;
    },
    setQuality(next: RenderQuality) {
      quality = next;
      composer = next.postProcessing !== 'none';
      sky.mesh.visible = next.skyDome;
      sky.setRadius(next.viewDistance * 0.9);
      sky.setSimple(next.fogMode === 'linear');
      scene.fog = next.fogMode === 'height' ? heightFog : linearFog;
      if (lighting) sun.shadow.radius = shadowRadiusOf(lighting, next.shadowSoftness);
      const size = next.shadowMapSize;
      const shadowsChanged = sun.castShadow !== next.shadows;
      const sizeChanged = sun.shadow.mapSize.x !== size;
      sun.castShadow = next.shadows;
      sun.shadow.mapSize.set(size, size);
      if (sizeChanged || !next.shadows) {
        sun.shadow.map?.dispose();
        sun.shadow.map = null;
      }
      const poolBefore = nightLights.group.children.length;
      nightLights.setPoolSize(next.nightLightPool);
      // Round 3: light shafts only with the full post chain (high).
      particles.setBudget(next.particleBudget, next.weatherEffects, next.postProcessing === 'full');
      if (shadowsChanged || poolBefore !== nightLights.group.children.length) {
        markMaterialsForUpdate(scene);
      }
      firstFrame = true;
    },
    setBiomeSampler(sampler) {
      biomeAt = sampler;
      sinceMoodS = Infinity;
    },
    setFireflyMask(mask) {
      particles.setFireflyMask(mask);
    },
    setTimeOverride(timeOfDay) {
      timeOverride = timeOfDay === null ? null : timeOfDay - Math.floor(timeOfDay);
    },
    setWeatherOverride(kind) {
      weatherOverride = kind;
      firstFrame = true;
    },
    setAnimationTime(seconds) {
      frozenTime = seconds;
    },
    setAir(next, now = false, owner = 'events') {
      airsOf.set(owner, next);
      airs = [...airsOf.values()].flat();
      airNow = now;
      const calm = airs.filter(({ look: kind }) => kind === 'calm');
      if (calm.length > 0) quietPlaces = calm.flatMap(({ places }) => places);
    },
    setPixelScale(scale) {
      pixelScale = scale;
      particles.setPixelScale(scale);
      nightLights.setPixelScale(scale);
    },
    playAwakening(x, y, z, holdAtS) {
      awakening.play(x, y, z, holdAtS);
    },
    state() {
      return current;
    },
    dispose() {
      quietenLights([], 1);
      sky.dispose();
      particles.dispose();
      nightLights.dispose();
      awakening.dispose();
      hemi.removeFromParent();
      ambient?.removeFromParent();
      sun.removeFromParent();
      sun.target.removeFromParent();
      moon.removeFromParent();
      moon.target.removeFromParent();
      registry.delete(scene);
    },
  };
  return atmosphere;
}

export const createAtmosphere: CreateAtmosphere = (scene, environment, visuals) => {
  const source = visuals === undefined ? (renderCatalog()?.visuals.atmosphere ?? null) : visuals;
  const atmosphere = source
    ? createDynamicAtmosphere(scene, environment, source)
    : createBaselineAtmosphere(scene, environment);
  registry.set(scene, atmosphere);
  return atmosphere;
};
