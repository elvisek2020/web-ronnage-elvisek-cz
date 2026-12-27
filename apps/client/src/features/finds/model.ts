/** P1 (docs/modules/client-finds.md): what the character has and what lies on the sand for him today, from `finds`. Pure. */
import type { ZoneTide } from '@ronnage/content-schema';
import type { FindsMessage } from '@ronnage/protocol';

export type ZoneFinds = NonNullable<ZoneTide['finds']>;
interface Ground {
  readonly x: number;
  readonly z: number;
}

/** What lies on the sand today. */
export interface OpenFind extends Ground {
  readonly id: string;
  readonly place: number;
}

export const NO_FINDS: FindsMessage = { found: [], place: null };

/** The next one the character does not have, at the place the server says; null = nothing today. */
export function openFind(finds: ZoneFinds | null, { found, place }: FindsMessage): OpenFind | null {
  const at = place === null ? undefined : finds?.places[place];
  const id = finds?.ids.find((one) => !found.includes(one));
  return at && id !== undefined && place !== null ? { id, place, x: at.x, z: at.z } : null;
}

/** One line under the head of the window. */
export function shelfLineKey(finds: ZoneFinds, { found, place }: FindsMessage): string {
  if (finds.ids.every((id) => found.includes(id))) return 'ui.finds.complete';
  return place === null ? 'ui.finds.done_today' : 'ui.finds.today';
}

/** So near the shore the compass and the minimap lead to it (m): from the western pier of Kotvín and from everywhere in the new land. */
export const LEADS_M = 520;
export const isNear = (find: Ground, self: Ground | null): boolean =>
  self !== null && Math.hypot(find.x - self.x, find.z - self.z) <= LEADS_M;
