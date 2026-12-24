/** M4.19: how a connection of a bot can end or fail, and what the server's report calls it. */
import { ServerApiError } from './server-api';

export type EndReason =
  /** 4009, or no session because the plan does not want the slot: not a failure. */
  | 'not_wanted'
  /** 4010: maintenance or shutdown; not a failure either. */
  | 'closed'
  /** 4001: another protocol or content. */
  | 'outdated'
  /** 4004: the access token was refused. */
  | 'token'
  /** The internal API gave no access token. */
  | 'session'
  | 'rate_limited'
  /** Refused for another reason. */
  | 'join_refused'
  | 'join_failed'
  | 'timeout'
  /** The connection ended by itself. */
  | 'lost';

/** Close codes of the protocol, HTTP statuses of the matchmaking. */
export function reasonOfCode(code: number | string | null): EndReason | null {
  switch (code) {
    case 4001:
      return 'outdated';
    case 4003:
    case 429:
      return 'rate_limited';
    case 4004:
      return 'token';
    case 4009:
      return 'not_wanted';
    case 4010:
      return 'closed';
    default:
      return typeof code === 'number' && code >= 4000 && code < 4500 ? 'join_refused' : null;
  }
}

export function reasonOfSession(error: unknown): EndReason {
  const name = error instanceof ServerApiError ? error.error : '';
  return name === 'not_wanted' || name === 'closed' || name === 'rate_limited' ? name : 'session';
}

/** Reason in the report of the service (labels: `ui.admin.bots.error_reason`); null = no failure. */
export function reportedAs(reason: EndReason): string | null {
  switch (reason) {
    case 'not_wanted':
    case 'closed':
      return null;
    case 'outdated':
      return 'join_refused';
    case 'token':
      return 'session';
    default:
      return reason;
  }
}
