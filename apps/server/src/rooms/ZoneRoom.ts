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
  mobKey,
  parseClientMessage,
  parseJoinOptions,
  playerKey,
  type ProgressMessage,
  PROTOCOL_VERSION,
  type ProtocolError,
  type RunStateMessage,
  type ServerMessages,
  type StatsMessage,
  type VitalsMessage,
} from '@ronnage/protocol';
import {
  aoiStats,
  autoAttackTargetOf,
  COMBAT_COMMANDS,
  type Command,
  createSimulation,
  Dead,
  type DespawnPayload,
  type DespawnReason,
  type EntityId,
  type GameModule,
  GM_COMMANDS,
  Health,
  hpPercent,
  isAlive,
  isAutoAttacked,
  isInCombat,
  isMoving,
  Level,
  LOCOMOTION_COMMANDS,
  Mana,
  Mob,
  mobTemplateOf,
  MOVEMENT_COMMANDS,
  type PopulatePayload,
  Position,
  PRESENCE_COMMANDS,
  progressOf,
  runStateOf,
  type SimEvents,
  type Simulation,
  SPAWN_COMMANDS,
  type SpawnPayload,
  statSheetOf,
  steerStateOf, // M4.6
  type TargetPayload,
  type TeleportPayload,
  type TickReport,
  visibleTo,
} from '@ronnage/sim';
import type { AccessTokenVerifier, EmailVerificationGate } from '../auth/types';
import type { CharacterSaveBarrier } from '../characters/save-barrier';
import type { CharacterRecord, CharacterRepository } from '../characters/types';
import { type Logger, loggableError } from '../logger';
import type { ServerMetrics } from '../metrics';
import type { JoinModerationProfile, ModerationRepository } from '../moderation/types';
import { CharacterSaver, type CharacterSnapshot, type SaveTrigger } from './character-saver';
import {
  autoAttackStartedMessage,
  autoAttackStoppedMessage,
  COMBAT_INTENT_ACTIONS,
  combatEventKind,
  combatEventOf,
  combatRejectedMessage,
} from './combat-messages';
import { toCommands } from './commands';
import {
  MOVEMENT_INTENT_COMMANDS,
  moveRejectedMessage,
  PartialPathTally,
  pathMessage,
  retimedPathMessage,
} from './movement-messages';
import {
  levelUpMessageOf,
  progressMessageOf,
  sameProgress,
  sameStats,
  statsMessageOf,
  xpGainMessageOf,
} from './progress-messages';
import { MAX_MESSAGES_PER_SECOND, MessageRateLimiter } from './rate-limit';
import { createZoneProfiler } from './sim-profiler';
import {
  shouldSendSteerAck,
  type SteerAckSent,
  steerAckMessage,
  steerAckSentOf,
} from './steer-messages'; // M4.6
import { zoneInfoOf } from './zone-info';
import {
  isSocialMessage,
  type SocialMember,
  type SocialState,
  socialStateOf,
  ZoneSocial,
} from './zone-social';
import { MobState, PlayerState, ZoneState } from './zone-state';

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
  /**
   * M4.2 §7.2: held per account from the despawn of a leaving character until its final save
   * settled; `GET /api/characters` waits on it (one instance shared with the HTTP API, app.ts).
   */
  readonly saveBarrier: CharacterSaveBarrier;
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
  /** Fixed sim seed (tests); a random seed is drawn and logged otherwise. */
  readonly seed?: number;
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
}

/** M4.7: default of `ZoneRoomDeps.moderationPollIntervalS` (config MODERATION_POLL_INTERVAL_S). */
const DEFAULT_MODERATION_POLL_INTERVAL_S = 15;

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

