/**
 * Live 3D preview of a character in the lobby (M4.4 §3.4): its own small WebGLRenderer and
 * transparent canvas inside `container`, a lit pedestal with a soft glow, the character model
 * gently swaying around a front three-quarter view (the player turns it all the way by dragging). M4.3: the model is the same `CharacterFigure` as in
 * the world (procedural first, the rigged GLB swapped in when loaded) with the subject's
 * appearance, playing its idle clip; changing the appearance re-tints or swaps parts in place. The loop runs only while the canvas is attached, on
 * screen and the tab is visible; with prefers-reduced-motion there is no sway or bob and
 * frames are drawn on demand only. `dispose()` frees the renderer, its WebGL context, the
 * observers and listeners (the lobby calls it when the screen is left).
 *
 * The pure helpers (`stepTurn`, `dragAngle`, …) carry the logic and are unit-tested; the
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
  Vector3,
  WebGLRenderer,
  type Object3D,
} from 'three';
import type { EnvironmentVisuals, ItemCatalog } from '@ronnage/content-schema';
import { bakedItemCatalog } from '../inventory/item-catalog';
import { sharedAssetRegistry, type AssetRegistry } from './assets/asset-registry';
import { renderCatalog, type RenderCatalog } from './assets/catalog';
import { CHARACTER_MODEL_HEIGHT } from './character-model';
import { resolveLook, type EquippedGear } from './figures/appearance-render';
import { CharacterFigure } from './figures/character-figure';
import { piecesOfWorn } from './figures/wardrobe/pieces';
import { applyColorPipeline, defaultEnvironment } from './lighting';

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
  /**
   * M4.14: false parks the preview (no loop, no draw; the context stays). Starts active; becoming
   * active again starts from the front view.
   */
  setActive(active: boolean): void;
  /** Frees the renderer, canvas, observers and listeners. Idempotent. */
  dispose(): void;
}

// --- tuning (presentation only, not game content) ---------------------------------------------

/**
 * M4.14: the figure sways to both sides of its front view, one full swing per period (s). It never
 * turns its back by itself: hair, skin and beard are chosen on the face.
 */
export const PREVIEW_SWAY_PERIOD_S = 12;
/** M4.14: how fast (1/s) a turned figure comes back to the front. */
export const PREVIEW_RETURN_RATE = 5;
/** Longest frame step (s): a stalled tab must not make the figure jump. */
export const PREVIEW_MAX_FRAME_S = 0.1;
/** M4.14: how a figure of one attack style is shown. */
export interface PreviewPose {
  /** Front three-quarter yaw (rad; 0 = facing the camera, positive = towards the right). */
  readonly yaw: number;
  /** How far (rad) it sways to both sides of that view. */
  readonly sway: number;
  /** Middle of body, weapon and off-hand over the sway (m, right of the feet): `window` aims there. */
  readonly middleX: number;
}

/**
 * Staff: the raised head stays beside the face over a wide sway. Weapon and shield (M6.5): the weapon stands beside
 * the head (`rules.ready_pose`), the shield covers one side of the body; a small sway keeps both beside the armour.
 * `character-preview-reach.test.ts` checks that nothing leaves the canvas.
 */
export const PREVIEW_POSES: Readonly<Record<'attack_melee' | 'attack_cast', PreviewPose>> = {
  attack_melee: { yaw: 0.63, sway: (10 * Math.PI) / 180, middleX: -0.14 },
  attack_cast: { yaw: 0.3, sway: (25 * Math.PI) / 180, middleX: -0.04 },
};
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
 * Area the camera keeps in view on the lobby stage (m). M4.14: the figure takes about two thirds of the
 * height (free air above for the notices); the width covers the glow ring with its perspective.
 */
const FRAME_HEIGHT = PEDESTAL_HEIGHT + CHARACTER_MODEL_HEIGHT * 1.5;
const FRAME_WIDTH = 2 * GLOW_RING_OUTER + 0.4;
/** Camera looks slightly down at the figure (rad). */
const CAMERA_ELEVATION = 0.12;
/**
 * Aim above the middle of the figure so it stands in the lower part of the canvas (feet at ~85 % of
 * its height): lobby.css puts the painted rune platform of the key art there.
 */
