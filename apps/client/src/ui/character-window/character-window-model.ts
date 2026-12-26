/**
 * M4.14 (docs/milestones/M4.14.md §6): the pure part of the character window – the rows of the
 * stats column, the ▲/▼ preview of an item that is not worn yet, why an item cannot be used, the
 * keyboard movement between slots and what a drop onto the figure does. No DOM, no numbers of the
 * game rules: the values are the server's `stats`, the deltas come from the item catalog.
 */
import type { ItemCatalogEntry } from '@ronnage/content-schema';
import type { EquipSlotName, ProgressMessage, StatsMessage } from '@ronnage/protocol';
import { bagIndexOf, type InventoryEntry } from '../../inventory/inventory-model';
import {
  gearSetSum,
  ITEM_STAT_KEYS,
  requirementsOf,
  type TooltipText,
  type WornGear,
} from '../../inventory/tooltip-model';
import type { MessageParams } from '../../i18n/translator';
import { ATTRIBUTE_KEYS } from '../../net/progress-messages';
import { xpBarModel } from '../progress-model';

/** Bag places per row (`.character-window__grid` in character-window.css). */
export const BAG_COLUMNS = 8;

/** Equipment places left of the figure, top to bottom. */
export const EQUIP_LEFT = [
  'head',
  'chest',
  'hands',
  'right_hand',
] as const satisfies readonly EquipSlotName[];
/**
 * Equipment places right of the figure, top to bottom. They stand on rows 2–4 of the left column
 * (`EQUIP_RIGHT_ROW`), so both hands share the last row.
 */
export const EQUIP_RIGHT = [
  'legs',
  'feet',
  'left_hand',
] as const satisfies readonly EquipSlotName[];
/** Row (0-based) of the first right place (`.cw-figure__slots--right` in character-window.css). */
const EQUIP_RIGHT_ROW = EQUIP_LEFT.length - EQUIP_RIGHT.length;

// --- stats column --------------------------------------------------------------------------------

/** A translated value: an i18n key with params, or a plain number. */
export type StatValue = { key: string; params: MessageParams } | number;

/** Combat values an item can change (key into `StatsPreview.deltas`). */
export type PreviewStat = 'maxHp' | 'maxMp' | 'patk' | 'pdef' | 'matk' | 'mdef' | 'atkSpeed';

export interface StatsRow {
  labelKey: string;
  value: StatValue;
  /** The combat value a worn item changes (preview); absent = items never change it. */
  stat?: PreviewStat;
  /** First row of a group (a small gap above): attack and defence; speed, crit and range. */
  group?: true;
}

export interface StatsColumnModel {
  /** The six attributes (empty before the first `stats`). */
  attributes: StatsRow[];
  /** The nine combat values (empty before the first `stats`). */
  combat: StatsRow[];
  /** Experience inside the level; null before the first `progress`. */
  xp: { fillPct: number; value: { key: string; params?: MessageParams } } | null;
  /** Skill points; null before the first `progress`. */
  sp: number | null;
}

/** The stats column from the last `stats` and `progress` (either may still be missing). */
export function statsColumnModel(
  stats: StatsMessage | null,
  progress: ProgressMessage | null,
): StatsColumnModel {
  const bar = progress ? xpBarModel(progress) : null;
  return {
    attributes: stats
      ? ATTRIBUTE_KEYS.map((key) => ({
          labelKey: `ui.stats.attr.${key}`,
          value: stats.attributes[key],
        }))
      : [],
    combat: stats
      ? [
          { labelKey: 'ui.stats.max_hp', value: stats.maxHp, stat: 'maxHp' },
          { labelKey: 'ui.stats.max_mp', value: stats.maxMp, stat: 'maxMp' },
          { labelKey: 'ui.stats.patk', value: stats.patk, stat: 'patk', group: true },
          { labelKey: 'ui.stats.pdef', value: stats.pdef, stat: 'pdef' },
          { labelKey: 'ui.stats.matk', value: stats.matk, stat: 'matk' },
          { labelKey: 'ui.stats.mdef', value: stats.mdef, stat: 'mdef' },
          {
            labelKey: 'ui.stats.atk_speed',
            value: {
              key: 'ui.character_window.atk_speed_value',
              // Two decimals, like the preview of an item.
              params: { value: Math.round(stats.atkSpeed * 100) / 100 },
            },
            stat: 'atkSpeed',
            group: true,
          },
          {
            labelKey: 'ui.character_window.crit',
            value: { key: 'ui.stats.crit_value', params: { value: stats.critChance } },
          },
          {
            labelKey: 'ui.stats.attack_range',
            value: { key: 'ui.stats.attack_range_value', params: { value: stats.attackRange } },
          },
        ]
      : [],
    xp: bar
      ? {
          fillPct: bar.fillPct,
          value: bar.atCap
            ? { key: 'ui.character_window.xp_max' }
            : {
                key: 'ui.character_window.xp_value',
                // Floored like the XP bar: 99.6 % never reads as 100 %.
                params: { pct: Math.floor(bar.fillPct) / 100 },
              },
        }
      : null,
    sp: progress?.sp ?? null,
  };
}

