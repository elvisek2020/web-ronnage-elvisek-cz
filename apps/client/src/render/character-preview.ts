/**
 * Live 3D picture of one character: the stage of the lobby and the figure of the window „Postava“. Its own small WebGLRenderer
 * with a transparent canvas inside `container`; the figure is the same `CharacterFigure` as in the world, only in better light
 * (`preview-stage/light.ts`) and in a stance that looks at the viewer (`figures/presence.ts`). The player turns it by dragging.
 *
 * In the lobby the canvas is the whole page and a camera with a long lens glides between the figure and its face
 * (`preview-stage/stage-camera.ts`); in the window it is a box with a fixed camera.
 *
 * The loop runs only while the canvas is attached, on screen and the tab is visible, and draws half of the pictures after a while
 * without a touch; with prefers-reduced-motion nothing moves by itself and pictures are drawn on demand only. `dispose()` frees the
 * renderer, its WebGL context, the observers and listeners (the lobby calls it when the screen is left).
 *
 * The pure helpers (`stepTurn`, `dragAngle`, …) carry the logic and are unit-tested; the WebGL/DOM glue stays thin (Vitest runs in
 * node without WebGL).
 */
import {
  AdditiveBlending,
  CircleGeometry,
  DataTexture,
  Group,
  LinearFilter,
  Mesh,
  MeshBasicMaterial,
  PCFShadowMap,
  PerspectiveCamera,
  RingGeometry,
  Scene,
  Vector3,
  WebGLRenderer,
  type Object3D,
} from 'three';
import type { ItemCatalog } from '@ronnage/content-schema';
import { bakedItemCatalog } from '../inventory/item-catalog';
import { sharedAssetRegistry, type AssetRegistry } from './assets/asset-registry';
import { renderCatalog, type RenderCatalog } from './assets/catalog';
import { CHARACTER_MODEL_HEIGHT } from './character-model';
import { resolveLook, type CharacterLook, type EquippedGear } from './figures/appearance-render';
import { CharacterFigure, loadCharacterAssets } from './figures/character-figure';
import { piecesOfWorn } from './figures/wardrobe/pieces';
import { applyColorPipeline, defaultEnvironment } from './lighting';
import { PortraitLight } from './preview-stage/light';
import { FLARE_S, RuneMotes } from './preview-stage/motes';
import { Pace } from './preview-stage/pace';
import type { PreviewShot } from './preview-stage/shots';
import { StageCamera, type Box } from './preview-stage/stage-camera';

export interface CharacterPreviewOptions {
  /** Element the canvas is appended to (sized by CSS; the preview follows its size). */
  container: HTMLElement;
  /** Accessible label of the canvas (`ui.lobby.preview_label`, already translated). */
  label: string;
  /** Pixel ratio cap from the graphics quality (`RenderQuality.pixelRatioCap`). */
  pixelRatioCap?: number;
  /**
   * M4.3: show the rigged GLB model (`RenderQuality.models`); false = the procedural figure only
   * (the `low` preset loads no models). Default true.
   */
  models?: boolean;
  /** M4.14: camera framing row of `PREVIEW_FRAMINGS` (default `lobby`). */
  framing?: PreviewFraming;
  /** Lobby: the free place in the canvas the picture is composed for (px), absent = all of it. */
  stageBox?: () => Box;
  /** M4.14: frame rate cap of the loop (absent = every display frame). */
  maxFps?: number;
  /**
   * M4.14: false = a still figure drawn only on a change or while dragged (the `low` preset in the
   * character window). Default true.
   */
  animate?: boolean;
  /**
   * M4.14: the browser took the WebGL context away (false) or gave it back (true); the figure is
   * drawn again by itself.
   */
  onContext?: (available: boolean) => void;
  /** The character of the last `show` stands there now (also when it only changed its colours). */
  onStanding?: () => void;
  /** Tests / special cases: defaults to the shared registry and the baked catalog. */
  registry?: AssetRegistry;
  catalog?: RenderCatalog | null;
  items?: ItemCatalog | null;
}

