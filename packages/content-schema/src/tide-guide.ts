/**
 * P1 (docs/milestones/T1.md §4.1): what the client needs of the tide, baked in as `__TIDE_GUIDE__` (apps/client/vite.config.ts): the parts
 * `zone.tide` and `balance.tide` as the content says them, so both sides read one shape. Where the water works comes with the scene
 * (`ZoneScene.tide`). Pure, type-only imports, no I/O (vite.config.ts imports it by path like guide.ts).
 */
import type { TideRules, ZoneTide } from './tide';

export interface TideGuide {
  rules: TideRules;
  /** `balance.movement`: walking (m/s) and how much faster running is, for the predicted step in the water. */
  movement: { walkMps: number; runFactor: number };
  /** By zone id; only the zones with a tide. */
  zones: Record<string, ZoneTide>;
}

/** Null for a content without a tide: the client then builds nothing of it. */
export function tideGuideOf(bundle: {
  zones?: Readonly<Record<string, { tide?: ZoneTide | undefined }>> | undefined;
  balance?:
    | {
        tide?: TideRules | undefined;
        movement: { player_speed_mps: number; run_factor: number };
      }
    | undefined;
}): TideGuide | null {
  const rules = bundle.balance?.tide;
  const zones = Object.fromEntries(
    Object.entries(bundle.zones ?? {}).flatMap(([id, { tide }]) => (tide ? [[id, tide]] : [])),
  );
  if (!bundle.balance || !rules || Object.keys(zones).length === 0) return null;
  const { player_speed_mps: walkMps, run_factor: runFactor } = bundle.balance.movement;
  return { rules, movement: { walkMps, runFactor }, zones };
}
