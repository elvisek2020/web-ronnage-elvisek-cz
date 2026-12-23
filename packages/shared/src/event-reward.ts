/**
 * M4.16 (docs/milestones/M4.16.md §I): what an event pays to one character. Pure; the sim plans with it
 * and the economy test checks the same numbers. Without `by_level` it is the fixed reward of M5.1.
 */
import type { InvasionReward, InvasionRewardItem } from '@ronnage/content-schema';

export interface EventRewardWho {
  level: number;
  classId: string;
}
export interface EventRewardRules {
  /** `balance.progression.xp_to_next` (level 1 first; one entry less than the level cap). */
  xpToNext: readonly number[];
  /** Content items: whom an item is for. */
  items: Readonly<
    Record<string, { classes?: readonly string[] | null; req_level?: number } | undefined>
  >;
}
export interface EventRewardAmounts {
  xp: number;
  sp: number;
  currency: number;
  /** The items this character may draw, with their weights; empty = no item. */
  items: InvasionRewardItem[];
}

export function eventRewardFor(
  reward: InvasionReward,
  who: EventRewardWho,
  rules: EventRewardRules,
): EventRewardAmounts {
  const level = Math.max(1, Math.floor(who.level));
  const items = reward.items.filter((entry) => {
    const { min = 1, max = Number.POSITIVE_INFINITY } = entry.levels ?? {};
    if (level < min || level > max) return false;
    if (!reward.by_level) return true; // M5.1: the same list for everybody
    const item = Object.hasOwn(rules.items, entry.item) ? rules.items[entry.item] : undefined;
    return (
      item !== undefined &&
      (item.req_level ?? 0) <= level &&
      (!item.classes || item.classes.includes(who.classId))
    );
  });
  const scale = reward.by_level;
  if (!scale) return { xp: reward.xp, sp: reward.sp, currency: reward.currency, items };
  // At the cap there is no next level: no XP, SP as on the last one.
  const next = rules.xpToNext[level - 1];
  const xp = Math.max(
    scale.min_xp,
    Math.round((next ?? rules.xpToNext.at(-1) ?? 0) * scale.xp_share),
  );
  return {
    xp: next === undefined ? 0 : xp,
    sp: Math.round(xp * scale.sp_per_xp),
    currency: scale.gold[Math.min(level, scale.gold.length) - 1] ?? 0,
    items,
  };
}
