/**
 * Pure helpers of the M4.11 scenario `delete` (docs/milestones/M4.11.md §13, ADR 0042): fresh
 * throwaway identities, the "other case" confirmation, and the retry of a delete right after a
 * leave (the character may still be despawning). No console output here (unit tests in
 * delete.test.ts); the scenario itself is delete-scenario.ts.
 */
import { randomBytes, randomInt } from 'node:crypto';
import type { E2ePlayer } from './config';
import { errorCodeOf, type HttpResult } from './http';

/** Letters of the random character-name suffix (letters only, as the name rules require). */
const NAME_LETTERS = 'abcdefghijklmnopqrstuvwxyz';

/** A path segment that is not a UUID: the route answers 404 like an unknown id. */
export const NOT_A_UUID = 'nejde-o-uuid';

/**
 * Two fresh identities on the reserved `.test` domain with letters-only names ("Mazal" /
 * "Svedek" + 8 letters = 13 / 14 characters, within 3..16). A owns the characters; B is the
 * foreign account (it needs no character). Password: the shared E2E password.
 */
export function freshDeletePlayers(
  random: (n: number) => number = randomInt,
  tag: string = randomBytes(6).toString('hex'),
): { a: E2ePlayer; b: E2ePlayer } {
  const suffix = (): string => {
    let out = '';
    for (let i = 0; i < 8; i++) out += NAME_LETTERS[random(NAME_LETTERS.length)];
    return out;
  };
  return {
    a: {
      label: 'A',
      email: `e2e-delete-a-${tag}@ronnage.test`,
      characterName: `Mazal${suffix()}`,
      classId: 'class.warden',
    },
    b: {
      label: 'B',
      email: `e2e-delete-b-${tag}@ronnage.test`,
      characterName: `Svedek${suffix()}`,
      classId: 'class.rune_mage',
    },
  };
}

/**
 * The name with the case of every letter swapped ("Mazal" → "mAZAL"): the confirmation is
 * case-sensitive (`confirmNameMatches`), so this must be refused. Differs from `name` whenever it
 * has a cased letter.
 */
export function otherCase(name: string): string {
  return [...name]
    .map((char) => {
      const upper = char.toLocaleUpperCase('cs');
      return upper === char ? char.toLocaleLowerCase('cs') : upper;
    })
    .join('');
}

export interface OfflineDeleteOptions {
  /** Total attempts (first included). */
  attempts: number;
  /** Pause between attempts (ms). */
  delayMs: number;
}

/** Default: right after a consented leave the despawn save takes milliseconds; 6 × 500 ms is ample. */
export const OFFLINE_DELETE_RETRY: OfflineDeleteOptions = { attempts: 6, delayMs: 500 };

/**
 * Runs `attempt` (a DELETE) and repeats it while the server answers `409 character_online`
 * (the character that just left may still be despawning), up to `options.attempts` times.
 * Returns the last result and how many retries it took; any other answer ends the loop at once.
 */
export async function deleteWhenOffline(
  attempt: () => Promise<HttpResult>,
  wait: (ms: number) => Promise<void>,
  options: OfflineDeleteOptions = OFFLINE_DELETE_RETRY,
): Promise<{ result: HttpResult; retries: number }> {
  const attempts = Math.max(1, Math.trunc(options.attempts));
  let result = await attempt();
  let retries = 0;
  while (
    retries < attempts - 1 &&
    result.status === 409 &&
    errorCodeOf(result) === 'character_online'
  ) {
    await wait(options.delayMs);
    retries += 1;
    result = await attempt();
  }
  return { result, retries };
}
