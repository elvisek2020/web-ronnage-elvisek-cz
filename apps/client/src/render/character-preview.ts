/**
 * Live 3D preview of a character in the lobby (M4.4 §3.4): its own small WebGLRenderer and
 * transparent canvas inside `container`, a lit pedestal with a soft glow, the character model
 * slowly turning (or dragged by the player). The loop runs only while the canvas is attached, on
 * screen and the tab is visible; with prefers-reduced-motion there is no auto-rotation or bob and
 * frames are drawn on demand only. `dispose()` frees the renderer, its WebGL context, the
 * observers and listeners (the lobby calls it when the screen is left).
 *
 * The pure helpers (`autoRotationStep`, `dragAngle`, …) carry the logic and are unit-tested; the
 * WebGL/DOM glue stays thin (Vitest runs in node without WebGL).
 */
import {
  AdditiveBlending,
  CircleGeometry,
  CylinderGeometry,
  DataTexture,
  DirectionalLight,
  Group,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  PerspectiveCamera,
  RingGeometry,
  Scene,
  WebGLRenderer,
} from 'three';
import {
  buildCharacterModel,
  CHARACTER_MODEL_HEIGHT,
  type CharacterModel,
} from './character-model';

export interface CharacterPreviewOptions {
  /** Element the canvas is appended to (sized by CSS; the preview follows its size). */
  container: HTMLElement;
  /** Accessible label of the canvas (`ui.lobby.preview_label`, already translated). */
  label: string;
  /** Pixel ratio cap from the graphics quality (`RenderQuality.pixelRatioCap`). */
  pixelRatioCap?: number;
}

export interface CharacterPreviewSubject {
  /** Class colour `#rrggbb` (from `/api/meta` classes). */
  color: string;
  /** Class id (M4.3 picks the model by class; M4.4 only tints). */
  classId: string;
}

export interface CharacterPreview {
  /** Shows a character (null = empty pedestal). */
  show(subject: CharacterPreviewSubject | null): void;
  /** Updates the accessible label (selected character changed). */
  setLabel(label: string): void;
  /** Frees the renderer, canvas, observers and listeners. Idempotent. */
  dispose(): void;
}

// --- tuning (presentation only, not game content) ---------------------------------------------

/** Auto-rotation speed (rad/s). */
export const PREVIEW_AUTO_ROTATE_RAD_S = 0.35;
/** Auto-rotation resumes this long after the player let go of a drag (s). */
export const PREVIEW_AUTO_ROTATE_RESUME_S = 2.5;
/** Longest frame step (s): a stalled tab must not make the figure jump. */
export const PREVIEW_MAX_FRAME_S = 0.1;
/** Initial yaw: the figure turned a little towards the left – a 3/4 view. */
export const PREVIEW_INITIAL_YAW = -0.6;
/** Default pixel ratio cap when the caller passes none (= the "high" preset). */
export const PREVIEW_DEFAULT_PIXEL_RATIO_CAP = 2;
/** Vertical field of view of the preview camera (degrees). */
export const PREVIEW_FOV_DEG = 30;
/** Dragging across this many CSS pixels turns the figure once (container narrower → clamped). */
const MIN_DRAG_WIDTH_PX = 240;

/** The figure stands on the ground plane (no pedestal disc in the scene, see below). */
const PEDESTAL_HEIGHT = 0;
const PEDESTAL_RADIUS = 0.95;
const GLOW_RING_INNER = 1.0;
const GLOW_RING_OUTER = 1.16;
const HALO_RADIUS = 1.9;
const ACCENT = 0xd9b45a;
/**
 * Area the camera keeps in view: figure on the pedestal plus a margin (m). The margin also covers
 * the front of the glow ring, which perspective pushes below the pedestal (browser check: with a
 * 0.4 m margin the ring was cut by the canvas edge).
 */
const FRAME_HEIGHT = PEDESTAL_HEIGHT + CHARACTER_MODEL_HEIGHT * 2.2;
const FRAME_WIDTH = 2 * GLOW_RING_OUTER + 1.0;
/** Camera looks slightly down at the figure (rad). */
const CAMERA_ELEVATION = 0.12;
/**
 * Aim above the figure so it stands in the lower part of the canvas: on the lobby key art that is
 * the painted rune platform (browser check at 1440×810: feet at ~88 % of the canvas height).
 */
