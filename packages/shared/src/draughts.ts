/**
 * M4.18 (docs/milestones/M4.18.md §8.3, ADR 0072): which draught the bar entry `{type: 'draught'}` drinks. Pure; the
 * client picks with it, the server checks the ordinary `item_use` that follows.
 */
export interface DraughtItem {
  id: string;
  draught?: 'healing' | 'mana' | undefined;
  reqLevel: number;
  use: { amount: number } | null;
}

/**
 * The strongest draught of the kind the character may drink and carries (`count` > 0); without one the weakest of the
 * kind as `carried: false`, so the slot keeps a picture. Null = the content has none.
 */
export function bestDraught<T extends DraughtItem>(
  items: Iterable<T>,
  kind: 'healing' | 'mana',
  level: number,
  count: (itemId: string) => number,
): { item: T; carried: boolean } | null {
  let best: T | null = null;
  let weakest: T | null = null;
  const amount = (item: T) => item.use?.amount ?? 0;
  for (const item of items) {
    if (item.draught !== kind) continue;
    if (!weakest || amount(item) < amount(weakest)) weakest = item;
    if (item.reqLevel > level || count(item.id) <= 0) continue;
    if (!best || amount(item) > amount(best)) best = item;
  }
  if (best) return { item: best, carried: true };
  return weakest && { item: weakest, carried: false };
}

/** An entry of `defaultBar` (= `HotbarEntry` of @ronnage/protocol, which this package does not import). */
export type DefaultBarEntry =
  { type: 'skill'; id: string } | { type: 'draught'; id: 'healing' | 'mana' };

/** Slots of the default bar (0-based) that hold skills first, then the draughts. */
const DEFAULT_SKILL_SLOTS = 5;
const DEFAULT_DRAUGHT_SLOTS = { healing: 6, mana: 7 } as const;

/**
 * The bar of a character that never changed it (docs/milestones/M4.18.md §8.4): skills on 1–5, 6 empty, healing on 7, mana
 * on 8, 9 and 0 empty. More than five skills go on into the empty places; a bar too short for a draught leaves it out.
 */
export function defaultBar(skills: readonly string[], slots: number): (DefaultBarEntry | null)[] {
  const bar: (DefaultBarEntry | null)[] = Array.from({ length: slots }, () => null);
  for (const id of ['healing', 'mana'] as const) {
    if (DEFAULT_DRAUGHT_SLOTS[id] < slots) bar[DEFAULT_DRAUGHT_SLOTS[id]] = { type: 'draught', id };
  }
  const order = [...bar.keys()].sort(
    (a, b) => Number(a >= DEFAULT_SKILL_SLOTS) - Number(b >= DEFAULT_SKILL_SLOTS) || a - b,
  );
  const free = order.filter((slot) => bar[slot] === null);
  skills
    .slice(0, free.length)
    .forEach((id, index) => (bar[free[index] as number] = { type: 'skill', id }));
  return bar;
}
