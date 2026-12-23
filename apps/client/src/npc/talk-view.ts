/**
 * M6 (docs/modules/client-npc.md): where the picture goes while the dialogue is open. The window
 * covers the lower half, so the two who talk stand in the free band above it, side by side in the
 * middle, whichever way the camera looks. Pure; the app hands in page rectangles (CSS px).
 */

export interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** The lower pair of feet stays at least this far above the window. */
const FEET_CLEAR_PX = 28;
/** The compass and its distances. */
const HEAD_CLEAR_PX = 64;
/** Share of the spare height left under the feet: the pair stands low in the band, on the window. */
const SPARE_BELOW = 0.35;

/** How far the picture moves to the left and up so that `pair` stands above `windowTop`. */
export function talkShift(
  pair: Box,
  windowTop: number,
  width: number,
): { readonly x: number; readonly y: number } {
  const spare = windowTop - HEAD_CLEAR_PX - (pair.bottom - pair.top);
  const below = Math.max(FEET_CLEAR_PX, spare * SPARE_BELOW);
  return {
    x: Math.round((pair.left + pair.right) / 2 - width / 2),
    y: Math.round(pair.bottom - (windowTop - below)),
  };
}