const TARGET_Y = PEDESTAL_HEIGHT + CHARACTER_MODEL_HEIGHT * 0.85;

// --- pure helpers (tested) ---------------------------------------------------------------------

/** Wraps an angle to [-π, π). */
export function wrapAngle(angle: number): number {
  if (!Number.isFinite(angle)) return 0;
  const turn = 2 * Math.PI;
  const wrapped = (((angle + Math.PI) % turn) + turn) % turn;
  return wrapped - Math.PI;
}

export interface AutoRotateState {
  reducedMotion: boolean;
  dragging: boolean;
  /** Seconds since the last drag ended (Infinity when never dragged). */
  sinceDragS: number;
}

/** Whether the figure turns by itself: never with reduced motion, not while/just after dragging. */
export function shouldAutoRotate(state: AutoRotateState): boolean {
  return (
    !state.reducedMotion && !state.dragging && state.sinceDragS >= PREVIEW_AUTO_ROTATE_RESUME_S
  );
}

/** One auto-rotation step: `dtS` is clamped to 0 … PREVIEW_MAX_FRAME_S, result wrapped. */
export function autoRotationStep(angle: number, dtS: number, enabled: boolean): number {
  if (!enabled) return angle;
  const step = Number.isFinite(dtS) ? Math.min(Math.max(dtS, 0), PREVIEW_MAX_FRAME_S) : 0;
  return wrapAngle(angle + step * PREVIEW_AUTO_ROTATE_RAD_S);
}

/** Yaw while dragging: one full turn per container width (at least MIN_DRAG_WIDTH_PX). */
export function dragAngle(startAngle: number, deltaXPx: number, widthPx: number): number {
  if (!Number.isFinite(deltaXPx)) return wrapAngle(startAngle);
  const width = Number.isFinite(widthPx) ? Math.max(widthPx, MIN_DRAG_WIDTH_PX) : MIN_DRAG_WIDTH_PX;
  return wrapAngle(startAngle + (deltaXPx / width) * 2 * Math.PI);
}

/** Device pixel ratio limited by the quality cap; bad input → 1 (ratio) / default (cap). */
export function previewPixelRatio(devicePixelRatio: number, cap?: number): number {
  const ratio = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  const limit =
    cap !== undefined && Number.isFinite(cap) && cap > 0 ? cap : PREVIEW_DEFAULT_PIXEL_RATIO_CAP;
  return Math.min(ratio, limit);
}

/** Camera distance that keeps a `frameWidth` × `frameHeight` area in view at `aspect`. */
export function previewCameraDistance(
  aspect: number,
  fovDeg: number = PREVIEW_FOV_DEG,
  frameHeight: number = FRAME_HEIGHT,
  frameWidth: number = FRAME_WIDTH,
): number {
  const safeAspect = Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
  const halfTan = Math.tan((fovDeg * Math.PI) / 180 / 2);
  const forHeight = frameHeight / 2 / halfTan;
  const forWidth = frameWidth / 2 / (halfTan * safeAspect);
  return Math.max(forHeight, forWidth);
}

/** Alpha (0–255) of the soft floor halo at normalised radius `r` (0 centre … 1 edge). */
export function haloAlpha(r: number): number {
  if (!(r < 1)) return 0;
  const falloff = 1 - Math.max(r, 0);
  return Math.round(255 * falloff * falloff * 0.9);
}

// --- WebGL glue --------------------------------------------------------------------------------

function haloTexture(size = 64): DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const dx = ((x + 0.5) / size) * 2 - 1;
      const dy = ((y + 0.5) / size) * 2 - 1;
      const i = (y * size + x) * 4;
      data[i] = 255;
      data[i + 1] = 255;
      data[i + 2] = 255;
      data[i + 3] = haloAlpha(Math.hypot(dx, dy));
    }
  }
  const texture = new DataTexture(data, size, size);
  texture.needsUpdate = true;
  return texture;
}

