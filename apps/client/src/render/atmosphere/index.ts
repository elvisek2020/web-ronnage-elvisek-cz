/** M6.2 atmosphere (ADR 0041): public surface for world-scene.ts, renderer.ts and photo mode. */
export { atmosphereOf, createAtmosphere, REFERENCE_FOG_FAR_M } from './atmosphere';
export { timeOfDayAt, weatherAt, dayPhaseOf, type DayPhase } from './world-time';
export type { Air } from './air';
export { biomeSamplerOf, type BiomeSampler } from './moods';
export { registerCarriedLight, registerNightLight } from './night-lights';
export { CLOUD_LAYER_HEIGHT_M, CLOUD_SHADOW_GLSL, cloudShadowPerVertex } from './height-fog';
export { createPostPipeline, type PostLook, type PostMode, type PostPipeline } from './post';
export type {
  Atmosphere,
  AtmosphereState,
  AtmosphereUniforms,
  CreateAtmosphere,
  SharedUniform,
} from './types';
