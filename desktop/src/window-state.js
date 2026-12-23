/** Size, position and full screen of the window between runs (`window-state.json` in the profile). */
import { readFileSync, renameSync, writeFileSync } from 'node:fs';

export const MIN_WIDTH = 1024;
export const MIN_HEIGHT = 640;
const DEFAULT_WIDTH = 1440;
const DEFAULT_HEIGHT = 900;
/** At least this much of the title bar must be on a display, else the window could not be moved. */
const GRAB_WIDTH = 120;
const GRAB_HEIGHT = 32;

/** @typedef {{ x: number, y: number, width: number, height: number }} Rect */
/** @typedef {{ x?: number, y?: number, width: number, height: number, maximized: boolean, fullScreen: boolean }} WindowState */
/** @typedef {{ minWidth: number, minHeight: number }} WindowLimits smaller on a display that is smaller */

/** @param {unknown} value @returns {value is number} */
const isNumber = (value) => typeof value === 'number' && Number.isFinite(value);

/** @param {number} value @param {number} min @param {number} max */
const clamp = (value, min, max) => Math.round(Math.max(min, Math.min(max, value)));

/**
 * A usable state from whatever the file holds. Without `x`/`y` the window is centred.
 * @param {unknown} raw @param {readonly Rect[]} workAreas displays, the primary one first
 * @returns {WindowState & WindowLimits}
 */
export function restoreWindowState(raw, workAreas) {
  const saved = /** @type {Record<string, unknown>} */ (
    typeof raw === 'object' && raw !== null ? raw : {}
  );
  const { x, y, width, height } = saved;
  const sized = isNumber(width) && isNumber(height);
  const area =
    (isNumber(x) && isNumber(y) && sized
      ? workAreas.find(
          (display) =>
            Math.min(x + width, display.x + display.width) - Math.max(x, display.x) >= GRAB_WIDTH &&
            y >= display.y - GRAB_HEIGHT / 2 &&
            y + GRAB_HEIGHT <= display.y + display.height,
        )
      : undefined) ?? null;
  const limit = area ?? workAreas[0] ?? { width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT };
  const minWidth = Math.min(MIN_WIDTH, limit.width);
  const minHeight = Math.min(MIN_HEIGHT, limit.height);
  return {
    ...(area ? { x: Math.round(Number(x)), y: Math.round(Number(y)) } : {}),
    width: clamp(sized ? width : DEFAULT_WIDTH, minWidth, limit.width),
    height: clamp(sized ? height : DEFAULT_HEIGHT, minHeight, limit.height),
    minWidth,
    minHeight,
    maximized: saved.maximized === true,
    fullScreen: saved.fullScreen === true,
  };
}

/** @param {string} file @returns {unknown} null when missing or damaged */
export function readStateFile(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/** Whole file or nothing: a crash while writing keeps the old one. @param {string} file @param {WindowState} state */
export function writeStateFile(file, state) {
  try {
    writeFileSync(`${file}.tmp`, `${JSON.stringify(state)}\n`, { mode: 0o600 });
    renameSync(`${file}.tmp`, file);
  } catch {
    // A full or read-only disk must not stop the game; the window only forgets its place.
  }
}
