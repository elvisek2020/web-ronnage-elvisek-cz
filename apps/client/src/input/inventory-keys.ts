/**
 * M5 (docs/milestones/M5.md §10.5): the `inventory` (I) and `pickup` (G) key actions of the binding
 * registry. They have their own window listener instead of a case in `pointer.ts` (the parallel
 * M4.8 milestone owns that file; the integrator may move the two cases there later). Same rules as
 * the world keys: nothing while typing, with Ctrl/Alt/Meta or on auto-repeat.
 *
 * - `inventory`: closes the open inventory panel (also while it is the open overlay), otherwise
 *   opens it when the world accepts input (joined, no game menu, no other overlay).
 * - `pickup`: picks up the nearest drop when the world accepts input.
 */
import { actionsByCode, type KeyActionId, type KeyBindings } from './keymap';
import type { WorldKeyEvent } from './world-keys';

export interface InventoryKeyState {
  /** The world accepts input (`App.inWorld`: joined, no menu, no overlay). */
  inWorld: boolean;
  /** The inventory panel is open. */
  inventoryOpen: boolean;
}

export type InventoryKeyAction = 'toggle_inventory' | 'pickup';

/** What a keydown does (null = not ours). */
export function inventoryKeyAction(
  event: WorldKeyEvent,
  actions: readonly KeyActionId[],
  state: InventoryKeyState,
): InventoryKeyAction | null {
  if (event.typing || event.repeat || event.ctrlKey || event.altKey || event.metaKey) return null;
  if (actions.includes('inventory') && (state.inventoryOpen || state.inWorld)) {
    return 'toggle_inventory';
  }
  if (actions.includes('pickup') && state.inWorld) return 'pickup';
  return null;
}

export interface InventoryKeyHandlers {
  bindings: () => KeyBindings;
  state: () => InventoryKeyState;
  toggleInventory: () => void;
  pickup: () => void;
  /** True when the event's target is a text field (`isTypingTarget`). */
  isTyping: (target: EventTarget | null) => boolean;
}

/** Binds the listener to `target` (the window); returns the unbind function. */
export function bindInventoryKeys(
  target: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>,
  handlers: InventoryKeyHandlers,
): () => void {
  let cachedFor: KeyBindings | null = null;
  let cached: ReadonlyMap<string, readonly KeyActionId[]> = new Map();
  const actionsOf = (code: string): readonly KeyActionId[] => {
    const bindings = handlers.bindings();
    if (bindings !== cachedFor) {
      cachedFor = bindings;
      cached = actionsByCode(bindings);
    }
    return cached.get(code) ?? [];
  };
  const onKeyDown = (raw: Event) => {
    const event = raw as KeyboardEvent;
    const actions = actionsOf(event.code);
    if (actions.length === 0) return;
    const action = inventoryKeyAction(
      {
        code: event.code,
        repeat: event.repeat,
        ctrlKey: event.ctrlKey,
        altKey: event.altKey,
        metaKey: event.metaKey,
        typing: handlers.isTyping(event.target),
      },
      actions,
      handlers.state(),
    );
    if (action === null) return;
    event.preventDefault();
    if (action === 'toggle_inventory') handlers.toggleInventory();
    else handlers.pickup();
  };
  target.addEventListener('keydown', onKeyDown);
  return () => target.removeEventListener('keydown', onKeyDown);
}
