/**
 * R2.4 (docs/milestones/R2.md, part "R2.4"): what clothes that belong together add. Pure and one for all: `gearBonusOf` (simulation, shop,
 * tests, tools) sums it, the window „Postava“ and every place that shows an item word it from the same answer.
 */
import type { GearSet, ItemStats } from '@ronnage/content-schema';

/** One line of a set for one class. */
export interface GearSetLine {
  /** Counts from so many worn pieces on. */
  worn: number;
  stats: ItemStats;
  active: boolean;
}

/** A set as somebody of `classId` wears it. */
export interface WornGearSet {
  set: GearSet;
  classId: string;
  /** Pieces of the class that are worn, in the order of the content. */
  worn: readonly string[];
  /** All lines, also those that do not count yet. */
  lines: readonly GearSetLine[];
}

/** The set as `classId` sees it with these item ids on, null when the set has nothing for that class. */
export function gearSetFor(
  set: GearSet,
  classId: string,
  wornIds: readonly string[],
): WornGearSet | null {
  const pieces = Object.entries(set.pieces).find(([id]) => id === classId)?.[1];
  if (!pieces) return null;
  const worn = pieces.filter((id) => wornIds.includes(id));
  const lines = set.bonus.flatMap(({ worn: needed, stats, by_class }): GearSetLine[] => {
    const own = stats ?? Object.entries(by_class ?? {}).find(([id]) => id === classId)?.[1];
    return own ? [{ worn: needed, stats: own, active: worn.length >= needed }] : [];
  });
  return { set, classId, worn, lines };
}

/**
 * The sets somebody wears at least one piece of. Whose class it is, the pieces say: the one with the most of them on; as long as
 * only pieces of both classes are worn, it makes no difference (`GearSetSchema`).
 */
export function wornSetsOf(
  wornIds: readonly string[],
  sets: readonly GearSet[] | undefined,
): WornGearSet[] {
  return (sets ?? []).flatMap((set) => {
    const [best] = Object.keys(set.pieces)
      .flatMap((classId) => gearSetFor(set, classId, wornIds) ?? [])
      .sort((a, b) => b.worn.length - a.worn.length);
    return best && best.worn.length > 0 ? [best] : [];
  });
}

/** The lines that count with these item ids on; they add up. */
export const setBonusOf = (
  wornIds: readonly string[],
  sets: readonly GearSet[] | undefined,
): ItemStats[] =>
  wornSetsOf(wornIds, sets).flatMap(({ lines }) =>
    lines.filter(({ active }) => active).map(({ stats }) => stats),
  );
