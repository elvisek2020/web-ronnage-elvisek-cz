/**
 * M7 (docs/milestones/M7.md §9.5): the skill book panel (key K, `skill_book`). A non-modal HUD
 * panel like the character window (the world keeps running and the action bar stays reachable).
 * Entries drag onto the action bar; "Na lištu" puts one into the first empty slot (no mouse
 * needed). Esc closes it like every window of the host (docs/modules/client-host.md); it and the other large
 * windows are never open together.
 *
 * M4.9 (docs/milestones/M4.9.md §5.6): a wide layout instead of the narrow single list. The basic
 * actions (attack, sit) are one compact row of chips at the top; the class skills follow as
 * compact cards (icon = drag handle, name, one meta line with level, MP, cooldown, cast time and
 * range, a description clamped to two lines, the slots note and "Na lištu"), two columns when the
 * panel is wide enough (container query in styles/skills.css), one in narrow windows. The full
 * details (effect lines included) are in the card's tooltip.
 *
 * M4.18 (ADR 0072): attack and sit have their own buttons beside the bar; here they are only described (no „Na
 * lištu“, no dragging). Two rows at the end put „the best draught“ of a kind on the bar.
 */
import type { HotbarEntry } from '@ronnage/protocol';
import type { Translate } from '../i18n/translator';
import { catalogItem } from '../inventory/item-catalog';
import { writeAnswer } from './action-bar';
import { isTouchMode } from '../input/touch-mode';
import { resultLines } from '../skills/skill-results';
import { actionArt, itemArt, skillArt } from './art-icon';
import { el } from './dom';
import type { DragLayer } from './drag';
import { icon } from './icons';
import { skillBookModel, skillCardText, slotsText, type SkillBookState } from './skill-book-model';

export interface SkillBookOptions {
  t: Translate;
  /** "Na lištu": put the entry into the first empty slot. */
  addToBar: (entry: HotbarEntry) => void;
  /** M4.16: entries are dragged onto the bar (`ui/drag`). */
  drag: DragLayer;
  /** The close button. */
  close: () => void;
  /** R3: stands over the lists and looks after itself (the own answer). */
  head?: HTMLElement;
}

export interface SkillBook {
  readonly element: HTMLElement;
  readonly shown: boolean;
  /** Shows or hides the panel; returns whether it is shown now. */
  toggle(): boolean;
  hide(): void;
  /** New state (known skills, level, bar); re-renders when shown. */
  update(state: SkillBookState): void;
}

