/**
 * Title screen (M4.4 §3.2): logo slot, a left vertical menu of big icon buttons (Hrát /
 * Pokračovat, Nastavení, O hře, Odhlásit se; M4.11: "Ovládání" is a settings tab now, ADR 0043),
 * round sound and graphics-quality toggles
 * in the top-right corner and a keyboard hint bar at the bottom. Sits on the title backdrop.
 * M4.15: the sound toggle is the shared `ui/sound-button.ts` (muted / waiting for a click / on).
 * M4.9 (docs/milestones/M4.9.md §5.7): "Přihlášený účet: …" sits at the bottom under the menu, below
 * the hint bar's row (shell.css `.title__account`).
 * „Novinky“ (ui/news-panel.ts) sit in the bottom-right corner right above the version of the game.
 * ADR 0054: „Stáhnout aplikaci“ under the menu (ui/desktop-app/desktop-entry.ts), only with an offer.
 */
import type { GameAudio } from '../../audio/types';
import type { Translate } from '../../i18n/translator';
import {
  needsReload,
  nextQualityPreset,
  type ClientSettings,
  type SettingsStore,
} from '../../settings';
import { createLogo } from '../backdrop';
import type { DesktopEntry } from '../desktop-app/desktop-entry';
import { el, showError, type Screen } from '../dom';
import type { FormError } from '../forms';
import type { ShellPanel } from '../game-menu';
import { menuItem } from '../menu-item';
import { icon, type IconName } from '../icons';
import { bindMenuKeys } from '../overlay';
import { createSoundButton } from '../sound-button';

export type TitleMenuItemId = 'play' | 'continue' | 'register' | 'settings' | 'about' | 'logout';

export interface TitleMenuItem {
  id: TitleMenuItemId;
  labelKey: string;
  icon: IconName;
  /** The highlighted first item (autofocus). */
  primary: boolean;
}

/** Menu items by sign-in state: Hrát when signed out, Pokračovat + Odhlásit se when signed in. G1: a guest also Založit účet. */
export function titleMenuItems(signedIn: boolean, guest = false): TitleMenuItem[] {
  const items: TitleMenuItem[] = [
    signedIn
      ? { id: 'continue', labelKey: 'ui.title.continue', icon: 'play', primary: true }
      : { id: 'play', labelKey: 'ui.title.play', icon: 'play', primary: true },
    ...(guest
      ? [{ id: 'register', labelKey: 'ui.guest.register', icon: 'scroll', primary: false } as const]
      : []),
    { id: 'settings', labelKey: 'ui.title.settings', icon: 'gear', primary: false },
    { id: 'about', labelKey: 'ui.title.about', icon: 'info', primary: false },
  ];
  if (signedIn) {
    items.push({ id: 'logout', labelKey: 'ui.title.logout', icon: 'logout', primary: false });
  }
  return items;
}

/** M4.9: the bottom-left account line (i18n key + params), null when signed out. */
export function titleAccountLine(
  signedIn: boolean,
  email: string | null,
): { key: 'ui.title.signed_in_as'; params: { email: string } } | null {
  return signedIn && email ? { key: 'ui.title.signed_in_as', params: { email } } : null;
}

/** Keyboard hints of the bottom bar: [keys key, label key]. */
export const TITLE_HINTS = [
  ['ui.title.hint_navigate_keys', 'ui.title.hint_navigate'],
  ['ui.title.hint_confirm_keys', 'ui.title.hint_confirm'],
  ['ui.title.hint_back_keys', 'ui.title.hint_back'],
] as const;

/** How long the "after reload" note of the quality toggle stays visible (ms). */
const TOGGLE_NOTE_MS = 5_000;

export interface TitleScreenOptions {
  t: Translate;
  /** A session exists: Pokračovat and Odhlásit se instead of Hrát. */
  signedIn: boolean;
  email: string | null;
  /** G1: the account is one of a guest: his character stands where the address of a player is. */
  guest?: { register: () => void; name: Promise<string | null> } | null;
  /** Shown under the menu (e.g. the server was unreachable while restoring the session). */
  notice?: FormError | null;
  settings: SettingsStore;
  /** M4.15: state of the sound for the round toggle. */
  audio: GameAudio;
  /** Hrát / Pokračovat. */
  play: () => void;
  /** Asks first (`ui/logout-dialog.ts`). */
  logout: () => void;
  openPanel: (panel: ShellPanel) => void;
  /** P1.2: the app's maintenance note (ui/maintenance-note.ts), placed under the menu. */
  maintenanceNote?: HTMLElement | null;
  /** M6.7: how an iPad puts the game on its home screen (`ui/touch/install-note.ts`), null = nothing to say. */
  installNote?: HTMLElement | null;
  /** ADR 0054: the quiet entry of the desktop app, last in the menu, and its note under it. */
  desktopEntry?: DesktopEntry | null;
}

