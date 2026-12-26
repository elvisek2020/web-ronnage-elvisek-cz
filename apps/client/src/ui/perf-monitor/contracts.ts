/**
 * M4.16 (docs/milestones/M4.16.md §P): „Monitor výkonu“. One switch, the whole panel at once. The frame
 * recorder writes numbers into fixed arrays and allocates nothing per frame; the DOM changes once a
 * second, only where a text differs; while the switch is off nothing of it runs.
 *
 * FINAL CONTRACT (designer).
 */
import type { ServerPerfMessage } from '@ronnage/protocol';

/** Frames the recorder keeps (10 s at 60 FPS): the worst 1 % needs some. */
export const FRAME_WINDOW = 600;
/** How often the panel is written (ms). */
export const PANEL_INTERVAL_MS = 1000;

/** What `FrameRecorder.read()` gives, null before enough frames came. */
export interface FrameStats {
  /** Frames per second over the last second. */
  fps: number;
  /** Mean rate of the slowest 1 % of the frames in the window. */
  worstFps: number;
  /** Mean time between frames (ms) and the share of it spent in our script (0–1). */
  frameMs: number;
  scriptShare: number;
}

/** Read from the renderer once per panel update (`WorldView.renderStats()`). */
export interface RenderStats {
  /** Of the whole last frame, all passes together. */
  drawCalls: number;
  triangles: number;
  textures: number;
  /** Drawing buffer in pixels, after the dynamic resolution. */
  width: number;
  height: number;
  /** „Šetřit baterii“: no more pictures a second than this, null or absent = as many as the screen shows. */
  maxFps?: number | null;
  /** Nothing happens, so many pictures are enough now; null or absent = the full pace. */
  easedFps?: number | null;
}

/** Everything the panel, the copied text and the bug report show. Null = unknown now. */
export interface PerfSnapshot {
  frame: FrameStats | null;
  render: (RenderStats & { quality: 'low' | 'medium' | 'high' }) | null;
  ping: { ms: number; jitterMs: number } | null;
  /** Only for gm and admin. */
  server: ServerPerfMessage | null;
  /** M4.19: `players` without bots, `bots` when some are around (they are drawn like players). */
  around: { players: number; mobs: number; people: number; bots?: number } | null;
}

/** Added to the text of „Zkopírovat měření“ (never a name, an e-mail or an address). */
export interface PerfPlace {
  /** Local date and time as text. */
  at: string;
  version: string;
  zone: string | null;
  position: { x: number; z: number } | null;
  /** Browser and system in short („Safari 26.4, macOS“, „aplikace 1.0.0 (Chromium 150), macOS“). */
  browser: string;
  viewport: { width: number; height: number; pixelRatio: number };
  /** M6.7: only for fingers. */
  tablet?: PerfTablet;
}

/** What a measurement on a tablet says beside the numbers. */
export interface PerfTablet {
  touchPoints: number;
  /** Icon of the home screen, else a tab of the browser. */
  ownWindow: boolean;
  /** Scale of the dynamic resolution now, null = nothing is drawn. */
  scale: number | null;
  /** How many times the browser took the picture away, and the longest time in the background (s). */
  picturesLost: number;
  backgroundS: number;
}