export interface CharacterPreviewSubject {
  /** Class colour `#rrggbb` (from `/api/meta` classes). */
  color: string;
  /** Class id (outfit, gear and attack clip come from the class visuals). */
  classId: string;
  /**
   * M4.3: resolved appearance (`slot -> option`, `resolveAppearance`); absent = class defaults.
   * Changing only the appearance of the shown subject updates the model in place (no flicker).
   */
  appearance?: Readonly<Record<string, string>>;
  /** M4.14: worn weapon and off-hand (`equippedGearOf`); absent = the class default gear. */
  equipped?: EquippedGear;
  /** M6.5: worn clothes (`encodeWorn`), '' = none; absent = nobody knows, the outfit of the class. */
  worn?: string;
}

export interface CharacterPreview {
  /** Shows a character (null = empty pedestal). */
  show(subject: CharacterPreviewSubject | null): void;
  /** Updates the accessible label (selected character changed). */
  setLabel(label: string): void;
  /**
   * M4.14: turns the figure back to its front view, eased (`now` = at once: a screen opened). A
   * figure the player turned keeps its view until this is called or another character or look
   * is shown.
   */
  faceFront(now?: boolean): void;
  /** Lobby: the whole figure or its face; the camera glides there, `now` = at once. */
  look(shot: PreviewShot, now?: boolean): void;
  /** Loads what this character needs, so it can stand there without waiting. Shows nothing. */
  prepare(subject: CharacterPreviewSubject): void;
  /**
   * M4.14: false parks the preview (no loop, no draw; the context stays). Starts active; becoming
   * active again starts from the front view.
   */
  setActive(active: boolean): void;
  /** Frees the renderer, canvas, observers and listeners. Idempotent. */
  dispose(): void;
}

// --- tuning (presentation only, not game content) ---------------------------------------------

/** M4.14: how fast (1/s) a turned figure comes back to the front. */
export const PREVIEW_RETURN_RATE = 5;
/** Longest frame step (s): a stalled tab must not make the figure jump. */
export const PREVIEW_MAX_FRAME_S = 0.1;
/** M4.14: how a figure of one attack style is shown. */
export interface PreviewPose {
  /** Front three-quarter yaw (rad; 0 = facing the camera, positive = towards the right). */
  readonly yaw: number;
  /** Middle of body, weapon and off-hand (m, right of the feet): `window` aims there. */
  readonly middleX: number;
}

/** `character-preview-reach.test.ts` checks that no weapon, staff or shield leaves the canvas. */
export const PREVIEW_POSES: Readonly<Record<'attack_melee' | 'attack_cast', PreviewPose>> = {
  attack_melee: { yaw: 0.34, middleX: -0.07 },
  attack_cast: { yaw: 0.3, middleX: -0.04 },
};
/** Default pixel ratio cap when the caller passes none (= the "high" preset). */
export const PREVIEW_DEFAULT_PIXEL_RATIO_CAP = 2;
/** Vertical field of view of the camera of the window „Postava“ (degrees). */
export const PREVIEW_FOV_DEG = 30;
/** Dragging across this many CSS pixels turns the figure once (container narrower → clamped). */
const MIN_DRAG_WIDTH_PX = 240;

/** Golden light on the dark ground of the window „Postava“ (m); the lobby has a painted circle of runes there. */
const RING_M = [1, 1.16] as const;
const HALO_RADIUS_M = 1.3;
const ACCENT = 0xd9b45a;
/** Camera of the window looks slightly down at the figure (rad). */
const CAMERA_ELEVATION = 0.12;

/** M4.14: joints of the GLB bodies the foot shadows follow. */
const FOOT_JOINTS = ['foot_l', 'foot_r'] as const;
/** M4.14: opacity of the soft contact shadows. */
const CONTACT_STRENGTH = {
  lobby: { body: 0.25, foot: 0.4 },
  window: { body: 0.4, foot: 0.4 },
} as const;

/** The shades of the figure are there after this long (s), as long as the figure itself fades in. */
const SHADE_IN_S = 0.35;
/** Rest of the loop: so long after the last touch, so many frames a second. */
const REST_AFTER_MS = 8000;
const REST_FPS = 30;

