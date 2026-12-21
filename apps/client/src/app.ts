/**
 * Screen state machine: boot -> title -> auth | verify | characters -> world -> characters | title.
 * M4.1: an account that has not confirmed its e-mail sees the verify screen instead of the
 * character list; the `/verify-email#token=…` link is handled once at boot (verify_link).
 * M4.4: title screen, Esc game menu, backdrop/music/world rendering per screen
 * (`screenPresentation`), audio hooks; the shell parts live in their own `ui/*` modules.
 * M4.5: running (run intent → `set_run` / `move_to.run`, `run_state` pill), the orientation HUD
 * (`NavHud`: compass, minimap, zone map, area banner), difficulty colours and target of target,
 * key-binding driven hints and the ping indicator.
 * P1: password reset (forgot_password, and the `/reset-password#token=…` link read once at boot:
 * reset_password) and the bug report dialog from the game menu.
 * M4.6: WASD steering (`SteerController` polled every frame → `steer`, prediction and
 * reconciliation with `steer_ack` in the view), camera follow, the first-steps guide panel and the
 * dev-only latency simulation (`?lag=<ms>`).
 * Wires the API client, the session, the zone connection, the 3D view and the overlay screens.
 * The client only renders and sends intents; every rule is checked again by the server.
 */
import type { WorldGuide } from '@ronnage/content-schema';
import {
  PROTOCOL_VERSION,
  isEmailVerificationTokenFormat,
  type AccountView,
  type CharacterSummary,
  type CombatEventsMessage,
  type DiedMessage,
  type LevelUpMessage,
  type MetaResponse,
  type RunStateMessage,
  type SteerAckMessage,
  type XpGainMessage,
  type ZoneInfo,
} from '@ronnage/protocol';
import { isApiError, type ApiClient } from './api';
import { createNullGameAudio, type GameAudio } from './audio';
import type { ErrorBuffer } from './diagnostics/error-buffer';
import type { Translate } from './i18n/translator';
import type { EscapeKeyContext } from './input/escape-key';
import { MAX_MOVES_PER_SECOND } from './input/pointer';
import { primaryKeyText, type KeyBindings } from './input/keymap';
import { RunIntentSender } from './input/run-intent';
import { SteerController, type SteerSend } from './input/steer-controller';
import type { MoveAxes } from './input/steer-keys';
import { effectiveRun } from './input/world-keys';
import {
  ZoneConnection,
  retryDelayMs,
  watchZoneState,
  type ConnectionEnd,
  type MobSnapshot,
  type PlayerSnapshot,
} from './net';
import type { WorldView } from './render';
import { wrapAngle } from './render/camera-rig';
import { floatingTextFor } from './render/combat-fx';
import { loadZoneCollision } from './render/zone-collision';
import { loadZoneScene } from './render/zone-scenes';
import { SessionManager } from './session';
import { createSettingsStore, qualityProfile, type SettingsStore } from './settings';
import {
  createNavHud,
  type NavEntity,
  type NavHud,
  type NavSource,
  type NavStorage,
} from './ui/nav';
import { PING_INTERVAL_MS, PingMeter } from './ui/ping-meter';
import { levelIncreased } from './ui/progress-model';
import { withAlwaysRun } from './ui/settings/settings-model';
import { setTutorialRestartHandler } from './ui/settings/tutorial-restart';
import {
  bakedTutorial,
  createTutorialHud,
  restartTutorial,
  type TutorialHud,
  type TutorialStorage,
} from './ui/tutorial';
import { mobConBand, resolveTargetOf } from './ui/target-model';
import { nearbyCount, nextMoveSeq } from './util/intents';
import { LeaveGate } from './util/leave-gate';
import { readResetLink, type ResetLink } from './util/reset-link';
import { readVerifyLink, type VerifyLink, type VerifyLinkLocation } from './util/verify-link';
import {
  createAuthScreen,
  createCharactersScreen,
  createMessageScreen,
  createTitleScreen,
  createVerifyScreen,
  createWorldHud,
  errorOf,
  escapeAction,
  MOVE_NOTICE_MS,
  openGameMenu,
  openShellPanel,
  screenPresentation,
  type FormError,
  type GameMenu,
  type Hud,
  type ShellPanel,
  type ShellPanelContext,
  type ShellScreen,
  type WorldHud,
} from './ui';
import { openBugReportDialog } from './ui/bug-report-dialog';
// M4.7: chat panel, Deník, moderation UI and its own settings (`ronnage.chat.v1`).
import { bakedChatFilter, bakedContextMuteMinutes } from './chat/chat-filter';
import { browserChatStorage, createChatSettingsStore } from './chat/chat-settings';
import { createChatUi, type ChatUi } from './ui/chat';
import { resetLinkProblem } from './ui/reset-model';
import { createForgotPasswordScreen } from './ui/screens/forgot-password-screen';
import { createResetPasswordScreen } from './ui/screens/reset-password-screen';

export interface AppDeps {
  t: Translate;
  hud: Hud;
  api: ApiClient;
  /** Null when WebGL is unavailable (screens still work, the world is not drawn). */
  world: WorldView | null;
  /** Colyseus endpoint (`colyseusEndpoint(location.origin)`). */
  endpoint: string;
  /** `window.location`: the verify link (M4.1) is read from it once at boot. */
  location?: VerifyLinkLocation;
  /** `window.history`: removes the verify token from the address bar. */
  history?: Pick<History, 'replaceState'>;
  /** M4.4: client settings (settings panel on the title screen and in the Esc menu). */
  settings?: SettingsStore;
  /** M4.4: music and sounds (silent when absent, e.g. in tests). */
  audio?: GameAudio;
  /** M4.5: `bakedWorldGuide()` (areas, town, difficulty bands); null/absent = none. */
  worldGuide?: WorldGuide | null;
  /** M4.5: storage of the map pin and the explored-area fog (localStorage); null = memory only. */
  navStorage?: NavStorage | null;
  /** P1: recent client errors attached to bug reports (none when absent). */
  errors?: ErrorBuffer;
  /** M4.6: storage of the first-steps guide progress (localStorage); null/absent = memory only. */
  tutorialStorage?: TutorialStorage | null;
  /** M4.6 dev-only: simulated round trip in ms (`?lag=<ms>`, `simulatedLagFromSearch`); 0 = off. */
  simulatedLagMs?: number;
}

/** M4.6: what the app reads from the world input for steering (`WorldInput` in main.ts). */
export interface SteerInput {
  moveAxes(): MoveAxes;
  cameraRotating(): boolean;
}

/** M4.6: a frame of the drawn own figure longer than this (m) is a jump, not walking. */
const TUTORIAL_MAX_FRAME_MOVE_M = 2;

type ScreenName = ShellScreen;

/** Same i18n key as `HTTP_ERRORS.verification_token_invalid`, for a token of the wrong shape. */
const INVALID_LINK: FormError = { i18nKey: 'error.verification_token_invalid' };

interface ActiveWorld {
  character: CharacterSummary;
  connection: ZoneConnection;
  hud: WorldHud;
  unwatch: () => void;
  /** Set by pagehide when the connection was live, so pageshow (bfcache) rejoins. */
  resumeOnShow: boolean;
  /** Entity ids in `state.players` (the area of interest, incl. the own character). */
  visible: Set<number>;
  selfId: number | null;
  /** Latest snapshots of the visible players and mobs (target frame, kill notices). */
  players: Map<number, PlayerSnapshot>;
  mobs: Map<number, MobSnapshot>;
  /** Selected entity (M3), null when nothing is selected. */
  targetId: number | null;
  /** The own character is dead (from `died` or the own `dead` flag) and waits for `respawn`. */
  dead: boolean;
  /** Killer name shown on the death overlay (null = unknown). */
  killedBy: string | null;
  /** `performance.now()` of the last level-up notice: the kill notice of that tick must not hide it. */
  levelUpNoticeAt: number | null;
  /** M4.5: compass, minimap, zone map and area banner of this world visit. */
  nav: NavHud;
  /** M4.5: own level from `progress` (null before the first one). */
  level: number | null;
  /** M4.5: ping indicator samples and the timer that takes them. */
  ping: PingMeter;
  pingTimer: ReturnType<typeof setInterval> | null;
  /** P1: `welcome.zone.id` of the current connection (bug report context). */
  zoneId: string | null;
  /** M4.6: first-steps guide panel of this world visit (null when it could not be created). */
  tutorial: TutorialHud | null;
  /** M4.6: latest `run_state` (null before the first one). */
  runState: RunStateMessage | null;
  /** M4.6: `welcome.playerSpeedMps` / `welcome.runFactor` (exact server doubles). */
  playerSpeedMps: number;
  runFactor: number;
  /** M4.6: `seq` of the newest steering intent and its run flag (null = none sent). */
  steerSeq: number | null;
  steerRun: boolean;
  /** M4.6: drawn own position of the previous frame (guide distance). */
  lastPose: { x: number; z: number } | null;
  /** M4.7: chat panel and controller of this world visit. */
  chat: ChatUi;
}

