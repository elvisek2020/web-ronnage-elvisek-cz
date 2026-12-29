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
  type VoiceMoment,
} from '@ronnage/content-schema';
import type { EncounterChange } from '../encounters/encounter-store';

/** Nobody is cut off by the next one: no shout is longer than this (ms). */
export const SHOUT_MS = 2200;
/** The same of the sentences beside a fight (`Shouts.beside`). */
export const SENTENCE_MS = 3200;

export interface Shout {
  readonly textKey: string;
  /** Clip below `audio/`, null = it is only read: there is none, or somebody speaks already. */
  readonly clip: string | null;
  /** How long the words stand (s), absent = like every shout. */
  readonly showS?: number;
}

/** What somebody has to shout: a person of the content, or (P2) a creature that lives in something. */
export type Calls = MobPerson['calls'] | MobTenant['calls'];

export interface ShoutsOptions {
  readonly rules: VoiceCallRules;
  /** Text key → clip. */
  readonly clips: Readonly<Record<string, string>>;
  readonly random: () => number;
}

/** Everything one of them may have, whoever it is. */
type AnyCalls = Partial<NonNullable<MobPerson['calls']> & NonNullable<MobTenant['calls']>>;
const anyOf = (calls: Calls): AnyCalls => calls ?? {};
const castOf = (calls: Calls) => anyOf(calls).cast ?? {};

function wordsOf(calls: Calls): readonly { readonly text_key: string }[] {
  const { cast, doused, end, fight, flee, lost, phases, used, won } = anyOf(calls);
  return [
    ...(fight ?? []),
    flee,
    end,
    ...Object.values(cast ?? {}),
    ...(phases ?? []),
    ...Object.values(used ?? {}),
    ...[lost, won, doused],
  ].flatMap((word) => (word ? [word] : []));
}

export class Shouts {
  private lastMs = Number.NEGATIVE_INFINITY;
  private voiceMs = Number.NEGATIVE_INFINITY;
  private besideMs = Number.NEGATIVE_INFINITY;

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
    const one = wordsOf(calls).find(({ text_key }) => voiceCallOf(text_key)?.call === call);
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

  /**
   * A sentence beside a fight: it gave the character up, it beat it, its fire was put out. Rare: a chance, one long pause for all of them, and never
   * while the shout of another one is in the air.
   */
  beside(
    calls: Calls,
    moment: VoiceMoment,
    metres: number,
    nowMs: number,
    quiet: boolean,
  ): Shout | null {
    const { moments } = this.options.rules;
    const one = anyOf(calls)[moment];
    if (!moments || !one || metres > moments.radius_m) return null;
    if (nowMs - this.besideMs < moments.pause_s * 1000 || nowMs - this.lastMs < SHOUT_MS)
      return null;
    if (this.options.random() >= moments.chance[moment]) return null;
    this.besideMs = nowMs;
    const shout = this.shout(one.text_key, nowMs, quiet);
    // Longer than a shout, and nobody cuts it off either.
    if (shout.clip !== null) this.voiceMs = nowMs + SENTENCE_MS - SHOUT_MS;
    return { ...shout, showS: moments.show_s };
  }

  /** What these people may shout, to be loaded ahead. */
  clipsOf(calls: Calls): string[] {
    const { clips } = this.options;
    const files = wordsOf(calls).flatMap(({ text_key }) =>
      Object.hasOwn(clips, text_key) ? [clips[text_key]!] : [],
    );
    return [...new Set(files)];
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
  if (byPhase && change !== 'won' && change !== 'died') {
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
    // The character fell: the few words of whoever is sorry for it.
    case 'died':
      return 'won';
    default:
      return null;
  }
}

/**
 * The same of a creature that is no person (the stone Zpátky, a beast): its content says which word belongs to which phase (`MobTenant.calls.phases`).
 * Null = nothing, also for one that shouts like everybody else (Pan domácí).
 */
export function callOfPhase(
  calls: Calls,
  change: EncounterChange | 'broken',
  phase: number,
): VoiceCall | null {
  const { end, phases } = anyOf(calls);
  if (!phases) return null;
  const word =
    change === 'won'
      ? end
      : change === 'began' || change === 'phase'
        ? phases[phase - 1]
        : undefined;
  return word ? (voiceCallOf(word.text_key)?.call ?? null) : null;
}

/** It speaks at the moments of its private fight, never by chance. */
export const isStaged = (calls: Calls): boolean => anyOf(calls).phases !== undefined;

/** What it answers when the character used this object of a quest. */
export const answerOf = (calls: Calls, objectId: string): VoiceCall | null => {
  const used: Readonly<Record<string, { readonly text_key: string } | undefined>> =
    anyOf(calls).used ?? {};
  const word = Object.hasOwn(used, objectId) ? used[objectId] : undefined;
  return word ? (voiceCallOf(word.text_key)?.call ?? null) : null;
};
