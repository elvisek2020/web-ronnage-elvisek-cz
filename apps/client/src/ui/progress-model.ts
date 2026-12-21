/**
 * Pure view models of the M4 progression HUD: XP bar fill and label, stats panel rows and the
 * level-change detection of other players. No DOM here (unit tested).
 */
import type { ProgressMessage, StatsMessage } from '@ronnage/protocol';
import type { MessageParams } from '../i18n/translator';
import { ATTRIBUTE_KEYS } from '../net/progress-messages';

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

/** A translated value: an i18n key with params, or a plain number. */
export type StatValue = { key: string; params: MessageParams } | number;

export interface StatsRow {
  labelKey: string;
  /** Short attribute label (`ui.stats.attr_short.*`), attributes only. */
  shortKey?: string;
  value: StatValue;
}

export interface StatsSection {
  /** Section heading (none for the level/SP block). */
  titleKey: string | null;
  rows: StatsRow[];
}

/**
 * Rows of the stats panel from the last `stats` and `progress` (either may still be missing;
 * the panel then shows what it has).
 */
export function statsPanelModel(
  stats: StatsMessage | null,
  progress: ProgressMessage | null,
): StatsSection[] {
  const level = progress?.level ?? stats?.level;
  const head: StatsRow[] = [];
  if (level !== undefined) head.push({ labelKey: 'ui.stats.level', value: level });
  if (progress) head.push({ labelKey: 'ui.stats.sp', value: progress.sp });
  const sections: StatsSection[] = [{ titleKey: null, rows: head }];
  if (!stats) return sections;

  sections.push({
    titleKey: 'ui.stats.section_attributes',
    rows: ATTRIBUTE_KEYS.map((key) => ({
      labelKey: `ui.stats.attr.${key}`,
      shortKey: `ui.stats.attr_short.${key}`,
      value: stats.attributes[key],
    })),
  });
  sections.push({
    titleKey: 'ui.stats.section_combat',
    rows: [
      { labelKey: 'ui.stats.max_hp', value: stats.maxHp },
      { labelKey: 'ui.stats.max_mp', value: stats.maxMp },
      { labelKey: 'ui.stats.patk', value: stats.patk },
      { labelKey: 'ui.stats.pdef', value: stats.pdef },
      { labelKey: 'ui.stats.matk', value: stats.matk },
      { labelKey: 'ui.stats.mdef', value: stats.mdef },
      {
        labelKey: 'ui.stats.atk_speed',
        value: { key: 'ui.stats.atk_speed_value', params: { value: stats.atkSpeed } },
      },
      {
        labelKey: 'ui.stats.crit',
        value: { key: 'ui.stats.crit_value', params: { value: stats.critChance } },
      },
      {
        labelKey: 'ui.stats.attack_range',
        value: { key: 'ui.stats.attack_range_value', params: { value: stats.attackRange } },
      },
    ],
  });
  return sections;
}

/**
 * True when a visible player's level went up between two snapshots. A player entering the area
 * of interest (no previous snapshot) is not a level-up.
 */
export function levelIncreased(previous: number | undefined, next: number): boolean {
  return previous !== undefined && previous > 0 && next > previous;
}
