/**
 * M6 income and price model (ADR 0050, docs/milestones/M6.md §6.4–§6.6): what a character earns by
 * hunting and what the crafted sets cost, computed from the content in expected values, without a
 * simulation. Same method as tempo.test.ts. Pure (no I/O): the caller brings the bundle.
 *
 * The model is optimistic on purpose and only compares numbers with each other: one mob at a time,
 * every drop picked up and sold, no deaths, no walking. Quest rewards (M6.1) are shares of
 * `goldPerLevel`.
 */
import type { ClassId, ContentBundle, Item, Mob } from '@ronnage/content-schema';
import {
  derivePlayerStats,
  gearBonusOf,
  killReward,
  sellUnitPrice,
  type DerivedStats,
} from '@ronnage/shared';

export type EconomyContent = Pick<
  ContentBundle,
  'balance' | 'classes' | 'drop_tables' | 'items' | 'mobs' | 'sets' | 'shops' | 'skills' | 'zones'
>;

/** Gear tiers in the order a character meets them (item ids `item.<name>_*`). */
export const GEAR_TIERS = [
  { name: 'guild', level: 6, crafted: true },
  { name: 'glade', level: 8, crafted: false },
  { name: 'lakeside', level: 10, crafted: true },
  { name: 'ridge', level: 12, crafted: false },
  { name: 'highland', level: 14, crafted: true },
  { name: 'ashen', level: 16, crafted: false },
  { name: 'beacon', level: 18, crafted: true },
  { name: 'shoal', level: 21, crafted: true },
] as const;
export type GearTier = (typeof GEAR_TIERS)[number];

/** Mobs within this many levels of the character are its prey. */
const PREY_LEVELS = 1;
/** Seconds between two fights: looting, looking around, walking to the next mob. */
export const BETWEEN_FIGHTS_S = 10;

/**
 * Normal mobs a character of `level` hunts: spawned in some zone, within one level. Elites
 * (`ai.leash_reset`) need a group and would pull the average up.
 */
export function preyOf(content: EconomyContent, level: number): Mob[] {
  const spawned = new Set(
    Object.values(content.zones).flatMap((zone) => zone.spawns.map((spawn) => spawn.mob)),
  );
  return Object.values(content.mobs).filter(
    (mob) =>
      mob.rank === 'normal' &&
      !mob.ai.leash_reset &&
      spawned.has(mob.id) &&
      Math.abs(mob.level - level) <= PREY_LEVELS,
  );
}

/** Expected gold of one kill when everything is picked up and sold, by source. */
export interface KillValue {
  money: number;
  materials: number;
  potions: number;
  gear: number;
}

export function killValue(content: EconomyContent, mob: Mob): KillValue {
  const value: KillValue = { money: 0, materials: 0, potions: 0, gear: 0 };
  const table = mob.drop_table === undefined ? undefined : content.drop_tables[mob.drop_table];
  if (!table) return value;
  if (table.currency) {
    value.money = (table.currency.chance * (table.currency.min + table.currency.max)) / 2;
  }
  for (const group of table.groups) {
    const weights = group.items.reduce((sum, entry) => sum + entry.weight, 0);
    for (const entry of group.items) {
      const item = content.items[entry.item];
      if (!item) continue;
      const pieces = (group.chance * entry.weight * (entry.min + entry.max)) / (2 * weights);
      const gold = pieces * sellUnitPrice(item, content.balance.shop);
      if (item.type === 'material') value.materials += gold;
      else if (item.type === 'consumable') value.potions += gold;
      else value.gear += gold;
    }
  }
  return value;
}

const mean = (values: readonly number[]) =>
  values.reduce((sum, value) => sum + value, 0) / values.length;

/** Mean `killValue` of the prey of a level. */
export function meanKillValue(content: EconomyContent, level: number): KillValue {
  const values = preyOf(content, level).map((mob) => killValue(content, mob));
  return {
    money: mean(values.map((value) => value.money)),
    materials: mean(values.map((value) => value.materials)),
    potions: mean(values.map((value) => value.potions)),
    gear: mean(values.map((value) => value.gear)),
  };
}

const total = (value: KillValue) => value.money + value.materials + value.potions + value.gear;

/**
 * Gold a character earns on the way from `level` to `level + 1` by hunting alone (kills needed ×
 * mean value of a kill). The measure of all prices and of the quest rewards of M6.1.
 */
export function goldPerLevel(content: EconomyContent, level: number): number {
  const { xp_to_next: table, level_diff_xp: rules } = content.balance.progression;
  const needed = table[level - 1];
  const prey = preyOf(content, level);
  if (needed === undefined || prey.length === 0) return 0;
  const xp = mean(
    prey.map((mob) => killReward({ xp: mob.xp, sp: mob.sp }, level, mob.level, rules).xp),
  );
  return (needed / xp) * total(meanKillValue(content, level));
}

