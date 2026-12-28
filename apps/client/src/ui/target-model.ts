/**
 * M4.5 (docs/milestones/M4.5.md §7.8): what the target frame says about the selected entity
 * beyond name, level and HP: the difficulty band (`conBand`, mobs only), the aggression marker and
 * the target of the target (mobs only, from `MobState.targetId`). Pure, tested in node.
 */
import type { ConBand, ConBandRules } from '@ronnage/content-schema';
import { conBand } from '@ronnage/shared';
import { conLevel } from '../party/own-body';

/** Who the selected mob attacks. */
export type TargetOf = { kind: 'self' } | { kind: 'named'; name: string } | { kind: 'unknown' };

/** The entities the client can see (AOI), for naming the target of the target. */
export interface TargetLookup {
  selfId: number | null;
  /** Display name of a visible player, undefined when not visible. */
  playerName(id: number): string | undefined;
  /** i18n name key of a visible mob, undefined when not visible. */
  mobNameKey(id: number): string | undefined;
}

/**
 * Target of a mob's target: null when it attacks nobody (`targetId` 0), `self` for the own
 * character, the name of a visible player or mob, else `unknown` (outside the area of interest).
 */
export function resolveTargetOf(
  targetId: number,
  lookup: TargetLookup,
  t: (key: string) => string,
): TargetOf | null {
  if (!Number.isInteger(targetId) || targetId <= 0) return null;
  if (targetId === lookup.selfId) return { kind: 'self' };
  const player = lookup.playerName(targetId);
  if (player !== undefined) return { kind: 'named', name: player };
  const mobKey = lookup.mobNameKey(targetId);
  if (mobKey !== undefined) return { kind: 'named', name: t(mobKey) };
  return { kind: 'unknown' };
}

/** Difficulty band of a mob for the viewer; `even` (neutral) without bands (no world guide). */
export function mobConBand(
  viewerLevel: number,
  mobLevel: number,
  bands: ConBandRules | null | undefined,
): ConBand {
  return bands ? conBand(conLevel(viewerLevel), mobLevel, bands) : 'even';
}

/** The line under the target frame's HP bar (i18n key + params), null when hidden. */
export function targetOfLine(
  targetOf: TargetOf | null,
): { key: string; params?: Record<string, string> } | null {
  if (!targetOf) return null;
  switch (targetOf.kind) {
    case 'self':
      return { key: 'ui.target.of_target_self' };
    case 'named':
      return { key: 'ui.target.of_target', params: { name: targetOf.name } };
    case 'unknown':
      return { key: 'ui.target.of_target_unknown' };
  }
}
