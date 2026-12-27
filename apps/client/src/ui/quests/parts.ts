/**
 * M6.1 (docs/milestones/M6-UI.md §4, §8, §10): the parts the quest pages of the dialogue and the window
 * „Úkoly“ share: reward list, goals, the medallion of a person. Drawing only.
 */
import type { ItemCatalog, NpcRole, QuestObjectModel } from '@ronnage/content-schema';
import type { Translate } from '../../i18n/translator';
import { catalogItem } from '../../inventory/item-catalog';
import { bakedGearSets } from '../../inventory/gear-sets';
import { rarityColor } from '../../inventory/loot-model';
import { gearSetOfItem, gearSetText } from '../../inventory/tooltip-model';
import { ROLE_ICONS } from '../../npc/dialogue-model';
import { npcPortraitUrl } from '../../npc/portraits';
import { assetUrl, renderCatalog } from '../../render/assets/catalog';
import type { GoalView, QuestLogStore } from '../../quests/quest-store';
import type { RewardView } from '../../quests/reward-view';
import {
  bindShort,
  coin,
  h,
  itemSlot,
  leaf,
  lineIcon,
  num,
  questMark,
  setKids,
  setRarity,
  setText,
  setVars,
} from '../ledger';
import './quest-parts.css';

/** An item in its slot with the rarity of the catalog. */
export function rewardSlot(itemId: string, qty: number, catalog: ItemCatalog | null): HTMLElement {
  const item = catalog ? catalogItem(catalog, itemId) : undefined;
  const slot = itemSlot(item ?? { id: itemId, icon: 'junk' }, qty);
  setRarity(slot, rarityColor(catalog, item?.rarity ?? 'common'));
  return slot;
}

export const itemName = (itemId: string, catalog: ItemCatalog | null, t: Translate): string =>
  bindShort(t((catalog && catalogItem(catalog, itemId)?.nameKey) ?? `${itemId}.name`));

/** R2.4: a piece of a set says under the mouse or a resting finger what the set gives and how much of it is on; null = belongs to none. */
export function setWordsOf(
  itemId: string,
  store: Pick<QuestLogStore, 'classId' | 'wornItems'>,
  t: Translate,
  sets = bakedGearSets(),
): string | null {
  const view =
    sets.length === 0
      ? null
      : gearSetOfItem(itemId, store.classId, { sets, worn: store.wornItems() });
  return view && gearSetText(view, t);
}

/**
 * What there is to say of a thing in a small picture, under the mouse or a resting finger: its own words (where the turquoise ember comes
 * from), then those of its set. Null = its name says it all.
 */
export function aboutItem(
  itemId: string,
  store: Pick<QuestLogStore, 'classId' | 'wornItems'>,
  catalog: ItemCatalog | null,
  t: Translate,
): string | null {
  const key = catalog && catalogItem(catalog, itemId)?.descriptionKey;
  const words = [key ? t(key) : null, setWordsOf(itemId, store, t)].filter((part) => part !== null);
  return words.length > 0 ? words.join('\n') : null;
}

/** Experience, money and things that come in any case; `about` = what else there is to say of one, as its `title`. */
export function rewardList(
  reward: RewardView,
  catalog: ItemCatalog | null,
  t: Translate,
  className = '',
  about: (itemId: string) => string | null = () => null,
): HTMLElement {
  const line = (sign: HTMLElement, amount: string, words: string | null) =>
    h('li', '', {}, sign, h('span', '', {}, h('b', '', {}, amount), h('small', '', {}, words)));
  return h(
    'ul',
    `rl-rewards ${className}`.trimEnd(),
    {},
    reward.xp > 0 &&
      line(h('span', 'rl-slot', {}, leaf('xp')), num(reward.xp), t('ui.quests.xp_word')),
    reward.gold > 0 &&
      line(
        h('span', 'rl-slot', {}, coin()),
        num(reward.gold),
        t('ui.quests.gold_word', { gold: reward.gold }),
      ),
    reward.items.map(({ itemId, qty }) => {
      const row = line(
        rewardSlot(itemId, qty, catalog),
        itemName(itemId, catalog, t),
        qty > 1 ? t('ui.quests.pieces', { count: qty }) : null,
      );
      row.classList.add('is-item');
      const words = about(itemId);
      if (words !== null) row.setAttribute('title', words);
      return row;
    }),
  );
}

export interface GoalRow {
  readonly element: HTMLElement;
  update(goal: GoalView): void;
}

