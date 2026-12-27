/** P2 to P4 (docs/milestones/T2.md §4): small rules both sides read the same way: which house a crab has, how many fight, who stands where. Pure. */
import type { LampThanks, MobFighters, MobRoof, NpcPlacement } from '@ronnage/content-schema';

/** The roof of one creature: the same on every screen, another one for the next that comes. */
export function roofOf(roofs: readonly MobRoof[] | undefined, entityId: number): MobRoof | null {
  return roofs?.[entityId % roofs.length] ?? null;
}

/** Share a further fighter of `level` adds (`mob.fighters.by_level`): between two levels the lower one, below the lowest nothing. */
export function fighterShareOf({ by_level }: Pick<MobFighters, 'by_level'>, level: number): number {
  const known = Object.keys(by_level)
    .map(Number)
    .filter((one) => one <= level);
  return known.length === 0 ? 0 : (by_level[String(Math.max(...known))] as number);
}

/**
 * What a blow is divided by while characters of these levels fight the creature: the strongest is free, everybody else adds his share, at most
 * `max` count (the strongest ones). 1 for one, for nobody and for a creature without `fighters`.
 */
export function fightersFactorOf(
  fighters: Pick<MobFighters, 'by_level' | 'max'> | undefined,
  levels: readonly number[],
): number {
  if (!fighters) return 1;
  const [, ...others] = [...levels].sort((a, b) => b - a).slice(0, fighters.max);
  return others.reduce((sum, level) => sum + fighterShareOf(fighters, level), 1);
}

/** Whether a row of `zone.npcs` stands there for somebody with these finished quests (`NpcPlacement.when`). */
export function isPlacedFor(
  { when }: Pick<NpcPlacement, 'when'>,
  isDone: (questId: string) => boolean,
): boolean {
  if (when?.quest_done !== undefined) return isDone(when.quest_done);
  return when?.quest_open === undefined || !isDone(when.quest_open);
}

/** What a helper of `level` gets for the lamps (`zone.lamps[].thanks`); `xpToNext` = `balance.progression.xp_to_next`. At the cap no XP, SP as on the last level. */
export function lampThanksFor(
  { min_xp, sp_per_xp, xp_share }: Pick<LampThanks, 'min_xp' | 'sp_per_xp' | 'xp_share'>,
  level: number,
  xpToNext: readonly number[],
): { xp: number; sp: number } {
  const next = xpToNext[level - 1];
  const xp = Math.max(min_xp, Math.round((next ?? xpToNext.at(-1) ?? 0) * xp_share));
  return { xp: next === undefined ? 0 : xp, sp: Math.round(xp * sp_per_xp) };
}
