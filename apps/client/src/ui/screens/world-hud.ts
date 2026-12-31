import type { MessageParams, Translate } from '../../i18n/translator';
import type { PlayerActions } from '../../input/player-actions';
import type { ConnectionStatus } from '../../net/connection';
import { renderCatalog } from '../../render/assets/catalog';
import { attackStyleOf } from '../action-bar';
import { createCombatHud, type CombatHud } from '../combat-hud';
import { createDragLayer, type DragLayer, type DragPayload } from '../drag';
import { button, el, type Screen } from '../dom';
import type { HudMenu, HudMenuItemId } from '../hud-menu';
import { icon } from '../icons';
import { noticeMsOf } from '../notice-time';
import { createProgressHud, type ProgressHud } from '../progress-hud';
// M4.11: top-left column (menu button + status box), its layout tokens and the window buttons.
import '../styles/hud-layout.css';
import { RELOAD_KEY } from './message-screen';

export interface WorldHudOptions {
  t: Translate;
  characterName: string;
  /** M4.4: "Herní nabídka" button (the menu offers leaving the world). */
  openMenu: () => void;
  /** What the buttons of the HUD order: attack, sit or stand (M4.8), and for fingers the rest (M6.7). */
  actions: PlayerActions;
  /** Respawn button of the death overlay (M3). */
  respawn: () => void;
  /**
   * M4.8.1: class of the character; its `appearance.attack_anim` (render catalog) picks the
   * attack slot icon (sword for melee, staff for casters). Missing = sword.
   */
  classId?: string;
  /** M7: a bar slot (0-based) was clicked (`App.useHotbarSlot`). */
  activateSlot?: (slot: number) => void;
  /** M7: right click on a bar slot: clear it. */
  clearSlot?: (slot: number) => void;
  /** M7: a skill book row or another slot was dropped onto a bar slot. */
  dropOnSlot?: (slot: number, payload: DragPayload) => void;
  /** M7: number of bar slots (`balance.skills.hotbar_slots`). */
  slots?: number;
  /** M4.11: a window button next to the action bar was clicked (character, skills, …). */
  openWindow?: (id: HudMenuItemId) => void;
}

