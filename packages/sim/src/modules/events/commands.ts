/**
 * System commands of `events` (M5.1, docs/milestones/M5.1.md §6.1.1). All of them are SYSTEM
 * commands: an actor answers `forbidden`, a payload that does not parse `invalid_payload`.
 */
import { CHAIN_LIMITS, invasionOf, PositiveInt } from '@ronnage/content-schema';
import { clampXpFactor } from '@ronnage/shared';
import { z } from 'zod';
import type { CommandHandler, CommandResult } from '../../core';
import { setXpFactor } from '../progression';
import { chainSaved, chainsOf, restoreChain, startChain, stopChain } from './chains';
import { startRun, stopRun } from './run';
import { eventsStateOf } from './state';
import {
  EVENT_STOP_REASONS,
  EVENTS_COMMANDS,
  EVENTS_ERRORS,
  XP_BOOST_SOURCES,
  type EventSetXpBoostPayload,
  type EventStartPayload,
  type ChainHoldPayload,
  type ChainRestorePayload,
  type ChainSavedPayload,
  type EventStopPayload,
  type EventsError,
} from './types';

const StartSchema = z.object({ eventId: z.string().min(1).max(64) });
const EventIdSchema = z.string().min(1).max(64);
const StopSchema = z.object({
  reason: z.enum(EVENT_STOP_REASONS),
  eventId: EventIdSchema.optional(),
});
const Ms = z.number().int().nonnegative();
const PartId = z.string().max(CHAIN_LIMITS.maxIdLength).nullable();
const ChainSavedSchema = z.object({ chainId: EventIdSchema, saveId: PositiveInt });
const ChainRestoreSchema = z.object({
  chainId: EventIdSchema,
  step: PartId,
  aftermath: PartId,
  aftermathLeftMs: Ms,
  nextInMs: Ms,
  ageMs: Ms,
});
const ChainHoldSchema = z.object({ hold: z.boolean() });
const SetXpBoostSchema = z.object({
  factor: z.number().min(1),
  source: z.enum(XP_BOOST_SOURCES).nullable(),
});

const fail = (reason: EventsError): CommandResult => ({ ok: false, reason });

/** `events.start {eventId}`: announce an invasion or a chain (`announce_s` 0 → its first wave at once). */
export const startCommand: CommandHandler<EventStartPayload> = {
  type: EVENTS_COMMANDS.start,
  handle(command, ctx) {
    if (command.actor !== null) return fail(EVENTS_ERRORS.forbidden);
    const parsed = StartSchema.safeParse(command.payload);
    if (!parsed.success) return fail(EVENTS_ERRORS.invalid_payload);
    const events = ctx.content.events;
    if (!events) return fail(EVENTS_ERRORS.events_disabled);
    const state = eventsStateOf(ctx.world);
    const chain = chainsOf(ctx).get(parsed.data.eventId);
    if (chain) {
      if (state.runs.chain !== null) return fail(EVENTS_ERRORS.event_running);
      startChain(ctx, chain, 'command');
      return { ok: true };
    }
    const invasion = invasionOf(events, parsed.data.eventId);
    if (!invasion) return fail(EVENTS_ERRORS.unknown_event);
    if (state.runs.invasion !== null) return fail(EVENTS_ERRORS.event_running);
    startRun(ctx, invasion.id, invasion);
    return { ok: true };
  },
};

/**
 * `events.stop {reason, eventId?}`: end a run now (no rewards; a result display only hides). Without `eventId` the staff ends
 * the invasion, or the chain when none runs; a closing zone ends everything.
 */
export const stopCommand: CommandHandler<EventStopPayload> = {
  type: EVENTS_COMMANDS.stop,
  handle(command, ctx) {
    if (command.actor !== null) return fail(EVENTS_ERRORS.forbidden);
    const parsed = StopSchema.safeParse(command.payload);
    if (!parsed.success) return fail(EVENTS_ERRORS.invalid_payload);
    const { reason, eventId } = parsed.data;
    const closes = reason === 'maintenance' || reason === 'shutdown';
    const { invasion, chain } = eventsStateOf(ctx.world).runs;
    let stopped = false;
    if (invasion && (closes || (eventId ?? invasion.eventId) === invasion.eventId)) {
      stopRun(ctx, invasion, reason);
      stopped = true;
    }
    if (stopped && !closes) return { ok: true };
    const wanted = closes ? chain?.eventId : (eventId ?? chain?.eventId);
    const known = wanted === undefined ? undefined : chainsOf(ctx).get(wanted);
    if (known && stopChain(ctx, known, reason)) stopped = true;
    return stopped ? { ok: true } : fail(EVENTS_ERRORS.no_event);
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

/** R2.3 `events.chain_saved {chainId, saveId}`: the state of an ended step is stored, now it pays. A late answer is no error. */
export const chainSavedCommand: CommandHandler<ChainSavedPayload> = {
  type: EVENTS_COMMANDS.chainSaved,
  handle(command, ctx) {
    if (command.actor !== null) return fail(EVENTS_ERRORS.forbidden);
    const parsed = ChainSavedSchema.safeParse(command.payload);
    if (!parsed.success) return fail(EVENTS_ERRORS.invalid_payload);
    const chain = chainsOf(ctx).get(parsed.data.chainId);
    if (!chain) return fail(EVENTS_ERRORS.unknown_event);
    chainSaved(ctx, chain, parsed.data.saveId);
    return { ok: true };
  },
};

/** R2.3 `events.chain_restore`: where the chain was before the restart. Refused once it runs: a command was faster. */
export const chainRestoreCommand: CommandHandler<ChainRestorePayload> = {
  type: EVENTS_COMMANDS.chainRestore,
  handle(command, ctx) {
    if (command.actor !== null) return fail(EVENTS_ERRORS.forbidden);
    const parsed = ChainRestoreSchema.safeParse(command.payload);
    if (!parsed.success) return fail(EVENTS_ERRORS.invalid_payload);
    const { chainId, ...stored } = parsed.data;
    const chain = chainsOf(ctx).get(chainId);
    if (!chain) return fail(EVENTS_ERRORS.unknown_event);
    if (eventsStateOf(ctx.world).runs.chain?.eventId === chainId) {
      return fail(EVENTS_ERRORS.event_running);
    }
    restoreChain(ctx, chain, stored);
    return { ok: true };
  },
};

/** R2.3 `events.chain_hold {hold}`: chains neither start, go on nor come back by themselves while held. */
export const chainHoldCommand: CommandHandler<ChainHoldPayload> = {
  type: EVENTS_COMMANDS.chainHold,
  handle(command, ctx) {
    if (command.actor !== null) return fail(EVENTS_ERRORS.forbidden);
    const parsed = ChainHoldSchema.safeParse(command.payload);
    if (!parsed.success) return fail(EVENTS_ERRORS.invalid_payload);
    eventsStateOf(ctx.world).chainsHeld = parsed.data.hold;
    return { ok: true };
  },
};
