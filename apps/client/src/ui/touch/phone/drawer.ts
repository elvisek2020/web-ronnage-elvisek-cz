/**
 * One button at the top left of a phone instead of the row of the menu and the buttons of the windows (docs/modules/client-phone.md). Those
 * are not made twice: they move into the drawer as they are, so what they show and do stays theirs, and whatever a feature adds to
 * the row later is in here as well. The button shows when something in it waits: a full bag or a quest to hand in.
 */
import { isPhoneMode } from '../../../input/phone-mode';
import { el } from '../../dom';
import type { TouchPart } from '../part';
import { pressable } from '../press';
import { phoneIcon } from './icons';

const WORDS = [
  ['[data-testid="hud-menu-character"]', 'ui.character_window.title'],
  ['[data-testid="hud-menu-skills"]', 'ui.hud_menu.skills'],
  ['[data-testid="hud-menu-quests"]', 'ui.hud_menu.quests'],
  ['[data-testid="hud-menu-map"]', 'ui.hud_menu.map'],
  ['[data-testid="hud-menu-button"]', 'ui.phone.game_menu'],
  ['.sound-button', 'ui.sound.label'],
  ['.party-entry', 'ui.party.title'],
] as const;

/** What the buttons in the drawer say about themselves (ui/hud-menu.ts). */
const WAITING = '.hud-menu__fill--full, .hud-menu__ready:not([hidden])';
/** How often they are asked (ms). */
const LOOK_MS = 500;

export const phoneDrawer: TouchPart = (ctx) => {
  if (!isPhoneMode()) return {};
  const { t } = ctx;
  const screen = ctx.hud.element;
  const row = screen.querySelector('.hud__toprow');
  const windows = ctx.hud.hudMenu.element;
  const button = el(
    'button',
    {
      className: 'phone-menu',
      attrs: {
        type: 'button',
        'data-testid': 'phone-menu',
        'data-hud-solid': '',
        'aria-label': t('ui.phone.menu'),
        title: t('ui.phone.menu'),
        'aria-expanded': 'false',
      },
    },
    phoneIcon('menu'),
  );
  const drawer = el('div', {
    className: 'phone-drawer',
    attrs: { 'data-testid': 'phone-drawer', 'data-hud-solid': '' },
  });
  drawer.append(windows, ...(row ? [row] : []));
  // The words under the drawings (`attr(data-word)` in the sheet): those of the buttons are for a tooltip.
  for (const [selector, key] of WORDS)
    drawer.querySelector<HTMLElement>(selector)?.setAttribute('data-word', t(key));
  drawer.hidden = true;
  const show = (open: boolean) => {
    drawer.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
  };
  pressable(button, () => show(drawer.hidden !== false));
  // Whatever was chosen in it, it has done its work.
  drawer.addEventListener('click', (event) => {
    // The sound shows on the button itself whether it is on.
    if (event.target instanceof Element && event.target.closest('.sound-button')) return;
    show(false);
  });
  const away = (event: PointerEvent) => {
    if (drawer.hidden || !(event.target instanceof Node)) return;
    if (!drawer.contains(event.target) && !button.contains(event.target)) show(false);
  };
  window.addEventListener('pointerdown', away, true);
  screen.append(button, drawer);
  let looked = Number.NEGATIVE_INFINITY;
  let waits = false;
  return {
    frame(nowMs) {
      if (nowMs - looked < LOOK_MS) return;
      looked = nowMs;
      const next = drawer.querySelector(WAITING) !== null;
      if (next === waits) return;
      waits = next;
      button.classList.toggle('is-waiting', waits);
      button.setAttribute('aria-label', t(waits ? 'ui.phone.menu_waits' : 'ui.phone.menu'));
    },
    died() {
      show(false);
      // The chat gives way (phone-lanes.css) and the keyboard goes with it: only „Probudit se“ counts now.
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    },
    dispose() {
      window.removeEventListener('pointerdown', away, true);
      button.remove();
      drawer.remove();
    },
  };
};
