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

const FATAL_CODES = new Set<number>([
  ERROR_CODES.outdated_client.code,
  ERROR_CODES.character_not_found.code,
  ERROR_CODES.kicked_duplicate_login.code,
  ERROR_CODES.email_not_verified.code,
  // M4.7: banned account, GM kick (never auto-rejoin).
  ERROR_CODES.banned.code,
  ERROR_CODES.kicked.code,
  // G1: no place for a guest now, the door is closed, he stood still for too long. The character waits.
  ERROR_CODES.guest_full.code,
  ERROR_CODES.guest_closed.code,
  ERROR_CODES.guest_idle.code,
]);

/**
 * Errors that an automatic retry cannot fix: reload a newer client, pick another character,
 * (duplicate login) let the player decide whether to take the character back, or (M4.1) confirm
 * the e-mail first. `unauthorized`
 * is not listed: the client refreshes its token and retries once.
 */
export function isFatalCode(code: unknown): boolean {
  return typeof code === 'number' && FATAL_CODES.has(code);
}

/** Reads `code` from a thrown SDK error (`ServerError`, `MatchMakeError`) or anything else. */
export function errorCodeOf(error: unknown): unknown {
  return typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
}
