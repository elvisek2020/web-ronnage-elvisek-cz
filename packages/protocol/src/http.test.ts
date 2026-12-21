import { describe, expect, it } from 'vitest';
import {
  AUTH_LIMITS,
  CredentialsRequestSchema,
  EMAIL_VERIFICATION_TOKEN_LENGTH,
  ERROR_CODES,
  HTTP_ERRORS,
  MeResponseSchema,
  VERIFY_EMAIL_PATH,
  VerifyEmailRequestSchema,
  VerifyEmailResponseSchema,
  checkCredentials,
  emailVerificationLink,
  httpErrorBody,
  isEmailVerificationTokenFormat,
  normalizeEmail,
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
