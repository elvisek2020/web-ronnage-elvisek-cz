import {
  Fog,
  PCFShadowMap,
  PerspectiveCamera,
  Timer,
  WebGLRenderer,
  type Object3D,
  type Scene,
  type Vector3,
  type WebGLInfo,
} from 'three';
import { atmosphereOf, createPostPipeline, type PostMode } from './atmosphere';
import { DYNAMIC_RESOLUTION_MIN_SCALE, DynamicResolution, paceOf } from './dynamic-resolution';
import { flatFromFirstCorner } from './flat-shading';
import { watchContext } from './lost-context';
import { worldCover } from './world-cover';
import { OCCLUDED_FPS, worldOccluded } from './world-occlusion';
import { isTouchMode } from '../input/touch-mode';
import type { CameraRig } from './camera-rig';
import { LabelLayer } from './label-layer';
import { applyColorPipeline, defaultEnvironment } from './lighting';
import { frameCap, framesEased, isFrameDue, setFrameCap } from '../util/frame-pace';
import { drawPatiently } from './patient-shaders';
import { skipHiddenMatrices } from './scene-matrices';
import { SlowPicture } from './slow-picture';
import { smoothingFactor } from './smoothing';
import { drawCovered } from './warm-draw';
import { prepareTextures } from './warm-textures';
import { DEFAULT_RENDER_QUALITY, usesCanvasAntialias, type RenderQuality } from './render-quality';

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
  /** M6.2: the post chain running now (`none` = direct render). */
  readonly postMode: PostMode;
  /**
   * M6.2 round 1: drawing-buffer scale of the dynamic resolution (1 = the preset's pixel ratio;
   * it only drops on presets with post-processing).
   */
  readonly resolutionScale: number;
  /** M6.7: at the lowest scale for a while and still slow (`DynamicResolution.strained`). */
  readonly strained: boolean;
  /** Pictures a second of a computer that is too slow for this quality, null = it is not (`SlowPicture.rate`). Never with fingers. */
  readonly slowRate: number | null;
  /** M6.7: how many times the browser took the WebGL context away in this visit of the page. */
  readonly picturesLost: number;
  /**
   * M6.7: `true` when the browser takes the WebGL context, `false` once the picture is there again
   * (`ui/touch/lost-picture.ts` draws the veil). One listener for the life of the page.
   */
  onPictureLost(listener: (lost: boolean) => void): void;
  /**
   * M4.14: moves the picture `x` CSS px to the left and `y` px up (eased; `now` = at once), so the own
   * character does not stand behind a HUD window. The projection itself shifts, so picking and labels
   * agree.
   */
  setViewShift(shift: { readonly x: number; readonly y: number }, now?: boolean): void;
  /**
   * M6: where a world point would be on the page (CSS px) without the running `setViewShift`; null
   * behind the camera.
   */
  unshifted(point: Vector3): { x: number; y: number } | null;
  /**
   * M4.15: compiles the shaders of everything in the scene without blocking the page (the variants
   * the post chain of this preset draws with). Resolves when they are ready or after
   * `COMPILE_MAX_MS`; the frames drawn afterwards compile what is left.
   */
  compile(): Promise<void>;
  /**
   * Gets something ready that will be drawn soon (`expected-bodies.ts`): its programs in the background, then its textures, one a frame.
   * It has to hang in the scene.
   */
  prepare(thing: Object3D): Promise<void>;
  /**
   * M4.16: called after every frame with its time and the time spent in the frame callback (ms); null
   * (default) = nobody is told („Monitor výkonu“); the time is taken anyway, for `SlowPicture`.
   */
  setFrameMeter(meter: ((nowMs: number, scriptMs: number) => void) | null): void;
  /** M4.16: the last drawn frame, all its passes together, and the drawing buffer (px). */
  renderStats(): {
    drawCalls: number;
    triangles: number;
    textures: number;
    width: number;
    height: number;
    maxFps: number | null;
    easedFps: number | null;
  };
  /** Turns the dynamic resolution on (default) or off (off = back to full resolution). */
  setDynamicResolution(enabled: boolean): void;
  dispose(): void;
}

/** What the renderer needs from a camera rig (M6.2: photo mode passes its own free rig). */
export type RenderRig = Pick<CameraRig, 'apply'> & { advance?(dtS: number): void };

