/**
 * Thin glue between the CSS2D nameplates and the pure `layoutLabels` (label-layout.ts). Runs once
 * per frame after the WebGL render and before the CSS2D layer is positioned (`startRenderer`
 * hook): projects every visible nameplate (plus the speech bubble of its owner) with the frame's
 * camera, builds boxes from cached element sizes, lays them out and moves the elements up with
 * the CSS `translate` property (CSS2DRenderer owns `transform`; both compose). The speech bubble
 * gets the same shift as its owner's nameplate, so it stays above it. No box is lifted above the
 * top edge of the label layer (`minTopPx: 0`).
 *
 * Element sizes are read (`offsetWidth/offsetHeight`, unaffected by transforms) when a label is
 * new, when its `sizeKey` changes (HP bar shown, level or name rewritten) and otherwise at most
 * every `MEASURE_INTERVAL_MS`, all reads before any write of the frame.
 *
 * A speech bubble shown this frame for the first time is not in the label layer's DOM yet (the
 * CSS2D render appends it after this hook), so it has no size: it still follows its owner's shift,
 * and for that one frame every known label keeps its previous target, so the neighbours do not
 * start settling down only to rise again when the bubble's box arrives a frame later.
 *
 * Per frame the update allocates nothing in proportion to the labels: the nameplate and bubble
 * refs are owned by the figures, the boxes, the result map and the layout scratch are reused.
 *
 * M4.11 polish: the HUD is drawn over the label layer and is partly translucent (compass, chat,
 * target frame), so a label under a HUD piece made both unreadable. `setOccluders` takes the HUD
 * rectangles (label-layer px, refreshed a few times a second by the app); a label (and its speech
 * bubble) whose drawn box overlaps one gets `LABEL_UNDER_HUD_CLASS`, which fades it (hud.css).
 *
 * M4.14: a plate stands over the head, and seen from above the head is the middle of the figure.
 * From `PLATE_LIFT_FROM` the plates of players and creatures (`bodyRadiusM`) move up the screen,
 * at 90° by the whole projected body or ring radius, so the figure stays visible. The offset
 * follows the camera directly (no easing); the declutter works on the moved boxes.
 *
 * Crowds: a plate with `crowd` (another player, a bot) climbs at most `CROWD_CLIMB_PX`; without room there it
 * fades out (`LABEL_NO_ROOM_CLASS`) and comes back when there is one. Shown plates keep their place against
 * hidden ones, so names do not flicker. The target and a character that speaks are always named.
 *
 * M6: a plate with `slide` (people one can talk to) does not fade under the HUD, it moves to the nearest
 * free place (label-slide.ts); it fades only with the figure itself. The own character with its ring is
 * in the way too: the prompt comes up exactly when the player stands close.
 *
 * M4.20: the layout knows nothing of these moves and stops climbing at the top edge, so at the end the places of all
 * plates are compared (`hideCovered`): of two that would lie over each other the less important one is hidden like a
 * name in a crowd.
 */
import { MathUtils, Matrix4, Object3D, Vector3, type Camera } from 'three';
import { isPhoneMode } from '../input/phone-mode';
import {
  easeShift,
  LABEL_NO_ROOM,
  LABEL_PRIORITY,
  labelSortBias,
  layoutLabels,
  type LabelLayoutOptions,
} from './label-layout';
import { freePlace, overlaps, type Offset, type Rect } from './label-slide';
import { wakeMatrix } from './scene-matrices';

/** How often cached element sizes are refreshed without a `sizeKey` change (ms). */
export const MEASURE_INTERVAL_MS = 500;

/** Class of a label (and its bubble) drawn under a HUD piece (faded by hud.css). */
export const LABEL_UNDER_HUD_CLASS = 'label--under-hud';

/** Class of a plate that has no free place now, in a crowd or under a more important one (faded by hud.css). */
export const LABEL_NO_ROOM_CLASS = 'label--no-room';

