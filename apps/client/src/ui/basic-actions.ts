/**
 * M4.18 (docs/milestones/M4.18.md §8, ADR 0072): attack and sit are no skills. They stand in their own small
 * group left of the action bar, in the look of the window buttons on its right (`hud-menu.ts`, styles/hud-layout.css
 * `.hud-menu`), and carry the key really bound to them as a cap. Never dragged, moved or removed; a click does what
 * the key does. The states are those of the old bar slots (`basicSlotModel`). Styles: styles/basic-actions.css.
 */
import type { Translate } from '../i18n/translator';
import { primaryKeyText, type KeyBindings } from '../input/keymap';
import { basicSlotModel, type ActionBarState } from './action-bar';
import { actionArt } from './art-icon';
import { el } from './dom';
import { ariaKeyShortcut } from './hud-menu';
import './styles/hud-layout.css';
import './styles/basic-actions.css';

export type BasicActionId = 'attack' | 'sit';

/** Buttons in DOM (= reading) order. */
export const BASIC_ACTIONS: readonly BasicActionId[] = ['attack', 'sit'];

export interface BasicActionModel {
  id: BasicActionId;
  /** `ui.basics.attack`, `.sit` or, seated, `.stand`. */
  labelKey: string;
  /** Why it cannot be used, or that it runs; null = nothing to say. */
  statusKey: string | null;
  disabled: boolean;
  /** The auto-attack runs / the character sits. */
  active: boolean;
  /** `aria-pressed` (sit), null = no toggle. */
  pressed: boolean | null;
  /** Vector icon that stands in for the painted one; also picks the weapon. */
  style: 'melee' | 'cast';
}

export function basicActionModel(state: ActionBarState, id: BasicActionId): BasicActionModel {
  const { disabled, active, pressed, statusKey } = basicSlotModel(state, id);
  const labelKey =
    id === 'attack' ? 'ui.basics.attack' : active ? 'ui.basics.stand' : 'ui.basics.sit';
  return { id, labelKey, statusKey, disabled, active, pressed, style: state.attackStyle };
}

/** Tooltip: „Útok (E)“ and, when there is something to say, the status on a second line. */
export function basicActionTooltip(
  t: Translate,
  model: Pick<BasicActionModel, 'labelKey' | 'statusKey'>,
  keyText: string | null,
): string {
  const label = t(model.labelKey);
  const head = keyText === null ? label : t('ui.hud_menu.tooltip', { label, key: keyText });
  return model.statusKey === null ? head : `${head}\n${t(model.statusKey)}`;
}

export interface BasicActionsOptions {
  t: Translate;
  attack: () => void;
  toggleSit: () => void;
}

export interface BasicActions {
  readonly element: HTMLElement;
  /** Key caps, tooltips and `aria-keyshortcuts` from the key registry. */
  setKeys(bindings: KeyBindings): void;
  /** States from the state of the bar (cheap; only changed attributes are written). */
  render(state: ActionBarState): void;
}

interface View {
  button: HTMLButtonElement;
  cap: HTMLElement;
  tip: HTMLElement;
  art: HTMLElement | null;
  style: string;
  keyText: string | null;
  model: BasicActionModel | null;
}

export function createBasicActions(options: BasicActionsOptions): BasicActions {
  const { t } = options;
  const run: Readonly<Record<BasicActionId, () => void>> = {
    attack: options.attack,
    sit: options.toggleSit,
  };
  const element = el('div', {
    className: 'hud-menu basics',
    attrs: { role: 'group', 'aria-label': t('ui.basics.label'), 'data-testid': 'basic-actions' },
  });
  const views = new Map<BasicActionId, View>();
  for (const id of BASIC_ACTIONS) {
    const cap = el('span', {
      className: 'hud-menu__key basics__key',
      attrs: { 'aria-hidden': 'true' },
    });
    cap.hidden = true;
    const tip = el('span', {
      className: 'hud-menu__tip basics__tip',
      attrs: { role: 'tooltip', 'aria-hidden': 'true' },
    });
    const button = el(
      'button',
      {
        className: `hud-menu__button basics__button basics__button--${id}`,
        attrs: { type: 'button', 'data-testid': `basic-${id}` },
      },
      cap,
      tip,
    );
    // Like the slots and the window buttons: a pointer click never keeps the focus.
    button.addEventListener('mousedown', (event) => event.preventDefault());
    button.addEventListener('click', (event) => {
      if (event.detail > 0) button.blur();
      if (views.get(id)?.model?.disabled !== true) run[id]();
    });
    views.set(id, { button, cap, tip, art: null, style: '', keyText: null, model: null });
    element.append(button);
  }

  const setText = (node: HTMLElement, text: string) => {
    if (node.textContent !== text) node.textContent = text;
  };
  const setAttr = (node: HTMLElement, name: string, value: string | null) => {
    if (value === null) node.removeAttribute(name);
    else if (node.getAttribute(name) !== value) node.setAttribute(name, value);
  };

  function write(view: View): void {
    const { model, button } = view;
    if (!model) return;
    if (view.style !== model.style) {
      view.style = model.style;
      view.art?.remove();
      view.art = actionArt(model.id, model.style, 'basics__icon');
      button.prepend(view.art);
    }
    setAttr(button, 'aria-label', t(model.labelKey));
    setAttr(button, 'aria-description', model.statusKey && t(model.statusKey));
    setAttr(button, 'aria-disabled', String(model.disabled));
    setAttr(button, 'aria-pressed', model.pressed === null ? null : String(model.pressed));
    button.classList.toggle('basics__button--disabled', model.disabled);
    button.classList.toggle('basics__button--active', model.active);
    setText(view.tip, basicActionTooltip(t, model, view.keyText));
  }

  return {
    element,
    setKeys(bindings) {
      const unbound = t('ui.keybind.unbound');
      for (const [id, view] of views) {
        const text = primaryKeyText(bindings, id, t);
        view.keyText = text === unbound ? null : text;
        setText(view.cap, view.keyText ?? '');
        view.cap.hidden = view.keyText === null;
        const code = bindings[id].find((slot) => slot !== null) ?? null;
        setAttr(view.button, 'aria-keyshortcuts', ariaKeyShortcut(code));
        write(view);
      }
    },
    render(state) {
      for (const [id, view] of views) {
        view.model = basicActionModel(state, id);
        write(view);
      }
    },
  };
}