const LOADING: FormError = { i18nKey: 'ui.loading' };
/**
 * Longest wait for the consented leave of the zone room before the character list is requested
 * anyway (M4.2 §7.2: the list must follow the server-side leave; a hung socket must not block).
 */
const LEAVE_WAIT_MS = 2000;

export class App {
  private readonly session: SessionManager;
  private meta: MetaResponse | null = null;
  private screen: ScreenName = 'boot';
  /** Bumped on every navigation; async continuations of an older screen are dropped. */
  private nav = 0;
  /** Nav token of the auth screen while its login/registration request is in flight. */
  private authPendingNav: number | null = null;
  private active: ActiveWorld | null = null;
  /** The session expired while in the world; shown when the player leaves it. */
  private sessionLost: FormError | null = null;
  /** Automatic retry of a failed screen load (server unreachable); cleared on navigation. */
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private retryAttempt = 0;
  /** The consented leave of the last world connection (M4.2 §7.2). */
  private readonly leaveGate = new LeaveGate(LEAVE_WAIT_MS);
  /** `seq` of the newest movement intent (click or stop); answers to older ones are ignored. */
  private moveSeq = 0;
  /** Verify link opened with the page; handled once after meta + restore (M4.1). */
  private pendingVerify: VerifyLink | null = null;
  /** P1: reset link opened with the page; handled once after meta (like `pendingVerify`). */
  private pendingReset: ResetLink | null = null;
  /** M4.4: music and sounds (silent without `deps.audio`). */
  private readonly audio: GameAudio;
  private readonly settings: SettingsStore;
  /** M4.4: the open in-world game menu (Esc), null when closed. */
  private menu: GameMenu | null = null;
  /** M4.5: a `run_hold` key is held (effective run = alwaysRun XOR held). */
  private runHold = false;
  private readonly runIntent = new RunIntentSender();
  private runTimer: ReturnType<typeof setTimeout> | null = null;
  /** M4.5: the page is visible (the nav HUD pauses while hidden). */
  private pageVisible = true;
  /** M4.5: `performance.now()` of the last minimap move. */
  private lastMapMoveMs = Number.NEGATIVE_INFINITY;
  /** M4.6: which `steer` messages the movement keys produce. */
  private readonly steer = new SteerController();
  private steerInput: SteerInput | null = null;
  /** M4.6: the one-time "stop moved to X" notice was shown (settings v2 → v3 migration). */
  private stopMovedShown = false;
  /** M4.7: chat settings (own key, kept across world visits). */
  private readonly chatSettings = createChatSettingsStore({ storage: browserChatStorage() });

  constructor(private readonly deps: AppDeps) {
    this.session = new SessionManager({
      api: deps.api,
      onExpired: (i18nKey) => this.onSessionExpired({ i18nKey }),
    });
    this.audio = deps.audio ?? createNullGameAudio();
    this.settings = deps.settings ?? createSettingsStore({ storage: null });
    // M4.5: "always run" and the key bindings apply at once in the world.
    let previous = this.settings.get();
    // M4.6: camera follow setting, the per-frame steering poll, the guide restart button.
    deps.world?.setCameraFollowEnabled(previous.camera.autoFollow);
    deps.world?.setFrameHook(() => this.worldFrame());
    setTutorialRestartHandler(() => this.restartTutorial());
    this.settings.subscribe((next) => {
      const before = previous;
      previous = next;
      if (next.controls.alwaysRun !== before.controls.alwaysRun) this.syncRun();
      if (next.camera.autoFollow !== before.camera.autoFollow) {
        this.deps.world?.setCameraFollowEnabled(next.camera.autoFollow);
      }
      const active = this.active;
      if (!active) return;
      if (next.controls.bindings !== before.controls.bindings) {
        active.hud.setHint(this.controlsHint(next.controls.bindings));
        active.tutorial?.refreshKeys();
      }
      if (next.interface.showPing !== before.interface.showPing) {
        active.hud.setPingVisible(next.interface.showPing);
      }
    });
  }

  async boot(): Promise<void> {
    // Before any await: take the token out of the address bar, history and Referer at once.
    // A retried boot finds `/` and keeps the link read the first time.
    const link = this.deps.location ? readVerifyLink(this.deps.location) : null;
    if (link) {
      this.pendingVerify = link;
      this.deps.history?.replaceState(null, '', '/');
    }
    const resetLink = this.deps.location ? readResetLink(this.deps.location) : null;
    if (resetLink) {
      this.pendingReset = resetLink;
      this.deps.history?.replaceState(null, '', '/');
    }
    const nav = this.navigate('boot');
    this.showMessage(LOADING);
    const [meta, restored] = await Promise.allSettled([
      this.deps.api.meta(),
      this.session.restore(),
    ]);
    if (nav !== this.nav) return;

    if (meta.status === 'rejected') {
      this.retryLater(nav, errorOf(meta.reason), () => void this.boot());
      return;
    }
    if (meta.value.protocolVersion !== PROTOCOL_VERSION) {
      // The server runs a newer (or older) protocol: only a reload with a fresh build helps
      // (the message asks the player to reload the page).
      this.showMessage({ i18nKey: 'error.outdated_client' });
      return;
    }
    this.retryAttempt = 0;
    this.meta = meta.value;
    this.deps.world?.setClassColors(meta.value.classes);

    const verifyLink = this.pendingVerify;
    if (verifyLink) {
      this.pendingVerify = null;
      void this.followVerifyLink(verifyLink.token);
      return;
    }
    const pendingReset = this.pendingReset;
    if (pendingReset) {
      this.pendingReset = null;
      this.showResetPassword(pendingReset.token);
      return;
    }
    // M4.4: the title screen (Pokračovat when the session was restored, else Hrát). A transient
    // failure of the restore (server unreachable) is shown as a notice there.
    this.showTitle(restored.status === 'rejected' ? errorOf(restored.reason) : null);
  }

  /** `pagehide`: leave with consent so the server frees the seat at once. */
  pageHidden(): void {
    const active = this.active;
    if (!active?.connection.active) return;
    active.resumeOnShow = true;
    void active.connection.stop();
  }

  /** `pageshow` from the back/forward cache: rejoin if the page was in the world. */
  pageShown(): void {
    const active = this.active;
    if (!active?.resumeOnShow) return;
    active.resumeOnShow = false;
    active.connection.start();
  }

  /**
   * True while joined to the zone and neither the game menu nor another overlay (P1: the bug
   * report dialog) is open (world input is accepted).
   */
  get inWorld(): boolean {
    return (
      this.screen === 'world' &&
      this.active?.connection.connected === true &&
      this.menu === null &&
      this.deps.hud.overlays.depth === 0
    );
  }

  /** M4.5: an overlay (zone map, panel, game menu) is open above the screen. */
  get overlayOpen(): boolean {
    return this.deps.hud.overlays.depth > 0;
  }

  /** M4.5 `document.visibilitychange`: the nav HUD pauses while the tab is hidden. */
  visibilityChanged(hidden: boolean): void {
    this.pageVisible = !hidden;
    this.active?.nav.setActive(this.pageVisible && this.menu === null);
  }

  /** M4.5 `run_hold` key pressed or released. */
  setRunHold(held: boolean): void {
    if (held === this.runHold) return;
    this.runHold = held;
    this.syncRun();
  }

  /** M4.5 `run_toggle`: flips "always run" (persisted) and says so. */
  toggleRun(): void {
    const next = !this.settings.get().controls.alwaysRun;
    this.settings.set(withAlwaysRun(this.settings.get(), next));
    if (this.screen === 'world') {
      this.active?.hud.showNotice(next ? 'ui.run.always_on' : 'ui.run.always_off');
    }
  }