const TARGET_Y = PEDESTAL_HEIGHT + CHARACTER_MODEL_HEIGHT * 0.53;

/** M4.14: joints of the GLB bodies the foot shadows follow. */
const FOOT_JOINTS = ['foot_l', 'foot_r'] as const;
/** M4.14: opacity of the contact shadows; weaker on the dark stage of the character window. */
const CONTACT_STRENGTH = {
  lobby: { body: 0.62, foot: 0.55 },
  window: { body: 0.4, foot: 0.4 },
} as const;

/** M4.14: who shows the figure: the lobby stage or the character window (portrait canvas). */
export type PreviewFraming = 'lobby' | 'window';

/**
 * M4.14 (docs/milestones/M4.14.md §5.4, §6.5): the area kept in view and the height the camera aims
 * at (m) per place. The `lobby` row belongs to the lobby writer (W2), `window` to W3.
 */
export const PREVIEW_FRAMINGS: Readonly<
  Record<PreviewFraming, { frameHeight: number; frameWidth: number; targetY: number }>
> = {
  lobby: { frameHeight: FRAME_HEIGHT, frameWidth: FRAME_WIDTH, targetY: TARGET_Y },
  // Tight: head to feet with a small margin, wide enough for the largest weapon and shield (M6.5).
  window: {
    frameHeight: CHARACTER_MODEL_HEIGHT * 1.25,
    frameWidth: 1.45,
    targetY: CHARACTER_MODEL_HEIGHT * 0.52,
  },
};

// --- pure helpers (tested) ---------------------------------------------------------------------

/** Wraps an angle to [-π, π). */
export function wrapAngle(angle: number): number {
  if (!Number.isFinite(angle)) return 0;
  const turn = 2 * Math.PI;
  const wrapped = (((angle + Math.PI) % turn) + turn) % turn;
  return wrapped - Math.PI;
}

/** M4.14: how the figure is turned: the sway around `front` plus what the player added. */
export interface TurnState {
  /** Front view of the shown class (rad). */
  front: number;
  /** Its sway to both sides (rad). */
  sway: number;
  /** Phase of the sway (s). */
  swayS: number;
  /** The player's own turn on top (rad), eased back to 0 unless `held`. */
  offset: number;
  /** The player turned the figure: it stays as they left it (no sway). */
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
  const sway = turn.sway * Math.sin((turn.swayS / PREVIEW_SWAY_PERIOD_S) * 2 * Math.PI);
  return wrapAngle(turn.front + sway + turn.offset);
}

/**
 * One frame of the turn: nothing while the player holds or has turned the figure; else the sway
 * goes on and a remaining turn eases back to the front. `dtS` is clamped to 0…PREVIEW_MAX_FRAME_S.
 */
export function stepTurn(turn: TurnState, dtS: number): void {
  if (turn.held) return;
  const step = Number.isFinite(dtS) ? Math.min(Math.max(dtS, 0), PREVIEW_MAX_FRAME_S) : 0;
  turn.swayS = (turn.swayS + step) % PREVIEW_SWAY_PERIOD_S;
  turn.offset *= Math.exp(-PREVIEW_RETURN_RATE * step);
  if (Math.abs(turn.offset) < 1e-4) turn.offset = 0;
}

