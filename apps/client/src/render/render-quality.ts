/**
 * What the renderer needs from the graphics quality preset (M4.4 §4.3). Final contract: W2 maps
 * presets to values (`settings/quality.ts`) and applies them (`renderer.ts`, `world-scene.ts`,
 * `world-view.ts`).
 */
export interface RenderQuality {
  /** `renderer.setPixelRatio(min(devicePixelRatio, pixelRatioCap))`. Runtime. */
  pixelRatioCap: number;
  /** WebGL context attribute: takes effect only when the renderer is created (next page load). */
  antialias: boolean;
  /** `renderer.shadowMap.enabled` + the sun's `castShadow`. Runtime. */
  shadows: boolean;
  /** Sun shadow map size (square). Runtime (the old map is disposed). */
  shadowMapSize: 512 | 1024 | 2048;
  /** Scene fog start and end (m). Runtime. */
  fogNear: number;
  fogFar: number;
  /** Camera far plane (m); must be ≥ fogFar. Runtime. */
  viewDistance: number;
  // --- M4.3 (docs/milestones/M4.3.md §7.6); `low` keeps the look before M4.3 -------------------
  /**
   * Rigged GLB characters and creatures with animations; false = the procedural figures (tinted
   * with the appearance colours). Runtime: figures are rebuilt.
   */
  models: boolean;
  /** Terrain material: `flat` = vertex colours (before M4.3), `textured` = per ground type. Runtime. */
  terrain: 'flat' | 'textured';
  /** GLB vegetation, rocks and town models; false = procedural props. Runtime: props rebuilt. */
  propModels: boolean;
  /** Scrolling water texture (false = static surface). Runtime. */
  waterAnimated: boolean;
  /** Largest texture edge in pixels (downscaled on load). Applies to newly loaded textures. */
  textureMaxPx: 256 | 512 | 1024;
  /** At most this many figures animate every frame (nearest first); the rest at a reduced rate. */
  maxAnimatedFigures: number;
  /** Figures farther than this from the camera target animate at a reduced rate (m). */
  animationLodDistanceM: number;
  /** Share of instanced vegetation/rocks drawn (0–1, deterministic thinning). Runtime. */
  vegetationDensity: number;
  // --- M4.3.1 (docs/milestones/M4.3.1.md §4.6); colours and lights come from environment.yaml -----
  /** Gradient sky dome with a sun glow; false = flat horizon colour as background. Runtime. */
  skyDome: boolean;
  /**
   * Shadow edge softness; only with `shadows`. The map type always stays `PCFShadowMap` (three
   * r187 removed `PCFSoftShadowMap`): `soft` = PCF radius from `environment.lighting.shadow.radius`,
   * `hard` = a 1-texel radius. Runtime.
   */
  shadowSoftness: 'hard' | 'soft';
  /** Two-scale terrain sampling, noisy ground borders, smooth normals (environment `terrain_detail`). Runtime. */
  terrainDetail: boolean;
  /** Shader water with ripples, depth tint and shore foam (environment `water_detail`). Runtime. */
  waterDetail: boolean;
  /** Share of the environment `ground_cover` instances drawn (0 = none, nothing fetched). Runtime. */
  groundCoverDensity: number;
  /** Ground cover is drawn up to this distance from the camera focus (m). Runtime. */
  groundCoverDistanceM: number;
  /** Trees farther than this from the camera draw their `far_variants` (m; 0 = never). Runtime. */
  treeLodDistanceM: number;
  /**
   * House roofs that hide the own character fade out. Needs `propModels` (only the GLB house look
   * has per-house roof meshes; the merged procedural houses never fade). Runtime.
   */
  roofFade: boolean;
}

/** Preset `high` (before M4.4: the only renderer; M4.3 adds models and textures). */
export const DEFAULT_RENDER_QUALITY: RenderQuality = {
  pixelRatioCap: 2,
  antialias: true,
  shadows: true,
  shadowMapSize: 2048,
  fogNear: 55,
  fogFar: 150,
  viewDistance: 320,
  models: true,
  terrain: 'textured',
  propModels: true,
  waterAnimated: true,
  textureMaxPx: 1024,
  maxAnimatedFigures: 48,
  animationLodDistanceM: 45,
  vegetationDensity: 1,
  skyDome: true,
  shadowSoftness: 'soft',
  terrainDetail: true,
  waterDetail: true,
  groundCoverDensity: 1,
  groundCoverDistanceM: 45,
  treeLodDistanceM: 60,
  roofFade: true,
};
