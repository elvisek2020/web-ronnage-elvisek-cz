/**
 * M4.10 (docs/milestones/M4.10.md §8.5, ADR 0037) and M4.12 (docs/milestones/M4.12.md §7 and
 * „Round 1“, ADR 0045; docs/modules/client-admin.md): the in-game admin menu „Správa hry“ for staff
 * (gm, admin; role from `chat_status`). A modal overlay (Esc, the close button, the scrim or `F10`
 * close it) with a fixed height (only the tab body scrolls); the header holds the title, the result
 * line of the last command (one line, never a row of its own) and „Zavřít“; the focus starts on the
 * first tab (←/→ switch tabs). Nine tabs, eight for a gm:
 * - Hráči: `who` on open and „Obnovit“ (never polled) → the `gm_who` table; every row's actions
 *   stay on ONE line: „Sankce…“ (opens the chooser with mute/unmute, kick, ban by the rank rule) |
 *   teleport, summon, „Dát předmět…“ (always last, at the right edge). The lookup (`player_lookup` →
 *   `gm_player`, works for offline characters) shows a card „Hráč mimo hru: Jméno“ with state chips,
 *   the sanction history (source „GM Jméno“ / „konzole (CLI)“) and actions; on top the card „Hosté“ (G1, `guests-card.ts`);
 * - Uživatelé (U1, admin only, `accounts-panel.ts`, `accounts-tab.ts`): `accounts_list` → `gm_accounts`, `account_show` → `gm_account`,
 *   `account_items` → `gm_account_items`; nothing of it outlives the open panel;
 * - Super režim (M4.15, `super-tab.ts`): the three switches of the own character's test mode
 *   (`super_mode`); they show the server's `super_state`, handed over by the app (`setSuper`);
 * - Zpětná vazba: the inbox of bug reports and ideas (`bug_reports_list` → `gm_bug_reports`, `bug_report_show` /
 *   `bug_report_mark` → `gm_bug_report`), list/detail split, filters with counts, „Zobrazeno N z M“
 *   + „Načíst starší“, ↑/↓ between reports; the detail shows the description first, then the
 *   context (zone and area by name), the technical details folded; the new count is the tab badge;
 * - Oznámení: `announce {text}`;
 * - Události: invasions from `__ADMIN_CATALOG__` (start; stop on the heading row), XP factor;
 * - Úkoly (`quests-panel.ts`, `quests-tab.ts`): every quest of the client's own catalog, read only, no command;
 * - Boti (M4.19, `bots-tab.ts`): `bots_watch` while the tab is on screen (or a load test runs) → `gm_bots`;
 * - Údržba (admin only; a gm sees why): `maintenance_announce {inS, reason?}` / `maintenance_cancel`.
 * Round 2 (docs/milestones/M4.12.md §16): Oznámení and Údržba show their history
 * (`announce_history` → `gm_announcements`, `maintenance_history` → `gm_maintenance_history`, asked
 * once per opening when the tab is first shown and after a successful change); the header result
 * clears on a tab change and fades after `ADMIN_RESULT_OK_MS` / `ADMIN_RESULT_ERROR_MS`; rows of the
 * same or a higher role show „Chráněno rolí“; the sanction history is a table.
 * Every action is a `gm_command` sent through the chat net path (the server re-checks the role,
 * audits before the effect and answers `gm_result`); the panel queues its commands ≥
 * `ADMIN_SEND_GAP_MS` apart and shows the answer inline. The read-only commands
 * (`ADMIN_QUIET_GM_COMMANDS`) are not echoed into the chat and do not overwrite the result line on
 * success. One self-contained button and form system (`.admin-btn`, `.admin-form`, admin.css). The
 * rules are pure in `admin/admin-model.ts`, `admin-sanctions.ts` and `admin-bugs.ts`; this file is
 * DOM glue. Untrusted texts (report descriptions, user agents, reasons) only via `textContent`.
 */
import './admin.css';
import type { AdminCatalog, ItemCatalog, WorldGuide } from '@ronnage/content-schema';
import {
  ACCOUNTS_GM_COMMAND_NAMES,
  CHAT_LIMITS,
  GM_BUG_REPORT_FILTERS,
  MAINTENANCE_REASONS,
  bugReportViewPath,
  SUPER_STATE_OFF,
  type AccountRole,
  type GmBugReportDetail,
  type GmBugReportFilter,
  type GmBugReportStatus,
  type GmAnnouncementsMessage,
  type GmBotsMessage,
  type GmBotsReport,
  type GmBugReportSummary,
  type GmCommandPayload,
  type GmGuestsMessage,
  type GmMaintenanceHistoryMessage,
  type GmPlayerMessage,
  type GmResultMessage,
  type GmWhoEntry,
  type GmWhoMessage,
  type MaintenanceReason,
  type ServerNoticeMessage,
  type SuperStateMessage,
} from '@ronnage/protocol';
import { characterNameKey } from '@ronnage/shared';
import {
  BUG_MARK_KEYS,
  INITIAL_BUG_INBOX,
  nextNewAfterMark,
  bugBadgeCount,
  bugCategoryKey,
  bugDetailActions,
  bugFilterLabel,
  bugFilterTotal,
  bugNeighbour,
  bugPlace,
  bugStatusKey,
  bugViewRows,
  firstPageRequest,
  inboxAfterPage,
  inboxAfterReport,
  inboxDisabled,
  inboxSelecting,
  inboxWithFilter,
  inboxWithoutReport,
  isRowDimmed,
  nextPageRequest,
  toGmBugReport,
  toGmBugReports,
  type BugInbox,
} from '../../admin/admin-bugs';
import { toGmGuests } from '../../admin/admin-guests';
import { superModeCommand, superResultText } from '../../admin/super-mode';
import {
  maintenanceEntryState,
  maintenancePresetsOf,
  maintenanceStateText,
  toGmAnnouncements,
  toGmMaintenanceHistory,
} from '../../admin/admin-history';
import {
  ADMIN_MAINTENANCE_MAX_MINUTES,
  ADMIN_PENDING_TIMEOUT_MS,
  ADMIN_RESULT_ERROR_MS,
  ADMIN_RESULT_OK_MS,
  ADMIN_TABS,
  AdminCommandQueue,
  AdminPendingResults,
  announceText,
  chainsOf,
  invasionsOf,
  isMutedAt,
  isOwnRow,
  isQuietCommand,
  isStaffRole,
  maintenanceAllowed,
  maintenanceLeadS,
  parseXpFactor,
  rowSlots,
  sortWhoRows,
  tabsOf,
  toAdminGmResult,
  toGmWho,
  whoStatus,
  type AdminRowAction,
  type AdminTab,
  type AdminToolSlot,
} from '../../admin/admin-model';
import {
  actorText,
  durationLabel,
  isBannedAt,
  isMutedUntilAt,
  lookupActions,
  lookupBanText,
  lookupMuteText,
  lookupName,
  sanctionRow,
  toGmPlayer,
  type AdminLookupAction,
} from '../../admin/admin-sanctions';
import type { EventStore } from '../../events/event-store';
import { toGmBots, toGmBotsReports } from '../../net/bots-messages';
import type { MessageParams, Translate } from '../../i18n/translator';
import { itemDisplayName } from '../../inventory/item-catalog';
import { bakedWorldGuide } from '../../world-guide';
import { bannerAfterNotice, HIDDEN_BANNER, type BannerState } from '../maintenance-model';
import { el } from '../dom';
import type { OverlayHandle, OverlayHost } from '../overlay';
import { ACCOUNTS_MESSAGES, createAccountsPanel, type AccountsPanel } from './accounts-panel';
import {
  accountOf,
  GUEST_BAN_KEY,
  openBanDialog,
  openConfirmDialog,
  openGiveDialog,
  openKickDialog,
  openMuteDialog,
  openSanctionsDialog,
  openUnbanDialog,
  sanctionVariant,
  type DialogContext,
  type DialogTarget,
  type SanctionChoice,
} from './admin-dialogs';
import {
  adminButton,
  adminInput,
  adminSelect,
  chipGroup,
  selectBox,
  setTitle,
  copyableValue,
  errorLine,
  formField,
  formRow,
  keepFocus,
  muted,
  showError,
  tx,
  withUnit,
} from './admin-dom';
import { createBotsTab } from './bots-tab';
import { createGuestsCard } from './guests-card';
import { createQuestsPanel } from './quests-panel';
import { createSuperSwitches } from './super-switches';
import { createSuperTab } from './super-tab';

/** The part of a Colyseus room the panel listens to (`gm_who`, `gm_result`, M4.12 data). */
export interface AdminRoom {
  onMessage<T>(type: string, callback: (payload: T) => void): unknown;
}

export interface AdminMenuOptions {
  t: Translate;
  overlays: OverlayHost;
  /** Sends one `gm_command` (`ChatController.gm`); false = not sent. */
  send: (payload: GmCommandPayload) => boolean;
  /** The own character's name (own row). */
  ownName: string;
  /** `__ADMIN_CATALOG__` (invasions, XP factor cap, duration presets); null outside a Vite build. */
  catalog: AdminCatalog | null;
  /** `__ITEM_CATALOG__` (item picker, item names in results). */
  items: ItemCatalog | null;
  /** `__GM_CONTEXT_MUTE_MINUTES__` (mute preset when the catalog has none), null = none. */
  quickMuteMinutes: number | null;
  /** The client's event store (`EventHud.store`). */
  events: EventStore | null;
  /** Epoch ms (tests pass a fixed clock). */
  now?: () => number;
  /**
   * Zone areas for the place of a bug report („Městečko Lipovec (Zelená úžlabina)“); default the
   * baked `__WORLD_GUIDE__` (null under Vitest).
   */
  guide?: WorldGuide | null;
  /** M4.19: real players in the zone, the own character included (null = not known). */
  players?: () => number | null;
  /**
   * M4.19: how a load test ended, for the chat (it stays there); `panelOpen` false = the player is in the
   * world and has to be told there as well.
   */
  announce?: (i18nKey: string, params: MessageParams, panelOpen: boolean) => void;
}

export interface AdminMenu {
  readonly isOpen: boolean;
  /** Last role from `chat_status`. */
  readonly role: AccountRole;
  /** `chat_status` changed: a player (demotion) closes the panel. */
  setRole(role: AccountRole): void;
  /** The current zone room (`ZoneConnection.onRoom`), null when gone. */
  setRoom(room: AdminRoom | null): void;
  /** Every `server_notice` (maintenance status of the Údržba tab). */
  notice(notice: ServerNoticeMessage): void;
  /** M4.15: the test mode of the own character (`super_state`; all off in a new room). */
  setSuper(state: SuperStateMessage): void;
  /** Its three switches for the top row of the HUD, hidden from whoever is not staff. */
  readonly superSwitches: HTMLElement;
  /** Opens the panel (M4.15: on `tab`; an open panel switches to it). */
  open(tab?: AdminTab): void;
  close(): void;
  toggle(): void;
  destroy(): void;
}

/** M4.19: how many `gm_bots` without a test we wait for its report. */
const BOTS_REPORT_WAIT = 5;

