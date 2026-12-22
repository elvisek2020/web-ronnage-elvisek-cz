/**
 * M4.11 (docs/milestones/M4.11.md §4, ADR 0043): window buttons next to the action bar. Round 3
 * of the polish: four square sockets in their own bronze box a small gap right of the bar (inside
 * `.combat-hud`, so it moves with the cluster), styled like the bar itself (key in the top-right
 * corner like the slot numbers) but smaller and iron-dark inside, so they never read as more skill
 * slots: Inventář (gold rim, the player asked for it), Postava, Dovednosti and Mapa (a compass). A
 * click calls the same `App` toggles as the keys (I, C, K, M); each button shows its bound key
 * (unbound = no key) and has the game's own tooltip ("Inventář (I)", CSS on hover and keyboard
 * focus, no native `title`); both follow
 * rebinding. The inventory button also shows how full the bag is ("12/40", `setBagFill`).
 * `aria-pressed` mirrors the open panel. Styles in styles/hud-layout.css.
 */
import type { Translate } from '../i18n/translator';
import { primaryKeyText, type KeyActionId, type KeyBindings } from '../input/keymap';
import { el } from './dom';
import { icon, type IconName } from './icons';
import './styles/hud-layout.css';

export type HudMenuItemId = 'inventory' | 'character' | 'skills' | 'map';

/** Buttons in DOM (= reading) order: Inventář, Postava / Dovednosti, Mapa. */
export const HUD_MENU_ITEMS: readonly HudMenuItemId[] = ['inventory', 'character', 'skills', 'map'];

/** Key action of each button (tooltip text, `aria-keyshortcuts`). */
export const HUD_MENU_KEY_ACTIONS: Readonly<Record<HudMenuItemId, KeyActionId>> = {
  inventory: 'inventory',
  character: 'character',
  skills: 'skill_book',
  map: 'map',
};

/** Icon of each button (own drawings in icons.ts). */
export const HUD_MENU_ICONS: Readonly<Record<HudMenuItemId, IconName>> = {
  inventory: 'bag',
  character: 'person',
  skills: 'book',
  // Round 2: a compass, the folded map looked like the open book next to it.
  map: 'compass',
};

/** Label key of each button (`ui.hud_menu.<id>`). */
export function hudMenuLabelKey(id: HudMenuItemId): string {
  return `ui.hud_menu.${id}`;
}

/** Tooltip of a button: "Inventář (I)"; without a bound key only the label. */
export function hudMenuTooltip(t: Translate, labelKey: string, keyText: string | null): string {
  const label = t(labelKey);
  return keyText === null ? label : t('ui.hud_menu.tooltip', { label, key: keyText });
}

/**
 * `aria-keyshortcuts` value of a key code (`KeyboardEvent.code`): letters and digits as the key
 * they type, function keys as named; anything else (punctuation, numpad, mouse-like codes) has no
 * reliable key name, so the attribute is left out (null).
 */
export function ariaKeyShortcut(code: string | null): string | null {
  if (code === null) return null;
  const letter = /^Key([A-Z])$/.exec(code);
  if (letter) return letter[1] ?? null;
  const digit = /^Digit([0-9])$/.exec(code);
  if (digit) return digit[1] ?? null;
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) return code;
  return null;
}

/** Bag fill text of the inventory button ("12/40"); '' = hidden (no inventory or no bag). */
export function bagFillText(fill: { used: number; total: number } | null): string {
  if (fill === null || !Number.isFinite(fill.total) || !(fill.total > 0)) return '';
  const total = Math.round(fill.total);
  const used = Number.isFinite(fill.used) ? Math.max(0, Math.min(Math.round(fill.used), total)) : 0;
  return `${used}/${total}`;
}

export interface HudMenuOptions {
  t: Translate;
  /** A button was clicked (the `App` toggles the panel). */
  activate: (id: HudMenuItemId) => void;
}

export interface HudMenu {
  readonly element: HTMLElement;
  /** Badges, tooltips and `aria-keyshortcuts` from the key registry ("Inventář (I)"). */
  setKeys(bindings: KeyBindings): void;
  /** Bag fill on the inventory button ("12/40"); null hides it (no inventory yet). */
  setBagFill(fill: { used: number; total: number } | null): void;
  /** `aria-pressed` and `.hud-menu__button--open` of one button. */
  setOpen(id: HudMenuItemId, open: boolean): void;
  /** The button element (tests, focus handling). */
  button(id: HudMenuItemId): HTMLButtonElement;
}