// --- preview of an item that is not worn -----------------------------------------------------------

/** Changes beside the stats when an item were put on (absent = unchanged). Never new totals. */
export type StatDeltas = Partial<Record<PreviewStat, number>>;

const ITEM_STAT_TO_PREVIEW = {
  max_hp: 'maxHp',
  max_mp: 'maxMp',
  patk: 'patk',
  pdef: 'pdef',
  matk: 'matk',
  mdef: 'mdef',
} as const;

const round2 = (value: number) => Math.round(value * 100) / 100;

/**
 * What putting `item` on instead of `current` changes. Flat bonuses are the plain differences, as in the
 * tooltip comparison. Attack speed is a percentage summed over the worn items and
 * multiplied into the base (`derivePlayerStats`), so its delta is the shown speed scaled by the
 * factors with and without the swap; active effects multiply both alike. R2.4: `gear` = the sets and the ids worn now, so a
 * piece that starts or ends the bonus of a set says that, too.
 */
export function previewDeltas(
  item: ItemCatalogEntry,
  current: ItemCatalogEntry | null,
  worn: readonly ItemCatalogEntry[],
  atkSpeed: number | null,
  gear: WornGear = { sets: [], worn: [] },
): StatDeltas {
  const deltas: StatDeltas = {};
  const swap = { item, current };
  const bySets = (stat: (typeof ITEM_STAT_KEYS)[number]) =>
    gearSetSum(stat, gear, swap) - gearSetSum(stat, gear);
  for (const stat of ITEM_STAT_KEYS) {
    if (stat === 'atk_speed_pct') continue;
    const delta = (item.stats?.[stat] ?? 0) - (current?.stats?.[stat] ?? 0) + bySets(stat);
    if (delta !== 0) deltas[ITEM_STAT_TO_PREVIEW[stat]] = delta;
  }
  const before =
    worn.reduce((sum, entry) => sum + (entry.stats?.atk_speed_pct ?? 0), 0) +
    gearSetSum('atk_speed_pct', gear);
  const after =
    before +
    (item.stats?.atk_speed_pct ?? 0) -
    (current?.stats?.atk_speed_pct ?? 0) +
    bySets('atk_speed_pct');
  if (atkSpeed !== null && after !== before && 1 + before / 100 > 0) {
    const factor = Math.max(0, 1 + after / 100) / (1 + before / 100);
    const delta = round2(atkSpeed * (factor - 1));
    if (delta !== 0) deltas.atkSpeed = delta;
  }
  return deltas;
}

// --- requirements ----------------------------------------------------------------------------------

export interface ItemViewer {
  classId: string | null;
  level: number | null;
}

/**
 * Why the own character cannot put on or use an item: the server's own refusal text, class before
 * level like the server checks them; null = nothing known speaks against it (also for materials).
 */
export function unusableReason(item: ItemCatalogEntry, viewer: ItemViewer): TooltipText | null {
  if (item.slot === null && item.use === null) return null;
  const unmet = requirementsOf(item, { ...viewer, className: (id) => id }).filter((r) => !r.met);
  if (unmet.some((r) => r.i18nKey === 'ui.inventory.req_class')) {
    return { i18nKey: 'error.inventory.wrong_class' };
  }
  return unmet.length > 0
    ? { i18nKey: 'error.inventory.level_too_low', params: { level: item.reqLevel } }
    : null;
}

/** The reason in the few words of the action row; the class refusal has no shorter form. */
export function shortReason(
  item: ItemCatalogEntry,
  reason: TooltipText | null,
): TooltipText | null {
  return reason?.i18nKey === 'error.inventory.level_too_low'
    ? { i18nKey: 'ui.inventory.req_level', params: { level: item.reqLevel } }
    : reason && { i18nKey: 'ui.character_window.wrong_class' };
}

