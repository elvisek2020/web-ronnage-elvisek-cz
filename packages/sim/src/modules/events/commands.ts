/**
 * System commands of `events` (M5.1, docs/milestones/M5.1.md §6.1.1). All of them are SYSTEM
 * commands: an actor answers `forbidden`, a payload that does not parse `invalid_payload`.
 */
import { invasionOf } from '@ronnage/content-schema';
import { clampXpFactor } from '@ronnage/shared';
import { z } from 'zod';
import type { CommandHandler, CommandResult } from '../../core';
import { setXpFactor } from '../progression';
import { startRun, stopRun } from './run';
import { eventsStateOf } from './state';
import {
  EVENT_STOP_REASONS,
  EVENTS_COMMANDS,
  EVENTS_ERRORS,
  XP_BOOST_SOURCES,
  type EventSetXpBoostPayload,
  type EventStartPayload,
  type EventStopPayload,
  type EventsError,
} from './types';

const StartSchema = z.object({ eventId: z.string().min(1).max(64) });
const StopSchema = z.object({ reason: z.enum(EVENT_STOP_REASONS) });
const SetXpBoostSchema = z.object({
  factor: z.number().min(1),
  source: z.enum(XP_BOOST_SOURCES).nullable(),
});

const fail = (reason: EventsError): CommandResult => ({ ok: false, reason });

/** `events.start {eventId}`: announce an invasion (`announce_s` 0 → its first wave at once). */
export const startCommand: CommandHandler<EventStartPayload> = {
  type: EVENTS_COMMANDS.start,
  handle(command, ctx) {
    if (command.actor !== null) return fail(EVENTS_ERRORS.forbidden);
    const parsed = StartSchema.safeParse(command.payload);
    if (!parsed.success) return fail(EVENTS_ERRORS.invalid_payload);
    const events = ctx.content.events;
    if (!events) return fail(EVENTS_ERRORS.events_disabled);
    const invasion = invasionOf(events, parsed.data.eventId);
    if (!invasion) return fail(EVENTS_ERRORS.unknown_event);
    const state = eventsStateOf(ctx.world);
    if (state.run !== null) return fail(EVENTS_ERRORS.event_running);
    startRun(ctx, invasion.id, invasion);
    return { ok: true };
  },
};

/** `events.stop {reason}`: end the current run now (no rewards; a result display only hides). */
export const stopCommand: CommandHandler<EventStopPayload> = {
  type: EVENTS_COMMANDS.stop,
  handle(command, ctx) {
    if (command.actor !== null) return fail(EVENTS_ERRORS.forbidden);
    const parsed = StopSchema.safeParse(command.payload);
    if (!parsed.success) return fail(EVENTS_ERRORS.invalid_payload);
    const { run } = eventsStateOf(ctx.world);
    if (run === null) return fail(EVENTS_ERRORS.no_event);
    stopRun(ctx, run, parsed.data.reason);
    return { ok: true };
  },
};

/**
 * `events.set_xp_boost {factor, source}`: the effective XP factor (the server decides schedule vs
 * manual). `events.xp_boost_changed` only when the factor or the source changed.
 */
export const setXpBoostCommand: CommandHandler<EventSetXpBoostPayload> = {
  type: EVENTS_COMMANDS.setXpBoost,
  handle(command, ctx) {
    if (command.actor !== null) return fail(EVENTS_ERRORS.forbidden);
    const parsed = SetXpBoostSchema.safeParse(command.payload);
    if (!parsed.success || !Number.isFinite(parsed.data.factor)) {
      return fail(EVENTS_ERRORS.invalid_payload);
    }
    const events = ctx.content.events;
    const wanted = parsed.data.factor;
    if (!events && wanted !== 1) return fail(EVENTS_ERRORS.events_disabled);
    const maxFactor = events?.xp_boost.max_factor ?? 1;
    if (wanted > maxFactor) return fail(EVENTS_ERRORS.invalid_factor);
    const factor = setXpFactor(ctx, clampXpFactor(wanted, maxFactor));
    const source = factor === 1 ? null : parsed.data.source;
    const state = eventsStateOf(ctx.world);
    const previous = state.xpBoost;
    state.xpBoost = { factor, source };
    if (previous.factor !== factor || previous.source !== source) {
      ctx.bus.emit('events.xp_boost_changed', { factor, previous: previous.factor, source });
    }
    return { ok: true };
  },
};
