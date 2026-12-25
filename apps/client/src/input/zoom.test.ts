import { afterEach, describe, expect, it, vi } from 'vitest';
import { bindWheelZoom, wheelSteps } from './zoom';

describe('wheelSteps', () => {
  it('normalises pixel, line and page deltas', () => {
    expect(wheelSteps(100, 0, 800)).toBe(1);
    expect(wheelSteps(-3, 1, 800)).toBeCloseTo(-0.48);
    expect(wheelSteps(1, 2, 800)).toBe(3);
  });

  it('caps a single event at three steps', () => {
    expect(wheelSteps(5000, 0, 800)).toBe(3);
    expect(wheelSteps(-5000, 0, 800)).toBe(-3);
  });
});

describe('bindWheelZoom beside a held Shift (R2.1)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('zooms: browsers turn the wheel into a sideways one then', () => {
    vi.stubGlobal('window', new EventTarget());
    const zoom = vi.fn();
    const element = new EventTarget();
    bindWheelZoom(element as HTMLElement, { zoom });
    const wheel = (init: object) =>
      element.dispatchEvent(
        Object.assign(new Event('wheel', { cancelable: true }), { deltaMode: 0, ...init }),
      );
    wheel({ shiftKey: true, deltaX: 100, deltaY: 0 });
    wheel({ shiftKey: true, deltaX: 0, deltaY: -100 });
    // Two fingers on a trackpad move sideways: no zoom.
    wheel({ shiftKey: false, deltaX: 100, deltaY: 0 });
    expect(zoom.mock.calls).toEqual([[1], [-1], [0]]);
  });
});

describe('bindWheelZoom over the HUD (M4.13)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('zooms over an empty area that lets the mouse through, never over a scrolling one', () => {
    const win = new EventTarget();
    vi.stubGlobal('window', win);
    const zoom = vi.fn();
    const unbind = bindWheelZoom(new EventTarget() as HTMLElement, { zoom });
    const wheelOver = (scrollHeight: number) => {
      const event = Object.assign(new Event('wheel', { cancelable: true }), {
        deltaY: 100,
        deltaMode: 0,
      });
      Object.defineProperty(event, 'target', {
        value: { hasAttribute: () => true, scrollHeight, clientHeight: 400 },
      });
      // The fixed `target` stands in for the bubbling from the chat list.
      win.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(wheelOver(900)).toBe(false);
    expect(zoom).not.toHaveBeenCalled();
    expect(wheelOver(400)).toBe(true);
    expect(zoom).toHaveBeenCalledWith(1);
    unbind();
    wheelOver(400);
    expect(zoom).toHaveBeenCalledTimes(1);
  });
});
