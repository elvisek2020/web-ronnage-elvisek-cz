import { describe, expect, it, vi } from 'vitest';
import { adminKeyAction, bindAdminKeys } from './admin-keys';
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

describe('adminKeyAction (M4.10 F10)', () => {
  const staff = { inWorld: true, adminOpen: false, staff: true };

  it('opens the panel for staff in the world and closes it while open', () => {
    expect(adminKeyAction(key('F10'), ['admin_menu'], staff)).toBe('toggle_admin');
    expect(
      adminKeyAction(key('F10'), ['admin_menu'], { inWorld: false, adminOpen: true, staff: true }),
    ).toBe('toggle_admin');
    // Another overlay or the game menu is open: nothing.
    expect(adminKeyAction(key('F10'), ['admin_menu'], { ...staff, inWorld: false })).toBeNull();
  });

  it('ignores a player silently, typing, modifiers, repeats and other actions', () => {
    expect(adminKeyAction(key('F10'), ['admin_menu'], { ...staff, staff: false })).toBeNull();
    expect(adminKeyAction(key('F10', { typing: true }), ['admin_menu'], staff)).toBeNull();
    expect(adminKeyAction(key('F10', { ctrlKey: true }), ['admin_menu'], staff)).toBeNull();
    expect(adminKeyAction(key('F10', { repeat: true }), ['admin_menu'], staff)).toBeNull();
    expect(adminKeyAction(key('KeyI'), ['inventory'], staff)).toBeNull();
  });

  it('the listener toggles on the bound key and prevents the browser default only then', () => {
    const listeners = new Map<string, (event: Event) => void>();
    const target = {
      addEventListener: (type: string, fn: (event: Event) => void) => listeners.set(type, fn),
      removeEventListener: vi.fn(),
    };
    const toggle = vi.fn();
    let isStaff = false;
    bindAdminKeys(target, {
      bindings: () => defaultBindings(),
      state: () => ({ inWorld: true, adminOpen: false, staff: isStaff }),
      toggle,
      isTyping: () => false,
    });
    const press = (code: string) => {
      const preventDefault = vi.fn();
      listeners.get('keydown')?.({ code, preventDefault } as unknown as Event);
      return preventDefault.mock.calls.length > 0;
    };
    expect(press('F10')).toBe(false);
    isStaff = true;
    expect(press('F10')).toBe(true);
    expect(press('F9')).toBe(false);
    expect(toggle).toHaveBeenCalledTimes(1);
  });
});
