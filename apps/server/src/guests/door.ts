/** G1 (ADR 0098, docs/modules/guests.md): the door for guests. What it has to do is said on `GuestDoor` (types.ts). */
import type { GuestsContent } from '@ronnage/content-schema';
import { ERROR_CODES } from '@ronnage/protocol';
import { guestNamesOf } from '@ronnage/shared';
import type { GuestDoor, GuestRepository } from './types';

export interface GuestDoorOptions {
  /** `content.guests`; without it nobody has a given name and nobody stands too long. */
  readonly content?: GuestsContent | undefined;
  /** GUESTS_MAX. The caller says 0 for a server without `content.guests`. */
  readonly max?: number;
  /** GUESTS_PER_DAY; only shown to the staff, `POST /api/guest` counts by itself. */
  readonly perDay?: number;
  /** The switch as it was stored (`loadGuestsOpen`). */
  readonly open?: boolean;
  /** Stores it (`saveGuestsOpen`). Absent, like `counts`, in tests and in the CLI. */
  readonly saveOpen?: GuestDoor['setOpen'];
  readonly counts?: Pick<GuestRepository, 'countToday' | 'countKept'>;
}

export function createGuestDoor(options: GuestDoorOptions = {}): GuestDoor {
  const { content, max = 0, perDay = 0, saveOpen, counts } = options;
  const names = guestNamesOf(content);
  /** Accounts whose last join was one of a guest. A few hundred ids a day, until the process ends. */
  const guests = new Set<string>();
  let open = options.open ?? true;
  return {
    get open() {
      return open;
    },
    max,
    idleMs: content ? content.idle_s * 1000 : Infinity,
    async setOpen(next, by, now) {
      await saveOpen?.(next, by, now);
      open = next;
    },
    note(accountId, kind) {
      if (kind === 'guest') guests.add(accountId);
      else guests.delete(accountId);
    },
    isGuest: (accountId) => guests.has(accountId),
    isSilent: (accountId, name) => guests.has(accountId) || names.has(name),
    async numbers(now) {
      const [today, kept] = await Promise.all([
        counts?.countToday(now) ?? 0,
        counts?.countKept() ?? 0,
      ]);
      return { today, perDay, kept };
    },
    refusal(accountId, present) {
      if (!guests.has(accountId)) return null;
      // A server without guests is not full, it is closed.
      if (!open || max === 0) return ERROR_CODES.guest_closed;
      return present >= max ? ERROR_CODES.guest_full : null;
    },
  };
}
