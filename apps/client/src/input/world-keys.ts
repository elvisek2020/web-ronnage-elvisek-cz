/**
 * M4.5 (docs/milestones/M4.5.md §7.6): keyboard routing of the world input from the key binding
 * registry (`keymap.ts`). Pure (no DOM): `bindWorldInput` feeds it plain key events and performs
 * the decisions, the unit tests feed it objects.
 *
 * Rules:
 * - keydown with Ctrl/Alt/Meta or inside a text field is ignored (browser shortcuts, typing);
 *   Shift is an ordinary key (`run_hold`);
 * - `press` actions fire once per keydown (auto-repeat ignored); `hold` actions last while any of
 *   their keys is held (keyup / window blur end them);
 * - while the world map is open (M4.14 `mapOpen`) only the `map` action is processed (it closes the
 *   map) and the hold states are cleared; this does not look at `enabled`, because the open map
 *   itself turns the world input off (`App.inWorld`) and a lost connection must not lock the map
 *   open. Under any other overlay `enabled` is false and no key does anything;
 * - `preventDefault` for bound Tab, arrows and the minimap zoom keys (no focus move, page scroll or
 *   page zoom).
 *
 * M4.6 (docs/milestones/M4.6.md §7.2): every decision also says whether the set of held movement
 * actions (`move_forward/back/left/right`) changed (`moveChanged`), so steering reacts in the same
 * event instead of the next frame; `keyUp` and `clear` report both hold changes.
 *
 * M4.7 (docs/milestones/M4.7.md §15): while a text entry (the chat input) has the focus no game key
 * fires. A keydown typed into a text field releases every held key, and so does `textFocus()`
 * (called when a text field gains the focus), so a movement key held while Enter opens the chat
 * stops the steering at once (`steer {angle: null}`) instead of walking on until its keyup.
 *
 * M4.16: macOS sends no keyup for a key released while Cmd is held (AppKit drops it, measured in Safari),
 * so the release of Cmd forgets every held key; a key that is really still down comes back with its
 * auto-repeat.
 */
import { actionsByCode, keyActionDef, type KeyActionId, type KeyBindings } from './keymap';

/** The parts of a `KeyboardEvent` the router reads. */
export interface WorldKeyEvent {
  code: string;
  repeat: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  /** The key was typed into a form field (`isTypingTarget`). */
  typing: boolean;
  /** M4.16: a control focused by keyboard has the focus (`isKeyboardWidget`): Space presses it. */
  widget?: boolean;
}

export interface WorldKeyState {
  /** The world accepts input (`App.inWorld`: joined, no game menu, no overlay). */
  enabled: boolean;
  /** M4.14: the world map is open (`App.mapOpen`; `enabled` is false then). */
  mapOpen: boolean;
}

export interface WorldKeyDecision {
  /** Call `preventDefault` on the event. */
  preventDefault: boolean;
  /** `press` actions to perform, in registry order. */
  presses: KeyActionId[];
  /** The `run_hold` state changed (read the new one with `holding('run_hold')`). */
  runHoldChanged: boolean;
  /** M4.6: the held state of a `move_*` action changed (read the axes with `moveAxesOf`). */
  moveChanged: boolean;
}

/** M4.6: what a key release or `clear()` changed. */
export interface HoldChanges {
  runHoldChanged: boolean;
  moveChanged: boolean;
}

const NOTHING: WorldKeyDecision = {
  preventDefault: false,
  presses: [],
  runHoldChanged: false,
  moveChanged: false,
};

const NO_CHANGES: HoldChanges = { runHoldChanged: false, moveChanged: false };

/** The `move_*` hold actions (M4.6). */
const MOVE_ACTIONS: readonly KeyActionId[] = [
  'move_forward',
  'move_back',
  'move_left',
  'move_right',
];

/** Both names browsers use for Cmd / the Windows key. */
const META_CODES: ReadonlySet<string> = new Set(['MetaLeft', 'MetaRight', 'OSLeft', 'OSRight']);

/** M4.16: Space presses the control the player walked to with the keyboard; the game leaves it alone. */
export function belongsToWidget(event: Pick<WorldKeyEvent, 'code' | 'widget'>): boolean {
  return event.code === 'Space' && event.widget === true;
}

