/**
 * The audio manifest baked into the build from the content bundle (`bundle.audio`, compiled from
 * content/audio.yaml and validated by content-build). Null when the bundle has no audio part.
 */
import type { AudioManifest } from '@ronnage/content-schema';

export function bakedAudioManifest(): AudioManifest | null {
  return __AUDIO_MANIFEST__;
}

/** URL of a manifest path (`music/title.m4a` → `<base>audio/music/title.m4a`). */
export function audioFileUrl(baseUrl: string, path: string): string {
  const base = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  return `${base}audio/${path}`;
}