export function createTitleScreen(options: TitleScreenOptions): Screen {
  const { t, settings } = options;
  const guest = options.guest ?? null;

  const actions: Record<TitleMenuItemId, () => void> = {
    play: options.play,
    continue: options.play,
    register: () => guest?.register(),
    settings: () => options.openPanel('settings'),
    about: () => options.openPanel('about'),
    logout: options.logout,
  };
  const buttons = titleMenuItems(options.signedIn, guest !== null).map((item) => {
    const button = menuItem(t(item.labelKey), item.icon, actions[item.id], item.primary);
    button.dataset.item = item.id;
    if (item.primary) button.setAttribute('data-autofocus', '');
    return button;
  });
  const menu = el(
    'nav',
    { className: 'title__menu', attrs: { 'aria-label': t('ui.title.menu_label') } },
    ...buttons,
    options.desktopEntry?.element,
  );
  const unbindKeys = bindMenuKeys(menu, () => {
    const desktop = options.desktopEntry?.control();
    return desktop ? [...buttons, desktop] : buttons;
  });

  const account = titleAccountLine(options.signedIn, options.email);
  const accountText = account ? t(account.key, account.params) : '';
  // M4.9: bottom-left corner (ellipsis for long addresses; the full text in the tooltip).
  const signedInLine =
    account || guest
      ? el('p', { className: 'title__account', text: accountText, attrs: { title: accountText } })
      : null;
  void guest?.name.then((name) => {
    if (signedInLine && name !== null)
      signedInLine.title = signedInLine.textContent = t('ui.guest.playing_as', { name });
  });
  const news = el(
    'button',
    { className: 'title__news', attrs: { type: 'button' } },
    icon('sparkle', 'icon title__news-icon'),
    el('span', { text: t('ui.news.button') }),
  );
  news.addEventListener('click', () => options.openPanel('news'));
  const notice = el('p', { className: 'title__notice', attrs: { role: 'status' } });
  showError(notice, t, options.notice ?? null);

  // Round toggles (top right): sound on/off (master mute) and the graphics quality preset.
  const sound = createSoundButton({ t, audio: options.audio, settings, variant: 'round' });
  const qualityDots = el(
    'span',
    { className: 'round-toggle__dots', attrs: { 'aria-hidden': 'true' } },
    el('span', { className: 'round-toggle__dot' }),
    el('span', { className: 'round-toggle__dot' }),
    el('span', { className: 'round-toggle__dot' }),
  );
  const quality = el(
    'button',
    { className: 'round-toggle round-toggle--quality', attrs: { type: 'button' } },
    icon('sparkle', 'icon round-toggle__icon'),
    qualityDots,
  );
  const toggleNote = el('p', { className: 'title__toggle-note', attrs: { role: 'status' } });
  toggleNote.hidden = true;
  let noteTimer: ReturnType<typeof setTimeout> | null = null;
  const clearNoteTimer = () => {
    if (noteTimer) clearTimeout(noteTimer);
    noteTimer = null;
  };

  const render = (current: ClientSettings) => {
    const preset = current.graphics.quality;
    const qualityLabel = t('ui.title.quality_toggle', {
      quality: t(`ui.settings.quality_${preset}`),
    });
    quality.setAttribute('aria-label', qualityLabel);
    quality.title = qualityLabel;
    quality.dataset.quality = preset;
  };

  quality.addEventListener('click', () => {
    const current = settings.get();
    const next = nextQualityPreset(current.graphics.quality);
    settings.set({ ...current, graphics: { ...current.graphics, quality: next } });
    clearNoteTimer();
    toggleNote.hidden = !needsReload(settings.loaded.graphics.quality, next);
    toggleNote.textContent = toggleNote.hidden ? '' : t('ui.settings.reload_note');
    if (!toggleNote.hidden) {
      noteTimer = setTimeout(() => {
        noteTimer = null;
        toggleNote.hidden = true;
      }, TOGGLE_NOTE_MS);
    }
  });
  render(settings.get());
  const unsubscribe = settings.subscribe(render);

  const hints = el('footer', {
    className: 'hintbar',
    attrs: { 'aria-label': t('ui.title.hints_label') },
  });
  for (const [keysKey, labelKey] of TITLE_HINTS) {
    const keys = t(keysKey)
      .split(/\s+/)
      .filter((key) => key.length > 0)
      .map((key) => el('kbd', { className: 'kbd', text: key }));
    hints.append(
      el(
        'span',
        { className: 'hintbar__item' },
        ...keys,
        el('span', { className: 'hintbar__label', text: t(labelKey) }),
      ),
    );
  }

  const element = el(
    'section',
    { className: 'screen screen--shell title' },
    el('header', { className: 'title__brand' }, createLogo(t, 'large')),
    el(
      'div',
      { className: 'title__main' },
      menu,
      options.maintenanceNote ?? null,
      options.installNote ?? null,
      notice,
      options.desktopEntry?.note ?? null,
    ),
    el('div', { className: 'title__toggles' }, sound.element, quality, toggleNote),
    hints,
    signedInLine,
    news,
  );
  return {
    element,
    destroy() {
      unbindKeys();
      sound.destroy();
      unsubscribe();
      clearNoteTimer();
    },
  };
}