const MESSAGE_GM_EVENT = /^event\.[a-z0-9_]+\.name$/u;

/** Round 4: ids of the tab ↔ panel links, unique per built panel. */
let panelSeq = 0;

/**
 * Round 4: the tab a key moves to from `from` (←/→ wrap around, Home/End = first/last), null for
 * any other key.
 */
export function tabAfterKey(
  from: AdminTab,
  key: string,
  tabs: readonly AdminTab[] = ADMIN_TABS,
): AdminTab | null {
  const last = tabs.length - 1;
  const index = tabs.indexOf(from);
  const target =
    key === 'ArrowRight'
      ? (index + 1) % tabs.length
      : key === 'ArrowLeft'
        ? (index + last) % tabs.length
        : key === 'Home'
          ? 0
          : key === 'End'
            ? last
            : -1;
  return target < 0 ? null : (tabs[target] ?? null);
}

/** Successful commands after which the players table (and an open lookup card) is asked again. */
const SANCTION_COMMANDS: ReadonlySet<string> = new Set(['ban', 'unban', 'mute', 'unmute', 'kick']);
const isAccountsCommand = (cmd: string) =>
  (ACCOUNTS_GM_COMMAND_NAMES as readonly string[]).includes(cmd);

export function createAdminMenu(options: AdminMenuOptions): AdminMenu {
  const { t } = options;
  const now = options.now ?? Date.now;
  const queue = new AdminCommandQueue();
  const pending = new AdminPendingResults();
  let role: AccountRole = 'player';
  let room: AdminRoom | null = null;
  let who: GmWhoMessage | null = null;
  /** G1: the door for guests as the server said last. */
  let guests: GmGuestsMessage | null = null;
  let lookup: GmPlayerMessage | null = null;
  /** Name key of the character the lookup card waits for (null = no card wanted). */
  let lookupWanted: string | null = null;
  /** Account the card waits for when it was asked for exactly (null = whoever owns the name). */
  let lookupAccount: string | null = null;
  let inbox: BugInbox = INITIAL_BUG_INBOX;
  let inboxDisabledText: string | null = null;
  let maintenance: BannerState = HIDDEN_BANNER;
  /** Round 2: history of the Oznámení / Údržba tabs (null = not asked yet in this opening). */
  let announcements: GmAnnouncementsMessage | null = null;
  let maintenanceHistory: GmMaintenanceHistoryMessage | null = null;
  /** Tabs whose history was asked in this opening (asked once, refreshed after a change). */
  const historyAsked = new Set<AdminTab>();
  let handle: OverlayHandle | null = null;
  let view: PanelView | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let destroyed = false;
  let unsubscribeEvents: (() => void) | null = null;
  /** Round 3: the report just marked read/resolved; its answer opens the next new report. */
  let advanceFrom: string | null = null;
  /** Round 4: the tab on screen (its history is asked again after a new room). */
  let shownTab: AdminTab | null = null;
  /** M4.19: the tab „Boti“: what the server said last and whether it is asked to go on. */
  let bots: GmBotsMessage | null = null;
  let botsReports: readonly GmBotsReport[] | null = null;
  let botsWatched = false;
  /** A load test was running in the last `gm_bots`, its report has not come yet. */
  let botsTest = false;
  /** `gm_bots` without the test since then. */
  let botsAfterTest = 0;
  /** M4.15: the last `super_state` and the timer that unlocks the switches without an answer. */
  let superState: SuperStateMessage = SUPER_STATE_OFF;
  let superTimer: ReturnType<typeof setTimeout> | null = null;

  // --- super mode in the HUD ------------------------------------------------------------------
  const superSwitches = createSuperSwitches(t, options.catalog?.superSpeedFactor ?? null, (id) =>
    command(superModeCommand(id, null, superState)),
  );
  /** The tab and the HUD show the same state. */
  const renderSuper = () => {
    view?.renderSuper();
    superSwitches.render({
      isStaff: isStaffRole(role),
      state: superState,
      isAsked: (id) => {
        const asksIt = (payload: GmCommandPayload) =>
          payload.cmd === 'super_mode' && payload[id] !== undefined;
        return queue.some(asksIt) || pending.some(asksIt, now());
      },
    });
  };

  // --- sending ------------------------------------------------------------------------------

  const pump = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    const next = queue.next(now());
    if (next) {
      if (options.send(next)) pending.sent(next.cmd, now(), next);
      view?.showPending();
      if (next.cmd === 'super_mode') superSent();
    }
    const wait = queue.nextDueInMs(now());
    if (wait !== null) timer = setTimeout(pump, Math.max(wait, 16));
  };

  const command = (payload: GmCommandPayload) => {
    if (destroyed || !isStaffRole(role)) return;
    queue.enqueue(payload);
    view?.showPending();
    if (payload.cmd === 'super_mode') renderSuper();
    pump();
    if (payload.cmd.startsWith('bots_')) view?.renderBots();
  };

  /** M4.15: the switches unlock with the answer, or when the server never answered. */
  const superSent = () => {
    renderSuper();
    if (superTimer) clearTimeout(superTimer);
    superTimer = setTimeout(() => {
      superTimer = null;
      renderSuper();
    }, ADMIN_PENDING_TIMEOUT_MS + 50);
  };

  /** U1: a search text may be an address, so none waits here once nobody looks at the accounts. */
  const forgetAccounts = () => {
    for (const cmd of ACCOUNTS_GM_COMMAND_NAMES) queue.drop(cmd);
    pending.forget(ACCOUNTS_GM_COMMAND_NAMES);
  };

  /** M4.19: `gm_bots` comes while the tab is on screen, and to the end of a load test. */
  const watchBots = (on: boolean) => {
    if (on === botsWatched) return;
    botsWatched = on;
    queue.drop('bots_watch');
    command({ cmd: 'bots_watch', on });
  };
  const BOTS_CHANGES = ['bots_life', 'bots_load_start', 'bots_stop', 'bots_reset'] as const;
  const botsBusy = () =>
    BOTS_CHANGES.some((cmd) => queue.has(cmd) || pending.waitingFor(cmd, now()));

  // --- state changes from the panel -----------------------------------------------------------

  const actions: PanelActions = {
    command,
    askLookup: (name, account) => {
      lookupWanted = characterNameKey(name);
      lookupAccount = account ?? null;
      command({ cmd: 'player_lookup', target: name, ...(account ? { account } : {}) });
    },
    closeLookup: () => {
      lookup = null;
      lookupWanted = null;
      view?.renderLookup();
    },
    selectFilter: (filter) => {
      inbox = inboxWithFilter(inbox, filter);
      view?.renderBugs();
      command(firstPageRequest(filter));
    },
    refreshBugs: () => command(firstPageRequest(inbox.filter)),
    loadMore: () => {
      const request = nextPageRequest(inbox);
      if (request) command(request);
    },
    showReport: (id) => {
      inbox = inboxSelecting(inbox, id);
      view?.renderBugs();
      command({ cmd: 'bug_report_show', id });
    },
    markReport: (id, status) => {
      advanceFrom = status === 'new' ? null : id;
      command({ cmd: 'bug_report_mark', id, status });
    },
    tabShown: (tab) => {
      shownTab = tab;
      watchBots(tab === 'bots' || botsTest); // M4.19
      // Round 2: the history is asked once per opening, when its tab is first shown.
      if (historyAsked.has(tab)) return;
      if (tab === 'announce') command({ cmd: 'announce_history' });
      else if (tab === 'maintenance') command({ cmd: 'maintenance_history' });
      // M4.19: a server without bots has no reports either.
      else if (tab === 'bots' && bots?.enabled) command({ cmd: 'bots_reports' });
      else return;
      historyAsked.add(tab);
    },
  };

  // --- results ------------------------------------------------------------------------------

  const resultParams = (params: MessageParams | undefined): MessageParams | undefined => {
    if (!params) return params;
    const out: MessageParams = { ...params };
    if (typeof params.item === 'string') out.item = itemDisplayName(options.items, params.item, t);
    if (typeof params.event === 'string' && MESSAGE_GM_EVENT.test(params.event)) {
      out.event = t(params.event);
    }
    return out;
  };

  const onResult = (result: GmResultMessage) => {
    const answered = pending.take(result, now());
    if (!answered) return;
    const payload = answered.payload;
    const text =
      superResultText(t, result, payload) ?? t(result.i18nKey, resultParams(result.params));
    if (result.cmd === 'player_lookup' && !result.ok) {
      lookup = null;
      lookupWanted = null;
      view?.renderLookup();
    }
    if (!result.ok && result.reason === 'bug_reports_disabled') {
      inbox = inboxDisabled(inbox);
      inboxDisabledText = text;
      view?.renderBugs();
    }
    if (!result.ok && result.reason === 'bug_report_not_found') {
      const id =
        payload && (payload.cmd === 'bug_report_show' || payload.cmd === 'bug_report_mark')
          ? payload.id
          : null;
      inbox = inboxWithoutReport(inbox, id);
      view?.renderBugs();
    }
    if (result.cmd === 'bug_report_mark' && !result.ok) advanceFrom = null;
    if (result.cmd === 'super_mode') {
      renderSuper();
      // With the panel closed a refusal would leave a button that does nothing.
      if (!result.ok && !view)
        options.announce?.(result.i18nKey, resultParams(result.params) ?? {}, false);
    }
    if (result.cmd.startsWith('bots_')) view?.renderBots(result.ok && result.cmd === 'bots_life');
    if (payload && isAccountsCommand(result.cmd)) view?.accounts.answered(payload, result.ok, text);
    // U1: „Uživatelé“ says a refusal where the answer would stand.
    if (isAccountsCommand(result.cmd) || (isQuietCommand(result.cmd) && result.ok)) view?.settle();
    else view?.showResult(text, result.ok);
    // A changed account (sanction, kick) is asked for again once: the table and an open card.
    if (result.ok && SANCTION_COMMANDS.has(result.cmd) && handle) {
      command({ cmd: 'who' });
      // The same account again: the name alone may belong to somebody else (M4.11).
      if (lookup && lookupWanted !== null) actions.askLookup(lookup.name, lookup.accountRef);
    }
    if (result.ok && (SANCTION_COMMANDS.has(result.cmd) || result.cmd === 'give')) {
      view?.accounts.changed();
    }
    // Round 2: a sent announcement / a changed maintenance window refreshes its history.
    if (result.ok && result.cmd === 'announce' && handle) command({ cmd: 'announce_history' });
    if (
      result.ok &&
      (result.cmd === 'maintenance_announce' || result.cmd === 'maintenance_cancel') &&
      handle
    ) {
      command({ cmd: 'maintenance_history' });
    }
  };

  // --- panel --------------------------------------------------------------------------------

  const open = (wanted: AdminTab = ADMIN_TABS[0]) => {
    if (destroyed || !isStaffRole(role)) return;
    const tab = tabsOf(role).includes(wanted) ? wanted : ADMIN_TABS[0];
    if (handle) {
      view?.selectTab(tab);
      return;
    }
    inbox = INITIAL_BUG_INBOX;
    inboxDisabledText = null;
    lookup = null;
    lookupWanted = null;
    announcements = null;
    maintenanceHistory = null;
    historyAsked.clear();
    advanceFrom = null;
    view = buildPanel({
      t,
      role,
      tab,
      options,
      actions,
      drop: (cmd) => queue.drop(cmd),
      close: () => handle?.close(),
      superState: () => superState,
      superBusy: () => queue.has('super_mode') || pending.waitingFor('super_mode', now()),
      who: () => who,
      guests: () => guests,
      lookup: () => lookup,
      inbox: () => inbox,
      inboxDisabledText: () => inboxDisabledText,
      maintenance: () => maintenance,
      announcements: () => announcements,
      maintenanceHistory: () => maintenanceHistory,
      bots: () => bots,
      botsReports: () => botsReports,
      botsBusy,
      now,
      waiting: () => pending.waitingForChange(now()) || queue.hasChange(),
    });
    handle = options.overlays.open({
      content: view.element,
      label: t('ui.admin.title'),
      variant: 'center',
      onClose: () => {
        handle = null;
        view?.dispose();
        view = null;
        forgetAccounts();
        unsubscribeEvents?.();
        unsubscribeEvents = null;
        shownTab = null;
        watchBots(botsTest); // M4.19: a running test is watched to its end
      },
    });
    unsubscribeEvents = options.events?.subscribe(() => view?.renderEvents()) ?? null;
    askOpeningData();
  };

  /** What an open panel asks right away: the players, the first inbox page (badge) and the guests. */
  const askOpeningData = () => {
    command({ cmd: 'who' });
    command(firstPageRequest(inbox.filter));
    command({ cmd: 'guests' });
  };

  const close = () => handle?.close();

  return {
    get isOpen() {
      return handle !== null;
    },
    get role() {
      return role;
    },
    setRole(next) {
      const changed = next !== role;
      role = next;
      if (next !== 'admin') forgetAccounts();
      if (!isStaffRole(next)) {
        close();
        queue.clear();
        pending.clear();
        bots = null;
        botsWatched = botsTest = false;
      } else if (changed) {
        view?.setRole(next);
      }
      renderSuper();
    },
    superSwitches: superSwitches.element,
    setRoom(next) {
      if (next === room) return;
      room = next;
      who = guests = null;
      lookup = null;
      lookupWanted = null;
      inbox = INITIAL_BUG_INBOX;
      inboxDisabledText = null;
      announcements = null;
      maintenanceHistory = null;
      maintenance = HIDDEN_BANNER; // an open window is announced again
      historyAsked.clear();
      bots = null;
      botsWatched = false;
      queue.clear();
      pending.clear();
      view?.renderBots();
      view?.renderPlayers();
      view?.renderLookup();
      view?.renderBugs();
      view?.renderAnnouncements();
      view?.renderMaintenance();
      renderSuper();
      view?.accounts.restart(next !== null);
      if (!next) return;
      const current = next;
      const listen = (type: string, handler: (payload: unknown) => void) =>
        current.onMessage<unknown>(type, (payload) => {
          if (room !== current || destroyed) return;
          handler(payload);
        });
      listen('gm_who', (payload) => {
        const parsed = toGmWho(payload);
        if (!parsed) return;
        who = parsed;
        view?.renderPlayers();
      });
      listen('gm_result', (payload) => {
        const parsed = toAdminGmResult(payload);
        if (parsed) onResult(parsed);
      });
      listen('gm_player', (payload) => {
        const parsed = toGmPlayer(payload);
        if (!parsed || lookupWanted === null || characterNameKey(parsed.name) !== lookupWanted) {
          return;
        }
        if (lookupAccount !== null && parsed.accountRef !== lookupAccount) return;
        lookup = parsed;
        view?.renderLookup();
      });
      listen('gm_bug_reports', (payload) => {
        const parsed = toGmBugReports(payload);
        if (!parsed) return;
        inbox = inboxAfterPage(inbox, parsed);
        inboxDisabledText = null;
        view?.renderBugs();
      });
      listen('gm_bug_report', (payload) => {
        const parsed = toGmBugReport(payload);
        if (!parsed) return;
        inbox = inboxAfterReport(inbox, parsed);
        view?.renderBugs();
        // Round 3: after „Označit jako přečtené / vyřešené“ the next new report opens.
        if (advanceFrom !== null && parsed.report.id === advanceFrom) {
          advanceFrom = null;
          const next = nextNewAfterMark(inbox, parsed.report.id);
          if (next !== null) {
            actions.showReport(next);
            view?.focusReport(next);
          }
        }
      });
      listen('gm_announcements', (payload) => {
        const parsed = toGmAnnouncements(payload);
        if (!parsed) return;
        announcements = parsed;
        view?.renderAnnouncements();
      });
      listen('gm_maintenance_history', (payload) => {
        const parsed = toGmMaintenanceHistory(payload);
        if (!parsed) return;
        maintenanceHistory = parsed;
        view?.renderMaintenance();
      });
      // M4.19: the tab „Boti“.
      listen('gm_bots', (payload) => {
        const parsed = toGmBots(payload);
        if (!parsed) return;
        bots = parsed;
        view?.renderBots();
        if (shownTab === 'bots') actions.tabShown(shownTab);
        if (parsed.load) {
          botsTest = true;
          botsAfterTest = 0;
        } else if (botsTest && (botsAfterTest += 1) > BOTS_REPORT_WAIT) {
          botsTest = false; // no report came (database error)
          watchBots(shownTab === 'bots');
        }
      });
      listen('gm_bots_reports', (payload) => {
        const parsed = toGmBotsReports(payload);
        if (!parsed) return;
        const [newest] = parsed.reports;
        // A test that ended while we watched; the first answer only fills the list.
        const ended = botsTest && botsReports !== null && newest?.id !== botsReports[0]?.id;
        botsReports = parsed.reports;
        view?.renderBots();
        if (!ended || !newest) return;
        botsTest = false;
        const outcome = t('ui.admin.bots.outcome', { outcome: newest.outcome });
        if (view) {
          const text = `${t('ui.admin.bots.load')}: ${outcome}`;
          view.showResult(text, newest.outcome === 'finished' || newest.outcome === 'stopped');
        }
        options.announce?.('ui.admin.bots.load_ended', { outcome }, view !== null);
        watchBots(shownTab === 'bots');
      });
      listen('gm_guests', (payload) => {
        guests = toGmGuests(payload) ?? guests;
        view?.renderPlayers();
        view?.accounts.renderGuests();
      });
      for (const type of ACCOUNTS_MESSAGES) {
        listen(type, (payload) =>
          view?.accounts.hear(type, payload, pending.oldest('accounts_list', now())),
        );
      }
      // Round 4: a new room (rejoin, resumed connection) while the panel is open asks its data
      // again – the players, the inbox and the history of the tab on screen – instead of leaving
      // empty lists until the next tab switch.
      if (handle) {
        askOpeningData();
        if (shownTab !== null) actions.tabShown(shownTab);
      } else {
        watchBots(botsTest); // M4.19
      }
    },
    notice(notice) {
      maintenance = bannerAfterNotice(maintenance, notice, now());
      view?.renderMaintenance();
    },
    setSuper(state) {
      superState = state;
      renderSuper();
    },
    open,
    close,
    toggle() {
      if (handle) close();
      else open();
    },
    destroy() {
      destroyed = true;
      close();
      queue.clear();
      pending.clear();
      if (timer) clearTimeout(timer);
      timer = null;
      if (superTimer) clearTimeout(superTimer);
      superTimer = null;
      room = null;
    },
  };
}

