import type { BaseAttributes } from '@ronnage/content-schema';
import type { DerivedStats } from '@ronnage/shared';
import { defineComponent } from '../../core';

/** Character level 1..balance.xp_curve.max_level (M4). Players only. Owned by `progression`. */
export interface Level {
  level: number;
}
export const Level = defineComponent<Level>('progression.level');

/**
 * Experience of a player (M4): `xp` = progress inside the current level (0 <= xp < xpToNext, 0 at
 * the cap), `sp` = skill points accumulated, spent by `spendSp` (R3). Owned by `progression`.
 */
export interface Experience {
  xp: number;
  sp: number;
}
export const Experience = defineComponent<Experience>('progression.experience');

/**
 * Character sheet (M4): class attributes and the derived stats at the current level, recomputed
 * on spawn and level-up. Read by the server for the `stats` message. Owned by `progression`.
 */
export interface StatSheet {
  attributes: BaseAttributes;
  stats: DerivedStats;
}
export const StatSheet = defineComponent<StatSheet>('progression.stat_sheet');
