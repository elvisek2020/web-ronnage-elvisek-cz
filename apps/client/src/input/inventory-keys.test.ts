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
  const world = { inWorld: true, inventoryOpen: false };

  it('opens the inventory in the world and closes it while it is open', () => {
    expect(inventoryKeyAction(key('KeyI'), ['inventory'], world)).toBe('toggle_inventory');
    expect(
      inventoryKeyAction(key('KeyI'), ['inventory'], { inWorld: false, inventoryOpen: true }),
    ).toBe('toggle_inventory');
    expect(
      inventoryKeyAction(key('KeyI'), ['inventory'], { inWorld: false, inventoryOpen: false }),
    ).toBeNull();
  });

  it('picks up only while the world accepts input', () => {
    expect(inventoryKeyAction(key('KeyG'), ['pickup'], world)).toBe('pickup');
    expect(
      inventoryKeyAction(key('KeyG'), ['pickup'], { inWorld: false, inventoryOpen: true }),
    ).toBeNull();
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
    const bindings = defaultBindings();
    const unbind = bindInventoryKeys(target, {
      bindings: () => bindings,
      state: () => ({ inWorld: true, inventoryOpen: false }),
      toggleInventory,
      pickup,
      isTyping: () => false,
    });
    const press = (code: string) => {
      const event = {
        code,
        repeat: false,
        preventDefault: vi.fn(),
        target: null,
      } as unknown as Event;
      listeners.get('keydown')?.(event);
      return event as unknown as { preventDefault: ReturnType<typeof vi.fn> };
    };
    expect(press('KeyI').preventDefault).toHaveBeenCalled();
    press('KeyG');
    expect(press('KeyW').preventDefault).not.toHaveBeenCalled();
    expect(toggleInventory).toHaveBeenCalledTimes(1);
    expect(pickup).toHaveBeenCalledTimes(1);
    unbind();
    expect(listeners.has('keydown')).toBe(false);
  });
});
