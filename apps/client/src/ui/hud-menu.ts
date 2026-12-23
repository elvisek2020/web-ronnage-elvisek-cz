/**
 * M4.11 (docs/milestones/M4.11.md §4, ADR 0043): window buttons next to the action bar. Round 3
 * of the polish: square sockets in their own bronze box a small gap right of the bar (inside
 * `.combat-hud`, so it moves with the cluster), styled like the bar itself (key in the top-right
 * corner like the slot numbers) but smaller and iron-dark inside, so they never read as more skill
 * slots. M4.14 (ADR 0047): three of them, Postava (the one window with stats, figure and bag; gold
 * rim), Dovednosti and Mapa (a compass); M6.1 adds Úkoly (a scroll, badge = quests to hand in)
 * between the last two. A click opens or closes the same windows as the keys (C and
 * I, K, M); each button shows its bound key (unbound = no key) and has the game's own tooltip
 * ("Postava a inventář (C, I)", CSS on hover and keyboard focus, no native `title`; M4.13: above the
 * vitals row, which spans the buttons too); both follow rebinding. The character button also shows
 * how full the bag is ("12/40", `setBagFill`).
 * `aria-pressed` mirrors the open panel. Styles in styles/hud-layout.css.
 */
import type { Translate } from '../i18n/translator';
import { primaryKeyText, type KeyActionId, type KeyBindings } from '../input/keymap';
import { el } from './dom';
import { icon, type IconName } from './icons';
import './styles/hud-layout.css';

export type HudMenuItemId = 'character' | 'skills' | 'quests' | 'map';

/** Buttons in DOM (= reading) order: Postava, Dovednosti, Úkoly, Mapa. */
export const HUD_MENU_ITEMS: readonly HudMenuItemId[] = ['character', 'skills', 'quests', 'map'];

/**
 * Key actions of each button (tooltip text, `aria-keyshortcuts`); the badge shows the first one.
 * `C` and `I` open the same window (M4.14).
 */
export const HUD_MENU_KEY_ACTIONS: Readonly<Record<HudMenuItemId, readonly KeyActionId[]>> = {
  character: ['character', 'inventory'],
  skills: ['skill_book'],
  quests: ['quest_journal'],
  map: ['map'],
};

/** Icon of each button (own drawings in icons.ts). */
export const HUD_MENU_ICONS: Readonly<Record<HudMenuItemId, IconName>> = {
  character: 'person',
  skills: 'book',
  quests: 'scroll',
  // Round 2: a compass, the folded map looked like the open book next to it.
  map: 'compass',
};

/** Label key of each button (`ui.hud_menu.<id>`; the character window names both its parts). */
export function hudMenuLabelKey(id: HudMenuItemId): string {
  return id === 'character' ? 'ui.character_window.menu_label' : `ui.hud_menu.${id}`;
}

/** Tooltip of a button: "Postava a inventář (C, I)"; without a bound key only the label. */
export function hudMenuTooltip(
  t: Translate,
  labelKey: string,
  keyTexts: readonly string[],
): string {
  const label = t(labelKey);
  return keyTexts.length === 0
    ? label
    : t('ui.hud_menu.tooltip', { label, key: keyTexts.join(', ') });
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

/** Bag fill text of the character button ("12/40"); '' = hidden (no inventory or no bag). */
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
  /** Badges, tooltips and `aria-keyshortcuts` from the key registry ("Mapa (M)"). */
  setKeys(bindings: KeyBindings): void;
  /** Bag fill on the character button ("12/40"); null hides it (no inventory yet). */
  setBagFill(fill: { used: number; total: number } | null): void;
  /** M6.1: number on the button „Úkoly“ (quests to hand in), 0 hides it. */
  setReadyQuests(count: number): void;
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
  const ready = el('span', { className: 'hud-menu__ready', attrs: { 'aria-hidden': 'true' } });
  ready.hidden = true;
  let readyCount = 0;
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
          // These windows play their own open / close sounds.
          ...(id === 'character' || id === 'quests' ? { 'data-ui-sound': 'off' } : {}),
        },
      },
      icon(HUD_MENU_ICONS[id], 'icon hud-menu__icon'),
      el('span', { className: 'hud-menu__label', text: label }),
      badge,
      id === 'character' ? fill : id === 'quests' ? ready : null,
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
        const actions = HUD_MENU_KEY_ACTIONS[id];
        const texts = actions.map((action) => primaryKeyText(bindings, action, t));
        const node = buttonOf(id);
        const tip = tips.get(id);
        if (tip) {
          const bound = texts.filter((text) => text !== unbound);
          tip.textContent = hudMenuTooltip(t, hudMenuLabelKey(id), bound);
        }
        const badge = badges.get(id);
        const first = texts[0] ?? unbound;
        if (badge) {
          badge.textContent = first === unbound ? '' : first;
          badge.hidden = first === unbound;
        }
        const shortcuts = actions
          .map((action) => ariaKeyShortcut(bindings[action].find((slot) => slot !== null) ?? null))
          .filter((shortcut) => shortcut !== null);
        if (shortcuts.length === 0) node.removeAttribute('aria-keyshortcuts');
        else node.setAttribute('aria-keyshortcuts', shortcuts.join(' '));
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
    setReadyQuests(count) {
      if (count === readyCount) return;
      readyCount = count;
      ready.hidden = count <= 0;
      ready.textContent = String(count);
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
