import { DEFAULT_MAIL_SINK_URL } from '@ronnage/mail-sink';

/**
 * Fixed E2E test identities. The accounts live on the reserved `.test` TLD and exist only for
 * this script; they are created on the first run and reused afterwards.
 */

/** One E2E player: account + the character it plays (created when the account has none). */
export interface E2ePlayer {
  /** Short label used in error messages and the log. */
  label: string;
  email: string;
  characterName: string;
  classId: string;
}

export const E2E_PLAYERS = {
  a: {
    label: 'A',
    email: 'e2e-a@ronnage.test',
    characterName: 'Jiskřena',
    classId: 'class.rune_mage',
  },
  b: {
    label: 'B',
    email: 'e2e-b@ronnage.test',
    characterName: 'Kamenoslav',
    classId: 'class.warden',
  },
} as const satisfies Record<string, E2ePlayer>;

/**
 * Accounts of the M2 scenario (movement, AOI): separate from A/B so M1's "exactly two players"
 * checks never see them, and so walking never moves M1's characters.
 */
export const E2E_M2_PLAYERS = {
  c: {
    label: 'C',
    email: 'e2e-c@ronnage.test',
    characterName: 'Brouzdal',
    classId: 'class.warden',
  },
  d: {
    label: 'D',
    email: 'e2e-d@ronnage.test',
    characterName: 'Hlídalka',
    classId: 'class.rune_mage',
  },
} as const satisfies Record<string, E2ePlayer>;

/**
 * Account of the M3 scenario (mobs, combat, death): a warden of its own, so fights and deaths
 * never touch the characters of m1/m2.
 */
export const E2E_M3_PLAYERS = {
  e: {
    label: 'E',
    email: 'e2e-e@ronnage.test',
    characterName: 'Vlkobijec',
    classId: 'class.warden',
  },
} as const satisfies Record<string, E2ePlayer>;

/** Env variable with the password of every E2E account (see tools/e2e/.env.example). */
export const E2E_PASSWORD_ENV = 'RONNAGE_E2E_PASSWORD';

/**
 * Test-only default, identical to tools/e2e/.env.example. Never used for a real account and
 * never printed. Override it (env or tools/e2e/.env) when running against a shared server.
 */
const DEFAULT_E2E_PASSWORD = 'e2e-test-only-cmSlFeZ1eF0Rk2HN7gWm1trY';

export function e2ePassword(env: NodeJS.ProcessEnv = process.env): string {
  const value = env[E2E_PASSWORD_ENV];
  return value !== undefined && value !== '' ? value : DEFAULT_E2E_PASSWORD;
}

/** Env variable with the HTTP address of the dev mail sink (M4.1, see tools/e2e/.env.example). */
export const E2E_MAIL_SINK_URL_ENV = 'RONNAGE_E2E_MAIL_SINK_URL';

/**
 * Mail sink of the dev stack (docker-compose.override.yml, `pnpm dev`): the E2E run reads
 * verification links from it (ADR 0011 §9). Default `DEFAULT_MAIL_SINK_URL` (127.0.0.1:8025).
 */
export function e2eMailSinkUrl(env: NodeJS.ProcessEnv = process.env): string {
  const value = env[E2E_MAIL_SINK_URL_ENV]?.trim();
  return (value !== undefined && value !== '' ? value : DEFAULT_MAIL_SINK_URL).replace(/\/+$/, '');
}

/** Timeouts (ms). Visibility follows M1.md §10.3 ("within 3 s"). */
export const TIMEOUTS = {
  /** Another player appears in / disappears from the state. */
  visibility: 3_000,
  /** A server message (`welcome`, `self`, `error`) arrives. */
  message: 3_000,
  /** A kicked connection is closed (the SDK may first try to reconnect). */
  leave: 8_000,
  /** One HTTP request. */
  http: 10_000,
  /** How long "exactly two players" must hold after the duplicate login. */
  settle: 500,
  /** Walking: path length / speed plus this much (M2.md §8.3). */
  walkSlack: 3_000,
  /** How long to make sure a rejected move brought no `path` as well. */
  noPath: 500,
  /** M4.1: a verification e-mail (sent in the background by the server) reaches the sink. */
  mail: 10_000,
  /** M4.1: the login auto-send may still be on its way; poll the sink this long before resending. */
  autoSendGrace: 2_000,
  /** M4.1: how long to make sure no e-mail arrived (resend for a verified account). */
  noMail: 2_000,
} as const;

/** Polling interval of `waitFor` (ms). */
export const POLL_MS = 25;
