import { AUTH_LIMITS } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import { ApiError, NETWORK_ERROR_CODE } from '../api';
import {
  confirmFailure,
  forgotFailure,
  forgotSubmitLabel,
  resetLinkProblem,
  resetValidity,
  validateForgotEmail,
  validateNewPassword,
} from './reset-model';

describe('resetValidity', () => {
  it('uses whole hours when the TTL is a multiple of an hour', () => {
    expect(resetValidity(3600)).toEqual({
      i18nKey: 'ui.reset.validity_hours',
      params: { hours: 1 },
    });
    expect(resetValidity(7200)).toEqual({
      i18nKey: 'ui.reset.validity_hours',
      params: { hours: 2 },
    });
  });

  it('falls back to minutes, rounded up', () => {
    expect(resetValidity(600)).toEqual({
      i18nKey: 'ui.reset.validity_minutes',
      params: { minutes: 10 },
    });
    expect(resetValidity(5401)).toEqual({
      i18nKey: 'ui.reset.validity_minutes',
      params: { minutes: 91 },
    });
  });
});

describe('validateForgotEmail', () => {
  it('normalises a valid address', () => {
    expect(validateForgotEmail('  Hrac@Example.TEST ')).toEqual({
      ok: true,
      email: 'hrac@example.test',
    });
  });

  it('rejects empty and malformed addresses with error.email_invalid', () => {
    for (const raw of ['', '   ', 'x', 'a@b', 'nobody@', '@example.test']) {
      expect(validateForgotEmail(raw)).toEqual({
        ok: false,
        error: { i18nKey: 'error.email_invalid' },
      });
    }
  });
});

describe('forgotSubmitLabel', () => {
  it('shows the countdown while cooling down', () => {
    expect(forgotSubmitLabel(0)).toEqual({ i18nKey: 'ui.reset.forgot_submit' });
    expect(forgotSubmitLabel(42)).toEqual({
      i18nKey: 'ui.verify.resend_cooldown',
      params: { seconds: 42 },
    });
  });
});

describe('forgotFailure', () => {
  it('maps the per-IP limit to too many attempts and other errors to their key', () => {
    expect(forgotFailure(new ApiError(429, 'rate_limited', 'error.too_many_attempts'))).toEqual({
      i18nKey: 'error.too_many_attempts',
    });
    expect(forgotFailure(new ApiError(0, NETWORK_ERROR_CODE, 'error.server_unavailable'))).toEqual({
      i18nKey: 'error.server_unavailable',
    });
    expect(forgotFailure(new Error('boom'))).toEqual({ i18nKey: 'error.server_error' });
  });
});

describe('validateNewPassword', () => {
  const ok = 'x'.repeat(AUTH_LIMITS.passwordMinLength);

  it('accepts a password within the policy that matches its confirmation', () => {
    expect(validateNewPassword(ok, ok)).toBeNull();
  });

  it('applies the registration policy (code points, no trimming)', () => {
    expect(validateNewPassword('short', 'short')).toEqual({
      i18nKey: 'error.password_too_short',
      params: { min: AUTH_LIMITS.passwordMinLength },
    });
    const long = 'y'.repeat(AUTH_LIMITS.passwordMaxLength + 1);
    expect(validateNewPassword(long, long)).toEqual({
      i18nKey: 'error.password_too_long',
      params: { max: AUTH_LIMITS.passwordMaxLength },
    });
    // 9 emoji = 9 code points (18 UTF-16 units) is still too short.
    const emoji = '🙂'.repeat(AUTH_LIMITS.passwordMinLength - 1);
    expect(validateNewPassword(emoji, emoji)?.i18nKey).toBe('error.password_too_short');
  });

  it('reports a mismatch only after the policy passed', () => {
    expect(validateNewPassword(ok, `${ok}!`)).toEqual({ i18nKey: 'error.passwords_mismatch' });
    expect(validateNewPassword('short', 'other')?.i18nKey).toBe('error.password_too_short');
  });
});

describe('resetLinkProblem', () => {
  it('flags a missing or malformed token and accepts the 43-character shape', () => {
    expect(resetLinkProblem(null)).toEqual({ i18nKey: 'ui.reset.missing_token' });
    expect(resetLinkProblem('short')).toEqual({ i18nKey: 'error.reset_token_invalid' });
    expect(resetLinkProblem(`${'a'.repeat(42)}=`)).toEqual({
      i18nKey: 'error.reset_token_invalid',
    });
    expect(resetLinkProblem('Ab0_-'.repeat(8) + 'xyz')).toBeNull();
  });
});

describe('confirmFailure', () => {
  it('sends dead links to the "request a new link" message', () => {
    expect(
      confirmFailure(new ApiError(400, 'reset_token_invalid', 'error.reset_token_invalid')),
    ).toEqual({ kind: 'link', message: { i18nKey: 'error.reset_token_invalid' } });
    expect(
      confirmFailure(new ApiError(410, 'reset_token_expired', 'error.reset_token_expired')),
    ).toEqual({ kind: 'link', message: { i18nKey: 'error.reset_token_expired' } });
  });

  it('keeps policy, limit and transport failures in the form', () => {
    expect(
      confirmFailure(
        new ApiError(400, 'password_too_short', 'error.password_too_short', { min: 10 }),
      ),
    ).toEqual({
      kind: 'form',
      message: { i18nKey: 'error.password_too_short', params: { min: 10 } },
    });
    expect(confirmFailure(new ApiError(429, 'rate_limited', 'error.too_many_attempts'))).toEqual({
      kind: 'form',
      message: { i18nKey: 'error.too_many_attempts' },
    });
    expect(confirmFailure(new ApiError(0, NETWORK_ERROR_CODE, 'error.server_unavailable'))).toEqual(
      { kind: 'form', message: { i18nKey: 'error.server_unavailable' } },
    );
    expect(confirmFailure(new Error('boom'))).toEqual({
      kind: 'form',
      message: { i18nKey: 'error.server_error' },
    });
  });
});