/** Is the plate `element` drawn, so that a click may land on it? */
export const isPlateShown = ({ classList }: HTMLElement): boolean =>
  !classList.contains(LABEL_UNDER_HUD_CLASS) && !classList.contains(LABEL_NO_ROOM_CLASS);
/** How far a plate of a crowd climbs over its neighbours (px): two rows of names. */
export const CROWD_CLIMB_PX = 72;
/** A hidden plate of a crowd stands in line behind the shown ones within this height (px) … */
const HIDDEN_BIAS_PX = 60;
/** … and stays hidden at least this long (ms). */
export const HIDDEN_MIN_MS = 400;

/** M4.14: camera tilt (radians) from which plates move off the figure; full at 90°. */
export const PLATE_LIFT_FROM = MathUtils.degToRad(65);

/** M4.14: share 0–1 of the body radius a plate moves up at a camera tilt (radians). Pure. */
export function plateLiftShare(tilt: number): number {
  return MathUtils.smoothstep(tilt, PLATE_LIFT_FROM, Math.PI / 2);
}

/** A HUD rectangle in label-layer px (ui/hud-occluders.ts `OccluderRect`). */
export interface LabelOccluder {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  /** M6.3: labels here go, also one that is `keep` (the own plate). */
  readonly clears?: boolean;
}

/** A nameplate that takes part in the layout (players and mobs share the entity id space). */
export interface NameplateRef {
  readonly id: number;
  /** The CSS2DObject (its world position is the bottom centre of the element). */
  readonly object: Object3D;
  readonly element: HTMLElement;
  /** Extra width left of the element (px): the mob aggression marker sits outside the box. */
  readonly extraLeftPx?: number;
  /**
   * Changes whenever the element's content changes its size (HP bar shown or hidden, level or
   * name rewritten): the cached size is then read again in the next frame.
   */
  readonly sizeKey?: number;
  /**
   * Another player or a bot of the server: in a crowd the plate gives way instead of climbing metres high;
   * plates of bots also come after those of creatures and people.
   */
  readonly crowd?: 'player' | 'bot';
  /**
   * M4.14: radius (m) around the entity that a steep view keeps free of its plate (own ring, body);
   * absent = the plate stays at its anchor (ground loot).
   */
  readonly bodyRadiusM?: number;
  /**
   * M6: the plate moves out from under the HUD and stays inside the screen. `bodyM` = from the
   * anchor of the plate down to the feet (m); `keep` = shown even when the figure is covered (it
   * carries the key of now): without a free place there it goes to the own character. `widthM` = width of
   * a thing that is no figure: its plate never goes farther to a side than next to it. Absent = the width of a person. `speaks` = its
   * words stand on the plate: like a character with a bubble it goes before the silent ones.
   */
  readonly slide?: {
    readonly bodyM: number;
    readonly keep: boolean;
    readonly widthM?: number;
    readonly speaks?: boolean;
  };
}

/**
 * The ref a figure keeps for its nameplate (one object for the figure's lifetime, so collecting
 * the nameplates allocates nothing); the figure bumps `sizeKey` when the content changes.
 */
export interface OwnedNameplateRef extends NameplateRef {
  extraLeftPx: number;
  sizeKey: number;
}

/** The speech bubble of an entity (CSS2DObject anchored at its bottom centre). */
export interface BubbleRef {
  readonly object: Object3D;
  readonly element: HTMLElement;
}

interface Size {
  width: number;
  height: number;
  atMs: number;
  key: number | undefined;
}

interface ShiftState {
  current: number;
  target: number;
  element: HTMLElement;
  written: string;
  bubble: HTMLElement | null;
  bubbleWritten: string;
  /** The label carries `LABEL_UNDER_HUD_CLASS` (written only on a change). */
  under: boolean;
  /** No free place in the crowd in the latest layout; `hidden` (class, also of a covered plate) until `hiddenUntilMs`. */
  noRoom: boolean;
  hidden: boolean;
  hiddenUntilMs: number;
  /** M6: where a `slide` plate goes, and its drawn move (px, eased). */
  goal: Offset;
  slideX: number;
  slideY: number;
  /** M6: drawn at least once (a new plate appears at its place, it does not glide in). */
  placed: boolean;
  /** Frame stamp of the last update that saw the label. */
  frame: number;
}

