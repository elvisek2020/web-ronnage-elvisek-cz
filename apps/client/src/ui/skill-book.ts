/**
 * M7 (docs/milestones/M7.md §9.5): the skill book panel (key K, `skill_book`). A non-modal HUD
 * panel like the character window (the world keeps running and the action bar stays reachable).
 * Entries drag onto the action bar; "Na lištu" puts one into the first empty slot (no mouse
 * needed). Esc closes it (`ui/escape.ts` order: overlay → menu → skill book → character
 * window → target; M4.14: the two windows close each other).
 *
 * M4.9 (docs/milestones/M4.9.md §5.6): a wide layout instead of the narrow single list. The basic
 * actions (attack, sit) are one compact row of chips at the top; the class skills follow as
 * compact cards (icon = drag handle, name, one meta line with level, MP, cooldown, cast time and
 * range, a description clamped to two lines, the slots note and "Na lištu"), two columns when the
 * panel is wide enough (container query in styles/skills.css), one in narrow windows. The full
 * details (effect lines included) are in the card's tooltip.
 */
import type { HotbarEntry } from '@ronnage/protocol';
import type { Translate } from '../i18n/translator';
import { skillOf } from '../skills/catalog';
import { actionArt, skillArt } from './art-icon';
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

  /** The icon tile; it is the drag handle of the entry. */
  const grip = (art: () => HTMLElement, entry: HotbarEntry, size: 'chip' | 'card') => {
    const tile = el('span', {
      className: `skill-book__icon skill-book__icon--${size}`,
      attrs: { 'aria-hidden': 'true' },
    });
    tile.append(art());
    options.drag.source(tile, {
      payload: () => ({ entry }),
      picture: () => el('div', {}, art()),
      started: () => (dragging = true),
      ended: () => (dragging = false),
    });
    return tile;
  };

  const render = () => {
    if (element.hidden || !state) return;
    const model = skillBookModel(state);
    const { attackStyle } = state;

    // Basic actions: one compact row of chips.
    const chips = el('div', { className: 'skill-book__actions', attrs: { role: 'list' } });
    for (const action of model.actions) {
      const entry: HotbarEntry = { type: 'action', id: action.id };
      const name = t(action.labelKey);
      const slots = slotsText(action.slots, t);
      chips.append(
        el(
          'article',
          {
            className: 'skill-book__chip',
            attrs: {
              role: 'listitem',
              'data-entry': `${entry.type}:${entry.id}`,
              title: slots ? `${name}\n${slots}` : name,
            },
          },
          grip(() => actionArt(action.id, attackStyle), entry, 'chip'),
          el(
            'div',
            { className: 'skill-book__chip-text' },
            el('strong', { className: 'skill-book__name', text: name }),
            slots ? el('span', { className: 'skill-book__slots', text: slots }) : null,
          ),
          addButton(entry, action.slots.length > 0),
        ),
      );
    }

    // Class skills: compact cards in a grid (two columns on a wide panel).
    const grid = el('div', { className: 'skill-book__grid', attrs: { role: 'list' } });
    for (const skill of model.skills) {
      const entry = skillOf(state.catalog, skill.skillId);
      if (!entry) continue;
      const hotbarEntry: HotbarEntry = { type: 'skill', id: skill.skillId };
      const text = skillCardText(entry, skill, t);
      const [level = '', ...stats] = text.meta;
      const meta = el(
        'p',
        { className: 'skill-book__meta' },
        el('span', { className: 'skill-book__level', text: level }),
        ...stats.map((part) => el('span', { className: 'skill-book__stat', text: part })),
      );
      grid.append(
        el(
          'article',
          {
            className: `skill-book__card${skill.locked ? ' skill-book__card--locked' : ''}`,
            attrs: {
              role: 'listitem',
              'data-entry': `${hotbarEntry.type}:${hotbarEntry.id}`,
              title: text.tooltip,
            },
          },
          grip(() => skillArt(skill.skillId, skill.icon), hotbarEntry, 'card'),
          el('strong', { className: 'skill-book__name', text: t(skill.nameKey) }),
          meta,
          el('p', { className: 'skill-book__desc', text: text.desc }),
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
        chips,
      ),
      el(
        'section',
        { className: 'skill-book__group skill-book__group--skills' },
        el('h3', { className: 'skill-book__section', text: t('ui.skills.book_skills') }),
        model.skills.length === 0
          ? el('p', { className: 'skill-book__empty', text: t('ui.skills.book_empty') })
          : grid,
      ),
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
