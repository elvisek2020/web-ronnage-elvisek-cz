import type { ContentBundle } from '@ronnage/content-schema';
import { inventoryRulesOf } from '../inventory';
import type { AccountsAdminRules } from './types';

const DAY_MS = 24 * 3600 * 1000;

export function accountsAdminRulesOf(
  content: Pick<ContentBundle, 'items' | 'balance' | 'guests'>,
  refreshTokenTtlS: number,
): AccountsAdminRules {
  const { bagSlots, chestPlaces } = inventoryRulesOf(content);
  return {
    refreshTokenTtlMs: refreshTokenTtlS * 1000,
    noviceKeepMs: content.guests ? content.guests.novice_keep_days * DAY_MS : null,
    places: { bag: bagSlots, chest: chestPlaces?.own ?? 0, shared: chestPlaces?.shared ?? 0 },
  };
}
