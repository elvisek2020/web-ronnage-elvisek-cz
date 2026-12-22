/**
 * M7 (docs/milestones/M7.md §9.5): the skill book panel (key K, `skill_book`). A non-modal HUD
 * panel like the character panel (the world keeps running and the action bar stays reachable):
 * the built-in actions and the class skills with icon, name, level requirement (locked rows
 * dimmed), MP, cooldown, cast time or instant, range, target, description and effect lines. Rows
 * drag onto the action bar; "Na lištu" puts a row into the first empty slot (no mouse needed).
 * Esc closes it (`ui/escape.ts` order: overlay → menu → skill book → character panel → target).
 */
import type { HotbarEntry } from '@ronnage/protocol';
import type { Translate } from '../i18n/translator';
import { skillOf } from '../skills/catalog';
import { skillEffectLines, skillStatsLines } from '../skills/skill-text';
import { el } from './dom';
import { makeHotbarDraggable, type HotbarDragPayload } from './hotbar-drag';
import { icon, skillIcon } from './icons';
import { skillBookModel, type SkillBookState } from './skill-book-model';

export interface SkillBookOptions {
  t: Translate;
  /** "Na lištu": put the entry into the first empty slot. */
  addToBar: (entry: HotbarEntry) => void;
  /** A row dropped onto a bar slot by the touch/pen fallback (mouse drops go to the bar). */
  dropOnBar: (slot: number, payload: HotbarDragPayload) => void;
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
  const list = el('div', { className: 'skill-book__list', attrs: { role: 'list' } });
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

  const row = (
    iconNode: SVGSVGElement,
    entry: HotbarEntry,
    name: string,
    slots: number[],
    locked: boolean,
    body: Node[],
  ) => {
    const grip = el('span', { className: 'skill-book__icon', attrs: { 'aria-hidden': 'true' } });
    grip.append(iconNode);
    makeHotbarDraggable(grip, () => ({ kind: 'entry', entry }), options.dropOnBar);
    const slotsText =
      slots.length > 0 ? t('ui.skills.on_slots', { slots: slots.join(', ') }) : null;
    const item = el(
      'article',
      {
        className: `skill-book__row${locked ? ' skill-book__row--locked' : ''}`,
        attrs: { role: 'listitem', 'data-entry': `${entry.type}:${entry.id}` },
      },
      grip,
      el(
        'div',
        { className: 'skill-book__text' },
        el(
          'div',
          { className: 'skill-book__name-line' },
          el('strong', { className: 'skill-book__name', text: name }),
          slotsText ? el('span', { className: 'skill-book__slots', text: slotsText }) : null,
        ),
        ...body,
      ),
      addButton(entry, slots.length > 0),
    );
    return item;
  };

  const render = () => {
    if (element.hidden || !state) return;
    const model = skillBookModel(state);
    const rows: HTMLElement[] = [];
    rows.push(el('h3', { className: 'skill-book__section', text: t('ui.skills.book_actions') }));
    for (const action of model.actions) {
      rows.push(
        row(
          icon(action.icon, 'icon'),
          { type: 'action', id: action.id },
          t(action.labelKey),
          action.slots,
          false,
          [],
        ),
      );
    }
    rows.push(el('h3', { className: 'skill-book__section', text: t('ui.skills.book_skills') }));
    if (model.skills.length === 0) {
      rows.push(el('p', { className: 'skill-book__empty', text: t('ui.skills.book_empty') }));
    }
    for (const skill of model.skills) {
      const entry = skillOf(state.catalog, skill.skillId);
      if (!entry) continue;
      const level = el('span', {
        className: 'skill-book__level',
        text: skill.locked
          ? t('ui.skills.locked', { level: skill.levelRequired })
          : t('ui.skills.level_required', { level: skill.levelRequired }),
      });
      const body: Node[] = [
        level,
        el('p', { className: 'skill-book__stats', text: skillStatsLines(entry, t).join(' · ') }),
        el('p', { className: 'skill-book__desc', text: t(entry.descKey) }),
      ];
      const effects = skillEffectLines(entry, t);
      if (effects.length > 0) {
        const ul = el('ul', { className: 'skill-book__effects' });
        for (const line of effects) ul.append(el('li', { text: line }));
        body.push(ul);
      }
      rows.push(
        row(
          skillIcon(skill.icon, 'icon'),
          { type: 'skill', id: skill.skillId },
          t(skill.nameKey),
          skill.slots,
          skill.locked,
          body,
        ),
      );
    }
    list.replaceChildren(...rows);
  };

  return {
    element,
    get shown() {
      return !element.hidden;
    },
    toggle() {
      element.hidden = !element.hidden;
      render();
      return !element.hidden;
    },
    hide() {
      element.hidden = true;
    },
    update(next) {
      state = next;
      render();
    },
  };
}
