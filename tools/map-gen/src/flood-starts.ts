/**
 * Where a character can begin to walk (R2.4): the spawn point and the ends of the portals. Land nobody reaches from there is closed
 * (`blockPockets` of ./world and ./south). The generator reads no content, so the ends stand here; `flood-starts.test.ts`
 * holds them to `floodStartsOf` of the real zone.
 */
import { PLAYER_SPAWN, type Point } from './layout';
import { TIDE_ARRIVALS } from './tide-layout';
import { WATCH_ARRIVALS } from './watch-top';

/** `arrive` of `zone.portals` (content/zones/greenhollow.yaml), in its order. */
export const PORTAL_ARRIVALS: readonly Point[] = [...WATCH_ARRIVALS, ...TIDE_ARRIVALS];

export const FLOOD_STARTS: readonly Point[] = [PLAYER_SPAWN, ...PORTAL_ARRIVALS];
