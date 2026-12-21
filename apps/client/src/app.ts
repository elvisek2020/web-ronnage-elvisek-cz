/**
 * Screen state machine: boot -> title -> auth | verify | characters -> world -> characters | title.
 * M4.1: an account that has not confirmed its e-mail sees the verify screen instead of the
 * character list; the `/verify-email#token=…` link is handled once at boot (verify_link).
 * M4.4: title screen, Esc game menu, backdrop/music/world rendering per screen
 * (`screenPresentation`), audio hooks; the shell parts live in their own `ui/*` modules.
 * Wires the API client, the session, the zone connection, the 3D view and the overlay screens.
 * The client only renders and sends intents; every rule is checked again by the server.
 */
import {
  PROTOCOL_VERSION,
  isEmailVerificationTokenFormat,
  type AccountView,
  type CharacterSummary,
  type CombatEventsMessage,
  type DiedMessage,
  type LevelUpMessage,
  type MetaResponse,
  type XpGainMessage,
  type ZoneInfo,
} from '@ronnage/protocol';
import { isApiError, type ApiClient } from './api';
import { createNullGameAudio, type GameAudio } from './audio';
import type { Translate } from './i18n/translator';
import type { EscapeKeyContext } from './input/escape-key';
import {
  ZoneConnection,
  retryDelayMs,
  watchZoneState,
  type ConnectionEnd,
  type MobSnapshot,
  type PlayerSnapshot,
} from './net';
import type { WorldView } from './render';
import { floatingTextFor } from './render/combat-fx';
import { loadZoneScene } from './render/zone-scenes';
import { SessionManager } from './session';
import { createSettingsStore, qualityProfile, type SettingsStore } from './settings';
import { levelIncreased } from './ui/progress-model';
import { nearbyCount, nextMoveSeq } from './util/intents';
import { LeaveGate } from './util/leave-gate';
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
}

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
  /** M4.4: music and sounds (silent without `deps.audio`). */
  private readonly audio: GameAudio;
  private readonly settings: SettingsStore;
  /** M4.4: the open in-world game menu (Esc), null when closed. */
  private menu: GameMenu | null = null;

  constructor(private readonly deps: AppDeps) {
    this.session = new SessionManager({
      api: deps.api,
      onExpired: (i18nKey) => this.onSessionExpired({ i18nKey }),
    });
    this.audio = deps.audio ?? createNullGameAudio();
    this.settings = deps.settings ?? createSettingsStore({ storage: null });
  }

  async boot(): Promise<void> {
    // Before any await: take the token out of the address bar, history and Referer at once.
    // A retried boot finds `/` and keeps the link read the first time.
    const link = this.deps.location ? readVerifyLink(this.deps.location) : null;
    if (link) {
      this.pendingVerify = link;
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

  /** True while joined to the zone and no game menu is open (world input is accepted). */
  get inWorld(): boolean {
    return (
      this.screen === 'world' && this.active?.connection.connected === true && this.menu === null
    );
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
    this.menu = openGameMenu({
      ...this.shellContext(),
      audio: this.audio,
      leave: () => this.leaveWorld(),
      logout: () => void this.logout(),
      onClosed: () => {
        this.menu = null;
      },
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
    const seq = nextMoveSeq(this.moveSeq);
    if (!active.connection.send('move_to', { x, z, seq })) return;
    this.moveSeq = seq;
    this.deps.world?.moveIntent(x, z, seq);
  }

  /** `S`: stop where the character stands. */
  stopMoving(): void {
    const active = this.aliveWorld();
    if (!active) return;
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
    const nav = this.navigate('world');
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

    let unwatch: (() => void) | null = null;
    const visible = new Set<number>();
    const own = () => (this.active?.connection === connection ? this.active : null);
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
        world?.placeZone(message.zone);
        world?.setPlayerSpeed(message.playerSpeedMps);
        worldHud.setZone(message.zone.nameKey);
        this.audio.setZone(message.zone, null);
        this.showZoneScene(nav, message.zone, world);
      },
      onSelf: (entityId) => {
        const active = own();
        if (active) active.selfId = entityId;
        world?.setSelf(entityId);
        updateNearby();
        const self = active?.players.get(entityId);
        if (active && self) this.selfChanged(active, self);
      },
      onPath: (message) => {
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
      },
      onCombatRejected: (message) => {
        if (own()) worldHud.showNotice(message.i18nKey);
      },
      onDied: (message) => {
        const active = own();
        if (active) this.died(active, message);
      },
      onProgress: (message) => {
        if (!own()) return;
        worldHud.progress.setProgress(message);
        worldHud.combat.setLevel(message.level);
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
        }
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
    };
    connection.start();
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
      frame.setTarget({
        name: this.deps.t(mob.nameKey),
        level: mob.level,
        hpPct: mob.hpPct,
        dead: mob.dead,
        kind: 'mob',
      });
    } else if (player) {
      frame.setTarget({
        name: player.name,
        level: player.level,
        hpPct: player.hpPct,
        dead: player.dead,
        kind: 'player',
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
    if (id === active.targetId) this.refreshTargetFrame(active);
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
  private showZoneScene(nav: number, zone: ZoneInfo, world: WorldView | null): void {
    loadZoneScene(zone.id).then(
      (scene) => {
        if (nav !== this.nav) return;
        world?.setZoneScene(scene);
        this.audio.setZone(zone, scene);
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
    // The verify-link result stays visible; its action goes to the login once the session is gone.
    else if (this.screen !== 'boot' && this.screen !== 'verify_link') this.showAuth(notice);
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