/** Box, words, `n/m` and a thin bar; kept and updated while the quest runs. */
export function goalRow(t: Translate, first: GoalView): GoalRow {
  const pip = h('span', 'goal__pip', { 'aria-hidden': true });
  const text = h('span', 'goal__text');
  const count = h('span', 'goal__count');
  const fill = h('i', '');
  const bar = h('span', 'goal__bar', { 'aria-hidden': true }, fill);
  const state = h('span', 'rl-sr');
  // M4.18: a goal that waits for a rare creature says what brings it, and how far that is.
  const hunt = h('span', 'goal__hunt');
  hunt.hidden = true;
  const element = h('li', 'goal', {}, pip, text, count, bar, hunt, state);
  const update = (goal: GoalView) => {
    element.classList.toggle('is-done', goal.done);
    element.classList.toggle('is-later', goal.later);
    setKids(pip, goal.done && lineIcon('check'));
    setText(text, bindShort(goal.text));
    const waits = goal.hunt && !goal.done ? goal.hunt : null;
    const counted = goal.need > 1 && !goal.later;
    const calls = waits !== null && !waits.here;
    count.hidden = !counted && !calls;
    bar.hidden = (!counted && !calls) || goal.done;
    setText(
      count,
      counted
        ? t('ui.quests.count', { have: goal.have, need: goal.need })
        : calls
          ? t('ui.rare_hunt.count', { kills: waits.kills, after: waits.after })
          : '',
    );
    // P3: the same line for a goal whose places lie dry now.
    const forFlood = goal.opensWithFlood === true && !goal.done;
    hunt.hidden = waits === null && !forFlood;
    if (forFlood) setText(hunt, bindShort(t('ui.quests_tide.opens_with_flood')));
    element.classList.toggle('is-rare-here', waits?.here === true);
    if (waits) {
      const called = waits.kills >= waits.after ? 'ready' : 'calling';
      const words = waits.here ? 'here' : waits.coming ? 'coming' : called;
      setText(hunt, bindShort(t(`ui.rare_hunt.${words}`)));
    }
    setText(state, goal.done ? t('ui.quests.state.done') : '');
    setVars(bar, {
      '--v':
        calls && !counted ? waits.kills / waits.after : goal.need > 0 ? goal.have / goal.need : 0,
    });
  };
  update(first);
  return { element, update };
}

/** Painted keepsake of a finished quest: what was read, rung or lit there, else a letter. */
const KEEPSAKES: Partial<Record<QuestObjectModel, string>> = {
  herb: 'herbs',
  rune_shard: 'rune',
  rune_glow: 'rune',
  bell: 'bell',
  book: 'journal',
  chest: 'key',
  lantern: 'lantern',
};
export function keepsake(models: readonly QuestObjectModel[], story: boolean): HTMLElement | null {
  const name = models.map((model) => KEEPSAKES[model]).find((found) => found !== undefined);
  return painted(`ui_${name ?? (story ? 'letter' : 'page')}`, 'jr-keepsake');
}

/** A painted icon as a decorative picture (`asset.icon_<name>`), null without its file. */
export function painted(name: string, className: string): HTMLElement | null {
  const catalog = renderCatalog();
  const url = catalog && assetUrl(catalog, `asset.icon_${name}`);
  if (!url) return null;
  const image = h('img', className, { alt: '', draggable: 'false' });
  image.addEventListener('error', () => image.remove());
  image.src = url;
  return image;
}

/** What each chapter of the story was about; a new chapter without a picture has the leaf alone. */
const CHAPTER_EMBLEMS: Readonly<Record<string, string>> = {
  runes: 'ui_rune',
  nine_stones: 'ui_map',
  voice_over_water: 'ui_bell',
  keeper_who_left: 'ui_journal',
  ring_and_arch: 'ui_key',
  ninth_voice: 'ui_lantern',
  who_fed_the_fire: 'ui_letter',
  when_it_gets_dark: 'item_candle_of_second_thoughts',
};
/** Painted emblem of a chapter in a bronze ring, sealed with the green leaf. */
export function chapterEmblem(chapterId: string): HTMLElement {
  const name = CHAPTER_EMBLEMS[chapterId];
  return h(
    'span',
    'jr-emblem',
    { 'aria-hidden': true },
    name !== undefined && painted(name, ''),
    questMark('done', true),
  );
}

/** Painted head of a person in a bronze ring; the role icon without a portrait. */
export function medallion(npcId: string, role: NpcRole): HTMLElement {
  const emblem = () => lineIcon(ROLE_ICONS[role]);
  const element = h('span', `rl-medallion cloth--${role}`, { 'aria-hidden': true });
  const url = npcPortraitUrl(npcId);
  if (url === null) element.append(emblem());
  else {
    const image = h('img', '', { alt: '', draggable: 'false' });
    image.addEventListener('error', () => element.replaceChildren(emblem()));
    image.src = url;
    element.append(image);
  }
  return element;
}
