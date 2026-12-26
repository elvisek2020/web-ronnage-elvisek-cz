/**
 * In-memory EventRepository (M5.1, docs/milestones/M5.1.md §4.2) with the Drizzle semantics, for
 * unit, CLI and room tests (and room fixtures without a database): one open run per zone + kind →
 * `already_open` with that row, `endRun` / `completeRequest` only once, history newest first
 * (ties by id descending) and clamped, requests oldest (id) first. `failNext(error)` makes the next
 * repository call reject once.
 */
import { randomUUID } from 'node:crypto';
import type {
  EventChainRecord,
  EventRepository,
  EventRequestRecord,
  EventRunRecord,
  StartEventRunResult,
} from '../events/types';
import { clampEventHistoryLimit, clampPendingLimit } from './events';

export interface MemoryEventRepository extends EventRepository {
  /** Test helper: every run row, oldest first. */
  runs(): EventRunRecord[];
  /** Test helper: every request row, oldest first. */
  requests(): EventRequestRecord[];
  /** Test hook: the next repository call rejects with this error (once). */
  failNext(error: Error): void;
}

export interface MemoryEventOptions {
  /** Test hook: id of the next inserted run (default `randomUUID`). */
  readonly generateId?: () => string;
}

const copyDate = (date: Date | null): Date | null => (date === null ? null : new Date(date));

function copyRun(run: EventRunRecord): EventRunRecord {
  return {
    ...run,
    startedAt: new Date(run.startedAt),
    endsAt: copyDate(run.endsAt),
    endedAt: copyDate(run.endedAt),
  };
}

function copyRequest(request: EventRequestRecord): EventRequestRecord {
  return {
    ...request,
    requestedAt: new Date(request.requestedAt),
    handledAt: copyDate(request.handledAt),
  };
}

/** The primary key; sorts like `ORDER BY zone_id, chain_id` (no id contains a space). */
const chainKey = ({ zoneId, chainId }: Pick<EventChainRecord, 'zoneId' | 'chainId'>): string =>
  `${zoneId} ${chainId}`;

function copyChain(row: EventChainRecord): EventChainRecord {
  return {
    zoneId: row.zoneId,
    chainId: row.chainId,
    step: row.step,
    aftermath: row.aftermath && { ...row.aftermath, until: new Date(row.aftermath.until) },
    nextAt: copyDate(row.nextAt),
    updatedAt: new Date(row.updatedAt),
  };
}

/** Same order as `ORDER BY started_at DESC, id DESC`. */
function newestFirst(a: EventRunRecord, b: EventRunRecord): number {
  const byTime = b.startedAt.getTime() - a.startedAt.getTime();
  if (byTime !== 0) return byTime;
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

/** Same order as `ORDER BY started_at, id`. */
function oldestFirst(a: EventRunRecord, b: EventRunRecord): number {
  return -newestFirst(a, b);
}

export function createMemoryEventRepository(
  options: MemoryEventOptions = {},
): MemoryEventRepository {
  const generateId = options.generateId ?? randomUUID;
  const runRows: EventRunRecord[] = [];
  const requestRows: EventRequestRecord[] = [];
  const chainRows = new Map<string, EventChainRecord>();
  let nextRequestId = 1;
  let pendingFailure: Error | null = null;

  function call<T>(body: () => T): Promise<T> {
    if (pendingFailure !== null) {
      const error = pendingFailure;
      pendingFailure = null;
      return Promise.reject(error);
    }
    try {
      return Promise.resolve(body());
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  }

  return {
    openRuns: (zoneId) =>
      call(() =>
        runRows
          .filter((row) => row.zoneId === zoneId && row.endedAt === null)
          .sort(oldestFirst)
          .map(copyRun),
      ),

    startRun: (input, now) =>
      call((): StartEventRunResult => {
        const existing = runRows.find(
          (row) => row.zoneId === input.zoneId && row.kind === input.kind && row.endedAt === null,
        );
        if (existing) return { ok: false, error: 'already_open', run: copyRun(existing) };
        const record: EventRunRecord = {
          id: generateId(),
          eventId: input.eventId,
          kind: input.kind,
          zoneId: input.zoneId,
          startedAt: new Date(now),
          startedBy: input.startedBy,
          xpFactor: input.xpFactor ?? null,
          endsAt: copyDate(input.endsAt ?? null),
          endedAt: null,
          outcome: null,
          endedBy: null,
          wavesTotal: null,
          wavesCleared: null,
          contributors: null,
          rewarded: null,
          ...(input.step !== undefined && { step: input.step }),
        };
        runRows.push(record);
        return { ok: true, run: copyRun(record) };
      }),

    endRun: (id, input, now) =>
      call(() => {
        const index = runRows.findIndex((row) => row.id === id && row.endedAt === null);
        const current = runRows[index];
        if (current === undefined) return null;
        const next: EventRunRecord = {
          ...current,
          endedAt: new Date(now),
          outcome: input.outcome,
          endedBy: input.endedBy,
          ...(input.wavesTotal !== undefined ? { wavesTotal: input.wavesTotal } : {}),
          ...(input.wavesCleared !== undefined ? { wavesCleared: input.wavesCleared } : {}),
          ...(input.contributors !== undefined ? { contributors: input.contributors } : {}),
          ...(input.rewarded !== undefined ? { rewarded: input.rewarded } : {}),
        };
        runRows[index] = next;
        return copyRun(next);
      }),

    history: (limit, zoneId) =>
      call(() =>
        runRows
          .filter((row) => zoneId === undefined || row.zoneId === zoneId)
          .sort(newestFirst)
          .slice(0, clampEventHistoryLimit(limit))
          .map(copyRun),
      ),

    enqueueRequest: (input, now) =>
      call(() => {
        const record: EventRequestRecord = {
          id: nextRequestId++,
          action: input.action,
          eventId: input.eventId ?? null,
          xpFactor: input.xpFactor ?? null,
          requestedBy: input.requestedBy,
          requestedAt: new Date(now),
          handledAt: null,
          result: null,
        };
        requestRows.push(record);
        return copyRequest(record);
      }),

    pendingRequests: (limit) =>
      call(() =>
        requestRows
          .filter((row) => row.handledAt === null)
          .slice(0, clampPendingLimit(limit))
          .map(copyRequest),
      ),

    completeRequest: (id, result, now) =>
      call(() => {
        const index = requestRows.findIndex((row) => row.id === id && row.handledAt === null);
        const current = requestRows[index];
        if (current === undefined) return null;
        const next: EventRequestRecord = { ...current, handledAt: new Date(now), result };
        requestRows[index] = next;
        return copyRequest(next);
      }),

    request: (id) =>
      call(() => {
        const row = requestRows.find((entry) => entry.id === id);
        return row ? copyRequest(row) : null;
      }),

    chains: (zoneId) =>
      call(() =>
        [...chainRows.values()]
          .filter((row) => zoneId === undefined || row.zoneId === zoneId)
          .sort((a, b) => (chainKey(a) < chainKey(b) ? -1 : 1))
          .map(copyChain),
      ),

    saveChain: (input, now) =>
      call(() => {
        chainRows.set(chainKey(input), copyChain({ ...input, updatedAt: now }));
      }),

    runs: () => runRows.map(copyRun),
    requests: () => requestRows.map(copyRequest),
    failNext(error) {
      pendingFailure = error;
    },
  };
}
