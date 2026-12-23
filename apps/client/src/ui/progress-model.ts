/**
 * Pure view models of the M4 progression HUD: XP bar fill and label and the
 * level-change detection of other players. No DOM here (unit tested).
 */
import type { ProgressMessage } from '@ronnage/protocol';
import type { MessageParams } from '../i18n/translator';

export interface XpBarModel {
  /** Fill of the bar, 0..100 (100 at the level cap). */
  fillPct: number;
  /** i18n key and params of the label. */
  labelKey: string;
  labelParams?: MessageParams;
  atCap: boolean;
}

/** XP bar of a `progress` message: `xp / xpToNext`, full with the cap text when `xpToNext` is 0. */
export function xpBarModel(progress: ProgressMessage): XpBarModel {
  if (!(progress.xpToNext > 0)) {
    return { fillPct: 100, labelKey: 'ui.progress.xp_max_level', atCap: true };
  }
  const ratio = Math.min(Math.max(progress.xp / progress.xpToNext, 0), 1);
  return {
    fillPct: ratio * 100,
    labelKey: 'ui.progress.xp_bar',
    // Floor so 99.6 % never shows as 100 % before the level-up.
    labelParams: { xp: progress.xp, max: progress.xpToNext, pct: Math.floor(ratio * 100) / 100 },
    atCap: false,
  };
}

/**
 * True when a visible player's level went up between two snapshots. A player entering the area
 * of interest (no previous snapshot) is not a level-up.
 */
export function levelIncreased(previous: number | undefined, next: number): boolean {
  return previous !== undefined && previous > 0 && next > previous;
}