/** One character present (or about to be) in this room. */
interface Binding {
  /** The connection currently playing the character (changes on takeover and reconnection). */
  client: ZoneClient;
  readonly accountId: string;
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
   * Combat logout (ADR 0009): sim `nowMs` at which the client left while the character was in
   * combat. The entity stays in the world (attackable, nobody controls it) until it is out of
   * combat or dead, at most `balance.combat.logout_linger_max_s`; then it despawns. Null = played
   * by `client` (or reconnecting).
   */
  lingerSinceMs: number | null;
  /** M4.7: role, mute and blocks of the account (from `client.auth.profile`, kept by ZoneSocial). */
  social: SocialState;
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

/** Player projection: also the level (M4.md §3). */
interface ProjectedPlayer extends Projected {
  level: number;
}

/** Mob projection: also the auto-attack target (M4.5.md §3.3, `MobState.targetId`, 0 = none). */
interface ProjectedMob extends Projected {
  targetId: number;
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
  | 'character_not_found'
  | 'duplicate'
  | 'error';

/**
 * Join authentication (matchmaking phase, before a seat is reserved): join options ->
 * access token -> moderation profile (M4.7: ban -> 4008) -> e-mail verification (M4.1) ->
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
  // An automatic rejoin of a superseded tab/device must not steal the character back from the
  // connection that replaced it (checked again in onJoin, the join may race another one).
  if (resume && registry?.room?.isPlayedLive(character.id)) {
    throw reject('duplicate', ERROR_CODES.kicked_duplicate_login);
  }

  metrics.zoneJoins.inc({ result: 'ok' });
  return { accountId: claims.accountId, character, resume, profile };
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
  /** Swings resolved during the current step, sent AOI-filtered after it (`combat_events`). */
  private combatEvents: CombatEventMessage[] = [];
  /** Despawn commands queued per character whose `player_left` has not happened yet. */
  private readonly pendingDespawns = new Map<string, number>();
  /**
   * Save-barrier releases of the queued despawns, FIFO per character (M4.2 §7.2): released when
   * the leave save settled, or when the despawn failed.
   */
  private readonly leaveHolds = new Map<string, Array<() => void>>();
  /** Partial `movement.started` events of the current step (metric `partial` vs `ok`). */
  private readonly partialPaths = new PartialPathTally();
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

  override onCreate(): void {
    if (this.registry.room && this.registry.room !== this) {
      throw new ServerError(ERROR_CODES.server_error.code, 'zone room already exists');
    }
    this.registry.room = this;
    const { zoneId, content, modules, tickRateHz, logger, characters, metrics } = this.deps;
    const seed = this.deps.seed ?? randomInt(2 ** 31);
    const tickMs = 1000 / tickRateHz;

    this.log = logger.child({ room: this.roomId, zone: zoneId });
    this.saver = new CharacterSaver(characters, metrics, this.log);
    this.appearanceRules = appearanceRulesOf(content);
    this.appearanceOrder = appearanceSlotOrder(this.appearanceRules);
    this.sim = createSimulation({
      modules,
      content,
      seed,
      tickMs,
      profiler: createZoneProfiler(metrics, zoneId),
    });
    this.state = new ZoneState({ zoneId, tick: 0, playerCount: 0 });
    const pollS = this.deps.moderationPollIntervalS ?? DEFAULT_MODERATION_POLL_INTERVAL_S;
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
      },
    );

