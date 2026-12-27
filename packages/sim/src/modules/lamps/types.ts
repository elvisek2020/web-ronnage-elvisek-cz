export const LAMPS_MODULE_ID = 'lamps';

/** What `quest_use` hears about a lamp (the names of `EventObjectAnswer`). */
export type LampAnswer =
  { readonly point: number; readonly useMs: number } | 'not_needed' | 'too_far';

/** One group of `zone.lamps` as everybody in the zone sees it. */
export interface LampsView {
  id: string;
  /** Lamps that burn, by point, and for how long yet. */
  lit: { point: number; leftMs: number }[];
}
