/**
 * World input (M2 §7.1, M3 §7): left click on an entity -> select it, on the ground -> walk there;
 * right click (no drag) on an entity, `F` or the attack button -> auto-attack; Tab -> next nearest
 * mob; `X` -> stop (M4.6, was `S`); right-drag or Q/E (←/→) -> orbit the camera (360°).
 * M4.6: W/A/S/D (`move_*` hold actions) steer relative to the camera: the app polls `moveAxes()`
 * every frame and is told at once when the held set changes (`moveKeysChanged`). The ground is the plane y = 0
 * (terrain heights are cosmetic). Clicks on HUD panels never reach the canvas; only clicks whose
 * target is the canvas itself count. Esc has its own capture-phase handler (`escape-key.ts`).
 * M4.5: the keys come from the key binding registry (`keymap.ts`, settings `controls.bindings`)
 * through the pure router in `world-keys.ts`; new actions: run (hold/toggle), zone map, minimap
 * zoom.
 * The pure parts (ray/plane math, throttle, key routing) are exported for tests.
 */
import { Raycaster, Vector2, type Camera, type Ray } from 'three';
import { isClick } from '../util/targeting';
import type { KeyActionId, KeyBindings } from './keymap';
import { NO_MOVE_AXES, hasMove, moveAxesOf, type MoveAxes } from './steer-keys';
import { WorldKeys, pitchDirection, yawDirection, type HoldChanges } from './world-keys';

export interface GroundHit {
  x: number;
  z: number;
}

/**
 * Intersection of a ray with the ground plane y = 0, or null when the ray does not point down
 * towards it (horizon, sky) or the result is not finite.
 */
export function groundPointFromRay(
  origin: { x: number; y: number; z: number },
  direction: { x: number; y: number; z: number },
): GroundHit | null {
  if (!(direction.y < -1e-6)) return null;
  const t = -origin.y / direction.y;
  if (!(t >= 0)) return null;
  const x = origin.x + direction.x * t;
  const z = origin.z + direction.z * t;
  return Number.isFinite(x) && Number.isFinite(z) ? { x, z } : null;
}

/** Normalised device coordinates (-1..1, y up) of a client point inside `rect`. */
export function pointerNdc(
  clientX: number,
  clientY: number,
  rect: { left: number; top: number; width: number; height: number },
): { x: number; y: number } | null {
  if (!(rect.width > 0) || !(rect.height > 0)) return null;
  return {
    x: ((clientX - rect.left) / rect.width) * 2 - 1,
    y: -((clientY - rect.top) / rect.height) * 2 + 1,
  };
}

/** Client-side cap below the server's 10 move_to/s (CLIENT_MESSAGE_RATE_LIMITS). */
export const MAX_MOVES_PER_SECOND = 8;

/**
 * At most `perSecond` sends; extra requests inside the interval are coalesced and the latest one
 * goes out when the interval has passed ("latest click wins"). Pure: time is passed in.
 */
export class Throttle<T> {
  private readonly intervalMs: number;
  private lastSentMs = Number.NEGATIVE_INFINITY;
  private pending: { value: T } | null = null;

  constructor(perSecond: number = MAX_MOVES_PER_SECOND) {
    this.intervalMs = 1000 / perSecond;
  }

  /** Returns the value if it may be sent now; otherwise keeps it as the pending one (null). */
  offer(value: T, nowMs: number): T | null {
    if (nowMs - this.lastSentMs >= this.intervalMs) {
      this.pending = null;
      this.lastSentMs = nowMs;
      return value;
    }
    this.pending = { value };
    return null;
  }

  /** The pending value if its time has come (then it counts as sent), else null. */
  due(nowMs: number): T | null {
    if (!this.pending || nowMs - this.lastSentMs < this.intervalMs) return null;
    const { value } = this.pending;
    this.pending = null;
    this.lastSentMs = nowMs;
    return value;
  }

  /** Milliseconds until the pending value is due; null when nothing is pending. */
  nextDueInMs(nowMs: number): number | null {
    if (!this.pending) return null;
    return Math.max(0, this.lastSentMs + this.intervalMs - nowMs);
  }

  clear(): void {
    this.pending = null;
  }
}

/** Keys typed into form fields belong to the field, not to the game. */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (typeof HTMLElement === 'undefined' || !(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  );
}