  /** M4.5 `map`: opens or closes the zone map (never on top of another panel). */
  toggleMap(): void {
    const active = this.screen === 'world' ? this.active : null;
    if (!active) return;
    if (this.overlayOpen && !active.nav.mapOpen) return;
    active.nav.toggleMap();
    if (active.nav.mapOpen) active.tutorial?.panelOpened('map');
  }

  /** M4.5 minimap zoom keys. */
  zoomMinimap(steps: number): void {
    if (this.screen === 'world') this.active?.nav.zoomMinimap(steps);
  }

  /**
   * Esc (M4.4 §3.8, bound in the capture phase by `bindEscapeKey`): closes the top overlay, the
   * game menu, the character panel or the target, else opens the game menu; on the login screen
   * goes back to the title. Returns true when it acted (the key is then consumed).
   */
  escape(context: Partial<EscapeKeyContext> = {}): boolean {
    const active = this.screen === 'world' ? this.active : null;
    const action = escapeAction({
      screen: this.screen,
      overlayOpen: this.deps.hud.overlays.depth > (this.menu ? 1 : 0),
      menuOpen: this.menu !== null,
      statsOpen: active?.hud.progress.statsShown === true,
      hasTarget:
        active !== null && !active.dead && active.targetId !== null && active.connection.connected,
      textEntry: context.textEntry === true,
      authPending: this.screen === 'auth' && this.authPendingNav === this.nav,
    });
    switch (action) {
      case 'close_overlay':
        this.deps.hud.overlays.closeTop();
        return true;
      case 'close_menu':
        this.menu?.close();
        return true;
      case 'close_stats':
        this.toggleStats();
        return true;
      case 'clear_target':
        this.clearTarget();
        return true;
      case 'open_menu':
        this.openMenu();
        return true;
      case 'back_to_title':
        this.showTitle();
        return true;
      case 'none':
        return false;
    }
  }

  /** Opens the game menu (Esc, "Herní nabídka" button). The game keeps running underneath. */
  openMenu(): void {
    if (this.screen !== 'world' || !this.active || this.menu) return;
    const active = this.active;
    // M4.5: no map under the menu, and no nav redraws while it is open.
    if (active.nav.mapOpen) active.nav.toggleMap();
    active.nav.setActive(false);
    this.menu = openGameMenu({
      ...this.shellContext(),
      audio: this.audio,
      leave: () => this.leaveWorld(),
      logout: () => void this.logout(),
      reportBug: () => {
        this.menu?.close();
        this.openBugReport();
      },
      onClosed: () => {
        this.menu = null;
        if (this.active === active) active.nav.setActive(this.pageVisible);
      },
    });
  }

  /**
   * P1: "Nahlásit chybu" (game menu). The context is taken now: the character, the zone of the
   * connection and the last own position (nulls when not known yet).
   */
  private openBugReport(): void {
    const active = this.screen === 'world' ? this.active : null;
    if (!active) return;
    const self = active.selfId === null ? undefined : active.players.get(active.selfId);
    const errors = this.deps.errors;
    openBugReportDialog({
      t: this.deps.t,
      overlays: this.deps.hud.overlays,
      clientVersion: __APP_VERSION__,
      context: {
        characterId: active.character.id,
        zoneId: active.zoneId,
        position: self ? { x: self.x, z: self.z } : null,
      },
      errors: () => errors?.entries() ?? [],
      submit: (body) =>
        this.session.withAccessToken((token) => this.deps.api.submitBugReport(token, body)),
    });
  }

  /** The joined world while the own character is alive (movement and combat input allowed). */
  private aliveWorld(): ActiveWorld | null {
    const active = this.active;
    return active && this.screen === 'world' && !active.dead ? active : null;
  }

  /** Selects an entity (click on it, Tab) and tells the server (`target`). */
  selectTarget(entityId: number): void {
    const active = this.aliveWorld();
    if (!active || active.targetId === entityId) return;
    if (!active.connection.send('target', { entityId })) return;
    this.setTarget(active, entityId);
    active.tutorial?.targetSelected();
  }

  /** Esc: clears the selection. */
  clearTarget(): void {
    const active = this.aliveWorld();
    if (!active || active.targetId === null) return;
    if (!active.connection.send('target', { entityId: null })) return;
    this.setTarget(active, null);
  }

  /** Tab: the next nearest alive visible mob. */
  tabTarget(): void {
    const active = this.aliveWorld();
    const next = active ? this.deps.world?.nextTabTarget(active.targetId) : null;
    if (next !== null && next !== undefined) this.selectTarget(next);
  }

  /**
   * Auto-attack `entityId` (right click) or the current target (`F`, attack button). The server
   * walks the character into range: its approach path answers this `seq` (no local prediction).
   */
  attack(entityId: number | null = null): void {
    const active = this.aliveWorld();
    if (!active) return;
    const id = entityId ?? active.targetId;
    if (id === null) return;
    if (id !== active.targetId) this.selectTarget(id);
    this.takeOverFromKeys(active);
    const seq = nextMoveSeq(this.moveSeq);
    if (!active.connection.send('attack', { entityId: id, seq })) return;
    this.moveSeq = seq;
    this.deps.world?.expectPath(seq);
  }

  /** `C`: opens or closes the character stats panel (M4; also while dead). */
  toggleStats(): void {
    const active = this.active;
    if (!active || this.screen !== 'world') return;
    active.hud.progress.toggleStats();
    if (active.hud.progress.statsShown) active.tutorial?.panelOpened('character');
  }

  /** Death overlay button: back to town. */
  respawn(): void {
    const active = this.active;
    if (!active || this.screen !== 'world' || !active.dead) return;
    active.connection.send('respawn', {});
  }

  /**
   * Click-to-move: sends `move_to` and marks the point at once; the figure walks when the server's
   * `path` arrives (ADR 0012: no straight-line prediction through obstacles).
   */
  moveTo(x: number, z: number): void {
    const active = this.aliveWorld();
    if (!active) return;
    this.takeOverFromKeys(active);
    const seq = nextMoveSeq(this.moveSeq);
    // M4.5: every move carries the effective run state (the server sets the intent first).
    const run = this.effectiveRun();
    if (!active.connection.send('move_to', { x, z, seq, run })) return;
    this.runIntent.markSent(run);
    this.moveSeq = seq;
    this.deps.world?.moveIntent(x, z, seq);
  }

  /**
   * M4.5: minimap click → the same `move_to` as a ground click, capped like ground clicks
   * (`MAX_MOVES_PER_SECOND`, below the server's limit); extra clicks inside the interval drop.
   */
  private moveFromMap(x: number, z: number): void {
    const now = performance.now();
    if (now - this.lastMapMoveMs < 1000 / MAX_MOVES_PER_SECOND) return;
    this.lastMapMoveMs = now;
    this.moveTo(x, z);
  }

  /** `X` (M4.6, was `S`): stop where the character stands. */
  stopMoving(): void {
    const active = this.aliveWorld();
    if (!active) return;
    this.takeOverFromKeys(active);
    const seq = nextMoveSeq(this.moveSeq);
    if (!active.connection.send('stop', { seq })) return;
    this.moveSeq = seq;
    this.deps.world?.stopMove(seq);
  }

  /** M4.4: title screen; Hrát/Pokračovat leads to the login or to the account (verify, lobby). */
  private showTitle(notice: FormError | null = null): void {
    this.navigate('title');
    const signedIn = this.session.isAuthenticated && !this.sessionLost;
    this.deps.hud.show(
      createTitleScreen({
        t: this.deps.t,
        signedIn,
        email: signedIn ? (this.session.account?.email ?? null) : null,
        notice,
        settings: this.settings,
        play: () => (signedIn ? this.showAccount() : this.showAuth(this.sessionLost)),
        logout: () => void this.logout(),
        openPanel: (panel: ShellPanel) => openShellPanel(panel, this.shellContext(), 'side'),
      }),
    );
  }

  private shellContext(): ShellPanelContext {
    return {
      t: this.deps.t,
      overlays: this.deps.hud.overlays,
      settings: this.settings,
      version: __APP_VERSION__,
    };
  }

