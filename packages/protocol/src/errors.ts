/**
 * Error codes sent to clients as `{ code, i18nKey }` (PRD §9) and used as Colyseus `ServerError`
 * codes when a join is rejected. Every i18nKey must exist in content/i18n/cs.yaml (content-build
 * checks this).
 *
 * These codes overlap Colyseus' own WebSocket close codes (e.g. 4001 = SERVER_SHUTDOWN), so they
 * are only meaningful in a rejected join or an `error` message — never interpret a leave/close code
 * as a protocol error, and never kick with `client.leave(<protocol code>)`.
 */
export const ERROR_CODES = {
  outdated_client: { code: 4001, i18nKey: 'error.outdated_client' },
  invalid_message: { code: 4002, i18nKey: 'error.invalid_message' },
  rate_limited: { code: 4003, i18nKey: 'error.rate_limited' },
  /** Missing, invalid or expired access token. The client refreshes its token and retries once. */
  unauthorized: { code: 4004, i18nKey: 'error.unauthorized' },
  /** `characterId` does not exist or belongs to another account. */
  character_not_found: { code: 4005, i18nKey: 'error.character_not_found' },
  /**
   * Sent as an `error` message to the OLDER connection right before the server closes it, when
   * the same character joins again (another tab/device). The client must not auto-rejoin.
   */
  kicked_duplicate_login: { code: 4006, i18nKey: 'error.kicked_duplicate_login' },
  /**
   * M4.1 (ADR 0011): the account has not confirmed its e-mail yet (EMAIL_VERIFICATION_REQUIRED).
   * Rejects the zone join in onAuth (checked right after the access token, before the character).
   * The client shows the "confirm e-mail" screen; it does not retry.
   */
  email_not_verified: { code: 4007, i18nKey: 'error.email_not_verified' },
  /**
   * M4.7 (ADR 0024): the account is banned (`account.banned_until` in the future). Rejects the zone
   * join in onAuth (right after the access token); a live connection gets it as an `error` message
   * when the moderation poll sees a new ban, then the socket closes. No auto-rejoin.
   */
  banned: { code: 4008, i18nKey: 'error.banned' },
  /**
   * M4.7 (ADR 0024): a GM kicked the character (`gm_command {cmd: 'kick'}`): sent as an `error`
   * message right before the server closes the connection. The client returns to the character
   * list and does not auto-rejoin (joining again by hand is allowed).
   */
  kicked: { code: 4009, i18nKey: 'error.kicked' },
  /**
   * P1.2 (ADR 0026): announced maintenance. Rejects a zone join from `shutdownAt` until the window
   * ends (restart or `maintenance cancel`); sent as an `error` message right before the server
   * closes a live connection at `shutdownAt` (after every character was saved) and on SIGTERM.
   * The client shows the maintenance screen and keeps retrying the join (it is not a final end).
   */
  maintenance: { code: 4010, i18nKey: 'error.maintenance' },
  /**
   * G1 (ADR 0098): only guests get these three. `guest_full` and `guest_closed` reject a zone join (GUESTS_MAX reached; the staff closed the
   * door), `guest_idle` is an `error` message right before the server closes the connection of one who stood on one spot for too long. Each
   * ends like a kick: the character is saved, back to the lobby with the reason, no auto-rejoin.
   */
  guest_full: { code: 4011, i18nKey: 'error.guest_full' },
  guest_closed: { code: 4012, i18nKey: 'error.guest_closed' },
  guest_idle: { code: 4013, i18nKey: 'error.guest_idle' },
  server_error: { code: 4500, i18nKey: 'error.server_error' },
} as const satisfies Record<string, ProtocolError>;

export type ErrorCodeName = keyof typeof ERROR_CODES;

export interface ProtocolError {
  code: number;
  i18nKey: string;
}

export function protocolError(name: ErrorCodeName): ProtocolError {
  return ERROR_CODES[name];
}

/** Look up a protocol error by its numeric code (from a rejected join or an `error` message). */
export function findErrorByCode(code: number): ProtocolError | undefined {
  return Object.values(ERROR_CODES).find((error) => error.code === code);
}
