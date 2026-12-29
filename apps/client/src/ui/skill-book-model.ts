/**
 * M7 (docs/milestones/M7.md §9.5): the skill book (key K) view model: the built-in actions
 * (attack, sit) and the class skills from the catalog in skill book order, each with its level
 * requirement, whether it is learned and on which bar slots it sits. Pure, tested in node.
 *
 * M4.9 (docs/milestones/M4.9.md §5.6): the wide card layout. `skillCardText` gives a card's
 * compact texts (one meta line, the description clamped by CSS, the slots note) and the full
 * tooltip (name, level, numbers, description, effects, slots).
 *
 * M4.18 (docs/milestones/M4.18.md §8.2–§8.3): attack and sit are descriptions only (their buttons stand beside the
 * bar), and two rows put „the best draught“ on it.
 */
import type { SkillCatalog, SkillCatalogEntry, SkillIcon } from '@ronnage/content-schema';
import {
  HOTBAR_DRAUGHT_KINDS,
  type HotbarAction,
  type HotbarDraughtKind,
  type HotbarEntry,
} from '@ronnage/protocol';
import { keyOfPlace, pageOfPlace } from '../skills/bar-pages';
import { buttonOf, classSkillIds, type DeeperOf, type FormOf } from '../skills/catalog';
import { ruleLines, ruleSentence, type RuleWords } from '../skills/rule-text';
import type { OwnNumbers } from '../skills/skill-results';
import { skillStatsLines, skillTooltipLines, type SkillTextTranslate } from '../skills/skill-text';
import type { AttackStyle } from './action-bar';
import { draughtItemId, type ItemBarContext } from './hotbar-item-slot';
import type { IconName } from './icons';

export interface SkillBookActionRow {
  id: HotbarAction;
  labelKey: string;
  icon: IconName;
  /** M4.18: where it is used from (`ui.basics.book_*`), with its key; it is not for the bar. */
  hintKey: string;
  /** Display text of the bound key, `none` = unbound (the `select` of the text). */
  key: string;
}

/** M4.18: „the best draught of this kind“, an entry for the bar. */
export interface SkillBookDraughtRow {
  kind: HotbarDraughtKind;
  labelKey: string;
  /** The one it would drink now, else the weakest (picture only); null without an item catalog. */
  itemId: string | null;
  /** 1-based bar slots holding this entry. */
  slots: number[];
}

export interface SkillBookSkillRow {
  /** The place: what goes on the bar. */
  skillId: string;
  /** R3: what its button is now, numbers and all; its level is the one of the place. */
  entry: SkillCatalogEntry;
  nameKey: string;
  icon: SkillIcon;
  levelRequired: number;
  /** P6: what its button can do on top with the own answer, null = nothing. */
  rule: RuleWords | null;
  /** Not learned yet: dimmed, "Dostupné od úrovně N". */
  locked: boolean;
  /** 1-based bar slots holding this skill. */
  slots: number[];
}

export interface SkillBookModel {
  actions: SkillBookActionRow[];
  skills: SkillBookSkillRow[];
  draughts: SkillBookDraughtRow[];
}

export interface SkillBookState {
  catalog: SkillCatalog | null;
  classId: string | undefined;
  attackStyle: AttackStyle;
  /** Ids from `skills` (null before it arrives: learned = `levelRequired <= level`). */
  known: readonly string[] | null;
  level: number;
  hotbar: readonly (HotbarEntry | null)[];
  /** R3: what a button is with the own answer. */
  formOf?: FormOf;
  /** P6: the rule behind a changed button. */
  deeperOf?: DeeperOf;
  /** M4.18: display texts of the keys of attack and sit, null = unbound. */
  keys?: Readonly<Record<HotbarAction, string | null>>;
  /** M4.18: bag and item catalog for the pictures of the draughts. */
  items?: ItemBarContext | null;
  /** The numbers of the own character, for what a skill does in its hands. */
  own?: OwnNumbers | null;
}

function slotsOf(hotbar: readonly (HotbarEntry | null)[], type: string, id: string): number[] {
  const slots: number[] = [];
  hotbar.forEach((entry, i) => {
    if (entry?.type === type && entry.id === id) slots.push(i + 1);
  });
  return slots;
}