export interface WorldInputTarget {
  /** Camera of the current frame (for the click ray). */
  camera(): Camera | null;
  /** The world accepts input (the player is in the world). */
  enabled(): boolean;
  /** Walk to a ground point (already throttled). */
  moveTo(x: number, z: number): void;
  stop(): void;
  /** Turns the camera (radians are computed by the rig). */
  rotateByPixels(dx: number): void;
  /** Tilts the camera by vertical right-drag pixels (radians are computed by the rig). */
  tiltByPixels(dy: number): void;
  /** Entity under a point in normalised device coordinates, or null (M3). */
  pick(ndcX: number, ndcY: number): number | null;
  /** Select an entity as the target (left click on it). */
  select(entityId: number): void;
  /** Auto-attack an entity (right click on it) or, with null, the current target (`F`). */
  attack(entityId: number | null): void;
  /** Tab: cycle to the next nearest alive mob. */
  tabTarget(): void;
  /** C: open or close the character stats panel (M4). */
  toggleStats(): void;
  /** M4.5: an overlay (zone map, panel) is open: only the `map` key is processed. */
  overlayOpen(): boolean;
  /** M4.5 `map`: open or close the zone map. */
  toggleMap(): void;
  /** M4.5 `minimap_zoom_in` (+1) / `minimap_zoom_out` (-1). */
  zoomMinimap(steps: number): void;
  /** M4.5: a `run_hold` key was pressed or released (also on window blur). */
  runHoldChanged(held: boolean): void;
  /** M4.5 `run_toggle`: flip "always run". */
  toggleRun(): void;
  /**
   * M4.6: the set of held movement keys changed (press, release, window blur, overlay): poll
   * `moveAxes()` now instead of waiting for the next frame.
   */
  moveKeysChanged(): void;
}

export interface WorldInput {
  /** `camera_left`/`camera_right` rotation direction of the keys held now (+1, -1 or 0). */
  yawDirection(): number;
  /** `camera_tilt_up`/`camera_tilt_down` direction of the keys held now (-1, +1 or 0). */
  pitchDirection(): number;
  /** A `run_hold` key is held now. */
  runHeld(): boolean;
  /**
   * M4.6: direction of the held `move_*` keys (opposite keys cancel); 0/0 while the world input is
   * disabled or an overlay is open.
   */
  moveAxes(): MoveAxes;
  /** M4.6: the player turns the camera now (right-drag that moved, or a `camera_left/right` key). */
  cameraRotating(): boolean;
  dispose(): void;
}

/**
 * Binds click-to-move, targeting and the bound keys to the canvas inside `viewport`; `bindings`
 * returns the current key bindings (settings v2, read on every key event).
 */
