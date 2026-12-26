/**
 * R2.3 chains of events (docs/milestones/R2.md, part "R2.3"): what is not a field of `event_state` (events.ts). Additive in v11.
 * Putting out a fire is `quest_use {objectId}` with the object of the step (quests.ts), answered by `quest_use_state` and
 * `quest_rejected` like any other object.
 */
import { z } from 'zod';
import { EventIdSchema, EventStepIdSchema } from './events';

/**
 * S->C `event_aftermath`: what stays when a chain is over, to every client of the zone when it begins and ends, and after
 * every `self` while it lasts. One per chain. Not an `event_state`: it lasts up to an hour, asks nothing of anybody and
 * another event may run meanwhile.
 */
export const EventAftermathSchema = z.strictObject({
  /** The chain. */
  id: EventIdSchema,
  /** Id of the aftermath (`__EVENT_GUIDE__`), null = over. */
  aftermath: EventStepIdSchema.nullable(),
  /** Its name; only with an aftermath, like the time that is left (count down from the moment of receipt). */
  nameKey: z.string().min(1).max(64).optional(),
  remainingMs: z.number().int().nonnegative().optional(),
});
export type EventAftermathMessage = z.output<typeof EventAftermathSchema>;

/** Client-side check (null = ignore the message). */
export function parseEventAftermath(value: unknown): EventAftermathMessage | null {
  const parsed = EventAftermathSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** Extended by `ServerMessages` (server-messages.ts). */
export interface EventChainServerMessages {
  event_aftermath: EventAftermathMessage;
}
