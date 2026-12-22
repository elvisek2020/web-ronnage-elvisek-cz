/**
 * The in-world game menu on Esc (M4.4 §3.5) and the shell panels it shares with the title screen
 * (settings, controls, about). The menu is a modal overlay: while it is open the world input is
 * off (`App.inWorld`), but the game keeps running (no pause in an MMO). Settings and controls
 * open as sub-overlays above it; Esc or "Zavřít" returns to the menu list.
 */
import type { GameAudio } from '../audio/types';
import type { Translate } from '../i18n/translator';
import type { SettingsStore } from '../settings/settings-store';
import { createAboutPanel } from './about-panel';
import { createControlsPanel } from './controls-panel';
import { el, type Screen } from './dom';
import { icon, type IconName } from './icons';
import { bindMenuKeys, type OverlayHandle, type OverlayHost, type OverlayVariant } from './overlay';
import { createSettingsPanel } from './settings/settings-panel';

export type ShellPanel = 'settings' | 'controls' | 'about';

export interface ShellPanelContext {
  t: Translate;
  overlays: OverlayHost;
  settings: SettingsStore;
  /** Client build version for the about panel. */
  version: string;
}

const PANEL_TITLES: Record<ShellPanel, string> = {
  settings: 'ui.settings.title',
  controls: 'ui.controls.title',
  about: 'ui.about.title',
};

/** Opens a shell panel in an overlay; the panel is destroyed when the overlay closes. */
export function openShellPanel(
  kind: ShellPanel,
  context: ShellPanelContext,
  variant: OverlayVariant,
): OverlayHandle {
  const { t } = context;
  let handle: OverlayHandle | null = null;
  const close = () => handle?.close();
  let panel: Screen;
  switch (kind) {
    case 'settings':
      panel = createSettingsPanel({ t, store: context.settings, close });
      // The overlay dialog already draws the card (W2's host modifier).
      panel.element.classList.add('settings--embedded');
      break;
    case 'controls': {
      const { controls } = context.settings.get();
      panel = createControlsPanel({
        t,
        close,
        bindings: controls.bindings,
        clickAttack: controls.clickAttack,
      });
      break;
    }
    case 'about':
      panel = createAboutPanel({ t, version: context.version, close });
      break;
  }
  handle = context.overlays.open({
    content: panel.element,
    label: t(PANEL_TITLES[kind]),
    variant,
    onClose: () => panel.destroy?.(),
  });
  return handle;
}

/** One big icon + label button (title menu, game menu). */
export function menuItem(
  label: string,
  iconName: IconName,
  onClick: () => void,
  primary = false,
): HTMLButtonElement {
  const item = el(
    'button',
    {
      className: primary ? 'menu-item menu-item--primary' : 'menu-item',
      attrs: { type: 'button' },
    },
    icon(iconName, 'icon menu-item__icon'),
    el('span', { className: 'menu-item__label', text: label }),
  );
  item.addEventListener('click', onClick);
  return item;
}

export interface GameMenuOptions extends ShellPanelContext {
  audio: GameAudio;
  /** "Opustit svět": back to the character list. */
  leave: () => void;
  /** "Odhlásit se". */
  logout: () => void;
  /** P1: "Nahlásit chybu" (the app closes the menu and opens the bug report dialog). */
  reportBug?: () => void;
  /** After the menu closed (any way: Esc, Pokračovat, scrim, navigation). */
  onClosed: () => void;
}

export interface GameMenu {
  close(): void;
}

export function openGameMenu(options: GameMenuOptions): GameMenu {
  const { t, audio } = options;
  let handle: OverlayHandle | null = null;
  const close = () => handle?.close();
  const panel = (kind: ShellPanel) => () => openShellPanel(kind, options, 'center');

  const resume = menuItem(t('ui.menu.resume'), 'play', close, true);
  resume.setAttribute('data-autofocus', '');
  // These play menu_close themselves (via onClosed).
  resume.setAttribute('data-ui-sound', 'off');
  const items = [
    resume,
    menuItem(t('ui.menu.settings'), 'gear', panel('settings')),
    menuItem(t('ui.menu.controls'), 'keyboard', panel('controls')),
    ...(options.reportBug
      ? [menuItem(t('ui.bug_report.menu_item'), 'info', options.reportBug)]
      : []),
    menuItem(t('ui.menu.leave'), 'door', options.leave),
    menuItem(t('ui.menu.logout'), 'logout', options.logout),
  ];
  const list = el(
    'nav',
    { className: 'game-menu__list', attrs: { 'aria-label': t('ui.menu.title') } },
    ...items,
  );
  const unbindKeys = bindMenuKeys(list, () => items);
  const element = el(
    'section',
    { className: 'game-menu' },
    el('h2', { className: 'game-menu__title', text: t('ui.menu.title') }),
    list,
    el(
      'footer',
      { className: 'game-menu__footer' },
      el('p', { className: 'game-menu__note', text: t('ui.menu.running_note') }),
      el('p', { className: 'game-menu__hint', text: t('ui.menu.close_hint') }),
    ),
  );

  handle = options.overlays.open({
    content: element,
    label: t('ui.menu.title'),
    variant: 'menu',
    onClose: () => {
      unbindKeys();
      audio.ui('menu_close');
      options.onClosed();
    },
  });
  audio.ui('menu_open');
  return { close };
}