    this.sim.bus.on('presence.player_entered', (event) =>
      this.guard('presence.player_entered', () => this.onPlayerEntered(event)),
    );
    this.sim.bus.on('presence.player_left', (event) =>
      this.guard('presence.player_left', () => this.onPlayerLeft(event)),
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
    this.sim.bus.on('vitals.died', (event) => this.guard('vitals.died', () => this.onDied(event)));
    this.sim.bus.on('progression.xp_gained', (event) =>
      this.guard('progression.xp_gained', () => {
        this.deps.metrics.xpAwarded.inc(event.xp);
        this.currentBindingOf(event.entity)?.client.send('xp_gain', xpGainMessageOf(event));
      }),
    );
    this.sim.bus.on('progression.leveled_up', (event) =>
      this.guard('progression.leveled_up', () => {
        this.deps.metrics.levelUps.inc();
        this.currentBindingOf(event.entity)?.client.send('level_up', levelUpMessageOf(event));
      }),
    );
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

    this.log.info({ seed, tickRateHz }, 'zone room created');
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

  override onJoin(client: ZoneClient): void {
    const { accountId, character, resume } = authOf(client);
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
    this.deps.metrics.ccu.inc();
    if (resume && this.isPlayedLive(character.id)) {
      // Lost the race against a newer explicit join after onAuth: same answer as in onAuth.
      client.userData.kicked = true;
      this.closeWithError(client, ERROR_CODES.kicked_duplicate_login);
      this.log.info(
        { sessionId: client.sessionId, characterId: character.id },
        'automatic rejoin refused: the character is played by another connection',
      );
      return;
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
      windowS <= 0
    ) {
      return;
    }
    if (this.bindings.get(data.characterId)?.client !== client) return;
    const reconnection = this.allowReconnection(client, windowS);
    // A rejected reconnection (window expired, takeover, disposal) continues with onLeave.
    reconnection.catch(() => {});
    data.reconnection = reconnection;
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
      this.social.sendStatus(binding);
      // The client keeps its UI state across a reconnection, but messages sent while the socket
      // was down are lost: re-announce the current auto-attack and a death.
      client.send('auto_attack', {
        target: autoAttackTargetOf(this.sim.world, binding.entity),
      });
      this.resendDied(binding);
    }
    this.deps.metrics.reconnects.inc();
    this.log.info(
      { sessionId: client.sessionId, characterId: data.characterId },
      'client reconnected',
    );
  }

  override onLeave(client: ZoneClient, code?: number): void {
    this.deps.metrics.ccu.dec();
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
    if (!this.shuttingDown && this.inCombat(binding)) {
      // Combat logout (ADR 0009): no instant escape from a fight by closing the socket.
      binding.lingerSinceMs = this.sim.clock.nowMs;
      // Nobody controls it any more: its own auto-attack ends (it only takes hits now).
      this.clearCombatIntent(binding);
      this.saveLingerStart(binding);
      this.log.info({ characterId: data.characterId }, 'left in combat: lingering');
      return;
    }
    this.despawn(binding, this.shuttingDown ? 'shutdown' : 'leave');
  }

