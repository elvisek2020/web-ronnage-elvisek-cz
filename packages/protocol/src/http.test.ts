import { describe, expect, it } from 'vitest';
import {
  API_ROUTES,
  AUTH_LIMITS,
  CredentialsRequestSchema,
  DeleteCharacterRequestSchema,
  EMAIL_VERIFICATION_TOKEN_LENGTH,
  ERROR_CODES,
  HTTP_ERRORS,
  MeResponseSchema,
  MetaResponseSchema,
  PASSWORD_RESET_TOKEN_LENGTH,
  PasswordResetConfirmRequestSchema,
  PasswordResetRequestSchema,
  RESET_PASSWORD_PATH,
  VERIFY_EMAIL_PATH,
  VerifyEmailRequestSchema,
  VerifyEmailResponseSchema,
  checkCredentials,
  characterPath,
  checkPassword,
  confirmNameMatches,
  emailVerificationLink,
  httpErrorBody,
  isEmailFormat,
  isEmailVerificationTokenFormat,
  isPasswordResetTokenFormat,
  normalizeEmail,
  passwordResetLink,
} from './index';

describe('normalizeEmail', () => {
  it('trims, lower-cases and NFC-normalises', () => {
    expect(normalizeEmail('  Hrac.Jedna@Example.TEST ')).toBe('hrac.jedna@example.test');
    expect(normalizeEmail('e\u0301@example.test')).toBe('\u00e9@example.test');
  });
});

describe('checkCredentials', () => {
  const password = 'x'.repeat(AUTH_LIMITS.passwordMinLength);

  it('accepts and normalises valid registration input', () => {
    expect(checkCredentials({ email: ' A@Example.test', password }, 'register')).toEqual({
      ok: true,
      email: 'a@example.test',
      password,
    });
  });

  it.each([
    [{ email: 'not-an-email', password }, 'email_invalid'],
    [{ email: 'a@example.test', password: 'short' }, 'password_too_short'],
    [
      { email: 'a@example.test', password: 'x'.repeat(AUTH_LIMITS.passwordMaxLength + 1) },
      'password_too_long',
    ],
  ] as const)('rejects %j on register with %s', (input, error) => {
    const result = checkCredentials(input, 'register');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toBe(error);
  });

  it('counts code points, not UTF-16 units', () => {
    const emoji = '\u{1F600}'.repeat(AUTH_LIMITS.passwordMinLength);
    expect(checkCredentials({ email: 'a@example.test', password: emoji }, 'register').ok).toBe(
      true,
    );
  });

  it('never reveals the policy on login', () => {
    expect(checkCredentials({ email: 'whatever', password: 'x' }, 'login').ok).toBe(true);
  });

  it('rejects unknown body fields', () => {
    expect(
      CredentialsRequestSchema.safeParse({ email: 'a', password: 'b', admin: true }).success,
    ).toBe(false);
  });
});

describe('HTTP_ERRORS', () => {
  it('uses error.* i18n keys and HTTP error statuses', () => {
    for (const { status, i18nKey } of Object.values(HTTP_ERRORS)) {
      expect(status).toBeGreaterThanOrEqual(400);
      expect(status).toBeLessThan(600);
      expect(i18nKey).toMatch(/^error\.[a-z_]+$/);
    }
  });

  it('builds error bodies', () => {
    expect(httpErrorBody('rate_limited', { retryAfterS: 30 })).toEqual({
      error: {
        code: 'rate_limited',
        i18nKey: 'error.too_many_attempts',
        params: { retryAfterS: 30 },
      },
    });
    expect(httpErrorBody('not_found')).toEqual({
      error: { code: 'not_found', i18nKey: 'error.not_found' },
    });
  });
});

