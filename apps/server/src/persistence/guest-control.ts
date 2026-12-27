/** G1 (ADR 0098): the switch „Pouštět hosty do hry“ of the staff, the one row of `guest_control`. */
import type { GuestDoor } from '../guests/types';
import type { Db } from './db';
import { guestControl } from './schema';

/** At the start of the process, before anybody can ask; no row = open. Only this process writes it, in `saveGuestsOpen`. */
export async function loadGuestsOpen(db: Db): Promise<boolean> {
  const [row] = await db.select({ open: guestControl.open }).from(guestControl).limit(1);
  return row?.open ?? true;
}

export function saveGuestsOpen(db: Db): GuestDoor['setOpen'] {
  return async (open, changedBy, changedAt) => {
    const change = { open, changedAt, changedBy };
    await db
      .insert(guestControl)
      .values({ id: 1, ...change })
      .onConflictDoUpdate({ target: guestControl.id, set: change });
  };
}
