/**
 * M6.5 (ADR 0086): which greeting has which clip. `voiceCatalogOf` bakes it into the client build as `__VOICE_CATALOG__`
 * (apps/client/vite.config.ts). Pure, no I/O, only type imports.
 */
import type { VoiceRules, VoicesContent } from './voices';

/** Greetings that may be spoken, the last part of `npc_text.<name>.<greeting>`; `road` = somebody who walks, met between two stops. */
export const VOICE_GREETINGS = ['first', 'again', 'after', 'road'] as const;
export type VoiceGreeting = (typeof VOICE_GREETINGS)[number];

/** `npc_text.<name>.<greeting>` taken apart, null for every other key. */
export function voiceLineOf(textKey: string): { name: string; greeting: VoiceGreeting } | null {
  const [, name, last] = /^npc_text\.([a-z0-9_]+)\.([a-z0-9_]+)$/.exec(textKey) ?? [];
  const greeting = VOICE_GREETINGS.find((known) => known === last);
  return name && greeting ? { name, greeting } : null;
}

/** Id of the clip in content/assets.yaml (`asset.voice_<name>_<greeting>`), null when the key cannot be spoken. */
export function voiceAssetId(textKey: string): string | null {
  const line = voiceLineOf(textKey);
  return line && `asset.voice_${line.name}_${line.greeting}`;
}

export interface VoiceCatalog {
  rules: VoiceRules;
  /** Id of the person → text key of the greeting → clip below `audio/`, like the paths of content/audio.yaml. */
  people: Record<string, Record<string, string>>;
}

export interface VoiceCatalogSource {
  voices?: VoicesContent | undefined;
  assets?: { files: Readonly<Record<string, { file: string; planned?: boolean | undefined }>> };
}

const AUDIO_DIR = 'audio/';

/** The spoken greetings that have a clip, null when nobody speaks. */
export function voiceCatalogOf({ voices, assets }: VoiceCatalogSource): VoiceCatalog | null {
  if (!voices) return null;
  const people: VoiceCatalog['people'] = {};
  for (const textKey of Object.keys(voices.lines)) {
    const line = voiceLineOf(textKey);
    const clip = assets?.files[voiceAssetId(textKey) ?? ''];
    if (!line || !clip || clip.planned || !clip.file.startsWith(AUDIO_DIR)) continue;
    (people[`npc.${line.name}`] ??= {})[textKey] = clip.file.slice(AUDIO_DIR.length);
  }
  return Object.keys(people).length > 0 ? { rules: voices.rules, people } : null;
}
