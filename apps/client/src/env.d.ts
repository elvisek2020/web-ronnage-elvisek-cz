/** Injected by Vite `define` from /version.json (CalVer RRRRMMDD.HHMM). */
declare const __APP_VERSION__: string;

/**
 * Injected by Vite `define` from the content bundle (`bundle.i18n.cs`): flat map of dotted
 * i18n key -> ICU MessageFormat string.
 */
declare const __I18N_CATALOG_CS__: Readonly<Record<string, string>>;

/**
 * Zone scenes compiled from the content bundle by the `ronnageZoneScenes()` Vite plugin
 * (zone id -> map without the navigation grid). Import it dynamically (own chunk).
 */
declare module 'virtual:ronnage-zone-scenes' {
  import type { ZoneScene } from '@ronnage/content-schema';

  const scenes: Readonly<Record<string, ZoneScene>>;
  export default scenes;
}
