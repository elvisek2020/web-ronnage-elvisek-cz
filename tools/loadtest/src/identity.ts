/**
 * Deterministic identities of the bots (docs/milestones/M2.md §8.2): account e-mails on the
 * reserved `.test` TLD; names and classes come from `bot-identity.ts` of @ronnage/shared (M4.19: the
 * server names its own bots the same way). Pure.
 */

/** Domain of every bot account (reserved TLD, never a real mailbox). */
export const BOT_EMAIL_DOMAIN = 'loadtest.ronnage.test';

/** Env variable with the password of every bot account (see tools/loadtest/.env.example). */
export const LOADTEST_PASSWORD_ENV = 'RONNAGE_LOADTEST_PASSWORD';

/**
 * Test-only default, identical to tools/loadtest/.env.example. Never used for a real account and
 * never printed. Override it (env or tools/loadtest/.env) when running against a shared server.
 */
const DEFAULT_LOADTEST_PASSWORD = 'loadtest-test-only-Vm2L8xcIC6YLSm7SkAzSeLdJ';

export function loadtestPassword(env: NodeJS.ProcessEnv = process.env): string {
  const value = env[LOADTEST_PASSWORD_ENV];
  return value !== undefined && value !== '' ? value : DEFAULT_LOADTEST_PASSWORD;
}

/** `<prefix>-NNN@loadtest.ronnage.test` for the 0-based bot index (NNN = index + 1, 3 digits). */
export function botEmail(prefix: string, index: number): string {
  return `${prefix}-${String(index + 1).padStart(3, '0')}@${BOT_EMAIL_DOMAIN}`;
}

/** Bot label for logs and summaries (never the e-mail). */
export function botLabel(prefix: string, index: number): string {
  return `${prefix}-${String(index + 1).padStart(3, '0')}`;
}

export {
  BOT_NAME_SPACE as NAME_SPACE,
  botCharacterName,
  botClassId,
  hashText as hash32,
  nameVariant,
} from '@ronnage/shared';