  private showAuth(notice: FormError | null = null): void {
    const nav = this.navigate('auth');
    this.sessionLost = null;
    const { t } = this.deps;
    // While a login/registration request is in flight the player cannot leave the screen (Zpět is
    // disabled, Esc does nothing); the nav guard below is the safety net if something else (e.g. a
    // session-expiry notice) navigates away meanwhile.
    const submit = async (request: () => Promise<unknown>, then: () => void): Promise<void> => {
      this.authPendingNav = nav;
      try {
        await request();
      } finally {
        if (this.authPendingNav === nav) this.authPendingNav = null;
      }
      if (nav === this.nav) then();
      // Left meanwhile and now on an untouched title screen: refresh its menu to the signed-in one.
      else if (this.screen === 'title' && this.deps.hud.overlays.depth === 0) this.showTitle();
    };
    this.deps.hud.show(
      createAuthScreen({
        t,
        notice,
        back: () => {
          if (this.authPendingNav !== this.nav) this.showTitle();
        },
        ...(this.meta?.passwordReset.enabled === true
          ? {
              forgotPassword: (email: string) => {
                if (this.authPendingNav !== this.nav) this.showForgotPassword(email);
              },
            }
          : {}),
        login: (email, password) =>
          submit(
            () => this.session.login({ email, password }),
            () => this.showAccount(),
          ),
        register: (email, password) =>
          submit(
            () => this.session.register({ email, password }),
            // The first link was sent with the registration: start the resend countdown.
            () => this.showAccount(this.meta?.emailVerification.resendCooldownS ?? 0),
          ),
      }),
    );
  }

  /** P1: "Zapomenuté heslo" – asks for a reset link (always 204, no hint whether the account exists). */
  private showForgotPassword(email = ''): void {
    this.navigate('forgot_password');
    const meta = this.meta;
    if (!meta) {
      void this.boot();
      return;
    }
    this.deps.hud.show(
      createForgotPasswordScreen({
        t: this.deps.t,
        initialEmail: email,
        linkTtlS: meta.passwordReset.linkTtlS,
        resendCooldownS: meta.passwordReset.resendCooldownS,
        request: (address) => this.deps.api.requestPasswordReset(address),
        back: () => this.showAuth(),
      }),
    );
  }

  /**
   * P1: the page was opened from the reset e-mail. A missing or malformed token is answered
   * without a request; otherwise the new-password form POSTs the token with the password (never
   * on mere opening, so link scanners change nothing).
   */
  private showResetPassword(token: string | null): void {
    const nav = this.navigate('reset_password');
    const problem = resetLinkProblem(token);
    if (problem || token === null) {
      this.showResetDeadLink(problem ?? { i18nKey: 'ui.reset.missing_token' });
      return;
    }
    this.deps.hud.show(
      createResetPasswordScreen({
        t: this.deps.t,
        confirm: async (password) => {
          await this.deps.api.confirmPasswordReset(token, password);
          if (nav !== this.nav) return;
          // The server revoked every refresh session of the account; if this tab was logged in
          // (as that account or another one), start from a clean login.
          if (this.session.isAuthenticated) {
            await this.session.logout();
            if (nav !== this.nav) return;
          }
          this.sessionLost = null;
          this.deps.hud.show(
            createMessageScreen({
              t: this.deps.t,
              message: { i18nKey: 'ui.reset.success' },
              action: { labelKey: 'ui.reset.login', run: () => this.showAuth() },
            }),
          );
        },
        deadLink: (message) => {
          if (nav === this.nav) this.showResetDeadLink(message);
        },
        back: () => this.showAuth(),
      }),
    );
  }

  /** The reset link cannot be used: why, and "Poslat nový odkaz" (→ the forgot screen). */
  private showResetDeadLink(message: FormError): void {
    this.deps.hud.show(
      createMessageScreen({
        t: this.deps.t,
        message,
        error: true,
        action: { labelKey: 'ui.reset.request_new', run: () => this.showForgotPassword() },
      }),
    );
  }

  /** True when the server requires a confirmed e-mail and this account has not confirmed it. */
  private needsVerification(account: AccountView | null = this.session.account): boolean {
    return this.meta?.emailVerification.required === true && account?.emailVerified === false;
  }

  /** After login, registration or a restored session: verify screen or the character list. */
  private showAccount(initialCooldownS = 0): void {
    if (this.needsVerification()) this.showVerify(null, initialCooldownS);
    else void this.showCharacters();
  }

  /**
   * The server says the e-mail is not confirmed (403 on characters, 4007 on join) although the
   * cached account said otherwise: remember it and show the verify screen.
   */
  private emailNotVerified(): void {
    const account = this.session.account;
    if (account?.emailVerified) this.session.updateAccount({ ...account, emailVerified: false });
    this.showVerify({ i18nKey: 'error.email_not_verified' });
  }

  /** "Potvrď e-mail" (M4.1) instead of the character list. */
  private showVerify(notice: FormError | null = null, initialCooldownS = 0): void {
    const nav = this.navigate('verify');
    const meta = this.meta;
    const account = this.session.account;
    if (!meta) {
      void this.boot();
      return;
    }
    if (this.sessionLost || !account) {
      this.showAuth(this.sessionLost);
      return;
    }
    const { api } = this.deps;
    this.deps.hud.show(
      createVerifyScreen({
        t: this.deps.t,
        email: account.email,
        linkTtlS: meta.emailVerification.linkTtlS,
        resendCooldownS: meta.emailVerification.resendCooldownS,
        initialCooldownS,
        notice,
        resend: () => this.session.withAccessToken((token) => api.resendVerification(token)),
        check: async () => {
          const me = await this.session.withAccessToken((token) => api.me(token));
          if (nav !== this.nav) return false;
          this.session.updateAccount(me.account);
          if (!me.account.emailVerified) return false;
          void this.showCharacters();
          return true;
        },
        logout: () => void this.logout(),
      }),
    );
  }

  /**
   * The page was opened from the verification e-mail: POST the token (never a GET) and show the
   * outcome. Works logged in or not; the action continues to the game or to the login.
   */
  private async followVerifyLink(token: string | null): Promise<void> {
    const nav = this.navigate('verify_link');
    if (token === null || !isEmailVerificationTokenFormat(token)) {
      this.showVerifyOutcome(
        token === null ? { i18nKey: 'ui.verify.missing_token' } : INVALID_LINK,
        true,
      );
      return;
    }
    this.showMessage({ i18nKey: 'ui.verify.verifying' }, false);

    let status;
    try {
      ({ status } = await this.deps.api.verifyEmail(token));
    } catch (error) {
      if (nav !== this.nav) return;
      if (isTransient(error)) {
        this.retryLater(nav, errorOf(error), () => void this.followVerifyLink(token));
      } else {
        this.retryAttempt = 0;
        this.showVerifyOutcome(errorOf(error), true);
      }
      return;
    }
    if (nav !== this.nav) return;
    this.retryAttempt = 0;
    if (this.session.isAuthenticated) {
      // Logged in (possibly as another account): refresh the cached state for the gate.
      try {
        const me = await this.session.withAccessToken((accessToken) =>
          this.deps.api.me(accessToken),
        );
        this.session.updateAccount(me.account);
      } catch {
        // The character list or the verify screen re-checks with the server anyway.
      }
      if (nav !== this.nav) return;
    }
    this.showVerifyOutcome(
      { i18nKey: status === 'verified' ? 'ui.verify.success' : 'ui.verify.already' },
      false,
    );
  }

  /** Result of the verify link with "Pokračovat" (logged in) or "Přihlásit se". */
  private showVerifyOutcome(message: FormError, error: boolean): void {
    const signedIn = this.session.isAuthenticated && !this.sessionLost;
    this.deps.hud.show(
      createMessageScreen({
        t: this.deps.t,
        message,
        error,
        action: signedIn
          ? { labelKey: 'ui.verify.continue', run: () => this.showAccount() }
          : { labelKey: 'ui.verify.login', run: () => this.showAuth() },
      }),
    );
  }