// --- room for the own character --------------------------------------------------------------------

/** Free space (client px) kept between the own character's middle and the window. */
const SHIFT_CLEAR_PX = 100;
/** The figure and its ring reach about this share of the screen height below the middle. */
const SHIFT_FEET = 0.055;
/** A bigger move (share of the screen width) would push the character to the edge: then none. */
const SHIFT_MAX = 0.1;
/** Above the window the character's middle stays this far (share of the height) from the top. */
const SHIFT_TOP = 0.2;

/** How far (client px) the picture moves to the left and up. */
export interface ViewShift {
  readonly x: number;
  readonly y: number;
}

const NO_SHIFT: ViewShift = { x: 0, y: 0 };

/**
 * Where the picture goes while the window is open, so that the own character in the middle of the
 * screen stays in sight: to the left, beside the window, where that is a small step; else up into the
 * free band above it (1280 × 720, 1024 × 768). None when the window leaves the middle free, is
 * closed, or leaves no room above either (a big UI scale on a small screen).
 */
export function viewShiftFor(
  windowRect: { left: number; top: number } | null,
  width: number,
  height: number,
): ViewShift {
  const feet = height * SHIFT_FEET;
  if (!windowRect || windowRect.top > height / 2 + feet) return NO_SHIFT;
  const x = width / 2 - (windowRect.left - SHIFT_CLEAR_PX);
  if (x <= 0) return NO_SHIFT;
  if (x <= width * SHIFT_MAX) return { x: Math.round(x), y: 0 };
  const middle = windowRect.top - feet;
  return middle >= height * SHIFT_TOP ? { x: 0, y: Math.round(height / 2 - middle) } : NO_SHIFT;
}

// --- drop onto the figure ----------------------------------------------------------------------------

export type FigureDrop =
  /** Dropping puts the item on (`slot` lights up). */
  | { kind: 'equip'; slot: EquipSlotName; instanceId: string }
  /** The character cannot wear it: the text is shown, nothing is sent. */
  | { kind: 'refused'; slot: EquipSlotName; reason: TooltipText };

/**
 * What dropping a dragged item anywhere on the figure column does: a bag item with a place on the
 * body goes to that place; everything else (consumables, materials, worn items) is no drop.
 */
export function figureDrop(
  from: InventoryEntry,
  item: ItemCatalogEntry | undefined,
  viewer: ItemViewer,
): FigureDrop | null {
  if (!item || item.slot === null || bagIndexOf(from.slot) === null) return null;
  const reason = unusableReason(item, viewer);
  return reason
    ? { kind: 'refused', slot: item.slot, reason }
    : { kind: 'equip', slot: item.slot, instanceId: from.instanceId };
}

// --- keyboard ----------------------------------------------------------------------------------------

/** Keys a focused control inside the window keeps for itself; every other key drives the world. */
const WINDOW_KEYS: ReadonlySet<string> = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
  'Tab',
  'Enter',
  ' ',
  'Delete',
]);

export function isWindowKey(key: string): boolean {
  return WINDOW_KEYS.has(key);
}

/** Next index in a grid of `count` places, `columns` per row (no wrapping); null = not a move key. */
export function gridMove(
  key: string,
  index: number,
  count: number,
  columns: number,
): number | null {
  if (count <= 0) return null;
  const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns }[key];
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  if (step === undefined) return null;
  const next = index + step;
  return next < 0 || next >= count ? index : next;
}

/** Next equipment place: up/down in its column, left/right to the place on the same row. */
export function equipMove(key: string, slot: EquipSlotName): EquipSlotName | null {
  const left: readonly EquipSlotName[] = EQUIP_LEFT;
  const right: readonly EquipSlotName[] = EQUIP_RIGHT;
  const inLeft = left.includes(slot);
  const column = inLeft ? left : right;
  const index = column.indexOf(slot);
  switch (key) {
    case 'ArrowUp':
      return column[index - 1] ?? slot;
    case 'ArrowDown':
      return column[index + 1] ?? slot;
    case 'ArrowLeft':
      return inLeft ? slot : (left[index + EQUIP_RIGHT_ROW] ?? slot);
    case 'ArrowRight':
      return inLeft ? (right[Math.max(0, index - EQUIP_RIGHT_ROW)] ?? slot) : slot;
    case 'Home':
      return left[0] ?? slot;
    case 'End':
      return right[right.length - 1] ?? slot;
    default:
      return null;
  }
}