export interface EndedActions {
  /** "Vstoupit znovu" (after a duplicate-login kick). */
  rejoin?: () => void;
  /** "Zpět na výběr postavy". */
  back?: () => void;
  /** "Načíst novou verzi": only a new page helps. An icon on a home screen has no reload of its own. */
  reload?: () => void;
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
  showNotice(i18nKey: string, params?: MessageParams, ms?: number): void;
  /**
   * Own HP/MP gauges and action bar (M4.8.1; M4.9 10 slots; M4.11 horizontal bars and window
   * buttons), target frame and death overlay (M3).
   */
  readonly combat: CombatHud;
  /** M4.16: dragging for the bar, the skill book and the character window (one per world visit). */
  readonly drag: DragLayer;
  /** XP bar (M4) and the level beside the name in the status box. */
  readonly progress: ProgressHud;
  /** M4.11: the window buttons right of the action bar (part of the bottom cluster). */
  readonly hudMenu: HudMenu;
  /**
   * M4.11 `settings.interface.showStatus`: shows or hides the top-left status box. Hidden, it
   * stays a (visually hidden) live region, and the menu button shows a dot while the connection
   * is not `connected`.
   */
  setStatusBoxVisible(visible: boolean): void;
  /** The connection ended for good: show why and what the player can do. */
  showEnded(errorKey: string, actions: EndedActions): void;
  /** M4.5: places the orientation HUD (compass, minimap, banner; below the overlays). */
  mountNav(element: HTMLElement): void;
  /** M4.5: run pill from `run_state`; null hides it (before the first message). */
  setRunState(state: { run: boolean; locked: boolean } | null): void;
  /** M6.7: what the run pill says, at once and after every change, for a button in its place. Returns how to end it. */
  watchRun(view: (pill: RunPill | null) => void): () => void;
  /** M6.7: the buttons of the left thumb, first in the row of the run pill (`.hud__meta`). */
  mountStance(element: HTMLElement): void;
  /** M4.16: „Monitor výkonu“ at the bottom left, between the run pill and the chat. */
  mountMonitor(element: HTMLElement): void;
  /**
   * M4.6: places the first-steps guide panel. Its slot sits in the left column (`.hud__left`)
   * above the M4.7 chat slot: the column runs from below the top-left column (M4.11
   * `--topleft-bottom`) down to the run pill, the
   * chat keeps its height at the bottom and the guide card gets the rest (it
   * scrolls inside when the window is short), so the two never overlap. The compass (top centre),
   * the minimap (right) stay clear.
   */
  mountTutorial(element: HTMLElement): void;
  /** D1: behind the own name and level in the status box. */
  mountIdentity(element: HTMLElement): void;
  /** M4.6 dev-only: badge of the simulated latency (`?lag=<ms>`); null hides it. */
  setLagBadge(ms: number | null): void;
  /**
   * M4.7: places the chat panel (bottom of the left column `.hud__left`, above the run pill,
   * below the guide slot).
   */
  mountChat(element: HTMLElement): void;
  /**
   * P1.2: places the maintenance countdown banner and the "Probíhá údržba" screen (a full-screen
   * layer above the other HUD widgets; ui/maintenance-banner.ts, ui/maintenance-screen.ts).
   */
  mountMaintenance(...elements: HTMLElement[]): void;
  /** M5: places the loot toasts („Získáno: …“, above the bottom bars; ui/inventory/loot-toast.ts). */
  mountLootToasts(element: HTMLElement): void;
  /** M7: places the skill book panel (right side, left of the minimap column). */
  mountSkillBook(element: HTMLElement): void;
  /** M4.14: places the character window layer (bottom right above the vitals row, ADR 0047). */
  mountCharacterWindow(element: HTMLElement): void;
  /** M6: the shade behind the dialogue and trade windows: over the world, under every widget. */
  mountScrim(element: HTMLElement): void;
  /**
   * M5.1: places the invasion banner and the reward card (top centre right below the compass,
   * stacked below the P1.2 maintenance banner; ui/event-hud.ts, styles/events.css).
   */
  mountEvents(...elements: HTMLElement[]): void;
  /**
   * M4.15: adds a small widget to the top-left row, right of „Herní nabídka“ (the sound button,
   * then the staff „SUPER“ badge). Widgets keep the row's height (34 px, styles/hud-layout.css
   * `.hud__toprow`) and enable pointer events themselves.
   */
  mountTopRow(element: HTMLElement): void;
  /** M6.1: the column under the minimap: waystone panel, then the tracked quests (quest-hud.css). */
  readonly rightColumn: HTMLElement;
  /** M6.1: the tracked quests, last in the right column. */
  mountTracker(element: HTMLElement): void;
  /** M6.1: the lane of finished quests at the top centre, above the windows; takes no click. */
  mountMoments(element: HTMLElement): void;
}

export type RunPill = 'walking' | 'running' | 'locked';

/** M4.5: run pill state: `locked` wins while the intent is on (ADR 0016). */
export function runPillState(state: { run: boolean; locked: boolean }): RunPill {
  if (!state.run) return 'walking';
  return state.locked ? 'locked' : 'running';
}

/** M4.19: a whole sentence that came without the player doing anything. */
export const LONG_NOTICE_MS = 9_000;

const STATUS_KEYS: Record<ConnectionStatus['kind'], string> = {
  connecting: 'ui.connecting',
  reconnecting: 'ui.reconnecting',
  connected: 'ui.connected',
  disconnected: 'ui.disconnected',
  // P1.2: the maintenance screen explains it; the status line just names it.
  maintenance: 'ui.maintenance.screen_title',
};

