import { RESET_PASSWORD_PATH, VERIFY_EMAIL_PATH, passwordResetLink } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import { readResetLink } from './reset-link';
import { readVerifyLink } from './verify-link';

const TOKEN = 'Zz9_-'.repeat(8) + 'abc';

describe('readResetLink', () => {
  it('reads the token of the link built by the server', () => {
    const url = new URL(passwordResetLink('https://hra.example.test', TOKEN));
    expect(readResetLink(url)).toEqual({ token: TOKEN });
  });

  it('keeps the token out of the parts of the URL a browser sends to the server', () => {
    const url = new URL(passwordResetLink('https://hra.example.test', TOKEN));
    expect(url.search).toBe('');
    expect(`${url.pathname}${url.search}`).not.toContain(TOKEN);
    expect(url.hash).toBe(`#token=${TOKEN}`);
  });

  it('accepts a trailing slash and extra fragment parameters', () => {
    expect(readResetLink({ pathname: `${RESET_PASSWORD_PATH}/`, hash: `#token=${TOKEN}` })).toEqual(
      { token: TOKEN },
    );
    expect(
      readResetLink({ pathname: RESET_PASSWORD_PATH, hash: `#utm=mail&token=${TOKEN}` }),
    ).toEqual({ token: TOKEN });
  });

  it('returns a null token when it is missing or empty', () => {
    expect(readResetLink({ pathname: RESET_PASSWORD_PATH, hash: '' })).toEqual({ token: null });
    expect(readResetLink({ pathname: RESET_PASSWORD_PATH, hash: '#token=' })).toEqual({
      token: null,
    });
    expect(readResetLink({ pathname: RESET_PASSWORD_PATH, hash: '#token=%20' })).toEqual({
      token: null,
    });
  });

  it('keeps a malformed token for the app to reject (no format guessing here)', () => {
    expect(readResetLink({ pathname: RESET_PASSWORD_PATH, hash: '#token=short' })).toEqual({
      token: 'short',
    });
  });

  it('ignores every other path, and the two links never overlap', () => {
    expect(readResetLink({ pathname: '/', hash: `#token=${TOKEN}` })).toBeNull();
    expect(readResetLink({ pathname: '/reset-password-x', hash: `#token=${TOKEN}` })).toBeNull();
    expect(readResetLink({ pathname: '/api/auth/password-reset/confirm', hash: '' })).toBeNull();
    expect(readResetLink({ pathname: VERIFY_EMAIL_PATH, hash: `#token=${TOKEN}` })).toBeNull();
    expect(readVerifyLink({ pathname: RESET_PASSWORD_PATH, hash: `#token=${TOKEN}` })).toBeNull();
  });
});
