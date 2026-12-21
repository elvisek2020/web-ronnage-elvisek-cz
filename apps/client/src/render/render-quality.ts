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
}

/** The renderer as it was before M4.4 (= preset `high`). */
export const DEFAULT_RENDER_QUALITY: RenderQuality = {
  pixelRatioCap: 2,
  antialias: true,
  shadows: true,
  shadowMapSize: 2048,
  fogNear: 55,
  fogFar: 150,
  viewDistance: 320,
};
