/**
 * M4.1 e-mail verification for the E2E run (docs/milestones/M4.1.md §10.2, ADR 0011 §9): reads the
 * verification link from the dev mail sink and confirms the account through the real
 * `POST /api/auth/verify-email`. No backdoor: exactly what a player does by clicking the link.
 * Never logs tokens, links or message bodies.
 */
import {
  extractVerificationToken,
  fetchMessages,
  waitForMessage,
  type SinkMessage,
} from '@ronnage/mail-sink';
import {
  API_ROUTES,
  HttpErrorBodySchema,
  MetaResponseSchema,
  VerifyEmailResponseSchema,
  type VerifyEmailStatus,
} from '@ronnage/protocol';
import type { E2eSession } from './session';
import { E2eError, describeError, sleep } from './assert';
import { TIMEOUTS, type E2ePlayer } from './config';
import { errorCodeOf, expectOk, type E2eHttp, type HttpResult } from './http';

export interface VerifyOptions {
  /** HTTP address of the mail sink (RONNAGE_E2E_MAIL_SINK_URL). */
  sinkUrl: string;
  log: (line: string) => void;
}

/** Longest resend cooldown the run waits out (the default cooldown is 60 s). */
const MAX_RESEND_WAIT_S = 120;
/** Poll interval of the sink (ms). */
const SINK_POLL_MS = 200;

const requiredCache = new WeakMap<E2eHttp, Promise<boolean>>();

/** `meta.emailVerification.required`, fetched once per run (per E2eHttp). */
export function verificationRequired(http: E2eHttp): Promise<boolean> {
  let cached = requiredCache.get(http);
  if (!cached) {
    cached = http
      .get(API_ROUTES.meta)
      .then((result) => expectOk(result, 200, MetaResponseSchema).emailVerification.required);
    requiredCache.set(http, cached);
  }
  return cached;
}

/** `retryAfterS` of a 429 (body params, else the Retry-After header). */
export function retryAfterOf(result: HttpResult): number | undefined {
  const parsed = HttpErrorBodySchema.safeParse(result.body);
  const fromBody = parsed.success ? parsed.data.error.params?.retryAfterS : undefined;
  const raw = fromBody ?? result.headers.get('retry-after') ?? undefined;
  const value = Number(raw);
  return raw !== undefined && Number.isFinite(value) && value >= 0 ? value : undefined;
}

/** Result of `POST /api/auth/verify-email`. */
export type VerifyOutcome = VerifyEmailStatus | 'invalid' | 'expired';

export async function postVerifyEmail(http: E2eHttp, token: string): Promise<VerifyOutcome> {
  const result = await http.post(API_ROUTES.verifyEmail, { json: { token } });
  if (result.status === 200) return expectOk(result, 200, VerifyEmailResponseSchema).status;
  const code = errorCodeOf(result);
  if (result.status === 400 && code === 'verification_token_invalid') return 'invalid';
  if (result.status === 410 && code === 'verification_token_expired') return 'expired';
  throw new E2eError(
    `POST ${API_ROUTES.verifyEmail}: expected 200/400/410, got ${result.status}${code ? ` ${code}` : ''}`,
  );
}

async function sinkCall<T>(what: string, call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    throw new E2eError(`${what}: ${describeError(error)}`);
  }
}

/** Polls the sink for up to `ms` for a message newer than `afterId`; undefined when none came. */
async function pollNewer(
  sinkUrl: string,
  email: string,
  afterId: number,
  ms: number,
): Promise<SinkMessage | undefined> {
  const deadline = Date.now() + ms;
  for (;;) {
    const newest = (await sinkCall('mail sink', () => fetchMessages(sinkUrl, email)))[0];
    if (newest !== undefined && newest.id > afterId) return newest;
    if (Date.now() >= deadline) return undefined;
    await sleep(SINK_POLL_MS);
  }
}

/**
 * `POST resend-verification` → 204, waiting out one 429 cooldown. Then waits for the e-mail
 * newer than `afterId`.
 */