export function bindWorldInput(
  viewport: HTMLElement,
  target: WorldInputTarget,
  bindings: () => KeyBindings,
): WorldInput {
  const raycaster = new Raycaster();
  const ndc = new Vector2();
  const throttle = new Throttle<GroundHit>();
  const keys = new WorldKeys(bindings);
  let timer: ReturnType<typeof setTimeout> | null = null;
  let drag: { pointerId: number; lastX: number; lastY: number; travel: number } | null = null;

  const canvasOf = (eventTarget: EventTarget | null): HTMLCanvasElement | null =>
    eventTarget instanceof HTMLCanvasElement && viewport.contains(eventTarget) ? eventTarget : null;

  const send = (hit: GroundHit | null) => {
    if (hit && target.enabled()) target.moveTo(hit.x, hit.z);
  };
  const schedule = () => {
    if (timer) return;
    const wait = throttle.nextDueInMs(performance.now());
    if (wait === null) return;
    timer = setTimeout(() => {
      timer = null;
      send(throttle.due(performance.now()));
      schedule();
    }, wait);
  };

  const ndcOf = (event: PointerEvent, canvas: HTMLCanvasElement) =>
    pointerNdc(event.clientX, event.clientY, canvas.getBoundingClientRect());

  const groundHit = (event: PointerEvent, canvas: HTMLCanvasElement): GroundHit | null => {
    const camera = target.camera();
    const point = ndcOf(event, canvas);
    if (!camera || !point) return null;
    raycaster.setFromCamera(ndc.set(point.x, point.y), camera);
    const ray: Ray = raycaster.ray;
    return groundPointFromRay(ray.origin, ray.direction);
  };

  const onPointerDown = (event: PointerEvent) => {
    const canvas = canvasOf(event.target);
    if (!canvas || !target.enabled()) return;
    if (event.button === 0) {
      const point = ndcOf(event, canvas);
      const entity = point ? target.pick(point.x, point.y) : null;
      if (entity !== null) {
        target.select(entity);
        return;
      }
      const hit = groundHit(event, canvas);
      if (!hit) return;
      send(throttle.offer(hit, performance.now()));
      schedule();
    } else if (event.button === 2) {
      drag = { pointerId: event.pointerId, lastX: event.clientX, lastY: event.clientY, travel: 0 };
      canvas.setPointerCapture(event.pointerId);
    }
  };
  const onPointerMove = (event: PointerEvent) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const dx = event.clientX - drag.lastX;
    const dy = event.clientY - drag.lastY;
    drag.travel += Math.abs(dx) + Math.abs(dy);
    drag.lastX = event.clientX;
    drag.lastY = event.clientY;
    if (!target.enabled()) return;
    if (dx !== 0) target.rotateByPixels(dx);
    if (dy !== 0) target.tiltByPixels(dy);
  };
  const onPointerUp = (event: PointerEvent) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const click = event.type === 'pointerup' && isClick(drag.travel);
    drag = null;
    // A right click without dragging on an entity attacks it.
    const canvas = click ? canvasOf(event.target) : null;
    if (!canvas || !target.enabled()) return;
    const point = ndcOf(event, canvas);
    const entity = point ? target.pick(point.x, point.y) : null;
    if (entity !== null) target.attack(entity);
  };
  // Right button turns the camera; the browser menu would only get in the way on the canvas.
  const onContextMenu = (event: MouseEvent) => {
    if (canvasOf(event.target)) event.preventDefault();
  };

  const press = (action: KeyActionId) => {
    switch (action) {
      case 'stop':
        throttle.clear();
        target.stop();
        break;
      case 'attack':
        target.attack(null);
        break;
      case 'tab_target':
        target.tabTarget();
        break;
      case 'character':
        target.toggleStats();
        break;
      case 'map':
        target.toggleMap();
        break;
      case 'minimap_zoom_in':
        target.zoomMinimap(1);
        break;
      case 'minimap_zoom_out':
        target.zoomMinimap(-1);
        break;
      case 'run_toggle':
        target.toggleRun();
        break;
      default:
        // `hold` actions (run_hold, camera_*) are polled or reported through runHoldChanged.
        break;
    }
  };
  const holdsChanged = (changes: HoldChanges) => {
    if (changes.runHoldChanged) target.runHoldChanged(keys.holding('run_hold'));
    if (!changes.moveChanged) return;
    // A movement key wins over a click still waiting in the throttle (it would cancel the keys).
    if (hasMove(moveAxesOf((id) => keys.holding(id)))) throttle.clear();
    target.moveKeysChanged();
  };
  // M4.7: while a text entry (the chat input) has the focus no held key drives the world.
  const typingFocused = () =>
    typeof document !== 'undefined' && isTypingTarget(document.activeElement);
  const active = () => target.enabled() && !target.overlayOpen() && !typingFocused();

  const onKeyDown = (event: KeyboardEvent) => {
    const decision = keys.keyDown(
      {
        code: event.code,
        repeat: event.repeat,
        ctrlKey: event.ctrlKey,
        altKey: event.altKey,
        metaKey: event.metaKey,
        typing: isTypingTarget(event.target),
      },
      { enabled: target.enabled(), overlayOpen: target.overlayOpen() },
    );
    if (decision.preventDefault) event.preventDefault();
    holdsChanged(decision);
    for (const action of decision.presses) press(action);
  };
  const onKeyUp = (event: KeyboardEvent) => holdsChanged(keys.keyUp(event.code));
  const onBlur = () => holdsChanged(keys.clear());
  // M4.7: Enter opens the chat input while WASD is held: release the keys (steer {angle: null}).
  const onFocusIn = (event: FocusEvent) => {
    if (isTypingTarget(event.target)) holdsChanged(keys.textFocus());
  };

  viewport.addEventListener('pointerdown', onPointerDown);
  viewport.addEventListener('pointermove', onPointerMove);
  viewport.addEventListener('pointerup', onPointerUp);
  viewport.addEventListener('pointercancel', onPointerUp);
  viewport.addEventListener('contextmenu', onContextMenu);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlur);
  window.addEventListener('focusin', onFocusIn);

  return {
    yawDirection: () => (active() ? yawDirection((id) => keys.holding(id)) : 0),
    pitchDirection: () => (active() ? pitchDirection((id) => keys.holding(id)) : 0),
    runHeld: () => keys.holding('run_hold'),
    moveAxes: () => (active() ? moveAxesOf((id) => keys.holding(id)) : NO_MOVE_AXES),
    cameraRotating: () =>
      active() &&
      ((drag !== null && drag.travel > 0) ||
        keys.holding('camera_left') ||
        keys.holding('camera_right')),
    dispose() {
      if (timer) clearTimeout(timer);
      viewport.removeEventListener('pointerdown', onPointerDown);
      viewport.removeEventListener('pointermove', onPointerMove);
      viewport.removeEventListener('pointerup', onPointerUp);
      viewport.removeEventListener('pointercancel', onPointerUp);
      viewport.removeEventListener('contextmenu', onContextMenu);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focusin', onFocusIn);
    },
  };
}
