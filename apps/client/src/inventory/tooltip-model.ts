/**
 * M5 (docs/milestones/M5.md §10.2, §10.3): what an item tooltip shows, as i18n keys with params
 * (the DOM layer translates). Pure.
 *
 * - Name in the rarity colour, rarity, type and paper-doll slot, quantity of a stack.
 * - Stat bonuses (`ItemStats` order), signed (`+8`, `−5` for a negative attack speed).
 * - Comparison (equipment in the bag only): per stat `item − equipped` (missing = 0), ▲ for a gain
 *   and ▼ for a loss (arrow AND colour, accessibility); unchanged stats are left out. Nothing in
 *   that slot: „V tomto místě nic nemáš.“ and every bonus as ▲.
 * - Requirements (level, classes) checked against the own class and level, unmet ones flagged
 *   (the server checks again).
 * - Actions offered for the place: equip (equipment in the bag), unequip (equipped), use
 *   (consumable with an effect), destroy (always, with a confirmation).
 */
import type { ItemCatalog, ItemCatalogEntry, ItemStats } from '@ronnage/content-schema';
import type { MessageParams } from '../i18n/translator';
import { rarityColor } from './loot-model';

/** Stat keys in display order (labels `ui.inventory.stat.<key>`). */
export const ITEM_STAT_KEYS = [
  'patk',
  'pdef',
  'matk',
  'mdef',
  'atk_speed_pct',
  'max_hp',
  'max_mp',
] as const satisfies readonly (keyof ItemStats)[];
export type ItemStatKey = (typeof ITEM_STAT_KEYS)[number];

export type ItemAction = 'equip' | 'unequip' | 'use' | 'destroy';

export interface TooltipText {
  i18nKey: string;
  params?: MessageParams;
}

export interface TooltipStat {
  stat: ItemStatKey;
  labelKey: string;
  value: TooltipText;
}

export interface TooltipCompareLine {
  stat: ItemStatKey;
  labelKey: string;
  direction: 'up' | 'down';
  value: TooltipText;
}

export interface TooltipComparison {
  /** Nothing is equipped in the item's slot. */
  nothing: boolean;
  lines: TooltipCompareLine[];
}

export interface TooltipRequirement extends TooltipText {
  met: boolean;
}

export interface TooltipView {
  itemId: string;
  /** `ITEM_ICONS` id (stand-in of the painted icon, M4.15). */
  icon: string;
  nameKey: string;
  descriptionKey: string | null;
  color: string;
  rarityKey: string;
  typeKey: string;
  /** `ui.inventory.slot.<slot>` for equipment, else null. */
  slotKey: string | null;
  /** Quantity line for stacks (> 1), else null. */
  qty: TooltipText | null;
  /** The item sits on the paper doll. */
  equipped: boolean;
  stats: TooltipStat[];
  comparison: TooltipComparison | null;
  requirements: TooltipRequirement[];
  /** Effect line of a consumable. */
  use: TooltipText | null;
  /** Every requirement is met (equipping may succeed). */
  usable: boolean;
  actions: ItemAction[];
}

export interface TooltipContext {
  catalog: ItemCatalog | null;
  /** Own class id (`class.warden`), null before it is known. */
  classId: string | null;
  /** Own level, null before the first `progress`. */
  level: number | null;
  /** Display name of a class id (translated). */
  className: (classId: string) => string;
}

export interface TooltipInput {
  item: ItemCatalogEntry;
  qty: number;
  /** The item is on the paper doll (else in the bag). */
  equipped: boolean;
  /** The item currently equipped in the same slot (comparison), null = nothing there. */
  current: ItemCatalogEntry | null;
}

/** `+8`, `−5` (U+2212 minus), `0`. */
export function signedNumber(value: number): string {
  if (value > 0) return `+${value}`;
  if (value < 0) return `\u2212${Math.abs(value)}`;
  return '0';
}

