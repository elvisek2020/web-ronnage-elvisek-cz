/**
 * M4.19 (ADR 0064 §3, docs/milestones/M4.19.md §3): the internal listener of the service `bots`. Own port,
 * plain `node:http`, `POST` only, JSON up to `BOTS_API_LIMITS.bodyLimitBytes`, every request with the
 * service token (compared in constant time, never logged).
 *
 * Order: route → token → size → JSON → Zod → action. Before the token everybody hears the same: 401 on a
 * route that exists, 404 elsewhere, and nothing of the request is read.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import {
  BOTS_API_ERRORS,
  BOTS_API_LIMITS,
  BOTS_API_ROUTES,
  type BotsApiError,
  BotsSessionRequestSchema,
  BotsSyncRequestSchema,
} from '@ronnage/protocol/bots-service';
import { createRateLimiter } from '../http/rate-limit';
import { type Logger, loggableError } from '../logger';
import type { ServerMetrics } from '../metrics';
import type { BotsDirector } from './types';

export interface BotsApiServerDeps {
  readonly director: BotsDirector;
  /** `BOTS_SERVICE_TOKEN`. */
  readonly token: string;
  readonly metrics: ServerMetrics;
  readonly logger: Logger;
  readonly now: () => number;
}

type Route = keyof typeof BOTS_API_ROUTES;
type Answer =
  | { readonly ok: true; readonly body: unknown }
  | { readonly ok: false; readonly error: BotsApiError };

const SLOW_REQUEST_MS = 5_000;
const MAX_CONNECTIONS = 16;
/** Sessions of all slots together: a load test starts under two bots per second (nginx). */
const SESSIONS_PER_SECOND = 5;
/** One line in the log per this time about wrong tokens. */
const REFUSED_LOG_MS = 60_000;

const digest = (text: string): Buffer => createHash('sha256').update(text).digest();

const refuse = (error: BotsApiError): Answer => ({ ok: false, error });

/** The body, or null when it is too large. Rejects when the connection breaks. */
async function readBody(req: IncomingMessage): Promise<string | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  // Leaving the loop early must not cut the connection: the answer still has to go out.
  for await (const chunk of req.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > BOTS_API_LIMITS.bodyLimitBytes) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

export function createBotsApiServer(deps: BotsApiServerDeps): Server {
  const { director, metrics, now } = deps;
  const log = deps.logger.child({ component: 'bots-api' });
  const expected = digest(`Bearer ${deps.token}`);
  const sessions = createRateLimiter({ max: SESSIONS_PER_SECOND, windowS: 1 }, now);
  let refused = 0;
  let refusedLogAtMs = -Infinity;

  function sayRefused(): void {
    refused++;
    const nowMs = now();
    if (nowMs - refusedLogAtMs < REFUSED_LOG_MS) return;
    log.warn({ refused }, 'bots: internal request with a wrong token');
    refusedLogAtMs = nowMs;
    refused = 0;
  }

  async function act(route: Route, body: unknown): Promise<Answer> {
    if (route === 'sync') {
      const request = BotsSyncRequestSchema.safeParse(body);
      return request.success
        ? { ok: true, body: director.sync(request.data) }
        : refuse('invalid_request');
    }
    const request = BotsSessionRequestSchema.safeParse(body);
    if (!request.success) return refuse('invalid_request');
    if (!sessions.hit('all').ok) return refuse('rate_limited');
    const result = await director.session(request.data.slot);
    return result.ok ? { ok: true, body: result.session } : result;
  }

  async function answerOf(req: IncomingMessage, route: Route): Promise<Answer> {
    if (!timingSafeEqual(digest(req.headers.authorization ?? ''), expected)) {
      sayRefused();
      return refuse('unauthorized');
    }
    const text = await readBody(req);
    return text === null ? refuse('invalid_request') : act(route, parseJson(text));
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const route = (Object.keys(BOTS_API_ROUTES) as Route[]).find(
      (name) => req.method === 'POST' && req.url === BOTS_API_ROUTES[name],
    );
    let answer: Answer;
    try {
      answer = route ? await answerOf(req, route) : refuse('not_found');
    } catch (err) {
      if (req.destroyed && !req.complete) return;
      log.error({ err: loggableError(err), route }, 'bots: internal request failed');
      answer = refuse('server_error');
    }
    metrics.bots.apiRequests.inc({
      route: route ?? 'other',
      result: answer.ok ? 'ok' : answer.error,
    });
    res.writeHead(answer.ok ? 200 : BOTS_API_ERRORS[answer.error], {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      // The rest of a refused request is never read.
      ...(req.complete ? {} : { Connection: 'close' }),
    });
    res.end(JSON.stringify(answer.ok ? answer.body : { error: answer.error }));
  }

  const server = createServer(
    {
      requestTimeout: SLOW_REQUEST_MS,
      headersTimeout: SLOW_REQUEST_MS,
      // The default looks for slow requests only every 30 s.
      connectionsCheckingInterval: 1_000,
    },
    (req, res) => void handle(req, res),
  );
  server.maxConnections = MAX_CONNECTIONS;
  return server;
}
