/**
 * When a line that fits only a moment is true (docs/modules/client-voice.md „Věty pro chvíli“): the evening, rain, fog, what an event left behind, the own
 * story. Pure: everything it asks about is handed in, and all of it is known to the client anyway.
 */
import {
  VOICE_OCCASIONS,
  voicePassingOf,
  type VoiceEvent,
  type VoicePassingRules,
  type WeatherKind,
} from '@ronnage/content-schema';
import { isHour } from '../companions/talk';

export interface OccasionFacts {
  /** The weather as it is drawn around the character, null = it is not seen (a room, no 3D world). */
  weather(): WeatherKind | null;
  /** Hour of the day of the world 0–24, null = there is no sky. */
  hour(): number | null;
  isDone(questId: string): boolean;
  /** The aftermath of this chain that lasts, null = none, or the character is too weak to have a part in the chain. */
  aftermathOf(chainId: string): string | null;
  /** The last invasion whose end was seen here, and how long ago (ms). */
  lastInvasion(): {
    readonly id: string;
    readonly outcome: string;
    readonly agoMs: number;
  } | null;
  /** The character stands in the smoke of a lost chain: nobody jokes there. */
  inSmoke(): boolean;
}

/** 0 = goes first; null = an ordinary line, which gives way to all of these. */
export function occasionRank(textKey: string): number | null {
  const rank = VOICE_OCCASIONS.findIndex((one) => one === voicePassingOf(textKey)?.passing);
  return rank < 0 ? null : rank;
}

/** Words about how an event ended: gone with its aftermath, so they need not wait for the turn of the ordinary line (`Passing.plan`). */
export function isAboutEvent(textKey: string): boolean {
  const kind = voicePassingOf(textKey)?.passing;
  return kind === 'event_won' || kind === 'event_lost';
}

function isAfter(event: VoiceEvent | undefined, facts: OccasionFacts): boolean {
  if (!event) return false;
  if ('aftermath' in event) return facts.aftermathOf(event.id) === event.aftermath;
  const last = facts.lastInvasion();
  return (
    last !== null &&
    last.id === event.id &&
    last.outcome === event.outcome &&
    last.agoMs <= event.for_s * 1000
  );
}

/** Whether this line may be said now. */
export function isTrueNow(
  textKey: string,
  { evening, when }: Pick<VoicePassingRules, 'evening' | 'when'>,
  facts: OccasionFacts,
): boolean {
  const kind = voicePassingOf(textKey)?.passing;
  const own = when?.[textKey];
  if (own?.quest_done !== undefined && !facts.isDone(own.quest_done)) return false;
  if (own?.quest_open !== undefined && facts.isDone(own.quest_open)) return false;
  // In the smoke only the words for it are not out of place.
  if (kind !== 'event_lost' && facts.inSmoke()) return false;
  switch (kind) {
    case 'event_won':
    case 'event_lost':
      return isAfter(own?.event, facts);
    case 'rain':
    case 'fog':
      return facts.weather() === kind;
    case 'evening': {
      const hour = facts.hour();
      return evening !== undefined && hour !== null && isHour(hour, evening.from, evening.to);
    }
    default:
      return true;
  }
}