/** A mutable `LabelRect` of label-layout.ts (reused across frames). */
interface Box {
  id: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
  priority: number;
  sortBias: number;
  yieldPx: number | undefined;
}

interface Entry {
  /** Null while the pooled entry is unused (no reference to a removed figure is kept). */
  ref: NameplateRef | null;
  bubble: BubbleRef | null;
  rect: Box;
  /** M4.14: px the plate stands above its anchor in a steep view. */
  lift: number;
  /** M6: the figure of a `slide` plate on the screen. */
  body: Rect | null;
  state: ShiftState | null;
  /** For `byImportance`. */
  rank: number;
}

/** M6: the own character for `setOwnFigure`: feet (m), height and the radius of the ring. */
export interface OwnFigure {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly heightM: number;
  readonly ringM: number;
}

/** M6: width of a standing figure as a share of its height. */
const BODY_ASPECT = 0.36;
/** M6: rate (1/s) at which a plate moves to its free place. */
const SLIDE_RATE = 14;
/** M6: the figure itself is covered when the HUD lies over its chest (share of its height from the top). */
const CHEST_SHARE = 0.35;
/** M6.1: gap between the head of the own character and a prompt that found its place there (px). */
const OWN_GAP_PX = 8;

/** Two plates closer than this do not lie over each other (px): easing and rounding. */
const TOUCH_PX = 1;
/** For `hideCovered`: what the key does now comes first, somebody who speaks before the silent ones. */
const PROMPT_RANK = LABEL_PRIORITY.self + 1;
const SPEAKER_RANK = (LABEL_PRIORITY.other + LABEL_PRIORITY.target) / 2;

const lieOver = (a: Rect, b: Rect): boolean =>
  Math.min(a.right, b.right) - Math.max(a.left, b.left) > TOUCH_PX &&
  Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > TOUCH_PX;

/** Importance, then who is shown already (nothing blinks), then the nearer one, as in label-layout.ts. */
const byImportance = (a: Entry, b: Entry): number =>
  b.rank - a.rank ||
  Number(a.state?.hidden) - Number(b.state?.hidden) ||
  b.rect.bottom - a.rect.bottom ||
  a.rect.id - b.rect.id;

/** M6: a plate at its place above the head. */
const HOME: Offset = { x: 0, y: 0 };

const scratch = new Vector3();
/** M6: stand-in for the feet of a figure, to be projected like an anchor. */
const feet = new Object3D();
const crown = new Object3D();
const feetMatrix = new Matrix4();
/** Output of `project` (valid until the next call). */
const point = { x: 0, y: 0, depth: 0 };

function shownInScene(object: Object3D): boolean {
  for (let o: Object3D | null = object; o; o = o.parent) if (!o.visible) return false;
  return true;
}

/**
 * Screen point of `object` in label-layer pixels (written to the shared `point`), or null behind
 * the camera / outside depth.
 */
function project(
  object: Object3D,
  camera: Camera,
  width: number,
  height: number,
): typeof point | null {
  wakeMatrix(object);
  scratch.setFromMatrixPosition(object.matrixWorld).applyMatrix4(camera.matrixWorldInverse);
  point.depth = -scratch.z;
  scratch.applyMatrix4(camera.projectionMatrix);
  if (!(scratch.z >= -1 && scratch.z <= 1)) return null;
  point.x = (scratch.x * 0.5 + 0.5) * width;
  point.y = (-scratch.y * 0.5 + 0.5) * height;
  return point;
}

function translateValue(shift: number, x = 0): string {
  const px = (value: number) => Math.round(value * 10) / 10;
  if (Math.abs(x) > 0.25) return `${px(x)}px ${px(-shift)}px`;
  return Math.abs(shift) > 0.25 ? `0 ${px(-shift)}px` : '';
}

