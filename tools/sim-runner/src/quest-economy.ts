/**
 * M6.1 pace and reward model (docs/milestones/M6.1.md §12): what the quests of one content pack give a
 * character per level, computed from the content in expected values, without a simulation. Same
 * method as economy.ts, whose income per level it measures against. Pure (no I/O).
 */
import type {
  ClassId,
  Item,
  Mob,
  Quest,
  QuestObjective,
  QuestRewards,
} from '@ronnage/content-schema';
import { buyUnitPrice, killReward, rewardChoice, sellUnitPrice } from '@ronnage/shared';
import { GEAR_TIERS, wearable, type EconomyContent } from './economy';

/** A quest objective may ask for mobs up to this many levels above the quest. */
const PREY_ABOVE = 2;

/** Normal mobs (no elites) that spawn somewhere. */
function spawnedMobs(content: EconomyContent): Mob[] {
  const ids = new Set(
    Object.values(content.zones).flatMap((zone) => zone.spawns.map((spawn) => spawn.mob)),
  );
  return Object.values(content.mobs).filter(
    (mob) => ids.has(mob.id) && mob.rank === 'normal' && !mob.ai.leash_reset,
  );
}

/** Expected pieces of an item one kill drops. */
export function piecesPerKill(content: EconomyContent, mob: Mob, itemId: string): number {
  const table = mob.drop_table === undefined ? undefined : content.drop_tables[mob.drop_table];
  return (table?.groups ?? []).reduce((sum, group) => {
    const weights = group.items.reduce((total, entry) => total + entry.weight, 0);
    return group.items.reduce(
      (pieces, entry) =>
        entry.item === itemId
          ? pieces + (group.chance * entry.weight * (entry.min + entry.max)) / (2 * weights)
          : pieces,
      sum,
    );
  }, 0);
}

/** The kills an objective takes: the named mob, or the best source of the wanted goods. */
function killsOf(
  content: EconomyContent,
  objective: QuestObjective,
  level: number,
): { mob: Mob; count: number } | null {
  if (objective.kind === 'kill') {
    const mob = content.mobs[objective.mobs[0] ?? ''];
    return mob ? { mob, count: objective.count } : null;
  }
  if (objective.kind !== 'deliver') return null;
  const sources = spawnedMobs(content)
    .filter((mob) => mob.level <= level + PREY_ABOVE)
    .map((mob) => ({ mob, pieces: piecesPerKill(content, mob, objective.item) }))
    .sort((a, b) => b.pieces - a.pieces);
  const best = sources[0];
  if (!best || best.pieces === 0) return null;
  return { mob: best.mob, count: Math.ceil(objective.count / best.pieces) };
}

/** What one level of a character consists of. */
export interface LevelPace {
  questXp: number;
  killXp: number;
  /** Kills of quest objectives and kills in between, because nothing was open. */
  questKills: number;
  extraKills: number;
}

/**
 * One character plays `quests` in the order of their levels (story first) as soon as each opens, and
 * hunts the best ordinary mob of about its level while none is open. Index 0 = level 1.
 */
export function paceOf(
  content: EconomyContent,
  quests: readonly Quest[],
  classId: ClassId,
): LevelPace[] {
  const { xp_to_next: table, level_diff_xp: rules } = content.balance.progression;
  const maxLevel = content.balance.xp_curve.max_level;
  const pace = table.map(() => ({ questXp: 0, killXp: 0, questKills: 0, extraKills: 0 }));
  const prey = spawnedMobs(content);
  let level = 1;
  let xp = 0;
  const gain = (amount: number, source: 'questXp' | 'killXp'): void => {
    const now = pace[level - 1];
    if (!now) return;
    now[source] += amount;
    xp += amount;
    while (level < maxLevel && xp >= (table[level - 1] ?? Infinity)) {
      xp -= table[level - 1] ?? 0;
      level++;
    }
  };
  const kill = (mob: Mob, why: 'questKills' | 'extraKills'): void => {
    const now = pace[level - 1];
    if (!now) return;
    now[why]++;
    gain(killReward({ xp: mob.xp, sp: mob.sp }, level, mob.level, rules).xp, 'killXp');
  };
  const open = quests
    .filter((quest) => !quest.classes || quest.classes.includes(classId))
    .sort(
      (a, b) =>
        a.min_level - b.min_level ||
        (a.category === b.category ? 0 : a.category < b.category ? -1 : 1),
    );
  while (level < maxLevel) {
    const quest = open[0];
    if (quest && quest.min_level <= level) {
      open.shift();
      for (const objective of quest.stages.flatMap((stage) => stage.objectives)) {
        const task = killsOf(content, objective, quest.min_level);
        for (let i = 0; task && i < task.count; i++) kill(task.mob, 'questKills');
      }
      gain(quest.rewards.xp, 'questXp');
      continue;
    }
    const best = prey
      .filter((mob) => mob.level <= level && mob.level >= level - 1)
      .sort((a, b) => b.xp - a.xp)[0];
    if (!best) throw new Error(`nothing to hunt at level ${level}`);
    kill(best, 'extraKills');
  }
  return pace;
}

