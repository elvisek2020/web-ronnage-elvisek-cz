/** What the checks of events share: their input and the rules of a reward (M5.1 §5.3; R2.3 also for steps of chains). */
import type {
  Balance,
  EventsContent,
  InvasionReward,
  Item,
  Mob,
  QuestsContent,
  Zone,
  ZoneMap,
} from '@ronnage/content-schema';
import type { Loaded } from './loaded';

export interface EventsCheckInput {
  events: Loaded<EventsContent>;
  mobs: ReadonlyMap<string, Loaded<Mob>>;
  items: ReadonlyMap<string, Loaded<Item>>;
  zones: ReadonlyMap<string, Loaded<Zone>>;
  maps: ReadonlyMap<string, ZoneMap>;
  balance: Balance | undefined;
  /** R2.3: ids of quest objects, no object of a chain may share one; undefined without quests. */
  quests?: Pick<QuestsContent, 'objects'> | undefined;
  /** Ids of files that failed to load (references to them are not reported again). */
  invalidIds: ReadonlySet<string>;
}

/** The reward of an invasion or, R2.3, of a step of a chain; `path` leads to it. */
export function checkReward(
  reward: InvasionReward,
  path: (...rest: PropertyKey[]) => PropertyKey[],
  { items, balance, invalidIds }: Pick<EventsCheckInput, 'items' | 'balance' | 'invalidIds'>,
  at: (path: readonly PropertyKey[], message: string) => void,
): void {
  if (reward.item_chance > 0 && reward.items.length === 0) {
    at(path('items'), 'items must not be empty when item_chance > 0');
  }
  // M4.16: every level has its gold, and with a sure item every level and class has one to draw.
  const maxLevel = balance?.xp_curve.max_level;
  if (reward.by_level && maxLevel !== undefined && reward.by_level.gold.length !== maxLevel) {
    at(
      path('by_level', 'gold'),
      `needs ${maxLevel} numbers (one per level), has ${reward.by_level.gold.length}`,
    );
  }
  const draws = reward.item_chance > 0 && reward.items.length > 0;
  for (let level = 1; draws && level <= (maxLevel ?? 0); level++) {
    const free = reward.items.some(
      ({ levels }) => (levels?.min ?? 1) <= level && level <= (levels?.max ?? level),
    );
    if (free) continue;
    at(path('items'), `no item for level ${level}`);
    break;
  }
  reward.items.forEach((entry, r) => {
    const { levels } = entry;
    if (levels?.min !== undefined && levels.max !== undefined && levels.min > levels.max) {
      at(path('items', r, 'levels'), 'min must not be above max');
    }
    const item = items.get(entry.item)?.value;
    if (!item) {
      if (!invalidIds.has(entry.item)) {
        at(path('items', r, 'item'), `unknown items reference "${entry.item}"`);
      }
      return;
    }
    if (!item.stackable && entry.qty !== 1) {
      at(path('items', r, 'qty'), `"${item.id}" is not stackable: qty must be 1`);
    }
    const maxStack = balance?.inventory.max_stack;
    if (item.stackable && maxStack !== undefined && entry.qty > maxStack) {
      at(
        path('items', r, 'qty'),
        `qty ${entry.qty} exceeds balance inventory.max_stack (${maxStack})`,
      );
    }
  });
}