  private async showCharacters(notice: FormError | null = null): Promise<void> {
    const nav = this.navigate('characters');
    const meta = this.meta;
    if (!meta) return this.boot();
    if (this.sessionLost || !this.session.isAuthenticated) {
      this.showAuth(this.sessionLost);
      return;
    }
    if (this.needsVerification()) {
      this.showVerify();
      return;
    }
    this.showMessage(LOADING);
    // Right after leaving the world: the server must have processed the leave first, so the list
    // waits for the leave save (save barrier) instead of racing it on another connection.
    if (this.leaveGate.leaving) {
      await this.leaveGate.wait();
      if (nav !== this.nav) return;
    }

    let list;
    try {
      list = await this.session.withAccessToken((token) => this.deps.api.listCharacters(token));
    } catch (error) {
      if (nav !== this.nav) return;
      if (isEmailNotVerified(error)) {
        this.emailNotVerified();
      } else if (!this.session.isAuthenticated || (isApiError(error) && error.status === 401)) {
        this.showAuth(errorOf(error));
      } else {
        this.retryLater(nav, errorOf(error), () => void this.showCharacters(notice));
      }
      return;
    }
    if (nav !== this.nav) return;
    this.retryAttempt = 0;

    this.deps.hud.show(
      createCharactersScreen({
        t: this.deps.t,
        meta,
        characters: list.characters,
        maxCharacters: list.maxCharacters,
        accountEmail: this.session.account?.email ?? null,
        notice,
        create: async (name, classId, appearance) => {
          try {
            await this.session.withAccessToken((token) =>
              this.deps.api.createCharacter(token, {
                name,
                classId,
                ...(appearance ? { appearance: { ...appearance } } : {}),
              }),
            );
          } catch (error) {
            if (!isEmailNotVerified(error)) throw error;
            if (nav === this.nav) this.emailNotVerified();
            return;
          }
          if (nav === this.nav) void this.showCharacters();
        },
        enter: (character) => this.enterWorld(character),
        logout: () => void this.logout(),
        backToTitle: () => this.showTitle(),
        previewPixelRatioCap: qualityProfile(this.settings.get().graphics.quality).pixelRatioCap,
        previewModels: qualityProfile(this.settings.get().graphics.quality).models,
      }),
    );
  }

  private enterWorld(character: CharacterSummary): void {
    const navToken = this.navigate('world');
    const { t, world, hud } = this.deps;
    const worldHud = createWorldHud({
      t,
      characterName: character.name,
      openMenu: () => this.openMenu(),
      attack: () => this.attack(),
      respawn: () => this.respawn(),
    });
    hud.show(worldHud);
    world?.clearPlayers();
    const settings = this.settings.get();
    worldHud.setHint(this.controlsHint(settings.controls.bindings));
    worldHud.setPingVisible(settings.interface.showPing);
    // M4.6: steering starts from scratch in every world visit; dev latency badge; the guide.
    this.steer.reset();
    const lagMs = this.deps.simulatedLagMs ?? 0;
    worldHud.setLagBadge(lagMs > 0 ? lagMs : null);
    const tutorial = this.createTutorial(worldHud);

    let unwatch: (() => void) | null = null;
    const visible = new Set<number>();
    const own = () => (this.active?.connection === connection ? this.active : null);
    // M4.5: the orientation HUD reads the world through this source (≤ 10 Hz).
    const source: NavSource = {
      selfPose: () => world?.selfPose() ?? null,
      selfLevel: () => {
        const active = own();
        if (!active) return 1;
        const self = active.selfId === null ? undefined : active.players.get(active.selfId);
        return active.level ?? self?.level ?? 1;
      },
      cameraBearing: () => (world ? wrapAngle(-world.rig.currentYaw) : 0),
      entities: () => navEntities(own()),
      targetId: () => own()?.targetId ?? null,
    };
    const navHud = createNavHud({
      t,
      overlays: hud.overlays,
      settings: this.settings,
      guide: this.deps.worldGuide ?? null,
      source,
      moveTo: (x, z) => this.moveFromMap(x, z),
      storage: this.deps.navStorage ?? null,
      characterId: character.id,
    });
    worldHud.mountNav(navHud.element);
    navHud.setActive(this.pageVisible);
    // M4.7: chat (messages through `onRoom`, intents through `connection.send`).
    const chat = createChatUi({
      t,
      overlays: hud.overlays,
      settings: this.chatSettings,
      filter: bakedChatFilter(),
      contextMuteMinutes: bakedContextMuteMinutes(),
      ownName: character.name,
      send: (type, payload) => connection.send(type, payload),
      bubbles: world,
      toast: (key, params) => worldHud.showNotice(key, params),
      canOpen: () => this.inWorld && own() !== null,
      bindings: () => this.settings.get().controls.bindings,
    });
    worldHud.mountChat(chat.element);
    const updateNearby = () => {
      if (this.active?.connection === connection) {
        worldHud.setNearbyCount(nearbyCount(visible, this.active.selfId));
      }
    };
    const connection = new ZoneConnection({
      endpoint: this.deps.endpoint,
      credentials: async () => {
        const accessToken = await this.session.freshAccessToken();
        return accessToken ? { accessToken, characterId: character.id } : null;
      },
      refreshCredentials: () => this.session.refresh(),
      onStatus: (status) => {
        worldHud.setStatus(status);
        if (status.kind === 'connected' && status.serverVersion) {
          hud.setServerVersion(status.serverVersion);
        }
      },
      onWelcome: (message) => {
        const active = own();
        if (active) {
          active.zoneId = message.zone.id;
          active.playerSpeedMps = message.playerSpeedMps;
          active.runFactor = message.runFactor;
        }
        world?.placeZone(message.zone);
        world?.setPlayerSpeed(message.playerSpeedMps);
        // M4.6: one predicted steering step per server tick, against the zone's collision grid.
        world?.setTickRate(message.tickRateHz);
        this.loadCollision(navToken, message.zone, world);
        worldHud.setZone(message.zone.nameKey);
        this.audio.setZone(message.zone, null);
        navHud.setZone(message.zone, null);
        this.showZoneScene(navToken, message.zone, world, navHud);
      },
      onSelf: (entityId) => {
        const active = own();
        if (active) {
          active.selfId = entityId;
          // M4.6: spawn, takeover or reconnect: the server knows no steering intent of ours.
          active.steerSeq = null;
          active.lastPose = null;
        }
        this.steer.reset();
        world?.setSelf(entityId);
        updateNearby();
        const self = active?.players.get(entityId);
        if (active && self) this.selfChanged(active, self);
        if (active) this.viewerLevelChanged(active);
        // M4.5: the server does not keep the run intent across spawn/takeover/reconnect.
        this.syncRun(true);
      },
      onPath: (message) => {
        // M4.5: a re-timed path (walk/run switch, ADR 0016) is the same route at another speed
        // under the seq of the path being walked, which may be older than the newest click
        // (e.g. `move_to {run}` re-timed the old path and was then rejected): the figure motion
        // decides whether it applies; the move marker stays where it is.
        if (message.retimed === true) {
          world?.retimePath(message.points, message.speed, message.seq);
          return;
        }
        // Answers to superseded clicks are dropped; the newest intent decides.
        if (message.seq !== this.moveSeq) return;
        const partial = message.partial === true;
        world?.followPath(message.points, message.speed, message.seq, partial);
        // Long detour (ADR 0012): the character walks the first part; the player clicks again.
        if (partial && own()) worldHud.showNotice('ui.world.partial_path');
      },
      onMoveRejected: (message) => {
        if (message.seq !== this.moveSeq) return;
        world?.rejectMove(message.seq);
        worldHud.showMoveRejected(message.i18nKey);
        // M4.6: a refused steering intent (dead, invalid): the keys count again once changed.
        if (message.seq === own()?.steerSeq) this.steer.suppressUntilKeysChange();
      },
      onSteerAck: (message) => {
        const active = own();
        if (active) this.steerAcked(active, message);
      },
      onCombatEvents: (message) => {
        const active = own();
        if (active) this.showCombatEvents(active, message);
      },
      onVitals: (message) => {
        if (own()) worldHud.combat.setVitals(message);
      },
      onAutoAttack: (message) => {
        if (!own()) return;
        worldHud.combat.setAutoAttacking(message.target !== null);
        this.audio.setAutoAttacking(message.target !== null);
        if (message.target !== null) own()?.tutorial?.autoAttackStarted();
      },
      onCombatRejected: (message) => {
        if (own()) worldHud.showNotice(message.i18nKey);
      },
      onDied: (message) => {
        const active = own();
        if (active) this.died(active, message);
      },
      onProgress: (message) => {
        const active = own();
        if (!active) return;
        worldHud.progress.setProgress(message);
        worldHud.combat.setLevel(message.level);
        if (active.level !== message.level) {
          active.level = message.level;
          this.viewerLevelChanged(active);
        }
      },
      onRunState: (message) => {
        const active = own();
        if (active) this.runStateChanged(active, message);
      },
      onStats: (message) => {
        if (own()) worldHud.progress.setStats(message);
      },
      onXpGain: (message) => {
        const active = own();
        if (active) this.xpGained(active, message);
      },
      onLevelUp: (message) => {
        const active = own();
        if (active) this.leveledUp(active, message);
      },
      onRoom: (room) => {
        chat.setRoom(room);
        unwatch?.();
        unwatch = null;
        world?.clearPlayers();
        visible.clear();
        const active = own();
        if (active) {
          active.selfId = null;
          active.players.clear();
          active.mobs.clear();
          this.setTarget(active, null);
          active.ping.reset();
          // M4.6: a new room knows nothing of our steering (or of the run lockout).
          active.steerSeq = null;
          active.runState = null;
          active.lastPose = null;
        }
        this.steer.reset();
        world?.setCameraFollow(null);
        // M4.5: a new room knows nothing of the run intent; the pill waits for `run_state`.
        this.runIntent.reset();
        this.clearRunTimer();
        worldHud.setRunState(null);
        worldHud.setPing(null, null);
        // A new room (rejoin, takeover, reconnect after a restart) re-sends `auto_attack` only when
        // an attack is running, so start from "not attacking".
        worldHud.combat.setAutoAttacking(false);
        this.audio.setAutoAttacking(false);
        if (!room) return;
        unwatch = watchZoneState(room, {
          playerAdded: (player) => {
            visible.add(player.id);
            world?.upsertPlayer(player);
            this.entityChanged(own(), player, null);
            updateNearby();
          },
          playerChanged: (player) => {
            world?.upsertPlayer(player);
            this.entityChanged(own(), player, null);
          },
          playerRemoved: (id) => {
            visible.delete(id);
            world?.removePlayer(id);
            this.entityRemoved(own(), id);
            updateNearby();
          },
          playerCount: (count) => worldHud.setPlayerCount(count),
          mobAdded: (mob) => {
            world?.upsertMob(mob);
            this.entityChanged(own(), null, mob);
          },
          mobChanged: (mob) => {
            world?.upsertMob(mob);
            this.entityChanged(own(), null, mob);
          },
          mobRemoved: (id) => {
            world?.removeMob(id);
            this.entityRemoved(own(), id);
          },
        });
      },
      onEnd: (end) => this.onWorldEnded(end),
      ...(lagMs > 0 ? { simulatedLagMs: lagMs } : {}),
    });
    this.active = {
      character,
      connection,
      hud: worldHud,
      unwatch: () => unwatch?.(),
      resumeOnShow: false,
      visible,
      selfId: null,
      players: new Map(),
      mobs: new Map(),
      targetId: null,
      dead: false,
      killedBy: null,
      levelUpNoticeAt: null,
      nav: navHud,
      level: null,
      ping: new PingMeter(),
      pingTimer: null,
      zoneId: null,
      tutorial,
      runState: null,
      playerSpeedMps: 0,
      runFactor: 1,
      steerSeq: null,
      steerRun: false,
      lastPose: null,
      chat,
    };
    this.startPing(this.active);
    tutorial?.start(character.id, character.level);
    this.showStopMovedNotice(worldHud);
    connection.start();
  }