function statOf(stats: ItemStats | null, key: ItemStatKey): number {
  const value = stats?.[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function valueText(key: ItemStatKey, value: number): TooltipText {
  return {
    i18nKey: key === 'atk_speed_pct' ? 'ui.inventory.stat_value_pct' : 'ui.inventory.stat_value',
    params: { value: signedNumber(value) },
  };
}

/** Bonus lines of an item (non-zero stats only, display order). */
export function statLines(item: ItemCatalogEntry): TooltipStat[] {
  const lines: TooltipStat[] = [];
  for (const stat of ITEM_STAT_KEYS) {
    const value = statOf(item.stats, stat);
    if (value === 0) continue;
    lines.push({ stat, labelKey: `ui.inventory.stat.${stat}`, value: valueText(stat, value) });
  }
  return lines;
}

/** Comparison of `item` against `current` (same slot), see the file comment. */
export function compareItems(
  item: ItemCatalogEntry,
  current: ItemCatalogEntry | null,
): TooltipComparison {
  const lines: TooltipCompareLine[] = [];
  for (const stat of ITEM_STAT_KEYS) {
    const delta = statOf(item.stats, stat) - statOf(current?.stats ?? null, stat);
    if (delta === 0) continue;
    const direction = delta > 0 ? 'up' : 'down';
    const magnitude = Math.abs(delta);
    lines.push({
      stat,
      labelKey: `ui.inventory.stat.${stat}`,
      direction,
      value: {
        i18nKey: direction === 'up' ? 'ui.inventory.compare_up' : 'ui.inventory.compare_down',
        params: { value: stat === 'atk_speed_pct' ? `${magnitude} %` : String(magnitude) },
      },
    });
  }
  return { nothing: current === null, lines };
}

/** Level and class requirements against the own character. */
export function requirementsOf(
  item: ItemCatalogEntry,
  context: Pick<TooltipContext, 'classId' | 'level' | 'className'>,
): TooltipRequirement[] {
  const result: TooltipRequirement[] = [];
  if (item.reqLevel > 1) {
    result.push({
      i18nKey: 'ui.inventory.req_level',
      params: { level: item.reqLevel },
      met: context.level !== null && context.level >= item.reqLevel,
    });
  }
  if (item.classes && item.classes.length > 0) {
    result.push({
      i18nKey: 'ui.inventory.req_class',
      params: { classes: item.classes.map((id) => context.className(id)).join(', ') },
      met: context.classId !== null && item.classes.includes(context.classId),
    });
  }
  return result;
}

/** Actions offered for an item in a place. */
export function actionsOf(item: ItemCatalogEntry, equipped: boolean): ItemAction[] {
  const actions: ItemAction[] = [];
  if (equipped) actions.push('unequip');
  else if (item.slot !== null) actions.push('equip');
  if (!equipped && item.use !== null) actions.push('use');
  actions.push('destroy');
  return actions;
}

/** The default right-click action of a place (equip / unequip / use), null when there is none. */
export function primaryAction(item: ItemCatalogEntry, equipped: boolean): ItemAction | null {
  if (equipped) return 'unequip';
  if (item.slot !== null) return 'equip';
  if (item.use !== null) return 'use';
  return null;
}

export function tooltipOf(input: TooltipInput, context: TooltipContext): TooltipView {
  const { item, qty, equipped } = input;
  const requirements = requirementsOf(item, context);
  const use =
    item.use === null
      ? null
      : {
          i18nKey: item.use.kind === 'restore_hp' ? 'ui.inventory.use_hp' : 'ui.inventory.use_mp',
          params: { amount: item.use.amount },
        };
  return {
    itemId: item.id,
    icon: item.icon,
    nameKey: item.nameKey,
    descriptionKey: item.descriptionKey,
    color: rarityColor(context.catalog, item.rarity),
    rarityKey: `ui.inventory.rarity.${item.rarity}`,
    typeKey: `ui.inventory.type.${item.type}`,
    slotKey: item.slot === null ? null : `ui.inventory.slot.${item.slot}`,
    qty: qty > 1 ? { i18nKey: 'ui.inventory.qty', params: { qty } } : null,
    equipped,
    stats: statLines(item),
    comparison: !equipped && item.slot !== null ? compareItems(item, input.current) : null,
    requirements,
    use,
    usable: requirements.every((requirement) => requirement.met),
    actions: actionsOf(item, equipped),
  };
}