/** Codes whose default action the world input suppresses when they are bound. */
function suppressesDefault(code: string, actions: readonly KeyActionId[]): boolean {
  return (
    code === 'Tab' ||
    code === 'Space' || // M4.16: no page scroll
    code.startsWith('Arrow') ||
    actions.includes('minimap_zoom_in') ||
    actions.includes('minimap_zoom_out')
  );
}

export class WorldKeys {
  private readonly held = new Set<string>();
  private cachedFor: KeyBindings | null = null;
  private cached: ReadonlyMap<string, readonly KeyActionId[]> = new Map();

  constructor(private readonly bindings: () => KeyBindings) {}

  /** True while any key bound to the `hold` action `action` is held. */
  holding(action: KeyActionId): boolean {
    const slots = this.bindings()[action];
    return slots.some((code) => code !== null && this.held.has(code));
  }

  keyDown(event: WorldKeyEvent, state: WorldKeyState): WorldKeyDecision {
    // M4.7: typing never drives the game; keys still held from the world are released.
    if (event.typing) return { ...NOTHING, ...this.clear() };
    if (event.ctrlKey || event.altKey || event.metaKey) return NOTHING;
    if (belongsToWidget(event)) return NOTHING;
    const actions = this.actionsOf(event.code);
    if (state.mapOpen) {
      const changes = this.clear();
      const map = actions.includes('map') && !event.repeat;
      return { preventDefault: map, presses: map ? ['map'] : [], ...changes };
    }
    if (!state.enabled) return NOTHING;
    if (actions.length === 0) return NOTHING;
    const wasRunning = this.holding('run_hold');
    const moveBefore = this.moveSignature();
    const presses: KeyActionId[] = [];
    for (const id of actions) {
      if (keyActionDef(id).kind === 'hold') this.held.add(event.code);
      else if (!event.repeat) presses.push(id);
    }
    return {
      preventDefault: suppressesDefault(event.code, actions),
      presses,
      runHoldChanged: this.holding('run_hold') !== wasRunning,
      moveChanged: this.moveSignature() !== moveBefore,
    };
  }

  /** A key was released: which hold states changed. M4.16: Cmd releases everything (see above). */
  keyUp(code: string): HoldChanges {
    if (META_CODES.has(code)) return this.clear();
    if (!this.held.has(code)) return NO_CHANGES;
    const wasRunning = this.holding('run_hold');
    const moveBefore = this.moveSignature();
    this.held.delete(code);
    return {
      runHoldChanged: this.holding('run_hold') !== wasRunning,
      moveChanged: this.moveSignature() !== moveBefore,
    };
  }

  /**
   * M4.7: a text entry (chat input, form field) gained the focus: forget every held key, like a
   * window blur (its keyups then change nothing).
   */
  textFocus(): HoldChanges {
    return this.clear();
  }

  /** Forgets every held key (window blur, overlay): which hold states changed. */
  clear(): HoldChanges {
    if (this.held.size === 0) return NO_CHANGES;
    const wasRunning = this.holding('run_hold');
    const moveBefore = this.moveSignature();
    this.held.clear();
    return { runHoldChanged: wasRunning, moveChanged: moveBefore !== 0 };
  }

  /** Bit set of the held `move_*` actions (M4.6). */
  private moveSignature(): number {
    let bits = 0;
    MOVE_ACTIONS.forEach((id, index) => {
      if (this.holding(id)) bits |= 1 << index;
    });
    return bits;
  }

  private actionsOf(code: string): readonly KeyActionId[] {
    const bindings = this.bindings();
    if (bindings !== this.cachedFor) {
      this.cachedFor = bindings;
      this.cached = actionsByCode(bindings);
    }
    return this.cached.get(code) ?? [];
  }
}

/** Camera rotation direction from the holds: +1 for `camera_left`, -1 for `camera_right`. */
export function yawDirection(holding: (action: KeyActionId) => boolean): number {
  return (holding('camera_left') ? 1 : 0) - (holding('camera_right') ? 1 : 0);
}

/** Camera tilt direction: -1 for `camera_tilt_up` (towards the horizon), +1 for `camera_tilt_down`. */
export function pitchDirection(holding: (action: KeyActionId) => boolean): number {
  return (holding('camera_tilt_down') ? 1 : 0) - (holding('camera_tilt_up') ? 1 : 0);
}

/** Effective run state (ADR 0016): "always run" flips the meaning of the held run key. */
export function effectiveRun(alwaysRun: boolean, runHoldHeld: boolean): boolean {
  return alwaysRun !== runHoldHeld;
}
