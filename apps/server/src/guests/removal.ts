/**
 * G1 (ADR 0098, docs/milestones/G1.md): one pass of removing guests, a step of housekeeping. The only hard delete of accounts in the project:
 * the statement itself says `kind = 'guest'` and asks the reason again under the lock (`GuestRepository.remove`).
 */
import type { CharacterDeletionGate } from '../characters/presence-gate';
import type { GuestRepository } from './types';

/** Most guests of one pass. */
export const GUESTS_PER_PASS = 100;
/** After so many failures the database has other worries. */
const MAX_FAILURES = 3;
const DAY_MS = 24 * 3600 * 1000;

export interface GuestRemovalDeps {
  readonly repository: Pick<GuestRepository, 'removable' | 'remove'>;
  /** The process' one: whoever is in the world stays, and a join that races the removal gets 4005. */
  readonly gate: Pick<CharacterDeletionGate, 'tryBeginDelete'>;
  /** `content.guests.novice_keep_days`. */
  readonly noviceKeepDays: number;
}

/** `error`: the first failure; the other guests were tried all the same, so one broken row never keeps the rest. */
export async function removeGuests(
  { repository, gate, noviceKeepDays }: GuestRemovalDeps,
  now: Date,
): Promise<{ readonly removed: number; readonly error: Error | null }> {
  const rule = { now, noviceBefore: new Date(now.getTime() - noviceKeepDays * DAY_MS) };
  let removed = 0;
  const errors: Error[] = [];
  for (const { accountId, characterId } of await repository.removable(rule, GUESTS_PER_PASS)) {
    if (errors.length >= MAX_FAILURES) break;
    const finish = characterId === null ? () => {} : gate.tryBeginDelete(characterId);
    if (!finish) continue;
    let isGone = false;
    try {
      isGone = await repository.remove(accountId, rule);
      if (isGone) removed += 1;
    } catch (error) {
      errors.push(error instanceof Error ? error : new Error('guest not removed'));
    } finally {
      finish(isGone);
    }
  }
  return { removed, error: errors[0] ?? null };
}
