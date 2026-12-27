/**
 * G1 (ADR 0098, docs/milestones/G1.md §3): metrics of the guests. Label values are fixed enums, never a name, an id or an address.
 */
import { Counter, Gauge, type Registry } from '@prometheus-io/client';

export const GUEST_START_RESULTS = [
  'ok',
  'closed',
  'address',
  'day',
  'kept',
  'invalid',
  'error',
] as const;
/** What became of a `POST /api/guest`; `address` = too many from there, `day` and `kept` = too many together. */
export type GuestStartResult = (typeof GUEST_START_RESULTS)[number];
export const GUEST_REFUSALS = ['full', 'closed', 'idle'] as const;
export type GuestRefusal = (typeof GUEST_REFUSALS)[number];
export const GUEST_ACCOUNT_STEPS = ['asked', 'turned', 'taken'] as const;
export type GuestAccountStep = (typeof GUEST_ACCOUNT_STEPS)[number];

export interface GuestMetrics {
  /** Guests in the world (set by the room). */
  readonly guests: Gauge;
  /** Accounts of guests in the database, as counted last. */
  readonly guestsKept: Gauge;
  readonly guestStarts: Counter<'result'>;
  /** Joins the door refused, and those who left for standing still (written by the room). */
  readonly guestRefused: Counter<'reason'>;
  /** asked = the link went out, turned = one of a player now, taken = the address has an account. */
  readonly guestAccounts: Counter<'step'>;
}

export function createGuestMetrics(registers: Registry[]): GuestMetrics {
  return {
    guests: new Gauge({ name: 'ronnage_guests', help: 'Guests in the zone (G1)', registers }),
    guestsKept: new Gauge({
      name: 'ronnage_guests_kept',
      help: 'Accounts of guests in the database (G1)',
      registers,
    }),
    guestStarts: new Counter({
      name: 'ronnage_guest_starts_total',
      help: 'Requests for a new guest by result: ok, closed, address, day, kept, invalid, error (G1)',
      labelNames: ['result'],
      registers,
    }),
    guestRefused: new Counter({
      name: 'ronnage_guest_refused_total',
      help: 'Guests sent out of the world by reason: full, closed, idle (G1)',
      labelNames: ['reason'],
      registers,
    }),
    guestAccounts: new Counter({
      name: 'ronnage_guest_accounts_total',
      help: 'Guests on the way to an account by step: asked, turned, taken (G1)',
      labelNames: ['step'],
      registers,
    }),
  };
}
