/**
 * M4.10 (docs/milestones/M4.10.md §8.5, ADR 0037): what the in-game admin menu („Správa hry“)
 * needs from content, baked into the client build as `__ADMIN_CATALOG__`
 * (apps/client/vite.config.ts): the invasions of the optional `events` part (id + name key) and
 * the XP boost cap; since M4.12 also the mute, ban (and round 2 maintenance) presets of `moderation.gm`
 * (docs/milestones/M4.12.md §5). Every client gets it (the ids and names are not secret: the server re-checks the
 * role and the event on every command); players never see the panel. Pure, no I/O.
 */
import type { EventsContent } from './events';
import type { GmRules } from './moderation';

/** M4.15: super mode speed when `moderation.gm.super_speed_factor` is absent. */
export const DEFAULT_SUPER_SPEED_FACTOR = 3;

export interface AdminCatalog {
  /** Invasions in content order (`events.yaml` `invasions`); empty without an `events` part. */
  invasions: Array<{ id: string; nameKey: string; zone: string }>;
  /** R2.3: chains of events in content order; the same commands start and stop them. */
  chains: Array<{ id: string; nameKey: string; zone: string }>;
  /** `events.xp_boost.max_factor`; null without an `events` part (XP boost controls hidden). */
  xpBoostMaxFactor: number | null;
  /**
   * M4.12: `moderation.gm.mute_presets_minutes`; without them `[context_mute_minutes]`; empty
   * without a `moderation` part (the dialog then offers the custom field only).
   */
  mutePresetsMinutes: number[];
  /** M4.12: `moderation.gm.ban_presets_days`; empty when absent (custom days + „Natrvalo“ only). */
  banPresetsDays: number[];
  /**
   * M4.12 round 2: `moderation.gm.maintenance_presets_minutes`; empty when absent (the minutes
   * field only).
   */
  maintenancePresetsMinutes: number[];
  /** M4.15: `moderation.gm.super_speed_factor` (text of the „Super režim“ tab). */
  superSpeedFactor: number;
}

/** The parts of a content bundle `adminCatalogOf` reads. */
export interface AdminCatalogSource {
  events?: Pick<EventsContent, 'invasions' | 'chains' | 'xp_boost'> | undefined;
  /** M4.12: only `gm` is read. */
  moderation?: { gm: GmRules } | undefined;
}

/** Builds the catalog from a (validated) bundle. */
export function adminCatalogOf(bundle: AdminCatalogSource): AdminCatalog {
  const events = bundle.events;
  const gm = bundle.moderation?.gm;
  const entryOf = ({
    id,
    name_key: nameKey,
    zone,
  }: {
    id: string;
    name_key: string;
    zone: string;
  }) => ({
    id,
    nameKey,
    zone,
  });
  return {
    invasions: (events?.invasions ?? []).map(entryOf),
    chains: (events?.chains ?? []).map(entryOf),
    xpBoostMaxFactor: events?.xp_boost.max_factor ?? null,
    mutePresetsMinutes: [...(gm?.mute_presets_minutes ?? (gm ? [gm.context_mute_minutes] : []))],
    banPresetsDays: [...(gm?.ban_presets_days ?? [])],
    maintenancePresetsMinutes: [...(gm?.maintenance_presets_minutes ?? [])],
    superSpeedFactor: gm?.super_speed_factor ?? DEFAULT_SUPER_SPEED_FACTOR,
  };
}