export function skillBookModel(state: SkillBookState): SkillBookModel {
  const keyOf = (id: HotbarAction) => state.keys?.[id] ?? 'none';
  const actions: SkillBookActionRow[] = [
    {
      id: 'attack',
      labelKey: 'ui.basics.attack',
      icon: state.attackStyle === 'cast' ? 'staff' : 'sword',
      hintKey: 'ui.basics.book_attack',
      key: keyOf('attack'),
    },
    {
      id: 'sit',
      labelKey: 'ui.action_bar.slot_sit',
      icon: 'sit',
      hintKey: 'ui.basics.book_sit',
      key: keyOf('sit'),
    },
  ];
  const skills: SkillBookSkillRow[] = [];
  for (const skillId of classSkillIds(state.catalog, state.classId)) {
    const entry = buttonOf(state.catalog, skillId, state.formOf);
    if (!entry) continue;
    const learned =
      state.known === null ? entry.levelRequired <= state.level : state.known.includes(skillId);
    skills.push({
      skillId,
      entry,
      nameKey: entry.nameKey,
      icon: entry.icon,
      levelRequired: entry.levelRequired,
      rule: (entry.id !== skillId && state.deeperOf?.(entry.id)) || null,
      locked: !learned,
      slots: slotsOf(state.hotbar, 'skill', skillId),
    });
  }
  const draughts = HOTBAR_DRAUGHT_KINDS.map((kind) => ({
    kind,
    labelKey: `ui.draught.${kind}`,
    itemId: draughtItemId(kind, state.items, state.level),
    slots: slotsOf(state.hotbar, 'draught', kind),
  }));
  return { actions, skills, draughts };
}

/** First empty bar slot (0-based) for "Na lištu", null when the bar is full. */
export function firstEmptySlot(hotbar: readonly (HotbarEntry | null)[]): number | null {
  const index = hotbar.findIndex((entry) => entry === null);
  return index < 0 ? null : index;
}

/** Compact texts of a skill card (M4.9) and its full tooltip. */
export interface SkillCardText {
  /** Meta parts joined by ` · `: level (or "Dostupné od úrovně N" when locked), MP, cooldown,
   *  cast time or instant, range, target. */
  meta: string[];
  /** The description (the card clamps it to two lines). */
  desc: string;
  /** P6: name and sentence of the rule behind the button, null = none. */
  rule: string | null;
  /** "Na liště: 3, 7", null when the skill is on no slot. */
  slots: string | null;
  /** Full tooltip: name, what it does in the own hands, level, numbers, description, effect lines, slots (new lines). */
  tooltip: string;
}

/** The slots note of a book entry ("Na liště: 1, 4 na druhé stránce"), null when it is on no slot. */
export function slotsText(slots: readonly number[], t: SkillTextTranslate): string | null {
  if (slots.length === 0) return null;
  const places = slots.map((slot) => {
    const place = keyOfPlace(slot - 1) + 1;
    return pageOfPlace(slot - 1) > 0 ? t('ui.skillbar.book_place', { place }) : String(place);
  });
  return t('ui.skills.on_slots', { slots: places.join(', ') });
}

export function skillCardText(
  entry: SkillCatalogEntry,
  row: Pick<SkillBookSkillRow, 'locked' | 'levelRequired' | 'slots'> &
    Partial<Pick<SkillBookSkillRow, 'rule'>>,
  t: SkillTextTranslate,
  results: readonly string[] = [],
): SkillCardText {
  const level = row.locked
    ? t('ui.skills.locked', { level: row.levelRequired })
    : t('ui.skills.level_required', { level: row.levelRequired });
  const slots = slotsText(row.slots, t);
  const [name = '', , ...details] = skillTooltipLines(entry, t);
  const tooltip = [name, ...results, level, ...details, ...ruleLines(row.rule, t)];
  if (slots) tooltip.push(slots);
  return {
    meta: [level, ...skillStatsLines(entry, t)],
    desc: t(entry.descKey),
    rule: row.rule ? ruleSentence(row.rule, t) : null,
    slots,
    tooltip: tooltip.join('\n'),
  };
}
