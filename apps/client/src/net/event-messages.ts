/**
 * M5.1 events lite (docs/milestones/M5.1.md §3, §8.1, ADR 0033): checks of the S->C `event_state`,
 * `event_progress` and `event_reward`. The protocol's Zod schemas do the shape check (extra fields,
 * unknown kinds and phases reject the whole message); on top, a state must be consistent with its
 * kind, so a malformed message never reaches the banner or the XP badge. Null = ignore.
 */
import {
  XP_BOOST_EVENT_ID,
  parseEventAftermath,
  parseEventProgress,
  parseEventReward,
  parseEventState,
  type EventAftermathMessage,
  type EventProgressMessage,
  type EventRewardMessage,
  type EventStateMessage,
} from '@ronnage/protocol';

/**
 * A valid `event_state`, or null. An invasion and a chain never carry an XP factor, only a chain has a step; an active XP boost
 * (`running`) must carry its factor, and the boost's id is always `xp_boost`. A wave above the
 * total is malformed.
 */
export function toEventState(value: unknown): EventStateMessage | null {
  const message = parseEventState(value);
  if (!message) return null;
  const { step, need, done, out, threat } = message;
  if (message.kind === 'chain') {
    // R2.3: the client looks the step up in its guide, a state without one says nothing.
    if (step === undefined) return null;
    if (need !== undefined && done !== undefined && done > need) return null;
  } else if ([step, need, done, out, threat].some((field) => field !== undefined)) {
    return null;
  }
  if (message.kind === 'xp_boost') {
    if (message.id !== XP_BOOST_EVENT_ID) return null;
    if (message.phase !== 'running' && message.phase !== 'ended') return null;
    if (message.phase === 'running' && message.xpFactor === undefined) return null;
    return message;
  }
  if (message.xpFactor !== undefined || message.xpSource !== undefined) return null;
  if (message.wave !== undefined && message.waves !== undefined && message.wave > message.waves) {
    return null;
  }
  return message;
}

/** A valid `event_progress` (share 0..1), or null. */
export function toEventProgress(value: unknown): EventProgressMessage | null {
  return parseEventProgress(value);
}

/** A valid `event_aftermath`, or null: one that lasts must say its name and how long (R2.3). */
export function toEventAftermath(value: unknown): EventAftermathMessage | null {
  const message = parseEventAftermath(value);
  if (!message || message.aftermath === null) return message;
  return message.nameKey === undefined || message.remainingMs === undefined ? null : message;
}

/** A valid `event_reward`, or null. */
export function toEventReward(value: unknown): EventRewardMessage | null {
  return parseEventReward(value);
}