/** M4.14: who shows the figure: the lobby stage or the character window (portrait canvas). */
export type PreviewFraming = 'lobby' | 'window';

/**
 * What the window „Postava“ keeps in view and the height it aims at (m): head to feet with a small margin, wide enough for the
 * largest weapon and shield (M6.5).
 */
export const WINDOW_FRAMING = {
  frameHeight: CHARACTER_MODEL_HEIGHT * 1.25,
  frameWidth: 1.45,
  targetY: CHARACTER_MODEL_HEIGHT * 0.52,
} as const;

// --- pure helpers (tested) ---------------------------------------------------------------------

/** Wraps an angle to [-π, π). */
export function wrapAngle(angle: number): number {
  if (!Number.isFinite(angle)) return 0;
  const turn = 2 * Math.PI;
  const wrapped = (((angle + Math.PI) % turn) + turn) % turn;
  return wrapped - Math.PI;
}

/** M4.14: how the figure is turned: its front view plus what the player added. */
export interface TurnState {
  /** Front view of the shown class (rad). */
  front: number;
  /** The player's own turn on top (rad), eased back to 0 unless `held`. */
  offset: number;
  /** The player turned the figure: it stays as they left it. */
  held: boolean;
}

/** Slack of the frame cap (ms): display frames never land exactly on the interval. */
const FRAME_CAP_SLACK_MS = 4;

/** M4.14: is the next frame of a capped loop due? Always without a cap or before the first frame. */
export function frameDue(nowMs: number, lastMs: number | null, maxFps?: number): boolean {
  if (maxFps === undefined || !(maxFps > 0) || lastMs === null) return true;
  return nowMs - lastMs >= 1000 / maxFps - FRAME_CAP_SLACK_MS;
}

/** Yaw of the figure (rad, wrapped). */
export function turnYaw(turn: TurnState): number {
  return wrapAngle(turn.front + turn.offset);
}

/**
 * One frame of the turn: nothing while the player holds or has turned the figure, else a remaining turn eases back to the
 * front. `dtS` is clamped to 0…PREVIEW_MAX_FRAME_S.
 */
export function stepTurn(turn: TurnState, dtS: number): void {
  if (turn.held) return;
  const step = Number.isFinite(dtS) ? Math.min(Math.max(dtS, 0), PREVIEW_MAX_FRAME_S) : 0;
  turn.offset *= Math.exp(-PREVIEW_RETURN_RATE * step);
  if (Math.abs(turn.offset) < 1e-4) turn.offset = 0;
}

/** Another class has another front view: the drawn yaw stays, the difference eases away. */
export function changeFront(turn: TurnState, yaw: number): void {
  const drawn = turnYaw(turn);
  turn.front = yaw;
  turn.offset = wrapAngle(drawn - yaw);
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
  frameHeight: number = WINDOW_FRAMING.frameHeight,
  frameWidth: number = WINDOW_FRAMING.frameWidth,
): number {
  const safeAspect = Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
  const halfTan = Math.tan((fovDeg * Math.PI) / 180 / 2);
  const forHeight = frameHeight / 2 / halfTan;
  const forWidth = frameWidth / 2 / (halfTan * safeAspect);
  return Math.max(forHeight, forWidth);
}

/** M4.14: sets the camera of the window for a canvas of `width` × `height` px; `middleX` (m) is what it aims at sideways. */
export function placeWindowCamera(
  camera: PerspectiveCamera,
  width: number,
  height: number,
  middleX: number,
): void {
  const { targetY } = WINDOW_FRAMING;
  camera.aspect = width / height;
  const distance = previewCameraDistance(camera.aspect);
  camera.position.set(
    middleX,
    targetY + distance * Math.sin(CAMERA_ELEVATION),
    distance * Math.cos(CAMERA_ELEVATION),
  );
  camera.lookAt(middleX, targetY, 0);
  camera.updateProjectionMatrix();
}