/** Longest frame step fed to animations (a background tab resumes without a huge jump). */
const MAX_FRAME_S = 0.25;
/** M4.15: longest wait for the shaders before the loading screen goes on (ms). */
const COMPILE_MAX_MS = 4000;
/** M4.14: how fast (1/s) the picture moves aside for a HUD window. */
const VIEW_SHIFT_RATE = 8;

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

let active: WebGLRenderer | null = null;
/**
 * M6.2 round 4: the running world renderer (null before `startRenderer` and in tests). Used to
 * bake GPU-side resources once (tree impostor atlases), never inside a frame.
 */
export function activeRenderer(): WebGLRenderer | null {
  return active;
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
 * Mounts a classic WebGL renderer plus the label layer (`label-layer.ts`, nameplates) into `container` and
 * renders `scene` through the rig every frame. `onFrame(dtS)` runs before each render,
 * `onLabels` between the WebGL render and the label layer.
 * `quality` (M4.4) sets the initial profile, including the antialias context attribute.
 * Throws when WebGL is unavailable.
 */
export function startRenderer(
  container: HTMLElement,
  scene: Scene,
  rig: RenderRig,
  onFrame?: (dtS: number) => void,
  quality: RenderQuality = DEFAULT_RENDER_QUALITY,
  onLabels?: LabelHook,
  /** False = a picture is complete or not at all (photo mode): the page waits for every shader. */
  patient = true,
): RenderView {
  // M6.2 round 1: MSAA on the canvas only without post-processing. With the composer the scene
  // renders into its own targets (FXAA/SMAA smooth the edges), so canvas MSAA would be wasted.
  const renderer = new WebGLRenderer({
    antialias: usesCanvasAntialias(quality),
    powerPreference: 'high-performance',
  });
  active = renderer;
  flatFromFirstCorner(renderer.getContext());
  const dynamic = new DynamicResolution();
  const slow = new SlowPicture();
  /** How long the page was busy with the picture before this one (s). */
  let workS = 0;
  /** What was measured so far says nothing about the pictures from now on. */
  const measureAnew = () => {
    dynamic.reset();
    slow.reset();
  };
  /** Density of the screen the picture was made for. */
  let deviceRatio = 0;
  const fitScreen = (q: RenderQuality) => {
    deviceRatio = window.devicePixelRatio;
    dynamic.fit(q.pixelRatioCap, deviceRatio, q.maxFps); // M6.7
  };
  fitScreen(quality);
  setFrameCap(quality.maxFps);
  let dynamicEnabled = true;
  const pixelRatioOf = (q: RenderQuality) =>
    Math.min(window.devicePixelRatio, q.pixelRatioCap) * (dynamicEnabled ? dynamic.scale : 1);
  renderer.setPixelRatio(pixelRatioOf(quality));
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
  // M6.2: the composer renders several passes per frame; stats are reset once per frame.
  renderer.info.autoReset = false;
  const shaders = patient ? drawPatiently(renderer, scene, () => worldCover() === 'none') : null;
  container.append(renderer.domElement);

  const labels = new LabelLayer();
  labels.domElement.className = 'labels';
  container.append(labels.domElement);

  const camera = new PerspectiveCamera(45, 1, 0.5, quality.viewDistance);
  // M6.2 (ADR 0041): post-processing chain per quality; only with the day-cycle atmosphere.
  skipHiddenMatrices(scene);
  const post = createPostPipeline(renderer, scene, camera);
  const postModeOf = (q: RenderQuality): PostMode =>
    atmosphereOf(scene)?.dynamic ? q.postProcessing : 'none';
  let labelWidth = 0;
  let labelHeight = 0;
  const viewShift = { x: 0, y: 0 };
  const viewShiftTarget = { x: 0, y: 0 };
  const viewShiftDue = () => viewShift.x !== viewShiftTarget.x || viewShift.y !== viewShiftTarget.y;
  /** Writes the shift into the camera (also after a resize) and updates its projection. */
  const applyViewShift = () => {
    const { x, y } = viewShift;
    if ((x !== 0 || y !== 0) && labelWidth > 0) {
      camera.setViewOffset(labelWidth, labelHeight, x, y, labelWidth, labelHeight);
    } else {
      camera.clearViewOffset();
    }
  };
  const resize = () => {
    const { clientWidth: width, clientHeight: height } = container;
    if (width === 0 || height === 0) return;
    renderer.setSize(width, height);
    post.setSize(width, height, renderer.getPixelRatio());
    labels.setSize(width, height);
    labelWidth = width;
    labelHeight = height;
    camera.aspect = width / height;
    applyViewShift();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(container);
  resize();

  const timer = new Timer();
  timer.connect(document);
  let current = quality;
  post.setMode(postModeOf(quality));
  let occludedS = 0;
  let covered = false;
  const applyPixelRatio = () => {
    renderer.setPixelRatio(pixelRatioOf(current));
    resize();
  };
  // M6.7
  let paused = false;
  const context = watchContext(
    renderer.domElement,
    () => {
      flatFromFirstCorner(renderer.getContext());
      shaders?.drawWhole();
      measureAnew();
      applyPixelRatio();
    },
    () => paused || worldCover() === 'build',
  );
  const drawFrame = (timestamp: number) => {
    timer.update(timestamp);
    const rawDtS = timer.getDelta();
    const dtS = Math.min(rawDtS, MAX_FRAME_S);
    if (context.lost) {
      // The world goes on, there is only nothing to draw it with.
      onFrame?.(dtS);
      return;
    }
    // Another monitor, or a zoomed page: no `ResizeObserver` tells of the density alone.
    if (window.devicePixelRatio !== deviceRatio) {
      fitScreen(current);
      measureAnew();
      applyPixelRatio();
    }
    // Behind an opaque overlay (the atlas) the world keeps updating but draws at OCCLUDED_FPS.
    const occluded = worldOccluded();
    if (occluded) {
      occludedS += rawDtS;
      if (occludedS < 1 / OCCLUDED_FPS) {
        onFrame?.(dtS);
        return;
      }
      occludedS = 0;
    } else if (worldCover() !== 'none') {
      // M4.15: building frames say nothing about the frame rate of the game.
      covered = true;
    } else if (covered) {
      covered = false;
      measureAnew();
    } else if (framesEased()) {
      // Fewer pictures on purpose are no slow ones.
      dynamic.hold();
      slow.hold();
    } else if (dynamicEnabled && post.mode !== 'none') {
      // Dynamic resolution only where a post chain runs (medium/high in the world).
      const smallest = dynamic.scale <= DYNAMIC_RESOLUTION_MIN_SCALE;
      if (!isTouchMode()) slow.push(rawDtS, workS, smallest, paceOf(current.maxFps));
      if (dynamic.push(rawDtS) !== null) applyPixelRatio();
    }
    renderer.info.reset();
    if (viewShiftDue()) {
      const step = smoothingFactor(dtS, VIEW_SHIFT_RATE);
      for (const axis of ['x', 'y'] as const) {
        const rest = viewShiftTarget[axis] - viewShift[axis];
        viewShift[axis] =
          Math.abs(rest) < 0.5 ? viewShiftTarget[axis] : viewShift[axis] + rest * step;
      }
      applyViewShift();
    }
    onFrame?.(dtS);
    rig.advance?.(dtS);
    rig.apply(camera);
    // M4.15: nobody sees the canvas and the scene is still being built (`onFrame` may have started it).
    if (worldCover() === 'build') return;
    const atmosphere = atmosphereOf(scene);
    if (atmosphere) {
      // M6.2: exposure of the day cycle; sprite scale = drawing buffer px per metre at 1 m.
      renderer.toneMappingExposure = atmosphere.state().exposure;
      // M6.3: in the clear air of the coast the linear fog of `low` ends beyond the preset's far plane.
      if (scene.fog instanceof Fog) {
        const far = Math.max(current.viewDistance, Math.ceil(scene.fog.far / 20) * 20);
        if (camera.far !== far) {
          camera.far = far;
          camera.updateProjectionMatrix();
        }
      }
      const bufferHeight = labelHeight * renderer.getPixelRatio();
      atmosphere.setPixelScale(bufferHeight / (2 * Math.tan((camera.fov * Math.PI) / 360)));
      if (post.mode !== 'none') post.setLook(atmosphere.post, dtS);
    }
    // All its shaders are made side by side; asked for one after another they would take twice as long.
    if (shaders?.whole) void compile(scene);
    if (worldCover() === 'draw') drawCovered(scene, () => post.render(dtS));
    else post.render(dtS);
    onLabels?.(camera, labelWidth, labelHeight);
    labels.render(scene, camera);
    shaders?.frameDrawn();
    context.drawn();
  };
  /** The variants the post chain of this preset draws with. */
  const compile = (thing: Object3D): Promise<Object3D> => {
    const previous = renderer.getRenderTarget();
    renderer.setRenderTarget(post.sceneTarget());
    const compiled = renderer.compileAsync(thing, camera, scene);
    renderer.setRenderTarget(previous);
    return compiled;
  };
  let frameMeter: Parameters<RenderView['setFrameMeter']>[0] = null;
  const loop = (timestamp: number) => {
    // Behind the loading screen the scene is built piece by piece, one a call: no waiting there.
    if (!isFrameDue(timestamp) && worldCover() === 'none') return;
    const startMs = performance.now();
    drawFrame(timestamp);
    const workMs = performance.now() - startMs;
    workS = workMs / 1000;
    frameMeter?.(timestamp, workMs);
  };
  renderer.setAnimationLoop(loop);

  return {
    camera,
    info: renderer.info,
    setQuality(next) {
      // Every settings change (e.g. a volume slider) re-applies the profile: resizing the
      // drawing buffer clears the canvas, so an unchanged profile must be a no-op.
      if (sameRenderQuality(current, next)) return;
      current = next;
      shaders?.drawWhole();
      fitScreen(next);
      setFrameCap(next.maxFps);
      measureAnew();
      // setPixelRatio resizes the drawing buffer; resize() keeps CSS size and labels in step.
      renderer.setPixelRatio(pixelRatioOf(next));
      resize();
      // Materials recompile for the new shadow state via WorldScene.setQuality (needsUpdate).
      renderer.shadowMap.enabled = next.shadows;
      camera.far = next.viewDistance;
      camera.updateProjectionMatrix();
      post.setMode(postModeOf(next));
      post.setSize(labelWidth, labelHeight, renderer.getPixelRatio());
    },
    setPaused(next) {
      if (next === paused) return;
      paused = next;
      if (paused) {
        renderer.setAnimationLoop(null);
      } else {
        timer.reset();
        measureAnew();
        applyPixelRatio();
        renderer.setAnimationLoop(loop);
      }
    },
    get postMode() {
      return post.mode;
    },
    get strained() {
      return dynamic.strained;
    },
    get slowRate() {
      return isTouchMode() ? null : slow.rate;
    },
    get picturesLost() {
      return context.count;
    },
    onPictureLost: (listener) => context.listen(listener),
    get resolutionScale() {
      return dynamicEnabled ? dynamic.scale : 1;
    },
    setViewShift({ x, y }, now = false) {
      viewShiftTarget.x = Number.isFinite(x) ? x : 0;
      viewShiftTarget.y = Number.isFinite(y) ? y : 0;
      if (!now || !viewShiftDue()) return;
      Object.assign(viewShift, viewShiftTarget);
      applyViewShift();
    },
    unshifted(point) {
      point.project(camera);
      if (!(point.z <= 1) || labelWidth === 0) return null;
      return {
        x: (point.x * 0.5 + 0.5) * labelWidth + viewShift.x,
        y: (-point.y * 0.5 + 0.5) * labelHeight + viewShift.y,
      };
    },
    async prepare(thing) {
      await compile(thing);
      await prepareTextures(thing, (texture) => renderer.initTexture(texture));
    },
    async compile() {
      const compiled = compile(scene);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const limit = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, COMPILE_MAX_MS);
      });
      await Promise.race([compiled.then(() => undefined), limit]);
      clearTimeout(timer);
    },
    setFrameMeter(meter) {
      frameMeter = meter;
    },
    renderStats() {
      const { render, memory } = renderer.info;
      const { width, height } = renderer.domElement;
      const { calls: drawCalls, triangles } = render;
      const { maxFps } = current;
      const { textures } = memory;
      const easedFps = framesEased() ? frameCap() : null;
      return { drawCalls, triangles, textures, width, height, maxFps, easedFps };
    },
    setDynamicResolution(enabled) {
      if (enabled === dynamicEnabled) return;
      dynamicEnabled = enabled;
      measureAnew();
      applyPixelRatio();
    },
    dispose() {
      renderer.setAnimationLoop(null);
      post.dispose();
      timer.dispose();
      observer.disconnect();
      context.dispose();
      if (active === renderer) active = null;
      renderer.dispose();
      renderer.domElement.remove();
      labels.domElement.remove();
    },
  };
}
