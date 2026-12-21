import { describe, expect, it } from 'vitest';
import {
  AUTH_LIMITS,
  CredentialsRequestSchema,
  HTTP_ERRORS,
  checkCredentials,
  httpErrorBody,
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
