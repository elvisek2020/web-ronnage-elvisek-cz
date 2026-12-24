/**
 * M4.19 (docs/milestones/M4.19.md §5): the loop of the service: `sync` → apply the plan → wait. The server
 * is allowed to be away (restart, maintenance): the calls go on with a growing pause and the bots keep
 * their own reconnecting. Without an answer for `PLAN_LOST_MS` the last plan no longer holds.
 */
import { randomUUID } from 'node:crypto';
import { PROTOCOL_VERSION } from '@ronnage/protocol';
import type { Logger } from 'pino';
import type { Fleet } from './fleet';
import { type ServerApi, ServerApiError } from './server-api';

/** Longest pause between two calls while the server does not answer. */
const MAX_BACKOFF_MS = 15_000;
/** Without the server for this long nobody plays: it would refuse them anyway. */
export const PLAN_LOST_MS = 60_000;

export interface ServiceDeps {
  readonly api: Pick<ServerApi, 'sync'>;
  readonly fleet: Fleet;
  readonly version: string;
  readonly contentHash: string;
  readonly log: Logger;
  readonly now?: () => number;
  readonly sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}

export interface Service {
  /** Runs until `stop`. */
  run(): Promise<void>;
  stop(): void;
  /** The loop is alive (healthcheck); says nothing about the server. */
  healthy(): boolean;
}

const abortableSleep = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    }
    signal.addEventListener('abort', done);
  });

export function createService(deps: ServiceDeps): Service {
  const { api, fleet, log } = deps;
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? abortableSleep;
  const instance = randomUUID();
  const abort = new AbortController();
  let pauseMs = 1000;
  let lastAnswerMs = now();
  let lastTurnMs = now();
  let said = '';

  /** One line per change of the state, not one per call. */
  const say = (state: string, level: 'info' | 'warn') => {
    if (state === said) return;
    said = state;
    log[level]({ state }, 'bots: server');
  };

  async function turn(): Promise<number> {
    try {
      const answer = await api.sync({
        instance,
        version: deps.version,
        protocolVersion: PROTOCOL_VERSION,
        contentHash: deps.contentHash,
        ...fleet.report(),
      });
      fleet.reported();
      lastAnswerMs = now();
      pauseMs = answer.pollMs;
      say(answer.compatible ? 'connected' : 'outdated', answer.compatible ? 'info' : 'warn');
      fleet.apply(answer.compatible ? answer.plan : { mode: 'off', count: 0 });
    } catch (error) {
      if (!(error instanceof ServerApiError)) throw error;
      say(error.error, 'warn');
      if (now() - lastAnswerMs >= PLAN_LOST_MS) fleet.apply({ mode: 'off', count: 0 });
      pauseMs = Math.min(MAX_BACKOFF_MS, pauseMs * 2);
    }
    return pauseMs;
  }

  return {
    async run() {
      while (!abort.signal.aborted) {
        const wait = await turn();
        lastTurnMs = now();
        await sleep(wait, abort.signal);
      }
    },
    stop: () => abort.abort(),
    healthy: () => now() - lastTurnMs < 2 * MAX_BACKOFF_MS + 10_000,
  };
}
