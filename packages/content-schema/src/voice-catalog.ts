/**
 * M6.5 (ADR 0086): which greeting has which clip. `voiceCatalogOf` bakes it into the client build as `__VOICE_CATALOG__`
 * (apps/client/vite.config.ts). Pure, no I/O, only type imports.
 */
import type { VoiceCallRules, VoicePassingRules, VoiceRules, VoicesContent } from './voices';

/**
 * Greetings that may be spoken, the last part of `npc_text.<name>.<greeting>`; `road` = somebody who walks, met between two stops.
 * R2.2: `quest` = while a quest of chapter 7 runs, `ember` = after that chapter. `home` = where the own story brought somebody.
 */
export const VOICE_GREETINGS = [
  'first',
  'again',
  'after',
  'road',
  'quest',
  'ember',
  'home',
] as const;
export type VoiceGreeting = (typeof VOICE_GREETINGS)[number];
/**
 * What a person says when somebody walks past, no part of a dialogue: the last part of `npc_text.<name>.<pass1…pass3>`. One is recorded for
 * nearly everybody; another one needs only a recording and its lines in content.
 */
export const VOICE_PASSING = ['pass1', 'pass2', 'pass3'] as const;
export type VoicePassing = (typeof VOICE_PASSING)[number];
/**
 * The same, but only while something holds, in the place of what that person says otherwise (`npc_text.<name>.evening`). When it holds is decided by the
 * client (`voice/occasions.ts`) from the rules `passing.evening` and `passing.when`; the first ones matter more.
 */
export const VOICE_OCCASIONS = ['event_won', 'event_lost', 'rain', 'fog', 'evening'] as const;
export type VoiceOccasion = (typeof VOICE_OCCASIONS)[number];
/** R2.2: shouts of creatures that are people, the last part of `mob_call.<voice>.<call>` (`MobPerson.calls`). R2.4: `end` = the last words of who fades. */
export const VOICE_CALLS = [
  'call1',
  'call2',
  'call3',
  'call4',
  'flee',
  'end',
  // It lost sight of the character, it beat it, the character put out its fire (`VOICE_MOMENTS`).
  'lost',
  'won',
  'doused',
  // The second word of the stone Zpátky, the answer to whoever taught it.
  'come',
] as const;
export type VoiceCall = (typeof VOICE_CALLS)[number];

/** `npc_text.<name>.<greeting>` taken apart, null for every other key. */
export function voiceLineOf(textKey: string): { name: string; greeting: VoiceGreeting } | null {
  const [, name, last] = /^npc_text\.([a-z0-9_]+)\.([a-z0-9_]+)$/.exec(textKey) ?? [];
  const greeting = VOICE_GREETINGS.find((known) => known === last);
  return name && greeting ? { name, greeting } : null;
}

/** `npc_text.<name>.<pass1…pass3, or an occasion>` taken apart, null for every other key. */
export function voicePassingOf(
  textKey: string,
): { name: string; passing: VoicePassing | VoiceOccasion } | null {
  const [, name, last] = /^npc_text\.([a-z0-9_]+)\.([a-z0-9_]+)$/.exec(textKey) ?? [];
  const passing = [...VOICE_PASSING, ...VOICE_OCCASIONS].find((known) => known === last);
  return name && passing ? { name, passing } : null;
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

/** Id of the clip in content/assets.yaml (`asset.voice_<name>_<greeting, pass or call>`), null when the key cannot be spoken. */
export function voiceAssetId(textKey: string): string | null {
  const line = voiceLineOf(textKey);
  if (line) return `asset.voice_${line.name}_${line.greeting}`;
  const remark = voicePassingOf(textKey);
  if (remark) return `asset.voice_${remark.name}_${remark.passing}`;
  const shout = voiceCallOf(textKey);
  return shout && `asset.voice_${shout.voice}_${shout.call}`;
}

export interface VoiceCatalog {
  rules: VoiceRules;
  /** Id of the person → text key of the greeting → clip below `audio/`, like the paths of content/audio.yaml. */
  people: Record<string, Record<string, string>>;
  /** R2.2: shouts, absent = creatures say nothing. `clips`: text key → clip like above; one without a clip is only read. */
  calls?: { rules: VoiceCallRules; clips: Record<string, string> };
  /** What is said when somebody walks past, absent = nothing. `people` like above: a line without a clip is not said at all. */
  passing?: { rules: VoicePassingRules; people: Record<string, Record<string, string>> };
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
  const passers: VoiceCatalog['people'] = {};
  for (const textKey of Object.keys(voices.lines)) {
    const line = voiceLineOf(textKey);
    const remark = voicePassingOf(textKey);
    const clip = assets?.files[voiceAssetId(textKey) ?? ''];
    if (!clip || clip.planned || !clip.file.startsWith(AUDIO_DIR)) continue;
    const file = clip.file.slice(AUDIO_DIR.length);
    if (line) (people[`npc.${line.name}`] ??= {})[textKey] = file;
    else if (remark) (passers[`npc.${remark.name}`] ??= {})[textKey] = file;
    else clips[textKey] = file;
  }
  const { rules, calls, passing } = voices;
  const passes = passing && Object.keys(passers).length > 0;
  if (Object.keys(people).length === 0 && !calls && !passes) return null;
  return {
    rules,
    people,
    ...(calls ? { calls: { rules: calls, clips } } : {}),
    ...(passes ? { passing: { rules: passing, people: passers } } : {}),
  };
}