/** The pieces of a tier a class can wear (one per slot). */
export function tierSet(content: EconomyContent, tier: GearTier, classId: ClassId): Item[] {
  return Object.values(content.items).filter(
    (item) => item.id.startsWith(`item.${tier.name}_`) && wearable(item, classId),
  );
}

/** True for equipment the class may wear. */
export function wearable(item: Item, classId: ClassId): boolean {
  return item.slot !== undefined && (item.classes === undefined || item.classes.includes(classId));
}

/** What a character can buy to wear at `level`: per slot the best piece any shop sells. */
export function boughtSet(content: EconomyContent, classId: ClassId, level: number): Item[] {
  const best = new Map<string, Item>();
  for (const shop of Object.values(content.shops)) {
    for (const entry of shop.stock) {
      const item = content.items[entry.item];
      if (!item?.slot || !wearable(item, classId) || item.req_level > level) continue;
      const current = best.get(item.slot);
      if (!current || item.price > current.price) best.set(item.slot, item);
    }
  }
  return [...best.values()];
}

/** Stats of a class at a level with these pieces on. */
export function statsWith(
  content: EconomyContent,
  classId: ClassId,
  level: number,
  gear: readonly Item[],
): DerivedStats {
  const cls = content.classes[classId];
  if (!cls) throw new Error(`unknown class ${classId}`);
  const bonus = gearBonusOf(
    gear.map((item) => ({ slot: `equip:${item.slot ?? ''}`, itemId: item.id })),
    content.items,
    content.sets,
    undefined, // gear alone is compared, V3: a new set against the old one, both with the same buckles
  );
  return derivePlayerStats(cls, level, content.balance, bonus);
}

/** Expected damage of one blow (`resolveAttack` / `resolveSkillDamage` in expectation). */
function expectedHit(
  content: EconomyContent,
  attack: number,
  defence: number,
  critChance: number,
  missChance: number,
): number {
  const { defense_constant: k, crit_multiplier: crit, min_damage: min } = content.balance.combat;
  const base = (attack * k) / (k + defence);
  return Math.max(min, base * (1 + critChance * (crit - 1))) * (1 - missChance);
}

/**
 * Damage per second of a class: the auto-attack plus the first damage skill of its book. An instant
 * skill comes on top, a cast skill replaces the auto-attack.
 */
function damagePerSecond(
  content: EconomyContent,
  classId: ClassId,
  me: DerivedStats,
  mob: Mob,
): number {
  const { combat, skills: rules } = content.balance;
  const swing =
    expectedHit(content, me.patk, mob.stats.pdef, me.critChance, combat.miss_chance) * me.atkSpeed;
  for (const id of content.classes[classId]?.skills ?? []) {
    const skill = content.skills[id];
    const effect = skill?.effects.find((entry) => entry.kind === 'damage');
    if (!skill || effect?.kind !== 'damage') continue;
    const magic = effect.school === 'magic';
    const blow = expectedHit(
      content,
      effect.power + effect.scaling * (magic ? me.matk : me.patk),
      magic ? mob.stats.mdef : mob.stats.pdef,
      magic ? rules.magic_crit_chance : me.critChance,
      rules.miss_chance,
    );
    const every = Math.max(skill.cooldown_s, skill.cast_time_s, rules.gcd_s);
    return skill.cast_time_s > 0 ? blow / every : swing + blow / every;
  }
  return swing;
}

/**
 * Gold per hour of hunting mobs of about the own level in the best bought gear: fight, a short walk,
 * a seated rest until the lost HP are back. Healing skills and potions are left out.
 */
export function goldPerHour(content: EconomyContent, classId: ClassId, level: number): number {
  const { combat, regen } = content.balance;
  const me = statsWith(content, classId, level, boughtSet(content, classId, level));
  const prey = preyOf(content, level);
  const seconds = prey.map((mob) => {
    const fightS = mob.stats.hp / damagePerSecond(content, classId, me, mob);
    const mobDps =
      expectedHit(content, mob.stats.patk, me.pdef, combat.crit_chance, combat.miss_chance) *
      mob.stats.atk_speed;
    const standing =
      regen.player_hp_pct_per_s *
      Math.max(0, BETWEEN_FIGHTS_S - (regen.fight_over_s ?? regen.out_of_combat_s));
    const missing = Math.max(0, (fightS * mobDps) / me.maxHp - standing);
    return fightS + BETWEEN_FIGHTS_S + missing / (regen.player_hp_pct_per_s * regen.sit_factor);
  });
  return (3600 * total(meanKillValue(content, level))) / mean(seconds);
}