  // --- M4.6: steering, guide ------------------------------------------------------------------

  /** main.ts hands over the world input (movement keys, camera rotation) once it is bound. */
  setSteerInput(input: SteerInput | null): void {
    this.steerInput = input;
  }

  /**
   * The held movement keys changed (`moveKeysChanged`): poll at once instead of waiting for the
   * next frame (no frame of latency on a press or release).
   */
  moveKeysChanged(): void {
    this.pollSteer();
  }

  /** Every rendered frame, before the own figure moves (`WorldView.setFrameHook`). */
  private worldFrame(): void {
    this.pollSteer();
    this.trackGuideDistance();
  }

  private pollSteer(): void {
    const active = this.active;
    const world = this.deps.world;
    const input = this.steerInput;
    if (!active || !world || !input) return;
    const send = this.steer.update({
      nowMs: performance.now(),
      axes: input.moveAxes(),
      cameraYaw: world.rig.currentYaw,
      userRotating: input.cameraRotating(),
      run: this.effectiveRun(),
      enabled: this.inWorld && !active.dead && active.selfId !== null,
    });
    const heading = this.steer.heading;
    world.setCameraFollow(heading === null ? null : { heading, forward: this.steer.forward });
    if (send) this.sendSteer(active, send);
  }

  /** Sends a steering message: a heartbeat repeats the current `seq`, a change takes a new one. */
  private sendSteer(active: ActiveWorld, send: SteerSend): void {
    if (send.heartbeat) {
      if (active.steerSeq !== null) {
        active.connection.send('steer', {
          angle: send.angle,
          seq: active.steerSeq,
          run: send.run,
        });
      }
      return;
    }
    const seq = nextMoveSeq(this.moveSeq);
    if (!active.connection.send('steer', { angle: send.angle, seq, run: send.run })) return;
    // Shared counter with move_to/stop/attack: answers to older clicks are dropped from now on.
    this.moveSeq = seq;
    active.steerSeq = seq;
    active.steerRun = send.run;
    this.runIntent.markSent(send.run);
    this.deps.world?.steerIntent(seq, send.angle, this.steerSpeedMps(active, send.run));
  }

  /**
   * A click, minimap click, attack or stop takes over from the keys: release a running steering
   * first (same tick on the server, so the new intent never races a live one), then ignore the
   * keys until the held set changes.
   */
  private takeOverFromKeys(active: ActiveWorld): void {
    if (this.steer.steering) {
      const seq = nextMoveSeq(this.moveSeq);
      const run = this.effectiveRun();
      if (active.connection.send('steer', { angle: null, seq, run })) {
        this.moveSeq = seq;
        active.steerSeq = seq;
        active.steerRun = run;
        this.runIntent.markSent(run);
        this.deps.world?.steerIntent(seq, null, this.steerSpeedMps(active, run));
      }
    }
    this.steer.suppressUntilKeysChange();
  }

  /** Exact server speed of a steering intent (ADR 0016: run factor unless locked by combat). */
  private steerSpeedMps(active: ActiveWorld, run: boolean): number {
    const running = run && active.runState?.locked !== true;
    return running ? active.playerSpeedMps * active.runFactor : active.playerSpeedMps;
  }

  /** `steer_ack`: reconcile; react when the server ended the current intent. */
  private steerAcked(active: ActiveWorld, message: SteerAckMessage): void {
    this.deps.world?.steerAck(message);
    if (message.seq !== active.steerSeq || message.active || !this.steer.steering) return;
    switch (message.ended) {
      case 'expired':
        // Heartbeats did not arrive in time (hidden tab, lag spike): keys still held → new intent.
        if (!active.dead) this.steer.restart();
        break;
      case 'superseded':
      case 'immobile':
        // The server took over (planned path, death): no heartbeats for a dead intent.
        this.steer.suppressUntilKeysChange();
        break;
      default:
        break;
    }
  }

  /** Loads the zone's collision grid (own chunk); without it steering is sent but not predicted. */
  private loadCollision(nav: number, zone: ZoneInfo, world: WorldView | null): void {
    if (!world) return;
    loadZoneCollision(zone).then(
      (grid) => {
        if (nav === this.nav) world.setCollisionGrid(grid);
      },
      () => {
        if (nav === this.nav) world.setCollisionGrid(null);
      },
    );
  }

  /** The guide panel of this world visit (null when the build has none or it failed). */
  private createTutorial(hud: WorldHud): TutorialHud | null {
    let tutorial: TutorialHud;
    try {
      tutorial = createTutorialHud({
        tutorial: bakedTutorial(),
        t: this.deps.t,
        storage: this.deps.tutorialStorage ?? null,
        bindings: () => this.settings.get().controls.bindings,
        onDismissed: () => hud.showNotice('ui.tutorial.dismissed_notice'),
      });
    } catch {
      // The guide is a convenience: the game works without it.
      return null;
    }
    hud.mountTutorial(tutorial.element);
    return tutorial;
  }

  /** Settings button "Spustit průvodce znovu". */
  private restartTutorial(): void {
    const tutorial = this.screen === 'world' ? this.active?.tutorial : null;
    try {
      if (tutorial) tutorial.restart();
      else restartTutorial(this.deps.tutorialStorage ?? null, null);
    } catch {
      // A broken guide must not break the settings panel.
    }
  }

