/**
 * M4.14 (docs/milestones/M4.14.md §5.3): the creation half of the lobby, three numbered areas around
 * the figure: 1 Povolání (class cards, left), 2 Vzhled (appearance picker, right), 3 Jméno postavy
 * with the only primary button (under the figure). No steps and no hidden state: everything is on
 * screen at once and every choice shows on the figure (`onLookChange`).
 *
 * The form is `display: contents`: the areas are items of the lobby grid (lobby.css), their DOM
 * order (class, look, name) is the tab order.
 */
import type { ItemCatalog } from '@ronnage/content-schema';
import type { MetaResponse } from '@ronnage/protocol';
import type { Appearance } from '@ronnage/shared';
import type { Translate } from '../../i18n/translator';
import { isPhoneMode } from '../../input/phone-mode';
import { createAppearancePanel } from '../appearance-panel';
import { el, errorBox, showError } from '../dom';
import { errorOf, nameRulesOf, validateCharacterForm, type FormError } from '../forms';
import { classEmblem } from './class-emblem';
import { openingClassOf } from './people';
import type { RoadGear } from './promise';
import { createRoadView } from './road-view';
import { endWriting } from '../touch/keyboard';
import { phoneCreateTabs } from '../touch/phone/create-tabs';

export interface CreateViewOptions {
  t: Translate;
  meta: MetaResponse;
  /** `appearance` = the full selection of the picker (empty without a catalog). */
  create: (name: string, classId: string, appearance: Appearance) => Promise<void>;
  /** The class or the appearance changed (the preview follows it). */
  onLookChange: (classId: string, appearance: Appearance) => void;
  /** The things of the game for „Kým se staneš“; absent = no such row (nothing could be shown). */
  items?: ItemCatalog | null;
  /** Somebody is about to choose this class. */
  onClassNear?: (classId: string) => void;
  /** Somebody is about to look at this step of it. */
  onRoadNear?: (classId: string, appearance: Appearance, gear: RoadGear) => void;
  /** A create request started (true) or ended: meanwhile nobody may leave the view. */
  onBusy: (busy: boolean) => void;
  /** The view is the first thing on screen (no character): the HUD focuses the class radio. */
  autofocus: boolean;
  /**
   * G1: a guest gets his name from the server: no field for it (so no keyboard on a tablet), what a guest is stands there instead, and
   * everything is chosen already, so the focus is on „Vstoupit do světa“.
   */
  guest?: boolean;
}

export interface CreateView {
  readonly element: HTMLFormElement;
  selectedClass(): string | null;
  /** Current appearance selection. */
  appearance(): Appearance;
  /** What the figure wears ahead of its time, null = today. */
  road(): RoadGear | null;
  /** Focuses the checked class (the first control in visual order). */
  focus(): void;
}

