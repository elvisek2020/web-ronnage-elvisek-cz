import {
  PCFShadowMap,
  PerspectiveCamera,
  Timer,
  WebGLRenderer,
  type Scene,
  type WebGLInfo,
} from 'three';
import { CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';
import type { CameraRig } from './camera-rig';
import { applyColorPipeline, defaultEnvironment } from './lighting';
import { DEFAULT_RENDER_QUALITY, type RenderQuality } from './render-quality';

export interface RenderView {
  /** The camera the scene is drawn with (positioned by the rig every frame). */
  readonly camera: PerspectiveCamera;
  /** Draw statistics of the last frame (M4.3 debug stats, `?debug=render`). */
  readonly info: WebGLInfo;
  /**
   * Applies a quality profile (M4.4 §4.3): pixel ratio, shadows, camera far plane at once;
   * `antialias` only when the renderer is created (next page load).
   */
  setQuality(quality: RenderQuality): void;
  /**
   * Stops (true) or resumes (false) drawing frames, e.g. while an opaque screen covers the world
   * (M4.4 §3.6). Resuming resets the frame timer, so the first frame does not jump.
   */
  setPaused(paused: boolean): void;
  dispose(): void;
}

/** Longest frame step fed to animations (a background tab resumes without a huge jump). */
const MAX_FRAME_S = 0.25;

/** Upper limit of anisotropic filtering for world textures (M4.3.1 §4.3). */
const MAX_TEXTURE_ANISOTROPY = 8;
let anisotropy = 1;

/**
 * M4.3.1 contract (W2 owns, W3/W4 read): anisotropic filtering level to set on tiled world
 * textures (terrain, paving, masonry) – the GPU's maximum capped at 8, 1 before a renderer exists
 * (tests). Set `texture.anisotropy = textureAnisotropy()` on the textures you own (clones).
 */
export function textureAnisotropy(): number {
  return anisotropy;
}

/** Field-by-field equality of two quality profiles (re-applying an equal one is skipped). */
export function sameRenderQuality(a: RenderQuality, b: RenderQuality): boolean {
  return (Object.keys(a) as Array<keyof RenderQuality>).every((key) => a[key] === b[key]);
}

/**
 * Runs after the WebGL render and before the CSS2D label layer is positioned, with the frame's
 * camera (matrices current) and the label layer's CSS size: nameplate declutter.
 */
export type LabelHook = (camera: PerspectiveCamera, width: number, height: number) => void;

/**
 * Mounts a classic WebGL renderer plus a CSS2D label layer (nameplates) into `container` and
 * renders `scene` through the rig every frame. `onFrame(dtS)` runs before each render,
 * `onLabels` between the WebGL render and the label layer.
 * `quality` (M4.4) sets the initial profile, including the antialias context attribute.
 * Throws when WebGL is unavailable.
 */
export function startRenderer(
  container: HTMLElement,
  scene: Scene,
  rig: CameraRig,
  onFrame?: (dtS: number) => void,
  quality: RenderQuality = DEFAULT_RENDER_QUALITY,
  onLabels?: LabelHook,
): RenderView {
  const renderer = new WebGLRenderer({
    antialias: quality.antialias,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, quality.pixelRatioCap));
  anisotropy = Math.max(
    1,
    Math.min(MAX_TEXTURE_ANISOTROPY, renderer.capabilities.getMaxAnisotropy()),
  );
  // M4.3.1: sRGB output with the environment's tone mapping and exposure (before the first frame).
  applyColorPipeline(renderer, defaultEnvironment());
  renderer.shadowMap.enabled = quality.shadows;
  // three r187 removed PCFSoftShadowMap: soft shadows are PCF with a wider radius
  // (`shadowSoftness` → `DirectionalLight.shadow.radius`, set by the world scene).
  renderer.shadowMap.type = PCFShadowMap;
  container.append(renderer.domElement);

  const labels = new CSS2DRenderer();
  labels.domElement.className = 'labels';
  container.append(labels.domElement);

  const camera = new PerspectiveCamera(45, 1, 0.5, quality.viewDistance);
  let labelWidth = 0;
  let labelHeight = 0;
  const resize = () => {
    const { clientWidth: width, clientHeight: height } = container;
    if (width === 0 || height === 0) return;
    renderer.setSize(width, height);
    labels.setSize(width, height);
    labelWidth = width;
    labelHeight = height;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(container);
  resize();

  const timer = new Timer();
  timer.connect(document);
  let current = quality;
  const loop = (timestamp: number) => {
    timer.update(timestamp);
    onFrame?.(Math.min(timer.getDelta(), MAX_FRAME_S));
    rig.apply(camera);
    renderer.render(scene, camera);
    onLabels?.(camera, labelWidth, labelHeight);
    labels.render(scene, camera);
  };
  renderer.setAnimationLoop(loop);
  let paused = false;

  return {
    camera,
    info: renderer.info,
    setQuality(next) {
      // Every settings change (e.g. a volume slider) re-applies the profile: resizing the
      // drawing buffer clears the canvas, so an unchanged profile must be a no-op.
      if (sameRenderQuality(current, next)) return;
      current = next;
      // setPixelRatio resizes the drawing buffer; resize() keeps CSS size and labels in step.
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, next.pixelRatioCap));
      resize();
      // Materials recompile for the new shadow state via WorldScene.setQuality (needsUpdate).
      renderer.shadowMap.enabled = next.shadows;
      camera.far = next.viewDistance;
      camera.updateProjectionMatrix();
    },
    setPaused(next) {
      if (next === paused) return;
      paused = next;
      if (paused) {
        renderer.setAnimationLoop(null);
      } else {
        timer.reset();
        renderer.setAnimationLoop(loop);
      }
    },
    dispose() {
      renderer.setAnimationLoop(null);
      timer.dispose();
      observer.disconnect();
      renderer.dispose();
      renderer.domElement.remove();
      labels.domElement.remove();
    },
  };
}
