import { randomInt } from 'node:crypto';
import {
  type AuthContext,
  type Client,
  CloseCode,
  type Deferred,
  Room,
  ServerError,
} from '@colyseus/core';
import { StateView } from '@colyseus/schema';
import type { ContentBundle } from '@ronnage/content-schema';
import {
  type AppearanceRules,
  appearanceRulesOf,
  appearanceSlotOrder,
  resolveAppearance,
} from '@ronnage/shared';
import {
  type CombatEventMessage,
  type DiedMessage,
  encodeAppearance,
  ERROR_CODES,
  type HotbarSetMessage,
  lootKey,
  mobKey,
  parseClientMessage,
  parseJoinOptions,
  playerKey,
  type ProgressMessage,
  PROTOCOL_VERSION,
  type ProtocolError,
  type RunStateMessage,
  type ServerMessages,
  type SitChangeReason,
  type SitStateMessage,
  type StatsMessage,
  type VitalsMessage,
} from '@ronnage/protocol';
import {
  aoiStats,
  autoAttackTargetOf,
  castingOf, // M7
  cooldownsOf, // M7
  COMBAT_COMMANDS,
  type Command,
  createSimulation,
  Dead,
  type DespawnPayload,
  effectFactorsOf, // M7
  effectsOf, // M7
  type DespawnReason,
  type EntityId,
  type GameModule,
  GM_COMMANDS,
  Health,
  hpPercent,
  isBot, // M4.19
  isAlive,
  isDormant, // M4.18
  isAutoAttacked,
  isInCombat,
  isMoving,
  isSitting, // M4.8
  knownSkillsOf, // M7
  Level,
  LOCOMOTION_COMMANDS,
  Mana,
  Mob,
  mobTemplateOf,
  MOVEMENT_COMMANDS,
  type PopulatePayload,
  Position,
  prepareNavigation, // M4.15
  PRESENCE_COMMANDS,
  progressOf,
  REST_COMMANDS, // M4.8
  restStateOf, // M4.8
  runStateOf,
  type SimEvents,
  SKILLS_COMMANDS, // M7
  SKILLS_ERRORS,
  skillApproachOf, // M4.16
  type Simulation,
  SPAWN_COMMANDS,
  type SpawnPayload,
  effectiveStatSheetOf, // M7
  steerStateOf, // M4.6
  Target, // M7
  type TargetPayload,
  type TeleportPayload,
  TRAVEL_COMMANDS,
  type TravelJumpPayload,
  type TickReport,
  type RestoreCooldownsPayload, // M7 review fix
  type UseSkillPayload, // M7
  visibleTo,
} from '@ronnage/sim';
import type { AccessTokenVerifier, EmailVerificationGate } from '../auth/types';
import type { CharacterDeletionGate } from '../characters/presence-gate';
import type { CharacterSaveBarrier } from '../characters/save-barrier';
import type { HotbarRepository } from '../characters/hotbars'; // M7
import type { DiscoveryRepository, DiscoveryRow } from '../characters/discoveries'; // M6.2
import type { QuestRepository, StoredQuestLog } from '../characters/quests'; // M6.1
import type { CharacterRecord, CharacterRepository } from '../characters/types';
import type { BugReportRepository } from '../bug-reports/types'; // M4.12
import type { InventoryRepository, InventorySnapshot } from '../inventory/types';
import type { BotsDirector } from '../bots/types'; // M4.19
import type { EventRepository } from '../events/types';
import { type Logger, loggableError } from '../logger';
import type { ServerMetrics } from '../metrics';
import { restartingNotice } from '../maintenance/schedule';
import type {
  MaintenanceMonitor,
  MaintenanceRepository,
  MaintenanceWindowView,
} from '../maintenance/types';
import type { JoinModerationProfile, ModerationRepository } from '../moderation/types';
import type { TelemetryHeatRepository, TelemetrySettings } from '../telemetry/types';
import { createMemoryHotbarRepository } from '../persistence/memory-hotbars'; // M7
import { createMemoryDiscoveryRepository } from '../persistence/memory-discoveries'; // M6.2
import { createMemoryQuestRepository } from '../persistence/memory-quests'; // M6.1
import { CharacterSaver, type CharacterSnapshot, type SaveTrigger } from './character-saver';
import {
  autoAttackStartedMessage,
  autoAttackStoppedMessage,
  COMBAT_INTENT_ACTIONS,
  combatEventKind,
  combatEventOf,
  combatRejectedMessage,
  isStandFirstCombatRefusal,
} from './combat-messages';
import { toCommands } from './commands';
import {
  applyHotbarSet,
  defaultHotbar,
  type Hotbar,
  hotbarMessageOf,
  hotbarRejectedMessage,
  resolveHotbar,
} from './hotbar'; // M7
import {
  MOVEMENT_INTENT_COMMANDS,
  isStandFirstRefusal,
  moveRejectedMessage,
  extendedPathMessage, // M4.15
  pathMessage,
  PathStartTally,
  retimedPathMessage,
  routeEndedMessage, // M4.15
} from './movement-messages';
import {
  levelUpMessageOf,
  progressMessageOf,
  sameProgress,
  sameStats,
  statsMessageOf,
  xpGainMessageOf,
} from './progress-messages';
import { createKeyedSeeds } from './keyed-seeds';
import { MAX_MESSAGES_PER_SECOND, MessageRateLimiter } from './rate-limit';
import { shouldSendSitState, sitRejectedMessage, sitStateMessage } from './rest-messages'; // M4.8
import { createZoneProfiler, type ZoneProfiler } from './sim-profiler';
import {
  castEndMessageOf,
  castMessageOf,
  castProjectionOf,
  cooldownsMessageOf,
  carriedCooldownsOf,
  type CarriedCooldowns,
  cooldownSnapshotAt,
  effectsDigest,
  effectsMessageOf,
  freshSkillSent,
  knownSkillsChanged,
  periodicEventOf,
  resumedCastMessageOf,
  type SkillSent,
  skillHealEventOf,
  skillApproachMessageOf,
  skillHitEventOf,
  skillLabelOf,
  skillRejectedMessage,
  skillsMessageOf,
} from './skill-messages'; // M7
import {
  shouldSendSteerAck,
  type SteerAckSent,
  steerAckMessage,
  steerAckSentOf,
} from './steer-messages'; // M4.6
import { zoneInfoOf } from './zone-info';
import { ZoneAdmin } from './zone-admin'; // M4.10
import { ZoneBots } from './zone-bots'; // M4.19
import { ZoneStaffMap } from './zone-staff-map';
import { ZoneEvents } from './zone-events'; // M5.1
import { ZoneHazards } from './zone-hazards'; // M4.18
import { ZoneNpc } from './zone-npc'; // M6
import { QuestXpMarks } from './quest-xp-marks'; // M6.1
import { loadJoinQuests, ZoneQuests } from './zone-quests'; // M6.1
import { loadJoinDiscoveries, ZoneWorld } from './zone-world'; // M6.2
import { INVENTORY_DRAIN_TIMEOUT_MS, loadJoinInventory, ZoneInventory } from './zone-inventory';
import { ZonePerf } from './zone-perf'; // M4.16
import { ZoneSuper } from './zone-super'; // M4.15
import { ZoneMaintenance } from './zone-maintenance';
import {
  isSocialMessage,
  type SocialMember,
  type SocialState,
  socialStateOf,
  ZoneSocial,
} from './zone-social';
import { type LootState, MobState, PlayerState, ZoneState } from './zone-state';
import { LAST_FUNNEL_LEVEL } from '../telemetry/types';
import { type TelemetryPlayer, ZoneTelemetry } from './zone-telemetry';

/** FROZEN for the M1 build phase (app.ts, index.ts and test fixtures construct it). */
export interface ZoneRoomDeps {
  readonly zoneId: string;
  readonly content: ContentBundle;
  readonly modules: readonly GameModule[];
  readonly tickRateHz: number;
  readonly serverVersion: string;
  readonly logger: Logger;
  readonly metrics: ServerMetrics;
  /** Verifies the `accessToken` join option (M1). */
  readonly tokens: AccessTokenVerifier;
  /**
   * M4.1: asked in onAuth right after the token (`unverified` → 4007 `email_not_verified`,
   * `unknown_account` → 4004). Required, so a server built without it does not compile (the
   * gate must never fail open); with EMAIL_VERIFICATION_REQUIRED=false pass
   * `createEmailVerificationGate(accounts, false)`, which answers `verified` without a DB query.
   */
  readonly emailGate: EmailVerificationGate;
  /** Loads the joining character and saves its state (M1). */
  readonly characters: CharacterRepository;
  /** Config RECONNECT_WINDOW_S (0 = no reconnection; a drop is a leave). */
  readonly reconnectWindowS: number;
  /** Config AUTOSAVE_INTERVAL_S (0 = save only on leave and shutdown). */
  readonly autosaveIntervalS: number;
  /** Pauses between the tries of a leave save (default `SAVE_RETRY_DELAYS_MS`; tests shorten them). */
  readonly saveRetryDelaysMs?: readonly number[];
  /**
   * M4.2 §7.2: held per account from the despawn of a leaving character until its final save
   * settled; `GET /api/characters` waits on it (one instance shared with the HTTP API, app.ts).
   */
  readonly saveBarrier: CharacterSaveBarrier;
  /**
   * M4.11 (ADR 0042): deletion gate shared with the HTTP API (app.ts). `defineZoneRoom` attaches
   * the room as its presence source; joins of a deleting or deleted character are refused with
   * 4005. Optional so older fixtures compile (absent = no deletion races to guard).
   */
  readonly characterGate?: CharacterDeletionGate;
  /**
   * M4.7 (ADR 0023, ADR 0024): roles, bans, mutes, blocks, reports and the GM audit. Read in
   * onAuth (ban → 4008, profile), by the moderation poll and by chat/GM/social handlers.
   */
  readonly moderation: ModerationRepository;
  /**
   * M4.7: config MODERATION_POLL_INTERVAL_S (0 = no poll; CLI bans/mutes then reach live
   * connections only at their next join). Optional so pre-M4.7 room fixtures compile; default 15.
   */
  readonly moderationPollIntervalS?: number;
  /**
   * M7 (ADR 0032): stored action bars (table `character_hotbar`), loaded in onAuth and written by
   * `hotbar_set`. Optional so pre-M7 fixtures compile: `defineZoneRoom` then uses one in-memory
   * repository per room definition (bars live as long as the process; app.ts/index.ts wire pg).
   */
  readonly hotbars?: HotbarRepository;
  /** Fixed sim seed (tests); a random seed is drawn and logged otherwise. */
  readonly seed?: number;
  /**
   * P1.2 (ADR 0026, docs/milestones/P1.2.md §5.2): the process-wide maintenance window view (shared
   * with `GET /api/meta`). Optional so older room fixtures compile; absent = no announced
   * maintenance (SIGTERM still drains with a `restarting` notice).
   */
  readonly maintenance?: MaintenanceMonitor;
  /** P1.2: config MAINTENANCE_DRAIN_TIMEOUT_S (bound of the final saves of a drain); default 20. */
  readonly maintenanceDrainTimeoutS?: number;
  /**
   * M4.10 (ADR 0037, docs/milestones/M4.10.md §7.4): the P1.2 maintenance repository the admin
   * menu writes (`gm_command maintenance_announce|maintenance_cancel`, admin only). index.ts passes
   * the same Drizzle repository it gives the monitor. Optional; absent (or without `maintenance`)
   * = those commands answer `maintenance_disabled`.
   */
  readonly maintenanceRepository?: MaintenanceRepository;
  /**
   * M4.12 (ADR 0045, docs/milestones/M4.12.md §6.1): the P1 bug report repository the admin menu
   * reads and marks (`gm_command bug_reports_list|bug_report_show|bug_report_mark`). index.ts
   * passes the same Drizzle repository it gives the HTTP API and housekeeping. Optional; absent =
   * those commands answer `bug_reports_disabled`.
   */
  readonly bugReports?: BugReportRepository;
  /**
   * P1.2 (docs/milestones/P1.2.md §5.3): server telemetry settings and the heat map store.
   * Optional; absent = telemetry off for this room.
   */
  readonly telemetry?: {
    readonly settings: TelemetrySettings;
    readonly heat: TelemetryHeatRepository | null;
  };
  /**
   * M5 (ADR 0027, docs/milestones/M5.md §6.1): the InventoryService. The room loads each joining
   * character's inventory (starter kit included) and applies every mutation the sim requests
   * (`inventory.mutation_requested` → `apply` → `inventory.commit`). Required: items must never
   * move outside a DB transaction.
   */
  readonly inventory: InventoryRepository;
  /**
   * M5.1 (ADR 0033, docs/milestones/M5.1.md §6): event run history, manual XP boosts and the CLI
   * request queue. Optional so older fixtures compile; absent = runs are not recorded, the CLI cannot
   * reach the room (GM commands and the schedule still work).
   */
  readonly events?: EventRepository;
  /** M5.1: config EVENTS_POLL_INTERVAL_S (schedule + CLI requests; 0 = off). Default 5. */
  readonly eventsPollIntervalS?: number;
  /** M5.1: config EVENTS_SCHEDULE_ENABLED (automatic invasions and boost windows). Default true. */
  readonly eventsScheduleEnabled?: boolean;
  /**
   * M6.2 (ADR 0040): stored discoveries (table `character_discovery`), loaded in onAuth and
   * written on every `discovery.found`. Optional so older fixtures compile; absent = one in-memory
   * repository per room (app.ts/index.ts wire pg).
   */
  readonly discoveries?: DiscoveryRepository;
  /**
   * M6.1 (ADR 0051): stored quest logs (tables `character_quest`, `character_quest_done`). Optional so
   * older fixtures compile; absent = one in-memory repository per room definition.
   */
  readonly quests?: QuestRepository;
  /**
   * M6 (docs/milestones/M6.md §8.1): `contentHashOf` the served bundle. A join whose `contentHash`
   * differs is refused with 4001 `outdated_client` when `enforceContentHash` is set
   * (NODE_ENV=production), otherwise only logged. Absent = not compared (tests).
   */
  readonly contentHash?: string;
  readonly enforceContentHash?: boolean;
  /**
   * M4.19 (ADR 0064): the plan of the server's bots. Absent = the feature is off and no account of the
   * kind `bot` may join.
   */
  readonly bots?: BotsDirector;
}

/** Returned by `onAuth`, available as `client.auth` in onJoin. */
export interface ZoneAuth {
  readonly accountId: string;
  /** The character as loaded from the DB during onAuth. */
  readonly character: CharacterRecord;
  /** Automatic rejoin (join option `resume`): must not take over a live connection (ADR 0006 §4). */
  readonly resume: boolean;
  /** M4.7: role, mute and block list of the account, loaded in onAuth (ADR 0024). */
  readonly profile: JoinModerationProfile;
  /**
   * Epoch ms just before `profile` and `character` were read: a ban in game or a deletion committed
   * at or after it is not in them, so `onJoin` and the spawn refuse it (M4.12, M4.11).
   */
  readonly profileReadAtMs: number;
  /** M5: the character's inventory loaded in onAuth (starter kit granted), for the spawn. */
  readonly inventory: InventorySnapshot;
  /**
   * M7 (ADR 0032 §5): the character's action bar, resolved from the stored rows in onAuth (the
   * default bar when none are stored or loading failed: a bar never fails a join).
   */
  readonly hotbar: Hotbar;
  /**
   * M4.9 (M4.9.md §9): the character counts for the zone steps of the newcomer funnel
   * (`first_kill`, `level_2`, `level_5`): telemetry is on, the character is below the last funnel
   * level and it is the account's first (oldest) character. Alternative characters of an account
   * never count, so the funnel stays per account with up to 3 characters.
   */
  readonly funnelNewcomer: boolean;
  /**
   * M6.2: stored discoveries of the character; null when loading failed (never a join error: the
   * discovery scan pauses until a reload on autosave succeeds).
   */
  readonly discoveries?: readonly DiscoveryRow[] | null;
  /**
   * M6.1: stored quest log; null when loading failed (the log stays closed until a reload succeeds).
   * Used only by a spawn without a `RecentLeave`, never by a takeover (M6.1.md §7.3 rule 2).
   */
  readonly quests?: StoredQuestLog | null;
}

/** M4.7: default of `ZoneRoomDeps.moderationPollIntervalS` (config MODERATION_POLL_INTERVAL_S). */
const DEFAULT_MODERATION_POLL_INTERVAL_S = 15;
/** P1.2: default of `ZoneRoomDeps.maintenanceDrainTimeoutS` (config MAINTENANCE_DRAIN_TIMEOUT_S). */
const DEFAULT_MAINTENANCE_DRAIN_TIMEOUT_S = 20;
/** M5.1: default of `ZoneRoomDeps.eventsPollIntervalS` (config EVENTS_POLL_INTERVAL_S). */
const DEFAULT_EVENTS_POLL_INTERVAL_S = 5;

/** M6.1: the marks a snapshot of the binding's level has to carry; read them with the level. */
function questXpOf(binding: Binding): Pick<CharacterSnapshot, 'questXp'> {
  const questXp = binding.questXp.unsaved();
  return questXp.length > 0 ? { questXp } : {};
}

/**
 * Resolves after `promise` or after `ms`, whichever comes first; true when `promise` won. The
 * timer is cleared either way (it never keeps the process alive).
 */