export class NameplateDeclutter {
  private readonly sizes = new WeakMap<HTMLElement, Size>();
  private readonly states = new Map<number, ShiftState>();
  private readonly layoutOptions: LabelLayoutOptions;
  private readonly entries: Entry[] = [];
  private readonly rects: Box[] = [];
  private readonly targets = new Map<number, number>();
  /** Scratch of `hideCovered`. */
  private readonly shown: Entry[] = [];
  private occluders: readonly LabelOccluder[] = [];
  private own: OwnFigure | null = null;
  /** The HUD and the own character: what a `slide` plate keeps off in this frame. */
  private taken: readonly Rect[] = [];
  /** M6.1: the own figure alone (last place of a `keep` plate). */
  private ownBody: Rect | null = null;
  private entryCount = 0;
  private frame = 0;
  /** Whether the previous update held the targets for an unplaced bubble (at most one frame). */
  private heldLastFrame = false;

  constructor(options: LabelLayoutOptions = {}) {
    this.layoutOptions = { minTopPx: 0, ...options };
  }

  /** The HUD rectangles labels fade under (label-layer px; empty = none). */
  setOccluders(rects: readonly LabelOccluder[]): void {
    this.occluders = rects;
  }

  /** M6: the own character (null = none on the screen); plates of people do not cover it. */
  setOwnFigure(own: OwnFigure | null): void {
    this.own = own;
  }

  /** Whether a plate is hidden for want of room (tests, debug). */
  noRoom(id: number): boolean {
    return this.states.get(id)?.hidden ?? false;
  }

  /** Whether a label is currently faded under the HUD (tests, debug). */
  underHud(id: number): boolean {
    return this.states.get(id)?.under ?? false;
  }

  /** Number of labels with a shift state (tests, debug). */
  get tracked(): number {
    return this.states.size;
  }

  /** Current drawn shift of a label (px, 0 when unknown). */
  shiftOf(id: number): number {
    return this.states.get(id)?.current ?? 0;
  }

  /** Target shift of a label from the latest layout (px, 0 when unknown). */
  targetOf(id: number): number {
    return this.states.get(id)?.target ?? 0;
  }

