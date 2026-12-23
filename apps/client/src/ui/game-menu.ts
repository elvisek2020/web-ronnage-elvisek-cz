/**
 * The in-world game menu on Esc (M4.4 §3.5) and the shell panels it shares with the title screen
 * (settings, about). The menu is a modal overlay: while it is open the world input is off
 * (`App.inWorld`), but the game keeps running (no pause in an MMO). Settings open as a sub-overlay
 * above it; Esc or "Zavřít" returns to the menu list.
 * M4.11 (docs/milestones/M4.11.md §6.4, ADR 0043): the separate "Ovládání" panel and its menu item
 * are gone; the key bindings and control options are the settings tab Ovládání
 * (`openShellPanel('settings', …, { tab: 'controls' })` opens it directly).
 * M4.15 (docs/milestones/M4.15.md §4): „Správa hry“ and „Nahlásit chybu“ open above the menu too,
 * so closing them returns to it; the „Správa hry“ item follows the role while the menu is open.
 */
import type { GameAudio } from '../audio/types';
import type { Translate } from '../i18n/translator';
import type { SettingsStore } from '../settings/settings-store';
import { createAboutPanel } from './about-panel';
import type { ClientSystem } from '../desktop/client-system';
import { createDesktopLine } from './desktop-app/desktop-entry';
import type { DesktopOffer } from './desktop-app/desktop-model';
import type { AccountSettings } from '../account-settings/contracts';
import { el, type Screen } from './dom';
import type { Fullscreen, InstallHint } from './fullscreen';
import { icon, type IconName } from './icons';
import { bindMenuKeys, type OverlayHandle, type OverlayHost, type OverlayVariant } from './overlay';
import { createSettingsPanel } from './settings/settings-panel';
import type { SettingsTabId } from './settings/settings-tabs';

export type ShellPanel = 'settings' | 'about';

/** M4.11: options of `openShellPanel`. */
export interface ShellPanelOptions {
  /** Settings only: the tab shown first (default: the tab last shown in this page session). */
  tab?: SettingsTabId;
}

export interface ShellPanelContext {
  t: Translate;
  overlays: OverlayHost;
  settings: SettingsStore;
  /** M4.15: state of the sound in the Zvuk tab. */
  audio: GameAudio;
  /** M4.16: full screen and the hint about an own window (Grafika); absent = not shown. */
  fullscreen?: Fullscreen;
  installHint?: InstallHint | null;
  /** M4.16: whether the settings follow the account now (footer). */
  accountSettings?: Pick<AccountSettings, 'state' | 'onState'>;
  /** Client build version for the about panel. */
  version: string;
  /** ADR 0054: the desktop app in the about panel; `open` shows its own panel. */
  desktop?: { client: ClientSystem; offer: DesktopOffer | null; open: () => void };
}

const PANEL_TITLES: Record<ShellPanel, string> = {
  settings: 'ui.settings.title',
  about: 'ui.about.title',
};

/** Opens a shell panel in an overlay; the panel is destroyed when the overlay closes. */
export function openShellPanel(
  kind: ShellPanel,
  context: ShellPanelContext,
  variant: OverlayVariant,
  options: ShellPanelOptions = {},
): OverlayHandle {
  const { t } = context;
  let handle: OverlayHandle | null = null;
  const close = () => handle?.close();
  let panel: Screen;
  switch (kind) {
    case 'settings':
      panel = createSettingsPanel({
        t,
        store: context.settings,
        audio: context.audio,
        close,
        ...(context.fullscreen ? { fullscreen: context.fullscreen } : {}),
        installHint: context.installHint ?? null,
        ...(context.accountSettings ? { accountSettings: context.accountSettings } : {}),
        ...(options.tab ? { initialTab: options.tab } : {}),
      });
      // The overlay dialog already draws the card (W2's host modifier).
      panel.element.classList.add('settings--embedded');
      break;
    case 'about':
      panel = createAboutPanel({
        t,
        version: context.version,
        desktopLine:
          context.desktop &&
          createDesktopLine({
            ...context.desktop,
            t,
            open: () => {
              close(); // the focus goes back to „O hře“, the next panel returns it there
              context.desktop?.open();
            },
          }),
        close,
      });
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
  item.addEventListener('click', () => {
    // Safari does not focus a clicked button; a dialog opened from here returns the focus to it.
    item.focus();
    onClick();
  });
  return item;
}

/** M4.10: the staff-only „Správa hry“ entry of the game menu. */
function adminItem(label: string, onClick: () => void): HTMLButtonElement {
  const item = menuItem(label, 'admin', onClick);
  item.setAttribute('data-testid', 'menu-admin');
  return item;
}

export interface GameMenuOptions extends ShellPanelContext {
  /** "Opustit svět": back to the character list. */
  leave: () => void;
  /** "Odhlásit se". */
  logout: () => void;
  /** P1: "Nahlásit chybu" (opens the bug report dialog above the menu). */
  reportBug: () => void;
  /** M4.10: „Správa hry“ above „Nahlásit chybu“ (opens the admin panel above the menu). */
  admin: () => void;
  /** `chat_status.role` is gm/admin: the „Správa hry“ item is shown. */
  staff: boolean;
  /** After the menu closed (any way: Esc, Pokračovat, scrim, navigation). */
  onClosed: () => void;
}

export interface GameMenu {
  /** M4.15: the role changed: shows or hides „Správa hry“. */
  setStaff(staff: boolean): void;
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
  const admin = adminItem(t('ui.admin.menu_item'), options.admin);
  admin.hidden = !options.staff;
  const items = [
    resume,
    menuItem(t('ui.menu.settings'), 'gear', panel('settings')),
    admin,
    menuItem(t('ui.bug_report.menu_item'), 'info', options.reportBug),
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
  return {
    close,
    setStaff(staff) {
      // The panel a demotion closed gave the focus back to its item.
      if (!staff && document.activeElement === admin) resume.focus();
      admin.hidden = !staff;
    },
  };
}