  /** Feeds the guide with the distance the drawn own figure walked this frame. */
  private trackGuideDistance(): void {
    const active = this.active;
    const pose = active?.tutorial ? (this.deps.world?.selfPose() ?? null) : null;
    if (!active || !pose) {
      if (active) active.lastPose = null;
      return;
    }
    const last = active.lastPose;
    active.lastPose = { x: pose.x, z: pose.z };
    if (!last) return;
    const distance = Math.hypot(pose.x - last.x, pose.z - last.z);
    if (distance <= 0 || distance > TUTORIAL_MAX_FRAME_MOVE_M) return;
    const running = active.runState?.run === true && !active.runState.locked;
    active.tutorial?.moved(distance, running);
  }

  /** Settings v2 → v3 moved `stop` from S to X: say so once, in the first world visit. */
  private showStopMovedNotice(hud: WorldHud): void {
    if (this.stopMovedShown || !this.settings.migration.stopMoved) return;
    this.stopMovedShown = true;
    const { t } = this.deps;
    hud.showNotice('ui.steer.stop_moved', {
      key: primaryKeyText(this.settings.get().controls.bindings, 'stop', t),
    });
  }

  /** M4.5: the effective run state (ADR 0016). */
  private effectiveRun(): boolean {
    return effectiveRun(this.settings.get().controls.alwaysRun, this.runHold);
  }

  /**
   * M4.5: tells the server the effective run state when it changed (coalesced, ≤ 3/s), or again
   * with `force` (after `self`).
   */
  private syncRun(force = false): void {
    const active = this.active;
    if (!active?.connection.connected || this.screen !== 'world') return;
    // M4.6: while steering, the next `steer` intent carries the run flag (same tick on the server
    // as the intent's first step, so the prediction's speed switch lines up with the server's).
    if (this.steer.steering && !force) {
      this.pollSteer();
      return;
    }
    this.sendRun(this.runIntent.update(this.effectiveRun(), performance.now(), force));
    this.scheduleRun();
  }

  private sendRun(run: boolean | null): void {
    if (run === null) return;
    if (this.active?.connection.send('set_run', { run })) this.runIntent.markSent(run);
  }

  private scheduleRun(): void {
    if (this.runTimer) return;
    const wait = this.runIntent.nextDueInMs(performance.now());
    if (wait === null) return;
    this.runTimer = setTimeout(() => {
      this.runTimer = null;
      this.sendRun(this.runIntent.due(performance.now()));
      this.scheduleRun();
    }, wait);
  }

  private clearRunTimer(): void {
    if (this.runTimer) clearTimeout(this.runTimer);
    this.runTimer = null;
  }

  private runStateChanged(active: ActiveWorld, message: RunStateMessage): void {
    active.hud.setRunState(message);
    const before = active.runState;
    active.runState = message;
    // M4.6: the combat lockout changes the speed of the running steering intent.
    if (this.steer.steering && before?.locked !== message.locked) {
      this.deps.world?.steerSpeed(this.steerSpeedMps(active, active.steerRun));
    }
  }

  /** M4.5: the controls hint with the player's current keys (M4.6: with the movement keys). */
  private controlsHint(bindings: KeyBindings): string {
    const { t } = this.deps;
    return t('ui.steer.hint', {
      forward: primaryKeyText(bindings, 'move_forward', t),
      left: primaryKeyText(bindings, 'move_left', t),
      back: primaryKeyText(bindings, 'move_back', t),
      right: primaryKeyText(bindings, 'move_right', t),
      map: primaryKeyText(bindings, 'map', t),
      character: primaryKeyText(bindings, 'character', t),
      run: primaryKeyText(bindings, 'run_hold', t),
    });
  }

  /** M4.5: ping every PING_INTERVAL_MS while joined (only while the indicator is shown). */
  private startPing(active: ActiveWorld): void {
    active.pingTimer = setInterval(() => {
      if (this.active !== active || !this.settings.get().interface.showPing) return;
      active.connection.ping((ms) => {
        if (this.active !== active) return;
        active.ping.add(ms);
        active.hud.setPing(active.ping.median, active.ping.band);
      });
    }, PING_INTERVAL_MS);
  }

  /** M4.5: own level changed (progress, self): nameplate colours and the target frame. */
  private viewerLevelChanged(active: ActiveWorld): void {
    this.deps.world?.setViewerLevel(
      this.viewerLevel(active),
      this.deps.worldGuide?.conBands ?? null,
    );
    this.refreshTargetFrame(active);
  }

  private viewerLevel(active: ActiveWorld): number {
    const self = active.selfId === null ? undefined : active.players.get(active.selfId);
    return active.level ?? self?.level ?? 1;
  }

  private setTarget(active: ActiveWorld, id: number | null): void {
    active.targetId = id;
    this.deps.world?.setTarget(id);
    this.refreshTargetFrame(active);
  }

  private refreshTargetFrame(active: ActiveWorld): void {
    const id = active.targetId;
    const mob = id === null ? undefined : active.mobs.get(id);
    const player = id === null || mob ? undefined : active.players.get(id);
    const frame = active.hud.combat;
    if (mob) {
      const { t } = this.deps;
      frame.setTarget({
        name: t(mob.nameKey),
        level: mob.level,
        hpPct: mob.hpPct,
        dead: mob.dead,
        kind: 'mob',
        con: mobConBand(this.viewerLevel(active), mob.level, this.deps.worldGuide?.conBands),
        aggressive: mob.aggressive,
        targetOf: resolveTargetOf(
          mob.targetId,
          {
            selfId: active.selfId,
            playerName: (other) => active.players.get(other)?.name,
            mobNameKey: (other) => active.mobs.get(other)?.nameKey,
          },
          t,
        ),
      });
    } else if (player) {
      frame.setTarget({
        name: player.name,
        level: player.level,
        hpPct: player.hpPct,
        dead: player.dead,
        kind: 'player',
        con: null,
        aggressive: false,
        targetOf: null,
      });
    } else {
      frame.setTarget(null);
    }
  }

  /** A player or mob was added or changed in the state. */
  private entityChanged(
    active: ActiveWorld | null,
    player: PlayerSnapshot | null,
    mob: MobSnapshot | null,
  ): void {
    if (!active) return;
    const id = player?.id ?? mob?.id;
    if (id === undefined) return;
    if (player && id !== active.selfId) {
      // The own level-up comes as `level_up` (with its own effect); others only via the state.
      const previous = active.players.get(id);
      if (levelIncreased(previous?.level, player.level)) this.otherLeveledUp(player);
    }
    if (player) active.players.set(id, player);
    if (mob) active.mobs.set(id, mob);
    // M4.5: also when the entity named as the target of the target appears or changes.
    const targetMob = active.targetId === null ? undefined : active.mobs.get(active.targetId);
    if (id === active.targetId || (targetMob && targetMob.targetId === id)) {
      this.refreshTargetFrame(active);
    }
    if (player && id === active.selfId) this.selfChanged(active, player);
  }

  private entityRemoved(active: ActiveWorld | null, id: number): void {
    if (!active) return;
    active.players.delete(id);
    active.mobs.delete(id);
    // A despawned corpse or a player out of view cannot stay selected.
    if (id === active.targetId) this.setTarget(active, null);
  }

  /** The own character's state changed: show or hide the death overlay. */
  private selfChanged(active: ActiveWorld, self: PlayerSnapshot): void {
    this.audio.setSelfPosition(self.x, self.z);
    active.chat.ownDeadChanged(self.dead);
    if (self.dead && !active.dead) {
      active.dead = true;
      active.hud.combat.showDeath(active.killedBy);
    } else if (!self.dead && active.dead) {
      active.dead = false;
      active.killedBy = null;
      active.hud.combat.hideDeath();
    }
  }

  private died(active: ActiveWorld, message: DiedMessage): void {
    const killer = message.killerNameKey
      ? this.deps.t(message.killerNameKey)
      : (message.killerName ?? null);
    active.dead = true;
    active.killedBy = killer;
    active.hud.combat.showDeath(killer);
    this.audio.died();
  }

  /** Floating `+N zkušeností` (and SP) above the own character. */
  private xpGained(active: ActiveWorld, message: XpGainMessage): void {
    const { t, world } = this.deps;
    const self = active.selfId;
    if (self === null || !world) return;
    if (message.xp > 0) {
      world.showFloatingText(self, t('ui.progress.xp_gain', { xp: message.xp }), 'xp');
    }
    if (message.sp > 0) {
      world.showFloatingText(self, t('ui.progress.sp_gain', { sp: message.sp }), 'xp');
    }
  }