  /**
   * One frame. `camera` has this frame's matrices (after the WebGL render); `width`/`height` are
   * the label layer's CSS size; `priorityOf` ranks labels (`LABEL_PRIORITY`).
   */
  update(
    camera: Camera,
    width: number,
    height: number,
    dtS: number,
    nowMs: number,
    plates: Iterable<NameplateRef>,
    priorityOf: (id: number) => number,
    bubbleOf: (id: number) => BubbleRef | null,
  ): void {
    if (!(width > 0) || !(height > 0)) return;
    this.entryCount = 0;
    this.rects.length = 0;
    let bubblePending = false;
    // The camera's backward axis points up by sin(tilt).
    const share = plateLiftShare(
      Math.asin(MathUtils.clamp(camera.matrixWorld.elements[9] ?? 0, -1, 1)),
    );
    const focalPx = ((camera.projectionMatrix.elements[5] ?? 0) * height) / 2;
    for (const ref of plates) {
      if (!shownInScene(ref.object)) continue;
      const at = project(ref.object, camera, width, height);
      if (!at) continue;
      const lift =
        share > 0 && at.depth > 0
          ? Math.round(((ref.bodyRadiusM ?? 0) * share * focalPx) / at.depth)
          : 0;
      const x = at.x;
      const y = at.y - lift;
      const size = this.measure(ref.element, nowMs, ref.sizeKey);
      if (!size) continue;
      let left = x - size.width / 2 - (ref.extraLeftPx ?? 0);
      let right = x + size.width / 2;
      let top = y - size.height;
      let bottom = y;
      const candidate = bubbleOf(ref.id);
      let bubble: BubbleRef | null = null;
      if (candidate && shownInScene(candidate.object)) {
        const bubbleAt = project(candidate.object, camera, width, height);
        if (bubbleAt) {
          // Follows its owner's shift even before it has a size of its own.
          bubble = candidate;
          const bubbleSize = this.measure(candidate.element, nowMs, undefined);
          if (bubbleSize) {
            left = Math.min(left, bubbleAt.x - bubbleSize.width / 2);
            right = Math.max(right, bubbleAt.x + bubbleSize.width / 2);
            top = Math.min(top, bubbleAt.y - lift - bubbleSize.height);
            bottom = Math.max(bottom, bubbleAt.y - lift);
          } else if (candidate.element.isConnected === false) {
            bubblePending = true;
          }
        }
      }
      const entry = this.nextEntry(ref, bubble);
      entry.lift = lift;
      entry.body = ref.slide ? this.bodyOf(ref, ref.slide, camera, width, height, at) : null;
      const rect = entry.rect;
      rect.id = ref.id;
      rect.left = left;
      rect.right = right;
      rect.top = top;
      rect.bottom = bottom;
      const priority = priorityOf(ref.id);
      const ordinary = ref.crowd !== undefined && priority <= LABEL_PRIORITY.other;
      rect.priority = ordinary && ref.crowd === 'bot' ? LABEL_PRIORITY.bot : priority;
      rect.yieldPx = ordinary && !bubble ? CROWD_CLIMB_PX : undefined;
      const known = this.states.get(ref.id);
      rect.sortBias = known?.noRoom ? -HIDDEN_BIAS_PX : labelSortBias(known?.target);
      this.rects.push(rect);
    }

    const own = this.own && this.ownRects(this.own, camera, width, height);
    this.taken = own ? [...this.occluders, ...own] : this.occluders;
    this.ownBody = own?.[0] ?? null;

    const hold = bubblePending && !this.heldLastFrame;
    this.heldLastFrame = hold;
    const targets = layoutLabels(this.rects, this.layoutOptions, this.targets);
    const frame = ++this.frame;
    for (let i = 0; i < this.entryCount; i++) {
      const entry = this.entries[i] as Entry;
      const ref = entry.ref as NameplateRef;
      const bubble = entry.bubble;
      const laidOut = targets.get(ref.id) ?? 0;
      const noRoom = laidOut === LABEL_NO_ROOM;
      const layoutTarget = noRoom ? 0 : laidOut;
      let state = this.states.get(ref.id);
      if (!state || state.element !== ref.element) {
        if (state) this.release(state);
        state = {
          current: 0,
          target: layoutTarget,
          element: ref.element,
          written: '',
          bubble: null,
          bubbleWritten: '',
          under: false,
          noRoom,
          hidden: false,
          hiddenUntilMs: 0,
          goal: HOME,
          slideX: 0,
          slideY: 0,
          placed: false,
          frame,
        };
        this.states.set(ref.id, state);
      } else if (!hold) {
        state.target = layoutTarget;
        state.noRoom = noRoom;
      }
      state.frame = frame;
      entry.state = state;
      // A plate that comes back appears at its place, it does not climb there.
      state.current = state.hidden ? state.target : easeShift(state.current, state.target, dtS);
      const rect = entry.rect;
      let under: boolean;
      if (ref.slide && entry.body) {
        const drawn = {
          left: rect.left,
          top: rect.top - state.current,
          right: rect.right,
          bottom: rect.bottom - state.current,
        };
        const place = this.slideOf(drawn, entry.body, width, height, ref.slide, state.goal, () =>
          this.otherPlates(i, targets),
        );
        under = place === null;
        const goal = place ?? HOME;
        state.goal = goal;
        // A new or hidden plate appears at its place, a visible one glides there.
        const step = !state.placed || state.under ? 1 : 1 - Math.exp(-SLIDE_RATE * dtS);
        state.placed = true;
        state.slideX += (goal.x - state.slideX) * step;
        state.slideY += (goal.y - state.slideY) * step;
      } else {
        const drawn = [
          rect.left,
          rect.top - state.current,
          rect.right,
          rect.bottom - state.current,
        ] as const;
        under = this.covered(...drawn) || (isPhoneMode() && this.overOwn(...drawn));
      }
      const value = translateValue(state.current + entry.lift - state.slideY, state.slideX);
      if (value !== state.written) {
        state.element.style.translate = value;
        state.written = value;
      }
      const bubbleElement = bubble?.element ?? null;
      if (bubbleElement !== state.bubble) {
        if (state.bubble) {
          state.bubble.style.translate = '';
          state.bubble.classList.remove(LABEL_UNDER_HUD_CLASS);
        }
        state.bubble = bubbleElement;
        state.bubbleWritten = '';
      }
      if (state.bubble && value !== state.bubbleWritten) {
        state.bubble.style.translate = value;
        state.bubbleWritten = value;
      }
      if (under !== state.under) {
        state.under = under;
        state.element.classList.toggle(LABEL_UNDER_HUD_CLASS, under);
      }
      if (state.bubble) state.bubble.classList.toggle(LABEL_UNDER_HUD_CLASS, under);
    }
    this.hideCovered(nowMs);
    // Drop the references the reused entries hold (removed figures can be collected).
    for (let i = 0; i < this.entryCount; i++) {
      const entry = this.entries[i] as Entry;
      entry.ref = null;
      entry.bubble = null;
      entry.state = null;
    }
    this.rects.length = 0;
    for (const [id, state] of this.states) {
      if (state.frame === frame) continue;
      this.release(state);
      this.states.delete(id);
    }
  }

