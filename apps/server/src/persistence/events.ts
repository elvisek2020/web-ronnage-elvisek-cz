/**
 * Drizzle implementation of EventRepository (M5.1, docs/milestones/M5.1.md §4.2, ADR 0033).
 * Semantics are documented on the interface in events/types.ts. "At most one open run per zone and
 * kind" is the partial unique index `event_run_one_open_idx`; a unique violation (23505,
 * `isUniqueViolation` from ./pg-errors) maps to `already_open` with the open row, never thrown.
 *
 * Errors other than that propagate unchanged. Drizzle's query errors carry the bound parameters
 * (ids, operator labels), so the CLI prints `safeErrorMessage` anyway.
 */
import { and, asc, desc, eq, isNull } from 'drizzle-orm';
import {
  EVENT_HISTORY_MAX_LIMIT,
  type EventChainRecord,
  type EventRepository,
  type EventRequestRecord,
  type EventRequestResult,
  type EventRunRecord,
  type StartEventRunResult,
} from '../events/types';
import type { Db } from './db';
import { isUniqueViolation, isUuid } from './pg-errors';
import {
  eventChain,
  eventRequest,
  eventRun,
  type EventChainRow,
  type EventRequest,
  type EventRun,
} from './schema';

/** The partial unique index that allows one open run per zone and kind (migration 0010). */
export const EVENT_RUN_ONE_OPEN_INDEX = 'event_run_one_open_idx';

/**
 * Insert attempts of `startRun`: a unique violation whose open row is already gone when it is read
 * back (an `endRun` raced the insert) is retried once.
 */
const START_ATTEMPTS = 2;

/** `limit` → an integer in 1–`EVENT_HISTORY_MAX_LIMIT` (non-numbers fall back to 1). */
export function clampEventHistoryLimit(limit: number): number {
  if (!Number.isFinite(limit)) return 1;
  return Math.min(EVENT_HISTORY_MAX_LIMIT, Math.max(1, Math.floor(limit)));
}

/** `limit` of `pendingRequests` → an integer in 1–1000 (non-numbers fall back to 1). */
export function clampPendingLimit(limit: number): number {
  if (!Number.isFinite(limit)) return 1;
  return Math.min(1000, Math.max(1, Math.floor(limit)));
}

function toRun(row: EventRun): EventRunRecord {
  return {
    id: row.id,
    eventId: row.eventId,
    kind: row.kind,
    zoneId: row.zoneId,
    startedAt: row.startedAt,
    startedBy: row.startedBy,
    xpFactor: row.xpFactor,
    endsAt: row.endsAt,
    endedAt: row.endedAt,
    outcome: row.outcome ?? null,
    endedBy: row.endedBy,
    wavesTotal: row.wavesTotal,
    wavesCleared: row.wavesCleared,
    contributors: row.contributors,
    rewarded: row.rewarded,
    ...(row.step !== null && { step: row.step }),
  };
}

function toChain(row: EventChainRow): EventChainRecord {
  const { aftermath, aftermathUntil } = row;
  return {
    zoneId: row.zoneId,
    chainId: row.chainId,
    step: row.step,
    aftermath: aftermath && aftermathUntil ? { id: aftermath, until: aftermathUntil } : null,
    nextAt: row.nextAt,
    updatedAt: row.updatedAt,
  };
}

function toRequest(row: EventRequest): EventRequestRecord {
  return {
    id: row.id,
    action: row.action,
    eventId: row.eventId,
    xpFactor: row.xpFactor,
    requestedBy: row.requestedBy,
    requestedAt: row.requestedAt,
    handledAt: row.handledAt,
    result: (row.result as EventRequestResult | null) ?? null,
  };
}

