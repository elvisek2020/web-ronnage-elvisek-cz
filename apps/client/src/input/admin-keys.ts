/**
 * M4.10 (docs/milestones/M4.10.md §8.4, ADR 0037): the `admin_menu` key action (default F10). Own
 * window listener (like `inventory-keys.ts`), so the key also closes the admin panel while it is
 * the open overlay. Same rules as the world keys: nothing while typing, with Ctrl/Alt/Meta or on
 * auto-repeat. A player's press is ignored silently (the panel exists only for staff); the browser
 * default of F10 (menu bar) is prevented only when the key acted.
 */
import { actionsByCode, type KeyActionId, type KeyBindings } from './keymap';
import type { WorldKeyEvent } from './world-keys';

export interface AdminKeyState {
  /** The world accepts input (`App.inWorld`: joined, no menu, no overlay). */
  inWorld: boolean;
  /** The admin panel is open. */
  adminOpen: boolean;
  /** The account is staff (`chat_status.role` gm/admin). */
  staff: boolean;
}

/** What a keydown does: toggle the admin panel, or nothing (null = not ours). */
export function adminKeyAction(
  event: WorldKeyEvent,
  actions: readonly KeyActionId[],
  state: AdminKeyState,
): 'toggle_admin' | null {
  if (event.typing || event.repeat || event.ctrlKey || event.altKey || event.metaKey) return null;
  if (!actions.includes('admin_menu')) return null;
  if (state.adminOpen) return 'toggle_admin';
  return state.staff && state.inWorld ? 'toggle_admin' : null;
}

export interface AdminKeyHandlers {
  bindings: () => KeyBindings;
  state: () => AdminKeyState;
  toggle: () => void;
  /** True when the event's target is a text field (`isTypingTarget`). */
  isTyping: (target: EventTarget | null) => boolean;
}

/** Binds the listener to `target` (the window); returns the unbind function. */
export function bindAdminKeys(
  target: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>,
  handlers: AdminKeyHandlers,
): () => void {
  let cachedFor: KeyBindings | null = null;
  let cached: ReadonlyMap<string, readonly KeyActionId[]> = new Map();
  const onKeyDown = (raw: Event) => {
    const event = raw as KeyboardEvent;
    const bindings = handlers.bindings();
    if (bindings !== cachedFor) {
      cachedFor = bindings;
      cached = actionsByCode(bindings);
    }
    const actions = cached.get(event.code) ?? [];
    if (actions.length === 0) return;
    const action = adminKeyAction(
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
    handlers.toggle();
  };
  target.addEventListener('keydown', onKeyDown);
  return () => target.removeEventListener('keydown', onKeyDown);
}