  /** Puts every moved element back and forgets the shifts. */
  reset(): void {
    for (const state of this.states.values()) this.release(state);
    this.states.clear();
    this.heldLastFrame = false;
  }

  /**
   * Hides the plates without a place of their own: no room in the crowd (`noRoom`), or a more important plate lies
   * there. Places, not what is drawn on the way to them; the boxes of this frame are used up here.
   */
  private hideCovered(nowMs: number): void {
    const { shown } = this;
    shown.length = 0;
    for (let i = 0; i < this.entryCount; i++) {
      const entry = this.entries[i] as Entry;
      const { ref, rect, bubble } = entry;
      const state = entry.state as ShiftState;
      if (state.noRoom) state.hiddenUntilMs = nowMs + HIDDEN_MIN_MS;
      else if (!state.under) {
        rect.left += state.goal.x;
        rect.right += state.goal.x;
        // A move out from under a window starts from where the plate is drawn, not from its slot.
        const lift = state.goal.x === 0 && state.goal.y === 0 ? state.target : state.current;
        rect.top += state.goal.y - lift;
        rect.bottom += state.goal.y - lift;
        entry.rank = ref?.slide?.keep
          ? PROMPT_RANK
          : Math.max(rect.priority, bubble || ref?.slide?.speaks ? SPEAKER_RANK : rect.priority);
        shown.push(entry);
      }
    }
    shown.sort(byImportance);
    let kept = 0;
    for (const entry of shown) {
      let free = true;
      for (let i = 0; i < kept && free; i++) free = !lieOver((shown[i] as Entry).rect, entry.rect);
      if (free) shown[kept++] = entry;
      else (entry.state as ShiftState).hiddenUntilMs = nowMs + HIDDEN_MIN_MS;
    }
    shown.length = 0;
    for (let i = 0; i < this.entryCount; i++) {
      const state = (this.entries[i] as Entry).state as ShiftState;
      const hidden = nowMs < state.hiddenUntilMs;
      if (hidden === state.hidden) continue;
      state.hidden = hidden;
      state.element.classList.toggle(LABEL_NO_ROOM_CLASS, hidden);
    }
  }

