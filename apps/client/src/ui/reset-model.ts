/**
 * DOM-free logic of the password reset screens (P1, ADR 0018, docs/milestones/P1.md §8): the
 * forgot-password form (e-mail check, validity line, the "Poslat odkaz" cooldown) and the
 * new-password form (policy check, mapping of the confirm errors). The server stays authoritative;
 * these checks only spare the player a pointless request.
 */
import {
  HTTP_ERRORS,
  checkPassword,
  isEmailFormat,
  isPasswordResetTokenFormat,
  normalizeEmail,
} from '@ronnage/protocol';
import { isApiError } from '../api';
import { errorOf, PASSWORDS_MISMATCH_KEY, type FormError } from './forms';

const FORGOT_SUBMIT_KEY = 'ui.reset.forgot_submit';
/** Shared countdown text with the verify screen ("Znovu za 42 sekund"). */
const COOLDOWN_KEY = 'ui.verify.resend_cooldown';
const TOO_MANY_ATTEMPTS: FormError = { i18nKey: HTTP_ERRORS.rate_limited.i18nKey };
const MISSING_TOKEN: FormError = { i18nKey: 'ui.reset.missing_token' };
const INVALID_TOKEN: FormError = { i18nKey: HTTP_ERRORS.reset_token_invalid.i18nKey };

/** "Odkaz platí 1 hodinu." for whole hours, otherwise minutes (rounded up). */
export function resetValidity(linkTtlS: number): FormError {
  if (linkTtlS > 0 && linkTtlS % 3600 === 0) {
    return { i18nKey: 'ui.reset.validity_hours', params: { hours: linkTtlS / 3600 } };
  }
  return { i18nKey: 'ui.reset.validity_minutes', params: { minutes: Math.ceil(linkTtlS / 60) } };
}

export type ForgotEmailResult = { ok: true; email: string } | { ok: false; error: FormError };

/** Client check of the forgot form: the address must look like one (registration rules). */
export function validateForgotEmail(raw: string): ForgotEmailResult {
  const email = normalizeEmail(raw);
  if (!isEmailFormat(email)) {
    return { ok: false, error: { i18nKey: HTTP_ERRORS.email_invalid.i18nKey } };
  }
  return { ok: true, email };
}

/** Label of "Poslat odkaz": plain while enabled, the countdown while cooling down. */
export function forgotSubmitLabel(remaining: number): FormError {
  return remaining > 0
    ? { i18nKey: COOLDOWN_KEY, params: { seconds: remaining } }
    : { i18nKey: FORGOT_SUBMIT_KEY };
}

/**
 * How a failed `POST /api/auth/password-reset/request` is shown. The endpoint answers 204 for
 * every address, so only the per-IP limit (429) or a transport failure ends up here.
 */
export function forgotFailure(error: unknown): FormError {
  if (isApiError(error) && error.status === 429) return TOO_MANY_ATTEMPTS;
  return errorOf(error);
}

/** Policy of the new password (same as registration) and the confirmation field. */
export function validateNewPassword(password: string, confirm: string): FormError | null {
  const policy = checkPassword(password);
  if (!policy.ok) return { i18nKey: HTTP_ERRORS[policy.error].i18nKey, params: policy.params };
  if (password !== confirm) return { i18nKey: PASSWORDS_MISMATCH_KEY };
  return null;
}

/**
 * Why the reset link cannot be used without asking the server: no token in the fragment, or a
 * token of the wrong shape. Null = worth showing the form.
 */
export function resetLinkProblem(token: string | null): FormError | null {
  if (token === null) return MISSING_TOKEN;
  return isPasswordResetTokenFormat(token) ? null : INVALID_TOKEN;
}

/**
 * Where a failed confirm is shown: `link` = the link is dead (invalid, used, superseded or
 * expired) and the player needs a new one (message + "Poslat nový odkaz"); `form` = shown in the
 * form, which stays filled so the player can fix it or simply try again (policy, rate limit,
 * network or server error). A transient failure is not retried automatically: the request carries
 * the new password and the player decides when to send it again.
 */
export type ConfirmFailure = { kind: 'link' | 'form'; message: FormError };

const DEAD_LINK_CODES: ReadonlySet<string> = new Set([
  'reset_token_invalid',
  'reset_token_expired',
]);

export function confirmFailure(error: unknown): ConfirmFailure {
  if (isApiError(error) && DEAD_LINK_CODES.has(error.code)) {
    return { kind: 'link', message: errorOf(error) };
  }
  if (isApiError(error) && error.status === 429)
    return { kind: 'form', message: TOO_MANY_ATTEMPTS };
  return { kind: 'form', message: errorOf(error) };
}
