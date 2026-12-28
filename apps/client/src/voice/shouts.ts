/**
 * R2.2 (docs/milestones/R2.md §11.4, docs/modules/client-voice.md): when a creature that is a person shouts and what. Pure: time, distance
 * and chance are handed in. The words are always read; whether they are heard, too, is said by `voice`.
 */
import {
  voiceCallOf,
  type MobPerson,
  type MobTenant,
  type VoiceCall,
  type VoiceCallRules,
} from '@ronnage/content-schema';
import type { EncounterChange } from '../encounters/encounter-store';

/** Nobody is cut off by the next one: no shout is longer than this (ms). */
export const SHOUT_MS = 2200;

export interface Shout {
  readonly textKey: string;
  /** Clip below `audio/`, null = it is only read: there is none, or somebody speaks already. */
  readonly clip: string | null;
}

/** What somebody has to shout: a person of the content, or (P2) a creature that lives in something. */
export type Calls = MobPerson['calls'] | MobTenant['calls'];

export interface ShoutsOptions {
  readonly rules: VoiceCallRules;
  /** Text key → clip. */
  readonly clips: Readonly<Record<string, string>>;
  readonly random: () => number;
}

const lastOf = (calls: Calls) => (calls && 'end' in calls ? calls.end : undefined);
const castOf = (calls: Calls) => (calls && 'cast' in calls ? (calls.cast ?? {}) : {});

export class Shouts {
  private lastMs = Number.NEGATIVE_INFINITY;
  private voiceMs = Number.NEGATIVE_INFINITY;

  constructor(private readonly options: ShoutsOptions) {}

  /** It has just found an enemy, so far from the listener. `quiet` = somebody talks to the player: nothing is heard. */
  finds(calls: Calls, metres: number, nowMs: number, quiet: boolean): Shout | null {
    const { random, rules } = this.options;
    if (!calls || metres > rules.radius_m || nowMs - this.lastMs < rules.gap_s * 1000) return null;
    if (random() >= rules.chance) return null;
    const { fight } = calls;
    const one = fight[Math.min(Math.floor(random() * fight.length), fight.length - 1)];
    return one ? this.shout(one.text_key, nowMs, quiet) : null;
  }

  /** It is beaten and runs: always a word, the pause does not count. */
  flees(calls: Calls, metres: number, nowMs: number, quiet: boolean): Shout | null {
    if (!calls?.flee || metres > this.options.rules.radius_m) return null;
    return this.shout(calls.flee.text_key, nowMs, quiet);
  }

  /** R2.4: a word that has its moment (`callOfFight`): neither chance nor pause decides. Null = it has no such word. */
  says(calls: Calls, call: VoiceCall, nowMs: number, quiet: boolean): Shout | null {
    const words = [...(calls?.fight ?? []), calls?.flee, lastOf(calls)];
    const one = words.find((word) => word && voiceCallOf(word.text_key)?.call === call);
    if (!one) return null;
    // Last words cut off the word before; there is no other time for them.
    if (call === 'end') this.voiceMs = Number.NEGATIVE_INFINITY;
    return this.shout(one.text_key, nowMs, quiet);
  }

  /** P2: it begins this skill and has a word for it. The word says what comes, so no pause holds it back. */
  casts(
    calls: Calls,
    skillId: string,
    metres: number,
    nowMs: number,
    quiet: boolean,
  ): Shout | null {
    const words: Readonly<Record<string, { readonly text_key: string } | undefined>> =
      castOf(calls);
    const one = Object.hasOwn(words, skillId) ? words[skillId] : undefined;
    if (!one || metres > this.options.rules.radius_m) return null;
    return this.shout(one.text_key, nowMs, quiet);
  }

  /** What these people may shout, to be loaded ahead. */
  clipsOf(calls: Calls): string[] {
    if (!calls) return [];
    const { clips } = this.options;
    const { fight, flee } = calls;
    return [...fight, flee, lastOf(calls), ...Object.values(castOf(calls))].flatMap((word) =>
      word && Object.hasOwn(clips, word.text_key) ? [clips[word.text_key]!] : [],
    );
  }

  private shout(textKey: string, nowMs: number, quiet: boolean): Shout {
    const { clips } = this.options;
    this.lastMs = nowMs;
    const speaks = !quiet && nowMs - this.voiceMs >= SHOUT_MS && Object.hasOwn(clips, textKey);
    if (speaks) this.voiceMs = nowMs;
    return { textKey, clip: speaks ? clips[textKey]! : null };
  }
}

/**
 * R2.4: what the creature of a private fight says and when: at its beginning, with every phase, when the pauses get shorter or its cast
 * was broken, and as its last words. Null = nothing. `byPhase` (HN) = one call for each phase in their order: he knows only the orders of the watch, one after the other.
 */
export function callOfFight(
  change: EncounterChange | 'broken',
  { phase, phases }: { readonly phase: number; readonly phases: number },
  byPhase = false,
): VoiceCall | null {
  if (byPhase && change !== 'won') {
    if (change === 'began') return 'call1';
    return change === 'phase' ? (phase === 2 ? 'call2' : 'call3') : null;
  }
  switch (change) {
    case 'began':
      return 'call2';
    case 'phase':
      return phase === phases ? 'call4' : 'call1';
    case 'hurried':
    case 'broken':
      return 'call3';
    case 'won':
      return 'end';
    default:
      return null;
  }
}