describe('e-mail verification contract (M4.1)', () => {
  const token = 'A'.repeat(21) + '-_' + 'z9'.repeat(10);

  it('accepts exactly 43 base64url characters as a token', () => {
    expect(token).toHaveLength(EMAIL_VERIFICATION_TOKEN_LENGTH);
    expect(isEmailVerificationTokenFormat(token)).toBe(true);
    for (const bad of [
      '',
      token.slice(1),
      token + 'a',
      token.slice(1) + '=',
      token.slice(1) + '+',
    ]) {
      expect(isEmailVerificationTokenFormat(bad)).toBe(false);
    }
  });

  it('builds the link from the public base URL', () => {
    expect(emailVerificationLink('https://hra.example.test', token)).toBe(
      `https://hra.example.test${VERIFY_EMAIL_PATH}#token=${token}`,
    );
  });

  it('validates the verify request strictly and the responses leniently', () => {
    expect(VerifyEmailRequestSchema.safeParse({ token }).success).toBe(true);
    expect(VerifyEmailRequestSchema.safeParse({ token, extra: 1 }).success).toBe(false);
    expect(VerifyEmailRequestSchema.safeParse({}).success).toBe(false);
    expect(VerifyEmailResponseSchema.parse({ status: 'already_verified', more: 1 })).toEqual({
      status: 'already_verified',
    });
    expect(VerifyEmailResponseSchema.safeParse({ status: 'nope' }).success).toBe(false);
    const account = {
      id: '0b9d6a52-5b1e-4f7e-9d3f-3f1d2c4b5a69',
      email: 'a@example.test',
      emailVerified: false,
    };
    expect(MeResponseSchema.parse({ account }).account.emailVerified).toBe(false);
    expect(
      MeResponseSchema.safeParse({ account: { ...account, emailVerified: 'no' } }).success,
    ).toBe(false);
  });

  it('maps the new HTTP errors to their statuses', () => {
    expect(HTTP_ERRORS.email_not_verified.status).toBe(403);
    expect(HTTP_ERRORS.verification_token_invalid.status).toBe(400);
    expect(HTTP_ERRORS.verification_token_expired.status).toBe(410);
    expect(httpErrorBody('email_not_verified')).toEqual({
      error: { code: 'email_not_verified', i18nKey: 'error.email_not_verified' },
    });
  });

  it('rejects unverified zone joins with code 4007', () => {
    expect(ERROR_CODES.email_not_verified).toEqual({
      code: 4007,
      i18nKey: 'error.email_not_verified',
    });
  });
});

describe('password reset contract (P1)', () => {
  const token = 'Q'.repeat(20) + '_-' + 'a7'.repeat(10) + 'x';

  it('uses its own routes and SPA path', () => {
    expect(API_ROUTES.passwordResetRequest).toBe('/api/auth/password-reset/request');
    expect(API_ROUTES.passwordResetConfirm).toBe('/api/auth/password-reset/confirm');
    expect(RESET_PASSWORD_PATH).toBe('/reset-password');
  });

  it('accepts exactly 43 base64url characters as a token', () => {
    expect(token).toHaveLength(PASSWORD_RESET_TOKEN_LENGTH);
    expect(isPasswordResetTokenFormat(token)).toBe(true);
    for (const bad of [
      '',
      token.slice(1),
      token + 'b',
      token.slice(1) + '=',
      token.slice(1) + '/',
    ]) {
      expect(isPasswordResetTokenFormat(bad)).toBe(false);
    }
  });

  it('puts the token into the fragment of the link', () => {
    const link = passwordResetLink('https://hra.example.test', token);
    expect(link).toBe(`https://hra.example.test${RESET_PASSWORD_PATH}#token=${token}`);
    // No query string: the token only ever travels in the fragment.
    expect(link.split('#')[0]).not.toContain('?');
    expect(link.split('#')[1]).toBe(`token=${token}`);
  });

  it('checkPassword applies the registration policy in code points', () => {
    expect(checkPassword('x'.repeat(AUTH_LIMITS.passwordMinLength))).toEqual({ ok: true });
    expect(checkPassword('x'.repeat(AUTH_LIMITS.passwordMinLength - 1))).toEqual({
      ok: false,
      error: 'password_too_short',
      params: { min: AUTH_LIMITS.passwordMinLength },
    });
    expect(checkPassword('x'.repeat(AUTH_LIMITS.passwordMaxLength + 1))).toEqual({
      ok: false,
      error: 'password_too_long',
      params: { max: AUTH_LIMITS.passwordMaxLength },
    });
    // 128 astral code points are 256 UTF-16 units and still allowed.
    expect(checkPassword('\u{1F600}'.repeat(AUTH_LIMITS.passwordMaxLength))).toEqual({ ok: true });
    // Never trimmed: spaces count.
    expect(checkPassword(' '.repeat(AUTH_LIMITS.passwordMinLength)).ok).toBe(true);
  });

  it('isEmailFormat matches the registration rule', () => {
    expect(isEmailFormat('hrac@example.test')).toBe(true);
    expect(isEmailFormat('no-at-sign.example.test')).toBe(false);
    expect(isEmailFormat('')).toBe(false);
    const long = `${'a'.repeat(AUTH_LIMITS.emailMaxLength)}@example.test`;
    expect(isEmailFormat(long)).toBe(false);
    expect(checkCredentials({ email: long, password: 'x'.repeat(10) }, 'register')).toEqual({
      ok: false,
      error: 'email_invalid',
    });
  });

  it('validates both request bodies strictly with the raw field cap', () => {
    expect(PasswordResetRequestSchema.safeParse({ email: 'a@example.test' }).success).toBe(true);
    // Malformed addresses pass the schema (the server answers 204 without a hint).
    expect(PasswordResetRequestSchema.safeParse({ email: 'nope' }).success).toBe(true);
    expect(PasswordResetRequestSchema.safeParse({ email: 'a@example.test', x: 1 }).success).toBe(
      false,
    );
    expect(PasswordResetRequestSchema.safeParse({ email: 1 }).success).toBe(false);
    expect(
      PasswordResetRequestSchema.safeParse({ email: 'a'.repeat(AUTH_LIMITS.rawFieldMaxLength + 1) })
        .success,
    ).toBe(false);
    const password = 'x'.repeat(12);
    expect(PasswordResetConfirmRequestSchema.safeParse({ token, password }).success).toBe(true);
    expect(PasswordResetConfirmRequestSchema.safeParse({ token }).success).toBe(false);
    expect(
      PasswordResetConfirmRequestSchema.safeParse({ token, password, email: 'a@example.test' })
        .success,
    ).toBe(false);
  });

  it('maps the reset errors to 400 and 410', () => {
    expect(HTTP_ERRORS.reset_token_invalid.status).toBe(400);
    expect(HTTP_ERRORS.reset_token_expired.status).toBe(410);
    expect(httpErrorBody('reset_token_expired')).toEqual({
      error: { code: 'reset_token_expired', i18nKey: 'error.reset_token_expired' },
    });
  });

  it('defaults meta.passwordReset to disabled for older servers', () => {
    const meta = {
      serverVersion: '20260101.0000',
      protocolVersion: 4,
      classes: [],
      character: { maxPerAccount: 1, nameMinLength: 3, nameMaxLength: 16, reservedNames: [] },
      emailVerification: { required: true, resendCooldownS: 60, linkTtlS: 86400 },
    };
    expect(MetaResponseSchema.parse(meta).passwordReset).toEqual({
      enabled: false,
      linkTtlS: 3600,
      resendCooldownS: 60,
    });
    const withReset = {
      ...meta,
      passwordReset: { enabled: true, linkTtlS: 1800, resendCooldownS: 30 },
    };
    expect(MetaResponseSchema.parse(withReset).passwordReset.linkTtlS).toBe(1800);
    expect(
      MetaResponseSchema.safeParse({ ...meta, passwordReset: { enabled: true, linkTtlS: 0 } })
        .success,
    ).toBe(false);
  });
});

