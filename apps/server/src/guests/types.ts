/**
 * Guests (G1, ADR 0098, docs/milestones/G1.md): what the lanes agreed on. A guest is an account of kind `guest` with one character; the click in
 * the e-mail makes the SAME row one of a player, so the ids of account and character never change.
 *
 * `GuestRepository`: `persistence/guests.ts` (Drizzle) and `persistence/memory-guests.ts`, one set of cases for both. `GuestDoor`: `door.ts`.
 */
import type { ProtocolError } from '@ronnage/protocol';
import type { AccountKind, AccountRecord } from '../auth/types';
import type { CharacterRecord, NewCharacterInput } from '../characters/types';

/** Like `BOT_PASSWORD_HASH` no argon2 hash: nothing verifies against it. The check `account_guest_ck` wants exactly this. */
export const GUEST_PASSWORD_HASH = '!';

/** `account.email` of a guest: unique, of a domain that cannot exist (RFC 2606). Never shown, logged or mailed. `id` = a random uuid. */
export function guestEmail(id: string): string {
  return `guest-${id}@guest.invalid`;
}

/** Rules of the clean-up that are no matter of taste: they close ways round the limits, so they are neither content nor configuration. */
export const GUEST_LIMITS = {
  /** `countToday` looks back this far, and no guest goes earlier: signing out must not make room for the next one. */
  dayMs: 24 * 3600 * 1000,
  /** An unresolved report about him holds him this long after his key died, no longer: nobody may ever resolve it. */
  reportHoldMs: 30 * 24 * 3600 * 1000,
  /** A claim is forgotten this long after its link expired. */
  claimHoldMs: 24 * 3600 * 1000,
} as const;

export interface NewGuestInput {
  /** `guestEmail(randomUUID())`. */
  readonly email: string;
  /** Validated like the one of a player; the name is one of `guestNamesOf`. */
  readonly character: Omit<NewCharacterInput, 'accountId'>;
  readonly session: {
    readonly tokenHash: string;
    readonly familyId: string;
    readonly expiresAt: Date;
  };
}

export type CreateGuestResult =
  | { readonly ok: true; readonly account: AccountRecord; readonly character: CharacterRecord }
  /** The unique index of live names decided; nothing was stored. The caller tries another name. */
  | { readonly ok: false; readonly reason: 'name_taken' };

/** What the link of a guest confirms. It travels with the link: an older link can never confirm a newer address. */
export interface GuestClaim {
  /** Normalised (`normalizeEmail`). */
  readonly email: string;
  readonly passwordHash: string;
}

/** A new link: its hash and its end. */
export interface GuestLink {
  readonly accountId: string;
  readonly tokenHash: string;
  readonly expiresAt: Date;
}

/** `email_taken`: somebody else confirmed the address first; everything rolled back, the guest is whole. */
export type TurnGuestResult = 'turned' | 'email_taken' | 'not_a_guest';

/** Who may go at `now`. */
export interface GuestRemovalRule {
  readonly now: Date;
  /** Level 1 and last seen (never entered: created) before this: `now − novice_keep_days`. */
  readonly noviceBefore: Date;
}

export interface RemovableGuest {
  readonly accountId: string;
  /** For `CharacterDeletionGate.tryBeginDelete`, which the caller asks before `remove`. Null = the character is missing. */
  readonly characterId: string | null;
}