async function resendAndWait(
  http: E2eHttp,
  session: E2eSession,
  player: E2ePlayer,
  options: VerifyOptions,
  afterId: number,
): Promise<SinkMessage> {
  for (let attempt = 0; ; attempt++) {
    const result = await http.post(API_ROUTES.resendVerification, { bearer: session.accessToken });
    if (result.status === 204) break;
    const retryAfterS = retryAfterOf(result);
    if (
      result.status !== 429 ||
      errorCodeOf(result) !== 'rate_limited' ||
      retryAfterS === undefined
    ) {
      throw new E2eError(
        `verify ${player.label}: POST ${API_ROUTES.resendVerification}: expected 204 or 429, got ${result.status}`,
      );
    }
    if (attempt > 0 || retryAfterS > MAX_RESEND_WAIT_S) {
      throw new E2eError(
        `verify ${player.label}: resend limited for ${retryAfterS} s (daily limit EMAIL_RESEND_MAX_PER_DAY? restart the server or use a fresh database)`,
      );
    }
    options.log(`  ${player.label}: resend cooldown, waiting ${retryAfterS} s`);
    await sleep(retryAfterS * 1000 + 250);
  }
  return sinkCall(`verify ${player.label}`, () =>
    waitForMessage(options.sinkUrl, player.email, {
      afterId,
      timeoutMs: TIMEOUTS.mail,
      pollMs: SINK_POLL_MS,
    }),
  );
}

function tokenOf(message: SinkMessage, player: E2ePlayer): string {
  const token = extractVerificationToken(message.text);
  if (token === null) {
    throw new E2eError(
      `verify ${player.label}: sink message ${message.id} has no /verify-email#token=<43> link in its text part`,
    );
  }
  return token;
}

/**
 * Confirms the account when the server requires verification and the login said
 * `emailVerified: false`: newest sink message (polled briefly: the login auto-send runs in the
 * background) → else resend → verify. A superseded (`invalid`) or `expired` link is retried once
 * with a newer message (or a resend). Returns the session with `emailVerified: true`.
 */
export async function ensureVerified(
  http: E2eHttp,
  session: E2eSession,
  player: E2ePlayer,
  options: VerifyOptions,
): Promise<E2eSession> {
  if (session.emailVerified) return session;
  if (!(await verificationRequired(http))) return session;

  let message =
    (await pollNewer(options.sinkUrl, player.email, 0, TIMEOUTS.autoSendGrace)) ??
    (await resendAndWait(http, session, player, options, 0));
  for (let attempt = 0; ; attempt++) {
    const outcome = await postVerifyEmail(http, tokenOf(message, player));
    if (outcome === 'verified' || outcome === 'already_verified') {
      options.log(`  ${player.label}: e-mail confirmed through the mail sink (${outcome})`);
      return { ...session, emailVerified: true };
    }
    if (attempt > 0) {
      throw new E2eError(
        `verify ${player.label}: the newest link is still ${outcome} (sink message ${message.id})`,
      );
    }
    // An older message (superseded or expired): a newer one may be on its way, else resend.
    const used = message.id;
    message =
      (await pollNewer(options.sinkUrl, player.email, used, TIMEOUTS.autoSendGrace)) ??
      (await resendAndWait(http, session, player, options, used));
  }
}

/** M6: file of the client build with the hash of its content bundle (apps/client/vite.config.ts). */
export const CONTENT_HASH_PATH = '/content-hash.txt';

/**
 * M6: the content hash in the answer of `/content-hash.txt`. Null only under Vite dev, which has no
 * such file and answers with its HTML shell; everything else without a hash is a broken entry and
 * throws, so a lost file never looks like a skipped check. Pure.
 */
export function parseContentHash(result: Pick<HttpResult, 'status' | 'body'>): string | null {
  const body = typeof result.body === 'string' ? result.body.trim() : '';
  if (result.status === 200) {
    if (/^[0-9a-f]{16}$/.test(body)) return body;
    if (body.includes('/@vite/client')) return null;
  }
  throw new E2eError(
    `GET ${CONTENT_HASH_PATH}: ${result.status} without a content hash, expected 200 with 16 hex ` +
      'digits (the client build emits the file, nginx serves it)',
  );
}

/** A well-formed hash that differs from `hash`. */
export function otherContentHash(hash: string): string {
  return (hash.startsWith('0') ? 'f' : '0') + hash.slice(1);
}
