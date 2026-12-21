import type { MessageParams, Translate } from '../../i18n/translator';
import type { ConnectionStatus } from '../../net/connection';
import { createCombatHud, type CombatHud } from '../combat-hud';
import { button, el, type Screen } from '../dom';
import { icon } from '../icons';
import { createProgressHud, type ProgressHud } from '../progress-hud';

export interface WorldHudOptions {
  t: Translate;
  characterName: string;
  /** M4.4: "Herní nabídka" button (the menu offers leaving the world and logging out). */
  openMenu: () => void;
  /** Attack button (M3): auto-attack the current target. */
  attack: () => void;
  /** Respawn button of the death overlay (M3). */
  respawn: () => void;
}

export interface EndedActions {
  /** "Vstoupit znovu" (after a duplicate-login kick). */
  rejoin?: () => void;
  /** "Zpět na výběr postavy". */
  back?: () => void;
}

export interface WorldHud extends Screen {
  setStatus(status: ConnectionStatus): void;
  /** i18n key of the zone name (`welcome.zone.nameKey`). */
  setZone(nameKey: string): void;
  setPlayerCount(count: number): void;
  /** Other players in the area of interest (visible players minus the own character). */
  setNearbyCount(count: number): void;
  /** Short-lived notice why a movement was refused (`move_rejected.i18nKey`). */
  showMoveRejected(i18nKey: string): void;
  /** Short-lived notice in the same line (combat rejections, kills; M3). */
  showNotice(i18nKey: string, params?: MessageParams): void;
  /** Own bars, target frame, attack button and death overlay (M3). */
  readonly combat: CombatHud;
  /** XP bar and stats panel (M4). */
  readonly progress: ProgressHud;
  /** The connection ended for good: show why and what the player can do. */
  showEnded(errorKey: string, actions: EndedActions): void;
}

/** How long a movement rejection stays on screen (ms). */
export const MOVE_NOTICE_MS = 2_500;

const STATUS_KEYS: Record<ConnectionStatus['kind'], string> = {
  connecting: 'ui.connecting',
  reconnecting: 'ui.reconnecting',
  connected: 'ui.connected',
  disconnected: 'ui.disconnected',
};

/**
 * In-world overlay: connection status, character and zone, players online and nearby, the game
 * menu button, the controls hint and short movement notices.
 */
export function createWorldHud(options: WorldHudOptions): WorldHud {
  const { t } = options;

  const statusText = el('span', { className: 'hud__status-text' });
  const status = el(
    'div',
    { className: 'hud__status', attrs: { role: 'status', 'aria-live': 'polite' } },
    el('span', { className: 'hud__dot', attrs: { 'aria-hidden': 'true' } }),
    statusText,
  );
  const zoneName = el('span', { className: 'hud__zone' });
  const playersOnline = el('span', { className: 'hud__players' });
  const playersNearby = el('span', { className: 'hud__players hud__players--nearby' });
  const info = el(
    'div',
    { className: 'hud__panel hud__info' },
    status,
    el('strong', { className: 'hud__character', text: options.characterName }),
    zoneName,
    playersOnline,
    playersNearby,
  );
  const hint = el(
    'p',
    { className: 'hud__hint' },
    document.createTextNode(t('ui.world.controls_hint')),
    el('span', { className: 'hud__hint-extra', text: t('ui.stats.open_hint') }),
  );

  // Movement notices are informational (polite), unlike connection problems (alert).
  const toast = el('div', {
    className: 'hud__panel hud__toast',
    attrs: { role: 'status', 'aria-live': 'polite' },
  });
  toast.hidden = true;
  let toastTimer: ReturnType<typeof setTimeout> | null = null;
  const clearToastTimer = () => {
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = null;
  };

  const menuButton = el(
    'button',
    {
      className: 'button button--small hud__menu-button',
      // The menu plays its own open sound.
      attrs: { type: 'button', 'aria-haspopup': 'dialog', 'data-ui-sound': 'off' },
    },
    icon('menu'),
    el('span', { text: t('ui.menu.title') }),
  );
  menuButton.addEventListener('click', options.openMenu);
  const menu = el('div', { className: 'hud__panel hud__menu' }, menuButton);

  const noticeText = el('p', { className: 'hud__notice-text' });
  const noticeActions = el('div', { className: 'hud__notice-actions' });
  const notice = el(
    'div',
    { className: 'hud__panel hud__notice', attrs: { role: 'alert' } },
    noticeText,
    noticeActions,
  );
  notice.hidden = true;

  const showNotice = (key: string | null) => {
    notice.hidden = key === null;
    noticeText.textContent = key === null ? '' : t(key);
    noticeActions.replaceChildren();
  };

  const combat = createCombatHud({ t, attack: options.attack, respawn: options.respawn });
  const progress = createProgressHud(t);
  const showToast = (text: string) => {
    clearToastTimer();
    toast.textContent = text;
    toast.hidden = false;
    toastTimer = setTimeout(() => {
      toastTimer = null;
      toast.hidden = true;
    }, MOVE_NOTICE_MS);
  };

  const element = el(
    'section',
    { className: 'screen screen--world' },
    info,
    menu,
    notice,
    toast,
    ...combat.elements,
    ...progress.elements,
    hint,
  );
  zoneName.hidden = true;
  playersOnline.hidden = true;
  playersNearby.hidden = true;

  return {
    element,
    setStatus(next) {
      status.dataset.state = next.kind;
      statusText.textContent = t(STATUS_KEYS[next.kind]);
      // Final errors are shown by showEnded (with actions); transient ones here.
      if (next.kind === 'disconnected' && next.retryInMs !== null) showNotice(next.errorKey);
      else if (next.kind !== 'disconnected') showNotice(null);
    },
    setZone(nameKey) {
      zoneName.hidden = false;
      zoneName.textContent = t(nameKey);
    },
    setPlayerCount(count) {
      playersOnline.hidden = false;
      playersOnline.textContent = t('ui.players_online', { count });
    },
    setNearbyCount(count) {
      playersNearby.hidden = false;
      playersNearby.textContent = t('ui.world.players_nearby', { count: Math.max(0, count) });
    },
    combat,
    progress,
    showMoveRejected(i18nKey) {
      showToast(t(i18nKey));
    },
    showNotice(i18nKey, params) {
      showToast(t(i18nKey, params));
    },
    destroy() {
      clearToastTimer();
    },
    showEnded(errorKey, actions) {
      showNotice(errorKey);
      if (actions.rejoin) {
        const rejoin = button(t('ui.world.rejoin'), actions.rejoin, 'button button--primary');
        noticeActions.append(rejoin);
        rejoin.focus();
      }
      if (actions.back) {
        noticeActions.append(button(t('ui.world.back_to_characters'), actions.back, 'button'));
      }
    },
  };
}
