/**
 * World input (M2 §7.1, M3 §7, M4.8 §4): left click on the ground -> walk there; left click on a
 * living mob -> select it and auto-attack (setting `controls.clickAttack`: `instant`, or
 * `second_click` = only a click on the already selected mob attacks); left click on a player or a
 * dead mob -> select only; left click on a ground drop (M5 §10.6) -> pickup; right click (no drag)
 * on an entity -> `interact` (picks up a ground drop, talks to a person, otherwise selects); left click
 * on a person (M6) -> `interact` too; a bound `attack` key or the attack slot ->
 * auto-attack the target; Tab -> next nearest mob; `X` -> stop (M4.6, was `S`); `V` (`sit`) -> sit down or
 * stand up; right-drag or Q/E (←/→) -> orbit the camera (360°). The click rules are the pure
 * `click-intent.ts`; the app classifies the picked entity (`classify`).
 * M4.6: W/A/S/D (`move_*` hold actions) steer relative to the camera: the app polls `moveAxes()`
 * every frame and is told at once when the held set changes (`moveKeysChanged`). The ground is the plane y = 0
 * (terrain heights are cosmetic); M6.2: the terrain itself when the target gives `groundHeight`
 * (ray-marched, `groundPointFromRay`). Clicks on HUD panels never reach the canvas; only clicks whose
 * target is the canvas itself count, except (M5 × M4.8) a right press on a ground-drop label in the
 * label layer (`data-loot-id`): a right click on it interacts with the drop (pickup), a right drag
 * from it turns the camera and the browser menu stays closed; and (M4.13) a press on an empty HUD area
 * that lets the mouse through (`world-through.ts`, the chat's message list), which acts like one on
 * the canvas under it. Esc has its own capture-phase handler (`escape-key.ts`).
 * M4.5: the keys come from the key binding registry (`keymap.ts`, settings `controls.bindings`)
 * through the pure router in `world-keys.ts`; new actions: run (hold/toggle), zone map, minimap
 * zoom.
 * Fingers (`pointerType` `touch`): tap = left click, a rest = what is this, two fingers = camera (`touch-gestures.ts`), a
 * moving finger at the lower left = the stick (`touch-stick.ts`), which steers like the movement keys.
 * The pure parts (ray/plane math, throttle, key routing) are exported for tests.
 */
import { Raycaster, Vector2, type Camera, type Ray } from 'three';
import { HOLD_MS } from '../ui/drag/contracts';
import { LATE_CLICK_MS, swallowClick } from '../ui/drag/late-click';
import { LOOT_LABEL_ID_ATTRIBUTE, isClick } from '../util/targeting';
import { isWorldThrough } from './world-through';
import type { ClickAttackMode } from '../settings/settings-schema';
import {
  leftClickIntent,
  rightClickIntent,
  type ClickIntent,
  type ClickedEntity,
} from './click-intent';
import { isKeyboardWidget } from './keyboard-focus';
import { hotbarSlotOfAction, type KeyActionId, type KeyBindings } from './keymap';
import { NO_MOVE_AXES, hasMove, moveAxesOf, type MoveAxes } from './steer-keys';
import { TouchGestures, holdRule } from './touch-gestures';
import { worldStick } from './touch-stick';
import { WorldKeys, pitchDirection, yawDirection, type HoldChanges } from './world-keys';

export interface GroundHit {
  x: number;
  z: number;
}

/**
 * Intersection of a ray with the ground plane y = 0, or null when the ray does not point down
 * towards it (horizon, sky) or the result is not finite.
 */