export function createSkillBook(options: SkillBookOptions): SkillBook {
  const { t } = options;
  const closeButton = el(
    'button',
    {
      className: 'skill-book__close',
      attrs: { type: 'button', 'aria-label': t('ui.skills.close'), title: t('ui.skills.close') },
    },
    icon('close'),
  );
  closeButton.addEventListener('click', options.close);
  const list = el('div', { className: 'skill-book__list' });
  const element = el(
    'section',
    {
      className: 'hud__panel hud__skills',
      attrs: {
        role: 'dialog',
        'aria-label': t('ui.skills.book_title'),
        'data-testid': 'skill-book',
      },
    },
    el(
      'header',
      { className: 'skill-book__head' },
      el('h2', { className: 'skill-book__title', text: t('ui.skills.book_title') }),
      closeButton,
    ),
    el('p', { className: 'skill-book__hint', text: t('ui.skills.book_hint') }),
    options.head ?? null,
    list,
  );
  element.hidden = true;
  let state: SkillBookState | null = null;
  /** Something of the book is being dragged: closing the book ends that. */
  let dragging = false;

  const addButton = (entry: HotbarEntry, onBar: boolean) => {
    const add = el('button', {
      className: 'button button--small skill-book__add',
      text: t('ui.skills.add_to_bar'),
      attrs: { type: 'button' },
    });
    if (onBar) add.title = t('ui.skills.on_bar');
    add.addEventListener('click', () => options.addToBar(entry));
    return add;
  };

  /** The icon tile; with an entry it is the drag handle of it. */
  const grip = (art: () => HTMLElement, entry: HotbarEntry | null, size: 'chip' | 'card') => {
    const tile = el('span', {
      className: `skill-book__icon skill-book__icon--${size}${entry ? '' : ' skill-book__icon--still'}`,
      attrs: { 'aria-hidden': 'true' },
    });
    tile.append(art());
    if (!entry) return tile;
    options.drag.source(tile, {
      payload: () => ({ entry }),
      picture: () => el('div', {}, art()),
      started: () => (dragging = true),
      ended: () => (dragging = false),
    });
    return tile;
  };

  /** A compact row: picture, name, one line under it, for an entry of the bar also „Na lištu“. */
  const chip = (
    id: string,
    name: string,
    art: () => HTMLElement,
    line: { className: string; text: string },
    bar: { entry: HotbarEntry; slots: string | null } | null,
  ) =>
    el(
      'article',
      {
        className: 'skill-book__chip',
        attrs: {
          role: 'listitem',
          'data-entry': id,
          title: [name, line.text, bar?.slots].filter(Boolean).join('\n'),
        },
      },
      grip(art, bar?.entry ?? null, 'chip'),
      el(
        'div',
        { className: 'skill-book__chip-text' },
        el('strong', { className: 'skill-book__name', text: name }),
        el('span', line),
        bar?.slots ? el('span', { className: 'skill-book__slots', text: bar.slots }) : null,
      ),
      bar && addButton(bar.entry, bar.slots !== null),
    );
  const chips = (rows: HTMLElement[]) =>
    el('div', { className: 'skill-book__actions', attrs: { role: 'list' } }, ...rows);

  const render = () => {
    if (element.hidden || !state) return;
    const model = skillBookModel(state);
    const { attackStyle, items } = state;

    const actions = chips(
      model.actions.map(({ id, labelKey, hintKey, key }) =>
        chip(
          `action:${id}`,
          t(labelKey),
          () => actionArt(id, attackStyle),
          { className: 'skill-book__where', text: t(hintKey, { key }) },
          null,
        ),
      ),
    );

    const draughts = model.draughts.flatMap(({ kind, labelKey, itemId, slots }) => {
      const item = items?.catalog && itemId ? catalogItem(items.catalog, itemId) : undefined;
      if (!item) return [];
      return chip(
        `draught:${kind}`,
        t(labelKey),
        () => itemArt(item.id, item.icon),
        { className: 'skill-book__where', text: t('ui.draught.hint') },
        { entry: { type: 'draught', id: kind }, slots: slotsText(slots, t) },
      );
    });

    // Class skills: compact cards in a grid (two columns on a wide panel).
    const grid = el('div', { className: 'skill-book__grid', attrs: { role: 'list' } });
    for (const skill of model.skills) {
      const { entry } = skill;
      const other = entry.id !== skill.skillId; // R3
      const hotbarEntry: HotbarEntry = { type: 'skill', id: skill.skillId };
      const tile = grip(
        () => skillArt(entry.id, skill.icon, '', skill.skillId),
        hotbarEntry,
        'card',
      );
      if (other) writeAnswer(tile, null, { formId: entry.id });
      const results = resultLines(entry, state.own, state.catalog, t);
      const text = skillCardText(entry, skill, t, results);
      const [level = '', ...stats] = text.meta;
      const meta = el(
        'p',
        { className: 'skill-book__meta' },
        // A finger has no tooltip at hand; with a mouse the card stays as it was and its tooltip says it.
        ...(isTouchMode()
          ? results.map((result) => el('strong', { className: 'skill-book__result', text: result }))
          : []),
        el('span', { className: 'skill-book__level', text: level }),
        ...stats.map((part) => el('span', { className: 'skill-book__stat', text: part })),
      );
      grid.append(
        el(
          'article',
          {
            className: `skill-book__card${skill.locked ? ' skill-book__card--locked' : ''}${other ? ' skill-book__card--answer' : ''}`,
            attrs: {
              role: 'listitem',
              'data-entry': `${hotbarEntry.type}:${hotbarEntry.id}`,
              title: text.tooltip,
            },
          },
          tile,
          el('strong', { className: 'skill-book__name', text: t(skill.nameKey) }),
          meta,
          el('p', { className: 'skill-book__desc', text: text.desc }),
          text.rule ? el('p', { className: 'skill-book__rule', text: text.rule }) : null,
          el(
            'div',
            { className: 'skill-book__foot' },
            el('span', { className: 'skill-book__slots', text: text.slots ?? '' }),
            addButton(hotbarEntry, skill.slots.length > 0),
          ),
        ),
      );
    }

    list.replaceChildren(
      el(
        'section',
        { className: 'skill-book__group skill-book__group--actions' },
        el('h3', { className: 'skill-book__section', text: t('ui.skills.book_actions') }),
        actions,
      ),
      el(
        'section',
        { className: 'skill-book__group skill-book__group--skills' },
        el('h3', { className: 'skill-book__section', text: t('ui.skills.book_skills') }),
        model.skills.length === 0
          ? el('p', { className: 'skill-book__empty', text: t('ui.skills.book_empty') })
          : grid,
      ),
      ...(draughts.length === 0
        ? []
        : [
            el(
              'section',
              { className: 'skill-book__group skill-book__group--draughts' },
              el('h3', { className: 'skill-book__section', text: t('ui.draught.book') }),
              chips(draughts),
            ),
          ]),
    );
  };

  return {
    element,
    get shown() {
      return !element.hidden;
    },
    toggle() {
      element.hidden = !element.hidden;
      if (element.hidden && dragging) options.drag.cancel();
      render();
      return !element.hidden;
    },
    hide() {
      element.hidden = true;
      if (dragging) options.drag.cancel();
    },
    update(next) {
      state = next;
      render();
    },
  };
}