/** Another class has another front view: the drawn yaw stays, the difference eases away. */
export function changeFront(turn: TurnState, pose: Pick<PreviewPose, 'yaw' | 'sway'>): void {
  const drawn = turnYaw(turn);
  turn.front = pose.yaw;
  turn.sway = pose.sway;
  turn.offset = 0;
  turn.offset = wrapAngle(drawn - turnYaw(turn));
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

/**
 * M4.14: sets the preview camera for a canvas of `width` × `height` px; `middleX` (m) is what it
 * aims at sideways (only the narrow window canvas needs it).
 */
export function placePreviewCamera(
  camera: PerspectiveCamera,
  width: number,
  height: number,
  place: PreviewFraming,
  middleX = 0,
): void {
  const framing = PREVIEW_FRAMINGS[place];
  const x = place === 'window' ? middleX : 0;
  camera.aspect = width / height;
  const distance = previewCameraDistance(
    camera.aspect,
    PREVIEW_FOV_DEG,
    framing.frameHeight,
    framing.frameWidth,
  );
  camera.position.set(
    x,
    framing.targetY + distance * Math.sin(CAMERA_ELEVATION),
    distance * Math.cos(CAMERA_ELEVATION),
  );
  camera.lookAt(x, framing.targetY, 0);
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

/** One light of the preview rig (`#rrggbb`, three.js intensity). */
export interface PreviewLight {
  readonly color: string;
  readonly intensity: number;
}

/**
 * The preview's lights: sky/ground fill, warm key from the front left, cool rim behind and (M4.14)
 * a low warm fill from the front right, so black cloth keeps its folds.
 */
export interface PreviewLights {
  readonly hemisphere: {
    readonly sky: string;
    readonly ground: string;
    readonly intensity: number;
  };
  readonly key: PreviewLight;
  readonly rim: PreviewLight;
  readonly fill: PreviewLight;
}

/** The M4.3 rig (no tone mapping): used without an environment. */
export const PREVIEW_LIGHTS_UNTONED: PreviewLights = {
  hemisphere: { sky: '#dfe8ff', ground: '#5a4a38', intensity: 1.3 },
  key: { color: '#fff1d6', intensity: 2.4 },
  rim: { color: '#9fc4ff', intensity: 1.4 },
  fill: { color: '#ffd9a8', intensity: 0.8 },
};

/** Cool rim colour of the tone-mapped rig (the world has no rim light). */
const PREVIEW_RIM_COLOR = '#a9c8ff';
/** Key = the world sun scaled by this (the figure is lit closer and from the front). */
const PREVIEW_KEY_FACTOR = 0.9;
/** Rim intensity relative to the key. */
const PREVIEW_RIM_FACTOR = 0.55;
/** Hemisphere fill relative to the world's (the lobby art is darker than the open world). */
const PREVIEW_FILL_FACTOR = 1.15;
/** Ground bounce colour of the fill: the lit, warm stone of the platform. */
const PREVIEW_FILL_GROUND = '#8a7658';
/** M4.14: the low front fill, colour and intensity relative to the key. */
const PREVIEW_FRONT_FILL_COLOR = '#ffd9a8';
const PREVIEW_FRONT_FILL_FACTOR = 0.4;

/**
 * Lights matching the world's tone (M4.3.1 §6.6): warm key = the world sun, sky fill = the world
 * hemisphere sky, a cool rim; the untoned M4.3 rig without an environment. Pure.
 */
export function previewLights(environment: EnvironmentVisuals | null): PreviewLights {
  if (!environment) return PREVIEW_LIGHTS_UNTONED;
  const { sun, hemisphere } = environment.lighting;
  const key = sun.intensity * PREVIEW_KEY_FACTOR;
  return {
    hemisphere: {
      sky: hemisphere.sky,
      ground: PREVIEW_FILL_GROUND,
      intensity: hemisphere.intensity * PREVIEW_FILL_FACTOR,
    },
    key: { color: sun.color, intensity: key },
    rim: { color: PREVIEW_RIM_COLOR, intensity: key * PREVIEW_RIM_FACTOR },
    fill: { color: PREVIEW_FRONT_FILL_COLOR, intensity: key * PREVIEW_FRONT_FILL_FACTOR },
  };
}

/**
 * Colour pipeline (sRGB, tone mapping and exposure of the world) and the light rig of the preview
 * scene. Returns the added lights. Works with any renderer-like object (tests pass a stub).
 */
export function setupPreviewLighting(
  renderer: WebGLRenderer,
  scene: Scene,
  environment: EnvironmentVisuals | null,
): {
  hemisphere: HemisphereLight;
  key: DirectionalLight;
  rim: DirectionalLight;
  fill: DirectionalLight;
} {
  applyColorPipeline(renderer, environment);
  const lights = previewLights(environment);
  const hemisphere = new HemisphereLight(
    lights.hemisphere.sky,
    lights.hemisphere.ground,
    lights.hemisphere.intensity,
  );
  const key = new DirectionalLight(lights.key.color, lights.key.intensity);
  key.position.set(-2.5, 4, 3.5);
  const rim = new DirectionalLight(lights.rim.color, lights.rim.intensity);
  rim.position.set(2.5, 2.5, -3.5);
  const fill = new DirectionalLight(lights.fill.color, lights.fill.intensity);
  fill.position.set(1.6, 0.5, 3);
  scene.add(hemisphere, key, rim, fill);
  return { hemisphere, key, rim, fill };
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
  renderer.setPixelRatio(previewPixelRatio(window.devicePixelRatio, options.pixelRatioCap));

  const canvas = renderer.domElement;
  canvas.className = 'character-preview__canvas';
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', options.label);
  container.append(canvas);

  // Scene: lights, pedestal (disc + glow ring + floor halo), turntable with the figure.
  const scene = new Scene();
  const camera = new PerspectiveCamera(PREVIEW_FOV_DEG, 1, 0.1, 50);
  // Same colour pipeline and light tone as the world (M4.3.1 §6.6), set before the first frame.
  setupPreviewLighting(renderer, scene, defaultEnvironment());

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
    // M4.14: faint in the lobby, where the key art already paints a rune ring under the figure.
    opacity: place === 'lobby' ? 0.14 : 0.6,
    blending: AdditiveBlending,
    depthWrite: false,
  });
  const ring = new Mesh(ringGeometry, ringMaterial);
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.01;

  const halo = radialTexture(haloAlpha);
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
  // M4.14: soft contact shadow under the figure and a darker one under each foot (GLB foot joints).
  const shade = radialTexture(contactAlpha);
  const shadeGeometry = new CircleGeometry(1, 32);
  shadeGeometry.rotateX(-Math.PI / 2);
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
    const mesh = new Mesh(shadeGeometry, material);
    mesh.scale.set(radiusX, 1, radiusZ);
    mesh.position.y = y;
    // After the additive ring and halo: it darkens them too.
    mesh.renderOrder = 1;
    return mesh;
  };
  const bodyShade = blob(bodyShadeMaterial, 0.62, 0.5, 0.012);
  const footShades = FOOT_JOINTS.map(() => blob(footShadeMaterial, 0.2, 0.22, 0.014));
  for (const mesh of [bodyShade, ...footShades]) mesh.visible = false;
  turntable.add(bodyShade, ...footShades);
  // The lobby art paints a rune platform under the figure, so the dark pedestal disc stays out
  // of the scene (it covered the platform); only the glow ring and the soft halo are drawn.
  scene.add(haloMesh, ring, turntable);
  const ownGeometries = [pedestalGeometry, ringGeometry, haloGeometry, shadeGeometry];
  const ownMaterials = [
    pedestalMaterial,
    ringMaterial,
    haloMaterial,
    bodyShadeMaterial,
    footShadeMaterial,
  ];

  const catalog = options.catalog === undefined ? renderCatalog() : options.catalog;
  const registry = options.registry ?? sharedAssetRegistry();
  const items = options.items === undefined ? bakedItemCatalog() : options.items;
  const models = options.models ?? true;
  if (models) registry.prefetch('lobby');
  let model: CharacterFigure | null = null;
  let pose = PREVIEW_POSES.attack_melee;
  const turn: TurnState = {
    front: pose.yaw,
    sway: pose.sway,
    swayS: 0,
    offset: 0,
    held: false,
  };
  let elapsedS = 0;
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
  const placeShades = (): void => {
    // M4.15: no shadow under the empty pedestal while the first model loads.
    bodyShade.visible = figureShown && model?.bodyShown === true;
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

  const draw = (): void => {
    turntable.rotation.y = turnYaw(turn);
    placeShades();
    renderer.render(scene, camera);
  };

  const frame = (nowMs: number): void => {
    if (!canvas.isConnected) {
      update();
      return;
    }
    if (!frameDue(nowMs, lastFrameMs, options.maxFps)) return;
    const dtS =
      lastFrameMs === null
        ? 0
        : Math.min(Math.max((nowMs - lastFrameMs) / 1000, 0), PREVIEW_MAX_FRAME_S);
    lastFrameMs = nowMs;
    elapsedS += dtS;
    if (!reducedMotion && !still) stepTurn(turn, dtS);
    if (!reducedMotion && !still) {
      model?.update(dtS, nowMs, { walkedM: 0, moving: false, full: true, idleTimeS: elapsedS });
    }
    draw();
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
    placePreviewCamera(camera, width, height, place, pose.middleX);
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
    canvas.setPointerCapture(event.pointerId);
    drag = { pointerId: event.pointerId, startX: event.clientX, startOffset: turn.offset };
    turn.held = true;
    canvas.classList.add('character-preview__canvas--dragging');
    update();
  };
  const onPointerMove = (event: PointerEvent): void => {
    if (drag === null || event.pointerId !== drag.pointerId) return;
    turn.offset = dragAngle(drag.startOffset, event.clientX - drag.startX, canvas.clientWidth);
    if (!looping) draw();
  };
  const onPointerEnd = (event: PointerEvent): void => {
    if (drag === null || event.pointerId !== drag.pointerId) return;
    if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    drag = null;
    canvas.classList.remove('character-preview__canvas--dragging');
    update();
  };
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerEnd);
  canvas.addEventListener('pointercancel', onPointerEnd);
  canvas.addEventListener('lostpointercapture', onPointerEnd);

  if (!resizeObserver) onWindowResize();

  const findFeet = (): void => {
    feet = FOOT_JOINTS.map((name) => model?.root.getObjectByName(name));
  };

  /** See `CharacterPreview.faceFront`. */
  const faceFront = (now: boolean): void => {
    if (drag !== null) return;
    turn.held = false;
    if (now) turn.swayS = 0;
    // Without a loop there is nothing to ease.
    if (now || reducedMotion || still) turn.offset = 0;
  };
  /** The shown character and look: another one is looked at from the front. */
  let shown = '';

  return {
    show(subject) {
      if (disposed) return;
      figureShown = subject !== null;
      if (subject === null) {
        if (model) model.root.visible = false;
      } else {
        const look = resolveLook(
          catalog,
          subject.classId,
          subject.color,
          subject.appearance ?? {},
          subject.equipped,
          piecesOfWorn(subject.worn, subject.classId, catalog?.visuals.wardrobe, items),
        );
        pose = PREVIEW_POSES[look.attackClip];
        changeFront(turn, pose);
        if (width > 0 && height > 0) {
          placePreviewCamera(camera, width, height, place, pose.middleX);
        }
        // Another weapon or other clothes (character window) leave the view as the player turned it.
        const next = JSON.stringify([subject.classId, look.appearance]);
        if (next !== shown) faceFront(shown === '');
        shown = next;
        if (model) {
          model.setLook(look);
          model.root.visible = true;
        } else {
          model = new CharacterFigure(look, {
            registry,
            catalog,
            models,
            showWeapon: true,
            // M4.15: the first model fades in (the pawn is never drawn); a still picture shows it at once.
            fade: () => !reducedMotion && !still,
            // The GLB swapped in: redraw (the loop may be stopped with reduced motion).
            onModelChange: () => {
              findFeet();
              update();
            },
          });
          findFeet();
          turntable.add(model.root);
        }
      }
      update();
    },
    setLabel(label) {
      if (!disposed) canvas.setAttribute('aria-label', label);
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
      for (const geometry of ownGeometries) geometry.dispose();
      for (const material of ownMaterials) material.dispose();
      halo.dispose();
      shade.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    },
  };
}