/**
 * In-world overlay: connection status, character (name and level) and zone, players online and
 * nearby, the game menu button and short movement notices (M4.9: no controls hint line). M4.11: the menu button and
 * the status box share one top-left column (`.hud__topleft`); the box can be hidden.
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
  const progress = createProgressHud(t);
  const identity = el(
    'div',
    { className: 'hud__identity' },
    el('strong', { className: 'hud__character', text: options.characterName }),
    progress.level,
  );
  const info = el(
    'div',
    { className: 'hud__panel hud__info' },
    status,
    identity,
    zoneName,
    playersOnline,
    playersNearby,
  );
  // M4.5: run pill (bottom left; the response went to „Monitor výkonu“ in M4.16). M4.9: the controls hint line under them is gone (the
  // controls overview stays in Nastavení → Ovládání).
  const runPill = el('span', {
    className: 'hud__run',
    attrs: { 'aria-live': 'off' },
  });
  runPill.hidden = true;
  let runShown: RunPill | null = null;
  const runViews = new Set<(pill: RunPill | null) => void>();
  // M4.6 dev-only badge of the simulated latency (`?lag=<ms>`).
  const lagBadge = el('span', { className: 'hud__lag' });
  lagBadge.hidden = true;
  const meta = el('div', { className: 'hud__meta' }, runPill, lagBadge);
  const navSlot = el('div', { className: 'hud__nav' });
  const tutorialSlot = el('div', { className: 'hud__tutorial' });
  // M4.7: chat panel slot (ui/chat/chat-panel.ts).
  const chatSlot = el('div', { className: 'hud__chat' });
  // Merge M4.6 + M4.7: one left column, guide above the chat, so the panels share the space
  // instead of overlapping on short windows (hud.css `.hud__left`).
  const leftColumn = el('div', { className: 'hud__left' }, tutorialSlot, chatSlot);
  // M5: loot toast slot (the toasts position themselves, inventory.css `.loot-toasts`).
  const lootSlot = el('div', { className: 'hud__loot' });
  // M5.1: invasion banner + reward card (below the compass, under the maintenance banner).
  const eventsSlot = el('div', { className: 'hud__events' });
  // P1.2: maintenance banner + screen, last so the screen covers every other widget.
  const maintenanceSlot = el('div', { className: 'hud__maintenance' });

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

  // M4.11: the connection dot on the menu button while the status box is hidden.
  const menuStatus = el('span', {
    className: 'hud__menu-status',
    attrs: { 'aria-hidden': 'true' },
  });
  menuStatus.hidden = true;
  const menuTitle = t('ui.menu.title');
  const menuButton = el(
    'button',
    {
      className: 'button button--small hud__menu-button',
      // The menu plays its own open sound. The label may be visually hidden on narrow windows
      // (M4.11, styles/hud-layout.css), the accessible name stays.
      attrs: {
        type: 'button',
        'aria-haspopup': 'dialog',
        'aria-label': menuTitle,
        'data-ui-sound': 'off',
        'data-testid': 'hud-menu-button',
      },
    },
    icon('menu'),
    el('span', { className: 'hud__menu-label', text: menuTitle }),
    menuStatus,
  );
  menuButton.addEventListener('click', options.openMenu);
  const menu = el('div', { className: 'hud__panel hud__menu' }, menuButton);
  // M4.11 (ADR 0043): menu button top-left with the status box under it; the minimap owns the
  // top-right corner (styles/nav.css).
  // M4.15: the menu button shares its row with small widgets (`mountTopRow`).
  const topRow = el('div', { className: 'hud__toprow' }, menu);
  const topLeft = el('div', { className: 'hud__topleft' }, topRow, info);
  let statusBoxVisible = true;
  let connection: ConnectionStatus['kind'] | null = null;
  const syncMenuStatus = () => {
    const show = !statusBoxVisible && connection !== null && connection !== 'connected';
    menuStatus.hidden = !show;
    if (show && connection !== null) {
      menuStatus.dataset.state = connection;
      menuButton.title = t('ui.status_box.menu_status', { status: t(STATUS_KEYS[connection]) });
    } else {
      menuButton.removeAttribute('title');
    }
  };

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

  const element = el('section', {
    className: 'screen screen--world',
    attrs: { 'data-status-box': 'on' },
  });
  const drag = createDragLayer({ t, host: element });
  const combat = createCombatHud({
    t,
    attack: options.actions.attack,
    respawn: options.respawn,
    toggleSit: options.actions.toggleSit,
    actions: options.actions,
    attackStyle: attackStyleOf(options.classId, renderCatalog()?.classes),
    ...(options.activateSlot ? { activateSlot: options.activateSlot } : {}),
    ...(options.clearSlot ? { clearSlot: options.clearSlot } : {}),
    ...(options.dropOnSlot ? { dropOnSlot: options.dropOnSlot } : {}),
    drag,
    ...(options.slots ? { slots: options.slots } : {}),
    ...(options.openWindow ? { openWindow: options.openWindow } : {}),
  });
  // M7: the skill book panel slot.
  const skillBookSlot = el('div', { className: 'hud__skills-slot' });
  // M4.14: the character window layer (it positions itself, ui/character-window).
  const characterSlot = el('div', { className: 'hud__character' });
  // M6.1: waystone panel and tracked quests; finished quests.
  const rightColumn = el('div', { className: 'hud__right' });
  const momentsSlot = el('div', { className: 'hud__moments' });
  const showToast = (text: string, i18nKey: string, ms = noticeMsOf(text)) => {
    clearToastTimer();
    toast.dataset.notice = i18nKey; // M6.1: the wreath of a finished quest names a new level itself
    toast.textContent = text;
    toast.hidden = false;
    toastTimer = setTimeout(() => {
      toastTimer = null;
      toast.hidden = true;
    }, ms);
  };

  element.append(
    topLeft,
    notice,
    toast,
    ...combat.elements,
    ...progress.elements,
    meta,
    navSlot,
    leftColumn,
    rightColumn,
    lootSlot,
    skillBookSlot,
    characterSlot,
    eventsSlot,
    momentsSlot,
    // P1.2: last, the maintenance screen covers every other widget.
    maintenanceSlot,
  );
  zoneName.hidden = true;
  playersOnline.hidden = true;
  playersNearby.hidden = true;

  return {
    element,
    setStatus(next) {
      status.dataset.state = next.kind;
      statusText.textContent = t(STATUS_KEYS[next.kind]);
      connection = next.kind;
      syncMenuStatus();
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
    drag,
    progress,
    hudMenu: combat.hudMenu,
    setStatusBoxVisible(visible) {
      statusBoxVisible = visible;
      element.dataset.statusBox = visible ? 'on' : 'off';
      info.classList.toggle('hud__info--off', !visible);
      syncMenuStatus();
    },
    showMoveRejected(i18nKey) {
      showToast(t(i18nKey), i18nKey);
    },
    showNotice(i18nKey, params, ms) {
      showToast(t(i18nKey, params), i18nKey, ms);
    },
    destroy() {
      clearToastTimer();
      drag.destroy();
    },
    mountNav(navElement) {
      navSlot.replaceChildren(navElement);
    },
    mountChat(chatElement) {
      chatSlot.replaceChildren(chatElement);
    },
    mountMaintenance(...elements) {
      maintenanceSlot.replaceChildren(...elements);
    },
    mountLootToasts(toastsElement) {
      lootSlot.replaceChildren(toastsElement);
    },
    mountSkillBook(bookElement) {
      skillBookSlot.replaceChildren(bookElement);
    },
    mountTopRow(widget) {
      topRow.append(widget);
    },
    mountCharacterWindow(windowElement) {
      characterSlot.replaceChildren(windowElement);
    },
    rightColumn,
    mountTracker(tracker) {
      rightColumn.append(tracker);
    },
    mountMoments(moments) {
      momentsSlot.replaceChildren(moments);
    },
    mountScrim(scrim) {
      element.prepend(scrim);
    },
    mountEvents(...elements) {
      eventsSlot.replaceChildren(...elements);
    },
    setRunState(state) {
      const pill = state && runPillState(state);
      runPill.hidden = pill === null;
      runShown = pill;
      for (const view of runViews) view(pill);
      if (pill === null) return;
      runPill.dataset.state = pill;
      runPill.textContent = t(`ui.run.${pill}`);
    },
    watchRun(view) {
      runViews.add(view);
      view(runShown);
      return () => void runViews.delete(view);
    },
    mountStance(stance) {
      meta.prepend(stance);
    },
    mountMonitor(monitor) {
      meta.after(monitor);
    },
    mountTutorial(tutorialElement) {
      tutorialSlot.replaceChildren(tutorialElement);
    },
    mountIdentity(words) {
      identity.append(words);
    },
    setLagBadge(ms) {
      lagBadge.hidden = ms === null;
      lagBadge.textContent = ms === null ? '' : t('ui.steer.lag_active', { ms });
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
      if (actions.reload) {
        noticeActions.append(button(t(RELOAD_KEY), actions.reload, 'button button--primary'));
      }
    },
  };
}
