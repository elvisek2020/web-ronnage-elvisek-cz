/**
 * M4.10 (docs/milestones/M4.10.md §8.5): the admin menu catalog baked into the build
 * (`__ADMIN_CATALOG__`, vite.config.ts). Tests never call `bakedAdminCatalog()` (the Vite define
 * does not exist under Vitest): pass a catalog explicitly (`TEST_ADMIN_CATALOG`).
 */
import type { AdminCatalog } from '@ronnage/content-schema';

/** The baked catalog, null outside a Vite build. */
export function bakedAdminCatalog(): AdminCatalog | null {
  return typeof __ADMIN_CATALOG__ === 'undefined' ? null : __ADMIN_CATALOG__;
}

/** Fixture for client unit tests. */
export const TEST_ADMIN_CATALOG: AdminCatalog = {
  invasions: [{ id: 'event.test_raid', nameKey: 'event.test_raid.name', zone: 'zone.test' }],
  chains: [{ id: 'event.test_chain', nameKey: 'event.test_chain.name', zone: 'zone.test' }],
  xpBoostMaxFactor: 3,
  // M4.12 (docs/milestones/M4.12.md §5).
  mutePresetsMinutes: [15, 60, 1440, 10080],
  banPresetsDays: [1, 3, 7, 30],
  // M4.12 round 2.
  maintenancePresetsMinutes: [5, 10, 30, 60],
  superSpeedFactor: 3,
};
