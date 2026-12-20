import { ERROR_CODES } from '@ronnage/protocol';

/** Shown when the server cannot be reached at all (network error, proxy 502/503, dropped socket). */
export const SERVER_UNAVAILABLE_KEY = 'error.server_unavailable';

const KEY_BY_CODE = new Map<number, string>(
  Object.values(ERROR_CODES).map(({ code, i18nKey }) => [code, i18nKey]),
);

/**
 * Maps the code of a rejected join (Colyseus `ServerError`/`MatchMakeError`, or a protocol
 * `error` message) to an i18n key. Codes outside the protocol table mean the server or the
 * network failed, not the player.
 */
export function errorKeyForCode(code: unknown): string {
  return (typeof code === 'number' && KEY_BY_CODE.get(code)) || SERVER_UNAVAILABLE_KEY;
}

/** Errors that a retry cannot fix: the player has to reload a newer client. */
export function isFatalCode(code: unknown): boolean {
  return code === ERROR_CODES.outdated_client.code;
}

/** Reads `code` from a thrown SDK error (`ServerError`, `MatchMakeError`) or anything else. */
export function errorCodeOf(error: unknown): unknown {
  return typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
}
