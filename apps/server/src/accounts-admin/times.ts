/** U1: what the stored times mean (docs/milestones/U1.md §4). Pure; the Drizzle repository says the first two again in SQL. */
import { GUEST_LIMITS } from '../guests/types';

export interface StoredSession {
  readonly createdAt: Date;
  readonly expiresAt: Date;
}

/**
 * When the browser with this key last proved who it is. A player gets a new row with every sign-in and every renewal, so it is `created_at`; the
 * one row of a guest only has its end moved, so it is `expires_at` less the lifetime of a key. The later of the two is right for both, also for a
 * guest who registered and still has his old row. Never in the future, whatever REFRESH_TOKEN_TTL_S was when the key was made.
 */
export function loginAtOf({ createdAt, expiresAt }: StoredSession, ttlMs: number, now: Date): Date {
  const proved = Math.min(expiresAt.getTime() - ttlMs, now.getTime());
  return new Date(Math.max(createdAt.getTime(), proved));
}

export interface StoredTimes {
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly lastSeenAt: Date | null;
  readonly deletedAt: Date | null;
}

/** The last save, as in the list of characters: right after a crash too. The deletion is stored as a save as well, so of a deleted one it is the last leave. */
export function playedAtOf({
  createdAt,
  updatedAt,
  lastSeenAt,
  deletedAt,
}: StoredTimes): Date | null {
  if (deletedAt !== null) return lastSeenAt;
  return updatedAt > createdAt ? updatedAt : null;
}

export interface GuestTimes {
  readonly createdAt: Date;
  /** Newest end of his keys (their expiry, or when they were revoked); null = he has none. */
  readonly keyEndsAt: Date | null;
  /** Newest `updated_at` of his character, null = it is gone. */
  readonly savedAt: Date | null;
  /** Level of his character. */
  readonly level: number;
  /** End of a link in his e-mail that still works. */
  readonly claimEndsAt: Date | null;
  /** A report about him nobody resolved. */
  readonly isReported: boolean;
}

/**
 * From when on the clean-up takes a guest who does not come back (`GuestRepository.removable` says who may go, this says when; a test holds them
 * together). In the past = at its next pass.
 */
export function leavesAtOf(guest: GuestTimes, noviceKeepMs: number): Date {
  const born = guest.createdAt.getTime();
  const keyEnds = guest.keyEndsAt?.getTime() ?? born;
  const seen = Math.max(born, guest.savedAt?.getTime() ?? born);
  const wants = guest.level <= 1 ? Math.min(keyEnds, seen + noviceKeepMs) : keyEnds;
  return new Date(
    Math.max(
      wants,
      born + GUEST_LIMITS.dayMs,
      guest.claimEndsAt?.getTime() ?? born,
      guest.isReported ? keyEnds + GUEST_LIMITS.reportHoldMs : born,
    ),
  );
}
