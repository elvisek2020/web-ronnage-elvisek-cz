import type { StatsMessage } from '@ronnage/protocol';
import { serviceToken } from '@ronnage/shared';

/** The own numbers as the server said them last (`stats`), null = not yet; `answers` weighs a shield against a mark with them. */
export const OWN_STATS = serviceToken<{ now(): StatsMessage | null }>('combat.own_stats');
