import { VERIFY_EMAIL_PATH, emailVerificationLink } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import { readVerifyLink } from './verify-link';

const TOKEN = 'Ab0_-'.repeat(8) + 'xyz';

describe('readVerifyLink', () => {
  it('reads the token of the link built by the server', () => {
    const url = new URL(emailVerificationLink('https://hra.example.test', TOKEN));
    expect(readVerifyLink(url)).toEqual({ token: TOKEN });
  });

  it('keeps the token out of the parts of the URL a browser sends to the server', () => {
    const url = new URL(emailVerificationLink('https://hra.example.test', TOKEN));
    expect(url.search).toBe('');
    expect(`${url.pathname}${url.search}`).not.toContain(TOKEN);
    expect(url.hash).toBe(`#token=${TOKEN}`);
  });

  it('accepts a trailing slash and extra fragment parameters', () => {
    expect(readVerifyLink({ pathname: `${VERIFY_EMAIL_PATH}/`, hash: `#token=${TOKEN}` })).toEqual({
      token: TOKEN,
    });
    expect(
      readVerifyLink({ pathname: VERIFY_EMAIL_PATH, hash: `#utm=mail&token=${TOKEN}` }),
    ).toEqual({ token: TOKEN });
  });

  it('returns a null token when it is missing or empty', () => {
    expect(readVerifyLink({ pathname: VERIFY_EMAIL_PATH, hash: '' })).toEqual({ token: null });
    expect(readVerifyLink({ pathname: VERIFY_EMAIL_PATH, hash: '#token=' })).toEqual({
      token: null,
    });
    expect(readVerifyLink({ pathname: VERIFY_EMAIL_PATH, hash: '#token=%20%20' })).toEqual({
      token: null,
    });
  });

  it('ignores a token in the query string (it would have been logged on the way in)', () => {
    expect(
      readVerifyLink({ pathname: VERIFY_EMAIL_PATH, hash: '', search: `?token=${TOKEN}` } as {
        pathname: string;
        hash: string;
      }),
    ).toEqual({ token: null });
  });

  it('keeps a malformed token for the app to reject (no format guessing here)', () => {
    expect(readVerifyLink({ pathname: VERIFY_EMAIL_PATH, hash: '#token=short' })).toEqual({
      token: 'short',
    });
  });

  it('ignores every other path', () => {
    expect(readVerifyLink({ pathname: '/', hash: `#token=${TOKEN}` })).toBeNull();
    expect(readVerifyLink({ pathname: '/verify-email-x', hash: `#token=${TOKEN}` })).toBeNull();
    expect(readVerifyLink({ pathname: '/api/auth/verify-email', hash: '' })).toBeNull();
  });
});