async function settledWithin(promise: Promise<unknown>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), Math.max(0, ms));
  });
  try {
    return await Promise.race([promise.then(() => true as const), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Process-wide state of one zone definition (one per `defineZoneRoom` call): the single live room
 * instance. The zone room is a singleton (ADR 0006 §7): matchmaking exposes only `joinOrCreate`
 * (and `reconnect`), the room never auto-disposes, and a second instance refuses to be created,
 * so the room's `bindings` are the one process-wide presence of every character.
 */
export interface ZoneRegistry {
  room: ZoneRoom | null;
}

interface ZoneClientData {
  /** The player's sim entity; null until `presence.player_entered` for its character. */
  entity: EntityId | null;
  /** The character this connection plays (from `client.auth`). */
  characterId: string;
  /** A newer connection of the same character took over: leaving must not despawn or save. */
  replaced: boolean;
  /** Closed by the server (failed spawn): no reconnection, nothing left to clean up. */
  kicked: boolean;
  /** Pending `allowReconnection` while the connection dropped (ADR 0006). */
  reconnection: Deferred<ZoneClient> | Promise<ZoneClient> | null;
  /**
   * M4.7 (ADR 0024 §5): closed by moderation (GM kick 4009, ban 4008). The leave despawns at
   * once (DespawnReason `kicked`, no combat linger, no reconnection), saved like a leave.
   */
  moderated: 'kick' | 'ban' | null;
}

export type ZoneClient = Client<{
  userData: ZoneClientData;
  auth: ZoneAuth;
  messages: ServerMessages;
}>;

/** `userData` is set in onJoin (and copied on reconnection) before a client is bound. */
function dataOf(client: ZoneClient): ZoneClientData {
  if (!client.userData) throw new Error(`client ${client.sessionId} has no zone data`);
  return client.userData;
}

/** `auth` is the result of `onAuth`, set by Colyseus before onJoin. */
function authOf(client: ZoneClient): ZoneAuth {
  if (!client.auth) throw new Error(`client ${client.sessionId} is not authenticated`);
  return client.auth;
}

/** M4.19: the connection plays a bot of the server. */
function isBotClient(client: ZoneClient): boolean {
  return client.auth?.profile.kind === 'bot';
}

/** One character present (or about to be) in this room. */
interface Binding {
  /** The connection currently playing the character (changes on takeover and reconnection). */
  client: ZoneClient;
  readonly accountId: string;
  /** M4.19 (ADR 0064): a bot of the server (`account.kind`). */
  readonly bot: boolean;
  record: CharacterRecord;
  /** Null until the spawn command ran. */
  entity: EntityId | null;
  /** The queued spawn command (identity is used to match a failed spawn in the TickReport). */
  spawn: Command<SpawnPayload> | null;
  /**
   * Last `vitals` message sent to the current client (M3.md §6); null = send on the next step
   * (after spawn, takeover and reconnection).
   */
  vitalsSent: VitalsMessage | null;
  /** Last `progress` / `stats` sent to the current client (M4.md §6); null = send on the next step. */
  progressSent: ProgressMessage | null;
  statsSent: StatsMessage | null;
  /**
   * Last `run_state` sent to the current client (M4.5.md §3.2); null = send on the next step
   * (after spawn, takeover and reconnection).
   */
  runSent: RunStateMessage | null;
  /**
   * M4.6 (M4.6.md §8.2): last `steer_ack` sent to the current client; null = nothing yet (after
   * spawn, takeover and reconnection).
   */
  steerSent: SteerAckSent | null;
  /**
   * M4.8 (M4.8.md §8.2): last `sit_state` sent to the current client; null = send on the next step
   * (after spawn, takeover and reconnection, without `reason`).
   */
  sitSent: SitStateMessage | null;
  /**
   * M7 (M7.md §8.2): what the current client was last told about known skills, cooldowns and
   * effects (fresh = send on the next step: after spawn, takeover and reconnection).
   */
  skillSent: SkillSent;
  /** M7 (ADR 0032): the character's action bar (changed only after a successful `hotbar_set` save). */
  hotbar: Hotbar;
  /** M7: send `hotbar` after the next step (spawn, takeover, reconnection). */
  hotbarDirty: boolean;
  /**
   * Combat logout (ADR 0009): sim `nowMs` at which the client left while the character was in
   * combat. The entity stays in the world (attackable, nobody controls it) until it is out of
   * combat or dead, at most `balance.combat.logout_linger_max_s`; then it despawns. Null = played
   * by `client` (or reconnecting).
   */
  lingerSinceMs: number | null;
  /** M4.7: role, mute and blocks of the account (from `client.auth.profile`, kept by ZoneSocial). */
  social: SocialState;
  /** M5: inventory loaded in onAuth, carried into the spawn payload (null once spawned). */
  inventory: InventorySnapshot | null;
  /** M4.9: counts for the zone steps of the newcomer funnel (`ZoneAuth.funnelNewcomer`). */
  readonly funnelNewcomer: boolean;
  /**
   * M6.1 (ADR 0051): completions whose XP is inside this character's level (rule 1 of M6.1.md §7.3):
   * a new set with a level from the DB, the set of the `RecentLeave` with a level from there.
   */
  questXp: QuestXpMarks;
  /** M6.1: level and XP of the spawn came from a `RecentLeave`: read the quest rows again. */
  returning: boolean;
}

/**
 * How long the position of a character that left stays in memory after its leave save finished
 * (M2.md §6.5). Covers a rejoin whose onAuth read the DB record before that save completed.
 */
const RECENT_LEAVE_TTL_MS = 30_000;

/** Where a character left the world, kept briefly to spawn a quick rejoin there (M2.md §6.5). */
interface RecentLeave {
  readonly x: number;
  readonly z: number;
  readonly heading: number;
  /** HP/MP the character left with (M3: a rejoin spawns with them; hp 0 = dead -> town). */
  readonly hp: number;
  readonly mp: number;
  /** M4: level, XP inside the level and SP the character left with. */
  readonly level: number;
  readonly xp: number;
  readonly sp: number;
  /** M6.1: the marks that belong to these numbers (the same object goes to the next spawn). */
  readonly questXp: QuestXpMarks;
  /** Record version after the leave save; null while the save is still running. */
  version: number | null;
  /** `Date.now()` when the leave save finished; null while it is still running. */
  settledAtMs: number | null;
}

/**
 * Sim values last copied into a PlayerState / MobState (quantised Schema fields never read back
 * exactly, so changes are detected against these).
 */
interface Projected {
  x: number;
  z: number;
  heading: number;
  moving: boolean;
  hpPct: number;
  dead: boolean;
}

/** Player projection: also the level (M4.md §3) and the seated state (M4.8, `isSitting`). */
interface ProjectedPlayer extends Projected {
  level: number;
  sitting: boolean;
  /** M7: running cast (`castingOf`) and selected target (`combat.Target`, 0 = none). */
  casting: string;
  castMs: number;
  targetId: number;
}

/** Mob projection: also the auto-attack target (M4.5.md §3.3, `MobState.targetId`, 0 = none). */
interface ProjectedMob extends Projected {
  targetId: number;
  /** M7: running cast. */
  casting: string;
  castMs: number;
  /**
   * M4.18: what a sleeping mob (`isDormant`) looked like when it was projected last. While it sleeps on with the same
   * components nothing about it can have changed, and most of the 1 200 mobs of the zone sleep.
   */
  asleep?: { position: Position | undefined; health: Health | undefined };
}

/** Common projected fields of `PlayerState` and `MobState`. */
type ProjectedState = Projected;

type AoiKind = 'entered' | 'left';

type ZoneJoinResult =
  | 'ok'
  | 'outdated'
  | 'invalid'
  | 'unauthorized'
  | 'email_not_verified'
  | 'banned'
  | 'maintenance'
  | 'character_not_found'
  | 'duplicate'
  | 'bot_refused' // M4.19
  | 'error';

/**
 * Join authentication (matchmaking phase, before a seat is reserved): join options (M6: with the
 * content hash -> 4001) ->
 * maintenance (P1.2: zone closed -> 4010) -> access token -> moderation profile (M4.7: ban -> 4008) -> e-mail verification (M4.1) ->
 * character ownership -> resume check. Rejections are `ServerError(code, i18nKey)` with the
 * protocol codes 4001/4002/4004/4005/4006/4007/4008/4500 (docs/milestones/M1.md §6.1, M4.1.md
 * §5.3, M4.7.md §3.3).
 */
export async function authenticateZoneJoin(
  deps: ZoneRoomDeps,
  options: unknown,
  registry?: ZoneRegistry,
): Promise<ZoneAuth> {
  const { metrics } = deps;
  const reject = (result: ZoneJoinResult, error: ProtocolError) => {
    metrics.zoneJoins.inc({ result });
    return new ServerError(error.code, error.i18nKey);
  };

  const parsed = parseJoinOptions(options);
  if (!parsed.ok) {
    const outdated = parsed.error.code === ERROR_CODES.outdated_client.code;
    throw reject(outdated ? 'outdated' : 'invalid', parsed.error);
  }
  // M6 (M6.md §8.1): map, collision grid, items and NPC guide are baked into the client, so one
  // built from other content is as outdated as an old protocol (also an automatic rejoin).
  const { contentHash } = parsed.data;
  if (deps.contentHash !== undefined && contentHash !== undefined) {
    if (contentHash !== deps.contentHash) {
      const hashes = { client: contentHash, server: deps.contentHash };
      if (deps.enforceContentHash) {
        metrics.joinRejectedContent.inc();
        deps.logger.info(hashes, 'zone join refused: the client has other content');
        throw reject('outdated', ERROR_CODES.outdated_client);
      }
      deps.logger.warn(hashes, 'zone join: the client has other content (not enforced)');
    }
  }
  // P1.2 (ADR 0026 §4): from `shutdownAt` until the window ends the zone is closed. Checked after
  // the options, so an outdated client still learns that it must reload (4001) first.
  if (deps.maintenance?.isClosed(Date.now()) || registry?.room?.maintenanceClosed()) {
    throw reject('maintenance', ERROR_CODES.maintenance);
  }
  const { accessToken, characterId } = parsed.data;
  const resume = parsed.data.resume === true;

  let claims;
  try {
    claims = await deps.tokens.verify(accessToken);
  } catch (err) {
    deps.logger.error({ err }, 'zone join: token verification failed');
    throw reject('error', ERROR_CODES.server_error);
  }
  if (!claims) throw reject('unauthorized', ERROR_CODES.unauthorized);

  // M4.7 (ADR 0024 §4): a banned account may not play, even with a still valid access token.
  // The profile (role, mute, blocks) also seeds the connection's chat state.
  const profileReadAtMs = Date.now();
  let profile: JoinModerationProfile | null;
  try {
    profile = await deps.moderation.joinProfile(claims.accountId, new Date());
  } catch (err) {
    deps.logger.error(
      { err: loggableError(err), accountId: claims.accountId },
      'zone join: loading the moderation profile failed',
    );
    throw reject('error', ERROR_CODES.server_error);
  }
  if (!profile) throw reject('unauthorized', ERROR_CODES.unauthorized);
  if (profile.bannedUntil !== null) throw reject('banned', ERROR_CODES.banned);
  // M4.19 (ADR 0064): the account of a bot joins only with a token issued for a bot, and such a token
  // opens nothing else. The number of bots is the server's own decision, at every join.
  const bot = profile.kind === 'bot';
  if (bot !== (claims.bot === true)) throw reject('unauthorized', ERROR_CODES.unauthorized);
  if (bot) {
    // Before the first join there is no room (and no other bot); onJoin asks again.
    const admitted = registry?.room
      ? registry.room.admitsBot(characterId)
      : deps.bots?.admits(characterId, 0) === true;
    if (!admitted) throw reject('bot_refused', ERROR_CODES.kicked);
  }

  // M4.1 (ADR 0011): an unverified account may not play. Read from the DB on every join, so a
  // confirmation takes effect without a new access token.
  let emailStatus;
  try {
    emailStatus = await deps.emailGate.status(claims.accountId);
  } catch (err) {
    deps.logger.error(
      { err, accountId: claims.accountId },
      'zone join: e-mail verification check failed',
    );
    throw reject('error', ERROR_CODES.server_error);
  }
  if (emailStatus === 'unknown_account') throw reject('unauthorized', ERROR_CODES.unauthorized);
  if (emailStatus === 'unverified') {
    throw reject('email_not_verified', ERROR_CODES.email_not_verified);
  }

  let character: CharacterRecord | null;
  try {
    character = await deps.characters.findOwned(claims.accountId, characterId);
  } catch (err) {
    deps.logger.error(
      { err, accountId: claims.accountId, characterId },
      'zone join: loading the character failed',
    );
    throw reject('error', ERROR_CODES.server_error);
  }
  if (!character || character.accountId !== claims.accountId) {
    throw reject('character_not_found', ERROR_CODES.character_not_found);
  }
  // M4.17 (guard rail): a character standing in another existing zone never spawns here, the next save
  // would overwrite its position. (A zone the content no longer has: spawn point, as before.)
  if (character.zoneId !== deps.zoneId && Object.hasOwn(deps.content.zones, character.zoneId)) {
    deps.logger.error(
      { characterId: character.id, stored: character.zoneId, zone: deps.zoneId },
      'zone join: the character stands in another zone',
    );
    throw reject('error', ERROR_CODES.server_error);
  }
  // M4.11 (ADR 0042): a deletion of this character is committing or committed in this process.
  if (deps.characterGate?.isDeletedSince(character.id, profileReadAtMs)) {
    throw reject('character_not_found', ERROR_CODES.character_not_found);
  }
  // An automatic rejoin of a superseded tab/device must not steal the character back from the
  // connection that replaced it (checked again in onJoin, the join may race another one).
  if (resume && registry?.room?.isPlayedLive(character.id)) {
    throw reject('duplicate', ERROR_CODES.kicked_duplicate_login);
  }

  // M5 (M5.md §6.3 item 1): transactions of a previous session settle first, then the inventory
  // (starter kit granted once) is loaded for the spawn.
  let inventory: InventorySnapshot | null;
  try {
    await registry?.room?.inventoryIdle(character.id);
    inventory = await loadJoinInventory(deps.inventory, deps.content, character);
  } catch (err) {
    deps.logger.error(
      { err: loggableError(err), characterId: character.id },
      'zone join: loading the inventory failed',
    );
    throw reject('error', ERROR_CODES.server_error);
  }
  if (!inventory) throw reject('character_not_found', ERROR_CODES.character_not_found);

  // M7 (ADR 0032 §5): the action bar never fails a join (default bar on any error).
  const hotbar = await loadHotbar(deps, character, registry);
  const funnelNewcomer = !bot && (await loadFunnelNewcomer(deps, character)); // M4.19
  // M6.2 (ADR 0040): discoveries never fail a join either (none on any error).
  const discoveries = await loadJoinDiscoveries(
    deps.discoveries,
    character,
    deps.zoneId,
    deps.logger,
  );
  // M6.1 (ADR 0051): the quest log neither (closed on any error). A save between the character record
  // and these rows comes from an entity that is still here or has just left: a takeover keeps its log
  // and a spawn with a `RecentLeave` reads the rows again, so the two never disagree.
  const quests = await loadJoinQuests(deps, character.id);
  metrics.zoneJoins.inc({ result: 'ok' });
  return {
    accountId: claims.accountId,
    character,
    resume,
    profile,
    profileReadAtMs,
    inventory,
    hotbar,
    funnelNewcomer,
    discoveries, // M6.2
    quests, // M6.1
  };
}

/**
 * M4.9 (M4.9.md §9): whether the joining character counts for the zone steps of the newcomer
 * funnel (see `ZoneAuth.funnelNewcomer`). Only queried with telemetry on and below the last funnel
 * level; any failure means "not a newcomer" and a log line, never a join error.
 */
async function loadFunnelNewcomer(
  deps: ZoneRoomDeps,
  character: CharacterRecord,
): Promise<boolean> {
  if (!deps.telemetry?.settings.enabled || character.level >= LAST_FUNNEL_LEVEL) return false;
  try {
    // M4.11 (ADR 0042): the account's oldest character ever, deleted ones included.
    return (await deps.characters.firstCharacterIdOfAccount(character.accountId)) === character.id;
  } catch (err) {
    deps.logger.warn(
      { err: loggableError(err), characterId: character.id },
      'zone join: newcomer funnel check failed, not counted',
    );
    return false;
  }
}

/**
 * M7 (ADR 0032 §5): the joining character's bar. Waits for a `hotbar_set` save of the character
 * that is still running in the room (a quick rejoin must not read the bar before it), then loads
 * and resolves the stored rows. Any failure gives the default bar and a log line, never a join error.
 */
async function loadHotbar(
  deps: ZoneRoomDeps,
  character: CharacterRecord,
  registry?: ZoneRegistry,
): Promise<Hotbar> {
  const { content } = deps;
  if (!deps.hotbars) return defaultHotbar(character.classId, content);
  try {
    await registry?.room?.hotbarSettled(character.id);
    const rows = await deps.hotbars.load(character.id);
    return resolveHotbar(rows, character.classId, content);
  } catch (err) {
    deps.logger.error(
      { err: loggableError(err), characterId: character.id },
      'zone join: loading the hotbar failed, using the default bar',
    );
    return defaultHotbar(character.classId, content);
  }
}

/**
 * Thin adapter between Colyseus and the sim (PRD §6, ADR 0006): authenticates joins, spawns and
 * despawns characters through `presence` commands, validates client messages with
 * @ronnage/protocol, steps the sim at a fixed rate, projects sim state into the Schema state,
 * mirrors the sim's AOI into per-client StateViews, relays movement outcomes (`path`,
 * `move_rejected`) to their owners and persists characters on sim events (M2.md §6). M3 (M3.md §6):
 * populates the zone's mobs, projects them into `state.mobs` (same AOI views), relays combat
 * outcomes (`combat_events`, `vitals`, `auto_attack`, `died`, `combat_rejected`) and saves HP/MP
 * from the sim. M4 (M4.md §6): spawns with the saved level/XP/SP, relays `xp_gain` / `level_up`,
 * sends `progress` / `stats` on change, projects `PlayerState.level` and saves level/XP/SP. M4.2
 * (M4.2.md §7): relays `path.partial` and the `detour` reason, and holds the account in the
 * CharacterSaveBarrier from a leave despawn until its save settled. M4.7 (M4.7.md §6.3): rejects
 * banned joins (4008) and hands chat, GM commands, blocks and reports to `ZoneSocial`
 * (zone-social.ts), which also runs the moderation poll. No game rules live here.
 */
export abstract class ZoneRoom extends Room<{ state: ZoneState; client: ZoneClient }> {
  protected abstract readonly deps: ZoneRoomDeps;
  protected abstract readonly registry: ZoneRegistry;
  override maxMessagesPerSecond = MAX_MESSAGES_PER_SECOND;
  /** The zone is a persistent world: it keeps running without players (ADR 0006 §7). */
  override autoDispose = false;

  private sim!: Simulation;
  private log!: Logger;
  private saver!: CharacterSaver;
  /** M4.3: appearance rules and wire slot order from content (built once in onCreate). */
  private appearanceRules!: AppearanceRules;
  private appearanceOrder!: readonly string[];
  private readonly rateLimiters = new WeakMap<ZoneClient, MessageRateLimiter>();
  /** Characters present or spawning, by character id (one binding per character). */
  private readonly bindings = new Map<string, Binding>();
  /** Bindings whose spawn command is queued, FIFO per character id. */
  private readonly awaitingSpawn = new Map<string, Binding[]>();
  /** Spawned bindings by entity (also those already leaving, until `player_left`). */
  private readonly byEntity = new Map<EntityId, Binding>();
  /** Last projected sim values per player entity (M2.md §6.4), from `player_entered` to `player_left`. */
  private readonly projected = new Map<EntityId, ProjectedPlayer>();
  /** Last projected sim values per mob entity (M3.md §6), from `mob_spawned` to `mob_removed`. */
  private readonly projectedMobs = new Map<EntityId, ProjectedMob>();
  /** M4.8: reason of the last `rest.sit_changed` per entity in the current tick (cleared after `sendSitState`). */
  private readonly sitReasons = new Map<EntityId, SitChangeReason>();
  /** M4.19: entities of bots, from `player_entered` to `player_left` (not in `state.playerCount`). */
  private readonly botEntities = new Set<EntityId>();
  /** Swings resolved during the current step, sent AOI-filtered after it (`combat_events`). */
  private combatEvents: CombatEventMessage[] = [];
  /** Despawn commands queued per character whose `player_left` has not happened yet. */
  private readonly pendingDespawns = new Map<string, number>();
  /**
   * Save-barrier releases of the queued despawns, FIFO per character (M4.2 §7.2): released when
   * the leave save settled, or when the despawn failed.
   */
  private readonly leaveHolds = new Map<string, Array<() => void>>();
  /** Partial and (M4.15) route starts of the current step (metric `partial` / `route` vs `ok`). */
  private readonly pathStarts = new PathStartTally();
  /**
   * Bindings of characters that joined again while their previous entity was still leaving: the
   * spawn command is enqueued once the leave ran, from the position it left at (M2.md §6.5).
   */
  private readonly spawnAfterLeave = new Map<string, Binding>();
  /** Last leave position per character (in-memory truth while the DB may still be stale). */
  private readonly recentLeaves = new Map<string, RecentLeave>();
  /** Set in onBeforeShutdown: leaving players are saved with trigger `shutdown`, no reconnection. */
  private shuttingDown = false;
  /** M4.7: chat, GM commands, blocks, reports and the moderation poll (zone-social.ts). */
  private social!: ZoneSocial;
  /** P1.2: announced maintenance (notices, join refusal, drain at `shutdownAt`). */
  private maintenance!: ZoneMaintenance;
  /** P1.2: server telemetry (null when off). */
  private telemetry: ZoneTelemetry | null = null;
  /** P1.2: a maintenance drain is running (no reconnection, no linger, joins closed at once). */
  private draining = false;
  /** P1.2: resolved at the end of the next `step()` (the drain waits for its despawns to run). */
  private stepWaiters: Array<() => void> = [];
  /** M5: loot, inventory and equipment adapter (zone-inventory.ts). */
  private inventory!: ZoneInventory;
  /** M5.1: invasions and XP boost adapter (zone-events.ts). */
  private events!: ZoneEvents;
  /** M6.2: discoveries and waystone travel adapter (zone-world.ts). */
  private world!: ZoneWorld;
  /** M6: dialogue and shop adapter (zone-npc.ts). */
  private npc!: ZoneNpc;
  /** M4.18: ground that hurts. */
  private hazards!: ZoneHazards;
  /** M6.1: quest log adapter (zone-quests.ts). */
  private quests!: ZoneQuests;
  /** M4.15: staff test mode adapter (zone-super.ts). */
  private superMode!: ZoneSuper;
  /** M4.16: step times for the staff's performance monitor. */
  private perf!: ZonePerf;
  /** M4.19: bots of the server (zone-bots.ts). */
  private bots!: ZoneBots;
  /** Players on the atlas of staff (zone-staff-map.ts). */
  private staffMap!: ZoneStaffMap;
  /** M4.15: timing hook of the sim; also the search time per tick. */
  private profiler!: ZoneProfiler;
  /**
   * M7 (ADR 0032): the running `hotbar_set` chain per character id (validate, save, answer one
   * after another, so two quick drags never overwrite each other); removed when it settled.
   */
  private readonly hotbarChains = new Map<string, Promise<void>>();
  /**
   * M7 review fix (security-1, ADR 0031 §11): running cooldowns of characters that left, in sim
   * time (`readyAtMs` = `clock.nowMs` based), re-applied by `skills.restore_cooldowns` after their
   * next spawn in this room process (the zone is a singleton), so a relog never resets them.
   * Entries whose every timer ran out are pruned on each leave and spawn.
   */
  private readonly carriedCooldowns = new Map<string, CarriedCooldowns>();
  /** M7: used only when `deps.hotbars` is missing (a room not built by `defineZoneRoom`). */
  private readonly fallbackHotbars = createMemoryHotbarRepository();

  override onCreate(): void {
    if (this.registry.room && this.registry.room !== this) {
      throw new ServerError(ERROR_CODES.server_error.code, 'zone room already exists');
    }
    this.registry.room = this;
    const { zoneId, content, modules, tickRateHz, logger, characters, metrics } = this.deps;
    const seed = this.deps.seed ?? randomInt(2 ** 31);
    const tickMs = 1000 / tickRateHz;

    this.log = logger.child({ room: this.roomId, zone: zoneId });
    this.saver = new CharacterSaver(characters, metrics, this.log, this.deps.saveRetryDelaysMs);
    this.appearanceRules = appearanceRulesOf(content);
    this.appearanceOrder = appearanceSlotOrder(this.appearanceRules);
    this.profiler = createZoneProfiler(metrics, zoneId);
    // M4.15 (ADR 0048): walkable regions and the coarse route graph now, not on the first click.
    prepareNavigation(content, zoneId);
    this.sim = createSimulation({
      modules,
      content,
      seed,
      tickMs,
      profiler: this.profiler,
      // Drop rolls from a secret per-room key (the seed above is logged and only 31 bits).
      keyedSeeds: createKeyedSeeds(),
    });
    this.state = new ZoneState({ zoneId, tick: 0, playerCount: 0, characterCount: 0 });
    const pollS = this.deps.moderationPollIntervalS ?? DEFAULT_MODERATION_POLL_INTERVAL_S;
    this.inventory = new ZoneInventory(
      {
        zoneId,
        content,
        repository: this.deps.inventory,
        metrics,
        log: this.log,
        sim: this.sim,
        state: this.state,
      },
      {
        ownerOf: (entity) => this.currentBindingOf(entity),
        isBotCharacter: (characterId) => this.bots.isBotCharacter(characterId), // M4.19
      },
    );
    // M5.1 (docs/milestones/M5.1.md §7.1-§7.2): invasions and the XP boost.
    this.events = new ZoneEvents(
      {
        zoneId,
        content,
        sim: this.sim,
        state: this.state,
        metrics,
        log: this.log,
        repository: this.deps.events ?? null,
        pollIntervalS: this.deps.eventsPollIntervalS ?? DEFAULT_EVENTS_POLL_INTERVAL_S,
        scheduleEnabled: this.deps.eventsScheduleEnabled ?? true,
        now: Date.now,
      },
      {
        broadcast: (type, message) => this.broadcast(type, message),
        sendToEntity: (entity, type, message) => {
          const binding = this.currentBindingOf(entity);
          // A dropped client waiting for its reconnection would lose the message (Colyseus
          // drops sends to a leaving client): false, so the adapter keeps it for the next `self`.
          if (binding === undefined || binding.client.userData?.reconnection) return false;
          binding.client.send(type, message);
          return true;
        },
        liveBindings: () => this.eventBindings(),
        enqueue: (command) => this.sim.enqueue(command),
        setInterval: (callback, ms) => this.clock.setInterval(callback, ms),
        isClosed: () => this.shuttingDown || this.maintenanceClosed(),
      },
    );
    // M4.15 (docs/milestones/M4.15.md §6.1): staff test mode.
    this.superMode = new ZoneSuper(
      {
        content,
        sim: this.sim,
        repository: this.deps.moderation,
        metrics,
        log: this.log,
        now: Date.now,
      },
      {
        isLive: (member) => this.isSocialLive(member),
        sendToEntity: (entity, type, message) =>
          this.currentBindingOf(entity)?.client.send(type, message),
        superUsed: (entity) => this.telemetry?.superUsed(entity),
      },
    );
    this.superMode.subscribe();
    // M4.16: the server part of the staff's performance monitor.
    this.perf = new ZonePerf(
      tickMs,
      {
        members: () => this.socialMembers(),
        players: () => this.state.playerCount,
        bots: () => this.bots.online, // M4.19
      },
      performance.now(),
    );
    // M4.19 (docs/milestones/M4.19.md §4): bots of the server.
    this.bots = new ZoneBots(
      {
        zoneId,
        content,
        director: this.deps.bots ?? null,
        metrics,
        log: this.log,
        now: Date.now,
      },
      {
        members: () => this.socialMembers(),
        isLive: (member) => this.isSocialLive(member),
        players: () => this.state.playerCount,
        positionOf: (entity) => this.sim.world.get(entity, Position),
        levelOf: (entity) => this.levelOf(entity, 1),
        place: (entity, x, z) => this.enqueuePlacement(entity, x, z),
        dismiss: (characterId) => this.dismissBot(characterId),
        isClosed: () => this.shuttingDown || this.maintenanceClosed(),
      },
    );
    this.staffMap = new ZoneStaffMap(
      zoneId,
      {
        characters: () => this.state.players.values(),
        isConnected: (member) =>
          this.isSocialLive(member) &&
          !this.bindings.get(member.record.id)?.client.userData?.reconnection,
      },
      () => performance.now(),
    );
    // M4.10 (docs/milestones/M4.10.md §7.4): the admin menu's `who` and maintenance commands.
    const admin = new ZoneAdmin(
      {
        zoneId,
        content,
        repository: this.deps.maintenanceRepository ?? null,
        monitor: this.deps.maintenance ?? null,
        reports: this.deps.bugReports ?? null, // M4.12
        log: this.log,
        now: Date.now,
      },
      {
        members: () => this.socialMembers(),
        levelOf: (entity) => this.levelOf(entity, 1),
        isDead: (entity) => this.sim.world.has(entity, Dead),
        positionOf: (entity) => this.sim.world.get(entity, Position),
      },
    );
    this.social = new ZoneSocial(
      {
        zoneId,
        rules: content.moderation,
        repository: this.deps.moderation,
        metrics,
        log: this.log,
        now: Date.now,
        moderationPollEnabled: pollS > 0,
      },
      {
        members: () => this.socialMembers(),
        isLive: (member) => this.isSocialLive(member),
        positionOf: (entity) => this.sim.world.get(entity, Position),
        visibleTo: (entity) => visibleTo(this.sim.world, entity),
        enqueueTeleport: (member, x, z) => this.enqueueTeleport(member, x, z),
        kick: (member, error, reason) => this.kickMember(member, error, reason),
        isGrantable: (itemId) => this.inventory.isGrantable(itemId),
        grant: (member, itemId, qty, sourceRef) =>
          this.inventory.grant(member.entity ?? 0, itemId, qty, sourceRef),
        events: this.events, // M5.1
        admin, // M4.10
        superMode: this.superMode, // M4.15
        bots: this.bots, // M4.19
        staffMap: this.staffMap,
        // M4.17: staff travel; this room runs one zone.
        travel: {
          stoneNameKey: (id, waystone) =>
            (id === zoneId ? content.zones[zoneId]?.waystones : undefined)?.find(
              (stone) => stone.id === waystone,
            )?.name_key ?? null,
          isDead: (entity) => this.sim.world.has(entity, Dead),
          enqueueJump: (member, waystone) => this.enqueueJump(member, waystone),
        },
      },
    );
    // P1.2 (docs/milestones/P1.2.md §5.2-§5.3): announced maintenance and server telemetry.
    this.maintenance = new ZoneMaintenance(
      { monitor: this.deps.maintenance ?? null, metrics, log: this.log },
      {
        broadcast: (notice) => this.broadcast('server_notice', notice),
        drain: (window) => this.drainForMaintenance(window),
      },
    );
    const telemetry = this.deps.telemetry;
    if (telemetry?.settings.enabled) {
      this.telemetry = new ZoneTelemetry(
        {
          zoneId,
          content,
          metrics,
          log: this.log,
          settings: telemetry.settings,
          heat: telemetry.heat,
        },
        {
          livePlayers: () => this.livePlayers(),
          isMob: (entity) => this.sim.world.has(entity, Mob),
          isFunnelNewcomer: (characterId) =>
            this.bindings.get(characterId)?.funnelNewcomer ?? false,
          isSuperMode: (entity) => this.superMode.isActive(entity), // M4.15
        },
      );
    }

    this.sim.bus.on('presence.player_entered', (event) =>
      this.guard('presence.player_entered', () => {
        this.onPlayerEntered(event);
        // M4.19: a bot is no session, newcomer, death or level-up of a player.
        if (!isBot(this.sim.world, event.entity)) {
          this.telemetry?.playerEntered(event, Date.now());
        }
      }),
    );
    this.sim.bus.on('presence.player_left', (event) =>
      this.guard('presence.player_left', () => {
        this.onPlayerLeft(event);
        this.telemetry?.playerLeft(event, Date.now());
        this.superMode.playerLeft(event.entity); // M4.15
        this.bots.left(event.entity); // M4.19
      }),
    );
    this.sim.bus.on('aoi.entered', (event) =>
      this.guard('aoi.entered', () => this.onAoi('entered', event)),
    );
    this.sim.bus.on('aoi.left', (event) => this.guard('aoi.left', () => this.onAoi('left', event)));
    this.sim.bus.on('movement.started', (event) =>
      this.guard('movement.started', () => this.onMovementStarted(event)),
    );
    this.sim.bus.on('movement.retimed', (event) =>
      this.guard('movement.retimed', () => this.onMovementRetimed(event)),
    );
    // M4.15 (ADR 0048): the next leg of a long walk, and a walk the server gave up.
    this.sim.bus.on('movement.extended', (event) =>
      this.guard('movement.extended', () => this.onMovementExtended(event)),
    );
    this.sim.bus.on('movement.route_ended', (event) =>
      this.guard('movement.route_ended', () => {
        metrics.comfort.routesEnded.inc({ reason: event.reason });
        this.currentBindingOf(event.entity)?.client.send('route_ended', routeEndedMessage(event));
      }),
    );
    this.sim.bus.on('locomotion.run_changed', (event) =>
      this.guard('locomotion.run_changed', () => {
        // Diff-based `run_state` goes out after the step (sendRunState); the event is the metric.
        // Only a started lockout counts, not an intent change while one runs (Shift in a fight).
        if (event.lockStarted) this.deps.metrics.runLockouts.inc();
      }),
    );
    // M4.6 (M4.6.md §8.4): steering metrics; the acks go out after the step (sendSteerAcks).
    this.sim.bus.on('movement.steer_started', () =>
      this.guard('movement.steer_started', () => this.deps.metrics.steerStarted.inc()),
    );
    this.sim.bus.on('movement.steer_ended', (event) =>
      this.guard('movement.steer_ended', () =>
        this.deps.metrics.steerEnded.inc({ reason: event.reason }),
      ),
    );
    // M4.8 (M4.8.md §8.2): the reason of the tick's last change goes into the diff-based
    // `sit_state` after the step (sendSitState); stand-ups are counted here.
    this.sim.bus.on('rest.sit_changed', (event) =>
      this.guard('rest.sit_changed', () => {
        this.sitReasons.set(event.entity, event.reason);
        if (!event.sitting) this.deps.metrics.standUps.inc({ reason: event.reason });
      }),
    );
    this.sim.bus.on('spawn.mob_spawned', (event) =>
      this.guard('spawn.mob_spawned', () => this.onMobSpawned(event)),
    );
    this.sim.bus.on('spawn.mob_removed', (event) =>
      this.guard('spawn.mob_removed', () => this.onMobRemoved(event)),
    );
    this.sim.bus.on('combat.attack_resolved', (event) =>
      this.guard('combat.attack_resolved', () => this.onAttackResolved(event)),
    );
    this.sim.bus.on('combat.auto_attack_started', (event) =>
      this.guard('combat.auto_attack_started', () =>
        this.currentBindingOf(event.entity)?.client.send(
          'auto_attack',
          autoAttackStartedMessage(event),
        ),
      ),
    );
    this.sim.bus.on('combat.auto_attack_stopped', (event) =>
      this.guard('combat.auto_attack_stopped', () =>
        this.currentBindingOf(event.entity)?.client.send(
          'auto_attack',
          autoAttackStoppedMessage(event),
        ),
      ),
    );
    this.sim.bus.on('vitals.died', (event) =>
      this.guard('vitals.died', () => {
        this.onDied(event);
        this.telemetry?.died(event);
      }),
    );
    this.sim.bus.on('progression.xp_gained', (event) =>
      this.guard('progression.xp_gained', () => {
        this.deps.metrics.xpAwarded.inc(event.xp);
        this.currentBindingOf(event.entity)?.client.send('xp_gain', xpGainMessageOf(event));
        this.telemetry?.xpGained(event);
      }),
    );
    this.subscribeSkillEvents(); // M7
    this.sim.bus.on('progression.leveled_up', (event) =>
      this.guard('progression.leveled_up', () => {
        this.currentBindingOf(event.entity)?.client.send('level_up', levelUpMessageOf(event));
        if (isBot(this.sim.world, event.entity)) return; // M4.19
        this.deps.metrics.levelUps.inc();
        this.telemetry?.leveledUp(event);
      }),
    );
    // M5: after the room's own handlers (PlayerState exists when it sets weapon/offhand).
    this.inventory.subscribe();
    this.events.subscribe(); // M5.1: after onMobSpawned (MobState exists when it sets eventMob)
    // M6.2 (docs/milestones/M6.2.md §6.6): discoveries and waystone travel.
    this.world = new ZoneWorld(
      {
        zoneId,
        content,
        sim: this.sim,
        repository: this.deps.discoveries ?? createMemoryDiscoveryRepository(),
        metrics,
        log: this.log,
      },
      {
        sendToEntity: (entity, type, message) => {
          const binding = this.currentBindingOf(entity);
          if (binding === undefined || binding.client.userData?.reconnection) return false;
          binding.client.send(type, message);
          return true;
        },
        characterIdOf: (entity) => this.byEntity.get(entity)?.record.id,
      },
    );
    this.world.subscribe(); // M6.2
    // M6 (docs/milestones/M6.md §10): dialogue and shops.
    this.npc = new ZoneNpc(
      { content, sim: this.sim, metrics, log: this.log },
      {
        sendToEntity: (entity, type, message) => {
          const binding = this.currentBindingOf(entity);
          if (binding === undefined || binding.client.userData?.reconnection) return false;
          binding.client.send(type, message);
          return true;
        },
        characterIdOf: (entity) => this.byEntity.get(entity)?.record.id,
      },
    );
    this.npc.subscribe(); // M6
    // M4.18 (docs/milestones/M4.18.md §2): ground that hurts.
    this.hazards = new ZoneHazards(this.sim, {
      sendToEntity: (entity, type, message) => {
        const binding = this.currentBindingOf(entity);
        if (binding === undefined || binding.client.userData?.reconnection) return false;
        binding.client.send(type, message);
        return true;
      },
      pushCombatEvent: (event) => this.combatEvents.push(event),
    });
    this.hazards.subscribe();
    // M6.1 (docs/milestones/M6.1.md §7): quests and daily contracts.
    this.quests = new ZoneQuests(
      {
        content,
        sim: this.sim,
        repository: this.deps.quests ?? createMemoryQuestRepository(),
        chain: this.inventory,
        tickMs,
        metrics,
        log: this.log,
        now: () => Date.now(),
      },
      {
        sendToEntity: (entity, type, message) => {
          const binding = this.currentBindingOf(entity);
          if (binding === undefined || binding.client.userData?.reconnection) return false;
          binding.client.send(type, message);
          return true;
        },
        characterIdOf: (entity) => this.byEntity.get(entity)?.record.id,
        xpMarksOf: (entity) => this.byEntity.get(entity)?.questXp,
        saveProgress: (entity) => this.saveQuestXp(entity),
        playedEntities: () => [...this.eventBindings()].map((binding) => binding.entity),
        isBotCharacter: (characterId) => this.bots.isBotCharacter(characterId), // M4.19
      },
    );
    this.quests.subscribe(); // M6.1
    // Mobs of the zone (M3.md §6): created by the first step, never persisted.
    const populate: Command<PopulatePayload> = {
      type: SPAWN_COMMANDS.populate,
      actor: null,
      payload: { zoneId },
    };
    this.sim.enqueue(populate);

    this.patchRate = tickMs;
    this.setFixedTimestep(() => this.step(), tickRateHz);
    this.onMessage('*', (client: ZoneClient, type, message) =>
      this.handleMessage(client, type, message),
    );
    if (this.deps.autosaveIntervalS > 0) {
      this.clock.setInterval(() => this.autosave(), this.deps.autosaveIntervalS * 1000);
    }
    // M4.7 §6.4: CLI bans, mutes and role changes reach live connections through this poll.
    if (pollS > 0) this.clock.setInterval(() => void this.social.poll(), pollS * 1000);
    // M5.1: closes runs of a previous process, restores a manual boost, starts the events poll.
    void this.events.start();

    this.log.info({ seed, tickRateHz }, 'zone room created');
  }

  /**
   * M7 (ADR 0032): resolves when no `hotbar_set` save of the character is running (onAuth of a
   * rejoin waits for it before loading the stored bar). Never rejects.
   */
  hotbarSettled(characterId: string): Promise<void> {
    return this.hotbarChains.get(characterId) ?? Promise.resolve();
  }

  /** M7 + P1.2: resolves when every running `hotbar_set` save settled (drain, shutdown). */
  private allHotbarsSettled(): Promise<void> {
    return Promise.all([...this.hotbarChains.values()]).then(() => {});
  }

  /**
   * M4.11 (ADR 0042, `CharacterPresenceSource`): the zone holds the character: a binding exists
   * (playing, lingering after a combat logout, waiting for a reconnect) or its despawn is in flight.
   * A present character cannot be deleted (409 `character_online`).
   */
  isCharacterPresent(characterId: string): boolean {
    return this.bindings.has(characterId) || (this.pendingDespawns.get(characterId) ?? 0) > 0;
  }

  /** `CharacterPresenceSource`: join of the connection that plays the character (or did until it dropped). */
  enteredAtMs(characterId: string): number | null {
    return this.bindings.get(characterId)?.client.auth?.profileReadAtMs ?? null;
  }

  /**
   * Whether a connected client currently plays the character. A binding whose client dropped and
   * waits for reconnection does not count: an automatic rejoin may claim a character nobody is
   * actively playing (e.g. its own seat that the SDK gave up on), never a live one.
   */
  isPlayedLive(characterId: string): boolean {
    const binding = this.bindings.get(characterId);
    // A lingering character (left in combat) has no connection: a rejoin takes it over.
    return !!binding && binding.lingerSinceMs === null && !binding.client.userData?.reconnection;
  }

  /** P1.2: joins are refused with 4010 (a maintenance drain runs, or the zone is closed). */
  maintenanceClosed(): boolean {
    return this.draining || this.maintenance.isClosed(Date.now());
  }

  /**
   * M4.19 (ADR 0064): the server's own cap of its bots: the plan wants this character and there is room.
   * Bots that joined but did not spawn yet count as well (`bindings`).
   */
  admitsBot(characterId: string): boolean {
    let others = 0;
    for (const binding of this.bindings.values()) {
      if (binding.bot && binding.record.id !== characterId) others++;
    }
    return this.bots.admits(characterId, others);
  }

  /** M5: resolves once the character's in-flight inventory transactions settled (join path). */
  inventoryIdle(characterId: string): Promise<void> {
    return this.inventory.idle(characterId);
  }

  override onJoin(client: ZoneClient): void {
    const { accountId, character, resume, profileReadAtMs } = authOf(client);
    // AOI (M2.md §6.2): the client receives only the players its view contains; nothing is
    // visible until the sim's `aoi.entered` events (or a takeover) add them.
    client.view = new StateView();
    client.userData = {
      entity: null,
      characterId: character.id,
      replaced: false,
      kicked: false,
      reconnection: null,
      moderated: null,
    };
    if (!isBotClient(client)) this.deps.metrics.ccu.inc();
    // P1.2: a join that passed onAuth just before the zone closed (the drain raced its websocket)
    // is turned away with the same 4010 as in onAuth.
    if (this.maintenanceClosed()) {
      this.log.info(
        { sessionId: client.sessionId, characterId: character.id },
        'join refused: zone closed for maintenance',
      );
      this.refuseJoin(client, ERROR_CODES.maintenance);
    }
    if (resume && this.isPlayedLive(character.id)) {
      // Lost the race against a newer explicit join after onAuth: same answer as in onAuth.
      this.log.info(
        { sessionId: client.sessionId, characterId: character.id },
        'automatic rejoin refused: the character is played by another connection',
      );
      this.refuseJoin(client, ERROR_CODES.kicked_duplicate_login);
    }
    // M4.11 (ADR 0042): deleted between onAuth and this join: same answer as onAuth.
    if (this.deps.characterGate?.isDeletedSince(character.id, profileReadAtMs)) {
      this.log.info(
        { sessionId: client.sessionId, characterId: character.id },
        'join refused: the character was deleted',
      );
      this.refuseJoin(client, ERROR_CODES.character_not_found);
    }
    // M4.12: banned in game between onAuth and this join: same answer as onAuth.
    if (this.social.bannedSince(accountId, profileReadAtMs)) {
      this.log.info(
        { sessionId: client.sessionId, characterId: character.id },
        'join refused: the account was banned',
      );
      this.refuseJoin(client, ERROR_CODES.banned);
    }
    // M4.19: the plan changed, or other bots were faster, between onAuth and this join.
    if (isBotClient(client) && !this.admitsBot(character.id)) {
      this.refuseJoin(client, ERROR_CODES.kicked);
    }
    client.send('welcome', {
      protocolVersion: PROTOCOL_VERSION,
      serverVersion: this.deps.serverVersion,
      tickRateHz: this.deps.tickRateHz,
      zone: zoneInfoOf(this.deps.content, this.deps.zoneId),
      playerSpeedMps: this.deps.content.balance.movement.player_speed_mps,
      // M4.6 (protocol v7): the client predicts steering at playerSpeedMps * runFactor.
      runFactor: this.deps.content.balance.movement.run_factor,
    });
    const notice = this.maintenance.noticeForJoin(Date.now());
    if (notice) client.send('server_notice', notice);

    const existing = this.bindings.get(character.id);
    if (existing) this.takeOver(existing, client);
    else this.spawn(client, accountId, character);
    this.log.info(
      { sessionId: client.sessionId, accountId, characterId: character.id, takeover: !!existing },
      'client joined',
    );
  }

  override onDrop(client: ZoneClient, code?: number): void {
    const data = client.userData;
    const windowS = this.deps.reconnectWindowS;
    if (
      !data ||
      data.replaced ||
      data.kicked ||
      data.moderated ||
      this.shuttingDown ||
      this.maintenanceClosed() ||
      windowS <= 0
    ) {
      return;
    }
    if (this.bindings.get(data.characterId)?.client !== client) return;
    const reconnection = this.allowReconnection(client, windowS);
    // A rejected reconnection (window expired, takeover, disposal) continues with onLeave.
    reconnection.catch(() => {});
    data.reconnection = reconnection;
    this.hazards.away(data.entity); // M4.18
    this.log.info(
      { sessionId: client.sessionId, characterId: data.characterId, code, windowS },
      'client dropped, waiting for reconnection',
    );
  }

  override onReconnect(client: ZoneClient): void {
    const data = client.userData;
    if (!data) return;
    data.reconnection = null;
    const binding = this.bindings.get(data.characterId);
    if (!binding) {
      this.log.warn({ characterId: data.characterId }, 'reconnected client has no character');
      return;
    }
    binding.client = client;
    if (data.moderated) {
      // Defence in depth (kickMember rejects a pending reconnection): a reconnection skips onAuth,
      // so a moderated connection is refused here. Closing the socket makes Colyseus answer
      // FAILED_TO_RECONNECT and run onLeave for this client, which despawns with `kicked`.
      this.log.info(
        { sessionId: client.sessionId, characterId: data.characterId, reason: data.moderated },
        'reconnection of a moderated connection refused',
      );
      this.closeWithError(client, this.moderationErrorOf(data.moderated));
      return;
    }
    this.resendOwnerState(binding);
    data.entity = binding.entity;
    // Colyseus carries the old StateView over; start from a fresh one built from the sim.
    this.resetView(client, binding.entity);
    if (binding.entity !== null) {
      client.send('self', { entityId: binding.entity });
      // M4.6 review fix: the client starts a new steering intent after `self`; forget the old one
      // (it may still be active from before the drop) so no `seq` is mistaken for a heartbeat.
      this.resetSteering(binding);
      this.npc.cancel(binding.entity); // M6: the client closed its windows on `self`
      this.social.sendStatus(binding);
      this.superMode.sendJoinState(binding); // M4.15: the state survives a reconnection in time
      this.inventory.sendFull(binding, binding.entity); // M5
      this.events.sendJoinState(client, binding.record.id); // M5.1
      this.world.sendJoinState(client, binding.entity); // M6.2
      this.quests.sendJoinState(client, binding.entity); // M6.1
      this.hazards.sendJoinState(binding.entity); // M4.18
      // The client keeps its UI state across a reconnection, but messages sent while the socket
      // was down are lost: re-announce the current auto-attack and a death.
      client.send('auto_attack', {
        target: autoAttackTargetOf(this.sim.world, binding.entity),
      });
      this.resendDied(binding);
      this.resendCast(binding); // M7
      this.resendSkillApproach(binding); // M4.16
    }
    this.deps.metrics.reconnects.inc();
    this.log.info(
      { sessionId: client.sessionId, characterId: data.characterId },
      'client reconnected',
    );
  }

  override onLeave(client: ZoneClient, code?: number): void {
    if (!isBotClient(client)) this.deps.metrics.ccu.dec();
    // Frees the view's id and its visibility bits now instead of at garbage collection.
    client.view?.dispose();
    const data = client.userData;
    this.log.info(
      { sessionId: client.sessionId, characterId: data?.characterId, code },
      'client left',
    );
    if (!data) return;
    data.reconnection = null;
    if (data.replaced || data.kicked) return;
    const binding = this.bindings.get(data.characterId);
    if (binding?.client !== client) return;
    if (data.moderated) {
      // M4.7 (ADR 0024 §5): a kicked or banned character leaves at once, never lingers.
      this.despawn(binding, this.shuttingDown ? 'shutdown' : 'kicked');
      return;
    }
    const closing = this.shuttingDown || this.maintenanceClosed();
    if (!closing && this.inCombat(binding)) {
      // Combat logout (ADR 0009): no instant escape from a fight by closing the socket.
      binding.lingerSinceMs = this.sim.clock.nowMs;
      // Nobody controls it any more: its own auto-attack ends (it only takes hits now).
      this.clearCombatIntent(binding);
      this.endOwnWalk(binding); // M4.15
      this.hazards.away(binding.entity); // M4.18
      this.world.cancelTravel(binding.entity); // M6.2
      this.npc.cancel(binding.entity); // M6
      this.quests.cancelUse(binding.entity); // M6.1
      this.quests.flush(binding.record.id, binding.entity); // M6.1
      this.superMode.off(binding, 'left'); // M4.15: a lingering character is an ordinary one
      this.saveLingerStart(binding);
      this.log.info({ characterId: data.characterId }, 'left in combat: lingering');
      return;
    }
    this.despawn(binding, closing ? 'shutdown' : 'leave');
  }

  /**
   * M4.2 §7.2 (finding 7): a character that starts a combat-logout linger is saved at once (level,
   * XP, SP, HP, position), and the account's character list waits for that save. The linger may
   * last up to `logout_linger_max_s`, far longer than `LEAVE_SAVE_WAIT_MS`, and a level-up always
   * comes from a kill, so leaving right after one always lingers. The lingering entity has no
   * auto-attack (cleared above), so its level cannot change before the final despawn save (except
   * by a hand-in committing just then, which saves the character itself, M6.1).
   */
  private saveLingerStart(binding: Binding): void {
    const snapshot = this.liveSnapshotOf(binding);
    if (!snapshot) return;
    const release = this.deps.saveBarrier.hold(binding.accountId);
    // leftWorld false: the entity is still in the world; the despawn save marks the real leave.
    void this.save(binding, snapshot, 'leave', false).finally(release);
  }

  /** Queues `combat.target {null}` for the entity: clears the Target and ends an auto-attack. */
  private clearCombatIntent(binding: Binding): void {
    if (binding.entity === null) return;
    const clear: Command<TargetPayload> = {
      type: COMBAT_COMMANDS.target,
      actor: binding.entity,
      payload: { entityId: null },
    };
    this.sim.enqueue(clear);
  }

  /**
   * M4.6 review fix (correctness-1): queues the trusted `movement.steer_reset` for the entity: ends
   * active steering and forgets its stored `seq`, so a new connection's steering (its `seq`
   * counter restarts) is never taken for a heartbeat of the previous connection's intent.
   */
  private resetSteering(binding: Binding): void {
    if (binding.entity === null) return;
    const reset: Command<Record<string, never>> = {
      type: MOVEMENT_COMMANDS.steerReset,
      actor: binding.entity,
      payload: {},
    };
    this.sim.enqueue(reset);
  }

  /**
   * M4.15 review fix (server-1): queues `movement.stop` for the entity, so a walk (up to 4 km with
   * a route) never goes on for a page that cannot see or stop it. Used on a takeover and at the
   * start of a combat-logout linger, not on a reconnection: there the same page still knows its
   * `seq`. A casting character stands anyway and `stop` would interrupt its cast: left alone.
   */
  private endOwnWalk(binding: Binding): void {
    if (binding.entity === null || castingOf(this.sim.world, binding.entity)) return;
    const stop: Command<Record<string, never>> = {
      type: MOVEMENT_COMMANDS.stop,
      actor: binding.entity,
      payload: {},
    };
    this.sim.enqueue(stop);
  }

  /** Alive and fighting: own hit dealt/taken within `out_of_combat_s`, or auto-attacked. */
  private inCombat(binding: Binding): boolean {
    const { entity } = binding;
    if (entity === null || !isAlive(this.sim.world, entity)) return false;
    return isInCombat(this.sim, entity) || isAutoAttacked(this.sim.world, entity);
  }

  /** Despawns lingering characters that are out of combat, dead, or past the linger limit. */
  private endLingers(): void {
    const now = this.sim.clock.nowMs;
    const maxMs = this.deps.content.balance.combat.logout_linger_max_s * 1000;
    for (const binding of [...this.bindings.values()]) {
      if (binding.lingerSinceMs === null) continue;
      if (this.inCombat(binding) && now - binding.lingerSinceMs < maxMs) continue;
      binding.lingerSinceMs = null;
      this.despawn(binding, 'leave');
    }
  }

  /**
   * SIGTERM (P1.2, ADR 0026 §6): every client learns that the server restarts (`server_notice
   * {restarting}`, then `error` 4010, so the client shows the maintenance screen and retries)
   * before Colyseus closes the connections; onLeave then despawns everyone with `shutdown`.
   */
  override onBeforeShutdown(): void {
    this.shuttingDown = true;
    this.bots.closing(); // M4.19: a load test ends
    // M5.1: a running invasion ends `aborted` (no rewards) in the next (or the final) step.
    this.events.drain('shutdown');
    const notice = restartingNotice();
    this.deps.metrics.maintenanceNotices.inc({ kind: notice.kind });
    for (const client of this.clients) {
      // Closed by a maintenance drain (or a kick) already: nothing more to say.
      if (client.userData?.kicked) continue;
      client.send('server_notice', notice);
      client.send('error', ERROR_CODES.maintenance);
    }
    super.onBeforeShutdown();
  }

  override async onDispose(): Promise<void> {
    for (const binding of [...this.bindings.values()]) {
      binding.lingerSinceMs = null;
      this.despawn(binding, 'shutdown');
    }
    // P1.2: one deadline below compose's stop_grace_period (30 s) for everything that follows,
    // so the process exits in time.
    const timeoutMs = this.drainTimeoutMs();
    const deadline = Date.now() + timeoutMs;
    // M5 (M5.md §6.3 item 9): in-flight inventory transactions finish first (at most 5 s, and
    // never past the shared deadline).
    await this.inventory.drain(Math.min(INVENTORY_DRAIN_TIMEOUT_MS, timeoutMs));
    try {
      // Flush queued despawns: `presence.player_left` triggers the final saves.
      this.step();
    } catch (err) {
      this.log.error({ err }, 'final zone step failed');
    }
    // M7: running `hotbar_set` saves finish too (before index.ts closes the DB pool). M5.1: and
    // the event run history writes (the final step ended a running invasion `aborted`).
    const finalSaves = Promise.all([
      this.quests.settled().then(() => this.saver.settle()), // M6.1: quest writes first
      this.allHotbarsSettled(),
      this.events.settled(),
      this.world.settled(), // M6.2
      this.superMode.settled(), // M4.15
    ]);
    if (!(await settledWithin(finalSaves, Math.max(0, deadline - Date.now())))) {
      this.log.warn({ timeoutMs }, 'final saves did not finish before the shutdown timeout');
    }
    // Despawns the failed final step never ran: nothing will save them any more (M4.2 §7.2).
    for (const holds of this.leaveHolds.values()) for (const release of holds) release();
    this.leaveHolds.clear();
    this.deps.metrics.entitiesPerZone.remove({ zone: this.deps.zoneId });
    this.deps.metrics.aoiCells.remove({ zone: this.deps.zoneId });
    this.deps.metrics.mobsAlive.remove({ zone: this.deps.zoneId });
    this.inventory.dispose(); // M5
    this.events.dispose(); // M5.1
    this.world.dispose(); // M6.2
    this.quests.dispose(); // M6.1
    this.superMode.dispose(); // M4.15
    this.bots.dispose(); // M4.19
    this.staffMap.dispose();
    // P1.2: final heat map flush (before index.ts closes the DB pool), then stop listening.
    if (this.telemetry) await this.telemetry.dispose();
    this.maintenance.dispose();
    // Released only after the final saves: a successor room must load the saved positions.
    if (this.registry.room === this) this.registry.room = null;
    this.log.info('zone room disposed');
  }

  // --- presence ------------------------------------------------------------------------------

  private spawn(client: ZoneClient, accountId: string, record: CharacterRecord): void {
    const binding: Binding = {
      client,
      accountId,
      bot: isBotClient(client), // M4.19
      record,
      entity: null,
      spawn: null,
      vitalsSent: null,
      progressSent: null,
      statsSent: null,
      runSent: null,
      steerSent: null, // M4.6
      sitSent: null, // M4.8
      skillSent: freshSkillSent(), // M7
      hotbar: authOf(client).hotbar, // M7
      hotbarDirty: true, // M7
      lingerSinceMs: null,
      social: socialStateOf(authOf(client).profile, record.createdAt),
      inventory: authOf(client).inventory, // M5
      funnelNewcomer: authOf(client).funnelNewcomer, // M4.9
      questXp: new QuestXpMarks(), // M6.1
      returning: false, // M6.1
    };
    this.bindings.set(record.id, binding);
    // M6.2: null = the load failed (the sim pauses the discovery scan until a reload succeeds).
    const loadedDiscoveries = authOf(client).discoveries;
    this.world.stageJoin(record.id, loadedDiscoveries === undefined ? [] : loadedDiscoveries);
    // M6.1: `profileReadAtMs` lies before the read of the rows.
    this.quests.stageJoin(record.id, authOf(client).quests ?? null, authOf(client).profileReadAtMs);
    if ((this.pendingDespawns.get(record.id) ?? 0) > 0) {
      // A quick rejoin: the previous entity of the character is still leaving. Its position and
      // save are only known after `presence.player_left`, which enqueues this spawn.
      this.spawnAfterLeave.set(record.id, binding);
      return;
    }
    this.enqueueSpawn(binding);
  }

  /**
   * Queues the spawn command of a binding. The position is the one the character left at when
   * that leave is recent (the DB record loaded in onAuth may predate the leave save), else the
   * saved one.
   */
  private enqueueSpawn(binding: Binding): void {
    const { zoneId } = this.deps;
    const { record } = binding;
    this.pruneRecentLeaves();
    const left = this.recentLeaves.get(record.id);
    this.recentLeaves.delete(record.id);
    this.saver.track(record.id, Math.max(record.version, left?.version ?? 0));
    // M6.1: the XP marks travel with the numbers below.
    if (left) binding.questXp = left.questXp;
    binding.returning = left !== undefined;
    let position: SpawnPayload['position'] = null;
    if (left) position = { x: left.x, z: left.z, heading: left.heading };
    else if (record.zoneId === zoneId) {
      position = { x: record.x, z: record.z, heading: record.heading };
    }
    // hp <= 0 (left dead): presence spawns at the zone spawn point with full HP/MP (M3.md §5.2).
    const vitals = left ? { hp: left.hp, mp: left.mp } : { hp: record.hp, mp: record.mp };
    // M4: saved level/XP/SP (progression clamps them against the current XP table).
    const progress = left
      ? { level: left.level, xp: left.xp, sp: left.sp }
      : { level: record.level, xp: record.xp, sp: record.sp };
    const command: Command<SpawnPayload> = {
      type: PRESENCE_COMMANDS.spawn,
      actor: null,
      // presence decides whether the position is usable (inside the zone, walkable).
      payload: {
        characterId: record.id,
        name: record.name,
        classId: record.classId,
        zoneId,
        position,
        vitals,
        progress,
        // M5: the DB inventory loaded in onAuth (the sim view starts from it).
        inventory: binding.inventory,
        ...(binding.bot ? { bot: true } : {}), // M4.19
      },
    };
    binding.spawn = command;
    const queue = this.awaitingSpawn.get(record.id);
    if (queue) queue.push(binding);
    else this.awaitingSpawn.set(record.id, [binding]);
    this.sim.enqueue(command);
  }

  /** The save-barrier release of the oldest queued despawn of the character (M4.2 §7.2). */
  private takeLeaveHold(characterId: string): () => void {
    const holds = this.leaveHolds.get(characterId);
    const release = holds?.shift();
    if (holds?.length === 0) this.leaveHolds.delete(characterId);
    return release ?? (() => {});
  }

  /** A despawn of the character resolved (left or failed): run a deferred rejoin spawn. */
  private despawnResolved(characterId: string): void {
    const remaining = (this.pendingDespawns.get(characterId) ?? 1) - 1;
    if (remaining > 0) {
      this.pendingDespawns.set(characterId, remaining);
      return;
    }
    this.pendingDespawns.delete(characterId);
    const deferred = this.spawnAfterLeave.get(characterId);
    if (!deferred) return;
    this.spawnAfterLeave.delete(characterId);
    if (this.bindings.get(characterId) === deferred) this.enqueueSpawn(deferred);
  }

  /** Drops leave positions whose save finished more than RECENT_LEAVE_TTL_MS ago. */
  private pruneRecentLeaves(): void {
    const cutoff = Date.now() - RECENT_LEAVE_TTL_MS;
    for (const [characterId, left] of this.recentLeaves) {
      if (left.settledAtMs !== null && left.settledAtMs < cutoff) {
        this.recentLeaves.delete(characterId);
      }
    }
  }

  /** The same character joined again: the new connection takes over the entity (ADR 0006 §4). */
  private takeOver(binding: Binding, client: ZoneClient): void {
    const previous = binding.client;
    const previousData = dataOf(previous);
    previousData.replaced = true;
    const reconnection = previousData.reconnection;
    const lingering = binding.lingerSinceMs !== null;
    binding.lingerSinceMs = null;
    // A lingering character (left in combat) has no previous connection left to close.
    if (!lingering && reconnection) {
      // Colyseus types Deferred.reject as `Function`; a plain Promise (room disposing) has none.
      if ('reject' in reconnection) (reconnection.reject as (reason?: unknown) => void)();
    } else if (!lingering) {
      this.closeWithError(previous, ERROR_CODES.kicked_duplicate_login);
    }
    const { character: record, profile } = authOf(client);
    binding.client = client;
    binding.record = this.newerRecord(binding.record, record);
    // M4.7: the new connection's profile was loaded just now (onAuth): it replaces the old state.
    binding.social = socialStateOf(profile, record.createdAt);
    this.bots.unwatch(binding); // M4.19: the new page asks again
    this.resendOwnerState(binding);
    this.saver.track(record.id, record.version);
    dataOf(client).entity = binding.entity;
    this.resetView(client, binding.entity);
    if (binding.entity !== null) {
      client.send('self', { entityId: binding.entity });
      this.social.sendStatus(binding);
      this.superMode.sendJoinState(binding); // M4.15
      this.social.sendWelcome(binding);
      this.inventory.sendFull(binding, binding.entity); // M5
      this.events.sendJoinState(client, binding.record.id); // M5.1
      this.world.sendJoinState(client, binding.entity); // M6.2
      this.world.cancelTravel(binding.entity); // M6.2: the new tab never inherits a channel
      this.npc.cancel(binding.entity); // M6: nor a conversation
      this.quests.sendJoinState(client, binding.entity); // M6.1: the entity keeps its log
      this.hazards.sendJoinState(binding.entity); // M4.18
      this.quests.cancelUse(binding.entity); // M6.1
      // The new tab starts without a target or an auto-attack: end both in the sim too (next
      // tick; a running attack answers with `auto_attack {target: null, reason: 'command'}`), so
      // the server never fights on for a client that cannot see or stop it. A death is replayed.
      this.clearCombatIntent(binding);
      // M4.6 review fix: the new page's steering `seq` restarts at 0; forget the old intent.
      this.resetSteering(binding);
      this.endOwnWalk(binding); // M4.15: nor a long walk, whose destination it cannot show
      this.resendDied(binding);
      this.resendCast(binding); // M7
    }
    if (lingering) {
      this.log.info({ characterId: record.id, next: client.sessionId }, 'rejoined while lingering');
      return;
    }
    this.deps.metrics.duplicateKicks.inc();
    this.log.info(
      { characterId: record.id, previous: previous.sessionId, next: client.sessionId },
      'duplicate login: older connection replaced',
    );
  }

  private despawn(binding: Binding, reason: DespawnReason): void {
    const { id } = binding.record;
    this.superMode.off(binding, 'left'); // M4.15
    this.carryCooldowns(binding);
    this.bindings.delete(id);
    if (this.spawnAfterLeave.get(id) === binding) {
      // Left again before its deferred spawn was even queued: nothing to despawn or save.
      this.spawnAfterLeave.delete(id);
      return;
    }
    this.pendingDespawns.set(id, (this.pendingDespawns.get(id) ?? 0) + 1);
    // M4.2 §7.2: the character list of the account waits until this leave is saved.
    const release = this.deps.saveBarrier.hold(binding.accountId);
    const holds = this.leaveHolds.get(id);
    if (holds) holds.push(release);
    else this.leaveHolds.set(id, [release]);
    const command: Command<DespawnPayload> = {
      type: PRESENCE_COMMANDS.despawn,
      actor: null,
      payload: { characterId: id, reason },
    };
    this.sim.enqueue(command);
  }

  /** Encoded, resolved appearance for `PlayerState.appearance` (class defaults for `{}`). */
  private appearanceOf(stored: unknown, classId: string): string {
    return encodeAppearance(
      resolveAppearance(stored ?? {}, this.appearanceRules, classId),
      this.appearanceOrder,
    );
  }

  private onPlayerEntered(event: SimEvents['presence.player_entered']): void {
    const { entity, characterId, name, classId, x, z, heading } = event;
    const binding = this.takeAwaitingSpawn(characterId);
    // `vitals` subscribed before the room, so Health already exists (absent: full until projected).
    const { hpPct, dead } = this.vitalsOf(entity, 100);
    // `progression` subscribed before the room too: Level exists (fallback: the record's level).
    const level = this.levelOf(entity, binding?.record.level ?? 1);
    // Invisible to every client until AOI adds it to their views (same tick, post_update).
    this.state.players.set(
      playerKey(entity),
      new PlayerState({
        id: entity,
        name,
        classId,
        x,
        z,
        heading,
        moving: false,
        level,
        hpPct,
        dead,
        sitting: false, // M4.8: a spawned character always stands (posture is never persisted)
        // M4.3 (spec §6.4, ADR 0015 §5): static, never updated afterwards (not in `projected`).
        appearance: this.appearanceOf(binding?.record.appearance, classId),
        // M5: set from the spawn inventory / equipment events by zone-inventory.ts (writer W2).
        weapon: '',
        offhand: '',
        // M7 (protocol v9): projected every step (projectPlayers).
        casting: '',
        castMs: 0,
        targetId: 0,
        bot: binding?.bot === true, // M4.19
      }),
    );
    this.projected.set(entity, {
      x,
      z,
      heading,
      moving: false,
      hpPct,
      dead,
      level,
      sitting: false,
      casting: '',
      castMs: 0,
      targetId: 0,
    });
    if (binding?.bot) this.botEntities.add(entity); // M4.19
    this.countPlayers();

    if (!binding) {
      this.log.error({ characterId, entity }, 'player entered without a pending spawn');
      return;
    }
    binding.entity = entity;
    binding.spawn = null;
    binding.inventory = null; // M5: the sim view owns it now
    binding.vitalsSent = null;
    binding.progressSent = null;
    binding.statsSent = null;
    binding.runSent = null;
    binding.steerSent = null; // M4.6
    binding.sitSent = null; // M4.8
    binding.skillSent = freshSkillSent(); // M7
    binding.hotbarDirty = true; // M7
    this.restoreCarriedCooldowns(characterId, entity); // M7 review fix
    this.world.restoreOnSpawn(characterId, entity); // M6.2
    this.byEntity.set(entity, binding);
    this.quests.restoreOnSpawn(characterId, entity, binding.returning); // M6.1
    if (this.bindings.get(characterId) === binding) {
      dataOf(binding.client).entity = entity;
      binding.client.send('self', { entityId: entity });
      this.social.sendStatus(binding);
      this.superMode.sendJoinState(binding); // M4.15
      this.social.sendWelcome(binding);
      this.events.sendJoinState(binding.client, characterId); // M5.1
      this.world.sendJoinState(binding.client, entity, true); // M6.2 (discoveries after restore)
      this.quests.sendJoinState(binding.client, entity, true); // M6.1 (likewise)
      this.hazards.sendJoinState(entity); // M4.18
      if (binding.bot) this.bots.entered(entity, characterId); // M4.19
      // M4.12: banned in game between onJoin and this spawn (`ban` closes spawned members only).
      if (this.social.bannedSince(binding.accountId, authOf(binding.client).profileReadAtMs)) {
        this.kickMember(binding, ERROR_CODES.banned, 'ban');
      }
    }
  }

  /** `state.playerCount`: characters of real players (M4.19: bots do not count); `characterCount`: everybody. */
  private countPlayers(): void {
    this.state.characterCount = this.state.players.size;
    this.state.playerCount = this.state.players.size - this.botEntities.size;
  }

  private onPlayerLeft(event: SimEvents['presence.player_left']): void {
    const { entity, characterId, x, z, heading, reason } = event;
    // Deleting the entry removes it from every client's view.
    this.state.players.delete(playerKey(entity));
    this.projected.delete(entity);
    this.botEntities.delete(entity); // M4.19
    this.countPlayers();

    // Every `player_left` answers one queued despawn of this room (FIFO per character).
    const releaseHold = this.takeLeaveHold(characterId);
    const binding = this.byEntity.get(entity);
    this.byEntity.delete(entity);
    if (!binding) {
      releaseHold();
      this.log.error({ characterId, entity }, 'player left without a binding');
      return;
    }
    if (this.bindings.get(characterId) === binding) this.bindings.delete(characterId);
    // M6.1: queued before anything of a rejoin, so its load reads what this entity did last.
    this.quests.leave(characterId, entity);
    const trigger: SaveTrigger = reason === 'shutdown' ? 'shutdown' : 'leave';
    // The entity still exists while `player_left` is handled: save the live HP/MP (0 when dead).
    const { hp, mp } = this.savedVitalsOf(entity, binding.record);
    const { level, xp, sp } = this.savedProgressOf(entity, binding.record);
    const left: RecentLeave = {
      x,
      z,
      heading,
      hp,
      mp,
      level,
      xp,
      sp,
      questXp: binding.questXp, // M6.1
      version: null,
      settledAtMs: null,
    };
    this.recentLeaves.set(characterId, left);
    const { zoneId } = this.deps;
    const snapshot = { zoneId, x, z, heading, hp, mp, level, xp, sp, ...questXpOf(binding) };
    void this.save(binding, snapshot, trigger, true)
      .then((version) => {
        left.version = version;
        left.settledAtMs = Date.now();
      })
      // The saver never rejects; `finally` keeps the barrier safe even if that changes.
      .finally(releaseHold);
    if (!this.bindings.has(characterId)) this.saver.release(characterId);
    this.despawnResolved(characterId);
  }

  // --- AOI and movement -----------------------------------------------------------------------

  /**
   * The binding whose current client controls `entity`, or undefined (unknown entity, or the
   * character is already leaving).
   */
  private currentBindingOf(entity: EntityId): Binding | undefined {
    const binding = this.byEntity.get(entity);
    if (!binding || this.bindings.get(binding.record.id) !== binding) return undefined;
    // Lingering (left in combat): its client is gone, nothing is sent.
    if (binding.lingerSinceMs !== null) return undefined;
    return binding;
  }

  /** Mirrors a sim visibility change into the observer's StateView (M2.md §6.2, M3.md §6). */
  private onAoi(kind: AoiKind, { observer, entity }: SimEvents['aoi.entered']): void {
    const view = this.currentBindingOf(observer)?.client.view;
    if (!view) return;
    // Players and mobs are projected; other entities have no state here.
    const projected = this.projectedStateOf(entity);
    if (!projected) return;
    if (kind === 'entered') view.add(projected);
    else view.remove(projected);
    this.deps.metrics.aoiEvents.inc({ kind });
  }

  /** The Schema entry of a player, mob or (M5) ground drop (ids are unique across the maps). */
  private projectedStateOf(entity: EntityId): PlayerState | MobState | LootState | undefined {
    return (
      this.state.players.get(playerKey(entity)) ??
      this.state.mobs.get(mobKey(entity)) ??
      this.state.loot.get(lootKey(entity))
    );
  }

  /**
   * Gives a client that (re)took a character a fresh StateView holding everything the
   * character's entity currently sees (takeover and reconnection, M2.md §6.2).
   */
  private resetView(client: ZoneClient, entity: EntityId | null): void {
    if (client.view) client.view.dispose();
    const view = new StateView();
    client.view = view;
    if (entity === null) return; // still spawning: AOI fills the view after the spawn
    for (const visible of visibleTo(this.sim.world, entity)) {
      const projected = this.projectedStateOf(visible);
      if (projected) view.add(projected);
    }
  }

  /** A planned path of a character goes to its owner only (M2.md §6.3). */
  private onMovementStarted(event: SimEvents['movement.started']): void {
    this.deps.metrics.pathSearchNodes.observe({ zone: this.deps.zoneId }, event.searchNodes);
    this.pathStarts.started(event);
    if (event.route) {
      this.deps.metrics.comfort.routeLength.observe(
        { zone: this.deps.zoneId },
        event.route.remainingM,
      );
    }
    this.currentBindingOf(event.entity)?.client.send('path', pathMessage(event));
  }

  /**
   * M4.5 (ADR 0016 §6): a walk/run switch re-timed the running path of a character (same seq, no
   * new A*): its owner gets the remaining path as `path {retimed: true}`.
   */
  private onMovementRetimed(event: SimEvents['movement.retimed']): void {
    const binding = this.currentBindingOf(event.entity);
    if (!binding) return;
    this.deps.metrics.pathRetimes.inc();
    binding.client.send('path', retimedPathMessage(event));
  }

  /** M4.15 (ADR 0048): `movement.route` appended a leg: its owner gets `path {extended: true}`. */
  private onMovementExtended(event: SimEvents['movement.extended']): void {
    this.deps.metrics.pathSearches.inc({ result: 'leg' });
    this.deps.metrics.pathSearchNodes.observe({ zone: this.deps.zoneId }, event.searchNodes);
    this.currentBindingOf(event.entity)?.client.send('path', extendedPathMessage(event));
  }

  /**
   * Movement intents of the last tick: counts every `move_to` outcome (M4.2: a path cut to the
   * walk limit counts as `partial`, M4.15: a long walk as `route`, not `ok`) and tells the owner about refused `move_to` / `stop`
   * commands (`move_rejected`, M2.md §6.3).
   */
  private handleMovementOutcomes(report: TickReport): void {
    const { pathSearches } = this.deps.metrics;
    for (const { command, result } of report.commands) {
      if (!MOVEMENT_INTENT_COMMANDS.has(command.type)) continue;
      const rejected = result.ok ? null : moveRejectedMessage(command.payload, result.reason);
      if (command.type === MOVEMENT_COMMANDS.moveTo) {
        const success =
          command.actor === null ? 'ok' : this.pathStarts.resultOf(command.actor, command.payload);
        pathSearches.inc({ result: rejected ? rejected.reason : success });
      }
      if (!rejected || command.actor === null) continue;
      if (!result.ok && isStandFirstRefusal(result.reason)) {
        // M4.9 (M4.9.md §6.1): seated, "stand up first" (`move_to` or a new `steer` intent).
        const intent = command.type === MOVEMENT_COMMANDS.steer ? 'steer' : 'move';
        this.deps.metrics.standFirstRefusals.inc({ intent });
      }
      this.currentBindingOf(command.actor)?.client.send('move_rejected', rejected);
    }
    this.pathStarts.clear();
  }

  private takeAwaitingSpawn(characterId: string): Binding | undefined {
    const queue = this.awaitingSpawn.get(characterId);
    const binding = queue?.shift();
    if (queue?.length === 0) this.awaitingSpawn.delete(characterId);
    return binding;
  }

  /** Failed system commands of the last tick (a spawn failure is a server bug or bad data). */
  private handleCommandFailures(report: TickReport): void {
    for (const { command, result } of report.commands) {
      if (result.ok) continue;
      if (command.type === PRESENCE_COMMANDS.spawn) {
        this.onSpawnFailed(command as Command<SpawnPayload>, result.reason);
      } else if (command.type === SPAWN_COMMANDS.populate) {
        this.log.error({ payload: command.payload, reason: result.reason }, 'populate failed');
      } else if (command.type === LOCOMOTION_COMMANDS.setRun) {
        // M4.5.md §8.5: not reported to the client (`invalid_actor` before the spawn, a race).
        this.log.debug({ actor: command.actor, reason: result.reason }, 'set_run refused');
      } else if (command.type === PRESENCE_COMMANDS.despawn) {
        const { payload } = command as Command<DespawnPayload>;
        this.log.warn({ payload, reason: result.reason }, 'despawn failed');
        this.takeLeaveHold(payload.characterId)();
        this.despawnResolved(payload.characterId);
      }
    }
  }

  private onSpawnFailed(command: Command<SpawnPayload>, reason: string): void {
    const { characterId } = command.payload;
    this.log.error({ characterId, reason }, 'spawn failed');
    const queue = this.awaitingSpawn.get(characterId) ?? [];
    const index = queue.findIndex((candidate) => candidate.spawn === command);
    if (index < 0) return;
    const [binding] = queue.splice(index, 1);
    if (queue.length === 0) this.awaitingSpawn.delete(characterId);
    if (!binding) return;
    binding.spawn = null;
    if (this.bindings.get(characterId) === binding) {
      this.bindings.delete(characterId);
      dataOf(binding.client).kicked = true;
      this.closeWithError(binding.client, ERROR_CODES.server_error);
    }
    if (!this.bindings.has(characterId)) this.saver.release(characterId);
  }

  /**
   * Kicks a joined client: the reason travels as an `error` message first, then the socket is
   * closed with Colyseus' CONSENTED code (never a protocol code, docs/CONTRACTS.md). CONSENTED
   * makes the SDK end the room instead of auto-reconnecting.
   */
  private closeWithError(client: ZoneClient, error: ProtocolError): void {
    client.send('error', error);
    client.leave(CloseCode.CONSENTED);
  }

  /**
   * Refuses a join from inside onJoin (the client has not finished joining yet). An `error`
   * message sent now would wait in Colyseus' queue for the JOIN_ROOM acknowledgement and die with
   * the socket, so the refusal is thrown instead: Colyseus answers with a protocol ERROR frame
   * (`code`, `i18nKey` as the message) and closes the socket, and the SDK rejects the join with
   * `ServerError(code, i18nKey)` exactly like a refusal from onAuth. Colyseus then calls onDrop and
   * onLeave, which see `kicked` and only release the counters.
   */
  private refuseJoin(client: ZoneClient, error: ProtocolError): never {
    if (client.userData) client.userData.kicked = true;
    throw new ServerError(error.code, error.i18nKey);
  }

  // --- P1.2: maintenance drain and telemetry host ------------------------------------------------

  /** MAINTENANCE_DRAIN_TIMEOUT_S in ms (bound of the final saves of a drain or a shutdown). */
  private drainTimeoutMs(): number {
    return (this.deps.maintenanceDrainTimeoutS ?? DEFAULT_MAINTENANCE_DRAIN_TIMEOUT_S) * 1000;
  }

  /** Resolves at the end of the next completed `step()`. */
  private nextStep(): Promise<void> {
    return new Promise((resolve) => this.stepWaiters.push(resolve));
  }

  /**
   * The drain at `shutdownAt` (docs/milestones/P1.2.md §5.2 "Drain", ADR 0026 §4): despawns every
   * character with reason `shutdown` (lingering ones and those waiting for a reconnection too),
   * waits until the next step ran the despawns and their saves (and, since M5, the in-flight
   * inventory transactions) settled (bounded by MAINTENANCE_DRAIN_TIMEOUT_S), then sends `error`
   * 4010 and closes every connection. The save barrier holds are released by the normal
   * `onPlayerLeft` path. Never rejects.
   */
  private async drainForMaintenance(window: MaintenanceWindowView): Promise<void> {
    const started = Date.now();
    this.draining = true;
    this.bots.closing(); // M4.19: a load test ends
    let characters = 0;
    // M5.1: a running invasion ends `aborted` in the step the drain waits for (before the despawns).
    this.events.drain('maintenance');
    try {
      for (const binding of [...this.bindings.values()]) {
        characters++;
        const data = binding.client.userData;
        const reconnection = data?.reconnection;
        if (binding.lingerSinceMs !== null) {
          // Left in combat: its connection is gone already, the entity leaves now.
          binding.lingerSinceMs = null;
        } else if (data && reconnection) {
          // Waiting for a reconnection (which would skip onAuth): end the wait like kickMember;
          // Colyseus then runs onLeave, which has nothing left to do.
          data.kicked = true;
          if ('reject' in reconnection) (reconnection.reject as (reason?: unknown) => void)();
        }
        this.world.cancelTravel(binding.entity); // M6.2
        this.npc.cancel(binding.entity); // M6
        this.quests.cancelUse(binding.entity); // M6.1
        this.despawn(binding, 'shutdown');
      }
      const timeoutMs = this.drainTimeoutMs();
      // M5 (M5.md §6.3 item 9): in-flight inventory transactions settle too (commits are in the
      // DB already; this only lets their results reach the room before the connections close).
      // M7: so do running `hotbar_set` saves.
      const saved = await settledWithin(
        this.nextStep().then(() =>
          Promise.all([
            this.quests.settled().then(() => this.saver.settle()), // M6.1: quest writes first
            this.inventory.drain(),
            this.allHotbarsSettled(),
            this.world.settled(), // M6.2
          ]),
        ),
        timeoutMs,
      );
      if (!saved) {
        this.log.warn(
          { window: window.id, timeoutMs },
          'maintenance drain: final saves did not finish in time',
        );
      }
      for (const client of [...this.clients]) {
        if (client.userData) client.userData.kicked = true;
        this.closeWithError(client, ERROR_CODES.maintenance);
      }
    } catch (err) {
      this.log.error({ err: loggableError(err), window: window.id }, 'maintenance drain failed');
    } finally {
      this.draining = false;
      const ms = Date.now() - started;
      this.deps.metrics.maintenanceDrainDuration.observe(ms);
      this.log.info({ window: window.id, characters, ms }, 'maintenance drain finished');
    }
  }

  /** M5.1: spawned, controlled (not lingering) characters for `event_progress`. */
  private *eventBindings(): Iterable<{
    entity: EntityId;
    characterId: string;
    client: ZoneClient;
  }> {
    for (const binding of this.bindings.values()) {
      if (binding.entity === null || binding.lingerSinceMs !== null) continue;
      if (this.currentBindingOf(binding.entity) !== binding) continue;
      yield { entity: binding.entity, characterId: binding.record.id, client: binding.client };
    }
  }

  /** Telemetry sampling: spawned, controlled (not lingering), alive players with a position. */
  private *livePlayers(): Iterable<TelemetryPlayer> {
    const { world } = this.sim;
    for (const binding of this.bindings.values()) {
      const { entity } = binding;
      if (entity === null || binding.lingerSinceMs !== null || !isAlive(world, entity)) continue;
      if (binding.bot) continue; // M4.19: neither players by area nor the heat map
      const position = world.get(entity, Position);
      if (!position) continue;
      yield { x: position.x, z: position.z, superMode: this.superMode.isActive(entity) };
    }
  }

  private autosave(): void {
    this.world.autosave(); // M6.2: retries discovery rows whose insert failed
    this.quests.autosave(); // M6.1: counters, failed writes, logs that could not be read
    for (const [characterId, binding] of this.bindings) {
      if (binding.entity === null || this.saver.isSaving(characterId)) continue;
      const snapshot = this.liveSnapshotOf(binding);
      if (snapshot) void this.save(binding, snapshot, 'autosave', false);
    }
  }

  /** M6.1 (after the step): stores a level that has just got the XP of a hand-in, with its marks. */
  private saveQuestXp(entity: EntityId): void {
    const binding = this.byEntity.get(entity);
    // Left in the same step: the leave save carried the marks.
    if (!binding || this.bindings.get(binding.record.id) !== binding) return;
    const snapshot = this.liveSnapshotOf(binding);
    if (snapshot) void this.save(binding, snapshot, 'quest', false);
  }

  /** Every save of a character goes through here: a committed one confirms its XP marks (M6.1). */
  private save(
    binding: Binding,
    snapshot: CharacterSnapshot,
    trigger: SaveTrigger,
    leftWorld: boolean,
  ): Promise<number> {
    const { questXp: marks, record } = binding;
    return this.saver.save(record.id, snapshot, trigger, leftWorld, () =>
      marks.confirm(snapshot.questXp ?? []),
    );
  }

  /**
   * The live state of a spawned character to persist (autosave, linger start), or null while it
   * has no entity or position. Keeps the in-room record's progress current as a side effect (a
   * takeover with an older DB record keeps these).
   */
  private liveSnapshotOf(binding: Binding): CharacterSnapshot | null {
    if (binding.entity === null) return null;
    const position = this.sim.world.get(binding.entity, Position);
    if (!position) return null;
    const { hp, mp } = this.savedVitalsOf(binding.entity, binding.record);
    const { level, xp, sp } = this.savedProgressOf(binding.entity, binding.record);
    binding.record = { ...binding.record, level, xp, sp };
    return {
      zoneId: this.deps.zoneId,
      x: position.x,
      z: position.z,
      heading: position.heading,
      hp,
      mp,
      level,
      xp,
      sp,
      ...questXpOf(binding), // M6.1
    };
  }

  /** Sim event handlers must never throw into `sim.step()` (that would abort the tick). */
  private guard(label: string, fn: () => void): void {
    try {
      fn();
    } catch (err) {
      this.log.error({ err, event: label }, 'sim event handler failed');
    }
  }

  // --- messages and ticks --------------------------------------------------------------------

  private handleMessage(client: ZoneClient, type: string | number, payload: unknown): void {
    this.deps.metrics.msgsIn.inc();
    if (!this.withinRateLimit(client, type)) return;
    const parsed = parseClientMessage(type, payload);
    if (!parsed.ok) {
      this.deps.metrics.msgsInvalid.inc();
      this.log.debug(
        { sessionId: client.sessionId, type, issues: parsed.issues },
        'invalid message',
      );
      client.send('error', parsed.error);
      return;
    }
    // M4.7: chat, GM commands, blocks and reports never reach the sim as client commands.
    if (isSocialMessage(parsed)) {
      const member = this.socialMemberOf(client);
      if (member) this.social.handle(member, parsed);
      else if (!this.social.rejectWithoutEntity(client, parsed.type)) {
        this.log.debug({ sessionId: client.sessionId, type }, 'social message without a character');
      }
      return;
    }
    // M7 (ADR 0032): the action bar belongs to the character, not to the sim.
    if (parsed.type === 'hotbar_set') {
      this.handleHotbarSet(client, parsed.data);
      return;
    }
    // Client commands always carry the client's entity: `actor = null` means a trusted system
    // command in the sim (core/commands.ts), so messages of a client that has not spawned yet or
    // was replaced are dropped here and never reach the sim.
    const actor = this.actorOf(client);
    if (actor === null) {
      this.log.debug({ sessionId: client.sessionId, type }, 'message without a spawned entity');
      return;
    }
    // M6.2: `waystone_travel` keeps its `seq` in the room adapter (echoed in `travel_rejected`).
    if (parsed.type === 'waystone_travel') {
      this.world.handleTravel(actor, parsed.data);
      return;
    }
    // M4.5: `move_to {run}` is two commands (set_run, then move_to) in the same tick.
    for (const command of toCommands(parsed, actor)) this.sim.enqueue(command);
  }

  /** The entity a client controls, or null (not spawned yet, or replaced). */
  private actorOf(client: ZoneClient): EntityId | null {
    const characterId = client.userData?.characterId;
    if (characterId === undefined) return null;
    const binding = this.bindings.get(characterId);
    return binding?.client === client ? binding.entity : null;
  }

  // --- M4.7 social host (zone-social.ts) --------------------------------------------------------

  /** Spawned, current, non-lingering bindings that are not being kicked (chat recipients). */
  private socialMembers(): Binding[] {
    const members: Binding[] = [];
    for (const binding of this.bindings.values()) {
      if (this.isSocialLive(binding)) members.push(binding);
    }
    return members;
  }

  private isSocialLive(member: SocialMember): boolean {
    const binding = this.bindings.get(member.record.id);
    return (
      binding === member &&
      binding.entity !== null &&
      binding.lingerSinceMs === null &&
      !binding.client.userData?.moderated
    );
  }

  /** The binding a client plays as a social member, or undefined (not spawned, replaced, kicked). */
  private socialMemberOf(client: ZoneClient): Binding | undefined {
    const characterId = client.userData?.characterId;
    if (characterId === undefined) return undefined;
    const binding = this.bindings.get(characterId);
    if (binding?.client !== client || !this.isSocialLive(binding)) return undefined;
    return binding;
  }

  /**
   * GM teleport (M4.7 §6.3): ends the moved entity's combat intent, then queues `gm.teleport`
   * (the sim command itself stops the path and any M4.6 keyboard steering, `superseded`).
   */
  private enqueueTeleport(member: SocialMember, x: number, z: number): Command {
    const binding = this.bindings.get(member.record.id);
    if (binding) this.clearCombatIntent(binding);
    const command: Command<TeleportPayload> = {
      type: GM_COMMANDS.teleport,
      actor: null,
      payload: { entity: member.entity ?? 0, x, z },
    };
    this.sim.enqueue(command);
    return command;
  }

  /** M4.17: staff travel; `travel.jump` itself ends channel, cast, path, steering and sitting. */
  private enqueueJump(member: SocialMember, waystone: string): Command {
    const binding = this.bindings.get(member.record.id);
    if (binding) this.clearCombatIntent(binding);
    const command: Command<TravelJumpPayload> = {
      type: TRAVEL_COMMANDS.jump,
      actor: null,
      payload: { entity: member.entity ?? 0, to: waystone },
    };
    this.sim.enqueue(command);
    return command;
  }

  /**
   * Moderated leave (ADR 0024 §5): `error` (4009 kick / 4008 ban), then close with CONSENTED;
   * onLeave despawns the character at once with DespawnReason `kicked`.
   */
  private kickMember(member: SocialMember, error: ProtocolError, reason: 'kick' | 'ban'): void {
    const binding = this.bindings.get(member.record.id);
    if (binding !== member) return;
    const data = dataOf(binding.client);
    if (data.moderated) return;
    data.moderated = reason;
    this.superMode.off(member, reason === 'ban' ? 'role_lost' : 'left'); // M4.15
    this.deps.metrics.moderationKicks.inc({ reason });
    const reconnection = data.reconnection;
    this.log.info(
      {
        sessionId: binding.client.sessionId,
        characterId: binding.record.id,
        reason,
        dropped: !!reconnection,
      },
      'connection closed by moderation',
    );
    if (reconnection) {
      // The socket already dropped and waits for a reconnection (which would skip onAuth and its
      // ban check): end the wait instead, like a takeover. Colyseus then runs onLeave, which
      // despawns the character with reason `kicked`; the SDK's reconnect attempt is refused.
      if ('reject' in reconnection) (reconnection.reject as (reason?: unknown) => void)();
      return;
    }
    this.closeWithError(binding.client, error);
  }

  /**
   * M4.19 (ADR 0064): the plan does not want this bot: it leaves at once, also when it lingers after a
   * fight (its connection is gone already).
   */
  private dismissBot(characterId: string): void {
    const binding = this.bindings.get(characterId);
    if (!binding?.bot) return;
    const lingering = binding.lingerSinceMs !== null;
    binding.lingerSinceMs = null;
    // Despawned here and not in onLeave like a kick: closing the socket needs an answer of the other side,
    // and a hung service must not keep its bots in the world.
    this.despawn(binding, 'kicked');
    if (lingering) return;
    const data = dataOf(binding.client);
    data.kicked = true;
    const { reconnection } = data;
    if (reconnection) {
      if ('reject' in reconnection) (reconnection.reject as (reason?: unknown) => void)();
    } else {
      this.closeWithError(binding.client, ERROR_CODES.kicked);
    }
  }

  /** M4.19: puts a bot of a load step near (x, z); the sim finds a walkable spot. */
  private enqueuePlacement(entity: EntityId, x: number, z: number): void {
    const binding = this.byEntity.get(entity);
    if (binding?.bot && this.isSocialLive(binding)) this.enqueueTeleport(binding, x, z);
  }

  /** The `error` a moderated connection gets (GM kick 4009, ban 4008). */
  private moderationErrorOf(reason: 'kick' | 'ban'): ProtocolError {
    return reason === 'ban' ? ERROR_CODES.banned : ERROR_CODES.kicked;
  }

  /** Per-type limits from @ronnage/protocol; excess messages are dropped, not processed. */
  private withinRateLimit(client: ZoneClient, type: string | number): boolean {
    let limiter = this.rateLimiters.get(client);
    if (!limiter) {
      limiter = new MessageRateLimiter();
      this.rateLimiters.set(client, limiter);
    }
    const decision = limiter.take(type);
    if (decision === 'allow') return true;
    this.deps.metrics.msgsRateLimited.inc();
    if (decision === 'reject_notify') {
      this.log.debug({ sessionId: client.sessionId, type }, 'rate limited');
      client.send('error', ERROR_CODES.rate_limited);
    }
    return false;
  }

  private step(): void {
    const { metrics, zoneId } = this.deps;
    const started = performance.now();
    const report = this.sim.step();
    this.handleCommandFailures(report);
    this.handleMovementOutcomes(report);
    this.handleCombatOutcomes(report);
    this.handleSitOutcomes(report); // M4.8
    this.handleSkillOutcomes(report); // M7
    this.superMode.handleTickReport(report); // M4.15: `super_state` before `steer_ack`
    this.social.handleTickReport(report);
    this.inventory.handleTickReport(report); // M5
    this.events.handleTickReport(report); // M5.1
    this.world.handleTickReport(report); // M6.2
    this.npc.handleTickReport(report); // M6: after the inventory deltas of the step
    this.quests.handleTickReport(report); // M6.1: likewise
    this.endLingers();
    this.projectPlayers();
    const mobsAlive = this.projectMobs();
    this.sendVitals();
    this.sendProgress();
    this.sendRunState();
    this.sendSitState(); // M4.8
    this.sendSkillState(); // M7
    this.sendSteerAcks(report.tick); // M4.6
    this.sendCombatEvents(report.tick);
    this.state.tick = report.tick;
    const ended = performance.now();
    metrics.tickDuration.observe({ zone: zoneId }, ended - started);
    this.perf.stepped(ended - started, mobsAlive, ended); // M4.16
    this.bots.stepped(ended - started, ended); // M4.19
    this.staffMap.stepped(ended);
    metrics.comfort.searchTickDuration.observe({ zone: zoneId }, this.profiler.takeSearchMs());
    metrics.entitiesPerZone.set({ zone: zoneId }, this.sim.world.entityCount);
    metrics.aoiCells.set({ zone: zoneId }, aoiStats(this.sim.world).occupiedCells);
    metrics.mobsAlive.set({ zone: zoneId }, mobsAlive);
    this.inventory.afterStep(); // M5
    this.events.afterStep(); // M5.1
    this.world.afterStep(); // M6.2
    this.quests.afterStep(); // M6.1
    // P1.2: wake a drain waiting for this step's despawns, then maintenance and telemetry (a
    // drain started by this tick waits for the next step).
    const waiters = this.stepWaiters;
    this.stepWaiters = [];
    for (const resolve of waiters) resolve();
    const now = Date.now();
    this.maintenance.tick(now);
    this.telemetry?.tick(now);
  }

  /**
   * Copies `spatial.position` and `isMoving` into `state.players`. A field is assigned only when
   * the sim value changed since the last projection: quantised fields read back the dequantised
   * value, so comparing with the Schema field would mark every position dirty every tick.
   */
  private projectPlayers(): void {
    for (const [entity, last] of this.projected) {
      const player = this.state.players.get(playerKey(entity));
      if (!player) continue;
      this.projectEntity(entity, player, last);
      const level = this.levelOf(entity, last.level);
      if (last.level !== level) player.level = last.level = level;
      // M4.8 (M4.8.md §8.4): others see the posture; never true together with `dead`.
      const sitting = isSitting(this.sim.world, entity);
      if (last.sitting !== sitting) player.sitting = last.sitting = sitting;
      // M7 (M7.md §8.2): others see a cast bar and the target of target.
      const { casting, castMs } = castProjectionOf(castingOf(this.sim.world, entity));
      if (last.casting !== casting) player.casting = last.casting = casting;
      if (last.castMs !== castMs) player.castMs = last.castMs = castMs;
      const targetId = this.selectedTargetOf(entity);
      if (last.targetId !== targetId) player.targetId = last.targetId = targetId;
    }
    // Every player of the zone, also those outside a client's AOI.
    this.countPlayers();
  }

  /** Same projection for mobs (M3.md §6); returns the number of living mobs (metric). */
  private projectMobs(): number {
    let alive = 0;
    const { world } = this.sim;
    for (const [entity, last] of this.projectedMobs) {
      const position = world.get(entity, Position);
      const health = world.get(entity, Health);
      const dormant = isDormant(world, entity);
      if (dormant && last.asleep?.position === position && last.asleep?.health === health) {
        if (!last.dead) alive++;
        continue;
      }
      const mob = this.state.mobs.get(mobKey(entity));
      if (mob) {
        this.projectEntity(entity, mob, last);
        // M4.5.md §3.3: whom the mob auto-attacks (target of target, nameplates), 0 = nobody.
        const targetId = autoAttackTargetOf(world, entity) ?? 0;
        if (last.targetId !== targetId) mob.targetId = last.targetId = targetId;
        // M7: mob skills are instant in M7, but the projection is generic.
        const { casting, castMs } = castProjectionOf(castingOf(world, entity));
        if (last.casting !== casting) mob.casting = last.casting = casting;
        if (last.castMs !== castMs) mob.castMs = last.castMs = castMs;
      }
      if (dormant && !last.moving) last.asleep = { position, health };
      else delete last.asleep;
      if (!last.dead) alive++;
    }
    return alive;
  }

  /**
   * Copies position, `isMoving`, `hpPercent` and `Dead` of one entity into its Schema entry,
   * assigning only values that changed since `last`.
   */
  private projectEntity(entity: EntityId, state: ProjectedState, last: Projected): void {
    const { world } = this.sim;
    const position = world.get(entity, Position);
    if (!position) return;
    if (last.x !== position.x) state.x = last.x = position.x;
    if (last.z !== position.z) state.z = last.z = position.z;
    if (last.heading !== position.heading) state.heading = last.heading = position.heading;
    const moving = isMoving(world, entity);
    if (last.moving !== moving) state.moving = last.moving = moving;
    const { hpPct, dead } = this.vitalsOf(entity, last.hpPct);
    if (last.hpPct !== hpPct) state.hpPct = last.hpPct = hpPct;
    if (last.dead !== dead) state.dead = last.dead = dead;
  }

  /** `hpPct` / `dead` of an entity; `fallbackPct` when it has no Health (yet). */
  private vitalsOf(entity: EntityId, fallbackPct: number): { hpPct: number; dead: boolean } {
    const { world } = this.sim;
    const health = world.get(entity, Health);
    const dead = world.has(entity, Dead);
    if (!health) return { hpPct: dead ? 0 : fallbackPct, dead };
    return { hpPct: dead ? 0 : hpPercent(health.hp, health.maxHp), dead };
  }

  /** HP/MP to persist: the live sim values (hp 0 when dead), the record's as a fallback. */
  private savedVitalsOf(entity: EntityId, record: CharacterRecord): { hp: number; mp: number } {
    const { world } = this.sim;
    const health = world.get(entity, Health);
    const mana = world.get(entity, Mana);
    return {
      hp: health ? Math.max(0, Math.round(health.hp)) : record.hp,
      mp: mana ? Math.max(0, Math.round(mana.mp)) : record.mp,
    };
  }

  /** Level/XP/SP to persist: the sim's `progressOf`, the record's as a fallback (M4.md §6). */
  private savedProgressOf(
    entity: EntityId,
    record: CharacterRecord,
  ): { level: number; xp: number; sp: number } {
    const progress = progressOf(this.sim.world, this.sim.content, entity);
    if (!progress) return { level: record.level, xp: record.xp, sp: record.sp };
    return { level: progress.level, xp: progress.xp, sp: progress.sp };
  }

  /** `PlayerState.level` of an entity (uint8): the sim's Level, `fallback` without one. */
  private levelOf(entity: EntityId, fallback: number): number {
    const level = this.sim.world.get(entity, Level)?.level ?? fallback;
    return Math.min(255, Math.max(0, Math.trunc(level)));
  }

  /**
   * A takeover brings the record loaded in its onAuth, which may predate this room's last
   * autosave: progress (level/XP/SP) only grows in M4, so the in-room values win when ahead.
   */
  private newerRecord(current: CharacterRecord, loaded: CharacterRecord): CharacterRecord {
    const ahead =
      current.level > loaded.level || (current.level === loaded.level && current.xp > loaded.xp);
    if (!ahead && current.sp <= loaded.sp) return loaded;
    return {
      ...loaded,
      ...(ahead ? { level: current.level, xp: current.xp } : {}),
      sp: Math.max(current.sp, loaded.sp),
    };
  }

  /**
   * A new client (takeover, reconnection) gets vitals, progress, stats, the run state and the
   * seated state again after the step.
   */
  private resendOwnerState(binding: Binding): void {
    binding.vitalsSent = null;
    binding.progressSent = null;
    binding.statsSent = null;
    binding.runSent = null;
    binding.steerSent = null; // M4.6
    binding.sitSent = null; // M4.8
    binding.skillSent = freshSkillSent(); // M7
    binding.hotbarDirty = true; // M7
  }

  // --- mobs and combat (M3.md §6) -------------------------------------------------------------

  /** A new mob entity: its Schema entry (static fields from the content template). */
  private onMobSpawned(event: SimEvents['spawn.mob_spawned']): void {
    const { entity, templateId, x, z, heading } = event;
    const template = Object.hasOwn(this.deps.content.mobs, templateId)
      ? this.deps.content.mobs[templateId]
      : undefined;
    if (!template) {
      this.log.error({ entity, templateId }, 'mob spawned with an unknown template');
      return;
    }
    const { hpPct, dead } = this.vitalsOf(entity, 100);
    // Invisible to every client until AOI adds it to their views (same tick, post_update).
    this.state.mobs.set(
      mobKey(entity),
      new MobState({
        id: entity,
        templateId,
        nameKey: template.name_key,
        level: Math.min(255, Math.max(0, template.level)),
        model: template.appearance.model,
        color: template.appearance.color,
        scale: template.appearance.scale,
        x,
        z,
        heading,
        moving: false,
        hpPct,
        dead,
        aggressive: template.ai.type === 'aggressive',
        targetId: 0,
        rare: template.rank === 'rare',
        // M7 (protocol v9).
        casting: '',
        castMs: 0,
        // M5.1: set to true by ZoneEvents on `events.mob_spawned` (same tick).
        eventMob: false,
      }),
    );
    this.projectedMobs.set(entity, {
      x,
      z,
      heading,
      moving: false,
      hpPct,
      dead,
      targetId: 0,
      casting: '',
      castMs: 0,
    });
  }

  /** The corpse is gone: deleting the entry removes it from every client's view. */
  private onMobRemoved(event: SimEvents['spawn.mob_removed']): void {
    this.state.mobs.delete(mobKey(event.entity));
    this.projectedMobs.delete(event.entity);
  }

  private onAttackResolved(event: SimEvents['combat.attack_resolved']): void {
    this.combatEvents.push(combatEventOf(event));
    this.deps.metrics.combatEvents.inc({ kind: combatEventKind(event) });
  }

  /** Deaths: metric; a player's owner gets `died` with the killer's name (key). */
  private onDied(event: SimEvents['vitals.died']): void {
    const { world } = this.sim;
    const { entity, killer } = event;
    const isMob = world.has(entity, Mob);
    // M4.19: a bot that died is neither.
    if (isMob || !isBot(world, entity)) {
      this.deps.metrics.deaths.inc({ kind: isMob ? 'mob' : 'player' });
    }
    if (isMob) return;
    const binding = this.currentBindingOf(entity);
    if (!binding) return;
    binding.client.send('died', this.diedMessageOf(killer, event.hazard));
  }

  /** `died {killerId, killerNameKey | killerName}`; a vanished killer keeps only its id. */
  private diedMessageOf(killer: EntityId | null, hazard?: string): DiedMessage {
    const { world, content } = this.sim;
    const message: DiedMessage = { killerId: killer };
    if (hazard !== undefined) message.hazard = hazard; // M4.18
    if (killer !== null) {
      const template = mobTemplateOf(world, content, killer);
      const killerName = this.byEntity.get(killer)?.record.name;
      if (template) message.killerNameKey = template.name_key;
      else if (killerName !== undefined) message.killerName = killerName;
    }
    return message;
  }

  /** Takeover/reconnection of a dead character: the new client gets `died` again (killer name). */
  private resendDied(binding: Binding): void {
    if (binding.entity === null) return;
    const dead = this.sim.world.get(binding.entity, Dead);
    if (dead) binding.client.send('died', this.diedMessageOf(dead.killer, dead.hazard));
  }

  /** Refused `target` / `attack` / `respawn` intents of the last tick -> `combat_rejected`. */
  private handleCombatOutcomes(report: TickReport): void {
    for (const { command, result } of report.commands) {
      if (result.ok || command.actor === null) continue;
      const action = COMBAT_INTENT_ACTIONS.get(command.type);
      if (!action) continue;
      const binding = this.currentBindingOf(command.actor);
      if (!binding) continue;
      const message = combatRejectedMessage(action, result.reason);
      this.deps.metrics.combatRejected.inc({ reason: message.reason });
      if (isStandFirstCombatRefusal(result.reason)) {
        // M4.9 (M4.9.md §6.1): seated and the target is out of reach (would need an approach).
        this.deps.metrics.standFirstRefusals.inc({ intent: 'attack' });
      }
      binding.client.send('combat_rejected', message);
    }
  }

  /**
   * M4.8 (M4.8.md §8.3): `rest.sit` commands of the last tick -> metric
   * `ronnage_sit_requests_total{result}`; refused ones answer `sit_rejected` to the current client
   * (expected game outcomes, not logged as errors).
   */
  private handleSitOutcomes(report: TickReport): void {
    for (const { command, result } of report.commands) {
      if (command.type !== REST_COMMANDS.sit) continue;
      if (result.ok) {
        this.deps.metrics.sitRequests.inc({ result: 'ok' });
        continue;
      }
      const message = sitRejectedMessage(result.reason);
      this.deps.metrics.sitRequests.inc({ result: message.reason });
      if (command.actor === null) continue;
      this.currentBindingOf(command.actor)?.client.send('sit_rejected', message);
    }
  }

  // --- M7: skills, effects, hotbar (M7.md §8.2–§8.4, ADR 0031, ADR 0032) -----------------------

  /**
   * Sim events of skills and effects: owner messages that belong to the moment (`cast`,
   * `cast_end`), the skill entries of `combat_events` (sent AOI-filtered after the step), the
   * "cooldowns changed" marks for the diff after the step, and the M7 metrics.
   */
  private subscribeSkillEvents(): void {
    const { bus } = this.sim;
    const { metrics } = this.deps;
    bus.on('skills.cast_started', (event) =>
      this.guard('skills.cast_started', () => {
        const binding = this.currentBindingOf(event.entity);
        if (!binding) return;
        binding.skillSent.cooldownsDirty = true; // the GCD started with the cast
        binding.client.send('cast', castMessageOf(event));
      }),
    );
    bus.on('skills.cast_ended', (event) =>
      this.guard('skills.cast_ended', () => {
        metrics.skillCasts.inc({ result: event.result });
        if (event.result === 'interrupted') {
          metrics.castInterrupts.inc({ reason: event.reason ?? 'unknown' });
        }
        this.currentBindingOf(event.entity)?.client.send('cast_end', castEndMessageOf(event));
      }),
    );
    // M4.16: sent at once, so it reaches the owner before the `path` planned later in the same step.
    bus.on('skills.approach_started', (event) =>
      this.guard('skills.approach_started', () => {
        this.currentBindingOf(event.entity)?.client.send(
          'skill_approach',
          skillApproachMessageOf(event),
        );
      }),
    );
    bus.on('skills.approach_ended', (event) =>
      this.guard('skills.approach_ended', () => {
        metrics.comfort.skillApproaches.inc({ end: event.end });
        const client = this.currentBindingOf(event.entity)?.client;
        client?.send('skill_approach', skillApproachMessageOf(null));
        if (event.end !== 'refused') return;
        // The command itself was accepted when the walk started; this is its late refusal.
        const { skillId, error = '', seq } = event;
        const message = skillRejectedMessage(skillId, error, seq > 0 ? seq : undefined);
        metrics.skillUses.inc({
          skill: skillLabelOf(skillId, this.deps.content),
          result: message.reason,
        });
        client?.send('skill_rejected', message);
      }),
    );
    bus.on('skills.used', (event) =>
      this.guard('skills.used', () => {
        if (this.sim.world.has(event.entity, Mob)) {
          metrics.mobSkillUses.inc({ skill: skillLabelOf(event.skillId, this.deps.content) });
          return;
        }
        const binding = this.currentBindingOf(event.entity);
        if (binding) binding.skillSent.cooldownsDirty = true;
      }),
    );
    bus.on('skills.hit', (event) =>
      this.guard('skills.hit', () => this.combatEvents.push(skillHitEventOf(event))),
    );
    bus.on('skills.healed', (event) =>
      this.guard('skills.healed', () => this.combatEvents.push(skillHealEventOf(event))),
    );
    bus.on('effects.ticked', (event) =>
      this.guard('effects.ticked', () => this.combatEvents.push(periodicEventOf(event))),
    );
    bus.on('effects.applied', (event) =>
      this.guard('effects.applied', () => metrics.effectsApplied.inc({ kind: event.kind })),
    );
    // `skills.learned` needs no message: the owner gets the new `skills {known}` after the step
    // and the client writes the Deník line from that diff (M7.md §8.2, decision documented there).
  }

  /** The selected target of an entity (`combat.Target`), 0 when none. */
  private selectedTargetOf(entity: EntityId): number {
    return this.sim.world.get(entity, Target)?.entity ?? 0;
  }

  /** M7 review fix (security-1): remembers the running cooldowns of a leaving character. */
  private carryCooldowns(binding: Binding): void {
    const now = this.sim.clock.nowMs;
    this.pruneCarriedCooldowns(now);
    if (binding.entity === null || !this.sim.world.exists(binding.entity)) return;
    const carried = carriedCooldownsOf(cooldownsOf(this.sim.world, binding.entity, now), now);
    if (carried) this.carriedCooldowns.set(binding.record.id, carried);
    else this.carriedCooldowns.delete(binding.record.id);
  }

  /**
   * M7 review fix (security-1): queues `skills.restore_cooldowns` for a freshly spawned entity
   * whose character left with running cooldowns. Enqueued together with `self`, so it runs before
   * any `skill_use` of the new client; the owner gets `cooldowns` after that step.
   */
  private restoreCarriedCooldowns(characterId: string, entity: EntityId): void {
    const now = this.sim.clock.nowMs;
    this.pruneCarriedCooldowns(now);
    const carried = this.carriedCooldowns.get(characterId);
    if (!carried) return;
    this.carriedCooldowns.delete(characterId);
    const command: Command<RestoreCooldownsPayload> = {
      type: SKILLS_COMMANDS.restoreCooldowns,
      actor: entity,
      payload: cooldownSnapshotAt(carried, now),
    };
    this.sim.enqueue(command);
  }

  private pruneCarriedCooldowns(nowMs: number): void {
    for (const [characterId, carried] of this.carriedCooldowns) {
      if (carried.untilMs <= nowMs) this.carriedCooldowns.delete(characterId);
    }
  }

  /** Takeover/reconnection during a cast: the new client gets `cast` with the time left. */
  private resendCast(binding: Binding): void {
    if (binding.entity === null) return;
    const cast = castingOf(this.sim.world, binding.entity);
    if (cast) binding.client.send('cast', resumedCastMessageOf(cast, this.sim.clock.nowMs));
  }

  /** M4.16: reconnection during a walk into the range of a skill: the client shows it again. */
  private resendSkillApproach(binding: Binding): void {
    if (binding.entity === null) return;
    const walk = skillApproachOf(this.sim.world, binding.entity);
    if (walk) binding.client.send('skill_approach', skillApproachMessageOf(walk));
  }

  /**
   * `skills.use` commands of the last tick -> metric `ronnage_skill_uses_total{skill, result}`;
   * refused ones answer `skill_rejected` (with the request's `seq`) to the current client. M4.16:
   * `ok` also covers a walk into range (its refusal comes from `skills.approach_ended`).
   */
  private handleSkillOutcomes(report: TickReport): void {
    const { metrics, content } = this.deps;
    for (const { command, result } of report.commands) {
      if (command.type === SKILLS_COMMANDS.restoreCooldowns && command.actor !== null) {
        // M7 review fix: carried cooldowns are running again; the owner gets a fresh `cooldowns`.
        const binding = result.ok ? this.currentBindingOf(command.actor) : undefined;
        if (binding) binding.skillSent.cooldownsDirty = true;
        continue;
      }
      if (command.type !== SKILLS_COMMANDS.use || command.actor === null) continue;
      const payload = command.payload as Partial<UseSkillPayload>;
      const skill = skillLabelOf(payload.skillId, content);
      if (result.ok) {
        metrics.skillUses.inc({ skill, result: 'ok' });
        continue;
      }
      const skillId = typeof payload.skillId === 'string' ? payload.skillId : '';
      const message = skillRejectedMessage(skillId, result.reason, payload.seq);
      metrics.skillUses.inc({ skill, result: message.reason });
      if (result.reason === SKILLS_ERRORS.held) metrics.standFirstRefusals.inc({ intent: 'skill' });
      this.currentBindingOf(command.actor)?.client.send('skill_rejected', message);
    }
  }

  /**
   * After every step, per owner (M7.md §8.2): `hotbar` when due (spawn, takeover, reconnection),
   * `skills` when the known list changed, `cooldowns` when due or a cooldown / the GCD started,
   * `effects` of the own entity and of the selected target (only while it is in the client's AOI)
   * when their set changed (or the target changed or re-entered the AOI). Lingering characters
   * have no client.
   */
  private sendSkillState(): void {
    const { world, content, clock } = this.sim;
    const now = clock.nowMs;
    for (const binding of this.bindings.values()) {
      const { entity } = binding;
      if (entity === null || binding.lingerSinceMs !== null) continue;
      const sent = binding.skillSent;
      const { client } = binding;
      if (binding.hotbarDirty) {
        binding.hotbarDirty = false;
        client.send('hotbar', hotbarMessageOf(binding.hotbar));
      }
      const known = knownSkillsOf({ world, content }, entity);
      if (knownSkillsChanged(sent.known, known)) {
        sent.known = [...known];
        client.send('skills', skillsMessageOf(known));
      }
      if (sent.cooldownsDirty) {
        sent.cooldownsDirty = false;
        client.send('cooldowns', cooldownsMessageOf(cooldownsOf(world, entity, now)));
      }
      const own = effectsOf(world, entity);
      const ownDigest = effectsDigest(own);
      if (sent.effectsSelf !== ownDigest) {
        sent.effectsSelf = ownDigest;
        const moveFactor = effectFactorsOf(world, entity).moveSpeed;
        client.send('effects', effectsMessageOf(entity, own, now, moveFactor));
      }
      const target = this.selectedTargetOf(entity);
      // Only while the target is in this client's AOI: a selection outlives AOI (and may be made
      // up to `max_target_distance_m` away), which would otherwise feed another player's buffs and
      // debuffs zone-wide. Re-entering the AOI sends the list again (effectsTarget reset).
      if (
        target === 0 ||
        target === entity ||
        !world.exists(target) ||
        !visibleTo(world, entity).includes(target)
      ) {
        sent.effectsTarget = null;
        continue;
      }
      const theirs = effectsOf(world, target);
      const digest = effectsDigest(theirs);
      const last = sent.effectsTarget;
      if (last && last.entity === target && last.digest === digest) continue;
      sent.effectsTarget = { entity: target, digest };
      client.send('effects', effectsMessageOf(target, theirs, now));
    }
  }

  /**
   * `hotbar_set` (ADR 0032 §4): validated and saved one after another per character (a promise
   * chain), validated against the bar as it is when the request's turn comes. Success: the
   * binding's bar changes and the current client gets the whole `hotbar`; a refused set or a failed
   * save answers `hotbar_rejected` (the bar stays as it was).
   */
  private handleHotbarSet(client: ZoneClient, message: HotbarSetMessage): void {
    const { metrics } = this.deps;
    const characterId = client.userData?.characterId;
    const binding = characterId === undefined ? undefined : this.bindings.get(characterId);
    if (characterId === undefined || !binding || binding.client !== client) {
      metrics.hotbarSets.inc({ result: 'invalid' });
      client.send('hotbar_rejected', hotbarRejectedMessage(message.slot, 'invalid'));
      return;
    }
    const previous = this.hotbarChains.get(characterId) ?? Promise.resolve();
    const run = previous.then(() => this.runHotbarSet(binding, message));
    const chain = run.catch(() => {}); // runHotbarSet never rejects; keep the chain safe anyway
    this.hotbarChains.set(characterId, chain);
    void chain.then(() => {
      if (this.hotbarChains.get(characterId) === chain) this.hotbarChains.delete(characterId);
    });
  }

  private async runHotbarSet(binding: Binding, message: HotbarSetMessage): Promise<void> {
    const { metrics, content, hotbars } = this.deps;
    const { record } = binding;
    const answer = (reason: 'ok' | Parameters<typeof hotbarRejectedMessage>[1]) => {
      metrics.hotbarSets.inc({ result: reason });
      // The current connection of the character (a takeover may have happened meanwhile).
      const current = this.bindings.get(record.id) === binding ? binding : undefined;
      if (!current || current.lingerSinceMs !== null) return;
      if (reason === 'ok') current.client.send('hotbar', hotbarMessageOf(current.hotbar));
      else current.client.send('hotbar_rejected', hotbarRejectedMessage(message.slot, reason));
    };
    const result = applyHotbarSet(binding.hotbar, message, record.classId, content);
    if (!result.ok) {
      answer(result.reason);
      return;
    }
    try {
      // `defineZoneRoom` always provides a repository; the fallback keeps a hand-built room safe.
      await (hotbars ?? this.fallbackHotbars).save(record.id, result.slots);
    } catch (err) {
      this.log.error(
        { err: loggableError(err), characterId: record.id, slot: message.slot },
        'saving the hotbar failed',
      );
      answer('unavailable');
      return;
    }
    binding.hotbar = result.slots;
    answer('ok');
  }

  /** Exact HP/MP to each owner whenever they changed since the last `vitals` message. */
  private sendVitals(): void {
    const { world } = this.sim;
    for (const binding of this.bindings.values()) {
      if (binding.entity === null || binding.lingerSinceMs !== null) continue;
      const health = world.get(binding.entity, Health);
      if (!health) continue;
      const mana = world.get(binding.entity, Mana);
      const next: VitalsMessage = {
        hp: health.hp,
        maxHp: health.maxHp,
        mp: mana?.mp ?? 0,
        maxMp: mana?.maxMp ?? 0,
      };
      const last = binding.vitalsSent;
      if (
        last &&
        last.hp === next.hp &&
        last.maxHp === next.maxHp &&
        last.mp === next.mp &&
        last.maxMp === next.maxMp
      ) {
        continue;
      }
      binding.vitalsSent = next;
      binding.client.send('vitals', next);
    }
  }

  /** `progress` / `stats` to each owner whenever they changed since the last message (M4.md §6). */
  private sendProgress(): void {
    const { world, content } = this.sim;
    for (const binding of this.bindings.values()) {
      if (binding.entity === null || binding.lingerSinceMs !== null) continue;
      const progress = progressOf(world, content, binding.entity);
      if (progress) {
        const next = progressMessageOf(progress);
        if (!sameProgress(binding.progressSent, next)) {
          binding.progressSent = next;
          binding.client.send('progress', next);
        }
      }
      // M7 (M7.md §8.2): effective numbers (the sim applies the buffs/debuffs), so a buff updates
      // the character panel.
      const sheet = effectiveStatSheetOf({ world, content }, binding.entity);
      if (sheet) {
        const level = progress?.level ?? world.get(binding.entity, Level)?.level ?? 1;
        const next = statsMessageOf(level, sheet);
        if (!sameStats(binding.statsSent, next)) {
          binding.statsSent = next;
          binding.client.send('stats', next);
        }
      }
    }
  }

  /**
   * `run_state {run, locked}` to each owner whenever it changed since the last message (M4.5.md
   * §3.2; diff-based like `vitals`, so a lockout ending in the sim is pushed without a request).
   */
  private sendRunState(): void {
    const { world, clock } = this.sim;
    for (const binding of this.bindings.values()) {
      if (binding.entity === null || binding.lingerSinceMs !== null) continue;
      const state = runStateOf(world, clock.nowMs, binding.entity);
      if (!state) continue;
      const last = binding.runSent;
      if (last && last.run === state.run && last.locked === state.locked) continue;
      const next: RunStateMessage = { run: state.run, locked: state.locked };
      binding.runSent = next;
      binding.client.send('run_state', next);
    }
  }

  /**
   * M4.8 (M4.8.md §3.2, §8.2): `sit_state {sitting, regenFactor, reason?}` to each owner once after
   * spawn, takeover and reconnection (no reason) and whenever the seated state differs from the
   * last message (reason of the tick's last `rest.sit_changed`). Sitting down and standing up in
   * one tick sends nothing. Lingering characters have no client.
   */
  private sendSitState(): void {
    const { world, content } = this.sim;
    const factor = content.balance.regen.sit_factor;
    for (const binding of this.bindings.values()) {
      if (binding.entity === null || binding.lingerSinceMs !== null) continue;
      const state = restStateOf(world, binding.entity);
      if (!state) continue;
      const last = binding.sitSent;
      if (!shouldSendSitState(last, state.sitting)) continue;
      const reason = last === null ? undefined : this.sitReasons.get(binding.entity);
      const next = sitStateMessage(state.sitting, factor, reason);
      binding.sitSent = next;
      binding.client.send('sit_state', next);
    }
    this.sitReasons.clear();
  }

  /**
   * M4.6 (M4.6.md §8.2, ADR 0022 §5): `steer_ack` to each owner after the first step of a new
   * steering intent, every `STEER_ACK_INTERVAL_TICKS` steps while it runs and when it ends.
   */
  private sendSteerAcks(tick: number): void {
    const { world } = this.sim;
    for (const binding of this.bindings.values()) {
      if (binding.entity === null || binding.lingerSinceMs !== null) continue;
      const state = steerStateOf(world, binding.entity);
      if (!state || !shouldSendSteerAck(binding.steerSent, state)) continue;
      const position = world.get(binding.entity, Position);
      if (!position) continue;
      binding.steerSent = steerAckSentOf(state);
      binding.client.send('steer_ack', steerAckMessage(state, position, tick));
      this.deps.metrics.steerAcks.inc();
    }
  }

  /** One `combat_events` per client with the swings whose `src` or `dst` its AOI contains. */
  private sendCombatEvents(tick: number): void {
    if (this.combatEvents.length === 0) return;
    const events = this.combatEvents;
    this.combatEvents = [];
    const { world } = this.sim;
    for (const binding of this.bindings.values()) {
      if (binding.entity === null || binding.lingerSinceMs !== null) continue;
      const visible = new Set(visibleTo(world, binding.entity));
      const seen = events.filter((e) => visible.has(e.src) || visible.has(e.dst));
      if (seen.length > 0) binding.client.send('combat_events', { tick, events: seen });
    }
  }
}

/** Binds dependencies to a concrete room class (Colyseus instantiates rooms without arguments). */
export function defineZoneRoom(input: ZoneRoomDeps) {
  // M7 (ADR 0032): one bar store per room definition; onAuth and the room share it.
  const withBars: ZoneRoomDeps = input.hotbars
    ? input
    : { ...input, hotbars: createMemoryHotbarRepository() };
  // M6.2 (ADR 0040): likewise one discovery store per room definition.
  const withWorld: ZoneRoomDeps = withBars.discoveries
    ? withBars
    : { ...withBars, discoveries: createMemoryDiscoveryRepository() };
  // M6.1 (ADR 0051): and one quest store.
  const deps: ZoneRoomDeps = withWorld.quests
    ? withWorld
    : { ...withWorld, quests: createMemoryQuestRepository() };
  const registry: ZoneRegistry = { room: null };
  deps.characterGate?.attach(() => registry.room); // M4.11
  return class BoundZoneRoom extends ZoneRoom {
    protected readonly deps = deps;
    protected readonly registry = registry;

    /**
     * Runs during matchmaking, before a seat is reserved, so rejected joins never reach the room
     * (docs/milestones/M1.md §6.1). The result becomes `client.auth`.
     */
    static override onAuth(_token: string, options: unknown, _context: AuthContext) {
      return authenticateZoneJoin(deps, options, registry);
    }
  };
}
