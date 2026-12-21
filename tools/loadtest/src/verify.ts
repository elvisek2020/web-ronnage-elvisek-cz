/**
 * M4.1 e-mail verification of a bot account (docs/milestones/M4.1.md §10.3, ADR 0011 §9): the
 * verification link is read from the dev mail sink and confirmed through the real
 * `POST /api/auth/verify-email`, exactly like a player clicking it. Persistent bot accounts verify
 * once. Failures are `BotFailure('verify: …')` with messages that group well in the summary (no
 * e-mail addresses, tokens or links).
 */
import {
  extractVerificationToken,
  fetchMessages,
  type FetchLike,
  type SinkMessage,
} from '@ronnage/mail-sink';
import { BotFailure, type BotApi } from './api';

export interface BotVerifyDeps {
  api: BotApi;
  /** HTTP address of the mail sink (`--mail-sink-url`). */
  sinkUrl: string;
  /** Dependency seams for tests. */
  fetch?: FetchLike;
  sleep?: (ms: number) => Promise<void>;
  /** How long to wait for an e-mail the server sends in the background (default 15 s). */
  mailTimeoutMs?: number;
  /** How long to look for the login/registration e-mail before resending (default 3 s). */
  graceMs?: number;
}

/** Longest resend cooldown a bot waits out (the default cooldown is 60 s). */
export const MAX_RESEND_WAIT_S = 120;
const DEFAULT_MAIL_TIMEOUT_MS = 15_000;
const DEFAULT_GRACE_MS = 3_000;
const POLL_MS = 250;

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));

async function newest(email: string, deps: BotVerifyDeps): Promise<SinkMessage | undefined> {
  try {
    return (await fetchMessages(deps.sinkUrl, email, deps.fetch))[0];
  } catch {
    throw new BotFailure(`verify: mail sink ${deps.sinkUrl} unreachable or not a mail sink`);
  }
}

async function poll(
  email: string,
  afterId: number,
  ms: number,
  deps: BotVerifyDeps,
): Promise<SinkMessage | undefined> {
  const sleep = deps.sleep ?? defaultSleep;
  const deadline = Date.now() + ms;
  for (;;) {
    const message = await newest(email, deps);
    if (message !== undefined && message.id > afterId) return message;
    if (Date.now() >= deadline) return undefined;
    await sleep(POLL_MS);
  }
}

async function resendAndWait(
  email: string,
  accessToken: string,
  afterId: number,
  deps: BotVerifyDeps,
): Promise<SinkMessage> {
  const sleep = deps.sleep ?? defaultSleep;
  let result = await deps.api.resendVerification(accessToken);
  if (!result.sent) {
    if (result.retryAfterS > MAX_RESEND_WAIT_S) {
      throw new BotFailure('verify: resend daily limit reached (EMAIL_RESEND_MAX_PER_DAY)');
    }
    await sleep(result.retryAfterS * 1000 + 250);
    result = await deps.api.resendVerification(accessToken);
    if (!result.sent) throw new BotFailure('verify: resend still limited after the cooldown');
  }
  const message = await poll(email, afterId, deps.mailTimeoutMs ?? DEFAULT_MAIL_TIMEOUT_MS, deps);
  if (!message) {
    throw new BotFailure(
      `verify: no e-mail in the mail sink within ${(deps.mailTimeoutMs ?? DEFAULT_MAIL_TIMEOUT_MS) / 1000} s (is the server sending to the sink?)`,
    );
  }
  return message;
}

/**
 * Confirms the bot's account: newest sink message for `email` (the registration or login e-mail,
 * polled briefly) or a resend; a superseded/expired link is retried once with a newer e-mail.
 */
export async function verifyBotEmail(
  email: string,
  accessToken: string,
  deps: BotVerifyDeps,
): Promise<void> {
  let message =
    (await poll(email, 0, deps.graceMs ?? DEFAULT_GRACE_MS, deps)) ??
    (await resendAndWait(email, accessToken, 0, deps));
  for (let attempt = 0; ; attempt++) {
    const token = extractVerificationToken(message.text);
    if (token === null) throw new BotFailure('verify: e-mail without a verification link');
    const outcome = await deps.api.verifyEmail(token);
    if (outcome === 'verified' || outcome === 'already_verified') return;
    if (attempt > 0) throw new BotFailure(`verify: newest link ${outcome}`);
    const used = message.id;
    message =
      (await poll(email, used, deps.graceMs ?? DEFAULT_GRACE_MS, deps)) ??
      (await resendAndWait(email, accessToken, used, deps));
  }
}
