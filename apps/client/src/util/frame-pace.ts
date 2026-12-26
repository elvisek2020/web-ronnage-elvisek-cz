/**
 * How many pictures a second the page draws at most (docs/modules/client-shell.md „Šetřit baterii“). The screen calls for a picture 60 or 120 times a
 * second; while a cap is set, everything that draws in the world (the picture, the bars, the minimap, the atlas) answers the same calls and
 * leaves the others out, so the browser has nothing to put together in between. The steps are even: every second call at 60, every
 * fourth one at 120.
 */

/** A call this much before its time counts (ms): the calls of the screen are not exact, and a missed one would be a step twice as long. */
const EARLY_MS = 4;
/**
 * The next time leans this much (share) on the call that was drawn: no screen shows exactly 60 a second, and with a clock of our own the two would
 * drift apart until every few seconds a run of steps was too short or too long.
 */
const FOLLOW = 0.1;

/** What the settings allow, and what is enough while nothing happens (`easeFrames`); the lower one counts. */
let settingFps: number | null = null;
let easedFps: number | null = null;
let capFps: number | null = null;
let nextMs = 0;
/** Everybody who asks about the same call gets the same answer. */
let askedMs = -1;
let answer = true;

/** Null = every call of the screen. */
export function setFrameCap(fps: number | null): void {
  settingFps = fps;
  apply();
}

/**
 * So many are enough now, null = the full pace again. Whoever takes it back sees it at once: the very next call of the screen is a picture
 * (`features/calm`, the only one who says it).
 */
export function easeFrames(fps: number | null): void {
  easedFps = fps;
  apply();
}

/** Fewer pictures than the settings allow, because nothing happens: they say nothing about how fast the device is. */
export function framesEased(): boolean {
  return easedFps !== null;
}

function apply(): void {
  const fps =
    settingFps === null || easedFps === null
      ? (settingFps ?? easedFps)
      : Math.min(settingFps, easedFps);
  if (fps === capFps) return;
  capFps = fps;
  nextMs = 0;
  askedMs = -1;
}

export function frameCap(): number | null {
  return capFps;
}

/** Whether to draw in this call; `timestampMs` = what `requestAnimationFrame` gave. */
export function isFrameDue(timestampMs: number): boolean {
  if (capFps === null) return true;
  if (timestampMs === askedMs) return answer;
  askedMs = timestampMs;
  const periodMs = 1000 / capFps;
  answer = timestampMs >= nextMs - EARLY_MS;
  // Behind by a whole picture (the tab was away, a long frame): from here on again.
  if (answer) {
    const lateMs = timestampMs - nextMs;
    nextMs = (lateMs > periodMs ? timestampMs : nextMs + lateMs * FOLLOW) + periodMs;
  }
  return answer;
}
