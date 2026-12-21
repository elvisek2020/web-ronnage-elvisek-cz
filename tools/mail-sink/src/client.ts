/**
 * Helpers for E2E and the load-test bots (M4.1, docs/milestones/M4.1.md §10.2–10.3; P1 §10): read
 * messages from a running mail sink and extract the verification or password reset token. Never
 * logs message bodies.
 */
import type { SinkMessage } from './sink';

/** Default sink HTTP address published by docker-compose.override.yml. */
export const DEFAULT_MAIL_SINK_URL = 'http://127.0.0.1:8025';

const REQUEST_TIMEOUT_MS = 5_000;
const DEFAULT_WAIT_TIMEOUT_MS = 15_000;
const DEFAULT_POLL_MS = 250;

/** Dependency seam for tests (defaults to the global fetch). */
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

function isSinkMessage(value: unknown): value is SinkMessage {
  if (typeof value !== 'object' || value === null) return false;
  const m = value as Record<string, unknown>;
  return (
    typeof m.id === 'number' &&
    typeof m.receivedAt === 'string' &&
    typeof m.from === 'string' &&
    Array.isArray(m.to) &&
    m.to.every((t) => typeof t === 'string') &&
    typeof m.subject === 'string' &&
    typeof m.text === 'string' &&
    typeof m.html === 'string' &&
    typeof m.contentType === 'string'
  );
}

function reason(error: unknown): string {
  if (error instanceof Error) {
    return error.cause instanceof Error
      ? `${error.message}: ${error.cause.message}`
      : error.message;
  }
  return String(error);
}

/** Messages for `to` (newest first). Throws with a hint when the sink is unreachable. */
export async function fetchMessages(
  sinkUrl: string,
  to: string,
  fetchImpl: FetchLike = fetch,
): Promise<SinkMessage[]> {
  const base = sinkUrl.replace(/\/+$/, '');
  const url = `${base}/messages?to=${encodeURIComponent(to.trim().toLowerCase())}`;
  let response: Response;
  try {
    response = await fetchImpl(url, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    throw new Error(
      `mail sink ${base} unreachable (${reason(error)}); start it with "docker compose up -d mailsink" (dev stack only)`,
      { cause: error },
    );
  }
  if (response.status !== 200) {
    await response.body?.cancel();
    throw new Error(`mail sink ${base}: GET /messages answered ${response.status}`);
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new Error(`mail sink ${base}: GET /messages returned invalid JSON`);
  }
  const messages = (body as { messages?: unknown } | null)?.messages;
  if (!Array.isArray(messages) || !messages.every(isSinkMessage)) {
    throw new Error(`mail sink ${base}: unexpected GET /messages body (is ${base} the mail sink?)`);
  }
  return [...messages].sort((a, b) => b.id - a.id);
}

export interface WaitForMessageOptions {
  /** Only messages with `id` greater than this count (default 0 = any). */
  readonly afterId?: number;
  /** Give up after this many ms (default 15 000). */
  readonly timeoutMs?: number;
  /** Poll interval in ms (default 250). */
  readonly pollMs?: number;
  /** Dependency seam for tests. */
  readonly fetch?: FetchLike;
}

/** Polls until a message for `to` newer than `afterId` arrives; rejects on timeout. */
export async function waitForMessage(
  sinkUrl: string,
  to: string,
  options: WaitForMessageOptions = {},
): Promise<SinkMessage> {
  const afterId = options.afterId ?? 0;
  const timeoutMs = options.timeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS;
  const pollMs = options.pollMs ?? DEFAULT_POLL_MS;
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const newest = (await fetchMessages(sinkUrl, to, options.fetch))[0];
    if (newest !== undefined && newest.id > afterId) return newest;
    if (Date.now() >= deadline) {
      throw new Error(
        `no e-mail for ${to} in the mail sink within ${timeoutMs} ms` +
          (afterId > 0 ? ` (newer than message ${afterId})` : ''),
      );
    }
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
}

const TOKEN_IN_LINK = /\/verify-email#token=([A-Za-z0-9_-]{43})(?![A-Za-z0-9_-])/;

/**
 * The token of the first `/verify-email#token=<43 chars>` link in `text` (plain-text part), or
 * null. Uses `EMAIL_VERIFICATION_TOKEN_PATTERN` semantics (base64url, 43 characters).
 */
export function extractVerificationToken(text: string): string | null {
  return TOKEN_IN_LINK.exec(text)?.[1] ?? null;
}

const RESET_TOKEN_IN_LINK = /\/reset-password#token=([A-Za-z0-9_-]{43})(?![A-Za-z0-9_-])/;

/**
 * The token of the first `/reset-password#token=<43 chars>` link in `text` (plain-text part), or
 * null (P1, ADR 0018). Uses `PASSWORD_RESET_TOKEN_PATTERN` semantics (base64url, 43 characters).
 */
export function extractPasswordResetToken(text: string): string | null {
  return RESET_TOKEN_IN_LINK.exec(text)?.[1] ?? null;
}
