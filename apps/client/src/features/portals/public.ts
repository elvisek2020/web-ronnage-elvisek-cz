/** Portals for `travel`, which owns the messages (R2.4): `travel` asks and tells, never the other way round. */
import type { TravelStateMessage } from '@ronnage/protocol';
import { serviceToken } from '@ronnage/shared';

export interface Portals {
  /** Key of its name, null = no portal of this zone. */
  nameKeyOf(id: string): string | null;
  /** `travel_state` with `portal`, also the one that ends the channel (`to` null). */
  channel(message: TravelStateMessage, nowMs: number): void;
}
export const PORTALS = serviceToken<Portals>('portals.now');