  private leveledUp(active: ActiveWorld, message: LevelUpMessage): void {
    const { t, world } = this.deps;
    const text = t('ui.progress.level_up', { level: message.level });
    active.hud.showNotice('ui.progress.level_up', { level: message.level });
    active.levelUpNoticeAt = performance.now();
    this.audio.levelUp();
    const self = active.selfId;
    if (self === null || !world) return;
    world.showLevelUp(self);
    world.showFloatingText(self, text, 'level');
  }

  /** Another visible player's `PlayerState.level` went up. */
  private otherLeveledUp(player: PlayerSnapshot): void {
    const world = this.deps.world;
    if (!world) return;
    world.showLevelUp(player.id);
    world.showFloatingText(
      player.id,
      this.deps.t('ui.progress.level_up_other', { name: player.name, level: player.level }),
      'level',
    );
  }

  private showCombatEvents(active: ActiveWorld, message: CombatEventsMessage): void {
    const { t, world } = this.deps;
    this.audio.combatEvents(
      message,
      active.selfId,
      (id) => active.players.get(id) ?? active.mobs.get(id) ?? null,
    );
    for (const event of message.events) {
      world?.showSwing(event.src, event.dst, event.miss);
      const spec = floatingTextFor(event, active.selfId);
      const text = spec.i18nKey ? t(spec.i18nKey, spec.params) : (spec.plain ?? '');
      world?.showFloatingText(event.dst, text, spec.kind);
      if (event.killed && event.src === active.selfId) {
        const victim = active.mobs.get(event.dst);
        const levelUpShowing =
          active.levelUpNoticeAt !== null &&
          performance.now() - active.levelUpNoticeAt < MOVE_NOTICE_MS;
        if (victim && !levelUpShowing) {
          active.hud.showNotice('ui.combat.you_killed', { name: t(victim.nameKey) });
        }
      }
    }
  }

  /**
   * Loads the zone's map from the build (own chunk) and draws it; zones without a map keep the
   * placeholder. A failed load keeps the placeholder too (the game itself does not depend on it).
   * The audio gets the scene too (town bounds from the walls, M4.4).
   */
  private showZoneScene(
    nav: number,
    zone: ZoneInfo,
    world: WorldView | null,
    navHud: NavHud | null = null,
  ): void {
    loadZoneScene(zone.id).then(
      (scene) => {
        if (nav !== this.nav) return;
        world?.setZoneScene(scene);
        this.audio.setZone(zone, scene);
        navHud?.setZone(zone, scene);
      },
      () => {
        if (nav === this.nav) world?.setZoneScene(null);
      },
    );
  }

  private onWorldEnded(end: ConnectionEnd): void {
    const active = this.active;
    if (!active) return;
    switch (end.reason) {
      case 'unauthorized':
        // The token was rejected even after a refresh: start over with a clean login.
        if (this.session.isAuthenticated) void this.logoutTo({ i18nKey: end.errorKey });
        else this.showAuth({ i18nKey: end.errorKey });
        return;
      case 'character_not_found':
        void this.showCharacters({ i18nKey: end.errorKey });
        return;
      case 'kicked_duplicate':
        // The other tab/device has the character now; the player decides whether to take it back.
        active.hud.showEnded(end.errorKey, {
          rejoin: () => active.connection.start(),
          back: () => this.leaveWorld(),
        });
        return;
      case 'outdated':
        // Only a reload helps; the game menu still offers leaving and logging out.
        active.hud.showEnded(end.errorKey, {});
        return;
      case 'email_not_verified':
        this.emailNotVerified();
        return;
      case 'banned':
        // M4.7: the ban revoked every session; the login form says why (login is refused too).
        if (this.session.isAuthenticated) void this.logoutTo({ i18nKey: end.errorKey });
        else this.showAuth({ i18nKey: end.errorKey });
        return;
      case 'kicked':
        // M4.7: a GM kick; the player may enter again from the character list.
        void this.showCharacters({ i18nKey: end.errorKey });
        return;
    }
  }

  private leaveWorld(): void {
    void this.showCharacters();
  }

  private async logout(): Promise<void> {
    await this.logoutTo(null);
  }

  /** Without a notice back to the title screen (M4.4), with one to the login form. */
  private async logoutTo(notice: FormError | null): Promise<void> {
    const nav = this.navigate(notice ? 'auth' : 'title');
    this.showMessage(LOADING);
    await this.session.logout();
    if (nav !== this.nav) return;
    if (notice) this.showAuth(notice);
    else this.showTitle();
  }

  private onSessionExpired(notice: FormError): void {
    // An open game connection keeps working (the token is only checked on join); the player
    // returns to the login when leaving the world.
    if (this.screen === 'world') this.sessionLost = notice;
    // The title screen switches to its signed-out menu (Hrát) and shows why.
    else if (this.screen === 'title') this.showTitle(notice);
    // The verify-link result and the password reset screens stay visible (P1: the reset form or its
    // result must not be replaced); their actions go to the login once the session is gone.
    else if (
      this.screen !== 'boot' &&
      this.screen !== 'verify_link' &&
      this.screen !== 'forgot_password' &&
      this.screen !== 'reset_password'
    ) {
      this.showAuth(notice);
    }
  }

  private showMessage(message: FormError, error = message !== LOADING): void {
    this.deps.hud.show(createMessageScreen({ t: this.deps.t, message, error }));
  }

  /**
   * Shows why loading failed and tries again with backoff while the player stays on this screen
   * (the server is typically restarting or unreachable).
   */
  private retryLater(nav: number, message: FormError, run: () => void): void {
    this.showMessage(message);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (nav === this.nav) run();
    }, retryDelayMs(this.retryAttempt++));
  }

  /** Switches the logical screen; leaving the world closes its connection (consented leave). */
  private navigate(screen: ScreenName): number {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    if (screen !== 'world' || this.screen === 'world') this.teardownWorld();
    this.screen = screen;
    this.present(screen);
    return ++this.nav;
  }

  /** M4.4: backdrop art, music context and world rendering of the screen; overlays close. */
  private present(screen: ScreenName): void {
    const presentation = screenPresentation(screen);
    this.deps.hud.overlays.closeAll();
    this.deps.hud.setBackdrop(presentation.art);
    this.deps.world?.setRendering(presentation.worldRendering);
    this.audio.setScreen(presentation.audio);
  }

  private teardownWorld(): void {
    const active = this.active;
    if (!active) return;
    this.active = null;
    active.unwatch();
    // M4.5: orientation HUD (saves the fog), ping and run timers.
    active.nav.destroy();
    // M4.6: the guide (progress is stored already), steering and camera follow.
    try {
      active.tutorial?.stop();
      active.tutorial?.dispose();
    } catch {
      // A broken guide must not block leaving the world.
    }
    this.steer.reset();
    this.deps.world?.setCameraFollow(null);
    this.deps.world?.setCollisionGrid(null);
    active.chat.destroy();
    if (active.pingTimer) clearInterval(active.pingTimer);
    this.clearRunTimer();
    this.runIntent.reset();
    this.deps.world?.clearPlayers();
    this.leaveGate.track(active.connection.stop());
  }
}

function isEmailNotVerified(error: unknown): boolean {
  return isApiError(error) && error.code === 'email_not_verified';
}

/** The server was unreachable, failed or throttled: worth retrying (not a dead link). */
function isTransient(error: unknown): boolean {
  if (!isApiError(error)) return true;
  return error.status === 0 || error.status === 429 || error.status >= 500;
}

/** M4.5: the other visible players and the mobs as minimap/map dots (AOI only). */
function* navEntities(active: ActiveWorld | null): Iterable<NavEntity> {
  if (!active) return;
  for (const player of active.players.values()) {
    if (player.id === active.selfId) continue;
    yield {
      id: player.id,
      kind: 'player',
      x: player.x,
      z: player.z,
      dead: player.dead,
      level: player.level,
      aggressive: false,
    };
  }
  for (const mob of active.mobs.values()) {
    yield {
      id: mob.id,
      kind: 'mob',
      x: mob.x,
      z: mob.z,
      dead: mob.dead,
      level: mob.level,
      aggressive: mob.aggressive,
    };
  }
}
