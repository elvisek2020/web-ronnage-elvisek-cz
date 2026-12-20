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
  unauthorized: { code: 4004, i18nKey: 'error.unauthorized' },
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