export function createHudMenu(options: HudMenuOptions): HudMenu {
  const { t } = options;
  const element = el('nav', {
    className: 'hud-menu',
    attrs: { 'aria-label': t('ui.hud_menu.label'), 'data-testid': 'hud-menu' },
  });
  const buttons = new Map<HudMenuItemId, HTMLButtonElement>();
  const badges = new Map<HudMenuItemId, HTMLElement>();
  const tips = new Map<HudMenuItemId, HTMLElement>();
  const fill = el('span', { className: 'hud-menu__fill', attrs: { 'aria-hidden': 'true' } });
  fill.hidden = true;
  let fillText = '';
  for (const id of HUD_MENU_ITEMS) {
    const label = t(hudMenuLabelKey(id));
    const badge = el('span', { className: 'hud-menu__key', attrs: { 'aria-hidden': 'true' } });
    const tip = el('span', {
      className: 'hud-menu__tip',
      text: label,
      attrs: { role: 'tooltip', 'aria-hidden': 'true' },
    });
    const node = el(
      'button',
      {
        className: `hud-menu__button hud-menu__button--${id}`,
        attrs: {
          type: 'button',
          'aria-label': label,
          'aria-pressed': 'false',
          'data-testid': `hud-menu-${id}`,
          // The inventory panel plays its own open / close sounds.
          ...(id === 'inventory' ? { 'data-ui-sound': 'off' } : {}),
        },
      },
      icon(HUD_MENU_ICONS[id], 'icon hud-menu__icon'),
      el('span', { className: 'hud-menu__label', text: label }),
      badge,
      id === 'inventory' ? fill : null,
      tip,
    );
    // A pointer click must not keep the focus (Space would press it again and world keys must
    // keep working, like the action bar slots); keyboard users still reach it with Tab.
    node.addEventListener('mousedown', (event) => event.preventDefault());
    node.addEventListener('click', (event) => {
      options.activate(id);
      // `detail` 0 = keyboard activation (Enter / Space): the focus stays for the next press.
      if (event.detail > 0) node.blur();
    });
    buttons.set(id, node);
    badges.set(id, badge);
    tips.set(id, tip);
    element.append(node);
  }
  const buttonOf = (id: HudMenuItemId): HTMLButtonElement => {
    const node = buttons.get(id);
    if (!node) throw new Error(`hud menu button ${id}`);
    return node;
  };

  return {
    element,
    setKeys(bindings) {
      const unbound = t('ui.keybind.unbound');
      for (const id of HUD_MENU_ITEMS) {
        const action = HUD_MENU_KEY_ACTIONS[id];
        const text = primaryKeyText(bindings, action, t);
        const node = buttonOf(id);
        const keyText = text === unbound ? null : text;
        const tip = tips.get(id);
        if (tip) tip.textContent = hudMenuTooltip(t, hudMenuLabelKey(id), keyText);
        const badge = badges.get(id);
        if (badge) {
          badge.textContent = keyText ?? '';
          badge.hidden = keyText === null;
        }
        const code = bindings[action].find((slot): slot is string => slot !== null) ?? null;
        const shortcut = ariaKeyShortcut(code);
        if (shortcut === null) node.removeAttribute('aria-keyshortcuts');
        else node.setAttribute('aria-keyshortcuts', shortcut);
      }
    },
    setBagFill(next) {
      const text = bagFillText(next);
      // Called every world frame: touch the DOM only on a change.
      if (text === fillText) return;
      fillText = text;
      fill.hidden = text === '';
      fill.textContent = text;
      fill.classList.toggle('hud-menu__fill--full', next !== null && next.used >= next.total);
    },
    setOpen(id, open) {
      const node = buttonOf(id);
      const value = String(open);
      if (node.getAttribute('aria-pressed') === value) return;
      node.setAttribute('aria-pressed', value);
      node.classList.toggle('hud-menu__button--open', open);
    },
    button: buttonOf,
  };
}