  private nextEntry(ref: NameplateRef, bubble: BubbleRef | null): Entry {
    let entry = this.entries[this.entryCount];
    if (!entry) {
      entry = {
        ref,
        bubble,
        rect: {
          id: 0,
          left: 0,
          right: 0,
          top: 0,
          bottom: 0,
          priority: 0,
          sortBias: 0,
          yieldPx: undefined,
        },
        lift: 0,
        body: null,
        state: null,
        rank: 0,
      };
      this.entries.push(entry);
    } else {
      entry.ref = ref;
      entry.bubble = bubble;
    }
    this.entryCount++;
    return entry;
  }

  private release(state: ShiftState): void {
    if (state.written !== '') state.element.style.translate = '';
    if (state.bubble && state.bubbleWritten !== '') state.bubble.style.translate = '';
    if (state.under) state.element.classList.remove(LABEL_UNDER_HUD_CLASS);
    if (state.hidden) state.element.classList.remove(LABEL_NO_ROOM_CLASS);
    state.bubble?.classList.remove(LABEL_UNDER_HUD_CLASS);
  }

  /** The figure under a plate (label-layer px); `at` = the projected anchor, valid until the call. */
  private bodyOf(
    { object }: NameplateRef,
    { bodyM, widthM }: NonNullable<NameplateRef['slide']>,
    camera: Camera,
    width: number,
    height: number,
    at: { readonly x: number; readonly y: number },
  ): Rect | null {
    const { x, y } = at;
    feetMatrix.copy(object.matrixWorld);
    feetMatrix.elements[13] = (feetMatrix.elements[13] ?? 0) - bodyM;
    feet.matrixWorld = feetMatrix;
    const foot = project(feet, camera, width, height);
    if (!foot) return null;
    const middle = (x + foot.x) / 2;
    const aspect = widthM === undefined ? BODY_ASPECT : widthM / bodyM;
    const half = (Math.abs(foot.y - y) * aspect) / 2;
    return {
      left: middle - half,
      right: middle + half,
      top: Math.min(y, foot.y),
      bottom: Math.max(y, foot.y),
    };
  }

  /** The move of a plate to its free place; null = the figure is covered or there is no place. */
  private slideOf(
    plate: Rect,
    body: Rect,
    width: number,
    height: number,
    { keep, widthM }: NonNullable<NameplateRef['slide']>,
    present: Offset,
    others: () => readonly Rect[],
  ): Offset | null {
    if (this.occluders.some((o) => o.clears && overlaps(plate, o))) return null;
    const x = (body.left + body.right) / 2;
    const y = body.top + (body.bottom - body.top) * CHEST_SHARE;
    const chest = { left: x - 1, right: x + 1, top: y - 1, bottom: y + 1 };
    const hidden =
      x < 0 || x > width || y < 0 || y > height || this.occluders.some((o) => overlaps(chest, o));
    if (hidden && !keep) return null;
    const size = { width, height };
    const { occluders, taken } = this;
    // Beside a slim post, not metres away at whoever stands there.
    const sideways =
      widthM === undefined
        ? undefined
        : (plate.right - plate.left) / 2 + (body.right - body.left) + OWN_GAP_PX;
    const home =
      freePlace(plate, body, size, taken, present, sideways) ??
      // On the low page of a phone it would hide half of the own character: there the name rather goes.
      (taken === occluders || isPhoneMode()
        ? null
        : freePlace(plate, body, size, occluders, present, sideways));
    // Only a plate that has to move also looks for a place clear of its neighbours.
    if (home === null) return keep ? (this.placeAtOwn(plate, size, present, others) ?? HOME) : null;
    if (home.x === 0 && home.y === 0) return home;
    return freePlace(plate, body, size, [...taken, ...others()], present, sideways) ?? home;
  }

  /** M6.1: what the key does now is never read under the HUD: it stands over the own character. */
  private placeAtOwn(
    plate: Rect,
    size: { readonly width: number; readonly height: number },
    present: Offset,
    others: () => readonly Rect[],
  ): Offset | null {
    const body = this.ownBody;
    if (!body) return null;
    const x = (body.left + body.right - plate.left - plate.right) / 2;
    const y = body.top - OWN_GAP_PX - plate.bottom;
    const over = {
      left: plate.left + x,
      right: plate.right + x,
      top: plate.top + y,
      bottom: plate.bottom + y,
    };
    const drawn = { x: present.x - x, y: present.y - y };
    const place =
      freePlace(over, body, size, [...this.taken, ...others()], drawn) ??
      freePlace(over, body, size, this.taken, drawn);
    return place && { x: place.x + x, y: place.y + y };
  }

