/**
 * M4.14 (docs/milestones/M4.14.md §5.2): the selection half of the lobby. Left the characters as
 * cards (`role=listbox`, single selection, arrows + Enter or double click to enter), under them the
 * dashed "Nová postava" card (or the full-account note), under the figure the selected character's
 * name and the only primary button "Vstoupit do světa".
 *
 * M4.11 (docs/milestones/M4.11.md §9.3): the trash button is not inside the listbox option (a button
 * in an option breaks the listbox pattern): it is the list's sibling in the wrapper, placed over the
 * selected (or hovered) card's right end through `--row-top`.
 *
 * The element is `display: contents`: its two children are items of the lobby grid (lobby.css).
 */
import type { CharacterSummary, MetaResponse } from '@ronnage/protocol';
import type { Translate } from '../../i18n/translator';
import { button, el } from '../dom';
import { icon } from '../icons';
import { applyListKey, listKeyAction, lobbyCreateEntry, zoneNameKey } from '../lobby-model';
import { classEmblem } from './class-emblem';

export interface SelectViewOptions {
  t: Translate;
  meta: MetaResponse;
  characters: readonly CharacterSummary[];
  maxCharacters: number;
  /** The app wired the delete request and the overlay host (M4.11). */
  deleteAvailable: boolean;
  /** G1: a guest has one character and never another: instead of „Nová postava“ the way to an account. */
  register?: (() => void) | null;
  /** Index of the initially selected character. */
  selected: number;
  /** The selection changed (click, arrows, trash of another card). */
  onSelect: (index: number) => void;
  onEnter: () => void;
  onCreate: () => void;
  onDelete: () => void;
}

export interface SelectView {
  readonly element: HTMLElement;
  readonly selected: number;
  /** Focuses the selected card (after the delete dialog). */
  focusSelected(): void;
  /** Focuses "Nová postava" (after the creation screen was closed). */
  focusNew(): void;
  /** Re-places the trash button (the view became visible again). */
  refresh(): void;
  destroy(): void;
}

