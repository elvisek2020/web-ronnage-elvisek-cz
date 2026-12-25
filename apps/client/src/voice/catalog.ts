/**
 * The spoken greetings baked into the build (`__VOICE_CATALOG__`, `voiceCatalogOf` of @ronnage/content-schema,
 * vite.config.ts). Null when nobody speaks and outside a Vite build.
 */
import type { VoiceCatalog } from '@ronnage/content-schema';

export function bakedVoiceCatalog(): VoiceCatalog | null {
  return typeof __VOICE_CATALOG__ === 'undefined' ? null : __VOICE_CATALOG__;
}
