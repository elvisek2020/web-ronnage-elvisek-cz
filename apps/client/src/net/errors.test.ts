import { ERROR_CODES } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import { SERVER_UNAVAILABLE_KEY, errorCodeOf, errorKeyForCode, isFatalCode } from './errors';

describe('errorKeyForCode', () => {
  it('maps every protocol error code to its i18n key', () => {
    for (const { code, i18nKey } of Object.values(ERROR_CODES)) {
      expect(errorKeyForCode(code)).toBe(i18nKey);
    }
  });

  it('treats unknown codes and network errors as server unavailable', () => {
    expect(errorKeyForCode(502)).toBe(SERVER_UNAVAILABLE_KEY);
    expect(errorKeyForCode('ECONNREFUSED')).toBe(SERVER_UNAVAILABLE_KEY);
    expect(errorKeyForCode(undefined)).toBe(SERVER_UNAVAILABLE_KEY);
  });
});

describe('isFatalCode', () => {
  it('stops retrying for an outdated client, unknown character and duplicate login', () => {
    expect(isFatalCode(ERROR_CODES.outdated_client.code)).toBe(true);
    expect(isFatalCode(ERROR_CODES.character_not_found.code)).toBe(true);
    expect(isFatalCode(ERROR_CODES.kicked_duplicate_login.code)).toBe(true);
    expect(isFatalCode(ERROR_CODES.email_not_verified.code)).toBe(true);
    // M4.7: banned account, GM kick.
    expect(isFatalCode(ERROR_CODES.banned.code)).toBe(true);
    expect(isFatalCode(ERROR_CODES.kicked.code)).toBe(true);
    // G1: whoever has no place now is not sent back by itself.
    expect(isFatalCode(ERROR_CODES.guest_full.code)).toBe(true);
    expect(isFatalCode(ERROR_CODES.guest_closed.code)).toBe(true);
    expect(isFatalCode(ERROR_CODES.guest_idle.code)).toBe(true);
    expect(isFatalCode(ERROR_CODES.unauthorized.code)).toBe(false);
    expect(isFatalCode(ERROR_CODES.server_error.code)).toBe(false);
    expect(isFatalCode(502)).toBe(false);
  });
});

describe('errorCodeOf', () => {
  it('reads the code of SDK-like errors', () => {
    expect(errorCodeOf(Object.assign(new Error('x'), { code: 4001 }))).toBe(4001);
    expect(errorCodeOf(new Error('x'))).toBeUndefined();
    expect(errorCodeOf('boom')).toBeUndefined();
  });
});