// --- DOM ------------------------------------------------------------------------------------

interface PanelView {
  readonly element: HTMLElement;
  /** U1: the tab „Uživatelé“. */
  readonly accounts: AccountsPanel;
  renderPlayers(): void;
  renderLookup(): void;
  renderBugs(): void;
  renderEvents(): void;
  renderMaintenance(): void;
  /** Round 2: the „Poslední oznámení“ list. */
  renderAnnouncements(): void;
  /** M4.15: the switches of „Super režim“. */
  renderSuper(): void;
  /** M4.19: the tab „Boti“; `lifeSaved` = the server just took the wish. */
  renderBots(lifeSaved?: boolean): void;
  selectTab(tab: AdminTab): void;
  setRole(role: AccountRole): void;
  /** Round 2: stops the result fade timer (the window closed). */
  dispose(): void;
  /** Round 3: moves the focus to a report row of the inbox (after the automatic advance). */
  focusReport(id: string): void;
  /** „Odesílám…“ while a changing command waits (read-only refreshes stay silent). */
  showPending(): void;
  showResult(text: string, ok: boolean): void;
  /** A quiet command succeeded: show „Odesílám…“ while others wait, else the last real result. */
  settle(): void;
}

interface PanelActions {
  command: (payload: GmCommandPayload) => void;
  /** With `account` exactly that account's character of the name (a reused name, M4.11). */
  askLookup: (name: string, account?: string) => void;
  closeLookup: () => void;
  selectFilter: (filter: GmBugReportFilter) => void;
  refreshBugs: () => void;
  loadMore: () => void;
  showReport: (id: string) => void;
  markReport: (id: string, status: GmBugReportStatus) => void;
  /** Round 2: a tab was shown (asks its history once per opening). */
  tabShown: (tab: AdminTab) => void;
}

interface PanelContext {
  t: Translate;
  role: AccountRole;
  /** M4.15: the tab the panel opens on. */
  tab: AdminTab;
  options: AdminMenuOptions;
  actions: PanelActions;
  /** Forgets the commands of this name that wait for their turn. */
  drop: (cmd: GmCommandPayload['cmd']) => void;
  superState: () => SuperStateMessage;
  /** M4.15: a `super_mode` waits for its slot or its answer. */
  superBusy: () => boolean;
  close: () => void;
  who: () => GmWhoMessage | null;
  guests: () => GmGuestsMessage | null;
  lookup: () => GmPlayerMessage | null;
  inbox: () => BugInbox;
  inboxDisabledText: () => string | null;
  maintenance: () => BannerState;
  announcements: () => GmAnnouncementsMessage | null;
  maintenanceHistory: () => GmMaintenanceHistoryMessage | null;
  bots: () => GmBotsMessage | null;
  botsReports: () => readonly GmBotsReport[] | null;
  /** M4.19: a change of the bots waits for its slot or its answer. */
  botsBusy: () => boolean;
  now: () => number;
  waiting: () => boolean;
}

const TAB_LABELS: Record<AdminTab, string> = {
  players: 'ui.admin.tab_players',
  accounts: 'ui.admin.tab_accounts',
  super: 'ui.admin.super.tab',
  bugs: 'ui.admin.bugs.tab',
  announce: 'ui.admin.tab_announce',
  events: 'ui.admin.tab_events',
  quests: 'ui.admin.tab_quests',
  bots: 'ui.admin.tab_bots',
  maintenance: 'ui.admin.tab_maintenance',
};

