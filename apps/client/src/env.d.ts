// eslint-disable-next-line @typescript-eslint/consistent-type-imports -- a top-level import would turn this global declaration file into a module.
type RonnageAudioManifest = import('@ronnage/content-schema').AudioManifest;
// eslint-disable-next-line @typescript-eslint/consistent-type-imports -- see above.
type RonnageRenderCatalog = import('./render/assets/catalog').RenderCatalog;

/** Injected by Vite `define` from /version.json (CalVer RRRRMMDD.HHMM). */
declare const __APP_VERSION__: string;

/**
 * Injected by Vite `define` from the content bundle (`bundle.i18n.cs`): flat map of dotted
 * i18n key -> ICU MessageFormat string.
 */
declare const __I18N_CATALOG_CS__: Readonly<Record<string, string>>;

/**
 * Injected by Vite `define` from the content bundle (`bundle.audio`, content/audio.yaml, M4.4);
 * null when the bundle has no audio part. Read it through `audio/manifest.ts`.
 */
declare const __AUDIO_MANIFEST__: RonnageAudioManifest | null;

/**
 * Injected by Vite `define` from the content bundle (M4.3: assets, appearance, class visuals,
 * render mapping); null for a bundle without them. Read it through `render/assets/catalog.ts`.
 */
declare const __RENDER_CATALOG__: RonnageRenderCatalog | null;

/**
 * Zone scenes compiled from the content bundle by the `ronnageZoneScenes()` Vite plugin
 * (zone id -> map without the navigation grid). Import it dynamically (own chunk).
 */
declare module 'virtual:ronnage-zone-scenes' {
  import type { ZoneScene } from '@ronnage/content-schema';

  const scenes: Readonly<Record<string, ZoneScene>>;
  export default scenes;
}