export interface GuestRepository {
  /** One transaction: account (`kind = 'guest'`, `GUEST_PASSWORD_HASH`, e-mail not verified), character, first session (epoch 0). */
  create(input: NewGuestInput, now: Date): Promise<CreateGuestResult>;
  /** Keys (`characterNameKey`) of all live characters whose key begins with `prefixKey`: the names that are not free. */
  takenNames(prefixKey: string): Promise<ReadonlySet<string>>;
  /**
   * One transaction: lock the account, still a guest?, delete its unused and expired links (like `EmailVerificationRepository.issue`), insert the
   * link with the claim. The account itself is not touched and the address is not reserved.
   */
  claim(link: GuestLink, claim: GuestClaim, now: Date): Promise<'ok' | 'not_a_guest'>;
  /**
   * One transaction: a new link that takes the claim over from the one that still works (unused, `expires_at > now`), which dies. Answers the
   * address to mail; `no_claim` = there is none, the form opens again.
   */
  reclaim(
    link: GuestLink,
    now: Date,
  ): Promise<
    | { readonly ok: true; readonly email: string }
    | { readonly ok: false; readonly reason: 'no_claim' | 'not_a_guest' }
  >;
  /** Address of the claim whose link still works, null = none (`AccountView.pendingEmail`). */
  pendingClaim(accountId: string, now: Date): Promise<string | null>;
  /**
   * One transaction: lock the account, still a guest?, then e-mail, password hash, `email_verified_at = now`, `kind = 'player'`, `version + 1`,
   * and its unused links go. `credentials_epoch` stays: his one session is the one he plays with. `EmailVerificationRepository.consume`
   * does the same for a link with a claim, by the same function inside its own transaction; this method is the way without a link
   * (EMAIL_VERIFICATION_REQUIRED=false).
   */
  turn(accountId: string, claim: GuestClaim, now: Date): Promise<TurnGuestResult>;
  /** Accounts of kind `guest`. */
  countKept(): Promise<number>;
  /** Those created in the last `GUEST_LIMITS.dayMs`, also when they signed out since. */
  countToday(now: Date): Promise<number>;
  /**
   * Oldest first, at most `limit`: no session that lives (or the rule of the novice), older than `dayMs`, without a claim whose link still works,
   * without an unresolved player report about him (held for `reportHoldMs` after his key died).
   */
  removable(rule: GuestRemovalRule, limit: number): Promise<RemovableGuest[]>;
  /**
   * One transaction: lock the account, ask kind and reason again, `DELETE FROM account … AND kind = 'guest'` (the statement itself says so).
   * Foreign keys take the rest; `item_ledger`, `loot_claim` and `gm_audit` have none and stay. False = he may stay after all.
   */
  remove(accountId: string, rule: GuestRemovalRule): Promise<boolean>;
  /** Deletes links with a claim whose `expires_at` is before `before` (`now − claimHoldMs`): no hash and no address stays. Returns how many. */
  forgetClaims(before: Date): Promise<number>;
}

/** What `gm_guests` counts besides those in the world. */
export interface GuestNumbers {
  /** New guests of the last 24 hours. */
  readonly today: number;
  /** GUESTS_PER_DAY. */
  readonly perDay: number;
  readonly kept: number;
}

/**
 * The door to the world. It lives beside `PasswordChanges` on `ModerationRepository.guests`, because the room and the HTTP API both have that one,
 * and `ZoneSocial.refusalSince` knows only an account id.
 */
export interface GuestDoor {
  /** The switch of the staff (`guest_control`; no row = open), as last read or written. */
  readonly open: boolean;
  /** GUESTS_MAX, or 0 without `content.guests`: then this server has no guests at all. */
  readonly max: number;
  /** Whoever stands on one spot for so long makes room for others. */
  readonly idleMs: number;
  /** Stores the switch (after the audit row); it counts from then on. `by` = `gm:<character name>`. */
  setOpen(open: boolean, by: string, now: Date): Promise<void>;
  /**
   * What `joinProfile` read about an account that is joining; the last word counts. A guest who becomes a player while he plays stays a guest
   * here until his next join.
   */
  note(accountId: string, kind: AccountKind): void;
  /** Whether the account plays as a guest (budget of free ledger rows, places in the world, statistics). */
  isGuest(accountId: string): boolean;
  /** Whether nobody may hear this character: a guest, or whoever still has a given name. */
  isSilent(accountId: string, name: string): boolean;
  /** Rejects on a database error. */
  numbers(now: Date): Promise<GuestNumbers>;
  /**
   * Why a noted guest may not enter: 4012 closed, 4011 full with `present` guests in the world or on their way into it; null = come in (also everybody who is no
   * guest). The caller lets in whoever is inside already.
   */
  refusal(accountId: string, present: number): ProtocolError | null;
}
