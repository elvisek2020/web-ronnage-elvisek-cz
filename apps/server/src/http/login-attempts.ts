/**
 * Failed logins (ADR 0005, addendum): strictly for an e-mail from one address, loosely for an e-mail from everywhere. With the
 * e-mail alone anybody who knew it could lock its owner out for as long as he liked. Whether the address has an account
 * makes no difference here, so the answers tell nothing about it.
 */
import { createRateLimiter, type RateLimitResult } from './rate-limit';
import type { RateLimitRule } from './types';

export interface LoginAttempts {
  /** Counts one attempt, before the password is verified. A refused one is not counted in either window. */
  hit(email: string, addressKey: string): RateLimitResult;
  /** The attempt ended without a verdict (a server error). */
  release(email: string, addressKey: string): void;
  /** The right password: this address and the e-mail start from nothing. What other addresses tried stays theirs. */
  succeeded(email: string, addressKey: string): void;
  /** A new password: it has to work at once, from every address. */
  passwordReset(email: string): void;
}

export function createLoginAttempts(
  rules: { readonly perEmailAndIp: RateLimitRule; readonly perEmail: RateLimitRule },
  now: () => number,
): LoginAttempts {
  const strict = createRateLimiter(rules.perEmailAndIp, now);
  const loose = createRateLimiter(rules.perEmail, now);
  // Neither an address nor a normalised e-mail contains a line break.
  const prefixOf = (email: string) => `${email}\n`;
  const keyOf = (email: string, addressKey: string) => prefixOf(email) + addressKey;

  return {
    hit(email, addressKey) {
      const own = strict.hit(keyOf(email, addressKey));
      if (!own.ok) return own;
      const all = loose.hit(email);
      if (!all.ok) strict.release(keyOf(email, addressKey));
      return all;
    },
    release(email, addressKey) {
      strict.release(keyOf(email, addressKey));
      loose.release(email);
    },
    succeeded(email, addressKey) {
      strict.reset(keyOf(email, addressKey));
      loose.reset(email);
    },
    passwordReset(email) {
      strict.resetAll(prefixOf(email));
      loose.reset(email);
    },
  };
}
