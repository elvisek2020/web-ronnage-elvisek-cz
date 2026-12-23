import { describe, expect, it } from 'vitest';
import { adminCatalogOf, DEFAULT_SUPER_SPEED_FACTOR } from './admin-catalog';
import { GmRulesSchema } from './moderation';

/** M4.12 (docs/milestones/M4.12.md §5): mute and ban presets of `moderation.gm`. */
describe('adminCatalogOf presets', () => {
  it('copies the presets of moderation.gm', () => {
    const gm = GmRulesSchema.parse({
      context_mute_minutes: 15,
      mute_presets_minutes: [15, 60, 1440, 10080],
      ban_presets_days: [1, 3, 7, 30],
      maintenance_presets_minutes: [5, 10, 30, 60],
    });
    const catalog = adminCatalogOf({ moderation: { gm } });
    expect(catalog.mutePresetsMinutes).toEqual([15, 60, 1440, 10080]);
    expect(catalog.banPresetsDays).toEqual([1, 3, 7, 30]);
    expect(catalog.maintenancePresetsMinutes).toEqual([5, 10, 30, 60]);
    expect(catalog.invasions).toEqual([]);
    expect(catalog.xpBoostMaxFactor).toBeNull();
  });

  it('falls back to the quick mute, and to nothing without a moderation part', () => {
    const gm = GmRulesSchema.parse({ context_mute_minutes: 20 });
    expect(adminCatalogOf({ moderation: { gm } })).toMatchObject({
      mutePresetsMinutes: [20],
      banPresetsDays: [],
      maintenancePresetsMinutes: [],
      superSpeedFactor: DEFAULT_SUPER_SPEED_FACTOR,
    });
    expect(adminCatalogOf({})).toMatchObject({ mutePresetsMinutes: [], banPresetsDays: [] });
  });

  it('refuses presets out of bounds or out of order', () => {
    const base = { context_mute_minutes: 15 };
    for (const bad of [
      { mute_presets_minutes: [60, 15] },
      { mute_presets_minutes: [10081] },
      { mute_presets_minutes: [] },
      { ban_presets_days: [3651] },
      { ban_presets_days: [7, 7] },
      { ban_presets_days: [1, 2, 3, 4, 5, 6, 7] },
      { maintenance_presets_minutes: [1441] },
      { maintenance_presets_minutes: [10, 5] },
    ]) {
      expect(GmRulesSchema.safeParse({ ...base, ...bad }).success).toBe(false);
    }
  });
});
