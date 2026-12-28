import { defineComponent } from '../../core';

/** M6.2: a running channel at a waystone, R2.4: or at a portal, D1b: or anywhere, to a friend. Owned by `travel`. */
export interface TravelChannel {
  /** Stone the character stood at when it started. */
  from: string;
  to: string;
  /** R2.4: `from` and `to` are the portal it goes through: it ends at its `arrive` and starts no cooldown. */
  portal?: true;
  /** D1b: `from` and `to` are the stone it ends at, wherever it began: to a friend, without a cooldown of stones. */
  meet?: true;
  startedMs: number;
  endsMs: number;
}
export const TravelChannel = defineComponent<TravelChannel>('travel.channel');

/** M6.2: cooldown after a completed jump (not persisted; a relog clears it). */
export interface TravelCooldown {
  untilMs: number;
}
export const TravelCooldown = defineComponent<TravelCooldown>('travel.cooldown');

/** M6.2: where the character died last (from `vitals.died`), for the respawn point choice. */
export interface LastDeath {
  x: number;
  z: number;
}
export const LastDeath = defineComponent<LastDeath>('travel.last_death');