const ACTION_LABELS: Record<AdminRowAction | AdminLookupAction, string> = {
  teleport_to: 'ui.admin.action_teleport_to',
  summon: 'ui.admin.action_summon',
  mute: 'ui.admin.action_mute_custom',
  unmute: 'ui.admin.action_unmute',
  kick: 'ui.admin.action_kick',
  ban: 'ui.admin.ban.action',
  unban: 'ui.admin.ban.action_unban',
  give: 'ui.admin.action_give',
};

/** Round 3: the tool columns of a players row, in order (the header spans them). */
const TOOL_SLOT_CLASS: Record<AdminToolSlot, string> = {
  teleport_to: 'admin__slot admin__slot--teleport',
  summon: 'admin__slot admin__slot--summon',
  give: 'admin__slot admin__slot--give',
};

/** Chip tone of each status (round 2: every state is a chip, like the lookup card). */
const STATUS_CHIP = { ok: 'ok', muted: 'warn', dead: 'dead' } as const;

/** Colour of the status cell of a players row. */
function statusTone(entry: GmWhoEntry, nowMs: number): 'ok' | 'muted' | 'dead' {
  if (entry.dead) return 'dead';
  return isMutedAt(entry, nowMs) ? 'muted' : 'ok';
}

function buildPanel(context: PanelContext): PanelView {
  const { t, options, actions } = context;
  const { command } = actions;
  const dialogs: DialogContext = {
    t,
    options,
    command,
    now: context.now,
    picker: { filter: 'all', search: '' },
  };
  const guide = options.guide !== undefined ? options.guide : bakedWorldGuide();
  let role = context.role;
  let tab: AdminTab = context.tab;
  let lastResult: { text: string; ok: boolean } | null = null;
  let resultTimer: ReturnType<typeof setTimeout> | null = null;

  // Result line (inline answers of the commands sent from the panel). It sits in the header between
  // the title and „Zavřít“ (one line, the full text as a tooltip), so it never costs a row of the
  // tab body (round 1: no empty band under the tabs).
  const result = el('p', {
    className: 'admin__result admin__result--empty',
    attrs: { role: 'status', 'aria-live': 'polite', 'data-testid': 'admin-result' },
  });
  const paintResult = (text: string, state: 'ok' | 'error' | 'pending' | 'empty') => {
    result.textContent = text;
    if (text) result.setAttribute('title', text);
    else result.removeAttribute('title');
    result.classList.toggle('admin__result--empty', state === 'empty');
    result.classList.toggle('admin__result--ok', state === 'ok');
    result.classList.toggle('admin__result--error', state === 'error');
  };
  // Round 2: an answer is not left standing – it fades after ADMIN_RESULT_OK_MS (a refusal after
  // ADMIN_RESULT_ERROR_MS) and clears when the tab changes; „Odesílám…“ stays while a change waits.
  const stopResultTimer = () => {
    if (resultTimer) clearTimeout(resultTimer);
    resultTimer = null;
  };
  const clearResult = () => {
    stopResultTimer();
    lastResult = null;
    if (context.waiting()) paintResult(t('ui.admin.pending'), 'pending');
    else paintResult('', 'empty');
  };

  const copyLabels = {
    copy: t('ui.admin.tools.copy'),
    copied: t('ui.admin.tools.copied'),
    title: t('ui.admin.tools.copy_account_hint'),
  };

  // --- players ----------------------------------------------------------------------------
  const count = el('span', { className: 'admin__count' });
  const truncated = el('span', { className: 'admin__muted' });
  const tbody = el('tbody');
  const empty = muted(t('ui.admin.players_empty'));
  const headRow = el('tr');
  for (const key of ['col_name', 'col_level', 'col_area', 'col_status', 'col_actions']) {
    // Round 3: „Akce“ spans the four fixed action columns (sanctions, teleport, summon, give).
    headRow.append(
      el('th', {
        className: key === 'col_actions' ? 'admin__col-actions' : '',
        attrs: key === 'col_actions' ? { scope: 'colgroup', colspan: '4' } : { scope: 'col' },
        text: t(`ui.admin.${key}`),
      }),
    );
  }
  const table = el(
    'table',
    { className: 'admin__table', attrs: { 'data-testid': 'admin-players' } },
    el('thead', {}, headRow),
    tbody,
  );

  // Lookup („Hráč podle jména“): form in the toolbar, card below it.
  const lookupInput = adminInput({
    type: 'text',
    maxlength: String(CHAT_LIMITS.maxNameLength),
    autocomplete: 'off',
    spellcheck: 'false',
    'data-testid': 'admin-lookup-name',
    placeholder: t('ui.admin.lookup.placeholder'),
    title: t('ui.admin.lookup.hint'),
    'aria-label': t('ui.admin.lookup.title'),
  });
  // The hint stays available as a tooltip and to screen readers without a second toolbar line.
  const lookupHint = el('span', {
    className: 'admin__visually-hidden',
    text: t('ui.admin.lookup.hint'),
    attrs: { id: `${lookupInput.id}-hint` },
  });
  lookupInput.setAttribute('aria-describedby', lookupHint.id);
  const lookupError = errorLine();
  const sendLookup = () => {
    const name = lookupName(lookupInput.value);
    showError(lookupError, name === null ? t('ui.admin.lookup.name_invalid') : null);
    if (name !== null) actions.askLookup(name);
  };
  lookupInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      sendLookup();
    }
  });
  // No label above the field (the placeholder and aria-label name it), so the toolbar's two groups
  // share one baseline.
  const lookupForm = formRow(
    null,
    [lookupInput, adminButton(t('ui.admin.lookup.search'), sendLookup, 'primary')],
    [lookupError, lookupHint],
    'admin-lookup-row',
  );
  lookupForm.classList.add('admin__lookup');
  const card = el('section', {
    className: 'admin__card',
    attrs: { 'data-testid': 'admin-lookup' },
  });
  card.hidden = true;

  const playersRefresh = adminButton(t('ui.admin.players_refresh'), () => {
    command({ cmd: 'who' });
    command({ cmd: 'guests' });
  });
  const guestsCard = createGuestsCard(t, command);
  const playersPanel = el(
    'div',
    { className: 'admin__tab-panel' },
    el(
      'div',
      { className: 'admin__toolbar' },
      el('div', { className: 'admin__toolbar-start' }, playersRefresh, count, truncated),
      lookupForm,
    ),
    guestsCard.element,
    card,
    table,
    empty,
  );

  const sanction = (action: AdminRowAction | AdminLookupAction, target: DialogTarget) => {
    switch (action) {
      case 'teleport_to':
        command({ cmd: 'teleport_to', target: target.name });
        return;
      case 'summon':
        command({ cmd: 'summon', target: target.name });
        return;
      case 'mute':
        openMuteDialog(dialogs, target);
        return;
      case 'unmute':
        command({ cmd: 'unmute', target: target.name, ...accountOf(target) });
        return;
      case 'kick':
        openKickDialog(dialogs, target);
        return;
      case 'ban':
        openBanDialog(dialogs, target);
        return;
      case 'unban':
        openUnbanDialog(dialogs, target);
        return;
      case 'give':
        openGiveDialog(dialogs, target);
        return;
    }
  };

  /** Round 3: severity per action (tools secondary, mute/kick caution, ban danger). */
  const actionVariant = (action: AdminRowAction | AdminLookupAction) =>
    action === 'teleport_to' || action === 'summon' || action === 'give'
      ? 'secondary'
      : sanctionVariant(action);

  const actionButton = (action: AdminRowAction | AdminLookupAction, target: DialogTarget) => {
    const node = adminButton(
      t(ACTION_LABELS[action]),
      () => sanction(action, target),
      actionVariant(action),
      true,
    );
    node.setAttribute('data-action', action);
    return node;
  };

  const SANCTION_HINTS: Record<SanctionChoice['action'], string> = {
    mute: 'ui.admin.sanctions.mute_hint',
    unmute: 'ui.admin.sanctions.unmute_hint',
    kick: 'ui.admin.sanctions.kick_hint',
    ban: 'ui.admin.sanctions.ban_hint',
  };

  /** What a players row knows about its account (online; a banned account is never online). */
  const rowTarget = (entry: GmWhoEntry): DialogTarget => ({
    name: entry.name,
    role: entry.role,
    online: true,
    mutedUntil: entry.mutedUntil,
    ...(entry.guest ? { guest: true } : {}),
  });

  /** „Sankce…“: one caution button per row opening the chooser (mute/unmute, kick, ban). */
  const sanctionsButton = (entry: GmWhoEntry, sanctions: AdminRowAction[]) => {
    const choices: SanctionChoice[] = [];
    for (const action of sanctions) {
      if (action === 'mute' || action === 'unmute' || action === 'kick' || action === 'ban') {
        const hint = action === 'ban' && entry.guest ? GUEST_BAN_KEY : SANCTION_HINTS[action];
        choices.push({ action, label: t(ACTION_LABELS[action]), hint: t(hint) });
      }
    }
    const target = rowTarget(entry);
    const node = adminButton(
      t('ui.admin.sanctions.action'),
      () => openSanctionsDialog(dialogs, target, choices, (action) => sanction(action, target)),
      'caution',
      true,
    );
    node.setAttribute('data-action', 'sanctions');
    node.setAttribute('aria-haspopup', 'dialog');
    // Round 2: what the chooser offers, without opening it.
    node.setAttribute(
      'title',
      t('ui.admin.sanctions.tooltip', {
        list: sanctions.map((action) => t(`ui.admin.sanctions.short_${action}`)).join(', '),
      }),
    );
    return node;
  };

  const renderPlayers = () => {
    guestsCard.render(context.guests());
    const list = context.who();
    const players = list ? sortWhoRows(list.players) : [];
    count.textContent = list
      ? [
          t('ui.admin.players_count', { count: list.total }),
          list.bots ? t('ui.admin.bots_count', { count: list.bots }) : '',
        ]
          .filter(Boolean)
          .join(' ')
      : '';
    truncated.textContent =
      list?.truncated === true
        ? t('ui.admin.players_truncated', {
            shown: list.players.length,
            total: list.total + (list.bots ?? 0),
          })
        : '';
    truncated.hidden = list?.truncated !== true;
    empty.hidden = list === null || players.length > 0;
    table.hidden = players.length === 0;
    const nowMs = context.now();
    const viewer = { role, ownName: options.ownName };
    // Round 4: the focused action survives the refresh (after a sanction the „Sankce…“ button the
    // dialog returned the focus to is rebuilt); a row that left falls back to „Obnovit seznam“.
    keepFocus(
      tbody,
      () => tbody.replaceChildren(...players.map((entry) => playerRow(entry, viewer, nowMs))),
      ['data-name', 'data-action'],
      () => playersRefresh,
    );
  };

  const playerRow = (
    entry: GmWhoEntry,
    viewer: { role: AccountRole; ownName: string },
    nowMs: number,
  ) => {
    const status = whoStatus(entry, nowMs);
    // Round 3: four fixed action columns, so every action sits at the same x in every row:
    // „Sankce…“ (or why there is none) | Přesunout se | Přivolat | Dát předmět…; an unavailable tool
    // is a disabled button whose tooltip says why.
    const slots = rowSlots(entry, viewer, nowMs);
    const sanctionCell = el('td', { className: 'admin__slot admin__slot--sanctions' });
    if (slots.sanctions.kind === 'menu') {
      sanctionCell.append(sanctionsButton(entry, slots.sanctions.actions));
    } else if (slots.sanctions.kind === 'protected' || slots.sanctions.kind === 'own') {
      const own = slots.sanctions.kind === 'own';
      sanctionCell.append(
        el('span', {
          className: 'admin__protected',
          text: t(own ? 'ui.admin.slots.own' : 'ui.admin.sanctions.rank_protected'),
          attrs: {
            title: t(own ? 'ui.admin.lookup.own_note' : 'ui.admin.sanctions.rank_protected_hint'),
            'data-testid': own ? 'admin-own' : 'admin-protected',
          },
        }),
      );
    }
    const toolCells = slots.tools.map((slot) => {
      const node = actionButton(slot.action, rowTarget(entry));
      if (!slot.enabled) {
        node.disabled = true;
        if (slot.reasonKey) node.setAttribute('title', t(slot.reasonKey));
      }
      return el('td', { className: TOOL_SLOT_CLASS[slot.action] }, node);
    });
    const name = el('th', { attrs: { scope: 'row' }, text: entry.name });
    if (entry.role !== 'player') {
      name.append(el('span', { className: 'admin__tag', text: t(`ui.admin.role_${entry.role}`) }));
    }
    if (entry.bot) {
      name.append(
        el('span', { className: 'admin__tag admin__tag--own', text: t('ui.admin.bot_tag') }),
      );
    }
    if (isOwnRow(entry, viewer.ownName)) {
      name.append(
        el('span', { className: 'admin__tag admin__tag--own', text: t('ui.admin.own_tag') }),
      );
    }
    const statusCell = el(
      'td',
      { className: 'admin__status' },
      el('span', {
        className: `admin__chip admin__chip--${STATUS_CHIP[statusTone(entry, nowMs)]}`,
        text: tx(t, status),
      }),
    );
    // Round 3: a muted account the viewer may sanction can be unmuted right from its status.
    if (slots.sanctions.kind === 'menu' && slots.sanctions.actions.includes('unmute')) {
      const unmute = el('button', {
        className: 'admin__link',
        text: t('ui.admin.slots.unmute_inline'),
        attrs: {
          type: 'button',
          'data-action': 'unmute',
          title: t('ui.admin.sanctions.unmute_hint'),
        },
      });
      unmute.addEventListener('click', () => sanction('unmute', rowTarget(entry)));
      statusCell.append(unmute);
    }
    const row = el(
      'tr',
      { attrs: { 'data-name': entry.name } },
      name,
      el('td', { text: String(entry.level) }),
      el('td', { text: entry.areaKey ? t(entry.areaKey) : t('ui.admin.area_none') }),
      statusCell,
      sanctionCell,
      ...toolCells,
    );
    row.classList.toggle('admin__row--dead', entry.dead);
    return row;
  };

  const renderLookup = () => keepFocus(card, paintLookup, ['data-action'], () => lookupInput);

  const paintLookup = () => {
    const player = context.lookup();
    card.hidden = player === null;
    if (!player) {
      card.replaceChildren();
      return;
    }
    const nowMs = context.now();
    // Heading „Hráč mimo hru: Jméno“ + tags, one detail line, status chips (round 1).
    const title = el('h3', {
      className: 'admin__card-title',
      text: t(player.online ? 'ui.admin.lookup.card_online' : 'ui.admin.lookup.card_offline', {
        name: player.name,
      }),
    });
    if (player.role !== 'player') {
      title.append(
        el('span', { className: 'admin__tag', text: t(`ui.admin.role_${player.role}`) }),
      );
    }
    if (player.own) {
      title.append(
        el('span', { className: 'admin__tag admin__tag--own', text: t('ui.admin.own_tag') }),
      );
    }
    if (player.deleted) {
      title.append(
        el('span', {
          className: 'admin__tag admin__tag--own',
          text: t('ui.admin.lookup.deleted_tag'),
        }),
      );
    }
    const hide = adminButton(t('ui.admin.lookup.hide'), actions.closeLookup, 'secondary', true);
    hide.setAttribute('aria-label', t('ui.admin.lookup.hide_label'));
    hide.setAttribute('data-testid', 'admin-lookup-hide');
    const head = el('div', { className: 'admin__card-head' }, title, hide);
    // Round 2: the account reference can be copied (the CLI cross-reference).
    const details = el(
      'p',
      { className: 'admin__muted admin__card-details' },
      el('span', {
        text: t('ui.admin.lookup.details_short', {
          level: player.level,
          class: t(`${player.classId}.name`),
        }),
      }),
      el('span', { text: t('ui.admin.lookup.account_label') }),
      copyableValue(player.accountRef, copyLabels),
    );
    const banned = isBannedAt(player.bannedUntil, nowMs);
    const mutedNow = isMutedUntilAt(player.mutedUntil, nowMs);
    const state = el(
      'div',
      { className: 'admin__chips', attrs: { 'data-testid': 'admin-lookup-state' } },
      el('span', {
        className: `admin__chip ${banned ? 'admin__chip--danger' : 'admin__chip--quiet'}`,
        text: tx(t, lookupBanText(player.bannedUntil, nowMs)),
      }),
      el('span', {
        className: `admin__chip ${mutedNow ? 'admin__chip--warn' : 'admin__chip--quiet'}`,
        text: tx(t, lookupMuteText(player.mutedUntil, nowMs)),
      }),
    );
    // Round 2: the history is a compact grid (kind chip, period with full dates, state chip,
    // who, reason) instead of one dot-separated line per sanction.
    const history = historyTable(
      [
        'ui.admin.history.col_kind',
        'ui.admin.history.col_period',
        'ui.admin.history.col_state',
        'ui.admin.history.col_by',
        'ui.admin.history.col_reason',
      ],
      player.sanctions.map((entry) => {
        const row = sanctionRow(entry, nowMs);
        const tr = el(
          'tr',
          { className: `admin__history-row admin__history-row--${row.state}` },
          el(
            'td',
            {},
            el('span', {
              className: `admin__chip ${row.kind === 'ban' ? 'admin__chip--danger' : 'admin__chip--warn'}`,
              text: tx(t, row.kindText),
            }),
          ),
          el('td', { className: 'admin__nowrap', text: tx(t, row.period) }),
          el(
            'td',
            {},
            el('span', {
              className: `admin__chip admin__chip--${row.state === 'active' ? 'active' : 'quiet'}`,
              text: tx(t, row.stateText),
            }),
          ),
          el('td', { className: 'admin__nowrap', text: tx(t, row.by) }),
          el('td', {
            className: 'admin__history-reason',
            text: row.reason ?? t('ui.admin.history.reason_none'),
          }),
        );
        return tr;
      }),
      'admin-lookup-history',
    );
    // M4.11: the name changed hands, so the card says so and opens the other accounts.
    const others = player.otherAccounts ?? [];
    const reused =
      others.length === 0
        ? null
        : el(
            'div',
            { className: 'admin__reused', attrs: { 'data-testid': 'admin-lookup-reused' } },
            el('p', { text: t('ui.admin.lookup.reused') }),
            ...others.map((account) => {
              const open = el('button', {
                className: 'admin__link',
                text: t('ui.admin.lookup.reused_open', { account }),
                attrs: { type: 'button', 'data-action': `account-${account}` },
              });
              open.addEventListener('click', () => actions.askLookup(player.name, account));
              return open;
            }),
          );
    const buttons = el('div', { className: 'admin__row-actions' });
    const actionsOf = lookupActions(player, role, nowMs);
    const lookupTarget: DialogTarget = {
      name: player.name,
      role: player.role,
      online: player.online,
      mutedUntil: player.mutedUntil,
      bannedUntil: player.bannedUntil,
      account: player.accountRef,
      reused: others.length > 0,
      ...(player.guest ? { guest: true } : {}),
    };
    for (const action of actionsOf) {
      buttons.append(actionButton(action, lookupTarget));
    }
    // Round 2: why there are no actions (own account, or the same or a higher role).
    const why =
      actionsOf.length > 0
        ? null
        : muted(t(player.own ? 'ui.admin.lookup.own_note' : 'ui.admin.lookup.protected_note'));
    why?.setAttribute('data-testid', 'admin-lookup-why');
    card.replaceChildren(
      head,
      details,
      ...(reused ? [reused] : []),
      state,
      el('h4', { className: 'admin__subheading', text: t('ui.admin.lookup.history') }),
      player.sanctions.length > 0 ? history : muted(t('ui.admin.lookup.history_empty')),
      why ?? buttons,
    );
    buttons.hidden = buttons.childElementCount === 0;
  };

  /** A small read-only history table (lookup card, announcements, maintenance). */
  function historyTable(columns: string[], rows: HTMLElement[], testId: string): HTMLElement {
    const head = el('tr');
    for (const key of columns) head.append(el('th', { attrs: { scope: 'col' }, text: t(key) }));
    return el(
      'table',
      { className: 'admin__history', attrs: { 'data-testid': testId } },
      el('thead', {}, head),
      el('tbody', {}, ...rows),
    );
  }

  // --- bug report inbox ---------------------------------------------------------------------
  const filterButtons = new Map<GmBugReportFilter, HTMLButtonElement>();
  const filterGroup = el('div', {
    className: 'admin__chips',
    attrs: { role: 'group', 'aria-label': t('ui.admin.bugs.filter_label') },
  });
  for (const filter of GM_BUG_REPORT_FILTERS) {
    const node = adminButton('', () => actions.selectFilter(filter), 'secondary', true);
    node.setAttribute('data-filter', filter);
    filterButtons.set(filter, node);
    filterGroup.append(node);
  }
  const bugsDisabled = el('p', { className: 'admin__state' });
  bugsDisabled.hidden = true;
  const bugRows = el('ul', {
    className: 'admin__bug-rows',
    attrs: {
      'data-testid': 'admin-bug-list',
      'aria-label': t('ui.admin.bugs.list_label'),
      title: t('ui.admin.bugs.list_label'),
    },
  });
  // ↑/↓ move between the reports (the next one opens and gets the focus), Home/End jump.
  bugRows.addEventListener('keydown', (event) => {
    const state = context.inbox();
    const delta =
      event.key === 'ArrowDown'
        ? 1
        : event.key === 'ArrowUp'
          ? -1
          : event.key === 'Home'
            ? -state.reports.length
            : event.key === 'End'
              ? state.reports.length
              : 0;
    if (delta === 0) return;
    event.preventDefault();
    const next = bugNeighbour(state, delta);
    if (next === null) return;
    actions.showReport(next);
    bugRows.querySelector<HTMLElement>(`[data-report="${next}"]`)?.focus();
  });
  const bugsEmpty = muted(t('ui.admin.bugs.empty'));
  const loadMore = adminButton(t('ui.admin.bugs.load_more'), actions.loadMore);
  // „Zobrazeno N z M“ under the list and next to „Načíst starší“.
  const shown = el('span', {
    className: 'admin__muted',
    attrs: { 'data-testid': 'admin-bugs-shown' },
  });
  const moreBox = el('div', { className: 'admin__bug-more' }, shown, loadMore);
  const detail = el('section', {
    className: 'admin__bug-detail',
    attrs: { 'data-testid': 'admin-bug-detail', 'aria-live': 'polite' },
  });
  const split = el(
    'div',
    { className: 'admin__bugs' },
    el('div', { className: 'admin__bug-list' }, bugRows, bugsEmpty, moreBox),
    detail,
  );
  const bugsPanel = el(
    'div',
    { className: 'admin__tab-panel' },
    el(
      'div',
      { className: 'admin__toolbar' },
      el(
        'div',
        { className: 'admin__toolbar-start' },
        el('span', { className: 'admin__label', text: t('ui.admin.bugs.filter_label') }),
        filterGroup,
      ),
      adminButton(t('ui.admin.bugs.refresh'), actions.refreshBugs),
    ),
    bugsDisabled,
    split,
  );

  const datetime = (at: number) => t('ui.admin.bugs.value_datetime', { at });

  const statusChip = (status: GmBugReportStatus) =>
    el('span', {
      className: `admin__chip admin__chip--${status}`,
      text: t(bugStatusKey(status)),
    });

  /** The reporting character; a deleted one is marked (its name may be somebody else's now). */
  const characterText = (row: Pick<GmBugReportSummary, 'characterName' | 'characterDeleted'>) =>
    row.characterName === null
      ? t('ui.admin.bugs.character_none')
      : row.characterDeleted
        ? t('ui.admin.bugs.character_deleted', { name: row.characterName })
        : row.characterName;

  const bugRow = (row: GmBugReportSummary, state: BugInbox) => {
    const node = el(
      'button',
      {
        className: 'admin__bug-row',
        attrs: { type: 'button', 'data-report': row.id },
      },
      el(
        'span',
        { className: 'admin__bug-row-head' },
        el(
          'span',
          {},
          el('span', { className: 'admin__bug-ref', text: row.ref }),
          el('span', { className: 'admin__bug-date', text: datetime(row.createdAt) }),
        ),
        statusChip(row.status),
      ),
      el('span', {
        className: 'admin__bug-meta',
        text: [
          t(bugCategoryKey(row.category)),
          characterText(row),
          t('ui.admin.bugs.captured_errors', { count: row.errorCount }),
        ].join(' · '),
      }),
      el('span', { className: 'admin__bug-preview', text: row.preview }),
    );
    node.addEventListener('click', () => actions.showReport(row.id));
    const selected = state.selectedId === row.id;
    node.classList.toggle('admin__bug-row--selected', selected);
    node.classList.toggle('admin__bug-row--dimmed', isRowDimmed(row, state.filter));
    node.classList.toggle('admin__bug-row--resolved', row.status === 'resolved');
    if (selected) node.setAttribute('aria-current', 'true');
    return el('li', {}, node);
  };

  /** One label/value pair; `wide` = the value takes the rest of its line (long texts). */
  const field = (list: HTMLElement, label: string, value: string, wide = false) => {
    list.append(
      el('dt', { text: label }),
      el('dd', { className: wide ? 'admin__field-wide' : '', text: value }),
    );
  };

  const renderDetail = (state: BugInbox) =>
    keepFocus(
      detail,
      () => paintDetail(state),
      ['data-mark'],
      () =>
        detail.querySelector<HTMLElement>('[data-mark]') ??
        bugRows.querySelector<HTMLElement>('[aria-current="true"]'),
    );

  const paintDetail = (state: BugInbox) => {
    const report: GmBugReportDetail | null =
      state.detail && state.detail.id === state.selectedId ? state.detail : null;
    if (!report) {
      detail.replaceChildren(
        muted(state.selectedId ? t('ui.loading') : t('ui.admin.bugs.select_hint')),
      );
      return;
    }
    const unknown = t('ui.admin.bugs.value_unknown');
    // Round 2: heading + status chip on the left, the status buttons right-aligned on the same row,
    // so the description is the first thing under it.
    const marks = el('div', { className: 'admin__row-actions admin__bug-marks' });
    const head = el(
      'div',
      { className: 'admin__group-head admin__bug-head' },
      el(
        'div',
        { className: 'admin__bug-title' },
        el('h3', {
          className: 'admin__heading',
          text: t('ui.admin.bugs.detail_title', { ref: report.ref }),
        }),
        statusChip(report.status),
      ),
      marks,
    );
    bugDetailActions(report.status).forEach((status, index) => {
      const node = adminButton(
        t(BUG_MARK_KEYS[status]),
        () => actions.markReport(report.id, status),
        index === 0 ? 'primary' : 'secondary',
      );
      node.setAttribute('data-mark', status);
      marks.append(node);
    });
    // Round 1: the player's description first (what the admin reads), then the context in two
    // columns, then the technical details folded away, then the captured errors.
    const fields = el('dl', { className: 'admin__fields' });
    field(fields, t('ui.admin.bugs.field_created'), datetime(report.createdAt));
    field(fields, t('ui.admin.bugs.field_category'), t(bugCategoryKey(report.category)));
    const { characterLevel: level, characterClass: classId } = report;
    const name = characterText(report);
    field(
      fields,
      t('ui.admin.bugs.field_character'),
      level === undefined || classId === undefined
        ? name
        : t('ui.admin.bugs.value_character', { name, level, class: t(`${classId}.name`) }),
    );
    fields.append(
      el('dt', { text: t('ui.admin.bugs.field_account') }),
      el('dd', {}, copyableValue(report.accountRef, copyLabels)),
    );
    field(fields, t('ui.admin.bugs.field_zone'), placeText(bugPlace(report, guide)), true);
    field(fields, t('ui.admin.bugs.field_client_version'), report.clientVersion || unknown);
    if (report.statusChangedAt !== null) {
      field(fields, t('ui.admin.bugs.field_status_changed'), datetime(report.statusChangedAt));
    }
    const tech = el('dl', { className: 'admin__fields' });
    field(tech, t('ui.admin.bugs.field_server_version'), report.serverVersion || unknown);
    field(
      tech,
      t('ui.admin.bugs.field_viewport'),
      report.viewport ? t('ui.admin.bugs.value_viewport', report.viewport) : unknown,
    );
    field(tech, t('ui.admin.bugs.field_user_agent'), report.userAgent ?? unknown);
    if (report.zoneId) field(tech, t('ui.admin.bugs.field_zone_id'), report.zoneId);
    for (const [label, value] of report.view ? bugViewRows(report.view, t) : [])
      field(tech, label, value);
    const viewPath = bugReportViewPath(report.position, report.view, report.characterClass ?? null);
    const techBox = el(
      'details',
      { className: 'admin__details' },
      el('summary', { text: t('ui.admin.bugs.tech_details') }),
      tech,
    );
    const errors = el('ul', { className: 'admin__errors' });
    for (const entry of report.errors) {
      const parts = [
        datetime(entry.atMs),
        t(`ui.admin.bugs.error_kind_${entry.kind}`),
        entry.message,
      ];
      if (entry.source) parts.push(entry.source);
      errors.append(el('li', { text: parts.join(' · ') }));
    }
    detail.replaceChildren(
      head,
      el('p', { className: 'admin__description', text: report.description }),
      fields,
      ...(viewPath === null
        ? []
        : [
            el(
              'p',
              { className: 'admin__row-actions' },
              el('a', {
                className: 'admin-btn',
                text: t('ui.admin.bugs.open_view'),
                attrs: {
                  href: viewPath,
                  target: '_blank',
                  rel: 'noopener',
                  title: t('ui.admin.bugs.open_view_hint'),
                },
              }),
            ),
          ]),
      techBox,
      // M4.16: what „Monitor výkonu“ of the player showed.
      ...(report.performance
        ? [
            el('h4', { className: 'admin__subheading', text: t('ui.monitor.title') }),
            el('pre', { className: 'admin__measurement', text: report.performance }),
          ]
        : []),
      el('h4', {
        className: 'admin__subheading',
        text: t('ui.admin.bugs.field_errors_count', { count: report.errors.length }),
      }),
      report.errors.length > 0 ? errors : muted(t('ui.admin.bugs.errors_none')),
    );
  };

  /** Zone name (its `<zone>.name` text; the raw id only when there is no text). */
  const zoneName = (zoneId: string) => {
    const key = `${zoneId}.name`;
    const text = t(key);
    return text === key ? zoneId : text;
  };

  const placeText = (place: ReturnType<typeof bugPlace>) => {
    if (!place) return t('ui.admin.bugs.value_unknown');
    const zone = place.zoneId ? zoneName(place.zoneId) : t('ui.admin.bugs.value_unknown');
    if (place.x === null || place.z === null) return zone;
    return place.areaKey
      ? t('ui.admin.bugs.value_place_area', {
          area: t(place.areaKey),
          zone,
          x: place.x,
          z: place.z,
        })
      : t('ui.admin.bugs.value_position', { zone, x: place.x, z: place.z });
  };

  const renderBugs = () => {
    const state = context.inbox();
    const disabledText = context.inboxDisabledText();
    bugsDisabled.hidden = !state.disabled;
    bugsDisabled.textContent = state.disabled ? (disabledText ?? '') : '';
    split.hidden = state.disabled;
    filterGroup.hidden = state.disabled;
    for (const [filter, node] of filterButtons) {
      const label = bugFilterLabel(filter, state.counts);
      node.textContent =
        label.count === null
          ? t(label.labelKey)
          : t('ui.admin.bugs.filter_count', { label: t(label.labelKey), count: label.count });
      node.setAttribute('aria-pressed', String(filter === state.filter));
    }
    // Round 4: every inbox answer rebuilds the rows; the focused report keeps the focus (↑/↓ and
    // the advance after a mark go on working), a vanished one hands it to the selected/first row.
    keepFocus(
      bugRows,
      () => bugRows.replaceChildren(...state.reports.map((row) => bugRow(row, state))),
      ['data-report'],
      () =>
        bugRows.querySelector<HTMLElement>('[aria-current="true"]') ??
        bugRows.querySelector<HTMLElement>('[data-report]'),
    );
    bugsEmpty.hidden = !state.loaded || state.reports.length > 0;
    const total = bugFilterTotal(state.filter, state.counts);
    // Round 3: a row marked out of the filter stays listed (dimmed) until the next refresh, but no
    // longer counts as shown („Zobrazeno 2 z 2“, never „3 z 2“).
    const matching = state.reports.filter((row) => !isRowDimmed(row, state.filter)).length;
    shown.textContent = total === null ? '' : t('ui.admin.bugs.shown', { shown: matching, total });
    loadMore.hidden = !state.hasMore;
    moreBox.hidden = !state.loaded || state.reports.length === 0;
    renderDetail(state);
    const badgeCount = bugBadgeCount(state.counts);
    badge.hidden = badgeCount === null;
    badge.textContent = badgeCount === null ? '' : String(badgeCount);
    if (badgeCount === null) badge.removeAttribute('aria-label');
    else badge.setAttribute('aria-label', t('ui.admin.bugs.tab_badge', { count: badgeCount }));
  };

  // --- announce ---------------------------------------------------------------------------
  const announceInput = adminInput({
    type: 'text',
    maxlength: String(CHAT_LIMITS.maxTextCodePoints),
    'data-testid': 'admin-announce-text',
  });
  const announceError = errorLine();
  const sendAnnounce = () => {
    const text = announceText(announceInput.value);
    showError(
      announceError,
      text === null ? t('ui.admin.announce_invalid', { max: CHAT_LIMITS.maxTextCodePoints }) : null,
    );
    if (text === null) return;
    command({ cmd: 'announce', text });
    announceInput.value = '';
  };
  announceInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      sendAnnounce();
    }
  });
  // Round 2: the last sent announcements under the form (who, when, text), newest first.
  const announceHistoryBody = el('div', { className: 'admin__history-body' });
  const announcePanel = el(
    'div',
    { className: 'admin__tab-panel' },
    el(
      'div',
      { className: 'admin__group' },
      formRow(
        t('ui.admin.announce_label'),
        [announceInput, adminButton(t('ui.admin.announce_send'), sendAnnounce, 'primary')],
        [muted(t('ui.admin.announce_hint', { max: CHAT_LIMITS.maxTextCodePoints })), announceError],
        'admin-announce-row',
      ),
    ),
    el(
      'div',
      { className: 'admin__group', attrs: { 'data-testid': 'admin-announce-history' } },
      el('h3', { className: 'admin__heading', text: t('ui.admin.history.announcements') }),
      announceHistoryBody,
    ),
  );
  const renderAnnouncements = () => {
    const list = context.announcements();
    if (!list) {
      announceHistoryBody.replaceChildren(muted(t('ui.loading')));
      return;
    }
    if (list.entries.length === 0) {
      announceHistoryBody.replaceChildren(muted(t('ui.admin.history.announcements_empty')));
      return;
    }
    announceHistoryBody.replaceChildren(
      historyTable(
        ['ui.admin.history.col_when', 'ui.admin.history.col_by', 'ui.admin.history.col_text'],
        list.entries.map((entry) =>
          el(
            'tr',
            {},
            el('td', {
              className: 'admin__nowrap',
              text: t('ui.admin.history.datetime', { at: entry.at }),
            }),
            el('td', { className: 'admin__nowrap', text: tx(t, actorText(entry.by)) }),
            el('td', { className: 'admin__history-text', text: entry.text }),
          ),
        ),
        'admin-announce-history-table',
      ),
    );
  };

  // --- events -----------------------------------------------------------------------------
  const invasionList = el('ul', { className: 'admin__list admin__list--rows' });
  const invasionState = el('p', { className: 'admin__state' });
  const stopButton = adminButton(
    t('ui.admin.events_stop'),
    () => command({ cmd: 'event_stop' }),
    'danger',
  );
  stopButton.setAttribute('data-testid', 'admin-event-stop');
  const xpMax = options.catalog?.xpBoostMaxFactor ?? null;
  const xpInput = adminInput({
    type: 'text',
    inputmode: 'decimal',
    placeholder: t('ui.admin.form.xp_placeholder'),
    'data-testid': 'admin-xp-factor',
  });
  // Round 3: the field takes the free width but gives way first, so the field and both buttons stay
  // on one row in the half-width column (feedback 7).
  xpInput.classList.add('admin-input--yield');
  const xpError = errorLine();
  const xpState = el('p', { className: 'admin__state' });
  const setXp = () => {
    const factor = parseXpFactor(xpInput.value, xpMax);
    showError(
      xpError,
      factor === null ? t('ui.gm.result.invalid_factor', { max: xpMax ?? 1 }) : null,
    );
    if (factor !== null) command({ cmd: 'event_xp', factor });
  };
  xpInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      setXp();
    }
  });
  const xpOff = adminButton(t('ui.admin.events_xp_off'), () =>
    command({ cmd: 'event_xp', factor: null }),
  );
  xpOff.setAttribute('data-testid', 'admin-xp-off');
  const xpSection = el(
    'div',
    { className: 'admin__group' },
    el('h3', { className: 'admin__heading', text: t('ui.admin.events_xp_label') }),
    xpState,
    formRow(
      t('ui.admin.form.xp_factor', { max: xpMax ?? 1 }),
      [xpInput, adminButton(t('ui.admin.events_xp_set'), setXp, 'primary'), xpOff],
      [muted(t('ui.admin.events_xp_hint', { max: xpMax ?? 1 })), xpError],
      'admin-xp-row',
    ),
  );
  xpSection.hidden = xpMax === null;
  const invasions = invasionsOf(options.catalog);
  // R2.3: a chain is one more row; it may run beside an invasion, so its button follows its own state.
  const chains = chainsOf(options.catalog);
  const startButtonOf = ({ id, nameKey }: { id: string; nameKey: string }): HTMLButtonElement => {
    const start = adminButton(t('ui.admin.events_start'), () =>
      command({ cmd: 'event_start', eventId: id }),
    );
    start.setAttribute('data-event', id);
    invasionList.append(
      el(
        'li',
        { className: 'admin__list-item' },
        el('span', { className: 'admin__list-name', text: t(nameKey) }),
        start,
      ),
    );
    return start;
  };
  const startButtons = invasions.map(startButtonOf);
  const chainButtons = chains.map(startButtonOf);
  // Round 3: Invaze and Násobek zkušeností side by side on a wide window (one column below).
  const eventsPanel = el(
    'div',
    { className: 'admin__tab-panel admin__tab-panel--columns' },
    el(
      'div',
      { className: 'admin__group' },
      el(
        'div',
        { className: 'admin__group-head', attrs: { 'data-testid': 'admin-invasion-head' } },
        el('h3', { className: 'admin__heading', text: t('ui.admin.events_invasions') }),
        stopButton,
      ),
      invasionState,
      startButtons.length + chainButtons.length > 0
        ? invasionList
        : muted(t('ui.admin.events_none')),
    ),
    xpSection,
  );
  const renderEvents = () => {
    const invasion = options.events?.invasion ?? null;
    const chain = options.events?.chain ?? null;
    const running = [invasion, chain].flatMap((entry) => (entry ? [t(entry.state.nameKey)] : []));
    invasionState.textContent =
      running.length > 0
        ? t('ui.admin.events_state', { name: running.join(', ') })
        : t('ui.admin.events_state_none');
    // Round 3: the buttons follow the state – stop only while an invasion runs (then it is the red
    // button on the heading row), start only while none runs, the manual factor off only while one
    // is set by hand (a scheduled window is not switched off here).
    // R2.3: with both running it ends the invasion first.
    stopButton.disabled = running.length === 0;
    setTitle(stopButton, running.length === 0 ? t('ui.admin.events_state_none') : '');
    for (const start of startButtons) {
      start.disabled = invasion !== null;
      setTitle(start, invasion === null ? '' : t('ui.admin.state_hints.invasion_running'));
    }
    for (const start of chainButtons) {
      start.disabled = chain !== null;
      setTitle(start, chain === null ? '' : t('ui.gm.result.event_running'));
    }
    const boost = options.events?.xpBoost ?? null;
    const factor = boost?.state.xpFactor;
    const manual = boost !== null && boost.state.xpSource === 'manual';
    xpOff.disabled = !manual;
    setTitle(
      xpOff,
      manual ? '' : t(boost ? 'ui.admin.state_hints.xp_scheduled' : 'ui.admin.events_xp_none'),
    );
    xpState.textContent =
      typeof factor === 'number'
        ? t(
            boost?.state.xpSource === 'schedule'
              ? 'ui.admin.state_hints.xp_current_schedule'
              : 'ui.admin.events_xp_current',
            { factor },
          )
        : t('ui.admin.events_xp_none');
  };

  // --- maintenance ------------------------------------------------------------------------
  const minutesInput = adminInput({
    type: 'number',
    min: '1',
    max: String(ADMIN_MAINTENANCE_MAX_MINUTES),
    step: '1',
    value: '10',
    'data-testid': 'admin-maintenance-minutes',
  });
  const reasonSelect = adminSelect();
  reasonSelect.append(
    el('option', { attrs: { value: '' }, text: t('ui.admin.maintenance_reason_none') }),
  );
  for (const reason of MAINTENANCE_REASONS) {
    reasonSelect.append(
      el('option', { attrs: { value: reason }, text: t(`ui.admin.reason_${reason}`) }),
    );
  }
  const maintenanceError = errorLine();
  const maintenanceState = el('p', { className: 'admin__state' });
  const announceButton = adminButton(
    t('ui.admin.maintenance_announce'),
    () => announceMaintenance(),
    'primary',
  );
  // Round 2: quick lead presets (content `moderation.gm.maintenance_presets_minutes`).
  const maintenancePresets = maintenancePresetsOf(options.catalog);
  const presetChips = chipGroup<number>(
    t('ui.admin.maintenance_form.presets'),
    maintenancePresets.map((minutes) => ({
      text: tx(t, durationLabel(minutes)),
      value: minutes,
    })),
    (a, b) => a === b,
    (minutes) => {
      minutesInput.value = String(minutes);
      syncPresets();
    },
  );
  const syncPresets = () => {
    const typed = Number(minutesInput.value.trim());
    presetChips.set(maintenancePresets.includes(typed) ? typed : null);
  };
  minutesInput.addEventListener('input', syncPresets);
  syncPresets();
  const announceMaintenance = () => {
    const inS = maintenanceLeadS(minutesInput.value);
    showError(
      maintenanceError,
      inS === null
        ? t('ui.admin.invalid_number', { min: 1, max: ADMIN_MAINTENANCE_MAX_MINUTES })
        : null,
    );
    if (inS === null) return;
    const reason = reasonSelect.value;
    command(
      (MAINTENANCE_REASONS as readonly string[]).includes(reason)
        ? { cmd: 'maintenance_announce', inS, reason: reason as MaintenanceReason }
        : { cmd: 'maintenance_announce', inS },
    );
  };
  const cancelMaintenance = adminButton(
    t('ui.admin.maintenance_cancel'),
    () => command({ cmd: 'maintenance_cancel' }),
    'danger',
  );
  const maintenanceForm = el(
    'div',
    { className: 'admin__group' },
    maintenanceState,
    el(
      'div',
      {
        className: 'admin-form admin-form--cols',
        attrs: { 'data-testid': 'admin-maintenance-form' },
      },
      formField(
        t('ui.admin.maintenance_minutes'),
        withUnit(minutesInput, t('ui.admin.maintenance_form.unit')),
        minutesInput,
      ),
      formField(t('ui.admin.maintenance_reason'), selectBox(reasonSelect), reasonSelect),
      el('div', { className: 'admin-form__actions' }, announceButton, cancelMaintenance),
    ),
    // Round 3: „Rychlá volba“ above its chips, like every other label.
    el(
      'div',
      {
        className: 'admin-form admin__presets',
        attrs: { 'data-testid': 'admin-maintenance-presets' },
      },
      maintenancePresets.length > 0
        ? el('span', { className: 'admin__label', text: t('ui.admin.maintenance_form.presets') })
        : null,
      maintenancePresets.length > 0 ? presetChips.element : null,
    ),
    muted(t('ui.admin.maintenance_form.minutes_hint', { max: ADMIN_MAINTENANCE_MAX_MINUTES })),
    maintenanceError,
  );
  const maintenanceHistoryBody = el('div', { className: 'admin__history-body' });
  const maintenanceHistorySection = el(
    'div',
    { className: 'admin__group', attrs: { 'data-testid': 'admin-maintenance-history' } },
    el('h3', { className: 'admin__heading', text: t('ui.admin.history.maintenance') }),
    maintenanceHistoryBody,
  );
  const adminOnly = muted(t('ui.admin.maintenance_admin_only'));
  const maintenancePanel = el(
    'div',
    { className: 'admin__tab-panel' },
    adminOnly,
    maintenanceForm,
    maintenanceHistorySection,
  );
  const renderMaintenance = () => {
    const allowed = maintenanceAllowed(role);
    adminOnly.hidden = allowed;
    maintenanceForm.hidden = !allowed;
    const state = context.maintenance();
    // Round 3: the same date format as the tables; announcing again needs the open window
    // cancelled first (the server would answer `maintenance_open`).
    maintenanceState.textContent =
      state.mode === 'countdown'
        ? t('ui.admin.state_hints.maintenance_scheduled', { at: state.deadlineMs })
        : state.mode === 'closing'
          ? t('notice.maintenance.closing')
          : t('ui.admin.maintenance_none');
    cancelMaintenance.disabled = state.mode === 'hidden';
    setTitle(cancelMaintenance, state.mode === 'hidden' ? t('ui.admin.maintenance_none') : '');
    announceButton.disabled = state.mode !== 'hidden';
    setTitle(
      announceButton,
      state.mode === 'hidden' ? '' : t('ui.admin.state_hints.maintenance_open'),
    );
    const history = context.maintenanceHistory();
    if (!history) {
      maintenanceHistoryBody.replaceChildren(muted(t('ui.loading')));
      return;
    }
    if (history.entries.length === 0) {
      maintenanceHistoryBody.replaceChildren(muted(t('ui.admin.history.maintenance_empty')));
      return;
    }
    const nowMs = context.now();
    maintenanceHistoryBody.replaceChildren(
      historyTable(
        [
          'ui.admin.history.col_shutdown',
          'ui.admin.history.col_reason_maintenance',
          'ui.admin.history.col_state',
          'ui.admin.history.col_announced',
        ],
        history.entries.map((entry) => {
          const stateText = maintenanceStateText(entry, nowMs);
          // Round 3: a planned window is information (gold), only a running one is red.
          const entryState = maintenanceEntryState(entry, nowMs);
          const chip =
            entryState === 'scheduled' ? 'info' : entryState === 'closing' ? 'active' : 'quiet';
          return el(
            'tr',
            {},
            el('td', {
              className: 'admin__nowrap',
              text: t('ui.admin.history.datetime', { at: entry.shutdownAt }),
            }),
            el('td', {
              text: entry.reason
                ? t(`ui.admin.reason_${entry.reason}`)
                : t('ui.admin.maintenance_reason_none'),
            }),
            el(
              'td',
              {},
              el('span', {
                className: `admin__chip admin__chip--${chip}`,
                text: tx(t, stateText),
              }),
            ),
            el('td', {
              text: t('ui.admin.history.announced', {
                at: entry.announcedAt,
                by: tx(t, actorText(entry.announcedBy)),
              }),
            }),
          );
        }),
        'admin-maintenance-history-table',
      ),
    );
  };

  // --- super mode (M4.15) -------------------------------------------------------------------
  const superTab = createSuperTab({
    t,
    speedFactor: options.catalog?.superSpeedFactor ?? null,
    command,
  });
  const renderSuper = () => superTab.render(context.superState(), context.superBusy());

  // --- bots (M4.19) -------------------------------------------------------------------------
  const botsTab = createBotsTab({
    t,
    command,
    others: () => Math.max(0, (options.players?.() ?? 1) - 1),
    confirmLoad: (players, start) =>
      openConfirmDialog(dialogs, {
        title: t('ui.admin.bots.load_confirm'),
        text: t('ui.admin.bots.load_players_warning', { count: players }),
        confirmLabel: t('ui.admin.bots.load_start'),
        confirm: start,
      }),
    confirmReset: (back, reset) =>
      openConfirmDialog(dialogs, {
        title: t('ui.admin.bots.reset_confirm'),
        text: t('ui.admin.bots.reset_text', { back }),
        confirmLabel: t('ui.admin.bots.reset_yes'),
        variant: 'caution',
        confirm: reset,
      }),
  });
  const renderBots = (lifeSaved = false) => {
    if (lifeSaved) botsTab.lifeSaved();
    botsTab.render({
      status: context.bots(),
      reports: context.botsReports(),
      admin: maintenanceAllowed(role),
      busy: context.botsBusy(),
    });
  };

  // --- quests -------------------------------------------------------------------------------
  const questsPanel = createQuestsPanel({ t, items: options.items });

  // --- accounts (U1) ------------------------------------------------------------------------
  const accounts = createAccountsPanel({
    ...{ t, items: options.items, now: context.now, command, drop: context.drop, actionButton },
    viewer: () => ({ role, ownName: options.ownName }),
    guests: context.guests,
  });

  // --- tabs ---------------------------------------------------------------------------------
  const panels: Record<AdminTab, HTMLElement> = {
    players: playersPanel,
    accounts: accounts.element,
    super: superTab.element,
    bugs: bugsPanel,
    announce: announcePanel,
    events: eventsPanel,
    quests: questsPanel.element,
    bots: botsTab.element,
    maintenance: maintenancePanel,
  };
  const badge = el('span', {
    className: 'admin__badge',
    attrs: { 'data-testid': 'admin-bugs-badge' },
  });
  badge.hidden = true;
  const tabButtons = new Map<AdminTab, HTMLButtonElement>();
  const tabList = el('div', {
    className: 'admin__tabs',
    attrs: { role: 'tablist', 'aria-label': t('ui.admin.title') },
  });
  // Round 4: tab ↔ panel linked both ways (`aria-controls` / `aria-labelledby`), so a screen
  // reader names every panel.
  panelSeq += 1;
  const tabId = (id: AdminTab) => `admin-tab-${panelSeq}-${id}`;
  const panelId = (id: AdminTab) => `admin-panel-${panelSeq}-${id}`;
  for (const id of ADMIN_TABS) {
    const node = el(
      'button',
      {
        className: 'admin__tab',
        attrs: {
          type: 'button',
          role: 'tab',
          id: tabId(id),
          'aria-controls': panelId(id),
          'data-tab': id,
        },
      },
      el('span', { text: t(TAB_LABELS[id]) }),
      id === 'bugs' ? badge : null,
    );
    node.addEventListener('click', () => selectTab(id));
    // ←/→ move between the tabs (the focus follows), Home/End jump to the first/last, as a tab
    // list should.
    node.addEventListener('keydown', (event) => {
      const next = tabAfterKey(id, event.key, tabsOf(role));
      if (next === null) return;
      event.preventDefault();
      selectTab(next);
      tabButtons.get(next)?.focus();
    });
    // The focus starts on the shown tab, never on „Zavřít“ (Enter/Space would close the window).
    if (id === context.tab) node.setAttribute('data-autofocus', '');
    tabButtons.set(id, node);
    panels[id].setAttribute('role', 'tabpanel');
    panels[id].setAttribute('id', panelId(id));
    panels[id].setAttribute('aria-labelledby', tabId(id));
    panels[id].setAttribute('data-panel', id);
  }
  /** The other ones are not even in the page. */
  const placeTabs = () => {
    tabList.replaceChildren(...tabsOf(role).flatMap((id) => tabButtons.get(id) ?? []));
  };
  placeTabs();
  const selectTab = (id: AdminTab) => {
    const changed = id !== tab;
    tab = id;
    for (const [key, node] of tabButtons) {
      const selected = key === tab;
      node.setAttribute('aria-selected', String(selected));
      node.classList.toggle('admin__tab--active', selected);
      node.setAttribute('tabindex', selected ? '0' : '-1');
      panels[key].hidden = !selected;
    }
    // Round 2: an answer belongs to the tab it came from.
    if (changed) clearResult();
    if (id === 'quests') questsPanel.show();
    accounts.show(id === 'accounts');
    actions.tabShown(id);
  };

  const closeButton = adminButton(t('ui.admin.close'), context.close);
  closeButton.setAttribute('data-testid', 'admin-close');
  const element = el(
    'section',
    {
      className: 'admin',
      // Round 2: the focus placed on the first tab at open draws no ring until a real key press
      // or click (so the active tab looks the same on every tab).
      attrs: { 'data-testid': 'admin-menu', 'data-quiet-focus': '' },
    },
    el(
      'header',
      { className: 'admin__header' },
      el('h2', { className: 'admin__title', text: t('ui.admin.title') }),
      closeButton,
    ),
    // Round 3: the answer of the last command sits at the right end of the tab bar, next to the tab
    // it belongs to (it clears on a tab change), so it never crowds the title.
    el('div', { className: 'admin__tabbar' }, tabList, result),
    el('div', { className: 'admin__body' }, ...ADMIN_TABS.map((id) => panels[id])),
  );
  const loud = () => element.removeAttribute('data-quiet-focus');
  element.addEventListener('keydown', loud);
  element.addEventListener('pointerdown', loud);
  selectTab(tab);
  renderPlayers();
  renderLookup();
  renderBugs();
  renderEvents();
  renderMaintenance();
  renderAnnouncements();
  renderSuper();
  renderBots();

  return {
    element,
    accounts,
    renderSuper,
    renderBots,
    selectTab,
    renderPlayers,
    renderLookup,
    renderBugs,
    renderEvents,
    renderMaintenance,
    renderAnnouncements,
    setRole(next) {
      role = next;
      placeTabs();
      if (!tabsOf(role).includes(tab)) {
        selectTab(ADMIN_TABS[0]);
        tabButtons.get(ADMIN_TABS[0])?.focus();
      }
      accounts.restart(role === 'admin');
      renderPlayers();
      renderLookup();
      renderMaintenance();
      renderBots();
    },
    dispose() {
      stopResultTimer();
      questsPanel.dispose();
      accounts.dispose();
    },
    focusReport(id) {
      bugRows.querySelector<HTMLElement>(`[data-report="${id}"]`)?.focus();
    },
    showPending() {
      if (!context.waiting()) return;
      paintResult(t('ui.admin.pending'), 'pending');
    },
    showResult(text, ok) {
      lastResult = { text, ok };
      paintResult(text, ok ? 'ok' : 'error');
      stopResultTimer();
      resultTimer = setTimeout(clearResult, ok ? ADMIN_RESULT_OK_MS : ADMIN_RESULT_ERROR_MS);
    },
    settle() {
      if (context.waiting()) paintResult(t('ui.admin.pending'), 'pending');
      else if (lastResult) paintResult(lastResult.text, lastResult.ok ? 'ok' : 'error');
      else paintResult('', 'empty');
    },
  };
}
