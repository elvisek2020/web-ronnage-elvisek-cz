import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isKeyboardWidget, trackKeyboardFocus } from './keyboard-focus';

describe('control focused by keyboard', () => {
  const listeners = new Map<string, (event: unknown) => void>();
  const emit = (type: string, event: unknown = {}) => listeners.get(type)?.(event);
  let stop = () => {};
  const button = {} as EventTarget;

  beforeEach(() => {
    vi.useFakeTimers();
    stop = trackKeyboardFocus({
      addEventListener: (type: string, run: unknown) =>
        listeners.set(type, run as (event: unknown) => void),
      removeEventListener: (type: string) => listeners.delete(type),
    });
  });
  afterEach(() => {
    stop();
    vi.useRealTimers();
  });

  it('is the one Tab moved to, until the mouse is used or the focus moves on', () => {
    emit('keydown', { key: 'Tab' });
    emit('focusin', { target: button });
    vi.runAllTimers();
    expect(isKeyboardWidget(button)).toBe(true);
    expect(isKeyboardWidget(null)).toBe(false);
    emit('pointerdown');
    expect(isKeyboardWidget(button)).toBe(false);
  });

  it('is not one a script or a click focused, also not after a Tab the game took', () => {
    emit('focusin', { target: button });
    expect(isKeyboardWidget(button)).toBe(false);
    // Tab picked a target, a moment later a closed window gives the focus back.
    emit('keydown', { key: 'Tab' });
    vi.runAllTimers();
    emit('focusin', { target: button });
    expect(isKeyboardWidget(button)).toBe(false);
  });

  it('stops watching', () => {
    stop();
    expect(listeners.size).toBe(0);
  });
});