  /** The own character on the screen: the figure and the ring around its feet. */
  private ownRects(own: OwnFigure, camera: Camera, width: number, height: number): Rect[] | null {
    feet.matrixWorld.makeTranslation(own.x, own.y, own.z);
    crown.matrixWorld.makeTranslation(own.x, own.y + own.heightM, own.z);
    const foot = project(feet, camera, width, height);
    if (!foot || foot.depth <= 0) return null;
    const { x, y, depth } = foot;
    const head = project(crown, camera, width, height);
    if (!head) return null;
    const half = (Math.abs(y - head.y) * BODY_ASPECT) / 2;
    const middle = (x + head.x) / 2;
    const focalPx = ((camera.projectionMatrix.elements[5] ?? 0) * height) / 2;
    const ring = (own.ringM * focalPx) / depth;
    // The camera's backward axis points up by sin(tilt): a flat ring is that much lower than wide.
    const flat = ring * MathUtils.clamp(camera.matrixWorld.elements[9] ?? 0, 0, 1);
    return [
      {
        left: middle - half,
        right: middle + half,
        top: Math.min(y, head.y),
        bottom: Math.max(y, head.y),
      },
      { left: x - ring, right: x + ring, top: y - flat, bottom: y + flat },
    ];
  }

  /** Where the plates before `index` are drawn and those after it belong (label-layer px). */
  private otherPlates(index: number, targets: ReadonlyMap<number, number>): Rect[] {
    const out: Rect[] = [];
    for (let i = 0; i < this.entryCount; i++) {
      const { ref, rect } = this.entries[i] as Entry;
      if (i === index || !ref || targets.get(ref.id) === LABEL_NO_ROOM) continue;
      const state = i < index ? this.states.get(ref.id) : undefined;
      const x = state?.slideX ?? 0;
      const y = (state?.slideY ?? 0) - (targets.get(ref.id) ?? 0);
      out.push({
        left: rect.left + x,
        right: rect.right + x,
        top: rect.top + y,
        bottom: rect.bottom + y,
      });
    }
    return out;
  }

  /** Does the box overlap a HUD rectangle (shared edges do not count)? */
  private covered(left: number, top: number, right: number, bottom: number): boolean {
    for (const o of this.occluders) {
      if (left < o.right && o.left < right && top < o.bottom && o.top < bottom) return true;
    }
    return false;
  }

  /** On a phone a name may not lie over the own character (docs/modules/client-phone.md); its own plate is not shown there. */
  private overOwn(left: number, top: number, right: number, bottom: number): boolean {
    const own = this.ownBody;
    return own !== null && lieOver({ left, top, right, bottom }, own);
  }

  /**
   * Cached layout size of `element`; null while it has none (not in the DOM yet or hidden by
   * CSS2D last frame). Read again after `MEASURE_INTERVAL_MS` or when `key` changed.
   */
  private measure(element: HTMLElement, nowMs: number, key: number | undefined): Size | null {
    const cached = this.sizes.get(element);
    if (cached && cached.key === key && nowMs - cached.atMs < MEASURE_INTERVAL_MS) return cached;
    const width = element.offsetWidth;
    const height = element.offsetHeight;
    if (!(width > 0 && height > 0)) {
      // Keep the last known size for an element that is momentarily hidden.
      return cached ?? null;
    }
    if (cached) {
      cached.width = width;
      cached.height = height;
      cached.atMs = nowMs;
      cached.key = key;
      return cached;
    }
    const size = { width, height, atMs: nowMs, key };
    this.sizes.set(element, size);
    return size;
  }
}