/** Alpha (0–255) of the soft floor halo at normalised radius `r` (0 centre … 1 edge). */
export function haloAlpha(r: number): number {
  if (!(r < 1)) return 0;
  const falloff = 1 - Math.max(r, 0);
  return Math.round(255 * falloff * falloff * 0.9);
}

/** M4.14: alpha (0–255) of the soft contact shadow under the figure at normalised radius `r`. */
export function contactAlpha(r: number): number {
  if (!(r < 1)) return 0;
  const t = 1 - Math.max(r, 0);
  return Math.round(255 * t * t * (3 - 2 * t));
}

// --- WebGL glue --------------------------------------------------------------------------------

/** White radial falloff `alphaOf(r)` (0–255), r = 0 centre … 1 edge. */
function radialTexture(alphaOf: (r: number) => number, size = 64): DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const dx = ((x + 0.5) / size) * 2 - 1;
      const dy = ((y + 0.5) / size) * 2 - 1;
      const i = (y * size + x) * 4;
      data[i] = 255;
      data[i + 1] = 255;
      data[i + 2] = 255;
      data[i + 3] = alphaOf(Math.hypot(dx, dy));
    }
  }
  const texture = new DataTexture(data, size, size);
  // A data texture is not smoothed by itself: the shade under the feet was made of squares.
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearFilter;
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
  const place = options.framing ?? 'lobby';
  renderer.setClearColor(0x000000, 0);
  renderer.shadowMap.enabled = options.models ?? true;
  renderer.shadowMap.type = PCFShadowMap;
  renderer.setPixelRatio(previewPixelRatio(window.devicePixelRatio, options.pixelRatioCap));

  const canvas = renderer.domElement;
  canvas.className = 'character-preview__canvas';
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', options.label);
  container.append(canvas);

  const scene = new Scene();
  const camera = new PerspectiveCamera(PREVIEW_FOV_DEG, 1, 0.1, 50);
  // Same colour pipeline as the world (M4.3.1 §6.6), set before the first frame.
  applyColorPipeline(renderer, defaultEnvironment());
  const light = new PortraitLight(scene, {
    onStone: place === 'lobby' && renderer.shadowMap.enabled,
  });
  const stage = place === 'lobby' ? new StageCamera(camera) : null;
  const motes = stage && new RuneMotes();
  if (motes) scene.add(motes.points);

  const turntable = new Group();
  scene.add(turntable);
  const freed: { dispose(): void }[] = [light, ...(motes ? [motes] : [])];
  /** A flat thing on the ground. */
  const flat = (
    geometry: RingGeometry | CircleGeometry,
    material: MeshBasicMaterial,
    y: number,
  ) => {
    freed.push(geometry, material);
    const mesh = new Mesh(geometry, material);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = y;
    return mesh;
  };
  if (!stage) {
    const glow = {
      color: ACCENT,
      transparent: true,
      blending: AdditiveBlending,
      depthWrite: false,
    };
    const halo = radialTexture(haloAlpha);
    freed.push(halo);
    scene.add(
      flat(
        new CircleGeometry(HALO_RADIUS_M, 48),
        new MeshBasicMaterial({ ...glow, map: halo, opacity: 0.45 }),
        0.005,
      ),
      flat(new RingGeometry(...RING_M, 64), new MeshBasicMaterial({ ...glow, opacity: 0.6 }), 0.01),
    );
  }
  // M4.14: soft contact shadow under the figure and a darker one under each foot (GLB foot joints).
  const shade = radialTexture(contactAlpha);
  freed.push(shade);
  const strength = CONTACT_STRENGTH[place];
  const shadeMaterial = (opacity: number) =>
    new MeshBasicMaterial({
      color: 0x050403,
      map: shade,
      transparent: true,
      opacity,
      depthWrite: false,
    });
  const bodyShadeMaterial = shadeMaterial(strength.body);
  const footShadeMaterial = shadeMaterial(strength.foot);
  const blob = (material: MeshBasicMaterial, radiusX: number, radiusZ: number, y: number) => {
    const mesh = flat(new CircleGeometry(1, 32), material, y);
    mesh.scale.set(radiusX, radiusZ, 1);
    // After the additive ring and halo: it darkens them too.
    mesh.renderOrder = 1;
    mesh.visible = false;
    return mesh;
  };
  const bodyShade = blob(bodyShadeMaterial, 0.62, 0.5, 0.012);
  const footShades = FOOT_JOINTS.map(() => blob(footShadeMaterial, 0.2, 0.22, 0.014));
  turntable.add(bodyShade, ...footShades);

  const catalog = options.catalog === undefined ? renderCatalog() : options.catalog;
  const registry = options.registry ?? sharedAssetRegistry();
  const items = options.items === undefined ? bakedItemCatalog() : options.items;
  const models = options.models ?? true;
  if (models) registry.prefetch('lobby');
  let model: CharacterFigure | null = null;
  let pose = PREVIEW_POSES.attack_melee;
  const turn: TurnState = {
    front: pose.yaw,
    offset: 0,
    held: false,
  };
  let elapsedS = 0;
  /** Nobody turned or changed the figure for a while: breathing needs no more than `REST_FPS`. */
  let restsAtMs = 0;
  const wake = (): void => {
    restsAtMs = performance.now() + REST_AFTER_MS;
  };
  let lastFrameMs: number | null = null;
  let looping = false;
  let disposed = false;
  let width = 0;
  let height = 0;
  /** M4.14: `setActive`. */
  let enabled = true;
  const still = options.animate === false;
  let inView = typeof IntersectionObserver === 'undefined';
  let pageVisible = !document.hidden;

  const motionQuery =
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null;
  let reducedMotion = motionQuery?.matches ?? false;

  let drag: { pointerId: number; startX: number; startOffset: number } | null = null;

  /** A character is chosen (`show`). */
  let figureShown = false;
  /** Foot joints of the shown model (none on the procedural figure). */
  let feet: (Object3D | undefined)[] = [];
  const footAt = new Vector3();
  /** The shades come with the figure as it fades in, or its shadow would stand there first. */
  let shadeS = 0;
  const placeShades = (): void => {
    // M4.15: no shadow under the empty pedestal while the first model loads.
    bodyShade.visible = figureShown && model?.bodyShown === true;
    if (!bodyShade.visible) shadeS = 0;
    const share = reducedMotion || still ? 1 : Math.min(shadeS / SHADE_IN_S, 1);
    bodyShadeMaterial.opacity = strength.body * share;
    footShadeMaterial.opacity = strength.foot * share;
    light.setFloor(bodyShade.visible ? share : 0);
    turntable.updateMatrixWorld();
    footShades.forEach((mesh, i) => {
      const foot = feet[i];
      mesh.visible = bodyShade.visible && foot !== undefined;
      if (!foot) return;
      turntable.worldToLocal(footAt.setFromMatrixPosition(foot.matrixWorld));
      // The joint is at the heel, the sole reaches forward.
      mesh.position.x = footAt.x;
      mesh.position.z = footAt.z + 0.06;
    });
  };

  /** `dtS` null = a picture outside of the loop. */
  const draw = (dtS: number | null = null): void => {
    turntable.rotation.y = turnYaw(turn);
    const moves = !reducedMotion && !still;
    if (stage && motes) {
      stage.step(moves ? dtS : null);
      const { fov } = camera;
      const lens = (camera.view?.fullHeight ?? height) / (2 * Math.tan((fov * Math.PI) / 360));
      motes.step(moves ? (dtS ?? 0) : FLARE_S, lens * renderer.getPixelRatio());
    }
    model?.setViewer(viewerYaw(), !moves, stage?.share ?? 0);
    if (dtS !== null && moves) {
      model?.update(dtS, lastFrameMs ?? 0, {
        walkedM: 0,
        moving: false,
        full: true,
        idleTimeS: elapsedS,
      });
    } else if (!moves) {
      // Nothing moves by itself, but whoever is turned round still looks at you.
      model?.update(0, 0, { walkedM: 0, moving: false, full: true, idleTimeS: 0 });
    }
    placeShades();
    renderer.render(scene, camera);
  };

  /** The camera from the chest of the figure. */
  const viewerYaw = (): number =>
    wrapAngle(Math.atan2(camera.position.x, camera.position.z) - turnYaw(turn));

  const frame = (nowMs: number): void => {
    if (!canvas.isConnected) {
      update();
      return;
    }
    const rests = nowMs > restsAtMs && stage?.still !== false && motes?.rising !== true;
    if (!frameDue(nowMs, lastFrameMs, options.maxFps ?? (rests ? REST_FPS : undefined))) return;
    const frameMs = lastFrameMs === null ? 0 : nowMs - lastFrameMs;
    const dtS = Math.min(Math.max(frameMs / 1000, 0), PREVIEW_MAX_FRAME_S);
    if (stage && !rests && options.maxFps === undefined && frameMs > 0) keepPace(frameMs);
    lastFrameMs = nowMs;
    elapsedS += dtS;
    shadeS += dtS;
    if (!reducedMotion && !still) stepTurn(turn, dtS);
    draw(dtS);
  };

  const pace = new Pace();
  const keepPace = (frameMs: number): void => {
    const ratio = renderer.getPixelRatio();
    if (!pace.slower(frameMs) || ratio <= 1) return;
    renderer.setPixelRatio(Math.max(1, ratio * 0.75));
    renderer.setSize(width, height, false);
  };

  /** The place of the figure on the page may have moved (another view of the lobby). */
  const compose = (): void => {
    if (!(width > 0 && height > 0)) return;
    if (stage) stage.resize(width, height, options.stageBox?.() ?? { x: 0, y: 0, width, height });
    else placeWindowCamera(camera, width, height, pose.middleX);
  };

  /** Starts/stops the loop for the current visibility; draws one frame when idle but visible. */
  const update = (): void => {
    const active =
      !disposed &&
      enabled &&
      canvas.isConnected &&
      inView &&
      pageVisible &&
      width > 0 &&
      height > 0;
    const wantLoop = active && ((!reducedMotion && !still) || drag !== null);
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
    // M4.14: inside the zoomed HUD the window's canvas gets the pixels it covers on the screen.
    if (place === 'window') {
      renderer.setPixelRatio(
        previewPixelRatio(
          window.devicePixelRatio * (container.currentCSSZoom ?? 1),
          options.pixelRatioCap,
        ),
      );
    }
    renderer.setSize(width, height, false);
    compose();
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

  // M4.14: three's own listeners (added by the renderer, so they run first) rebuild the state, but
  // draw nothing; without a loop the still figure would stay blank.
  const onContextLost = (): void => options.onContext?.(false);
  const onContextRestored = (): void => {
    if (disposed) return;
    options.onContext?.(true);
    update();
  };
  canvas.addEventListener('webglcontextlost', onContextLost);
  canvas.addEventListener('webglcontextrestored', onContextRestored);

  const onMotionChange = (event: MediaQueryListEvent): void => {
    reducedMotion = event.matches;
    if (reducedMotion) {
      model?.update(0, 0, { walkedM: 0, moving: false, full: true, idleTimeS: 0 });
    }
    update();
  };
  motionQuery?.addEventListener('change', onMotionChange);

  // Pointer drag to rotate (pointer capture; touch-action: none in lobby.css stops page scroll).
  const onPointerDown = (event: PointerEvent): void => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    wake();
    canvas.setPointerCapture(event.pointerId);
    drag = { pointerId: event.pointerId, startX: event.clientX, startOffset: turn.offset };
    turn.held = true;
    canvas.classList.add('character-preview__canvas--dragging');
    update();
  };
  const onPointerMove = (event: PointerEvent): void => {
    if (drag === null || event.pointerId !== drag.pointerId) return;
    turn.offset = dragAngle(
      drag.startOffset,
      event.clientX - drag.startX,
      options.stageBox?.().width ?? canvas.clientWidth,
    );
    if (!looping) draw();
  };
  const onPointerEnd = (event: PointerEvent): void => {
    if (drag === null || event.pointerId !== drag.pointerId) return;
    if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    drag = null;
    wake();
    canvas.classList.remove('character-preview__canvas--dragging');
    update();
  };
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerEnd);
  canvas.addEventListener('pointercancel', onPointerEnd);
  canvas.addEventListener('lostpointercapture', onPointerEnd);

  if (!resizeObserver) onWindowResize();

  /** Another class waits for its clothes: the circle lights up when it steps on, not when the button is pressed. */
  let steppingOn: string | null = null;
  const standing = (): void => {
    if (!model?.settled) return;
    if (steppingOn !== null) motes?.flare(steppingOn);
    steppingOn = null;
    options.onStanding?.();
  };

  const modelChanged = (): void => {
    if (!model) return;
    model.root.traverse((node) => {
      if (node instanceof Mesh) node.receiveShadow = true;
    });
    feet = FOOT_JOINTS.map((name) => model?.root.getObjectByName(name));
    const head = model.root.getObjectByName('Head');
    model.root.updateWorldMatrix(true, true);
    if (head) stage?.setHead(head.getWorldPosition(new Vector3()).y);
  };

  /** See `CharacterPreview.faceFront`. */
  const faceFront = (now: boolean): void => {
    if (drag !== null) return;
    turn.held = false;
    // Without a loop there is nothing to ease.
    if (now || reducedMotion || still) turn.offset = 0;
  };
  /** The shown character and look: another one is looked at from the front. */
  let shown = '';
  let shownClass = '';
  const lookOf = (subject: CharacterPreviewSubject): CharacterLook =>
    resolveLook(
      catalog,
      subject.classId,
      subject.color,
      subject.appearance ?? {},
      subject.equipped,
      piecesOfWorn(subject.worn, subject.classId, catalog?.visuals.wardrobe, items),
    );

  return {
    show(subject) {
      if (disposed) return;
      wake();
      figureShown = subject !== null;
      if (subject === null) {
        if (model) model.root.visible = false;
      } else {
        const look = lookOf(subject);
        pose = PREVIEW_POSES[look.attackClip];
        changeFront(turn, pose.yaw);
        compose();
        // Whoever opens the lobby finds a quiet circle; the next class that steps on it lights it up.
        if (shownClass !== '' && shownClass !== subject.classId) steppingOn = subject.color;
        shownClass = subject.classId;
        // Another weapon or other clothes (character window) leave the view as the player turned it.
        const next = JSON.stringify([subject.classId, look.appearance]);
        if (next !== shown) faceFront(shown === '');
        shown = next;
        if (model) {
          model.setLook(look);
          model.root.visible = true;
          standing();
        } else {
          model = new CharacterFigure(look, {
            registry,
            catalog,
            models,
            showWeapon: true,
            slim: place === 'window',
            // M4.15: the first model fades in (the pawn is never drawn); a still picture shows it at once.
            fade: () => !reducedMotion && !still,
            // The GLB swapped in: redraw (the loop may be stopped with reduced motion).
            onModelChange: () => {
              modelChanged();
              standing();
              update();
            },
          });
          model.setViewer(viewerYaw(), reducedMotion || still);
          turntable.add(model.root);
          modelChanged();
          standing();
        }
      }
      update();
    },
    setLabel(label) {
      if (!disposed) canvas.setAttribute('aria-label', label);
    },
    look(shot, now = false) {
      if (disposed || !stage) return;
      wake();
      stage.look(models ? shot : 'whole', now || reducedMotion || still);
      update();
    },
    prepare(subject) {
      if (disposed || !models || !catalog) return;
      loadCharacterAssets(lookOf(subject), registry, catalog).catch(() => {});
    },
    faceFront(now = false) {
      if (disposed) return;
      faceFront(now);
      update();
    },
    setActive(active) {
      if (enabled === active) return;
      enabled = active;
      if (active) faceFront(true);
      update();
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
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);
      motionQuery?.removeEventListener('change', onMotionChange);
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerEnd);
      canvas.removeEventListener('pointercancel', onPointerEnd);
      canvas.removeEventListener('lostpointercapture', onPointerEnd);
      model?.dispose();
      model = null;
      for (const thing of freed) thing.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    },
  };
}