/** Sale value of the goods a quest takes. */
export function goodsValue(content: EconomyContent, objectives: readonly QuestObjective[]): number {
  return objectives.reduce((sum, objective) => {
    const item = objective.kind === 'deliver' ? content.items[objective.item] : undefined;
    return objective.kind === 'deliver' && item
      ? sum + objective.count * sellUnitPrice(item, content.balance.shop)
      : sum;
  }, 0);
}

/** Lowest price of an item in a shop, its base price when nobody sells it. */
function shopPrice(content: EconomyContent, item: Item): number {
  const prices = Object.values(content.shops)
    .filter((shop) => shop.stock.some((ware) => ware.item === item.id))
    .map((shop) => buyUnitPrice(item, shop));
  return prices.length > 0 ? Math.min(...prices) : item.price;
}

/** What the potions of a reward would cost in a shop; the candle of the old lamp (no `use`) is none. */
export function potionsValue(content: EconomyContent, rewards: QuestRewards): number {
  return (rewards.items ?? []).reduce((sum, { item: id, qty }) => {
    const item = content.items[id];
    return item?.use ? sum + qty * shopPrice(content, item) : sum;
  }, 0);
}

const STATS = ['patk', 'pdef', 'matk', 'mdef', 'max_hp', 'max_mp', 'atk_speed_pct'] as const;

/** `worse`: some value is lower. `better`: none is lower and some is higher. */
export function comparePieces(piece: Item, other: Item): 'worse' | 'equal' | 'better' {
  const difference = STATS.map((stat) => (piece.stats?.[stat] ?? 0) - (other.stats?.[stat] ?? 0));
  if (difference.some((value) => value < 0)) return 'worse';
  return difference.some((value) => value > 0) ? 'better' : 'equal';
}

/** Pieces of a shop-made tier a class can wear in a slot at a level. */
function craftedPieces(
  content: EconomyContent,
  slot: Item['slot'],
  classId: ClassId,
  level: number,
): Item[] {
  const crafted = GEAR_TIERS.filter((tier) => tier.crafted);
  return Object.values(content.items).filter(
    (item) =>
      item.slot === slot &&
      item.req_level <= level &&
      wearable(item, classId) &&
      crafted.some((tier) => item.id.startsWith(`item.${tier.name}_`)),
  );
}

/**
 * How the best offered piece compares with EVERY piece a shop sells for its slot at the level of the
 * quest: the class gets at least this much out of the choice.
 */
export function choiceQuality(
  content: EconomyContent,
  quest: Pick<Quest, 'min_level' | 'rewards'>,
  classId: ClassId,
): 'nothing' | 'worse' | 'equal' | 'better' {
  const pieces = rewardChoice(quest.rewards, classId, content.items);
  if (pieces.length === 0) return 'nothing';
  const verdicts = pieces.map((id) => {
    const piece = content.items[id]!;
    const rivals = craftedPieces(content, piece.slot, classId, quest.min_level).map((rival) =>
      comparePieces(piece, rival),
    );
    if (rivals.includes('worse')) return 'worse';
    return rivals.includes('equal') ? 'equal' : 'better';
  });
  return (['better', 'equal'] as const).find((verdict) => verdicts.includes(verdict)) ?? 'worse';
}