export function createCreateView(options: CreateViewOptions): CreateView {
  const { t, meta, guest = false } = options;

  /** A numbered area: the number is decorative, the section's accessible name speaks it. */
  const area = (
    number: number,
    title: string,
    className: string,
    testId: string,
    ...children: Array<Node | null>
  ): HTMLElement =>
    el(
      'section',
      {
        className: `lobby-area ${className}`,
        attrs: {
          'aria-label': t('ui.lobby_create.section', { number, title }),
          'data-testid': testId,
        },
      },
      el(
        'h2',
        { className: 'lobby-area__title' },
        el('span', {
          className: 'lobby-area__number',
          text: String(number),
          attrs: { 'aria-hidden': 'true' },
        }),
        el('span', { text: title }),
      ),
      ...children,
    );

  // --- 1 class -----------------------------------------------------------------------------------
  const classTitle = t('ui.characters.class');
  const radios: HTMLInputElement[] = [];
  const classes = el('div', {
    className: 'class-cards',
    attrs: { role: 'radiogroup', 'aria-label': classTitle },
  });
  const openingClass = openingClassOf(meta.classes);
  meta.classes.forEach((playable, index) => {
    const nameId = `lobby-class-${index}-name`;
    const descriptionId = `lobby-class-${index}-description`;
    const radio = el('input', {
      className: 'class-card__radio',
      attrs: {
        type: 'radio',
        name: 'class_id',
        value: playable.id,
        'aria-labelledby': nameId,
        'aria-describedby': descriptionId,
      },
    });
    radio.checked = playable.id === openingClass;
    if (radio.checked && options.autofocus && !guest) radio.setAttribute('data-autofocus', '');
    radio.addEventListener('change', () => {
      if (!radio.checked) return;
      road?.setClass(playable.id);
      // Resets the look to the first person of the class; the panel reports it through onChange.
      if (appearance) appearance.setClass(playable.id);
      else options.onLookChange(playable.id, {});
    });
    radios.push(radio);
    const near = () => options.onClassNear?.(playable.id);
    radio.addEventListener('focus', near);
    const card = el(
      'label',
      { className: 'class-card' },
      radio,
      classEmblem(playable.id, playable.color),
      el(
        'span',
        { className: 'class-card__text' },
        el('strong', {
          className: 'class-card__name',
          text: t(playable.nameKey),
          attrs: { id: nameId },
        }),
        el('span', {
          className: 'class-card__description',
          text: t(playable.descriptionKey),
          attrs: { id: descriptionId },
        }),
      ),
    );
    card.addEventListener('pointerenter', near);
    classes.append(card);
  });
  const selectedClass = () => radios.find((radio) => radio.checked)?.value ?? null;

  const lookNow = () => appearance?.selection() ?? {};
  const road =
    options.items && openingClass !== null
      ? createRoadView({
          t,
          items: options.items,
          classId: openingClass,
          onChange: () => options.onLookChange(selectedClass() ?? openingClass, lookNow()),
          onNear: (gear) => options.onRoadNear?.(selectedClass() ?? openingClass, lookNow(), gear),
        })
      : null;

  // --- 2 look ------------------------------------------------------------------------------------
  const appearance =
    openingClass === null || meta.appearance.slots.length === 0
      ? null
      : createAppearancePanel({
          t,
          meta,
          classId: openingClass,
          onChange: (selection) => {
            const classId = selectedClass();
            if (classId) options.onLookChange(classId, selection);
          },
        });

  // --- 3 name ------------------------------------------------------------------------------------
  const rules = nameRulesOf(meta);
  const nameTitle = t('ui.characters.name');
  const input = el('input', {
    className: 'field__input lobby-name__input',
    attrs: {
      type: 'text',
      name: 'character_name',
      autocomplete: 'off',
      spellcheck: 'false',
      maxlength: String(rules.maxLength),
      'aria-label': nameTitle,
      'aria-describedby': 'character-name-rule character-name-error',
    },
  });
  // Held sideways, a phone has no room for the heading of this area (phone-lobby.css).
  if (isPhoneMode()) {
    input.placeholder = nameTitle;
    // No words to choose from over the keyboard: a name is in no dictionary, and the row is as high as a field.
    input.setAttribute('autocorrect', 'off');
  }
  const submit = el('button', {
    className: 'button button--primary lobby-name__submit',
    text: t(guest ? 'ui.guest.enter' : 'ui.characters.create'),
    attrs: { type: 'submit', 'data-testid': 'lobby-create-submit' },
  });
  if (guest && options.autofocus) submit.setAttribute('data-autofocus', '');
  // One line that keeps its height: the rule, or in its place the error (also of the request).
  const rule = el('p', {
    className: 'lobby-name__rule',
    text: guest
      ? t('ui.guest.create_text')
      : t('ui.characters.name_hint', { min: rules.minLength, max: rules.maxLength }),
    attrs: { id: 'character-name-rule' },
  });
  const error = errorBox('lobby-name__error');
  error.id = 'character-name-error';
  const showMessage = (value: FormError | null, nameInvalid = false) => {
    showError(error, t, value);
    rule.hidden = value !== null && !guest;
    if (nameInvalid) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
  };

  const roadRow = road?.element ?? null;
  const classArea = area(
    1,
    classTitle,
    'lobby-area--class',
    'lobby-create-class',
    classes,
    roadRow,
  );
  const lookTitle = t('ui.appearance.title');
  const lookArea = appearance
    ? area(2, lookTitle, 'lobby-area--look', 'lobby-create-look', appearance.element)
    : null;
  const form = el(
    'form',
    {
      className: 'lobby__view',
      attrs: { novalidate: '', 'data-testid': 'lobby-create' },
    },
    classArea,
    lookArea,
    guest
      ? el(
          'section',
          {
            className: 'lobby-area lobby-area--name lobby-area--guest',
            attrs: { 'aria-label': t('ui.guest.enter'), 'data-testid': 'lobby-create-guest' },
          },
          rule,
          el('div', { className: 'lobby-guest__go' }, error, submit),
        )
      : area(
          appearance ? 3 : 2,
          nameTitle,
          'lobby-area--name',
          'lobby-create-name',
          el('div', { className: 'lobby-name__row' }, input, submit),
          el('div', { className: 'lobby-name__message' }, rule, error),
        ),
  );

  if (isPhoneMode() && lookArea)
    form.prepend(
      phoneCreateTabs(form, t('ui.characters.title_create'), [
        { id: 'class', label: classTitle, panel: classArea },
        { id: 'look', label: lookTitle, panel: lookArea },
      ]),
    );

  // Live feedback once the player has typed something; the server re-checks everything.
  input.addEventListener('input', () => {
    if (input.value.trim() === '') {
      showMessage(null);
      return;
    }
    const result = validateCharacterForm(input.value, selectedClass(), meta);
    const nameError = !result.ok && result.field === 'name' ? result.error : null;
    showMessage(nameError, nameError !== null);
  });

  let busy = false;
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (busy) return;
    endWriting();
    const classId = selectedClass();
    const result =
      guest && classId !== null
        ? ({ ok: true, name: '', classId } as const)
        : validateCharacterForm(input.value, classId, meta);
    if (!result.ok) {
      showMessage(result.error, result.field === 'name');
      if (result.field === 'name' && !isPhoneMode()) input.focus();
      return;
    }
    busy = true;
    submit.disabled = true;
    options.onBusy(true);
    showMessage(null);
    options
      .create(result.name, result.classId, lookNow())
      .catch((failure: unknown) => showMessage(errorOf(failure)))
      .finally(() => {
        busy = false;
        submit.disabled = false;
        options.onBusy(false);
        // A disabled button drops the focus to the page: give it back, so Enter, Tab and Esc work.
        if (document.activeElement === document.body && form.isConnected && !form.hidden) {
          (guest || isPhoneMode() ? submit : input).focus();
        }
      });
  });

  return {
    element: form,
    selectedClass,
    appearance: lookNow,
    road: () => road?.gear() ?? null,
    focus: () => (radios.find((radio) => radio.checked) ?? input).focus(),
  };
}