describe('M4.11 character deletion contract', () => {
  it('builds the concrete DELETE path from the route pattern', () => {
    expect(API_ROUTES.character).toBe('/api/characters/:characterId');
    const id = '0b6f7c2e-3f0a-4a51-9a35-7c1d2b3e4f50';
    expect(characterPath(id)).toBe(`/api/characters/${id}`);
    expect(characterPath('a/b?c')).toBe('/api/characters/a%2Fb%3Fc');
  });

  it('matches the typed name exactly after NFC and trim', () => {
    expect(confirmNameMatches('Lada', 'Lada')).toBe(true);
    expect(confirmNameMatches('  Lada \t', 'Lada')).toBe(true);
    expect(confirmNameMatches('lada', 'Lada')).toBe(false);
    expect(confirmNameMatches('LADA', 'Lada')).toBe(false);
    expect(confirmNameMatches('Ruzena', 'Růžena')).toBe(false);
    // Decomposed input (u + combining ring) equals the precomposed stored name.
    expect(confirmNameMatches('Ru\u030A\u017Eena', 'Růžena')).toBe(true);
    expect(confirmNameMatches('', 'Lada')).toBe(false);
    expect(confirmNameMatches('La da', 'Lada')).toBe(false);
  });

  it('parses the strict delete body', () => {
    expect(DeleteCharacterRequestSchema.parse({ confirmName: 'Lada' })).toEqual({
      confirmName: 'Lada',
    });
    expect(DeleteCharacterRequestSchema.safeParse({}).success).toBe(false);
    expect(DeleteCharacterRequestSchema.safeParse({ confirmName: 5 }).success).toBe(false);
    expect(
      DeleteCharacterRequestSchema.safeParse({ confirmName: 'Lada', extra: true }).success,
    ).toBe(false);
    expect(
      DeleteCharacterRequestSchema.safeParse({
        confirmName: 'x'.repeat(AUTH_LIMITS.rawFieldMaxLength + 1),
      }).success,
    ).toBe(false);
  });

  it('declares the new HTTP errors', () => {
    expect(HTTP_ERRORS.character_online).toEqual({
      status: 409,
      i18nKey: 'error.character_online',
    });
    expect(HTTP_ERRORS.character_confirm_mismatch).toEqual({
      status: 400,
      i18nKey: 'error.character_confirm_mismatch',
    });
  });
});
