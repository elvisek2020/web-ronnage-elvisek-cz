import { isWorldThrough } from './world-through';

/** Anything that can zoom by signed steps (positive = out). */
export interface Zoomable {
  zoom(steps: number): void;
}

/** Pixels of wheel delta per zoom step; trackpads send many small deltas, mice ~100 per notch. */
const PIXELS_PER_STEP = 100;
const LINE_HEIGHT_PX = 16;

/** Converts a wheel event delta to zoom steps, normalising line/page delta modes. */
export function wheelSteps(deltaY: number, deltaMode: number, pageHeight: number): number {
  const pixels =
    deltaMode === 1 ? deltaY * LINE_HEIGHT_PX : deltaMode === 2 ? deltaY * pageHeight : deltaY;
  return Math.max(-3, Math.min(3, pixels / PIXELS_PER_STEP));
}

/**
 * Zooms `target` with the mouse wheel over `element` and over the empty HUD areas that let the mouse
 * through (M4.13, `world-through.ts`); returns an unbind function.
 */
export function bindWheelZoom(element: HTMLElement, target: Zoomable): () => void {
  const onWheel = (event: WheelEvent) => {
    event.preventDefault();
    // Beside a held Shift (R2.1: the other page of the bar) browsers turn the wheel into a sideways one.
    const delta = event.shiftKey && event.deltaY === 0 ? event.deltaX : event.deltaY;
    target.zoom(wheelSteps(delta, event.deltaMode, element.clientHeight));
  };
  const onHudWheel = (event: WheelEvent) => {
    if (isWorldThrough(event.target)) onWheel(event);
  };
  element.addEventListener('wheel', onWheel, { passive: false });
  window.addEventListener('wheel', onHudWheel, { passive: false });
  return () => {
    element.removeEventListener('wheel', onWheel);
    window.removeEventListener('wheel', onHudWheel);
  };
}
