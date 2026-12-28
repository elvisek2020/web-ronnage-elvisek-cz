/**
 * Key art and logo slots (M4.4 §3.1). The one place that names the art files; the images are not
 * in the repository yet (the user supplies them). Missing files are detected at runtime (an
 * `Image` that fails to load, incl. the SPA fallback answering with index.html) and the screens
 * fall back to the CSS gradient / text wordmark.
 */

/** Files under `apps/client/public/` (served from `<BASE_URL>`). */
export const ART_FILES = {
  /** Title, login/registration, verify and message screens. 16:9, ≥ 2560×1440, WebP. */
  title: 'art/title.webp',
  /** Lobby (character select) background. 16:9, ≥ 2560×1440, WebP. */
  lobby: 'art/lobby.webp',
  /** The runes of its platform as a mask (`tools/asset-pipeline/scripts/lobby-runes.mjs`), the same size. */
  lobbyRunes: 'art/lobby-runes.webp',
  /** Logo (word mark) on the title screen; transparent SVG. */
  logo: 'art/logo-wordmark.svg',
} as const;

export type ArtSlot = keyof typeof ART_FILES;

/** URL of an art slot (`<base>art/title.webp`). */
export function artUrl(baseUrl: string, slot: ArtSlot): string {
  const base = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  return `${base}${ART_FILES[slot]}`;
}
