/**
 * M7 (docs/milestones/M7.md §9.5): the skill book (key K) view model: the built-in actions
 * (attack, sit) and the class skills from the catalog in skill book order, each with its level
 * requirement, whether it is learned and on which bar slots it sits. Pure, tested in node.
 */
import type { SkillCatalog, SkillIcon } from '@ronnage/content-schema';
import type { HotbarAction, HotbarEntry } from '@ronnage/protocol';
import { classSkillIds, skillOf } from '../skills/catalog';
import type { AttackStyle } from './action-bar';
import type { IconName } from './icons';

export interface SkillBookActionRow {
  id: HotbarAction;
  labelKey: string;
  icon: IconName;
  /** 1-based bar slots holding this action. */
  slots: number[];
}

export interface SkillBookSkillRow {
  skillId: string;
  nameKey: string;
  icon: SkillIcon;
  levelRequired: number;
  /** Not learned yet: dimmed, "Dostupné od úrovně N". */
  locked: boolean;
  /** 1-based bar slots holding this skill. */
  slots: number[];
}

export interface SkillBookModel {
  actions: SkillBookActionRow[];
  skills: SkillBookSkillRow[];
}

export interface SkillBookState {
  catalog: SkillCatalog | null;
  classId: string | undefined;
  attackStyle: AttackStyle;
  /** Ids from `skills` (null before it arrives: learned = `levelRequired <= level`). */
  known: readonly string[] | null;
  level: number;
  hotbar: readonly (HotbarEntry | null)[];
}

function slotsOf(hotbar: readonly (HotbarEntry | null)[], type: string, id: string): number[] {
  const slots: number[] = [];
  hotbar.forEach((entry, i) => {
    if (entry?.type === type && entry.id === id) slots.push(i + 1);
  });
  return slots;
}

export function skillBookModel(state: SkillBookState): SkillBookModel {
  const actions: SkillBookActionRow[] = [
    {
      id: 'attack',
      labelKey: 'ui.action_bar.slot_attack',
      icon: state.attackStyle === 'cast' ? 'staff' : 'sword',
      slots: slotsOf(state.hotbar, 'action', 'attack'),
    },
    {
      id: 'sit',
      labelKey: 'ui.action_bar.slot_sit',
      icon: 'sit',
      slots: slotsOf(state.hotbar, 'action', 'sit'),
    },
  ];
  const skills: SkillBookSkillRow[] = [];
  for (const skillId of classSkillIds(state.catalog, state.classId)) {
    const entry = skillOf(state.catalog, skillId);
    if (!entry) continue;
    const learned =
      state.known === null ? entry.levelRequired <= state.level : state.known.includes(skillId);
    skills.push({
      skillId,
      nameKey: entry.nameKey,
      icon: entry.icon,
      levelRequired: entry.levelRequired,
      locked: !learned,
      slots: slotsOf(state.hotbar, 'skill', skillId),
    });
  }
  return { actions, skills };
}

/** First empty bar slot (0-based) for "Na lištu", null when the bar is full. */
export function firstEmptySlot(hotbar: readonly (HotbarEntry | null)[]): number | null {
  const index = hotbar.findIndex((entry) => entry === null);
  return index < 0 ? null : index;
}
