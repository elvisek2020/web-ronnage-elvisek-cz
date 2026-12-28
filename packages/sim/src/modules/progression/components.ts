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
 * D1 („Srovnat krok“): on a player in step only. The body has the numbers of this level instead of the own one; `Level` never changes. Owned by `progression`.
 */
export interface Body {
  /** Character it is in step with; the level is that one's real level, also while he is away. */
  friend: string;
  level: number;
}
export const Body = defineComponent<Body>('progression.body');

/**
 * Character sheet (M4): class attributes and the derived stats at the current level, recomputed
 * on spawn and level-up. Read by the server for the `stats` message. Owned by `progression`.
 */
export interface StatSheet {
  attributes: BaseAttributes;
  stats: DerivedStats;
}
export const StatSheet = defineComponent<StatSheet>('progression.stat_sheet');