/** Returns null when WebGL is unavailable (the lobby then shows `ui.lobby.preview_unavailable`). */
export function createCharacterPreview(options: CharacterPreviewOptions): CharacterPreview | null {
  let renderer: WebGLRenderer;
  try {
    renderer = new WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
  } catch (error) {
    // eslint-disable-next-line no-console -- one debug line; the lobby shows a text instead
    console.debug('[preview] WebGL unavailable', error);
    return null;
  }
  const { container } = options;
  renderer.setClearColor(0x000000, 0);
  renderer.setPixelRatio(previewPixelRatio(window.devicePixelRatio, options.pixelRatioCap));

  const canvas = renderer.domElement;
  canvas.className = 'character-preview__canvas';
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', options.label);
  container.append(canvas);

  // Scene: lights, pedestal (disc + glow ring + floor halo), turntable with the figure.
  const scene = new Scene();
  const camera = new PerspectiveCamera(PREVIEW_FOV_DEG, 1, 0.1, 50);
  scene.add(new HemisphereLight(0xdfe8ff, 0x2a2118, 1.3));
  const key = new DirectionalLight(0xfff1d6, 2.4);
  key.position.set(-2.5, 4, 3.5);
  const rim = new DirectionalLight(0x9fc4ff, 1.4);
  rim.position.set(2.5, 2.5, -3.5);
  scene.add(key, rim);

  const pedestalGeometry = new CylinderGeometry(
    PEDESTAL_RADIUS,
    PEDESTAL_RADIUS + 0.08,
    PEDESTAL_HEIGHT,
    48,
  );
  const pedestalMaterial = new MeshLambertMaterial({ color: 0x2c3036 });
  const pedestal = new Mesh(pedestalGeometry, pedestalMaterial);
  pedestal.position.y = PEDESTAL_HEIGHT / 2;

  const ringGeometry = new RingGeometry(GLOW_RING_INNER, GLOW_RING_OUTER, 64);
  const ringMaterial = new MeshBasicMaterial({
    color: ACCENT,
    transparent: true,
    opacity: 0.6,
    blending: AdditiveBlending,
    depthWrite: false,
  });
  const ring = new Mesh(ringGeometry, ringMaterial);
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.01;

  const halo = haloTexture();
  const haloGeometry = new CircleGeometry(HALO_RADIUS, 48);
  const haloMaterial = new MeshBasicMaterial({
    color: ACCENT,
    map: halo,
    transparent: true,
    opacity: 0.45,
    blending: AdditiveBlending,
    depthWrite: false,
  });
  const haloMesh = new Mesh(haloGeometry, haloMaterial);
  haloMesh.rotation.x = -Math.PI / 2;
  haloMesh.position.y = 0.005;

  const turntable = new Group();
  turntable.position.y = PEDESTAL_HEIGHT;
  // The lobby art paints a rune platform under the figure, so the dark pedestal disc stays out
  // of the scene (it covered the platform); only the glow ring and the soft halo are drawn.
  scene.add(haloMesh, ring, turntable);
  const ownGeometries = [pedestalGeometry, ringGeometry, haloGeometry];
  const ownMaterials = [pedestalMaterial, ringMaterial, haloMaterial];

  let model: CharacterModel | null = null;
  let angle = PREVIEW_INITIAL_YAW;
  let elapsedS = 0;
  let sinceDragS = Number.POSITIVE_INFINITY;
  let lastFrameMs: number | null = null;
  let looping = false;
  let disposed = false;
  let width = 0;
  let height = 0;
  let inView = typeof IntersectionObserver === 'undefined';
  let pageVisible = !document.hidden;

  const motionQuery =
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null;
  let reducedMotion = motionQuery?.matches ?? false;

  let drag: { pointerId: number; startX: number; startAngle: number } | null = null;

  const draw = (): void => {
    turntable.rotation.y = angle;
    renderer.render(scene, camera);
  };

  const frame = (nowMs: number): void => {
    if (!canvas.isConnected) {
      update();
      return;
    }
    const dtS =
      lastFrameMs === null
        ? 0
        : Math.min(Math.max((nowMs - lastFrameMs) / 1000, 0), PREVIEW_MAX_FRAME_S);
    lastFrameMs = nowMs;
    elapsedS += dtS;
    if (drag === null) sinceDragS += dtS;
    angle = autoRotationStep(
      angle,
      dtS,
      shouldAutoRotate({ reducedMotion, dragging: drag !== null, sinceDragS }),
    );
    if (!reducedMotion) model?.animate(elapsedS);
    draw();
  };

  /** Starts/stops the loop for the current visibility; draws one frame when idle but visible. */
  const update = (): void => {
    const active =
      !disposed && canvas.isConnected && inView && pageVisible && width > 0 && height > 0;
    const wantLoop = active && (!reducedMotion || drag !== null);
    if (wantLoop && !looping) {
      lastFrameMs = null;
      renderer.setAnimationLoop(frame);
    } else if (!wantLoop && looping) {
      renderer.setAnimationLoop(null);
    }
    looping = wantLoop;
    if (active && !looping) draw();
  };

  const resize = (nextWidth: number, nextHeight: number): void => {
    width = Math.floor(nextWidth);
    height = Math.floor(nextHeight);
    if (width <= 0 || height <= 0) {
      update();
      return;
    }
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    const distance = previewCameraDistance(camera.aspect);
    camera.position.set(
      0,
      TARGET_Y + distance * Math.sin(CAMERA_ELEVATION),
      distance * Math.cos(CAMERA_ELEVATION),
    );
    camera.lookAt(0, TARGET_Y, 0);
    camera.updateProjectionMatrix();
    update();
  };

  const resizeObserver =
    typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver((entries) => {
          const box = entries[entries.length - 1]?.contentRect;
          if (box) resize(box.width, box.height);
        });
  resizeObserver?.observe(container);
  const onWindowResize = (): void => resize(container.clientWidth, container.clientHeight);
  if (!resizeObserver) window.addEventListener('resize', onWindowResize);

  const intersectionObserver =
    typeof IntersectionObserver === 'undefined'
      ? null
      : new IntersectionObserver((entries) => {
          const entry = entries[entries.length - 1];
          if (!entry) return;
          inView = entry.isIntersecting;
          update();
        });
  intersectionObserver?.observe(container);

  const onVisibility = (): void => {
    pageVisible = !document.hidden;
    update();
  };
  document.addEventListener('visibilitychange', onVisibility);

  const onMotionChange = (event: MediaQueryListEvent): void => {
    reducedMotion = event.matches;
    if (reducedMotion) model?.animate(0);
    update();
  };
  motionQuery?.addEventListener('change', onMotionChange);

  // Pointer drag to rotate (pointer capture; touch-action: none in lobby.css stops page scroll).
  const onPointerDown = (event: PointerEvent): void => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    canvas.setPointerCapture(event.pointerId);
    drag = { pointerId: event.pointerId, startX: event.clientX, startAngle: angle };
    canvas.classList.add('character-preview__canvas--dragging');
    update();
  };
  const onPointerMove = (event: PointerEvent): void => {
    if (drag === null || event.pointerId !== drag.pointerId) return;
    angle = dragAngle(drag.startAngle, event.clientX - drag.startX, canvas.clientWidth);
    if (!looping) draw();
  };
  const onPointerEnd = (event: PointerEvent): void => {
    if (drag === null || event.pointerId !== drag.pointerId) return;
    if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    drag = null;
    sinceDragS = 0;
    canvas.classList.remove('character-preview__canvas--dragging');
    update();
  };
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerEnd);
  canvas.addEventListener('pointercancel', onPointerEnd);
  canvas.addEventListener('lostpointercapture', onPointerEnd);

  if (!resizeObserver) onWindowResize();

  return {
    show(subject) {
      if (disposed) return;
      if (subject === null) {
        if (model) model.root.visible = false;
      } else if (model) {
        model.setColor(subject.color);
        model.root.visible = true;
      } else {
        model = buildCharacterModel(subject.color);
        turntable.add(model.root);
      }
      update();
    },
    setLabel(label) {
      if (!disposed) canvas.setAttribute('aria-label', label);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      renderer.setAnimationLoop(null);
      looping = false;
      resizeObserver?.disconnect();
      intersectionObserver?.disconnect();
      window.removeEventListener('resize', onWindowResize);
      document.removeEventListener('visibilitychange', onVisibility);
      motionQuery?.removeEventListener('change', onMotionChange);
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerEnd);
      canvas.removeEventListener('pointercancel', onPointerEnd);
      canvas.removeEventListener('lostpointercapture', onPointerEnd);
      model?.dispose();
      model = null;
      for (const geometry of ownGeometries) geometry.dispose();
      for (const material of ownMaterials) material.dispose();
      halo.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    },
  };
}