  /**
   * M4.2 §7.2 (finding 7): a character that starts a combat-logout linger is saved at once (level,
   * XP, SP, HP, position), and the account's character list waits for that save. The linger may
   * last up to `logout_linger_max_s`, far longer than `LEAVE_SAVE_WAIT_MS`, and a level-up always
   * comes from a kill, so leaving right after one always lingers. The lingering entity has no
   * auto-attack (cleared above), so its level cannot change before the final despawn save.
   */
  private saveLingerStart(binding: Binding): void {
    const { id } = binding.record;
    const snapshot = this.liveSnapshotOf(binding);
    if (!snapshot) return;
    const release = this.deps.saveBarrier.hold(binding.accountId);
    // leftWorld false: the entity is still in the world; the despawn save marks the real leave.
    void this.saver.save(id, snapshot, 'leave', false).finally(release);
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

  override onBeforeShutdown(): void {
    this.shuttingDown = true;
    super.onBeforeShutdown();
  }

  override async onDispose(): Promise<void> {
    for (const binding of [...this.bindings.values()]) this.despawn(binding, 'shutdown');
    try {
      // Flush queued despawns: `presence.player_left` triggers the final saves.
      this.step();
    } catch (err) {
      this.log.error({ err }, 'final zone step failed');
    }
    await this.saver.settle();
    // Despawns the failed final step never ran: nothing will save them any more (M4.2 §7.2).
    for (const holds of this.leaveHolds.values()) for (const release of holds) release();
    this.leaveHolds.clear();
    this.deps.metrics.entitiesPerZone.remove({ zone: this.deps.zoneId });
    this.deps.metrics.aoiCells.remove({ zone: this.deps.zoneId });
    this.deps.metrics.mobsAlive.remove({ zone: this.deps.zoneId });
    // Released only after the final saves: a successor room must load the saved positions.
    if (this.registry.room === this) this.registry.room = null;
    this.log.info('zone room disposed');
  }

  // --- presence ------------------------------------------------------------------------------

  private spawn(client: ZoneClient, accountId: string, record: CharacterRecord): void {
    const binding: Binding = {
      client,
      accountId,
      record,
      entity: null,
      spawn: null,
      vitalsSent: null,
      progressSent: null,
      statsSent: null,
      runSent: null,
      steerSent: null, // M4.6
      lingerSinceMs: null,
      social: socialStateOf(authOf(client).profile, record.createdAt),
    };
    this.bindings.set(record.id, binding);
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
    this.resendOwnerState(binding);
    this.saver.track(record.id, record.version);
    dataOf(client).entity = binding.entity;
    this.resetView(client, binding.entity);
    if (binding.entity !== null) {
      client.send('self', { entityId: binding.entity });
      this.social.sendStatus(binding);
      this.social.sendWelcome(binding);
      // The new tab starts without a target or an auto-attack: end both in the sim too (next
      // tick; a running attack answers with `auto_attack {target: null, reason: 'command'}`), so
      // the server never fights on for a client that cannot see or stop it. A death is replayed.
      this.clearCombatIntent(binding);
      // M4.6 review fix: the new page's steering `seq` restarts at 0; forget the old intent.
      this.resetSteering(binding);
      this.resendDied(binding);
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
        // M4.3 (spec §6.4, ADR 0015 §5): static, never updated afterwards (not in `projected`).
        appearance: this.appearanceOf(binding?.record.appearance, classId),
      }),
    );
    this.projected.set(entity, { x, z, heading, moving: false, hpPct, dead, level });
    this.state.playerCount = this.state.players.size;

