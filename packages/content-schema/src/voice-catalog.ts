/**
 * M6.5 (ADR 0086): which greeting has which clip. `voiceCatalogOf` bakes it into the client build as `__VOICE_CATALOG__`
 * (apps/client/vite.config.ts). Pure, no I/O, only type imports.
 */
import type { VoiceCallRules, VoiceRules, VoicesContent } from './voices';

/**
 * Greetings that may be spoken, the last part of `npc_text.<name>.<greeting>`; `road` = somebody who walks, met between two stops.
 * R2.2: `quest` = while a quest of chapter 7 runs, `ember` = after that chapter, `again2` = another one of `again`.
 */
export const VOICE_GREETINGS = [
  'first',
  'again',
  'after',
  'road',
  'quest',
  'ember',
  'again2',
] as const;
export type VoiceGreeting = (typeof VOICE_GREETINGS)[number];
/** R2.2: shouts of creatures that are people, the last part of `mob_call.<voice>.<call>` (`MobPerson.calls`). R2.4: `end` = the last words of who fades. */
export const VOICE_CALLS = ['call1', 'call2', 'call3', 'call4', 'flee', 'end'] as const;
export type VoiceCall = (typeof VOICE_CALLS)[number];

/** `npc_text.<name>.<greeting>` taken apart, null for every other key. */
export function voiceLineOf(textKey: string): { name: string; greeting: VoiceGreeting } | null {
  const [, name, last] = /^npc_text\.([a-z0-9_]+)\.([a-z0-9_]+)$/.exec(textKey) ?? [];
  const greeting = VOICE_GREETINGS.find((known) => known === last);
  return name && greeting ? { name, greeting } : null;
}

/** `mob_call.<voice>.<call>` taken apart, null for every other key. */
export function voiceCallOf(textKey: string): { voice: string; call: VoiceCall } | null {
  const [, voice, last] = /^mob_call\.([a-z0-9_]+)\.([a-z0-9]+)$/.exec(textKey) ?? [];
  const call = VOICE_CALLS.find((known) => known === last);
  return voice && call ? { voice, call } : null;
}

/** The text on the screen of a recorded line `<name>.<greeting>` or `<voice>.<call>` (tools/asset-pipeline/recipes/voices.yaml). */
export function voiceTextKey(of: string): string {
  const call = `mob_call.${of}`;
  return voiceCallOf(call) ? call : `npc_text.${of}`;
}

/** Id of the clip in content/assets.yaml (`asset.voice_<name>_<greeting or call>`), null when the key cannot be spoken. */
export function voiceAssetId(textKey: string): string | null {
  const line = voiceLineOf(textKey);
  if (line) return `asset.voice_${line.name}_${line.greeting}`;
  const shout = voiceCallOf(textKey);
  return shout && `asset.voice_${shout.voice}_${shout.call}`;
}

export interface VoiceCatalog {
  rules: VoiceRules;
  /** Id of the person → text key of the greeting → clip below `audio/`, like the paths of content/audio.yaml. */
  people: Record<string, Record<string, string>>;
  /** R2.2: shouts, absent = creatures say nothing. `clips`: text key → clip like above; one without a clip is only read. */
  calls?: { rules: VoiceCallRules; clips: Record<string, string> };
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
  const clips: Record<string, string> = {};
  for (const textKey of Object.keys(voices.lines)) {
    const line = voiceLineOf(textKey);
    const clip = assets?.files[voiceAssetId(textKey) ?? ''];
    if (!clip || clip.planned || !clip.file.startsWith(AUDIO_DIR)) continue;
    const file = clip.file.slice(AUDIO_DIR.length);
    if (line) (people[`npc.${line.name}`] ??= {})[textKey] = file;
    else clips[textKey] = file;
  }
  const { rules, calls } = voices;
  if (Object.keys(people).length === 0 && !calls) return null;
  return { rules, people, ...(calls ? { calls: { rules: calls, clips } } : {}) };
}
