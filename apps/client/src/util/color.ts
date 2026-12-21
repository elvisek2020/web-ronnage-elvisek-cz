const HEX_COLOR = /^#[0-9a-f]{6}$/i;

/** Neutral grey for a class without a usable colour. */
export const FALLBACK_CLASS_COLOR = '#8a8d91';

/** Class colour from `/api/meta` if it is a `#rrggbb` hex string, else a neutral fallback. */
export function safeColor(color: string | undefined): string {
  return color !== undefined && HEX_COLOR.test(color) ? color : FALLBACK_CLASS_COLOR;
}
