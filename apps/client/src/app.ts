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
 * M4.8 (ADR 0025): left click on a creature attacks (`controls.clickAttack`), right click interacts
 * (`interact`: talks to a person (M6), picks up a ground drop (M5), otherwise selects), sitting
 * (`sit` key, HUD button, `/sednout` → `sit {sit}`; the posture comes from `sit_state`, never
 * predicted).
 * M5: inventory and loot (`InventoryController`: pickup on `G` / label click,
 * loot toasts and Deník lines, ground drops in the view; docs/modules/client-inventory.md).
 * M7 (docs/milestones/M7.md §9, ADR 0031/0032): skills (`skill_use` from the configurable action
 * bar, keys 1–5), the server-side hotbar (`hotbar_set`, drag from the skill book `K`, right click
 * clears), cooldowns, cast bars, effect icons, skill VFX, `/assist <name>` and `T` (target the
 * mob attacking the own character); the steering prediction uses `effects.moveFactor`.
 * M4.10 (docs/milestones/M4.10.md §8, ADR 0035–0037): `set_auto_loot` after every `self` and on a
 * settings change, usable items on the action bar (`item_use` of the first bag stack, the shared
 * item cooldown, „Na lištu“ / drag from the inventory) and the staff-only admin menu „Správa hry“
 * (Esc menu item, F10; `ui/admin/admin-menu.ts`).
 * M6 (docs/milestones/M6.md §12, ADR 0049): people (`NpcWorld`: click, right click or `G` →
 * `npc_interact`), the dialogue and trade windows (`ui/npc` `createNpcWindows`), exclusive with the
 * character window and the skill book. Both close on `self`, death and leaving.
 * M6.1 (docs/milestones/M6.1.md §9, ADR 0051): quests: `ui/quests` `createQuestsUi` (store, dialogue
 * pages, tracker, window „Úkoly“ on `J`, completion moments) and `render/quest-world.ts` (marks, objects).
 * The window is one more of the exclusive ones.
 * Wires the API client, the session, the zone connection, the 3D view and the overlay screens.
 * The client only renders and sends intents; every rule is checked again by the server.
 */
import type { NewsRelease } from './news/news-model';
import type { SkillCatalog, WorldGuide } from '@ronnage/content-schema';
import {
  PROTOCOL_VERSION,
  SUPER_STATE_OFF,
  decodeAppearance,
  isEmailVerificationTokenFormat,
  type AccountView,
  type CharacterSummary,
  type CastEndMessage,
  type CastMessage,
  type CombatEventsMessage,
  type CooldownsMessage,
  type EffectsMessage,
  type HotbarEntry,
  type HotbarMessage,
  type HotbarRejectedMessage,
  type SkillApproachMessage,
  type SkillRejectedMessage,
  type SkillsMessage,
  type DiedMessage,
  type HazardStateMessage,
  type RareSightingMessage,
  type LevelUpMessage,
  type MetaResponse,
  type PutAccountSettingsRequest,
  type NpcRejectedMessage,
  type RunStateMessage,
  type SitRejectedMessage,
  type SitStateMessage,
  type SteerAckMessage,
  type SuperStateMessage,
  type XpGainMessage,
  type ZoneInfo,
} from '@ronnage/protocol';
import type { CollisionGrid } from '@ronnage/shared';
import { ApiError, isApiError, type ApiClient } from './api';
import { createNullGameAudio, type GameAudio } from './audio';
import type { ErrorBuffer } from './diagnostics/error-buffer';
import type { MessageParams, Translate } from './i18n/translator'; // M4.11: MessageParams
import type { ClickedEntity } from './input/click-intent';
import type { EscapeKeyContext } from './input/escape-key';
import { MAX_MOVES_PER_SECOND } from './input/pointer';
import { HOTBAR_KEY_ACTIONS, primaryKeyText, type KeyBindings } from './input/keymap';
import { keysNoticeLines } from './input/keys-notice'; // M4.16
import { AttackIntentSender } from './input/attack-intent';
import { RunIntentSender } from './input/run-intent';
import { SteerController, type SteerSend } from './input/steer-controller';
import { hasMove, type MoveAxes } from './input/steer-keys';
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
import { loadMapCollision, loadZoneCollision } from './render/zone-collision';
import { loadZoneScene } from './render/zone-scenes';
import { SessionManager } from './session';
import { bakedSkillCatalog, classSkillIds, hotbarSlotsOf, skillOf } from './skills/catalog';
import {
  SkillClientState,
  effectRowModel,
  predictedSpeedMps,
  type Timer,
} from './skills/skill-state';
import { skillKnown } from './ui/action-bar';
import type { SkillHudSource } from './ui/combat-hud';
import type { HudMenuItemId } from './ui/hud-menu'; // M4.11
import { collectHudOccluders } from './ui/hud-occluders'; // M4.11 polish
import type { DragPayload } from './ui/drag';
import { dropMessages, hotbarPayload } from './ui/hotbar-drag';
import { createSkillBook, type SkillBook } from './ui/skill-book';
// M4.14: stats, live figure and bag in one window (C, I).
import {
  createCharacterWindow,
  type CharacterWindow,
  type CharacterWindowSection,
} from './ui/character-window';
import { viewShiftFor } from './ui/character-window/character-window-model';
import { talkShift } from './npc/talk-view';
import type { Buyer } from './shop/shop-model';
import { createCharacterPreview, type CharacterPreviewSubject } from './render/character-preview';
import { equippedGearOf } from './render/figures/appearance-render';
import { firstEmptySlot } from './ui/skill-book-model';
import { attackStyleOf } from './ui/action-bar';
import { renderCatalog } from './render/assets/catalog';
import { assistTarget, nearestAttacker, type AssistResult } from './skills/assist';
import { createSettingsStore, qualityProfile, type SettingsStore } from './settings';
import {
  createNavHud,
  type NavEntity,
  type NavHud,
  type NavSource,
  type NavStorage,
} from './ui/nav';
import { browserName, createPerfMonitor, type PerfMonitor } from './ui/perf-monitor';
import {
  SIT_STAND_FIRST_KEY,
  SitPressGate,
  StandFirstHintGate,
  seatedForMovement,
  sitChangeNotice,
  sitRequest,
  standFirstNotice,
} from './ui/rest-model';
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
import { DecidingSeq, isOlderSeq, nearbyCount, nextMoveSeq } from './util/intents';
import { TabCycle } from './util/tab-target';
import { LeaveGate } from './util/leave-gate';
import { readResetLink, type ResetLink } from './util/reset-link';
// ADR 0054: the desktop app on the title screen and in „O hře“.
import type { ClientSystem } from './desktop/client-system';
import { isDesktopPage, loadDesktopRelease, type DesktopRelease } from './desktop/release';
import { createDesktopEntry, type DesktopEntry } from './ui/desktop-app/desktop-entry';
import { desktopNoteKey, desktopOffer } from './ui/desktop-app/desktop-model';
import { openDesktopPanel } from './ui/desktop-app/desktop-panel';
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
  LONG_NOTICE_MS,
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
import {
  browserChatStorage,
  createChatSettingsStore,
  type ChatSettingsStore,
} from './chat/chat-settings';
import type { AccountSettings, AccountSettingsApi } from './account-settings/contracts'; // M4.16
import type { Fullscreen, InstallHint } from './ui/fullscreen'; // M4.16
import { createChatUi, type ChatUi } from './ui/chat';
// M5: inventory, equipment and ground loot.
import { InventoryController } from './inventory/inventory-controller';
import type { MoveIntentSource } from './inventory/inventory-net';
import { bakedItemCatalog, itemDisplayName } from './inventory/item-catalog';
import { createLootToasts, destroyDialogOpener, type LootToasts } from './ui/inventory';
import { resetLinkProblem } from './ui/reset-model';
import { createForgotPasswordScreen } from './ui/screens/forgot-password-screen';
import { createResetPasswordScreen } from './ui/screens/reset-password-screen';
// P1.2: announced maintenance (countdown banner, maintenance screen, title/lobby note).
import { createMaintenanceBanner, type MaintenanceBanner } from './ui/maintenance-banner';
import {
  EMPTY_NOTICE_CHAT,
  chatLinesForNotice,
  type MaintenanceSnapshot,
} from './ui/maintenance-model';
import { createMaintenanceNote } from './ui/maintenance-note';
import { createMaintenanceScreen, type MaintenanceScreen } from './ui/maintenance-screen';
// M5.1: events lite (invasion banner, reward card, XP ×N badge).
import { createEventHud, type EventHud } from './ui/event-hud';
// M4.10: auto loot, items on the action bar, the admin menu.
import { AutoLootSender } from './inventory/auto-loot';
import { ItemCooldown } from './inventory/item-cooldown';
import { bakedAdminCatalog } from './admin/admin-catalog';
import { isStaffRole } from './admin/admin-model';
import { mapRights } from './admin/map-rights';
import { StaffMap } from './admin/staff-map';
import { createAdminMenu, type AdminMenu } from './ui/admin/admin-menu';
import { createFameHud, type FameHud } from './ui/fame/fame-hud'; // M4.19
import { readingEnds, TOTEM_RANGES, TotemVisit } from './fame/totem-visit';
import { totemOfPickId, type FameTotem } from './fame/totems';
import {
  draughtItemId,
  firstStackOf,
  hotbarEntryOfItem,
  ITEM_COOLDOWN_KEY,
} from './ui/hotbar-item-slot';
import { waystoneTravelPayload } from './net/world-messages'; // M6.2
import { zoneGuideOf } from './world-guide'; // M4.15
import { createWorldTravel, type WorldTravel } from './ui/travel'; // M6.2
import { createSoundButton, type SoundButton } from './ui/sound-button'; // M4.15
// M4.15: loading screen, quiet prefetch, veil of a jump to another place.
import {
  prefetchQuietly,
  prefetchWorldWhenIdle,
  preloadFirstEntry,
  type LoadTracker,
} from './render/assets/preload';
import { RELOCATE_MAX_S } from './render/world-readiness';
import { prefetchArt } from './ui/art-icon';
import { AREA_FADE_MS, createWorldLoading, type WorldLoading } from './ui/world-loading';
import type { LoadingShares } from './ui/world-loading-model';
import { RouteTarget } from './route-target'; // M4.15
import { createSuperBadge, type SuperBadge } from './ui/super-badge'; // M4.15
// M6: people, dialogue, shops.
import { MutationBudget } from './inventory/mutation-budget';
import { mapWalkPoint } from './npc/map-walk';
import { bakedNpcGuide, npcsOfZone } from './npc/npc-guide';
import { attachNpcWorld, type NpcWorld } from './render/npc-world';
import { InventoryModel } from './inventory/inventory-model';
import { createNpcWindows, type NpcWindowsLayer } from './ui/npc';
// M6.1: quests.
import type { QuestWorld } from './quests/contracts';
import { loadQuestCatalog } from './quests/quest-catalog';
import { QuestLogStore } from './quests/quest-store';
import { QuestWords } from './quests/quest-text';
import { QuestTracking, trackingKey } from './quests/quest-tracking';
import { QuestUseCast } from './quests/use-cast';
import { attachQuestWorld } from './render/quest-world';
import { createAreaBannerView } from './ui/nav/area-banner-view';
import { questGoals } from './ui/nav/quest-map';
import { createHazardHud, type HazardHud } from './ui/hazard-hud'; // M4.18
import { createLocationPill, type LocationPill } from './ui/location-pill'; // M4.18
import { createQuestsUi, type QuestsUi } from './ui/quests/quests-ui';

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
  /** ADR 0054: decides whether to offer the desktop app; absent = never. */
  desktopClient?: ClientSystem;
  /** M4.4: client settings (settings panel on the title screen and in the Esc menu). */
  settings?: SettingsStore;
  /** M4.16 (ADR 0056): settings that follow the player; the app adds the calls with the token. */
  accountSettings?: (api: AccountSettingsApi) => AccountSettings;
  /** M4.7: chat settings (`ronnage.chat.v1`); absent = its own store. */
  chatSettings?: ChatSettingsStore;
  /** M4.16: full screen of the page (Nastavení → Grafika). */
  fullscreen?: Fullscreen;
  /** M4.16: how this browser puts the game into its own window (`installHint`). */
  installHint?: InstallHint | null;
  /** „Novinky“ of the title screen: the releases of the text catalog (absent = none, e.g. in tests). */
  news?: () => readonly NewsRelease[];
  /** M4.4: music and sounds (silent when absent, e.g. in tests). */
  audio?: GameAudio;
  /** M4.5: `bakedWorldGuide()` (areas, town, difficulty bands); null/absent = none. */
  worldGuide?: WorldGuide | null;
  /** M4.5: storage of the explored-area fog (localStorage); null = memory only. */
  navStorage?: NavStorage | null;
  /** P1: recent client errors attached to bug reports (none when absent). */
  errors?: ErrorBuffer;
  /** M4.6: storage of the first-steps guide progress (localStorage); null/absent = memory only. */
  tutorialStorage?: TutorialStorage | null;
  /** M4.6 dev-only: simulated round trip in ms (`?lag=<ms>`, `simulatedLagFromSearch`); 0 = off. */
  simulatedLagMs?: number;
  /** M7: the skill catalog; absent = `bakedSkillCatalog()` (null outside a Vite build). */
  skillCatalog?: SkillCatalog | null;
}

/** M4.11 polish: how often the HUD rectangles for the world label fade are read (ms). */
const LABEL_OCCLUDER_INTERVAL_MS = 200;
/** M4.14: the figure of the character window is a small extra WebGL context (§6.5 budget). */
const CHARACTER_FIGURE_MAX_FPS = 30;
const CHARACTER_FIGURE_PIXEL_RATIO_CAP = 1.5;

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
  /** M4.18: whole sentence of the death screen, undefined = the killer's name. */
  deathLine: string | undefined;
  /** M4.18: location code of staff. */
  location: LocationPill;
  /** M4.18: ground that hurts: chip and edge of the screen. */
  hazard: HazardHud;
  /** `performance.now()` of the last level-up notice: the kill notice of that tick must not hide it. */
  levelUpNoticeAt: number | null;
  /** M4.5: compass, minimap, zone map and area banner of this world visit. */
  nav: NavHud;
  /** M4.5: own level from `progress` (null before the first one). */
  level: number | null;
  /** M4.5: ping indicator samples and the timer that takes them. */
  /** M4.16: „Monitor výkonu“ (measures only while the switch is on). */
  monitor: PerfMonitor;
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
  /** M4.8: latest `sit_state` of this room (null before the first one). */
  sitState: SitStateMessage | null;
  /**
   * M4.9: a `sit {sit: false}` went out and its `sit_state` has not arrived yet: clicks and keys
   * count as movement again (the server stands the character up before the next intent).
   */
  standPending: boolean;
  /** P1.2: maintenance countdown banner and "Probíhá údržba" screen of this world visit. */
  maintenanceBanner: MaintenanceBanner;
  /** M4.15: the sound button of the top-left row. */
  soundButton: SoundButton;
  maintenanceScreen: MaintenanceScreen;
  /** M5: inventory, equipment and ground loot of this world visit. */
  inventory: InventoryController;
  lootToasts: LootToasts;
  /** M5.1: invasion banner, reward card and XP boost badge of this world visit. */
  events: EventHud;
  /** M7: skills, hotbar, cooldowns, own cast and effects of this world visit. */
  skills: SkillClientState;
  /** M7: the skill book panel (K). */
  skillBook: SkillBook;
  /** M4.14: the character window (C, I). */
  characterWindow: CharacterWindow;
  /** M7: casts seen in the state (entity → skill, length, when first seen): bars and glows. */
  casts: Map<number, { skillId: string; castMs: number; seenAtMs: number }>;
  /** M7: entities with a root ring drawn. */
  rootRings: Set<number>;
  /**
   * M7: a steering intent ended `immobile`: `waiting` until the own effects show a root (the
   * `effects` message may come before or after the `steer_ack`), `rooted` while it lasts; when
   * it is lifted the held keys walk on (§9.10). `none` otherwise.
   */
  rootRestart: 'none' | 'waiting' | 'rooted';
  /** M7: `performance.now()` of the last `skill_use` (client side of the rate limit). */
  lastSkillUseMs: number;
  /** M4.10: the shared item use cooldown as the client knows it (item slots of the bar). */
  itemCooldown: ItemCooldown;
  /** M4.10: the staff-only admin menu „Správa hry“ of this world visit. */
  admin: AdminMenu;
  staffMap: StaffMap;
  /** M6.2: waystones, discoveries and the travel UI of this world visit (ui/travel). */
  travel: WorldTravel; // M6.2
  /** M4.15: the loading screen and the veil of this visit, and what the screen waits for. */
  loading: WorldLoading;
  preload: LoadTracker | null;
  /** M4.15: the connection was started (its files are loaded or took too long). */
  joining: boolean;
  /** M4.15: the player has seen the world of this visit (guide, area banner and input run). */
  entered: boolean;
  /** M4.15: a new connection is putting the world back together (`restoreWorld`). */
  restoring: boolean;
  /** M4.15: stops the quiet prefetch of later models. */
  stopPrefetch: (() => void) | null;
  /** M4.15: where the character is walking to (ground marker, minimap, atlas, compass). */
  route: RouteTarget;
  /** M4.15: the staff test mode as the server last said it, and its HUD badge. */
  superState: SuperStateMessage;
  superBadge: SuperBadge;
  /** M6: conversation, trades and their two windows. */
  npc: NpcWindowsLayer;
  /** M6.1: quests: store, window, tracker; the part in the 3D world; the channel at an object. */
  quests: QuestsUi;
  questWorld: QuestWorld;
  questCast: QuestUseCast;
  /** ADR 0065: the window „Síň slávy“ and the way to the totems that open it. */
  fame: FameHud;
  totems: TotemVisit;
}

