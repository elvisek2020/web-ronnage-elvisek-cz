import { describe, expect, it, vi } from 'vitest';
import { bindInventoryKeys, inventoryKeyAction } from './inventory-keys';
import { defaultBindings } from './keymap';
import type { WorldKeyEvent } from './world-keys';

const key = (code: string, extra: Partial<WorldKeyEvent> = {}): WorldKeyEvent => ({
  code,
  repeat: false,
  ctrlKey: false,
  altKey: false,
  metaKey: false,
  typing: false,
  ...extra,
});

describe('inventoryKeyAction', () => {
  const world = { inWorld: true };

  it('toggles the bag of the character window only while the world accepts input', () => {
    expect(inventoryKeyAction(key('KeyI'), ['inventory'], world)).toBe('toggle_inventory');
    // An overlay above (map, menu, destroy dialog) or a lost connection: nothing.
    expect(inventoryKeyAction(key('KeyI'), ['inventory'], { inWorld: false })).toBeNull();
  });

  it('picks up only while the world accepts input', () => {
    expect(inventoryKeyAction(key('KeyF'), ['pickup'], world)).toBe('pickup');
    expect(inventoryKeyAction(key('KeyF'), ['pickup'], { inWorld: false })).toBeNull();
  });

  it('ignores typing, modifiers and auto-repeat', () => {
    expect(inventoryKeyAction(key('KeyI', { typing: true }), ['inventory'], world)).toBeNull();
    expect(inventoryKeyAction(key('KeyI', { ctrlKey: true }), ['inventory'], world)).toBeNull();
    expect(inventoryKeyAction(key('KeyG', { altKey: true }), ['pickup'], world)).toBeNull();
    expect(inventoryKeyAction(key('KeyG', { repeat: true }), ['pickup'], world)).toBeNull();
    expect(inventoryKeyAction(key('KeyQ'), ['camera_left'], world)).toBeNull();
  });
});

describe('bindInventoryKeys', () => {
  it('routes bound keys to the handlers and unbinds', () => {
    const listeners = new Map<string, (event: Event) => void>();
    const target = {
      addEventListener: (type: string, listener: (event: Event) => void) =>
        listeners.set(type, listener),
      removeEventListener: (type: string) => listeners.delete(type),
    } as unknown as Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;
    const toggleInventory = vi.fn();
    const pickup = vi.fn();
    const toggleQuests = vi.fn();
    const bindings = defaultBindings();
    let widget = false;
    const unbind = bindInventoryKeys(target, {
      bindings: () => bindings,
      state: () => ({ inWorld: true }),
      toggleInventory,
      pickup,
      toggleQuests,
      isTyping: () => false,
      isWidget: () => widget,
    });
    const press = (code: string, repeat = false) => {
      const event = {
        code,
        repeat,
        preventDefault: vi.fn(),
        target: null,
      } as unknown as Event;
      listeners.get('keydown')?.(event);
      return event as unknown as { preventDefault: ReturnType<typeof vi.fn> };
    };
    expect(press('KeyI').preventDefault).toHaveBeenCalled();
    press('Space'); // M4.16: F and Space
    press('KeyJ');
    expect(toggleQuests).toHaveBeenCalledTimes(1);
    expect(press('KeyW').preventDefault).not.toHaveBeenCalled();
    expect(toggleInventory).toHaveBeenCalledTimes(1);
    expect(pickup).toHaveBeenCalledTimes(1);
    // M4.16: a held Space does it once and never scrolls the page.
    expect(press('Space', true).preventDefault).toHaveBeenCalled();
    expect(press('KeyF', true).preventDefault).not.toHaveBeenCalled();
    expect(pickup).toHaveBeenCalledTimes(1);
    // A control the player walked to with Tab keeps Space, F still belongs to the game.
    widget = true;
    expect(press('Space').preventDefault).not.toHaveBeenCalled();
    expect(press('Space', true).preventDefault).not.toHaveBeenCalled();
    expect(pickup).toHaveBeenCalledTimes(1);
    press('KeyF');
    expect(pickup).toHaveBeenCalledTimes(2);
    unbind();
    expect(listeners.has('keydown')).toBe(false);
  });
});
