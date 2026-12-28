/**
 * PV1 „Ruce pryč.“ (ADR 0103, docs/modules/client-encounters.md): while the stag listens a new step is noise. The client lets go of a held key for the player before it
 * begins; from then on taking further keys off is quiet as well, only a **new** direction is a step. One for the page, `features/trials` says it, `SteerController` asks.
 */
export interface HandsOff {
  now: boolean;
}
export const handsOff: HandsOff = { now: false };