export function createEventRepository(db: Db): EventRepository {
  async function openOf(zoneId: string, kind: EventRun['kind']): Promise<EventRunRecord | null> {
    const [row] = await db
      .select()
      .from(eventRun)
      .where(and(eq(eventRun.zoneId, zoneId), eq(eventRun.kind, kind), isNull(eventRun.endedAt)))
      .limit(1);
    return row ? toRun(row) : null;
  }

  return {
    async openRuns(zoneId) {
      const rows = await db
        .select()
        .from(eventRun)
        .where(and(eq(eventRun.zoneId, zoneId), isNull(eventRun.endedAt)))
        .orderBy(asc(eventRun.startedAt), asc(eventRun.id));
      return rows.map(toRun);
    },

    async startRun(input, now): Promise<StartEventRunResult> {
      let lastError: unknown = null;
      for (let attempt = 0; attempt < START_ATTEMPTS; attempt++) {
        try {
          const [row] = await db
            .insert(eventRun)
            .values({
              eventId: input.eventId,
              kind: input.kind,
              zoneId: input.zoneId,
              startedAt: now,
              startedBy: input.startedBy,
              xpFactor: input.xpFactor ?? null,
              endsAt: input.endsAt ?? null,
              step: input.step ?? null,
            })
            .returning();
          if (!row) throw new Error('event_run insert returned no row');
          return { ok: true, run: toRun(row) };
        } catch (error) {
          if (!isUniqueViolation(error, EVENT_RUN_ONE_OPEN_INDEX)) throw error;
          lastError = error;
          const existing = await openOf(input.zoneId, input.kind);
          if (existing !== null) return { ok: false, error: 'already_open', run: existing };
        }
      }
      throw lastError;
    },

    async endRun(id, input, now) {
      if (!isUuid(id)) return null;
      const [row] = await db
        .update(eventRun)
        .set({
          endedAt: now,
          outcome: input.outcome,
          endedBy: input.endedBy,
          ...(input.wavesTotal !== undefined ? { wavesTotal: input.wavesTotal } : {}),
          ...(input.wavesCleared !== undefined ? { wavesCleared: input.wavesCleared } : {}),
          ...(input.contributors !== undefined ? { contributors: input.contributors } : {}),
          ...(input.rewarded !== undefined ? { rewarded: input.rewarded } : {}),
        })
        .where(and(eq(eventRun.id, id), isNull(eventRun.endedAt)))
        .returning();
      return row ? toRun(row) : null;
    },

    async history(limit, zoneId) {
      const rows = await db
        .select()
        .from(eventRun)
        .where(zoneId === undefined ? undefined : eq(eventRun.zoneId, zoneId))
        .orderBy(desc(eventRun.startedAt), desc(eventRun.id))
        .limit(clampEventHistoryLimit(limit));
      return rows.map(toRun);
    },

    async enqueueRequest(input, now) {
      const [row] = await db
        .insert(eventRequest)
        .values({
          action: input.action,
          eventId: input.eventId ?? null,
          xpFactor: input.xpFactor ?? null,
          requestedBy: input.requestedBy,
          requestedAt: now,
        })
        .returning();
      if (!row) throw new Error('event_request insert returned no row');
      return toRequest(row);
    },

    async pendingRequests(limit) {
      const rows = await db
        .select()
        .from(eventRequest)
        .where(isNull(eventRequest.handledAt))
        .orderBy(asc(eventRequest.id))
        .limit(clampPendingLimit(limit));
      return rows.map(toRequest);
    },

    async completeRequest(id, result, now) {
      if (!Number.isSafeInteger(id)) return null;
      const [row] = await db
        .update(eventRequest)
        .set({ handledAt: now, result })
        .where(and(eq(eventRequest.id, id), isNull(eventRequest.handledAt)))
        .returning();
      return row ? toRequest(row) : null;
    },

    async request(id) {
      if (!Number.isSafeInteger(id)) return null;
      const [row] = await db.select().from(eventRequest).where(eq(eventRequest.id, id)).limit(1);
      return row ? toRequest(row) : null;
    },

    async chains(zoneId) {
      const rows = await db
        .select()
        .from(eventChain)
        .where(zoneId === undefined ? undefined : eq(eventChain.zoneId, zoneId))
        .orderBy(asc(eventChain.zoneId), asc(eventChain.chainId));
      return rows.map(toChain);
    },

    async saveChain({ zoneId, chainId, step, aftermath, nextAt }, now) {
      const values = {
        step,
        aftermath: aftermath?.id ?? null,
        aftermathUntil: aftermath?.until ?? null,
        nextAt,
        updatedAt: now,
      };
      await db
        .insert(eventChain)
        .values({ zoneId, chainId, ...values })
        .onConflictDoUpdate({ target: [eventChain.zoneId, eventChain.chainId], set: values });
    },
  };
}