export function createSelectView(options: SelectViewOptions): SelectView {
  const { t, meta, characters, deleteAvailable } = options;
  const classById = new Map(meta.classes.map((playable) => [playable.id, playable]));
  let selected = options.selected;

  const metaLine = (character: CharacterSummary): string => {
    const playable = classById.get(character.classId);
    return t('ui.lobby_card.meta', {
      className: playable ? t(playable.nameKey) : character.classId,
      level: character.level,
    });
  };

  // --- cards ---------------------------------------------------------------------------------
  const cards = characters.map((character, index) => {
    const zoneKey = zoneNameKey(character.zoneId);
    const zone = t(zoneKey);
    const card = el(
      'li',
      {
        className: 'lobby-list__option',
        attrs: {
          role: 'option',
          id: `lobby-character-${index}`,
          'aria-selected': 'false',
          'data-testid': 'lobby-card',
        },
      },
      classEmblem(character.classId, classById.get(character.classId)?.color),
      el(
        'span',
        { className: 'lobby-list__info' },
        el('strong', { className: 'lobby-list__name', text: character.name }),
        el('span', { className: 'lobby-list__meta', text: metaLine(character) }),
        // A zone the client does not know (older build) has no name: no line, never a raw key.
        zone === zoneKey
          ? null
          : el('span', {
              className: 'lobby-list__place',
              text: t('ui.lobby_card.place', { zone }),
            }),
      ),
      // A faint trash mark on every card (only a picture: the real button is the list's sibling
      // and moves over the selected or hovered card, where the mark hides).
      deleteAvailable
        ? el(
            'span',
            { className: 'lobby-list__row-trash', attrs: { 'aria-hidden': 'true' } },
            icon('trash', 'icon lobby-list__delete-icon'),
          )
        : null,
    );
    card.tabIndex = -1;
    card.addEventListener('click', () => select(index, true));
    card.addEventListener('dblclick', () => options.onEnter());
    return card;
  });
  const list = el(
    'ul',
    { className: 'lobby-list', attrs: { role: 'listbox', 'aria-label': t('ui.lobby.list_label') } },
    ...cards,
  );

  // --- trash (M4.11) ---------------------------------------------------------------------------
  // The accessible name is the label ("Smazat postavu Lada"), the game's own tooltip shows the short
  // action; the button follows the pointer over the cards, a click then selects that card first.
  const deleteLabel = el('span', { className: 'lobby-list__delete-label' });
  const deleteButton = el(
    'button',
    {
      className: 'lobby-list__delete',
      attrs: { type: 'button', 'data-testid': 'lobby-delete' },
    },
    icon('trash', 'icon lobby-list__delete-icon'),
    deleteLabel,
    el('span', {
      className: 'lobby-list__delete-tip',
      text: t('ui.character_delete.action'),
      attrs: { 'aria-hidden': 'true' },
    }),
  );
  deleteButton.hidden = !deleteAvailable || selected < 0;
  /** The card under the pointer (null = the button sits on the selected card). */
  let hovered: number | null = null;
  deleteButton.addEventListener('click', () => {
    if (hovered !== null && hovered !== selected) select(hovered, false);
    hovered = null;
    options.onDelete();
  });
  /** Moves the trash button to the right end of its card (offsets from the wrapper). */
  const placeDelete = () => {
    const row = hovered ?? selected;
    const card = cards[row];
    if (!card?.isConnected) return;
    const top = card.offsetTop + card.offsetHeight / 2;
    deleteButton.style.setProperty('--row-top', `${Math.round(top)}px`);
    deleteButton.classList.toggle('lobby-list__delete--hover', row !== selected);
    cards.forEach((each, index) =>
      each.classList.toggle(
        'lobby-list__option--delete-here',
        index === row && !deleteButton.hidden,
      ),
    );
    const character = characters[row];
    if (character) {
      deleteLabel.textContent = t('ui.character_delete.row_action', { name: character.name });
    }
  };
  cards.forEach((card, index) => {
    card.addEventListener('pointerenter', () => {
      hovered = index;
      placeDelete();
    });
  });
  const listWrap = el(
    'div',
    { className: 'lobby-list-wrap' },
    list,
    deleteAvailable ? deleteButton : null,
  );
  listWrap.addEventListener('pointerleave', () => {
    if (hovered === null) return;
    hovered = null;
    placeDelete();
  });
  const listObserver =
    typeof ResizeObserver === 'function' ? new ResizeObserver(() => placeDelete()) : null;
  listObserver?.observe(list);

  // --- new character ---------------------------------------------------------------------------
  const entry = lobbyCreateEntry(characters.length, options.maxCharacters, deleteAvailable);
  let newButton: HTMLButtonElement | null = null;
  let newEntry: HTMLElement;
  if (options.register) {
    newButton = button(t('ui.guest.register'), options.register, 'button lobby-guest__button');
    newButton.setAttribute('data-testid', 'lobby-register');
    newEntry = el(
      'section',
      { className: 'lobby-guest' },
      el('p', { className: 'lobby-guest__text', text: t('ui.guest.lobby_note') }),
      newButton,
    );
  } else if (entry.kind === 'new') {
    newButton = el(
      'button',
      { className: 'lobby-new', attrs: { type: 'button', 'data-testid': 'lobby-new' } },
      el('span', { className: 'lobby-new__plus', attrs: { 'aria-hidden': 'true' } }),
      el(
        'span',
        { className: 'lobby-list__info' },
        el('span', { className: 'lobby-new__name', text: t(entry.labelKey) }),
        // A space for `textContent` and screen readers between the two block lines.
        document.createTextNode(' '),
        el('span', {
          className: 'lobby-list__meta',
          text: t('ui.lobby_card.free_slots', { count: entry.freeSlots }),
        }),
      ),
    );
    newButton.addEventListener('click', () => options.onCreate());
    newEntry = newButton;
  } else {
    newEntry = el(
      'p',
      { className: 'lobby__full' },
      el('span', { text: t(entry.noteKey) }),
      entry.hintKey ? document.createTextNode(' ') : null,
      entry.hintKey ? el('span', { className: 'lobby__full-hint', text: t(entry.hintKey) }) : null,
    );
  }

  // --- under the figure --------------------------------------------------------------------------
  const captionName = el('strong', { className: 'lobby__caption-name' });
  const captionMeta = el('span', { className: 'lobby__caption-meta' });
  const enterButton = button(
    t('ui.characters.enter'),
    () => options.onEnter(),
    'button button--primary lobby__enter',
  );
  enterButton.setAttribute('data-autofocus', '');
  enterButton.setAttribute('data-testid', 'lobby-enter');

  const element = el(
    'div',
    { className: 'lobby__view', attrs: { 'data-testid': 'lobby-select' } },
    el('div', { className: 'lobby__characters' }, listWrap, newEntry),
    el(
      'div',
      { className: 'lobby__enter-bar' },
      el(
        'p',
        { className: 'lobby__caption', attrs: { 'aria-live': 'polite' } },
        captionName,
        document.createTextNode(' '),
        captionMeta,
      ),
      enterButton,
    ),
  );

  element.addEventListener('keydown', (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const target = event.target instanceof HTMLElement ? event.target : null;
    const onOption = target?.getAttribute('role') === 'option';
    const action = listKeyAction(event.key, onOption);
    if (!action) return;
    event.preventDefault();
    if (action.kind === 'enter') options.onEnter();
    else if (action.kind === 'delete') options.onDelete();
    else select(applyListKey(action, selected, characters.length), onOption);
  });

  function show(index: number): void {
    const character = characters[index];
    if (!character) return;
    selected = index;
    cards.forEach((card, i) => {
      card.setAttribute('aria-selected', String(i === index));
      card.tabIndex = i === index ? 0 : -1;
    });
    captionName.textContent = character.name;
    captionMeta.textContent = metaLine(character);
    placeDelete();
  }

  function select(index: number, focus: boolean): void {
    if (!characters[index]) return;
    show(index);
    if (focus) cards[index]?.focus();
    cards[index]?.scrollIntoView({ block: 'nearest' });
    options.onSelect(index);
  }

  show(selected);

  return {
    element,
    get selected() {
      return selected;
    },
    focusSelected() {
      const card = cards[selected];
      if (card?.isConnected) card.focus();
    },
    focusNew() {
      (newButton ?? cards[selected] ?? enterButton).focus();
    },
    refresh: placeDelete,
    destroy() {
      listObserver?.disconnect();
    },
  };
}
