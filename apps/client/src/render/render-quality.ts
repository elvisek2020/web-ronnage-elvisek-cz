/**
 * What the renderer needs from the graphics quality preset (M4.4 §4.3). Final contract: W2 maps
 * presets to values (`settings/quality.ts`) and applies them (`renderer.ts`, `world-scene.ts`,
 * `world-view.ts`).
 */
export interface RenderQuality {
  /** `renderer.setPixelRatio(min(devicePixelRatio, pixelRatioCap))`. Runtime. */
  pixelRatioCap: number;
  /**
   * Edge smoothing wanted. Only without `postProcessing` is it the WebGL context attribute (next
   * page load, `usesCanvasAntialias`); with it FXAA/SMAA smooth the edges and switch at runtime.
   */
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
  // --- M4.10 (docs/milestones/M4.10.md §8.2): ground drop markers -------------------------------
  /** Rarity-coloured light beam above every ground drop (`low`: none, only the ground ring). Runtime. */
  lootBeams: boolean;
  /** Drop markers bob and turn slowly; false = static markers. Runtime. */
  lootMotion: boolean;
  // --- M6.2 (docs/milestones/M6.2.md §10.9, §11.9); designer values, W3/W4 tune them -------------
  /** Detailed 64 m terrain tiles are built up to this distance from the camera focus (m). W3. */
  terrainDetailM: number;
  /** Scatter / prop sectors (128 m) are drawn up to this distance (m); farther = crown shells. W3. */
  propViewM: number;
  /** Landmarks (giant fir, Black Watch, waterfalls, arch, waystone beams) stay visible to (m). W3. */
  landmarkViewM: number;
  /** Vertex-shader wind on trees and grass. W3. */
  vegetationWind: boolean;
  /** `linear` = three's Fog (fogNear/fogFar), `height` = exponential height fog (atmosphere.yaml). W4. */
  fogMode: 'linear' | 'height';
  /** Moving cloud shadows on terrain and water. W4 (uniforms), W3 (terrain/water shaders read them). */
  cloudShadows: boolean;
  /** Post-processing chain: none; `fxaa` = FXAA + colour grade + vignette; `full` = bloom + grade + vignette + FXAA (round 1: SMAA dropped). W4. */
  postProcessing: 'none' | 'fxaa' | 'full';
  /** Most ambient/weather particles alive at once (0 = none). W4. */
  particleBudget: number;
  /** Rain drops, splash rings, ash storms; false = weather only tints sky and fog. W4. */
  weatherEffects: boolean;
  /** Real point lights in the night-light pool (0 = emissive glow only). W4. */
  nightLightPool: number;
  /** Pictures a second at most (`util/frame-pace.ts`), null = as many as the screen shows. Runtime. */
  maxFps: number | null;
  /** After so long (s) without anything going on only `calmFps` pictures a second are drawn (`features/calm`). Runtime. */
  calmAfterS: number;
  calmFps: number;
  /** So many under the game menu, a panel or a large window, except in a fight. Runtime. */
  coveredFps: number;
}

/** Preset `high` (before M4.4: the only renderer; M4.3 adds models and textures). */
export const DEFAULT_RENDER_QUALITY: RenderQuality = {
  // M6.2 round 2: 1.5 (was 2): the 1 km world is fill-rate bound on high-DPI screens.
  pixelRatioCap: 1.5,
  antialias: true,
  shadows: true,
  shadowMapSize: 2048,
  // M6.2: height fog visibility 700 m, far plane 1500 m (vistas over the 1 km world).
  fogNear: 80,
  fogFar: 700,
  viewDistance: 1500,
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
  // Round 3: 38 (was 45): ground cover dominated the triangle count of the high views.
  // 30 December 2026: 46 and 48, paid by the cheaper ground, water and leaves.
  groundCoverDistanceM: 46,
  // Round 2: 45 (was 60). Round 3: 38: the near set is centred on the character and every tree
  // kind has a lobed GLB far variant, so 38 m keeps the foreground full GLB within ~1M triangles.
  treeLodDistanceM: 48,
  roofFade: true,
  lootBeams: true,
  lootMotion: true,
  terrainDetailM: 350,
  propViewM: 420,
  landmarkViewM: 1200,
  vegetationWind: true,
  fogMode: 'height',
  cloudShadows: true,
  postProcessing: 'full',
  particleBudget: 4000,
  weatherEffects: true,
  nightLightPool: 8,
  maxFps: null,
  calmAfterS: 3,
  calmFps: 30,
  coveredFps: 30,
};

/** Whether the renderer asks WebGL for canvas antialiasing: a context attribute, set once a page. */
export function usesCanvasAntialias(
  quality: Pick<RenderQuality, 'antialias' | 'postProcessing'>,
): boolean {
  return quality.antialias && quality.postProcessing === 'none';
}