    if (!binding) {
      this.log.error({ characterId, entity }, 'player entered without a pending spawn');
      return;
    }
    binding.entity = entity;
    binding.spawn = null;
    binding.vitalsSent = null;
    binding.progressSent = null;
    binding.statsSent = null;
    binding.runSent = null;
    binding.steerSent = null; // M4.6
    this.byEntity.set(entity, binding);
    if (this.bindings.get(characterId) === binding) {
      dataOf(binding.client).entity = entity;
      binding.client.send('self', { entityId: entity });
      this.social.sendStatus(binding);
      this.social.sendWelcome(binding);
    }
  }

  private onPlayerLeft(event: SimEvents['presence.player_left']): void {
    const { entity, characterId, x, z, heading, reason } = event;
    // Deleting the entry removes it from every client's view.
    this.state.players.delete(playerKey(entity));
    this.projected.delete(entity);
    this.state.playerCount = this.state.players.size;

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
      version: null,
      settledAtMs: null,
    };
    this.recentLeaves.set(characterId, left);
    void this.saver
      .save(
        characterId,
        { zoneId: this.deps.zoneId, x, z, heading, hp, mp, level, xp, sp },
        trigger,
        true,
      )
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

  /** The Schema entry of a player or mob entity (ids are unique across both maps). */
  private projectedStateOf(entity: EntityId): PlayerState | MobState | undefined {
    return this.state.players.get(playerKey(entity)) ?? this.state.mobs.get(mobKey(entity));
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
    this.partialPaths.started(event);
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

  /**
   * Movement intents of the last tick: counts every `move_to` outcome (M4.2: a path cut to the
   * walk limit counts as `partial`, not `ok`) and tells the owner about refused `move_to` / `stop`
   * commands (`move_rejected`, M2.md §6.3).
   */
  private handleMovementOutcomes(report: TickReport): void {
    const { pathSearches } = this.deps.metrics;
    for (const { command, result } of report.commands) {
      if (!MOVEMENT_INTENT_COMMANDS.has(command.type)) continue;
      const rejected = result.ok ? null : moveRejectedMessage(command.payload, result.reason);
      if (command.type === MOVEMENT_COMMANDS.moveTo) {
        const success =
          command.actor === null
            ? 'ok'
            : this.partialPaths.resultOf(command.actor, command.payload);
        pathSearches.inc({ result: rejected ? rejected.reason : success });
      }
      if (!rejected || command.actor === null) continue;
      this.currentBindingOf(command.actor)?.client.send('move_rejected', rejected);
    }
    this.partialPaths.clear();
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

  private autosave(): void {
    for (const [characterId, binding] of this.bindings) {
      if (binding.entity === null || this.saver.isSaving(characterId)) continue;
      const snapshot = this.liveSnapshotOf(binding);
      if (snapshot) void this.saver.save(characterId, snapshot, 'autosave', false);
    }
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
    // Client commands always carry the client's entity: `actor = null` means a trusted system
    // command in the sim (core/commands.ts), so messages of a client that has not spawned yet or
    // was replaced are dropped here and never reach the sim.
    const actor = this.actorOf(client);
    if (actor === null) {
      this.log.debug({ sessionId: client.sessionId, type }, 'message without a spawned entity');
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
    this.social.handleTickReport(report);
    this.endLingers();
    this.projectPlayers();
    const mobsAlive = this.projectMobs();
    this.sendVitals();
    this.sendProgress();
    this.sendRunState();
    this.sendSteerAcks(report.tick); // M4.6
    this.sendCombatEvents(report.tick);
    this.state.tick = report.tick;
    metrics.tickDuration.observe({ zone: zoneId }, performance.now() - started);
    metrics.entitiesPerZone.set({ zone: zoneId }, this.sim.world.entityCount);
    metrics.aoiCells.set({ zone: zoneId }, aoiStats(this.sim.world).occupiedCells);
    metrics.mobsAlive.set({ zone: zoneId }, mobsAlive);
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
    }
    // Every player of the zone, also those outside a client's AOI.
    this.state.playerCount = this.state.players.size;
  }

  /** Same projection for mobs (M3.md §6); returns the number of living mobs (metric). */
  private projectMobs(): number {
    let alive = 0;
    for (const [entity, last] of this.projectedMobs) {
      const mob = this.state.mobs.get(mobKey(entity));
      if (mob) {
        this.projectEntity(entity, mob, last);
        // M4.5.md §3.3: whom the mob auto-attacks (target of target, nameplates), 0 = nobody.
        const targetId = autoAttackTargetOf(this.sim.world, entity) ?? 0;
        if (last.targetId !== targetId) mob.targetId = last.targetId = targetId;
      }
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
   * A new client (takeover, reconnection) gets vitals, progress, stats and the run state again
   * after the step.
   */
  private resendOwnerState(binding: Binding): void {
    binding.vitalsSent = null;
    binding.progressSent = null;
    binding.statsSent = null;
    binding.runSent = null;
    binding.steerSent = null; // M4.6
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
      }),
    );
    this.projectedMobs.set(entity, { x, z, heading, moving: false, hpPct, dead, targetId: 0 });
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
    this.deps.metrics.deaths.inc({ kind: isMob ? 'mob' : 'player' });
    if (isMob) return;
    const binding = this.currentBindingOf(entity);
    if (!binding) return;
    binding.client.send('died', this.diedMessageOf(killer));
  }

  /** `died {killerId, killerNameKey | killerName}`; a vanished killer keeps only its id. */
  private diedMessageOf(killer: EntityId | null): DiedMessage {
    const { world, content } = this.sim;
    const message: DiedMessage = { killerId: killer };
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
    if (dead) binding.client.send('died', this.diedMessageOf(dead.killer));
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
      binding.client.send('combat_rejected', message);
    }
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
      const sheet = statSheetOf(world, binding.entity);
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
export function defineZoneRoom(deps: ZoneRoomDeps) {
  const registry: ZoneRegistry = { room: null };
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
