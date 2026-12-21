/**
 * Small FPS counter in a corner (M4.4 §4.6), shown while `settings.graphics.showFps` is on.
 * Counts `requestAnimationFrame` callbacks and updates the text once per second; the rAF loop runs
 * only while visible. Measures the page frame rate, so it works on every screen.
 */
import type { Translate } from '../i18n/translator';
import { el } from './dom';

/** Length of one measuring window (ms). */
export const FPS_WINDOW_MS = 1000;
/** A gap longer than this (background tab, paused rAF) restarts the window instead of averaging. */
export const FPS_MAX_GAP_MS = 1000;

/**
 * Pure frame counter: feed it every frame's timestamp; it returns the rounded frame rate once per
 * window, otherwise null.
 */
export class FpsCounter {
  private start: number | null = null;
  private last = 0;
  private frames = 0;

  constructor(
    private readonly windowMs = FPS_WINDOW_MS,
    private readonly maxGapMs = FPS_MAX_GAP_MS,
  ) {}

  frame(nowMs: number): number | null {
    if (this.start === null || nowMs < this.last || nowMs - this.last > this.maxGapMs) {
      this.start = nowMs;
      this.last = nowMs;
      this.frames = 0;
      return null;
    }
    this.last = nowMs;
    this.frames += 1;
    const elapsed = nowMs - this.start;
    if (elapsed < this.windowMs) return null;
    const fps = Math.round((this.frames * 1000) / elapsed);
    this.start = nowMs;
    this.frames = 0;
    return fps;
  }

  reset(): void {
    this.start = null;
    this.frames = 0;
  }
}

export interface FpsMeter {
  readonly element: HTMLElement;
  setVisible(visible: boolean): void;
  dispose(): void;
}

export function createFpsMeter(t: Translate): FpsMeter {
  const element = el('div', { className: 'fps-meter', attrs: { 'aria-hidden': 'true' } });
  element.hidden = true;
  const counter = new FpsCounter();
  let handle: number | null = null;

  const tick = (now: number) => {
    const fps = counter.frame(now);
    if (fps !== null) element.textContent = t('ui.settings.fps', { fps });
    handle = requestAnimationFrame(tick);
  };
  const stop = () => {
    if (handle !== null) cancelAnimationFrame(handle);
    handle = null;
    counter.reset();
  };

  return {
    element,
    setVisible(visible) {
      element.hidden = !visible;
      if (!visible) {
        stop();
        return;
      }
      if (handle !== null) return;
      // Empty (hidden by CSS) until the first window completes; no misleading "0 FPS".
      element.textContent = '';
      handle = requestAnimationFrame(tick);
    },
    dispose() {
      stop();
      element.remove();
    },
  };
}