const LOADING: FormError = { i18nKey: 'ui.loading' };
/** M4.15: the game connects at the latest after this, loaded or not (ms). */
const PREJOIN_MAX_MS = 10_000;
/** M4.15: weight of the bar's painted icons in the loading progress (bytes). */
const BAR_ICONS_BYTES = 100_000;
/** M4.15: shortest veil of a jump (ms), so it never looks like a flicker. */
const VEIL_MIN_MS = 250;
/** M4.15: a veil raised before a jump that does not come goes away after this (ms). */
const VEIL_GUARD_MS = 800;
/**
 * Longest wait for the consented leave of the zone room before the character list is requested
 * anyway (M4.2 §7.2: the list must follow the server-side leave; a hung socket must not block).
 */
const LEAVE_WAIT_MS = 2000;
/** M4.16: longest wait for the settings of the account before a world is built from the local copy (ms). */
const ACCOUNT_SETTINGS_WAIT_MS = 1500;
/** ADR 0065: a window that begins left of this (local px) lies over the narrowest chat (chat.css). */
const CHAT_ROOM_PX = 252;
/** M7: a local cooldown this close to its end does not block a `skill_use` (ms). */
const SKILL_READY_SLACK_MS = 150;
/** M7: client side of the `skill_use` rate limit (server: 5/s). */
const SKILL_SENDS_PER_SECOND = 4;
/** M4.16: this much (m) over the range of a skill the character surely walks first. */
const SKILL_WALK_SLACK_M = 1.5;
/** ADR 0065: a drop this near (m, like `balance.loot.nearest_radius_m`) and the key at a totem in a fight stays a pickup. */
const FIGHT_LOOT_M = 12;
/** M4.16: people this near (m) count as „around“ in „Monitor výkonu“ (about the area of interest). */
const PEOPLE_NEARBY_M = 48;
/** M7: a cast bar from the state stays full this long after its end before it hides (ms). */
const CAST_BAR_GRACE_MS = 300;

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
  /** M4.16: which intent decides after a `skill_use` that may not walk. */
  private readonly deciding = new DecidingSeq();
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
  /** M4.10: `set_auto_loot` sends (after `self` and on a settings change, below 2/s). */
  private readonly autoLoot = new AutoLootSender();
  private autoLootTimer: ReturnType<typeof setTimeout> | null = null;
  /** M4.5: the page is visible (the nav HUD pauses while hidden). */
  private pageVisible = true;
  /** M4.5: `performance.now()` of the last minimap move. */
  private lastMapMoveMs = Number.NEGATIVE_INFINITY;
  /** M6.1: collision grid of the zone, for clicks on the maps (`mapWalkPoint`); null until loaded. */
  private mapGrid: CollisionGrid | null = null;
  /** M4.6: which `steer` messages the movement keys produce. */
  private readonly steer = new SteerController();
  private steerInput: SteerInput | null = null;
  /** M4.6: the one-time "stop moved to X" notice was shown (settings v2 → v3 migration). */
  private stopMovedShown = false;
  /** M4.8: client side of the `sit` rate limit (presses closer than 500 ms are ignored). */
  private readonly sitGate = new SitPressGate();
  /** M4.9: burst gate of the "Nejdřív vstaň (V)." hint. */
  private readonly standFirstGate = new StandFirstHintGate();
  /** M4.8 review fix: `attack` sends below the server limit, latest clicked target wins. */
  private readonly attackIntent = new AttackIntentSender();
  /** M4.16: the round of Tab presses. */
  private readonly tabCycle = new TabCycle();
  /** M4.16: changes of the bar waiting for the server's budget or answer. */
  private hotbarTimer: ReturnType<typeof setTimeout> | null = null;
  private attackTimer: ReturnType<typeof setTimeout> | null = null;
  /** M4.7: chat settings (own key, kept across world visits). */
  private readonly chatSettings: ChatSettingsStore;
  /** M4.16 (ADR 0056). */
  private readonly accountSettings: AccountSettings | null;
  /** P1.2: latest `GET /api/meta .maintenance` and when it arrived (title screen, lobby). */
  private maintenance: MaintenanceSnapshot | null = null;
  /** ADR 0054: the last known offer of the desktop app; `desktopWanted` = opened as `/#download`. */
  private readonly desktopClient: ClientSystem;
  private desktopRelease: DesktopRelease | null = null;
  private desktopWanted = false;
  /** M5: item catalog baked into the build (null in tests / older bundles). */
  private readonly itemCatalog = bakedItemCatalog();
  /** M6: people in the 3D world: picking, plates, the talk prompt. */
  private readonly npcWorld: NpcWorld;
  /** M4.15: stops the lobby's quiet prefetch. */
  private stopLobbyPrefetch: (() => void) | null = null;
  /** M4.15: the newest veil and the newest `restoreWorld` (an older timer or promise is void). */
  private veil = 0;
  private restore = 0;

  constructor(private readonly deps: AppDeps) {
    this.session = new SessionManager({
      api: deps.api,
      onExpired: (i18nKey) => this.onSessionExpired({ i18nKey }),
    });
    this.chatSettings =
      deps.chatSettings ?? createChatSettingsStore({ storage: browserChatStorage() });
    this.accountSettings =
      deps.accountSettings?.({
        load: async (accountId) => {
          const answer = await this.session.withAccessToken((token) => {
            this.requireAccount(accountId);
            return deps.api.accountSettings(token);
          });
          return answer.sections;
        },
        save: async (accountId, sections) => {
          const body = { sections: [...sections] } as PutAccountSettingsRequest;
          const answer = await this.session.withAccessToken((token) => {
            this.requireAccount(accountId);
            return deps.api.putAccountSettings(token, body);
          });
          return answer.sections;
        },
      }) ?? null;
    this.audio = deps.audio ?? createNullGameAudio();
    this.settings = deps.settings ?? createSettingsStore({ storage: null });
    this.desktopClient = deps.desktopClient ?? { kind: 'other' };
    this.npcWorld = attachNpcWorld({
      world: deps.world,
      enabled: () => this.inWorld && this.aliveWorld() !== null,
      windowOpen: () =>
        this.active !== null &&
        (this.active.npc.controller.view !== 'none' || this.active.fame.isOpen),
      talk: (npcId) => this.active?.npc.controller.talk(npcId),
      pickup: () => this.aliveWorld()?.inventory.pickupNearest(),
      pickupKey: () => {
        const { bindings } = this.settings.get().controls;
        return bindings.pickup.some((code) => code !== null)
          ? primaryKeyText(bindings, 'pickup', deps.t)
          : '';
      },
    });
    // M4.5: "always run" and the key bindings apply at once in the world.
    let previous = this.settings.get();
    // M4.6: camera follow setting, the per-frame steering poll, the guide restart button.
    deps.world?.setCameraFollowEnabled(previous.camera.autoFollow);
    deps.world?.setFrameHook(() => this.worldFrame());
    deps.world?.setRelocatedHook(() => this.relocated()); // M4.15
    setTutorialRestartHandler(() => this.restartTutorial());
    this.settings.subscribe((next) => {
      const before = previous;
      previous = next;
      if (next.controls.alwaysRun !== before.controls.alwaysRun) this.syncRun();
      // M4.10: automatic loot pickup preference.
      if (next.controls.autoLoot !== before.controls.autoLoot) this.syncAutoLoot();
      if (next.camera.autoFollow !== before.camera.autoFollow) {
        this.deps.world?.setCameraFollowEnabled(next.camera.autoFollow);
      }
      const active = this.active;
      if (!active) return;
      if (next.interface.showLocation !== before.interface.showLocation) this.syncMapRights(active); // M4.18
      if (next.controls.bindings !== before.controls.bindings) {
        active.hud.combat.setActionKeys(next.controls.bindings);
        // M7: slot key hints (M4.9: 1–9, 0) and the skill book key of the empty slot hint.
        active.hud.combat.setSkillContext(this.slotKeyContext(next.controls.bindings));
        active.hud.hudMenu.setKeys(next.controls.bindings); // M4.11: window button tooltips
        active.quests.setKey(this.questKey(next.controls.bindings)); // M6.1
        this.refreshSkillBook(active); // M4.18: it names the keys of attack and sit
      }
      if (
        next.controls.bindings !== before.controls.bindings ||
        next.controls.clickAttack !== before.controls.clickAttack ||
        next.controls.alwaysRun !== before.controls.alwaysRun
      ) {
        // The guide's step texts name keys, the left-click mode and the way of running.
        active.tutorial?.refreshKeys();
      }
      // M4.14: the figure of the character window follows the quality preset.
      if (next.graphics.quality !== before.graphics.quality) active.characterWindow.resetFigure();
      if (next.interface.monitor !== before.interface.monitor) {
        active.monitor.setOn(next.interface.monitor);
      }
      // M4.11: the top-left status box can be switched off (Nastavení → Rozhraní).
      if (next.interface.showStatus !== before.interface.showStatus) {
        active.hud.setStatusBoxVisible(next.interface.showStatus);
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
    if (this.deps.location && isDesktopPage(this.deps.location)) {
      this.desktopWanted = true;
      // Where the app is not for, the address stays: the note there says to open it on a computer.
      if (this.desktopClient.kind !== 'other') this.deps.history?.replaceState(null, '', '/');
    }
    const nav = this.navigate('boot');
    this.showMessage(LOADING);
    const [meta, restored] = await Promise.allSettled([
      this.deps.api.meta(),
      this.session.restore(),
    ]);
    this.accountSignedIn();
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
    this.maintenance = { info: meta.value.maintenance, receivedAtMs: Date.now() };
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

  /**
   * M4.16: the cookie is shared by all tabs, so a renewed token may be of the account another tab signed
   * in with. Settings of `accountId` must not go there.
   */
  private requireAccount(accountId: string): void {
    if (this.session.account?.id !== accountId) {
      throw new ApiError(403, 'forbidden', 'error.unauthorized');
    }
  }

  /** M4.16: the settings of the signed-in account are loaded, or read again for its characters. */
  private accountSignedIn(characterIds: readonly string[] | null = null): void {
    const { account } = this.session;
    if (account) void this.accountSettings?.signedIn(account.id, characterIds);
  }

  /** Every deliberate end of the session: what the account does not know yet goes out first. */
  private async signOut(): Promise<void> {
    this.accountSettings?.flush();
    this.accountSettings?.signedOut();
    await this.session.logout();
  }

  /** `pagehide`: leave with consent so the server frees the seat at once. */
  pageHidden(): void {
    this.accountSettings?.flush();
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
      !this.active.loading.entering && // M4.15: nothing goes out from behind the loading screen
      this.menu === null &&
      this.deps.hud.overlays.depth === 0
    );
  }

  /** M4.5: an overlay (zone map, panel, game menu) is open above the screen. */
  get overlayOpen(): boolean {
    return this.deps.hud.overlays.depth > 0;
  }

  /**
   * M4.14: the world map is open. The `map` key must close it although the open overlay turns
   * `inWorld` off (docs/milestones/M4.14.md §2).
   */
  get mapOpen(): boolean {
    return this.screen === 'world' && this.active?.nav.mapOpen === true;
  }

  /** M4.5 `document.visibilitychange`: the nav HUD pauses while the tab is hidden. */
  visibilityChanged(hidden: boolean): void {
    this.pageVisible = !hidden;
    if (hidden) this.accountSettings?.flush(); // M4.16: the tab may never come back
    this.syncNavActive();
  }

  /** M4.15: the nav HUD runs in a visible tab, without the game menu, once the world has opened. */
  private syncNavActive(): void {
    const active = this.active;
    active?.nav.setActive(this.pageVisible && this.menu === null && active.entered);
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
    this.syncHudMenu(active); // M4.11
  }

  /** M4.5 minimap zoom keys. */
  zoomMinimap(steps: number): void {
    if (this.screen === 'world') this.active?.nav.zoomMinimap(steps);
  }

  /**
   * Esc (M4.4 §3.8, bound in the capture phase by `bindEscapeKey`): closes the top overlay, the
   * game menu, the shop, the dialogue, the skill book, the character window or the target, else opens the game menu; on the login screen
   * goes back to the title. Returns true when it acted (the key is then consumed).
   */
  escape(context: Partial<EscapeKeyContext> = {}): boolean {
    const active = this.screen === 'world' ? this.active : null;
    // M4.16: a running drag ends first, nothing else happens.
    if (active?.hud.drag.current) {
      active.hud.drag.cancel();
      return true;
    }
    const action = escapeAction({
      screen: this.screen,
      overlayOpen: this.deps.hud.overlays.depth > (this.menu ? 1 : 0),
      menuOpen: this.menu !== null,
      characterOpen: active?.characterWindow.isOpen === true,
      skillBookOpen: active?.skillBook.shown === true,
      shopLayer: active?.npc.shopLayer ?? null,
      dialogueOpen: active?.npc.dialogueOpen === true,
      questLayer: active?.quests.asking ? 'question' : active?.quests.isOpen ? 'window' : null, // M6.1
      fameOpen: active?.fame.isOpen === true,
      hasTarget:
        active !== null && !active.dead && active.targetId !== null && active.connection.connected,
      // The count field of the shop is part of its window.
      textEntry: context.textEntry === true && active?.npc.hasFocus !== true,
      authPending: this.screen === 'auth' && this.authPendingNav === this.nav,
    });
    switch (action) {
      case 'close_overlay':
        this.deps.hud.overlays.closeTop();
        return true;
      case 'close_menu':
        this.menu?.close();
        return true;
      case 'close_question':
      case 'close_sale_list':
      case 'close_shop':
      case 'close_dialogue':
        active?.npc.escape();
        return true;
      case 'close_quest_question': // M6.1
      case 'close_quests':
        active?.quests.escape();
        return true;
      case 'close_fame':
        active?.fame.close();
        return true;
      case 'close_skill_book':
        this.toggleSkillBook();
        return true;
      case 'close_character':
        this.closeCharacterWindow();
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
      leave: () => this.leaveWorld(),
      logout: () => void this.logout(),
      // M4.15: both open above the menu, closing them shows it again (like Nastavení).
      reportBug: () => this.openBugReport(),
      // M4.10: „Správa hry“ only for staff.
      admin: () => {
        if (this.active === active) active.admin.open();
      },
      staff: this.staff,
      onClosed: () => {
        offStatus();
        this.menu = null;
        if (this.active === active) this.syncNavActive();
      },
    });
    // M4.15: the role changed while the menu is open (a demotion also closes the admin panel).
    const offStatus = active.chat.controller.onStatus(() => this.menu?.setStaff(this.staff));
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
      performance: active.monitor.text(), // M4.16: the measurement of the moment it was opened
      submit: (body) =>
        this.session.withAccessToken((token) => this.deps.api.submitBugReport(token, body)),
    });
  }

  /**
   * ADR 0065: „Síň slávy“ opens at a totem, by the rules of a talk (docs/modules/npc.md): not in a fight, and a
   * character that did not come here for it stops first.
   */
  private openHallOfFame(active: ActiveWorld, totem: FameTotem, walked: boolean): void {
    if (this.active !== active || active.dead) return;
    if (active.runState?.locked === true) {
      active.hud.showNotice('ui.fame.in_combat');
      return;
    }
    const self = active.selfId === null ? undefined : active.players.get(active.selfId);
    if (!walked && (self?.moving || this.attackIntent.attacking)) this.stopMoving();
    active.fame.open();
    this.deps.world?.lookAt(totem);
  }

  /** The window came or went: the other large windows make way, the plates in the world too. */
  private fameWindowChanged(active: ActiveWorld, open: boolean): void {
    if (open) {
      active.npc.controller.close();
      active.quests.close();
      active.characterWindow.close();
      active.skillBook.hide();
    } else this.deps.world?.lookAt(null);
    active.npc.scrim.classList.toggle('is-on', open);
    this.hideWorldPlates(open);
    // Beside the window the chat stays; in a small room its list would look out from behind it.
    active.chat.setCovered(open && (active.fame.windowLeft ?? CHAT_ROOM_PX) < CHAT_ROOM_PX);
    this.syncHudMenu(active);
    this.syncViewShift(active);
  }

  /** „Úkoly“ or the hall of fame is open: no names of people and totems beside it. A talk hides its own (`setTalk`). */
  private hideWorldPlates(hidden: boolean): void {
    this.npcWorld.layer.setPlatesHidden(hidden);
    this.deps.world?.totems.setPlatesHidden(hidden);
  }

  /** The player did something else: the walk to a person (M6) or to an object (M6.1) is over. */
  private otherIntent(active: ActiveWorld): void {
    active.npc.controller.otherIntent();
    active.questWorld.cancelIntent();
    active.totems.cancelIntent();
  }

  /** M4.17: the jump of staff to a stone leaves every walk and attack of before behind, like an ordinary trip. */
  private endOwnIntents(active: ActiveWorld | null): void {
    if (!active) return;
    this.attackIntent.superseded();
    active.route.other();
    this.otherIntent(active);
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
    // Clearing the target ends a running auto-attack on the server.
    this.attackIntent.superseded();
    this.setTarget(active, null);
  }

  /** Tab: who attacks me, else the best creature in the picture (M4.16, `util/tab-target.ts`). */
  tabTarget(): void {
    const active = this.aliveWorld();
    if (!active) return;
    const root = active.hud.element.closest('.hud') ?? active.hud.element;
    const seen = this.deps.world?.tabView(collectHudOccluders(root));
    if (!seen) return;
    const { candidates, view } = seen;
    const next = this.tabCycle.next(candidates, view, active.targetId, performance.now());
    if (next !== null) this.selectTarget(next);
  }

  /**
   * Auto-attack `entityId` (M4.8: left click on a mob) or the current target (`F`, attack button).
   * The server walks the character into range: its approach path answers this `seq` (no local
   * prediction). The target is selected at once; the `attack` itself goes through
   * `AttackIntentSender` (M4.8 review fix): at most `ATTACK_SENDS_PER_SECOND`, the latest clicked
   * target wins, and a click on the target already being auto-attacked sends nothing.
   */
  attack(entityId: number | null = null): void {
    const active = this.aliveWorld();
    if (!active) return;
    const id = entityId ?? active.targetId;
    if (id === null) return;
    if (id !== active.targetId) this.selectTarget(id);
    this.takeOverFromKeys(active);
    const now = this.attackIntent.offer(id, performance.now());
    if (now !== null) this.sendAttack(active, now);
    this.scheduleAttack();
  }

  private sendAttack(active: ActiveWorld, id: number): void {
    const seq = nextMoveSeq(this.moveSeq);
    if (!active.connection.send('attack', { entityId: id, seq })) return;
    this.attackIntent.markSent(id);
    active.route.other(); // M4.15: refused or in reach = the walk goes on until the server ends it
    this.otherIntent(active); // M6
    active.fame.close();
    this.moveSeq = seq;
    this.deps.world?.expectPath(seq);
  }

  /**
   * M6.2 `waystone_travel {to, seq}` (ADR 0040): a movement intent like `attack` (the `seq` orders
   * it against `move_to` / `steer` / `stop`, which cancel the channel on the server).
   */
  private sendWaystoneTravel(to: string): boolean {
    const active = this.aliveWorld();
    if (!active) return false;
    this.takeOverFromKeys(active);
    const seq = nextMoveSeq(this.moveSeq);
    if (!active.connection.send('waystone_travel', waystoneTravelPayload(to, seq))) return false;
    this.attackIntent.superseded();
    active.route.other(); // M4.15
    this.otherIntent(active); // M6
    active.fame.close();
    this.moveSeq = seq;
    return true;
  }

  /** Sends the pending (throttled) attack when it is due, if its target is still selected. */
  private scheduleAttack(): void {
    if (this.attackTimer) return;
    const wait = this.attackIntent.nextDueInMs(performance.now());
    if (wait === null) return;
    this.attackTimer = setTimeout(() => {
      this.attackTimer = null;
      const id = this.attackIntent.due(performance.now());
      const active = this.aliveWorld();
      // A later select-only click (player, Tab) replaced the target: that click wins.
      if (id !== null && active && active.targetId === id) this.sendAttack(active, id);
      this.scheduleAttack();
    }, wait);
  }

  private clearAttackTimer(): void {
    if (this.attackTimer) clearTimeout(this.attackTimer);
    this.attackTimer = null;
    this.attackIntent.reset();
  }

  /**
   * M4.8: right click without dragging on an entity (`rightClickIntent`): the client entry point of
   * interactions. A person (M6; the left click ends here too) → `npc_interact`, a ground drop (M5) →
   * pickup; the server walks there first when needed. Anything else is only selected, never attacked.
   */
  interact(entityId: number): void {
    const active = this.aliveWorld();
    if (!active) return;
    if (this.npcWorld.interact(entityId)) return;
    const object = active.questWorld.refOfPickId(entityId); // M6.1
    if (object) {
      active.questWorld.interact(object);
      return;
    }
    const totem = this.totemOf(entityId);
    if (totem) {
      active.totems.interact(totem);
      return;
    }
    if (active.inventory.loot.has(entityId)) this.pickupAt(entityId);
    else this.selectTarget(entityId);
  }

  /** The totem of the hall of fame behind a pick id. */
  private totemOf(entityId: number): FameTotem | null {
    const index = totemOfPickId(entityId);
    return this.deps.world?.totems.totems.find((totem) => totem.index === index) ?? null;
  }

  /**
   * M4.8: kind of a picked entity for the click rules (`click-intent.ts`): a ground drop (M5), a
   * mob, another player or the own character, and whether it is dead; null when the zone state
   * does not know it.
   */
  classifyEntity(entityId: number): ClickedEntity | null {
    const active = this.active;
    if (!active) return null;
    const person = this.npcWorld.classify(entityId);
    if (person) return person;
    // M6.1: an object of a quest is used like a person is talked to: either button.
    if (active.questWorld.refOfPickId(entityId)) return { id: entityId, kind: 'npc', dead: false };
    // So does a totem of the hall of fame.
    if (this.totemOf(entityId)) return { id: entityId, kind: 'npc', dead: false };
    // M5 §10.6: a ground drop (`state.loot`); its id never collides with a mob or player.
    if (active.inventory.loot.has(entityId)) return { id: entityId, kind: 'loot', dead: false };
    const mob = active.mobs.get(entityId);
    if (mob) return { id: entityId, kind: 'mob', dead: mob.dead };
    const player = active.players.get(entityId);
    if (!player) return null;
    return {
      id: entityId,
      kind: entityId === active.selfId ? 'self' : 'player',
      dead: player.dead,
    };
  }

  /** M4.8: the current target (`second_click` attacks only a click on it). */
  get targetId(): number | null {
    return this.active?.targetId ?? null;
  }

  /** M4.8 `sit` key and HUD button: sit down or stand up (opposite of the last `sit_state`). */
  toggleSit(): void {
    this.requestSit(null);
  }

  /**
   * M4.8: sends `sit {sit}` (`desired` null = the opposite of the last `sit_state`). Alive world
   * only; presses within 500 ms of the last send are ignored (the server allows 2/s). No local
   * prediction: the HUD and the figure follow `sit_state` / `PlayerState.sitting`.
   */
  requestSit(desired: boolean | null): void {
    const active = this.aliveWorld();
    if (!active || !active.connection.connected || active.selfId === null) return;
    const sit = desired ?? sitRequest(active.sitState).sit;
    if (!this.sitGate.accept(performance.now())) return;
    // Sitting down stops the movement on the server: release held movement keys first so no
    // steering heartbeat keeps a dead intent alive (a new key press stands up, ADR 0025 §8).
    if (sit) this.takeOverFromKeys(active);
    if (!active.connection.send('sit', { sit })) return;
    this.otherIntent(active); // M6
    if (sit) this.attackIntent.superseded();
    // M4.9: from now on a click or a held key is a valid "stand up, then walk" sequence.
    else if (active.sitState?.sitting === true) active.standPending = true;
  }

  /**
   * M4.14 (docs/milestones/M4.14.md §6.1): `C` (`character`), `I` (`bag`) and the window button
   * (`button`) of the one character window: the same key closes it, the other key moves to its part,
   * the button opens or closes. Also while dead (it can be read). The skill book makes way.
   */
  toggleCharacterWindow(from: CharacterWindowSection | 'button'): void {
    const active = this.screen === 'world' ? this.active : null;
    if (!active || this.overlayOpen) return;
    // M6: the shop has the bag itself; otherwise the talk ends.
    if (from === 'bag' && active.npc.focusBag()) return;
    active.npc.controller.close();
    active.quests.close(); // M6.1
    active.fame.close();
    const { characterWindow, skillBook } = active;
    const opened =
      from === 'button' ? characterWindow.toggleWindow() : characterWindow.toggle(from);
    if (opened) skillBook.hide();
    // Also when the key only moved to the other part of a window that was open already.
    if (characterWindow.isOpen) active.tutorial?.panelOpened('character');
    this.syncViewShift(active);
    this.syncHudMenu(active); // M4.11
  }

  /** Esc, × of the window. */
  closeCharacterWindow(): void {
    const active = this.active;
    if (!active) return;
    active.characterWindow.close();
    this.syncViewShift(active);
    this.syncHudMenu(active); // M4.11
  }

  /** M6: the own character as merchants and quest rewards see it. */
  private buyer(character: CharacterSummary, active: ActiveWorld | null): Buyer {
    const style = attackStyleOf(character.classId, renderCatalog()?.classes);
    return {
      classId: character.classId,
      level: active?.level ?? character.level,
      mainStat: style === 'cast' ? 'matk' : 'patk',
    };
  }

  /** M4.14: the figure of the character window: own look, weapon and off-hand from the inventory. */
  private characterFigureSubject(
    character: CharacterSummary,
    active: ActiveWorld | null,
    inventory: InventoryController,
  ): CharacterPreviewSubject {
    const self = active?.selfId == null ? undefined : active.players.get(active.selfId);
    const { model } = inventory;
    return {
      classId: character.classId,
      color: this.meta?.classes.find((entry) => entry.id === character.classId)?.color ?? '#808080',
      appearance: self?.appearance ? decodeAppearance(self.appearance) : character.appearance,
      equipped: equippedGearOf(
        (model.loaded ? model.equipped('right_hand')?.itemId : self?.weapon) ?? '',
        (model.loaded ? model.equipped('left_hand')?.itemId : self?.offhand) ?? '',
        this.itemCatalog,
      ),
    };
  }

  /**
   * `F`, Space: an own drop nearby → pickup (the server walks there first), an object of a quest in reach
   * (M6.1), else talk to a person (M6), else a totem of the hall of fame or an object of a quest whose label
   * shows, whichever is nearer.
   */
  pickupOrTalk(): void {
    const questWorld = this.inWorld ? this.aliveWorld()?.questWorld : undefined;
    const object = questWorld?.nearest() ?? null;
    if (object) questWorld?.interact(object);
    else {
      this.npcWorld.pickupOrTalk(() => {
        const totems = this.inWorld ? this.aliveWorld()?.totems : undefined;
        const totem = totems?.atHand() ?? null;
        if (totem) {
          totems?.interact(totem);
          return true;
        }
        if (totems?.refusedInFight() === true) {
          this.active?.hud.showNotice('ui.fame.in_combat');
          return true;
        }
        const inSight = questWorld?.inSight() ?? null;
        if (inSight) questWorld?.interact(inSight);
        return inSight !== null;
      });
    }
  }

  /** M5: picks up one drop (loot label click and the M4.8 right-click `interact` on a drop). */
  pickupAt(entityId: number): void {
    this.aliveWorld()?.inventory.pickupAt(entityId);
  }

  /** M5: true when `entityId` is a ground drop in the area of interest (M4.8 interact hook). */
  isLoot(entityId: number): boolean {
    return this.active?.inventory.loot.has(entityId) === true;
  }

  // --- M7: skills, hotbar, skill book, assist --------------------------------------------------

  /** `hotbar_1`…`hotbar_5` keys and slot clicks: activates whatever slot `slot` (0-based) holds. */
  useHotbarSlot(slot: number): void {
    const active = this.aliveWorld();
    if (!active) return;
    const entry = active.skills.hotbar[slot] ?? null;
    if (entry === null) return;
    if (entry.type === 'action') {
      if (entry.id === 'attack') this.attack();
      else this.toggleSit();
      return;
    }
    if (entry.type === 'item') {
      this.useItemSlot(entry.id);
      return;
    }
    if (entry.type === 'draught') {
      // M4.18: the best one the character may drink and carries.
      const itemId = draughtItemId(
        entry.id,
        { items: [...active.inventory.model.entries()], catalog: this.itemCatalog },
        active.level ?? active.character.level,
      );
      if (itemId !== null) this.useItemSlot(itemId);
      return;
    }
    this.useSkill(entry.id);
  }

  /**
   * M4.10 (ADR 0036): an item slot of the bar: `item_use` of the first bag stack of the template
   * (the server decides; the inventory net keeps one request at a time and mirrors the mutation
   * budget). None left → local notice; a running shared cooldown → the server's cooldown text.
   */
  useItemSlot(itemId: string): void {
    const active = this.aliveWorld();
    if (!active || !active.connection.connected) return;
    const stack = firstStackOf(active.inventory.model.entries(), itemId);
    if (!stack) {
      active.hud.showNotice('ui.hotbar_item.none_left');
      return;
    }
    const cooldown = active.itemCooldown.at(performance.now());
    if (cooldown && cooldown.remainingMs > SKILL_READY_SLACK_MS) {
      active.hud.showNotice('error.inventory.cooldown', {
        seconds: Math.ceil(cooldown.remainingMs / 1000),
      });
      return;
    }
    active.inventory.net.use(stack.instanceId);
  }

  /** M4.10 `admin_menu` (F10) and the game menu item: opens or closes the admin menu (staff). */
  toggleAdminMenu(): void {
    const active = this.screen === 'world' ? this.active : null;
    if (!active) return;
    if (active.admin.isOpen) {
      active.admin.close();
      return;
    }
    if (!this.staff || this.overlayOpen) return;
    active.admin.open();
  }

  /** M4.10: the admin menu is open. */
  get adminOpen(): boolean {
    return this.screen === 'world' && this.active?.admin.isOpen === true;
  }

  /** M4.15: a dialog (sanction, confirmation) is open above the admin menu. */
  get adminDialogOpen(): boolean {
    // Below the panel there may be the game menu it was opened from.
    return this.adminOpen && this.deps.hud.overlays.depth > (this.menu ? 2 : 1);
  }

  /** M4.10: the account is staff (gm/admin, from `chat_status`). */
  get staff(): boolean {
    return this.screen === 'world' && isStaffRole(this.active?.chat.controller.status.role);
  }

  /**
   * Sends `skill_use` for a skill of the bar. Obvious refusals are answered locally with the same
   * texts as the server's `skill_rejected` (not learned, no or wrong target, casting, cooldown);
   * everything else is decided by the server. Enemy skills aim at the current target (a living
   * mob), ally skills at a selected player (else the own character). A cast skill releases the
   * movement keys first: the server stops the character for the cast anyway.
   */
  useSkill(skillId: string): void {
    const active = this.aliveWorld();
    if (!active || !active.connection.connected || active.selfId === null) return;
    const skills = active.skills;
    const entry = skillOf(skills.catalog, skillId);
    if (!entry) return;
    const notice = (key: string) => active.hud.showNotice(key);
    const level = this.viewerLevel(active);
    if (!skillKnown({ known: skills.known, level }, skillId, entry.levelRequired)) {
      notice('error.skill_level');
      return;
    }
    const now = performance.now();
    if (skills.castAt(now) !== null) {
      notice('error.skill_casting');
      return;
    }
    let targetId: number | undefined;
    // M4.16: out of range the character walks there first; the global cooldown counts on arrival.
    let walks = false;
    if (entry.target === 'enemy') {
      const target = active.targetId === null ? undefined : active.mobs.get(active.targetId);
      if (active.targetId === null) {
        notice('error.skill_no_target');
        return;
      }
      if (!target) {
        notice('error.skill_invalid_target');
        return;
      }
      if (target.dead) {
        notice('error.target_dead');
        return;
      }
      targetId = target.id;
      // On the way already: another press changes nothing.
      const { approach } = skills;
      if (
        approach?.skillId === skillId &&
        approach.targetId === targetId &&
        approach.seq === this.moveSeq
      )
        return;
      const self = active.players.get(active.selfId);
      walks =
        self !== undefined &&
        Math.hypot(target.x - self.x, target.z - self.z) > entry.rangeM + SKILL_WALK_SLACK_M;
    } else if (entry.target === 'ally') {
      const id = active.targetId;
      if (id !== null && active.players.has(id) && active.players.get(id)?.dead !== true) {
        targetId = id;
      }
    }
    // A little slack: the server's own timer may already have run out.
    const cooldown = skills.cooldownOf(skillId, now) ?? (walks ? null : skills.gcdAt(now));
    if (cooldown && cooldown.remainingMs > SKILL_READY_SLACK_MS) {
      notice('error.skill_cooldown');
      return;
    }
    if (now - active.lastSkillUseMs < 1000 / SKILL_SENDS_PER_SECOND) return;
    if (entry.castTimeS > 0) this.takeOverFromKeys(active);
    if (entry.target !== 'enemy' || targetId === undefined) {
      const payload = targetId === undefined ? { skillId } : { skillId, targetId };
      if (active.connection.send('skill_use', payload)) active.lastSkillUseMs = now;
      return;
    }
    const seq = nextMoveSeq(this.moveSeq);
    if (!active.connection.send('skill_use', { skillId, targetId, seq })) return;
    active.lastSkillUseMs = now;
    active.fame.close(); // like `attack`: nobody reads through a skill on an enemy
    this.deciding.skill(this.moveSeq);
    this.moveSeq = seq;
  }

  /**
   * M4.16 `skill_approach`: the server walks the character into the range of a skill (its `path` comes
   * next), or that is over. An answer from before a newer intent of the player is ignored.
   */
  private skillApproachChanged(active: ActiveWorld, { approach }: SkillApproachMessage): void {
    if (approach && isOlderSeq(approach.seq, this.moveSeq)) return;
    active.skills.approach = approach;
    if (!approach) return;
    this.deciding.walks(approach.seq);
    this.attackIntent.superseded();
    active.route.other();
    this.otherIntent(active);
    active.fame.close(); // a skill on an enemy
    this.steer.suppressUntilKeysChange();
    this.deps.world?.expectPath(approach.seq);
  }

  /** `K`: opens or closes the skill book (also while dead: it is only information). */
  toggleSkillBook(): void {
    const active = this.screen === 'world' ? this.active : null;
    if (!active) return;
    active.npc.controller.close(); // M6
    active.quests.close(); // M6.1
    active.fame.close();
    if (active.skillBook.toggle()) {
      active.characterWindow.close(); // M4.14: both are large, only one is open
      this.refreshSkillBook(active);
    }
    this.syncHudMenu(active); // M4.11
  }

  /**
   * M4.11 (docs/milestones/M4.11.md §4): a window button next to the action bar was clicked; the
   * same windows as the keys C, K and M (tutorial `open_panel` steps fire as usual).
   */
  openHudWindow(id: HudMenuItemId): void {
    switch (id) {
      case 'character':
        this.toggleCharacterWindow('button');
        return;
      case 'skills':
        this.toggleSkillBook();
        return;
      case 'quests':
        this.toggleQuests();
        return;
      case 'map':
        this.toggleMap();
        return;
    }
  }

  /** M6.1 `J`, the window button: opens or closes „Úkoly“ (also while dead: it can be read). */
  toggleQuests(): void {
    const active = this.screen === 'world' ? this.active : null;
    if (!active || (this.overlayOpen && !active.quests.isOpen)) return;
    active.quests.toggle(true);
  }

  /** M6.1: „Úkoly“ came or went: the other large windows make way. */
  private questWindowChanged(active: ActiveWorld, open: boolean): void {
    if (open) {
      active.npc.controller.close();
      active.characterWindow.close();
      active.skillBook.hide();
      active.fame.close();
    }
    active.npc.scrim.classList.toggle('is-on', open);
    this.hideWorldPlates(open);
    active.chat.setCovered(open);
    this.syncHudMenu(active);
    this.syncViewShift(active);
  }

  /** Text of the key bound to „Úkoly“, null = none. */
  private questKey(bindings: KeyBindings): string | null {
    return bindings.quest_journal.some((code) => code !== null)
      ? primaryKeyText(bindings, 'quest_journal', this.deps.t)
      : null;
  }

  /**
   * M4.11: the pressed state of the window buttons follows the panels. Called after each toggle
   * and on every world frame, so panels closed by Esc, their own close buttons or an overlay
   * (the map) are caught too (`setOpen` only touches the DOM on a change).
   */
  private syncHudMenu(active: ActiveWorld): void {
    const menu = active.hud.hudMenu;
    menu.setOpen('character', active.characterWindow.isOpen);
    menu.setOpen('skills', active.skillBook.shown);
    menu.setOpen('quests', active.quests.isOpen); // M6.1
    menu.setReadyQuests(active.quests.readyCount);
    menu.setOpen('map', active.nav.mapOpen);
    const bag = active.inventory.model;
    menu.setBagFill(bag.loaded ? { used: bag.usedBagSlots, total: bag.bagSlots } : null);
  }

  /**
   * `T`: selects the nearest living mob whose target is the own character
   * (`ui.skills.target_attacker_none` when nobody attacks).
   */
  targetAttacker(): void {
    const active = this.aliveWorld();
    if (!active || active.selfId === null) return;
    const self = active.players.get(active.selfId);
    const id = nearestAttacker(active.mobs.values(), active.selfId, self ?? null);
    if (id === null) {
      active.hud.showNotice('ui.skills.target_attacker_none');
      return;
    }
    this.selectTarget(id);
  }

  /**
   * `/assist <name>`: takes the target of a visible player (`PlayerState.targetId`). Returns the
   * chat notice to show, null when it worked.
   */
  assist(name: string): AssistResult | null {
    const active = this.aliveWorld();
    if (!active) return { i18nKey: 'error.you_are_dead' };
    const result = assistTarget(
      active.players.values(),
      name,
      (id) => active.mobs.has(id) || active.players.has(id),
    );
    if ('targetId' in result) {
      this.selectTarget(result.targetId);
      return null;
    }
    return result;
  }

  /** Death overlay button: back to town. */
  respawn(): void {
    const active = this.active;
    if (!active || this.screen !== 'world' || !active.dead) return;
    active.connection.send('respawn', {});
  }

  /**
   * Click-to-move: sends `move_to` and marks the point at once; the figure walks when the server's
   * `path` arrives (ADR 0012: no straight-line prediction through obstacles). False = nothing sent.
   */
  moveTo(x: number, z: number): boolean {
    const active = this.aliveWorld();
    if (!active) return false;
    // M4.9: a seated character must stand up first (the server would refuse the move anyway).
    if (seatedForMovement(active.sitState, active.standPending)) {
      this.showStandFirst(active);
      return false;
    }
    this.takeOverFromKeys(active);
    const seq = nextMoveSeq(this.moveSeq);
    // M4.5: every move carries the effective run state (the server sets the intent first).
    const run = this.effectiveRun();
    if (!active.connection.send('move_to', { x, z, seq, run })) return false;
    this.attackIntent.superseded();
    this.runIntent.markSent(run);
    this.moveSeq = seq;
    active.route.intend(seq); // M4.15
    this.otherIntent(active); // M6
    this.deps.world?.moveIntent(x, z, seq);
    return true;
  }

  /**
   * M4.15: a click into the atlas → the same `move_to` as a ground click, capped like ground clicks
   * (`MAX_MOVES_PER_SECOND`, below the server's limit); extra clicks inside the interval drop.
   */
  private moveFromMap(x: number, z: number): void {
    // M4.17: walking by a map is a tool of the staff test mode.
    const { chat, superState } = this.active ?? {};
    if (!superState || !mapRights(chat?.controller.status.role, superState).walk) return;
    const now = performance.now();
    if (now - this.lastMapMoveMs < 1000 / MAX_MOVES_PER_SECOND) return;
    this.lastMapMoveMs = now;
    // M6.1: a click on a person, a waystone or a ruin ends beside it.
    const people = npcsOfZone(bakedNpcGuide(), this.active?.zoneId ?? '');
    const self = this.deps.world?.selfPose() ?? null;
    const to = mapWalkPoint({ x, z }, people, this.mapGrid, self);
    this.moveTo(to.x, to.z);
  }

  /** `X` (M4.6, was `S`): stop where the character stands. */
  stopMoving(): void {
    const active = this.aliveWorld();
    if (!active) return;
    this.takeOverFromKeys(active);
    const seq = nextMoveSeq(this.moveSeq);
    if (!active.connection.send('stop', { seq })) return;
    this.attackIntent.superseded();
    active.route.cancel(); // M4.15
    this.otherIntent(active); // M6
    this.moveSeq = seq;
    this.deps.world?.stopMove(seq);
  }

  /** M4.4: title screen; Hrát/Pokračovat leads to the login or to the account (verify, lobby). */
  private showTitle(notice: FormError | null = null): void {
    const nav = this.navigate('title');
    const signedIn = this.session.isAuthenticated && !this.sessionLost;
    this.deps.hud.show(
      createTitleScreen({
        t: this.deps.t,
        signedIn,
        email: signedIn ? (this.session.account?.email ?? null) : null,
        notice,
        settings: this.settings,
        audio: this.audio,
        play: () => (signedIn ? this.showAccount() : this.showAuth(this.sessionLost)),
        logout: () => void this.logout(),
        openPanel: (panel: ShellPanel) => openShellPanel(panel, this.shellContext(), 'side'),
        maintenanceNote: this.maintenanceNote(nav, 'title__maintenance'),
        desktopEntry: this.desktopEntry(nav),
      }),
    );
  }

  /**
   * P1.2: the maintenance line of the title screen / lobby: shown at once from the last known
   * meta, then refreshed by a background `GET /api/meta` (errors ignored) while the screen stays.
   */
  private maintenanceNote(nav: number, className: string): HTMLElement {
    const note = createMaintenanceNote(this.deps.t, className);
    note.set(this.maintenance);
    void this.deps.api.meta().then(
      (meta) => {
        this.maintenance = { info: meta.maintenance, receivedAtMs: Date.now() };
        if (nav === this.nav) note.set(this.maintenance);
      },
      () => undefined,
    );
    return note.element;
  }

  /**
   * ADR 0054: the desktop app on the title screen, from the last known latest.json at once, then
   * refreshed like the note above. `/#download` opens its panel as soon as the offer is known, or
   * says once why there is none.
   */
  private desktopEntry(nav: number): DesktopEntry | null {
    const client = this.desktopClient;
    if (client.kind === 'other' && !this.desktopWanted) return null;
    const entry = createDesktopEntry(this.deps.t, () => this.openDesktopPanel());
    if (client.kind === 'other') {
      this.desktopWanted = false;
      entry.setNote(desktopNoteKey(null, client));
      return entry;
    }
    entry.set(desktopOffer(this.desktopRelease, client));
    void loadDesktopRelease().then((release) => {
      this.desktopRelease = release;
      const wanted = this.desktopWanted;
      this.desktopWanted = false;
      if (nav !== this.nav) return;
      entry.set(desktopOffer(release, client));
      if (!wanted) return;
      entry.setNote(desktopNoteKey(release, client));
      if (this.deps.hud.overlays.depth === 0) this.openDesktopPanel();
    });
    return entry;
  }

  private openDesktopPanel(): void {
    const offer = desktopOffer(this.desktopRelease, this.desktopClient);
    if (offer?.kind !== 'download') return;
    openDesktopPanel({ ...offer, t: this.deps.t, overlays: this.deps.hud.overlays });
  }

  private shellContext(): ShellPanelContext {
    return {
      t: this.deps.t,
      overlays: this.deps.hud.overlays,
      settings: this.settings,
      audio: this.audio,
      version: __APP_VERSION__,
      desktop: {
        client: this.desktopClient,
        offer: desktopOffer(this.desktopRelease, this.desktopClient),
        open: () => this.openDesktopPanel(),
      },
      ...(this.accountSettings ? { accountSettings: this.accountSettings } : {}),
      ...(this.deps.fullscreen ? { fullscreen: this.deps.fullscreen } : {}),
      installHint: this.deps.installHint ?? null,
      ...(this.deps.news ? { news: this.deps.news } : {}),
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
            await this.signOut();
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
    this.accountSignedIn();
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

  private async showCharacters(
    notice: FormError | null = null,
    // M4.11: a polite line on the rebuilt lobby (`ui.character_delete.done`).
    statusMessage: { key: string; params?: MessageParams } | null = null,
  ): Promise<void> {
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
        this.retryLater(nav, errorOf(error), () => void this.showCharacters(notice, statusMessage));
      }
      return;
    }
    if (nav !== this.nav) return;
    this.retryAttempt = 0;
    this.accountSignedIn(list.characters.map(({ id }) => id)); // M4.16

    this.deps.hud.show(
      createCharactersScreen({
        t: this.deps.t,
        meta,
        characters: list.characters,
        maxCharacters: list.maxCharacters,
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
        overlays: this.deps.hud.overlays, // M4.11
        statusMessage, // M4.11
        deleteCharacter: async (character, confirmName) => {
          // M4.11 (docs/milestones/M4.11.md §9.2): soft delete; the dialog shows the errors.
          try {
            await this.session.withAccessToken((token) =>
              this.deps.api.deleteCharacter(token, character.id, confirmName),
            );
          } catch (error) {
            if (isApiError(error) && error.code === 'not_found') {
              // Already gone (another tab): just show the fresh list.
              if (nav === this.nav) void this.showCharacters();
              return;
            }
            if (!isEmailNotVerified(error)) throw error;
            if (nav === this.nav) this.emailNotVerified();
            return;
          }
          if (nav === this.nav) {
            void this.showCharacters(null, {
              key: 'ui.character_delete.done',
              params: { name: character.name },
            });
          }
        },
        enter: (character) => void this.enterWhenSettled(character),
        backToTitle: () => this.showTitle(),
        previewPixelRatioCap: qualityProfile(this.settings.get().graphics.quality).pixelRatioCap,
        previewModels: qualityProfile(this.settings.get().graphics.quality).models,
        maintenanceNote: this.maintenanceNote(nav, 'lobby__maintenance'),
      }),
    );
    this.prefetchForEntry(list.characters[0]?.zoneId); // M4.15
  }

  /** M4.16: guide, tracked quests and fog are read when the world is built, so they come first. */
  private async enterWhenSettled(character: CharacterSummary): Promise<void> {
    const { nav } = this;
    await this.accountSettings?.settled(ACCOUNT_SETTINGS_WAIT_MS);
    if (nav === this.nav) this.enterWorld(character);
  }

  private enterWorld(character: CharacterSummary): void {
    const navToken = this.navigate('world');
    const { t, world, hud } = this.deps;
    // M7: skills of this visit (the catalog is baked into the build).
    const catalog =
      this.deps.skillCatalog === undefined ? bakedSkillCatalog() : this.deps.skillCatalog;
    const skills = new SkillClientState(catalog, character.classId);
    const worldHud = createWorldHud({
      t,
      characterName: character.name,
      // M4.8.1: the class picks the attack slot icon (sword or staff).
      classId: character.classId,
      openMenu: () => this.openMenu(),
      attack: () => this.attack(),
      respawn: () => this.respawn(),
      toggleSit: () => this.toggleSit(),
      // M7: the configurable bar.
      activateSlot: (slot) => this.useHotbarSlot(slot),
      clearSlot: (slot) => this.setHotbarSlots([{ slot, entry: null }]),
      dropOnSlot: (slot, payload) => this.dropOnHotbar(slot, payload),
      slots: hotbarSlotsOf(catalog),
      openWindow: (id) => this.openHudWindow(id), // M4.11: window buttons next to the bar
    });
    const skillBook = createSkillBook({
      t,
      addToBar: (entry) => this.addToBar(entry),
      drag: worldHud.drag,
      close: () => this.toggleSkillBook(),
    });
    worldHud.mountSkillBook(skillBook.element);
    // M4.15: first in the HUD: over everything while entering, under the widgets as a veil.
    const loading = createWorldLoading({
      t,
      progress: () => this.loadingShares(),
      back: () => this.leaveWorld(),
    });
    worldHud.element.prepend(loading.element);
    hud.show(worldHud);
    // M4.15: the sound button right of „Herní nabídka“.
    const soundButton = createSoundButton({
      t,
      audio: this.audio,
      settings: this.settings,
      variant: 'hud',
    });
    worldHud.mountTopRow(soundButton.element);
    // M4.15: the staff badge „SUPER“ (hidden until a `super_state` with a switch on).
    const superBadge = createSuperBadge(t, () => {
      if (!this.overlayOpen) this.active?.admin.open('super');
    });
    worldHud.mountTopRow(superBadge.element);
    world?.clearPlayers();
    const settings = this.settings.get();
    worldHud.combat.setActionKeys(settings.controls.bindings);
    worldHud.combat.setSkillContext({
      ...this.slotKeyContext(settings.controls.bindings),
      catalog,
      entries: skills.hotbar,
      known: null,
      level: character.level,
    });
    worldHud.setStatusBoxVisible(settings.interface.showStatus); // M4.11
    worldHud.hudMenu.setKeys(settings.controls.bindings); // M4.11
    // M4.6: steering starts from scratch in every world visit; dev latency badge; the guide.
    this.steer.reset();
    const lagMs = this.deps.simulatedLagMs ?? 0;
    worldHud.setLagBadge(lagMs > 0 ? lagMs : null);
    const tutorial = this.createTutorial(worldHud);
    const monitor = this.createMonitor(worldHud, () => own()); // M4.16
    const location = createLocationPill({
      t,
      copied: (code) => worldHud.showNotice('ui.location.copied', { code }),
    }); // M4.18
    worldHud.mountLocation(location.element);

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
      destination: () => own()?.route.destination ?? null, // M4.15
    };
    // M6.1: the own quest log; it counts the bag and feeds windows, maps and world.
    const bag = new InventoryModel();
    const npcGuide = bakedNpcGuide();
    const zoneId = () => own()?.zoneId ?? character.zoneId;
    const questStore = new QuestLogStore({
      words: new QuestWords({
        t,
        items: this.itemCatalog,
        npcs: npcGuide,
        world: this.deps.worldGuide ?? null,
        zoneId,
      }),
      classId: character.classId,
      level: character.level,
      bag,
      tracking: new QuestTracking(this.deps.navStorage ?? null, trackingKey(character.id)),
      creatureAt: (id) => own()?.mobs.get(id) ?? null, // M4.18: a rare creature in sight
    });
    let announceArea: QuestsUi['announceArea'] = () => {};
    let announceDiscovery: QuestsUi['announceDiscovery'] = () => {};
    // ADR 0062: everybody of the zone while staff have the atlas open.
    const staffMap = new StaffMap({
      send: (payload) => connection.send('gm_command', payload),
      refused: (i18nKey) => navHud.showMapNotice(t(i18nKey)),
    });
    const navHud = createNavHud({
      t,
      overlays: hud.overlays,
      settings: this.settings,
      guide: this.deps.worldGuide ?? null,
      source,
      moveTo: (x, z) => this.moveFromMap(x, z),
      openMap: () => this.toggleMap(), // M4.17: click on the minimap
      storage: this.deps.navStorage ?? null,
      characterId: character.id,
      onTravel: (id) => this.active?.travel.travelTo(id), // M6.2: atlas click on a stone
      onJump: (id) => this.active?.travel.jumpTo(id), // M4.17: the same for staff
      staffMap,
      // M6.1: marks and targets on the maps; the area banner shares its lane with finished quests.
      quests: questStore,
      announceArea: (title, subtitle) => announceArea(title, subtitle),
    });
    worldHud.mountNav(navHud.element);
    navHud.setActive(false); // M4.15: runs from `worldOpened` on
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
      sit: (sit) => this.requestSit(sit),
      itemName: (itemId) => itemDisplayName(this.itemCatalog, itemId, t),
      // M7: `/assist Jméno`.
      assist: (name) => this.assist(name),
      superState: () => own()?.superState ?? SUPER_STATE_OFF, // M4.15 `/gm super`
    });
    worldHud.mountChat(chat.element);
    // M6.2: waystones, discoveries and fast travel (net/world-messages.ts, ui/travel). ↓
    const travel = createWorldTravel({
      t,
      host: worldHud.element,
      column: worldHud.rightColumn, // M6.1
      guide: this.deps.worldGuide ?? null,
      send: (to) => this.sendWaystoneTravel(to),
      sendStaff: (payload) => chat.controller.gm(payload), // M4.17
      onStaffJump: () => this.endOwnIntents(own()),
      notice: (key, params) => worldHud.showNotice(key, params),
      journal: (entry) => chat.controller.addJournal(entry),
      nav: navHud,
      openMap: () => this.toggleMap(),
      announceDiscovery: (name) => announceDiscovery(name), // M6.1: one lane for all moments
      questGoal: (from) => questGoals(questStore, from).next, // M6.1
      selfPose: () => world?.selfPose() ?? null,
      mapKey: () => primaryKeyText(this.settings.get().controls.bindings, 'map', t),
      effects: {
        awaken: (id) => world?.playWaystoneAwakening(id),
        vista: (yaw, tilt, distance, seconds) => world?.rig.playVista(yaw, tilt, distance, seconds),
        chime: () => this.audio.levelUp(),
        discovered: (ids) => world?.setDiscoveredWaystoneIds(ids),
      },
    }); // M6.2 ↑
    // P1.2: maintenance countdown banner, chat Systém lines and the "Probíhá údržba" screen.
    const maintenanceBanner = createMaintenanceBanner({ t, host: worldHud.element });
    const maintenanceScreen = createMaintenanceScreen({
      t,
      retryNow: () => connection.retryNow(),
      back: () => {
        if (own()) this.leaveWorld();
      },
    });
    worldHud.mountMaintenance(maintenanceBanner.element, maintenanceScreen.element);
    let noticeChat = EMPTY_NOTICE_CHAT;
    // M5: inventory, loot toasts and ground drops.
    const lootToasts = createLootToasts();
    worldHud.mountLootToasts(lootToasts.element);
    // M6: a talk is such an intent too (`npc_interact`).
    const movement: MoveIntentSource = {
      next: () => {
        const active = this.aliveWorld();
        if (!active) return null;
        this.takeOverFromKeys(active);
        return nextMoveSeq(this.moveSeq);
      },
      commit: (seq) => {
        this.active?.route.other(); // M4.15: a drop in reach is picked up while walking
        if (this.active) this.otherIntent(this.active);
        this.moveSeq = seq;
        this.deps.world?.expectPath(seq);
      },
    };
    const budget = new MutationBudget(); // M6: bag changes and trades share it
    const inventory = new InventoryController({
      t,
      catalog: this.itemCatalog,
      send: (type, payload) => connection.send(type, payload),
      movement,
      budget,
      model: bag, // M6.1
      onRejected: (message) => npcWindows.onInventoryRejected(message),
      notice: (key, params) => worldHud.showNotice(key, params),
      toast: (text, color) => lootToasts.show(text, color),
      journal: (entry) => chat.controller.addJournal(entry),
      openDestroy: destroyDialogOpener(t, hud.overlays),
      loot: world,
      sounds: { pickup: () => this.audio.ui('click') },
      errors: this.deps.errors ?? null,
    });
    world?.setLootClick((id) => this.pickupAt(id));
    // M4.10: item slots of the bar follow the inventory (counts, first stack).
    const itemCooldown = new ItemCooldown(this.itemCatalog?.useCooldownS ?? 0);
    const refreshItemSlots = () =>
      worldHud.combat.setSkillContext({
        items: { items: inventory.model.entries(), catalog: this.itemCatalog },
      });
    inventory.model.subscribe(refreshItemSlots);
    refreshItemSlots();
    // M4.14: stats, live figure and bag in one non-modal window (docs/milestones/M4.14.md §6).
    const characterWindow = createCharacterWindow({
      t,
      catalog: this.itemCatalog,
      model: inventory.model,
      net: inventory.net,
      characterName: character.name,
      classId: character.classId,
      viewer: () => ({
        classId: character.classId,
        level: own()?.level ?? character.level,
      }),
      notice: (key, params) => worldHud.showNotice(key, params),
      confirmDestroy: (entry) => inventory.confirmDestroy(entry),
      // M4.10: „Na lištu“ and dragging usable items onto the action bar.
      hotbar: {
        entryOf: (itemId) => hotbarEntryOfItem(this.itemCatalog, itemId),
        add: (entry) => this.addToBar(entry),
      },
      drag: worldHud.drag, // M4.16
      cooldown: () => itemCooldown.at(performance.now()),
      createFigure: (container, onContext) => {
        const quality = qualityProfile(this.settings.get().graphics.quality);
        return createCharacterPreview({
          container,
          label: t('ui.character_window.figure_label', { name: character.name }),
          framing: 'window',
          models: quality.models,
          // `low`: a still procedural figure, drawn only on a change (§6.5).
          animate: quality.models,
          pixelRatioCap: Math.min(quality.pixelRatioCap, CHARACTER_FIGURE_PIXEL_RATIO_CAP),
          maxFps: CHARACTER_FIGURE_MAX_FPS,
          onContext,
        });
      },
      figureSubject: () => this.characterFigureSubject(character, own(), inventory),
      close: () => this.closeCharacterWindow(),
      sounds: {
        open: () => this.audio.ui('menu_open'),
        close: () => this.audio.ui('menu_close'),
      },
    });
    worldHud.mountCharacterWindow(characterWindow.element);
    // M6.1: quests (docs/modules/client-quests.md). ↓
    const questCast = new QuestUseCast();
    const areaBanner = createAreaBannerView();
    navHud.element.append(areaBanner.element);
    const quests = createQuestsUi({
      t,
      slot: characterWindow.element,
      characterName: character.name,
      store: questStore,
      zoneId,
      items: this.itemCatalog,
      npcs: npcGuide,
      world: this.deps.worldGuide ?? null,
      model: inventory.model,
      budget,
      send: (type, payload) => connection.send(type, payload),
      buyer: () => this.buyer(character, own()),
      self: () => world?.selfPose() ?? null,
      cameraBearing: () => source.cameraBearing(),
      thumbnail: () => navHud.atlasThumbnail(),
      showOnMap: (target) => navHud.showOnMap(target),
      gesture: (npcId) => this.npcWorld.layer.gesture(npcId, 'yes'),
      openBag: () => this.toggleCharacterWindow('bag'),
      notice: (key, params) => worldHud.showNotice(key, params),
      journal: (entry) => chat.controller.addJournal(entry),
      toast: (key, content, className) => lootToasts.put(key, content, className),
      sound: (sound) => this.audio.ui(sound),
      host: worldHud.element,
      areaBanner,
      discoveryBanner: {
        show: () => travel.showDiscovery(),
        hide: () => travel.hideDiscovery(),
      },
      laneBusy: (busy) => world?.setOwnPlateHidden(busy),
      windowChanged: (open) => {
        const active = own();
        if (active) this.questWindowChanged(active, open);
      },
      keysEnabled: () => this.inWorld && own() !== null,
      canOpen: () => own()?.dead === false,
    });
    announceArea = (title, subtitle) => quests.announceArea(title, subtitle);
    announceDiscovery = (name) => quests.announceDiscovery(name);
    worldHud.mountTracker(quests.tracker);
    worldHud.mountMoments(quests.moments);
    quests.setKey(this.questKey(settings.controls.bindings));
    void loadQuestCatalog().then((loaded) => {
      if (this.active?.quests === quests) questStore.setCatalog(loaded);
    });
    const questWorld = attachQuestWorld(world, {
      store: questStore,
      self: () => world?.selfPose() ?? null,
      moveTo: (x, z) => this.moveTo(x, z),
      sendUse: (objectId) => connection.send('quest_use', { objectId }),
    }); // M6.1 ↑
    // ADR 0065: „Síň slávy“ opens at the totems of the settlements, in the same layer.
    const fame = createFameHud({
      t,
      slot: characterWindow.element,
      load: () =>
        this.session.withAccessToken((token) => this.deps.api.hallOfFame(token, character.id)),
      classColor: (classId) => this.meta?.classes.find(({ id }) => id === classId)?.color,
      sounds: {
        open: () => this.audio.ui('menu_open'),
        close: () => this.audio.ui('menu_close'),
      },
      changed: (open) => {
        const active = own();
        if (active) this.fameWindowChanged(active, open);
      },
      keysEnabled: () => this.inWorld && own() !== null,
    });
    const totems = new TotemVisit({
      ranges: npcGuide?.rules ?? TOTEM_RANGES,
      totems: () => world?.totems.totems ?? [],
      self: () => world?.selfPose() ?? null,
      grid: () => this.mapGrid,
      keyFree: () => world?.questKeyFree() === true,
      fighting: () => own()?.runState?.locked === true,
      taken: () => world?.questObjectAtHand() === true || this.npcWorld.personAtHand(),
      objectInSight: () => questWorld.inSight(),
      dropNear: () => {
        const self = world?.selfPose();
        return !!self && inventory.loot.near(self, FIGHT_LOOT_M);
      },
      moveTo: (x, z) => this.moveTo(x, z),
      open: (totem, walked) => {
        const active = own();
        if (active) this.openHallOfFame(active, totem, walked);
      },
      isOpen: () => fame.isOpen,
      close: () => fame.close(),
    });
    world?.totems.setRules({
      atHand: () => (own() ? totems.atHand() : null),
      fighting: () => own()?.runState?.locked === true,
    });
    // M6: dialogue and trade share the layer of the character window (ADR 0049).
    const npcWindows = createNpcWindows({
      t,
      slot: characterWindow.element,
      guide: bakedNpcGuide(),
      catalog: this.itemCatalog,
      model: inventory.model,
      inventory: inventory.net,
      budget,
      send: (type, payload) => connection.send(type, payload),
      movement,
      world: this.npcWorld,
      buyer: () => this.buyer(character, own()),
      notice: (key, params) => worldHud.showNotice(key, params),
      sounds: {
        open: () => this.audio.ui('menu_open'),
        close: () => this.audio.ui('menu_close'),
        coins: () => this.audio.ui('coins'),
      },
      viewChanged: (view) => {
        const active = own();
        if (!active) return;
        if (view !== 'none') {
          active.tutorial?.talked(); // M4.16
          active.characterWindow.close();
          active.skillBook.hide();
          active.quests.close(); // M6.1
          active.fame.close();
          npcWindows.scrim.classList.add('is-on');
        }
        this.syncHudMenu(active);
        this.syncViewShift(active);
        active.chat.setCovered(view !== 'none');
      },
      keysEnabled: () => this.inWorld && own() !== null,
      confirms: (code) => this.settings.get().controls.bindings.pickup.includes(code), // M4.16
      confirmKey: () => {
        const { bindings } = this.settings.get().controls;
        return bindings.pickup.some((code) => code !== null)
          ? primaryKeyText(bindings, 'pickup', t)
          : null;
      },
      extension: quests.extension, // M6.1
      needed: quests.needed,
    });
    worldHud.mountScrim(npcWindows.scrim);
    // M5.1: invasion banner + reward card below the compass, XP ×N badge in the XP bar.
    const events = createEventHud({
      t,
      catalog: this.itemCatalog,
      host: worldHud.element,
      journal: (entry) => chat.controller.addJournal(entry),
    });
    worldHud.mountEvents(...events.elements);
    worldHud.progress.mountBoostBadge(events.badge);
    /** M4.19: `state.playerCount` (players without bots), null = not known. */
    let zonePlayers: number | null = null;
    // M4.10: the admin menu (staff only; the role comes with `chat_status`).
    const admin = createAdminMenu({
      t,
      overlays: hud.overlays,
      send: (payload) => chat.controller.gm(payload),
      ownName: character.name,
      catalog: bakedAdminCatalog(),
      items: this.itemCatalog,
      quickMuteMinutes: bakedContextMuteMinutes(),
      events: events.store,
      // M4.18: a setting of this device, no command.
      location: {
        get: () => this.settings.get().interface.showLocation,
        set: (showLocation) => {
          const settings = this.settings.get();
          this.settings.set({ ...settings, interface: { ...settings.interface, showLocation } });
        },
      },
      players: () => zonePlayers, // M4.19
      announce: (i18nKey, params, panelOpen) => {
        chat.controller.notice(i18nKey, params);
        if (!panelOpen) worldHud.showNotice(i18nKey, params, LONG_NOTICE_MS);
      },
    });
    chat.controller.onStatus((status) => {
      admin.setRole(status.role);
      staffMap.setRole(status.role);
      // M4.15: the role is gone, so is the test mode (the server ends it in the same step).
      const active = own();
      if (active && !isStaffRole(status.role)) this.superStateChanged(active, SUPER_STATE_OFF);
      const { showLocation } = this.settings.get().interface; // M4.18
      const state = active?.superState ?? SUPER_STATE_OFF;
      navHud.setMapRights(mapRights(status.role, state, showLocation)); // M4.17
    });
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
        if (status.kind === 'maintenance') {
          maintenanceBanner.hide();
          maintenanceScreen.show(status.retryInMs);
        } else if (!own()?.restoring) {
          // M4.15: after a successful join `restoreWorld` takes it away with the complete picture.
          maintenanceScreen.hide();
        }
        // M4.15: the loading screen covers the HUD notice with the reason.
        if (status.kind === 'disconnected') loading.setProblem(t(status.errorKey));
        else if (status.kind === 'connected') loading.setProblem(null);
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
        travel.setZone(message.zone); // M6.2
        this.showZoneScene(navToken, message.zone, world, navHud);
      },
      onSelf: (entityId) => {
        const active = own();
        if (active) {
          active.selfId = entityId;
          // M4.6: spawn, takeover or reconnect: the server knows no steering intent of ours.
          active.steerSeq = null;
          active.lastPose = null;
          // M7 review fix: a cast that ended during a drop sent no `cast_end` we could receive;
          // a still running one comes back right after `self` (`cast`).
          active.skills.resyncOwner();
          active.npc.controller.reset(); // M6: the server has no conversation of ours any more
          active.questCast.reset(); // M6.1: nor a running channel
          active.questWorld.reset();
          active.totems.cancelIntent();
          active.fame.close();
        }
        staffMap.entered();
        this.steer.reset();
        world?.setSelf(entityId);
        // M4.15: without WebGL there is no picture to wait for.
        if (!world && active) this.worldOpened(active);
        updateNearby();
        const self = active?.players.get(entityId);
        if (active && self) this.selfChanged(active, self);
        if (active) this.viewerLevelChanged(active);
        // M4.5: the server does not keep the run intent across spawn/takeover/reconnect.
        this.syncRun(true);
        // M4.10: nor the auto-loot preference (a new entity starts with the default); the item
        // cooldown is learned again at the next use or refusal.
        active?.itemCooldown.reset();
        this.syncAutoLoot(true);
      },
      onPath: (message) => {
        // M4.15 (ADR 0048): the destination of a long walk; its next legs go on under the same seq.
        const destination = own()?.route.path(message) ?? null;
        own()?.npc.controller.path(message.seq); // M6
        if (message.extended === true) {
          world?.extendPath(message.points, message.speed, message.seq, destination);
          return;
        }
        // M4.5: a re-timed path (walk/run switch, ADR 0016) is the same route at another speed
        // under the seq of the path being walked, which may be older than the newest click
        // (e.g. `move_to {run}` re-timed the old path and was then rejected): the figure motion
        // decides whether it applies; the move marker stays where it is.
        if (message.retimed === true) {
          world?.retimePath(message.points, message.speed, message.seq);
          return;
        }
        // Answers to superseded clicks are dropped; the newest intent decides.
        if (!this.deciding.decides(message.seq, this.moveSeq)) return;
        const partial = message.partial === true;
        world?.followPath(
          message.points,
          message.speed,
          message.seq,
          partial,
          message.route ?? null,
        );
        // Long detour (ADR 0012): the character walks the first part; the player clicks again.
        if (partial && own()) worldHud.showNotice('ui.world.partial_path');
      },
      onMoveRejected: (message) => {
        if (!this.deciding.decides(message.seq, this.moveSeq)) return;
        world?.rejectMove(message.seq);
        // M4.9: refused because the character sits: the hint with the sit key (gated).
        const active = own();
        // M4.15: the walk before the refused click goes on, and so does its marker.
        active?.route.rejected(message.seq);
        const goal = active?.route.destination;
        if (goal) world?.showDestination(goal.x, goal.z);
        if (message.i18nKey === SIT_STAND_FIRST_KEY) {
          if (active) this.showStandFirst(active);
        } else {
          worldHud.showMoveRejected(message.i18nKey);
          navHud.showMapNotice(t(message.i18nKey)); // M4.15: the map covers the notices
        }
        // M4.6: a refused steering intent (dead, invalid): the keys count again once changed.
        if (message.seq === own()?.steerSeq) this.steer.suppressUntilKeysChange();
      },
      onSteerAck: (message) => {
        const active = own();
        if (active) this.steerAcked(active, message);
      },
      // M4.15: long walks and the staff test mode.
      onRouteEnded: (message) => {
        const end = own()?.route.ended(message);
        if (!end) return;
        world?.showDestination(end.x, end.z);
        worldHud.showNotice(message.i18nKey);
        navHud.showMapNotice(t(message.i18nKey));
      },
      onSuperState: (message) => {
        const active = own();
        if (active) this.superStateChanged(active, message);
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
        this.attackIntent.autoAttack(message.target);
        worldHud.combat.setAutoAttacking(message.target !== null);
        this.audio.setAutoAttacking(message.target !== null);
        if (message.target !== null) own()?.tutorial?.autoAttackStarted();
      },
      onCombatRejected: (message) => {
        const active = own();
        if (!active) return;
        // M4.9: an attack out of reach while seated (the approach would need walking).
        if (message.i18nKey === SIT_STAND_FIRST_KEY) this.showStandFirst(active);
        else worldHud.showNotice(message.i18nKey);
      },
      onDied: (message) => {
        const active = own();
        if (active) this.died(active, message);
      },
      onProgress: (message) => {
        const active = own();
        if (!active) return;
        worldHud.progress.setProgress(message);
        worldHud.combat.setLevel(message.level, message);
        if (active.level !== message.level) {
          active.level = message.level;
          this.viewerLevelChanged(active);
          // M7: locks on the bar and in the skill book (until `skills` arrives).
          worldHud.combat.setSkillContext({ level: message.level });
          this.refreshSkillBook(active);
          active.npc.refresh(); // M6: what can be worn
          active.quests.setLevel(message.level); // M6.1
        }
        characterWindow.setProgress(message); // M4.14 (after the new level is known)
      },
      onRunState: (message) => {
        const active = own();
        if (active) this.runStateChanged(active, message);
      },
      onSitState: (message) => {
        const active = own();
        if (active) this.sitStateChanged(active, message);
      },
      onSitRejected: (message) => {
        const active = own();
        if (active) this.sitRejected(active, message);
      },
      // M7: skills, cooldowns, casts, effects, hotbar.
      onSkills: (message) => {
        const active = own();
        if (active) this.skillsChanged(active, message);
      },
      onCooldowns: (message) => {
        const active = own();
        if (active) this.cooldownsChanged(active, message);
      },
      onSkillRejected: (message) => {
        const active = own();
        if (active) this.skillRejected(active, message);
      },
      onServerPerf: (message) => own()?.monitor.serverPerf(message), // M4.16
      onSkillApproach: (message) => {
        const active = own();
        if (active) this.skillApproachChanged(active, message); // M4.16
      },
      onCast: (message) => {
        const active = own();
        if (active) this.castStarted(active, message);
      },
      onCastEnd: (message) => {
        const active = own();
        if (active) this.castEnded(active, message);
      },
      onEffects: (message) => {
        const active = own();
        if (active) this.effectsChanged(active, message);
      },
      onHotbar: (message) => {
        const active = own();
        if (active) this.hotbarChanged(active, message);
      },
      onHotbarRejected: (message) => {
        const active = own();
        if (active) this.hotbarRejected(active, message);
      },
      onStats: (message) => {
        if (own()) characterWindow.setStats(message);
      },
      onXpGain: (message) => {
        const active = own();
        if (active) this.xpGained(active, message);
      },
      onLevelUp: (message) => {
        const active = own();
        if (active) this.leveledUp(active, message);
      },
      // M5: inventory and loot owner messages.
      onInventory: (message) => {
        if (own()) inventory.onInventory(message);
      },
      onInventoryDelta: (message) => {
        if (!own()) return;
        itemCooldown.onDelta(message, performance.now());
        inventory.onInventoryDelta(message);
        npcWindows.onInventoryDelta(message); // M6: after the bag is up to date
      },
      onInventoryRejected: (message) => {
        if (!own()) return;
        itemCooldown.onRejected(message, performance.now());
        inventory.onInventoryRejected(message);
      },
      onLootRejected: (message) => {
        const active = own();
        if (!active) return;
        // M4.9: a pickup out of range while seated (the approach would need walking).
        if (message.i18nKey === SIT_STAND_FIRST_KEY) this.showStandFirst(active);
        else inventory.onLootRejected(message);
      },
      // M6: people and shops.
      onNpcDialogue: (message) => {
        if (own()) npcWindows.controller.onDialogue(message);
      },
      onNpcClosed: (message) => {
        if (own()) npcWindows.controller.onClosed(message);
      },
      onNpcRejected: (message) => {
        const active = own();
        if (active) this.npcRejected(active, message);
      },
      onShopOpen: (message) => {
        if (own()) npcWindows.controller.onShopOpen(message);
      },
      onShopBuybackList: (message) => {
        if (own()) npcWindows.controller.onBuybackList(message);
      },
      onShopRejected: (message) => {
        if (own()) npcWindows.onShopRejected(message);
      },
      // M6.1: quests.
      onQuestLog: (message) => {
        if (own()) quests.onLog(message);
      },
      onQuestUpdate: (message) => {
        if (own()) quests.onUpdate(message);
      },
      onQuestCompleted: (message) => {
        if (!own()) return;
        quests.onCompleted(message);
        questWorld.onCompleted(message);
      },
      onQuestRejected: (message) => {
        const active = own();
        if (!active) return;
        if (message.reason === 'sitting') this.showStandFirst(active);
        else quests.onRejected(message);
      },
      onQuestUseState: (message) => {
        if (!own()) return;
        const object = questStore
          .openObjects()
          .find(({ objectId }) => objectId === message.objectId);
        questCast.apply(message, object?.label ?? '', performance.now());
        questWorld.onUseState(message);
      },
      // M4.18: rare hunts and ground that hurts.
      onRareSighting: (message) => {
        const active = own();
        if (active) this.rareSighted(active, message);
      },
      onHazardState: (message) => {
        const active = own();
        if (active) this.hazardChanged(active, message);
      },
      // M5.1: events lite.
      onEventState: (message) => {
        if (own()) events.state(message);
      },
      onEventProgress: (message) => {
        if (own()) events.progress(message);
      },
      onEventReward: (message) => {
        if (own()) events.reward(message);
      },
      onRoom: (room) => {
        chat.setRoom(room);
        // M4.10: `gm_who` / `gm_result` of the admin menu; auto loot is sent again after `self`.
        admin.setRoom(room);
        staffMap.setRoom(room);
        this.autoLoot.reset();
        this.clearAutoLootTimer();
        travel.setRoom(room); // M6.2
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
          active.monitor.roomChanged();
          // M4.6: a new room knows nothing of our steering (or of the run lockout).
          active.steerSeq = null;
          active.runState = null;
          active.lastPose = null;
          active.hazard.set(null); // M4.18: told again after `self` while it burns
          // M4.15: no walk and no test mode until the new room says so.
          active.route.cancel();
          this.superStateChanged(active, SUPER_STATE_OFF);
          this.restoreWorld(active, room !== null);
          // M4.8: the posture of the new room comes with its first `sit_state`.
          active.sitState = null;
          active.standPending = false;
          // M7: skills, the hotbar, cooldowns and effects come again from the new room.
          active.skills.resetRoom();
          active.casts.clear();
          active.rootRings.clear();
          active.rootRestart = 'none';
          worldHud.combat.setSkillContext({ entries: active.skills.hotbar, known: null });
          this.refreshSkillBook(active);
        }
        this.steer.reset();
        world?.setCameraFollow(null);
        // M5: the new room sends the full inventory after `self` and its own drops.
        characterWindow.close(); // M4.14
        worldHud.drag.cancel(); // M4.16
        npcWindows.controller.reset(); // M6 (a maintenance drain sends no `npc_closed`)
        quests.roomChanged(); // M6.1
        questCast.reset();
        questWorld.reset();
        totems.cancelIntent();
        fame.close();
        inventory.roomChanged();
        // M5.1: the new room sends the active events again after `self`.
        events.reset();
        // M4.5: a new room knows nothing of the run intent; the pill waits for `run_state`.
        this.runIntent.reset();
        this.clearRunTimer();
        worldHud.setRunState(null);
        worldHud.combat.setSitState(null);
        this.sitGate.reset();
        this.standFirstGate.reset();
        this.clearAttackTimer();
        // A new room (rejoin, takeover, reconnect after a restart) re-sends `auto_attack` only when
        // an attack is running, so start from "not attacking".
        worldHud.combat.setAutoAttacking(false);
        this.audio.setAutoAttacking(false);
        if (!room) return;
        unwatch = watchZoneState(room, {
          playerAdded: (player) => {
            visible.add(player.id); // „V okolí je # postav“: bots of the server too (wish of the owner)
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
          playerCount: (count) => {
            zonePlayers = count;
          },
          characterCount: (count) => worldHud.setPlayerCount(count),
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
          // M5: ground drops (the controller draws them through the world view).
          lootAdded: (loot) => inventory.lootAdded(loot),
          lootChanged: (loot) => inventory.lootChanged(loot),
          lootRemoved: (id) => inventory.lootRemoved(id),
        });
      },
      onServerNotice: (notice) => {
        maintenanceBanner.notice(notice);
        admin.notice(notice);
        const result = chatLinesForNotice(noticeChat, notice);
        noticeChat = result.state;
        for (const line of result.lines) chat.controller.notice(line.key, line.params);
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
      deathLine: undefined,
      location,
      hazard: createHazardHud({
        t,
        host: worldHud.element,
        guide: this.deps.worldGuide ?? null,
      }),
      levelUpNoticeAt: null,
      nav: navHud,
      level: null,
      monitor,
      zoneId: null,
      tutorial,
      runState: null,
      playerSpeedMps: 0,
      runFactor: 1,
      steerSeq: null,
      steerRun: false,
      lastPose: null,
      chat,
      sitState: null,
      standPending: false,
      maintenanceBanner,
      soundButton, // M4.15
      maintenanceScreen,
      inventory,
      lootToasts,
      events,
      skills,
      skillBook,
      characterWindow,
      casts: new Map(),
      rootRings: new Set(),
      rootRestart: 'none',
      lastSkillUseMs: Number.NEGATIVE_INFINITY,
      itemCooldown,
      admin,
      staffMap,
      travel, // M6.2
      loading, // M4.15
      preload: null,
      joining: false,
      entered: false,
      restoring: false,
      stopPrefetch: null,
      route: new RouteTarget(), // M4.15
      superState: SUPER_STATE_OFF,
      superBadge,
      npc: npcWindows, // M6
      quests, // M6.1
      questWorld,
      questCast,
      fame,
      totems,
    };
    worldHud.combat.setSkillSource(this.skillHudSource(this.active));
    this.refreshSkillBook(this.active);
    monitor.setOn(this.settings.get().interface.monitor); // M4.16
    void this.openWorld(navToken, this.active); // M4.15: loads first, then connects
  }

  // --- M4.15: loading screen, veil (docs/milestones/M4.15.md §5) -------------------------------

  /** Lobby: the files of the first picture are fetched while the player looks around. */
  private prefetchForEntry(zoneId: string | undefined): void {
    this.stopLobbyPrefetch?.();
    this.stopLobbyPrefetch = null;
    if (!this.deps.world || zoneId === undefined) return;
    this.stopLobbyPrefetch = prefetchWorldWhenIdle(
      qualityProfile(this.settings.get().graphics.quality),
      zoneId,
    );
  }

  /**
   * Behind the loading screen: fetches what the first picture needs and builds the scene at the
   * town, and only then connects, so the character does not stand in the world unattended.
   */
  private async openWorld(nav: number, active: ActiveWorld): Promise<void> {
    const { world } = this.deps;
    const { character, connection, skills } = active;
    this.coverWorld(active);
    if (world) {
      const quality = qualityProfile(this.settings.get().graphics.quality);
      const preload = preloadFirstEntry(quality, character.zoneId);
      active.preload = preload;
      const style = attackStyleOf(character.classId, renderCatalog()?.classes);
      preload.add(
        prefetchArt([
          `action.attack_${style}`,
          'action.sit',
          ...classSkillIds(skills.catalog, character.classId),
        ]),
        BAR_ICONS_BYTES,
      );
      void this.prepareScene(nav, character.zoneId, world);
      let limit: ReturnType<typeof setTimeout> | undefined;
      const patience = new Promise<void>((resolve) => {
        limit = setTimeout(resolve, PREJOIN_MAX_MS);
      });
      await Promise.race([preload.done(), patience]);
      clearTimeout(limit);
      if (nav !== this.nav) return;
    }
    active.joining = true;
    connection.start();
  }

  /**
   * Draws the character's zone before the connection says so (the summary names it); `welcome`
   * decides again and finds it built. A zone without a map waits for `welcome`.
   */
  private async prepareScene(nav: number, zoneId: string, world: WorldView): Promise<void> {
    try {
      const scene = await loadZoneScene(zoneId);
      const collision = scene ? await loadMapCollision(scene.id).catch(() => null) : null;
      if (nav !== this.nav || !scene) return;
      const town = zoneGuideOf(this.deps.worldGuide ?? null, zoneId).town;
      if (town) world.setHome(town.x, town.z);
      world.setZoneScene(scene, collision);
    } catch {
      // `showZoneScene` tries again after `welcome` and has the fallback.
    }
  }

  /**
   * A new connection during the visit (server restart, a longer drop): the picture stands still, with
   * the maintenance screen over it if there is one, until the own character is back in a complete
   * scene. `joined` false: the connection is gone again.
   */
  private restoreWorld(active: ActiveWorld, joined: boolean): void {
    const { world } = this.deps;
    if (!world || !active.entered) return;
    active.restoring = joined;
    if (!joined) {
      world.uncover();
      return;
    }
    const { connection } = active;
    const token = ++this.restore;
    void world.cover(RELOCATE_MAX_S).then(() => {
      if (this.active !== active || this.restore !== token || !active.restoring) return;
      active.restoring = false;
      if (connection.connected) active.maintenanceScreen.fadeOut();
    });
  }

  /** The loading screen is up until the world is complete (or took too long). */
  private coverWorld(active: ActiveWorld): void {
    active.loading.showEntry();
    void this.deps.world?.cover().then(() => {
      // A navigation or an ended connection has already taken the screen away.
      if (this.active === active && active.loading.entering) this.worldOpened(active);
    });
  }

  /** What the loading bar shows (`WorldLoading` reads it a few times a second). */
  private loadingShares(): LoadingShares {
    const active = this.active;
    if (!active) return {};
    const world = this.deps.world;
    const placed = active.connection.connected && active.selfId !== null;
    return {
      assets: active.joining ? 1 : (active.preload?.share ?? 0),
      connect: placed ? 1 : 0,
      ...(placed && world ? { scene: world.readyShare, finish: world.readyBuilt ? 0.5 : 0 } : {}),
    };
  }

  /** The first complete picture is there: the screen fades and the visit starts. */
  private worldOpened(active: ActiveWorld): void {
    active.loading.finishEntry();
    if (active.entered) return;
    active.entered = true;
    this.syncNavActive();
    active.tutorial?.start(active.character.id, active.level ?? active.character.level);
    this.showStopMovedNotice(active.hud);
    this.showKeysNotice(active);
    if (this.deps.world) {
      active.stopPrefetch = prefetchQuietly(qualityProfile(this.settings.get().graphics.quality));
    }
  }

  /**
   * The own character stands somewhere else (respawn, waystone, GM teleport): a veil covers the
   * world before that frame is drawn and stays until the place is built.
   */
  private relocated(): void {
    const active = this.active;
    const world = this.deps.world;
    if (!active || !world || this.screen !== 'world' || active.loading.entering) return;
    active.loading.showArea();
    active.nav.setVeiled(true);
    const token = ++this.veil;
    const sinceMs = performance.now();
    void world.cover(RELOCATE_MAX_S).then(() => {
      this.dropVeil(active, token, VEIL_MIN_MS - (performance.now() - sinceMs));
    });
  }

  private dropVeil(active: ActiveWorld, token: number, inMs: number): void {
    setTimeout(
      () => {
        if (this.active !== active || this.veil !== token) return;
        active.loading.hideArea();
        active.nav.setVeiled(false);
      },
      Math.max(inMs, 0),
    );
  }

  /** The last moment of an own waystone cast: the veil closes before the jump arrives. */
  private syncTravelVeil(active: ActiveWorld): void {
    const channel = active.travel.model?.channel;
    if (!channel || active.loading.veiled || active.loading.entering) return;
    const leftMs = channel.endsAt - performance.now();
    if (leftMs < 0 || leftMs > AREA_FADE_MS) return;
    active.loading.showArea(true);
    this.dropVeil(active, ++this.veil, VEIL_GUARD_MS);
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
    if (this.active && this.screen === 'world') {
      this.syncHudMenu(this.active); // M4.11
      this.syncLabelOccluders(this.active);
      this.questFrame(this.active); // M6.1
      this.syncLocation(this.active); // M4.18
      this.syncTravelVeil(this.active); // M4.15
      // M4.16: a window opened over the HUD (M, F10): letting go over it must not take anything off the bar.
      const { drag } = this.active.hud;
      if (drag.current && this.deps.hud.overlays.depth > 0) drag.cancel();
    }
  }

  /** What the maps offer: the role, the test mode and the location switch decide (M4.17, M4.18). */
  private syncMapRights(active: ActiveWorld): void {
    const { showLocation } = this.settings.get().interface;
    const { role } = active.chat.controller.status;
    active.nav.setMapRights(mapRights(role, active.superState, showLocation));
  }

  private locationAt = Number.NEGATIVE_INFINITY;

  /** M4.18: the location code of staff follows the walk, at most five times a second. */
  private syncLocation(active: ActiveWorld): void {
    const now = performance.now();
    if (now - this.locationAt < 200) return;
    this.locationAt = now;
    const shown =
      this.settings.get().interface.showLocation && isStaffRole(active.chat.controller.status.role);
    active.location.update(shown ? (this.deps.world?.selfPose() ?? null) : null);
  }

  /** `performance.now()` of the previous frame for the quests in the world. */
  private questFrameAt: number | null = null;

  /** M6.1: arrows and distances of the tracker, objects and the walk to them. */
  private questFrame(active: ActiveWorld): void {
    const now = performance.now();
    active.questWorld.update(Math.min(0.25, (now - (this.questFrameAt ?? now)) / 1000));
    this.questFrameAt = now;
    active.totems.update();
    active.quests.tick(now);
    active.hazard.update(); // M4.18
  }

  /** Last time the HUD rectangles for the label fade were read (`performance.now()` ms). */
  private occludersReadAt = Number.NEGATIVE_INFINITY;

  /**
   * M4.11 polish: world labels fade under the HUD. The HUD rectangles are read at most every
   * `LABEL_OCCLUDER_INTERVAL_MS` (layout reads, never per frame) and handed to the world view.
   */
  private syncLabelOccluders(active: ActiveWorld): void {
    const world = this.deps.world;
    if (!world) return;
    const now = performance.now();
    if (now - this.occludersReadAt < LABEL_OCCLUDER_INTERVAL_MS) return;
    this.occludersReadAt = now;
    const root = active.hud.element.closest('.hud') ?? active.hud.element;
    world.setLabelOccluders(collectHudOccluders(root));
    this.syncViewShift(active); // M4.14: the window may have moved (resize, waystone panel)
  }

  /** M4.14: an open window over the middle: the picture moves the own figure out of it. */
  private syncViewShift(active: ActiveWorld): void {
    // M6: above the dialogue stand the two who talk, not only the own figure.
    const talk = active.npc.dialogueRect();
    const pair = talk && (this.deps.world?.talkBox() ?? null);
    const shift =
      talk && pair
        ? talkShift(pair, talk.top, window.innerWidth)
        : viewShiftFor(
            active.characterWindow.rect() ?? active.fame.rect() ?? talk,
            window.innerWidth,
            window.innerHeight,
          );
    active.npc.lightPair(
      talk && pair
        ? {
            x: (pair.left + pair.right) / 2 - shift.x,
            y: (pair.top + pair.bottom) / 2 - shift.y,
          }
        : null,
    );
    // The figure stands where the notices are: they go beside it (character-window.css).
    active.characterWindow.element.classList.toggle('hud__character-slot--raised', shift.y > 0);
    // The loot toasts stand on the window's upper edge (character-window.css).
    const height = `${active.characterWindow.height}px`;
    const { style } = active.hud.element;
    if (style.getPropertyValue('--character-window-h') !== height) {
      style.setProperty('--character-window-h', height);
    }
    // The chat ends left of the window (chat.css).
    const left =
      active.characterWindow.left ??
      active.npc.windowLeft ??
      active.quests.windowLeft ??
      active.fame.windowLeft;
    if (left !== null && style.getPropertyValue('--character-window-left') !== `${left}px`) {
      style.setProperty('--character-window-left', `${left}px`);
    }
    this.deps.world?.setViewShift(
      shift,
      typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches,
    );
  }

  private pollSteer(): void {
    const active = this.active;
    const world = this.deps.world;
    const input = this.steerInput;
    if (!active || !world || !input) return;
    const nowMs = performance.now();
    const axes = input.moveAxes();
    const live = this.inWorld && !active.dead && active.selfId !== null;
    // M4.9: seated = no steering (no `steer`, no prediction); a new key burst shows the hint once.
    const seated = live && seatedForMovement(active.sitState, active.standPending);
    if (this.standFirstGate.keys(nowMs, live && hasMove(axes), seated)) {
      this.showStandFirstNow(active);
    }
    const send = this.steer.update({
      nowMs,
      axes,
      cameraYaw: world.rig.currentYaw,
      userRotating: input.cameraRotating(),
      run: this.effectiveRun(),
      enabled: live && !seated,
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
    // A new steering intent cancels the auto-attack on the server (M4.6).
    this.attackIntent.superseded();
    // Shared counter with move_to/stop/attack: answers to older clicks are dropped from now on.
    this.moveSeq = seq;
    active.route.cancel(); // M4.15
    this.otherIntent(active); // M6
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
        this.attackIntent.superseded();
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
    // M7 (§9.10): effects scale the speed in the server's order: base × (moveFactor × runFactor).
    return predictedSpeedMps(
      active.playerSpeedMps,
      active.runFactor,
      active.skills.moveFactor,
      running,
      active.superState.speedFactor, // M4.15
    );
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
        // M7 (§9.10): a root ends the intent too; held keys walk on once it is lifted.
        if (message.ended === 'immobile' && !active.dead) {
          active.rootRestart = active.skills.rooted(active.selfId, performance.now())
            ? 'rooted'
            : 'waiting';
        }
        break;
      default:
        break;
    }
  }

  /** Loads the zone's collision grid (own chunk); without it steering is sent but not predicted. */
  private loadCollision(nav: number, zone: ZoneInfo, world: WorldView | null): void {
    this.mapGrid = null;
    if (!world) return;
    loadZoneCollision(zone).then(
      (grid) => {
        if (nav !== this.nav) return;
        this.mapGrid = grid; // M6.1
        world.setCollisionGrid(grid);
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
        clickAttack: () => this.settings.get().controls.clickAttack,
        alwaysRun: () => this.settings.get().controls.alwaysRun,
        onDismissed: () => hud.showNotice('ui.tutorial.dismissed_notice'),
        // M4.14: the character window may stay open while the earlier steps are done.
        panelOpen: (panel) => panel === 'character' && this.active?.characterWindow.isOpen === true,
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

  /** M4.16: the default keys changed: one quiet notice, the details in the chat (ADR 0055). */
  private showKeysNotice(active: ActiveWorld): void {
    const settings = this.settings.get();
    const { controls } = settings;
    if (controls.keysNotice.length === 0) return;
    active.hud.showNotice('ui.keys.notice');
    for (const { i18nKey, params } of keysNoticeLines(
      controls.keysNotice,
      controls.bindings,
      this.deps.t,
    )) {
      active.chat.controller.notice(i18nKey, params);
    }
    this.settings.set({ ...settings, controls: { ...controls, keysNotice: [] } });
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

  /**
   * M4.10 (ADR 0035): tells the server the „Automaticky sbírat kořist“ setting (`set_auto_loot`);
   * `force` after `self` (the server keeps it only for the entity). Throttled below 2/s.
   */
  private syncAutoLoot(force = false): void {
    const active = this.active;
    if (!active?.connection.connected || this.screen !== 'world') return;
    const on = this.settings.get().controls.autoLoot;
    this.sendAutoLoot(this.autoLoot.update(on, performance.now(), force));
    this.scheduleAutoLoot();
  }

  private sendAutoLoot(on: boolean | null): void {
    if (on === null) return;
    if (this.active?.connection.send('set_auto_loot', { on })) this.autoLoot.markSent(on);
  }

  private scheduleAutoLoot(): void {
    if (this.autoLootTimer) return;
    const wait = this.autoLoot.nextDueInMs(performance.now());
    if (wait === null) return;
    this.autoLootTimer = setTimeout(() => {
      this.autoLootTimer = null;
      this.sendAutoLoot(this.autoLoot.due(performance.now()));
      this.scheduleAutoLoot();
    }, wait);
  }

  private clearAutoLootTimer(): void {
    if (this.autoLootTimer) clearTimeout(this.autoLootTimer);
    this.autoLootTimer = null;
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

  /**
   * M4.15 (docs/milestones/M4.15.md §6): the staff test mode changed (server state, never predicted):
   * badge, tab of „Správa hry“ and the speed of a steering intent under way.
   */
  private superStateChanged(active: ActiveWorld, message: SuperStateMessage): void {
    const before = active.superState;
    active.superState = message;
    active.superBadge.update(message);
    active.admin.setSuper(message);
    this.syncMapRights(active); // M4.17
    if (this.steer.steering && before.speedFactor !== message.speedFactor) {
      this.deps.world?.steerSpeed(this.steerSpeedMps(active, active.steerRun));
    }
  }

  // --- M7 handlers ------------------------------------------------------------------------------

  /** Slot key hints (`hotbar_N`) and the skill book key, as display texts. */
  private slotKeyContext(bindings: KeyBindings): { slotKeys: string[]; skillBookKey: string } {
    const { t } = this.deps;
    return {
      slotKeys: HOTBAR_KEY_ACTIONS.map((action) => primaryKeyText(bindings, action, t)),
      skillBookKey: primaryKeyText(bindings, 'skill_book', t),
    };
  }

  /** What the combat HUD reads every frame (cooldowns, casts, effect rows). */
  private skillHudSource(active: ActiveWorld): SkillHudSource {
    const skills = active.skills;
    const castOf = (entity: number | null, nowMs: number) => {
      const cast = entity === null ? undefined : active.casts.get(entity);
      if (!cast || cast.castMs <= 0) return null;
      const elapsed = nowMs - cast.seenAtMs;
      // The state may lag a tick behind the end: keep a full bar briefly, then hide it.
      if (elapsed > cast.castMs + CAST_BAR_GRACE_MS) return null;
      return {
        skillId: cast.skillId,
        fraction: Math.min(Math.max(elapsed / cast.castMs, 0), 1),
        remainingMs: Math.max(cast.castMs - elapsed, 0),
        interrupted: false,
      };
    };
    return {
      timers: (nowMs) => ({
        cooldowns: withItemCooldown(skills.cooldownsAt(nowMs), active.itemCooldown.at(nowMs)),
        gcd: skills.gcdAt(nowMs),
        casting: skills.castAt(nowMs)?.skillId ?? null,
        approaching: skills.approach?.skillId ?? null, // M4.16
      }),
      ownCast: (nowMs) => {
        const cast = skills.castBarAt(nowMs);
        const { approach } = skills;
        // M4.16: „jdeš na dosah“ where the cast bar will be (an interrupted cast is old news then).
        if (approach && (cast === null || cast.interrupted)) {
          const { skillId } = approach;
          return { skillId, fraction: 1, remainingMs: 0, interrupted: false, walking: true };
        }
        return cast ?? active.questCast.viewAt(nowMs); // M6.1
      },
      selfEffects: (nowMs) => effectRowModel(skills.effectsOf(active.selfId, nowMs), nowMs),
      targetEffects: (nowMs) =>
        active.targetId === active.selfId
          ? []
          : effectRowModel(skills.effectsOf(active.targetId, nowMs), nowMs),
      targetCast: (nowMs) =>
        active.targetId === active.selfId ? null : castOf(active.targetId, nowMs),
    };
  }

  /** The skill book's state (class skills, learned ones, where they sit on the bar). */
  private refreshSkillBook(active: ActiveWorld): void {
    if (!active.skillBook.shown) return;
    const { bindings } = this.settings.get().controls;
    const keyOf = (action: 'attack' | 'sit') =>
      bindings[action].some((code) => code !== null)
        ? primaryKeyText(bindings, action, this.deps.t)
        : null;
    active.skillBook.update({
      catalog: active.skills.catalog,
      classId: active.character.classId,
      attackStyle: attackStyleOf(active.character.classId, renderCatalog()?.classes),
      known: active.skills.known,
      level: this.viewerLevel(active),
      hotbar: active.skills.hotbar,
      keys: { attack: keyOf('attack'), sit: keyOf('sit') },
      items: { items: active.inventory.model.entries(), catalog: this.itemCatalog },
    });
  }

  /** The bar changed (server `hotbar` or an optimistic `hotbar_set`): HUD and book follow. */
  private hotbarShown(active: ActiveWorld): void {
    active.hud.combat.setSkillContext({ entries: active.skills.hotbar });
    this.refreshSkillBook(active);
  }

  /**
   * Shows a change of the bar at once and sends its `hotbar_set`s as fast as the server takes them
   * (M4.16, `skills/hotbar-outbox.ts`); `hotbar` confirms each, `hotbar_rejected` takes one back.
   */
  private setHotbarSlots(sets: readonly { slot: number; entry: HotbarEntry | null }[]): void {
    const active = this.screen === 'world' ? this.active : null;
    if (!active || !active.connection.connected) return;
    if (sets.length === 0) return;
    active.skills.changeHotbar(sets);
    this.flushHotbar(active);
  }

  private flushHotbar(active: ActiveWorld): void {
    if (this.hotbarTimer) clearTimeout(this.hotbarTimer);
    this.hotbarTimer = null;
    if (this.active !== active) return;
    const wait = active.skills.flushHotbar(performance.now(), (set) =>
      active.connection.send('hotbar_set', set),
    );
    this.hotbarShown(active);
    if (wait !== null) this.hotbarTimer = setTimeout(() => this.flushHotbar(active), wait);
  }

  /** A skill book row or another slot dropped onto slot `slot`. */
  private dropOnHotbar(slot: number, payload: DragPayload): void {
    const active = this.screen === 'world' ? this.active : null;
    const change = hotbarPayload(payload);
    if (!active || !change) return;
    this.setHotbarSlots(dropMessages(active.skills.hotbar, slot, change));
  }

  /** "Na lištu" in the skill book: the first empty slot, or a notice when the bar is full. */
  private addToBar(entry: HotbarEntry): void {
    const active = this.screen === 'world' ? this.active : null;
    if (!active) return;
    const slot = firstEmptySlot(active.skills.hotbar);
    if (slot === null) {
      // M4.10: a thing has its own text (drag it onto a slot instead).
      active.hud.showNotice(
        entry.type === 'skill' ? 'ui.skills.bar_full' : 'ui.hotbar_item.bar_full',
      );
      return;
    }
    this.setHotbarSlots([{ slot, entry }]);
  }

  private skillsChanged(active: ActiveWorld, message: SkillsMessage): void {
    const learned = active.skills.setKnown(message.known);
    active.hud.combat.setSkillContext({ known: active.skills.known });
    this.refreshSkillBook(active);
    // Skills unlocked by a level-up (the first list of a room is the state after spawn).
    for (const id of learned) {
      const entry = skillOf(active.skills.catalog, id);
      if (!entry) continue;
      const name = this.deps.t(entry.nameKey);
      // M6.1: a level from a finished quest: after the wreath, not under it.
      active.quests.afterMoment(() => active.hud.showNotice('ui.skills.learned', { name }));
    }
  }

  private cooldownsChanged(active: ActiveWorld, message: CooldownsMessage): void {
    active.skills.setCooldowns(message, performance.now());
  }

  private skillRejected(active: ActiveWorld, message: SkillRejectedMessage): void {
    // M4.16: seated and out of reach: the hint with the sit key.
    if (message.i18nKey === SIT_STAND_FIRST_KEY) this.showStandFirst(active);
    else active.hud.showNotice(message.i18nKey);
  }

  private castStarted(active: ActiveWorld, message: CastMessage): void {
    active.skills.startCast(message, performance.now());
    if (message.castMs > 0) {
      active.route.cancel(); // M4.15: casting stops the walk
      this.otherIntent(active); // M6: also the walk to a person or an object
    }
  }

  private castEnded(active: ActiveWorld, message: CastEndMessage): void {
    active.skills.endCast(message, performance.now());
  }

  private effectsChanged(active: ActiveWorld, message: EffectsMessage): void {
    const now = performance.now();
    const factorBefore = active.skills.moveFactor;
    active.skills.setEffects(message, now, active.selfId);
    const rooted = active.skills.rooted(message.entity, now);
    if (rooted !== active.rootRings.has(message.entity)) {
      if (rooted) active.rootRings.add(message.entity);
      else active.rootRings.delete(message.entity);
      this.deps.world?.setRooted(message.entity, rooted);
    }
    if (message.entity !== active.selfId) return;
    // §9.10: a slow changes the predicted steering speed; a lifted root restarts held keys.
    if (this.steer.steering && active.skills.moveFactor !== factorBefore) {
      this.deps.world?.steerSpeed(this.steerSpeedMps(active, active.steerRun));
    }
    if (rooted && active.rootRestart === 'waiting') active.rootRestart = 'rooted';
    else if (!rooted && active.rootRestart === 'rooted') {
      active.rootRestart = 'none';
      if (!active.dead) this.steer.resume();
    }
  }

  private hotbarChanged(active: ActiveWorld, message: HotbarMessage): void {
    active.skills.setHotbar(message.slots);
    this.hotbarShown(active);
  }

  private hotbarRejected(active: ActiveWorld, message: HotbarRejectedMessage): void {
    active.skills.hotbarRejected(message.slot);
    this.hotbarShown(active);
    active.hud.showNotice(message.i18nKey);
  }

  /** M7: casts seen in the state (own and others): cast bars of the target and glows. */
  private castsChanged(active: ActiveWorld, id: number, casting: string, castMs: number): void {
    const current = active.casts.get(id);
    if (casting === '') {
      if (current) {
        active.casts.delete(id);
        this.deps.world?.setCasting(id, null);
      }
      return;
    }
    if (current?.skillId === casting) return;
    active.casts.set(id, { skillId: casting, castMs, seenAtMs: performance.now() });
    const vfx = skillOf(active.skills.catalog, casting)?.vfx ?? 'physical';
    this.deps.world?.setCasting(id, vfx);
  }

  /** M4.8: the seated state of the own character (HUD button; M4.9: no indicator any more). */
  private sitStateChanged(active: ActiveWorld, message: SitStateMessage): void {
    active.sitState = message;
    active.standPending = false;
    active.hud.combat.setSitState(message);
    const notice = sitChangeNotice(message.reason, message.sitting);
    if (notice) active.hud.showNotice(notice);
  }

  /**
   * M4.9 (§5.3): "Nejdřív vstaň (V)." for a movement intent while seated (a blocked click or a
   * server refusal), at most once per `STAND_FIRST_HINT_GAP_MS`.
   */
  private showStandFirst(active: ActiveWorld): void {
    if (this.standFirstGate.accept(performance.now())) this.showStandFirstNow(active);
  }

  /** The hint itself, with the bound `sit` key (the server's plain text when unbound). */
  private showStandFirstNow(active: ActiveWorld): void {
    const bindings = this.settings.get().controls.bindings;
    const bound = bindings.sit.some((code) => code !== null);
    const notice = standFirstNotice(bound ? primaryKeyText(bindings, 'sit', this.deps.t) : null);
    active.hud.showNotice(notice.key, notice.params);
    active.nav.showMapNotice(this.deps.t(notice.key, notice.params)); // M4.15
  }

  /** M6: talking was refused; seated and too far = the hint with the sit key. */
  private npcRejected(active: ActiveWorld, message: NpcRejectedMessage): void {
    if (message.seq !== undefined && this.deciding.decides(message.seq, this.moveSeq)) {
      this.deps.world?.rejectMove(message.seq);
      // The server walks nowhere: the walk before the click goes on, and so does its marker.
      const goal = active.route.destination;
      if (goal) this.deps.world?.showDestination(goal.x, goal.z);
    }
    active.npc.controller.onRejected(message, message.i18nKey !== SIT_STAND_FIRST_KEY);
    if (message.i18nKey === SIT_STAND_FIRST_KEY) this.showStandFirst(active);
  }

  /** M4.8: a refused `sit` (dead, in combat, invalid): the text from the protocol table. */
  private sitRejected(active: ActiveWorld, message: SitRejectedMessage): void {
    active.hud.showNotice(message.i18nKey);
  }

  /** M4.16: „Monitor výkonu“ of this world visit (ui/perf-monitor). */
  private createMonitor(hud: WorldHud, own: () => ActiveWorld | null): PerfMonitor {
    const { t, world } = this.deps;
    const self = (active: ActiveWorld | null) =>
      active?.selfId == null ? undefined : active.players.get(active.selfId);
    const monitor = createPerfMonitor({
      t,
      view: world,
      quality: () => this.settings.get().graphics.quality,
      ping: (answer) => own()?.connection.ping(answer),
      around: () => {
        const active = own();
        const at = self(active);
        if (!active || !at) return null;
        const people = npcsOfZone(bakedNpcGuide(), active.zoneId ?? '').filter(
          (person) => Math.hypot(person.x - at.x, person.z - at.z) <= PEOPLE_NEARBY_M,
        );
        const bots = [...active.players.values()].filter((player) => player.bot).length; // M4.19
        return {
          players: nearbyCount(new Set(active.players.keys()), active.selfId) - bots,
          mobs: active.mobs.size,
          people: people.length,
          bots,
        };
      },
      staff: () => this.staff,
      place: () => {
        const active = own();
        const at = self(active);
        return {
          at: new Date().toLocaleString(document.documentElement.lang || undefined),
          version: __APP_VERSION__,
          zone: active?.zoneId ?? null,
          position: at ? { x: at.x, z: at.z } : null,
          browser: browserName(navigator.userAgent, t),
          viewport: {
            width: window.innerWidth,
            height: window.innerHeight,
            pixelRatio: window.devicePixelRatio,
          },
        };
      },
      notice: (i18nKey) => hud.showNotice(i18nKey),
    });
    hud.mountMonitor(monitor.element);
    return monitor;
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
    // M7: the server sends the new target's effects; the old target's list and ring go.
    active.skills.keepEffectsOf(active.selfId, id);
    for (const entity of [...active.rootRings]) {
      if (entity !== active.selfId && entity !== id) {
        active.rootRings.delete(entity);
        this.deps.world?.setRooted(entity, false);
      }
    }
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
      const { t } = this.deps;
      frame.setTarget({
        name: player.name,
        level: player.level,
        hpPct: player.hpPct,
        dead: player.dead,
        kind: 'player',
        con: null,
        aggressive: false,
        bot: player.bot === true, // M4.19
        // M7: target of target for players too (`PlayerState.targetId`).
        targetOf: resolveTargetOf(
          player.targetId,
          {
            selfId: active.selfId,
            playerName: (other) => active.players.get(other)?.name,
            mobNameKey: (other) => active.mobs.get(other)?.nameKey,
          },
          t,
        ),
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
    // M7: casts (target cast bar, glows) from the state.
    const snapshot = player ?? mob;
    if (snapshot) this.castsChanged(active, id, snapshot.casting, snapshot.castMs);
    // M4.5: also when the entity named as the target of the target appears or changes.
    const targetMob = active.targetId === null ? undefined : active.mobs.get(active.targetId);
    // M7: a target player's target counts too.
    const targetEntity =
      targetMob ?? (active.targetId === null ? undefined : active.players.get(active.targetId));
    if (id === active.targetId || (targetEntity && targetEntity.targetId === id)) {
      this.refreshTargetFrame(active);
    }
    if (player && id === active.selfId) this.selfChanged(active, player);
  }

  private entityRemoved(active: ActiveWorld | null, id: number): void {
    if (!active) return;
    active.players.delete(id);
    active.mobs.delete(id);
    active.casts.delete(id);
    active.rootRings.delete(id);
    // A despawned corpse or a player out of view cannot stay selected.
    if (id === active.targetId) this.setTarget(active, null);
  }

  /** The own character's state changed: show or hide the death overlay. */
  private selfChanged(active: ActiveWorld, self: PlayerSnapshot): void {
    this.audio.setSelfPosition(self.x, self.z);
    active.route.self(self); // M4.15: arrived?
    active.chat.ownDeadChanged(self.dead);
    active.travel.setDead(self.dead); // M6.2
    if (self.dead && !active.dead) {
      active.dead = true;
      active.npc.controller.reset(); // M6
      active.quests.close(); // M6.1
      active.fame.close();
      this.closeMapOnDeath(active);
      active.characterWindow.setDead(true); // M4.14
      active.hud.drag.cancel(); // M4.16
      active.hud.combat.showDeath(active.killedBy, active.deathLine);
    } else if (!self.dead && active.dead) {
      active.dead = false;
      active.characterWindow.setDead(false); // M4.14
      active.killedBy = null;
      active.hud.combat.hideDeath();
    }
  }

  /**
   * M4.15: long walks run with the map open, and the open map would cover the death overlay. Only the
   * moment of death closes it; the player may open it again.
   */
  private closeMapOnDeath(active: ActiveWorld): void {
    if (active.nav.mapOpen) this.toggleMap();
  }

  /** M4.18 (docs/milestones/M4.18.md §2.6): the own character burns on some ground, or no longer does. */
  private hazardChanged(active: ActiveWorld, message: HazardStateMessage): void {
    active.hazard.set(message.hazard);
  }

  /** M4.18 (docs/milestones/M4.18.md §4): the rare mob of a hunt appeared, moved on or is gone. */
  private rareSighted(active: ActiveWorld, message: RareSightingMessage): void {
    // Told again after every log and whenever it moves: announced once per creature.
    if (!active.quests.store.applySighting(message)) return;
    const line = {
      i18nKey: 'ui.rare_hunt.sighted',
      params: { name: this.deps.t(`${message.mobId}.name`) },
    };
    active.hud.showNotice(line.i18nKey, line.params);
    active.chat.controller.addJournal(line);
    this.audio.levelUp(); // the sound of a discovery
  }

  private died(active: ActiveWorld, message: DiedMessage): void {
    const killer = message.killerNameKey
      ? this.deps.t(message.killerNameKey)
      : (message.killerName ?? null);
    active.dead = true;
    active.npc.controller.reset(); // M6
    active.quests.close(); // M6.1
    active.fame.close();
    active.characterWindow.setDead(true); // M4.14
    active.hud.drag.cancel(); // M4.16
    active.killedBy = killer;
    // Death ends the auto-attack; a pending attack must not go out after respawn.
    this.clearAttackTimer();
    // M7: and a running cast (the server sends `cast_end died` too).
    active.skills.cast = null;
    active.skills.approach = null;
    active.rootRestart = 'none';
    active.route.cancel(); // M4.15
    this.closeMapOnDeath(active);
    active.hazard.set(null); // M4.18
    // The ground has a sentence of its own.
    active.deathLine = message.hazard && this.deps.t(`hazard.${message.hazard}.death`);
    active.hud.combat.showDeath(killer, active.deathLine);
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
    active.quests.leveledUp(message.level); // M6.1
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
    // M4.19: for a bot the quiet ring is enough, nobody has to be congratulated.
    if (player.bot) return;
    world.showFloatingText(
      player.id,
      this.deps.t('ui.progress.level_up_other', { name: player.name, level: player.level }),
      'level',
    );
  }

  private showCombatEvents(active: ActiveWorld, message: CombatEventsMessage): void {
    const { t, world } = this.deps;
    // M7: heals have no hit sound (only the existing hit / crit / miss cues are used).
    const sounding = message.events.filter((event) => event.heal !== true);
    if (sounding.length > 0) {
      this.audio.combatEvents(
        sounding.length === message.events.length ? message : { ...message, events: sounding },
        active.selfId,
        (id) => active.players.get(id) ?? active.mobs.get(id) ?? null,
      );
    }
    this.readingInterrupted(active, message);
    for (const event of message.events) {
      // M7: over-time ticks and heals are no swings; skill hits and heals burst in the skill's
      // VFX colour.
      if (event.hazard !== undefined) {
        // M4.18: the ground burns; nobody swung.
        world?.showBurn(event.dst);
        if (event.dst === active.selfId) active.hazard.burned();
      } else if (event.heal !== true && event.periodic !== true) {
        world?.showSwing(event.src, event.dst, event.miss);
      }
      if (event.skill !== undefined && !event.miss && event.periodic !== true) {
        const vfx = skillOf(active.skills.catalog, event.skill)?.vfx ?? 'physical';
        world?.showSkillImpact(event.dst, vfx);
      }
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

  /** ADR 0065: a blow on the character, also a miss, or its own on somebody closes the hall of fame like a talk. */
  private readingInterrupted(active: ActiveWorld, { events }: CombatEventsMessage): void {
    if (!active.fame.isOpen) return;
    const end = readingEnds(events, active.selfId, active.superState.health);
    if (end === null) return;
    active.fame.close();
    if (end === 'attacked') active.hud.showNotice('ui.fame.interrupted');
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
    // M6.2 review fix: the terrain needs the collision grid with the scene (the rock relief never
    // lifts walkable cells); a failed grid load draws the terrain without rock relief.
    Promise.all([loadZoneScene(zone.id), loadZoneCollision(zone).catch(() => null)]).then(
      ([scene, collision]) => {
        if (nav !== this.nav) return;
        world?.setZoneScene(scene, collision);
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
        this.dropLoading(active);
        active.hud.showEnded(end.errorKey, {
          rejoin: () => {
            if (!active.entered) this.coverWorld(active); // M4.15
            active.connection.start();
          },
          back: () => this.leaveWorld(),
        });
        return;
      case 'outdated':
        // Only a reload helps; the game menu still offers leaving and logging out.
        this.dropLoading(active);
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

  /** M4.15: the connection ended with a dialog: nothing covers it. */
  private dropLoading(active: ActiveWorld): void {
    active.loading.hide();
    this.deps.world?.uncover();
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
    await this.signOut();
    if (nav !== this.nav) return;
    if (notice) this.showAuth(notice);
    else this.showTitle();
  }

  private onSessionExpired(notice: FormError): void {
    this.accountSettings?.signedOut(); // M4.16: the local copy keeps what is not sent yet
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
    // M4.15
    active.loading.destroy();
    active.stopPrefetch?.();
    this.deps.world?.leave();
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
    active.admin.destroy();
    active.staffMap.destroy();
    this.autoLoot.reset();
    this.clearAutoLootTimer();
    active.soundButton.destroy(); // M4.15
    active.maintenanceBanner.destroy();
    active.maintenanceScreen.destroy();
    active.questWorld.dispose(); // M6.1
    this.deps.world?.totems.setRules(null);
    active.fame.destroy();
    active.npc.destroy(); // M6
    active.quests.destroy(); // M6.1
    active.hazard.destroy(); // M4.18
    this.npcWorld.reset();
    // M5: window (M4.14), toasts and drops of this visit.
    active.characterWindow.destroy();
    active.inventory.destroy();
    active.lootToasts.clear();
    active.events.destroy();
    active.travel.destroy(); // M6.2
    this.deps.world?.setLootClick(null);
    this.deps.world?.clearLoot();
    active.monitor.destroy(); // M4.16
    this.clearRunTimer();
    this.runIntent.reset();
    this.clearAttackTimer();
    this.tabCycle.reset(); // M4.16
    if (this.hotbarTimer) clearTimeout(this.hotbarTimer);
    this.hotbarTimer = null;
    this.deps.world?.clearPlayers();
    this.leaveGate.track(active.connection.stop());
    this.accountSettings?.flush(); // M4.16: after the fog was saved
  }
}

/** M4.10: the skill cooldowns plus the shared item cooldown under `ITEM_COOLDOWN_KEY`. */
function withItemCooldown(
  cooldowns: Readonly<Record<string, Timer>>,
  item: Timer | null,
): Readonly<Record<string, Timer>> {
  return item ? { ...cooldowns, [ITEM_COOLDOWN_KEY]: item } : cooldowns;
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
  // M4.19: bots first, so that every map draws real players over them.
  const players = [...active.players.values()].sort((a, b) => Number(!a.bot) - Number(!b.bot));
  for (const player of players) {
    if (player.id === active.selfId) continue;
    yield {
      ...(player.bot ? { bot: true } : {}),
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