function planePointFromRay(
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

/** Ray-march step along the ray (m) and bisection rounds of the terrain pick (M6.2 §10.3). */
export const GROUND_MARCH_STEP_M = 1;
const GROUND_BISECT_STEPS = 14;
/** Longest ray the terrain pick marches (m); beyond it the y = 0 plane answers. */
export const GROUND_MARCH_MAX_M = 1600;
/** A ray that climbed this high above the ground without a hit never comes back down (m). */
const GROUND_MARCH_CEILING_M = 700;

/**
 * The ground point under a ray. Without `heightAt` the plane y = 0 (M2 §7.1). M6.2 (ADR 0039 §3):
 * with the terrain's `heightAt` the ray is marched in `GROUND_MARCH_STEP_M` steps until it dips
 * below the terrain, then refined by bisection, so a click on a slope hits the slope; a ray that
 * never meets the terrain within `GROUND_MARCH_MAX_M` (or starts below it) falls back to the plane.
 */
export function groundPointFromRay(
  origin: { x: number; y: number; z: number },
  direction: { x: number; y: number; z: number },
  heightAt?: (x: number, z: number) => number,
): GroundHit | null {
  if (!heightAt) return planePointFromRay(origin, direction);
  const length = Math.hypot(direction.x, direction.y, direction.z);
  if (!(length > 1e-9) || !Number.isFinite(length)) return null;
  const dx = direction.x / length;
  const dy = direction.y / length;
  const dz = direction.z / length;
  const above = (t: number) => origin.y + dy * t - heightAt(origin.x + dx * t, origin.z + dz * t);
  if (!(above(0) > 0)) return planePointFromRay(origin, direction);
  let previous = 0;
  for (let t = GROUND_MARCH_STEP_M; t <= GROUND_MARCH_MAX_M; t += GROUND_MARCH_STEP_M) {
    const gap = above(t);
    if (gap <= 0) {
      let low = previous;
      let high = t;
      for (let i = 0; i < GROUND_BISECT_STEPS; i++) {
        const mid = (low + high) / 2;
        if (above(mid) > 0) low = mid;
        else high = mid;
      }
      const x = origin.x + dx * high;
      const z = origin.z + dz * high;
      return Number.isFinite(x) && Number.isFinite(z) ? { x, z } : null;
    }
    if (dy >= 0 && gap > GROUND_MARCH_CEILING_M) break;
    previous = t;
  }
  return planePointFromRay(origin, direction);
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

/** Least radius of anything on the screen for a finger (px): half of the 44 px every button has. */
export const FINGER_REACH_PX = 22;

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

/**
 * M5 × M4.8: entity id of the ground-drop label (`data-loot-id`, `render/loot.ts`) that contains
 * `eventTarget` inside `viewport`, else null. Duck typed (`closest`) so node tests can fake it.
 */
export function lootLabelIdOf(
  eventTarget: EventTarget | null,
  viewport: Pick<HTMLElement, 'contains'>,
): number | null {
  const node = eventTarget as Partial<Pick<Element, 'closest'>> | null;
  if (!node || typeof node.closest !== 'function') return null;
  const label = node.closest(`[${LOOT_LABEL_ID_ATTRIBUTE}]`);
  if (!label || !viewport.contains(label)) return null;
  const id = Number(label.getAttribute(LOOT_LABEL_ID_ATTRIBUTE));
  return Number.isInteger(id) && id > 0 ? id : null;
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
  /**
   * M6.2 (§10.3): terrain surface height (`WorldView.heightAt`); clicks are ray-marched against it.
   * Absent = the plane y = 0 (before M6.2).
   */
  groundHeight?(x: number, z: number): number;
  /** The world accepts input (the player is in the world). */
  enabled(): boolean;
  /** Walk to a ground point (already throttled). */
  moveTo(x: number, z: number): void;
  stop(): void;
  /** Turns the camera (radians are computed by the rig). */
  rotateByPixels(dx: number): void;
  /** Tilts the camera by vertical right-drag pixels (radians are computed by the rig). */
  tiltByPixels(dy: number): void;
  /** Two fingers went apart or together: the distance of the camera times `factor` (the rig keeps its limits). */
  zoomBy(factor: number): void;
  /**
   * Entity under a point in normalised device coordinates, or null (M3); people included (M6). `reachPx` = least radius
   * of a thing on the screen: a finger hits less exactly (`FINGER_REACH_PX`), a mouse gives none.
   */
  pick(ndcX: number, ndcY: number, reachPx?: number): number | null;
  /**
   * M4.8: kind of a picked entity from the zone state (mob, other player, own character) and
   * whether it is dead; null when it is not known (then the click falls through to the ground).
   */
  classify(entityId: number): ClickedEntity | null;
  /** The current target (M4.8 `second_click`: a click on it attacks). */
  targetId(): number | null;
  /** M4.8 setting `controls.clickAttack` (read on every click). */
  clickAttackMode(): ClickAttackMode;
  /** Select an entity as the target (left click on a player or a dead mob). */
  select(entityId: number): void;
  /** Auto-attack an entity (left click on a mob) or, with null, the current target (`F`). */
  attack(entityId: number | null): void;
  /**
   * M4.8: right click without dragging on an entity (`App.interact`): picks up a ground drop
   * (M5), talks to a person (M6, also the left click), otherwise selects it.
   */
  interact(entityId: number): void;
  /**
   * M6.7: a finger rests on something (docs/modules/client-touch.md): its name, or the menu of a player. Letting go is no
   * tap then. `at` = client px. Selecting a creature or a player goes through `select`.
   */
  held?(entity: ClickedEntity, at: { readonly x: number; readonly y: number }): void;
  /** M5 §10.6: left click on a ground drop picks it up (`App.pickupAt`). */
  pickup(entityId: number): void;
  /** M4.8 `sit`: sit down or stand up (the server decides, `sit_state` answers). */
  toggleSit(): void;
  /** Tab: cycle to the next nearest alive mob. */
  tabTarget(): void;
  /** C: open or close the character stats panel (M4). */
  toggleStats(): void;
  /** M4.5: an overlay (zone map, panel) is open: held keys and the camera rest. */
  overlayOpen(): boolean;
  /** M4.14: the world map is open: only the `map` key is processed (it closes the map). */
  mapOpen(): boolean;
  /** M4.5 `map`: open or close the zone map. */
  toggleMap(): void;
  /** M4.5 `minimap_zoom_in` (+1) / `minimap_zoom_out` (-1). */
  zoomMinimap(steps: number): void;
  /** M4.5: a `run_hold` key was pressed or released (also on window blur). */
  runHoldChanged(held: boolean): void;
  /** M4.5 `run_toggle`: flip "always run". */
  toggleRun(): void;
  /**
   * M4.6: the set of held movement keys changed (press, release, window blur, overlay), or the stick did: poll
   * `moveAxes()` now instead of waiting for the next frame.
   */
  moveKeysChanged(): void;
  /** M7 `hotbar_1`…`hotbar_5`: activate action bar slot `slot` (0-based). */
  hotbar?(slot: number): void;
  /** M7 `skill_book` (K): open or close the skill book. */
  toggleSkillBook?(): void;
  /** M7 `target_attacker` (T): select the nearest mob attacking the own character. */
  targetAttacker?(): void;
}

export interface WorldInput {
  /** `camera_left`/`camera_right` rotation direction of the keys held now (+1, -1 or 0). */
  yawDirection(): number;
  /** `camera_tilt_up`/`camera_tilt_down` direction of the keys held now (-1, +1 or 0). */
  pitchDirection(): number;
  /** A `run_hold` key is held now. */
  runHeld(): boolean;
  /**
   * M4.6: direction of the held `move_*` keys (opposite keys cancel), else of the stick; 0/0 while the world input is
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
  let drag: {
    pointerId: number;
    lastX: number;
    lastY: number;
    travel: number;
    /** The press started on a ground-drop label (its drop id), else null. */
    lootId: number | null;
  } | null = null;

  const touch = new TouchGestures();
  /** The newest event of the finger that may rest, and the canvas under it. */
  let resting: { event: PointerEvent; readonly canvas: HTMLCanvasElement } | null = null;
  let restTimer: ReturnType<typeof setTimeout> | undefined;
  /** The finger whose `touchstart` comes next. */
  let newest: { readonly event: PointerEvent; readonly canvas: HTMLCanvasElement } | null = null;
  /** Fingers on the glass, as the last touch event of the world said. */
  let onGlass = 0;

  const canvasOf = (eventTarget: EventTarget | null): HTMLCanvasElement | null => {
    if (eventTarget instanceof HTMLCanvasElement) {
      return viewport.contains(eventTarget) ? eventTarget : null;
    }
    return isWorldThrough(eventTarget) ? viewport.querySelector('canvas') : null;
  };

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
    const heightAt = target.groundHeight
      ? (x: number, z: number) => target.groundHeight!(x, z)
      : undefined;
    return groundPointFromRay(ray.origin, ray.direction, heightAt);
  };

  /** The classified entity under the pointer (null: none, or not in the zone state). */
  const entityAt = (event: PointerEvent, canvas: HTMLCanvasElement): ClickedEntity | null => {
    const point = ndcOf(event, canvas);
    if (!point) return null;
    const id =
      event.pointerType === 'touch'
        ? target.pick(point.x, point.y, FINGER_REACH_PX)
        : target.pick(point.x, point.y);
    return id === null ? null : target.classify(id);
  };

  const dispatch = (intent: ClickIntent) => {
    switch (intent.kind) {
      case 'move':
        send(throttle.offer({ x: intent.x, z: intent.z }, performance.now()));
        schedule();
        break;
      case 'select':
        target.select(intent.id);
        break;
      case 'attack':
        // A click still waiting in the throttle would walk away from the attacked mob.
        throttle.clear();
        target.attack(intent.id);
        break;
      case 'interact':
        // Interacting with a drop picks it up (App.interact → pickupAt), with a person walks there: like
        // `pickup`, a click still waiting in the throttle would walk away from it.
        if (['loot', 'npc'].includes(target.classify(intent.id)?.kind ?? '')) throttle.clear();
        target.interact(intent.id);
        break;
      case 'pickup':
        // A click still waiting in the throttle would walk away from the drop.
        throttle.clear();
        target.pickup(intent.id);
        break;
      case 'none':
        break;
    }
  };

  /** A left click, or the tap of a finger. */
  const leftClick = (event: PointerEvent, canvas: HTMLCanvasElement) => {
    const entity = entityAt(event, canvas);
    // The ground ray is only needed when no entity was hit. Whoever holds the stick walks by it.
    const ground = entity === null && !worldStick.held ? groundHit(event, canvas) : null;
    dispatch(leftClickIntent(entity, ground, target.targetId(), target.clickAttackMode()));
  };

  /** The finger has rested on the same place for `HOLD_MS`. */
  const rested = (nowMs: number) => {
    const { event, canvas } = resting ?? {};
    if (!event || !canvas || touch.due(nowMs) === null || !target.enabled()) return;
    const entity = entityAt(event, canvas);
    const rule = holdRule(entity);
    if (!entity || !rule) return;
    touch.answer();
    if (rule.select) target.select(entity.id);
    if (rule.tell) target.held?.(entity, { x: event.clientX, y: event.clientY });
  };
  /** Only while a finger is on the world: another one presses a button, and this one just rested meanwhile. */
  const onOtherFinger = (event: PointerEvent) => {
    if (event.pointerType === 'touch' && !canvasOf(event.target)) touch.otherFinger();
  };
  const forgetFingers = () => {
    touch.clear();
    worldStick.release();
  };
  const fingerDown = (event: PointerEvent, canvas: HTMLCanvasElement) => {
    // The only finger on the glass: one still counted was never reported as lifted, and with it no tap would be a tap.
    // While others are there `onTouch` decides: the thumb must not lose the stick because of what a browser calls first.
    if (event.isPrimary && onGlass === 0) forgetFingers();
    newest = { event, canvas };
    const { pointerId, clientX: x, clientY: y, timeStamp } = event;
    // Not over the empty part of the chat.
    const inArea = event.target === canvas && worldStick.covers(x, y);
    const first = touch.down(pointerId, x, y, timeStamp, inArea);
    canvas.setPointerCapture(pointerId);
    window.addEventListener('pointerdown', onOtherFinger, true);
    // A thumb beside a finger that rests: that one goes on resting.
    if (!first && touch.count === 1) return;
    clearTimeout(restTimer);
    resting = first ? { event, canvas } : null;
    // The clock of the timer may be a little behind that of the events.
    const dueMs = timeStamp + HOLD_MS;
    if (resting) restTimer = setTimeout(() => rested(Math.max(dueMs, performance.now())), HOLD_MS);
  };
  const fingerMove = (event: PointerEvent) => {
    const { pointerId, clientX, clientY } = event;
    if (resting?.event.pointerId === pointerId) resting.event = event;
    const move = touch.move(pointerId, clientX, clientY);
    if (move && 'from' in move && target.enabled()) {
      if (touch.count === 0) fingersGone();
      // As with a movement key: a click still waiting in the throttle would cancel it.
      throttle.clear();
      endWriting();
      worldStick.begin(pointerId, move.from);
    }
    worldStick.move(pointerId, clientX, clientY);
    if (!move || 'from' in move || !target.enabled()) return;
    if (move.dx !== 0) target.rotateByPixels(move.dx);
    if (move.dy !== 0) target.tiltByPixels(move.dy);
    if (move.zoom !== undefined && move.zoom !== 1) target.zoomBy(move.zoom);
  };
  const fingerUp = (event: PointerEvent) => {
    worldStick.release(event.pointerId);
    const was = touch.up(event.pointerId, event.timeStamp, event.type !== 'pointerup');
    // The hold may have opened a menu under the finger, and a browser sends its click there.
    if (was === 'told') swallowClick(window, LATE_CLICK_MS);
    if (touch.count === 0) fingersGone();
    const canvas = was === 'tap' && target.enabled() ? canvasOf(event.target) : null;
    if (!canvas) return;
    leftClick(event, canvas);
    endWriting();
  };
  /** Safari leaves the focus in the text field, and with it the keyboard over half of the page. */
  const endWriting = () => {
    if (typeof document !== 'undefined' && isTypingTarget(document.activeElement))
      (document.activeElement as HTMLElement).blur();
  };
  const fingersGone = () => {
    clearTimeout(restTimer);
    resting = null;
    window.removeEventListener('pointerdown', onOtherFinger, true);
  };

  const onPointerDown = (event: PointerEvent) => {
    const canvas = canvasOf(event.target);
    if (event.pointerType === 'touch') {
      if (canvas && target.enabled()) fingerDown(event, canvas);
      return;
    }
    if (!canvas) {
      // M5 × M4.8: a right press on a drop label (the label stops left presses itself).
      const lootId = event.button === 2 ? lootLabelIdOf(event.target, viewport) : null;
      if (lootId === null || !target.enabled()) return;
      drag = {
        pointerId: event.pointerId,
        lastX: event.clientX,
        lastY: event.clientY,
        travel: 0,
        lootId,
      };
      (event.target as Partial<Pick<Element, 'setPointerCapture'>>).setPointerCapture?.(
        event.pointerId,
      );
      return;
    }
    if (!target.enabled()) return;
    if (event.button === 0) {
      leftClick(event, canvas);
    } else if (event.button === 2) {
      drag = {
        pointerId: event.pointerId,
        lastX: event.clientX,
        lastY: event.clientY,
        travel: 0,
        lootId: null,
      };
      canvas.setPointerCapture(event.pointerId);
    }
  };
  const onPointerMove = (event: PointerEvent) => {
    if (touch.has(event.pointerId)) {
      fingerMove(event);
      return;
    }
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
    if (touch.has(event.pointerId)) {
      fingerUp(event);
      return;
    }
    if (!drag || event.pointerId !== drag.pointerId) return;
    const click = event.type === 'pointerup' && isClick(drag.travel);
    const { lootId } = drag;
    drag = null;
    if (lootId !== null) {
      // A right click on a drop label interacts with that drop (the label sits above the sack).
      if (click && target.enabled()) dispatch(rightClickIntent(target.classify(lootId), false));
      return;
    }
    // M4.8: a right click without dragging on an entity interacts with it (never attacks).
    const canvas = click ? canvasOf(event.target) : null;
    if (!canvas || !target.enabled()) return;
    dispatch(rightClickIntent(entityAt(event, canvas), !click));
  };
  // Right button turns the camera; the browser menu would only get in the way on the canvas and on
  // a drop label (a right click there picks the drop up).
  const onContextMenu = (event: MouseEvent) => {
    if (canvasOf(event.target) || lootLabelIdOf(event.target, viewport) !== null) {
      event.preventDefault();
    }
  };

  // Safari obeys the capture only from the next movement on: a finger that did not move is lifted where it came down,
  // on the chat and not on the canvas. What the viewport has heard is not counted any more here.
  const onHudPointerUp = (event: PointerEvent) => {
    if (touch.has(event.pointerId)) onPointerUp(event);
  };
  // M4.13: the HUD is not inside `viewport`; a press on an empty area of it arrives at the window.
  // A right drag then goes on through the pointer capture of the canvas.
  const onHudPointerDown = (event: PointerEvent) => {
    if (!isWorldThrough(event.target)) return;
    onPointerDown(event);
    if (!touch.has(event.pointerId)) return;
    // From the first finger on the chat on; a second call adds nothing.
    window.addEventListener('pointerup', onHudPointerUp);
    window.addEventListener('pointercancel', onHudPointerUp);
  };
  // Without the browser's own mouse action: a double click would select a word of the nearest line and
  // every press would focus the list. The focus still leaves a text field, as on the canvas.
  const onHudMouseDown = (event: MouseEvent) => {
    if (!isWorldThrough(event.target)) return;
    event.preventDefault();
    if (typeof document === 'undefined') return;
    (document.activeElement as Partial<HTMLElement> | null)?.blur?.();
  };
  const onHudContextMenu = (event: MouseEvent) => {
    if (isWorldThrough(event.target)) event.preventDefault();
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
      case 'sit':
        target.toggleSit();
        break;
      case 'skill_book':
        target.toggleSkillBook?.();
        break;
      case 'target_attacker':
        target.targetAttacker?.();
        break;
      default: {
        // M7: action bar slots 1–5.
        const slot = hotbarSlotOfAction(action);
        if (slot !== null) {
          target.hotbar?.(slot);
          break;
        }
        // `hold` actions (run_hold, camera_*) are polled or reported through runHoldChanged.
        break;
      }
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
  const moveAxes = () => {
    if (!active()) return NO_MOVE_AXES;
    const held = moveAxesOf((id) => keys.holding(id));
    return hasMove(held) ? held : worldStick.axes;
  };
  // `touches` knows who is on the glass, also when Safari does not say that a finger was lifted: nobody runs on without a
  // thumb, and a finger that is alone is alone.
  const onTouch = ({ type, touches }: TouchEvent) => {
    onGlass = touches.length;
    if (onGlass === 0) worldStick.release();
    if (type !== 'touchstart') return;
    const down = newest;
    newest = null;
    if (onGlass > 1 || !touch.hasOther(down?.event.pointerId)) return;
    forgetFingers();
    if (down) fingerDown(down.event, down.canvas);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const decision = keys.keyDown(
      {
        code: event.code,
        repeat: event.repeat,
        ctrlKey: event.ctrlKey,
        altKey: event.altKey,
        metaKey: event.metaKey,
        typing: isTypingTarget(event.target),
        widget: isKeyboardWidget(event.target),
      },
      { enabled: target.enabled(), mapOpen: target.mapOpen() },
    );
    if (decision.preventDefault) event.preventDefault();
    holdsChanged(decision);
    for (const action of decision.presses) press(action);
  };
  const onKeyUp = (event: KeyboardEvent) => holdsChanged(keys.keyUp(event.code));
  const onBlur = () => {
    worldStick.release();
    holdsChanged(keys.clear());
  };
  // M4.16: releases can get lost while the tab is hidden or the window changes to full screen.
  const onHidden = () => {
    if (document.hidden) onBlur();
  };
  // M4.7: Enter opens the chat input while WASD is held: release the keys (steer {angle: null}).
  const onFocusIn = (event: FocusEvent) => {
    if (isTypingTarget(event.target)) holdsChanged(keys.textFocus());
  };

  const unwatchStick = worldStick.watch(() => target.moveKeysChanged());
  viewport.addEventListener('touchstart', onTouch, { passive: true });
  viewport.addEventListener('touchend', onTouch);
  viewport.addEventListener('touchcancel', onTouch);
  viewport.addEventListener('pointerdown', onPointerDown);
  viewport.addEventListener('pointermove', onPointerMove);
  viewport.addEventListener('pointerup', onPointerUp);
  viewport.addEventListener('pointercancel', onPointerUp);
  viewport.addEventListener('contextmenu', onContextMenu);
  window.addEventListener('pointerdown', onHudPointerDown);
  window.addEventListener('mousedown', onHudMouseDown);
  window.addEventListener('contextmenu', onHudContextMenu);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlur);
  window.addEventListener('focusin', onFocusIn);
  if (typeof document !== 'undefined') {
    document.addEventListener?.('visibilitychange', onHidden);
    document.addEventListener?.('fullscreenchange', onBlur);
  }

  return {
    yawDirection: () => (active() ? yawDirection((id) => keys.holding(id)) : 0),
    pitchDirection: () => (active() ? pitchDirection((id) => keys.holding(id)) : 0),
    runHeld: () => keys.holding('run_hold'),
    moveAxes,
    cameraRotating: () =>
      active() &&
      ((drag !== null && drag.travel > 0) ||
        touch.turning ||
        keys.holding('camera_left') ||
        keys.holding('camera_right')),
    dispose() {
      if (timer) clearTimeout(timer);
      unwatchStick();
      forgetFingers();
      viewport.removeEventListener('touchstart', onTouch);
      viewport.removeEventListener('touchend', onTouch);
      viewport.removeEventListener('touchcancel', onTouch);
      fingersGone();
      viewport.removeEventListener('pointerdown', onPointerDown);
      viewport.removeEventListener('pointermove', onPointerMove);
      viewport.removeEventListener('pointerup', onPointerUp);
      viewport.removeEventListener('pointercancel', onPointerUp);
      viewport.removeEventListener('contextmenu', onContextMenu);
      window.removeEventListener('pointerdown', onHudPointerDown);
      window.removeEventListener('pointerup', onHudPointerUp);
      window.removeEventListener('pointercancel', onHudPointerUp);
      window.removeEventListener('mousedown', onHudMouseDown);
      window.removeEventListener('contextmenu', onHudContextMenu);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focusin', onFocusIn);
      if (typeof document === 'undefined') return;
      document.removeEventListener?.('visibilitychange', onHidden);
      document.removeEventListener?.('fullscreenchange', onBlur);
    },
  };
}
