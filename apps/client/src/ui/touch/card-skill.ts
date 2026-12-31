/** What the card of a held round button says about one skill or one draught of the bar (`skill-card.ts`). */
import type { SkillCatalogEntry } from '@ronnage/content-schema';
import type { Translate } from '../../i18n/translator';
import { resultLines } from '../../skills/skill-results';
import { skillStatsLines } from '../../skills/skill-text';
import {
  skillSlot,
  slotTooltipText,
  type ActionBarState,
  type ActionSlotModel,
} from '../action-bar';
import { itemArt, skillArt } from '../art-icon';
import type { CardSkill } from './skill-card';

/** Lines of a slot that speak of the bar, not of the skill. */
const OF_THE_BAR: readonly string[] = ['ui.skills.slot_clear_hint', 'ui.branch.instead_of'];

/** `id` = the place of the bar, `entry` = what lies there now (R3: the form of an answer). */
export function cardSkill(
  id: string,
  entry: SkillCatalogEntry,
  now: Readonly<ActionBarState>,
  t: Translate,
): CardSkill {
  const model = { ...skillSlot(now, 1, id), keyHint: null };
  const about = model.tooltip.filter(({ key }) => !OF_THE_BAR.includes(key));
  const own = now.own ?? null;
  const catalog = now.catalog ?? null;
  return {
    id,
    name: t(entry.nameKey),
    art: () => skillArt(entry.id, entry.icon, 'skill-card__icon', id),
    tooltip: slotTooltipText({ ...model, tooltip: [] }, catalog, t, null, false, own),
    results: resultLines(entry, own, catalog, t),
    text: t(entry.descKey),
    numbers: skillStatsLines(entry, t).join(' · '),
    state: about.map(({ key, params }) => t(key, params)).join(' '),
  };
}

/** „Nejlepší léčivý lektvar“: the place of the bar that drinks it. */
export function cardDraught(id: string, model: ActionSlotModel, t: Translate): CardSkill | null {
  const { item } = model;
  if (!item) return null;
  const tooltip = model.tooltip.filter(({ key }) => !OF_THE_BAR.includes(key));
  const lines = slotTooltipText({ ...model, tooltip, keyHint: null }, null, t, null, false);
  const [name = '', ...rest] = lines.split('\n');
  return {
    id,
    name,
    art: () => itemArt(item.itemId, item.icon, 'skill-card__icon'),
    tooltip: lines,
    results: [],
    text: rest.join(' '),
    numbers: '',
    state: '',
  };
}
