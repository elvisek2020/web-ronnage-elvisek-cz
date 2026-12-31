import { Client } from '@colyseus/sdk';
import {
  CLIENT_MESSAGE_SCHEMAS,
  COLYSEUS_PATH_PREFIX,
  ERROR_CODES,
  MOVE_REJECT_REASONS,
  PROTOCOL_LIMITS,
  PROTOCOL_VERSION,
  SIT_STAND_FIRST_I18N_KEY,
  ZONE_ROOM_NAME,
  type AutoAttackMessage,
  type EffectsMessage,
  type ServerPerfMessage,
  type ClientMessage,
  type ClientMessageType,
  type CombatEventsMessage,
  type CombatRejectedMessage,
  type DiedMessage,
  type ErrorMessage,
  type InventoryDeltaMessage,
  type InventoryMessage,
  type InventoryRejectedMessage,
  type JoinOptions,
  type LootRejectedMessage,
  type LevelUpMessage,
  type MoveRejectedMessage,
  type QuestCompletedMessage,
  type QuestLogMessage,
  type QuestRejectedMessage,
  type QuestUpdateMessage,
  type RareSightingMessage,
  type QuestUseStateMessage,
  type PathMessage,
  type ProgressMessage,
  type RouteEndedMessage,
  type RunStateMessage,
  type SelfMessage,
  type ServerNoticeMessage,
  type SitRejectedMessage,
  type SitStateMessage,
  type StatsMessage,
  type SteerAckMessage,
  type SuperStateMessage,
  type VitalsMessage,
  type WelcomeMessage,
  type XpGainMessage,
  parseServerNotice,
} from '@ronnage/protocol';
import type { RawRoutes } from '../host/messages';
import {
  isVitalsMessage,
  toAutoAttack,
  toCombatEvents,
  toCombatRejected,
  toDied,
} from './combat-messages';
import { SERVER_UNAVAILABLE_KEY, errorCodeOf, errorKeyForCode } from './errors';
import {
  toInventory,
  toInventoryDelta,
  toInventoryRejected,
  toLootRejected,
} from './inventory-messages';
import { withSimulatedLag } from './lag';
// M6.1: quests.
import {
  toQuestCompleted,
  toQuestLog,
  toQuestRejected,
  toQuestUpdate,
  toQuestUseState,
  toRareSighting,
} from './quest-messages';
import { toLevelUp, toProgress, toStats, toXpGain } from './progress-messages';
import { toSitRejected, toSitState } from './rest-messages';
import { isPathRoute, toRouteEnded } from './route-messages';
import { toEffects } from './skill-messages';
import { toServerPerf } from './perf-messages';
import { SharedPing } from './shared-ping';
import { toSteerAck } from './steer-messages';
import { toSuperState } from './super-messages';

export type ConnectionStatus =
  | { kind: 'connecting' }
  /** The socket dropped; the SDK is reconnecting to the same seat (ADR 0006). */
  | { kind: 'reconnecting' }
  | { kind: 'connected'; serverVersion: string | null }
  /** `retryInMs: null` means the connection ended for good and will not retry (see `onEnd`). */
  | { kind: 'disconnected'; errorKey: string; retryInMs: number | null }
  /**
   * P1.2 (ADR 0026): the zone is closed for maintenance (join refused or closed with 4010, then
   * every failure until a join succeeds). `retryInMs` = delay of the next automatic join attempt,
   * null while an attempt is running. Never final: only 4001 (new deploy) and the other end codes
   * stop the retries.
   */
  | { kind: 'maintenance'; retryInMs: number | null };

/** Why the connection stopped for good; the app decides where to go next. */
export type ConnectionEndReason =
  /** The access token was rejected even after a refresh: log in again. */
  | 'unauthorized'
  /** The character does not exist or belongs to another account: back to the character list. */
  | 'character_not_found'
  /** The same character joined from another tab/device: no auto-rejoin, offer "Vstoupit znovu". */
  | 'kicked_duplicate'
  /** Protocol version mismatch: reload the page. */
  | 'outdated'
  /** M4.1: the account has not confirmed its e-mail (4007): show the "Potvrď e-mail" screen. */
  | 'email_not_verified'
  /** M4.7: the account is banned (4008, join or live): back to the login with `error.banned`. */
  | 'banned'
  /**
   * M4.7: a GM kicked the character (4009): back to the character list with `error.kicked`. G1: a guest without a place
   * (4011, 4012, 4013) ends the same way with his own reason.
   */
  | 'kicked';

export interface ConnectionEnd {
  reason: ConnectionEndReason;
  errorKey: string;
}

/** Join credentials (protocol v2) without the protocol version and the `resume` flag. */
export type JoinCredentials = Omit<JoinOptions, 'protocolVersion' | 'resume' | 'contentHash'>;

/** The subset of the Colyseus SDK room the client uses (keeps the connection testable). */
export interface RoomLike {
  onMessage<T>(type: string, callback: (payload: T) => void): unknown;
  onLeave(callback: (code: number) => void): unknown;
  onDrop(callback: (code: number) => void): unknown;
  onReconnect(callback: () => void): unknown;
  leave(consented?: boolean): Promise<number>;
  send(type: string, payload?: unknown): void;
  /** M4.5: Colyseus protocol-level ping (round trip in ms); absent in test fakes. */
  ping?(callback: (ms: number) => void): void;
  /** How the SDK looks for its seat after a drop (phone only, `ConnectionOptions.handheld`). */
  readonly reconnection?: { maxDelay: number };
  /** The socket under the room (phone only): what to do with one that is silent. */
  readonly connection?: { close(code?: number): void };
}

export interface ClientLike {
  joinOrCreate(roomName: string, options: JoinOptions): Promise<RoomLike>;
}

export interface ConnectionOptions {
  endpoint: string;
  /**
   * Fresh credentials for every join attempt (the access token may have been renewed since the
   * last one). `null` = not logged in any more, which ends the connection as `unauthorized`;
   * a rejection counts as a transient failure and is retried.
   */
  credentials: () => Promise<JoinCredentials | null>;
  /**
   * Called once when a join is rejected with `unauthorized` (4004): renew the access token and
   * resolve true to retry the join with it, false to give up; a rejection means that nobody could
   * say (the server is away), so the connection tries again later.
   */
  refreshCredentials: () => Promise<boolean>;
  onStatus: (status: ConnectionStatus) => void;
  /** The connection stopped for good (it will not retry); `start()` begins anew. */
  onEnd?: (end: ConnectionEnd) => void;
  /** The current room (after a successful join) or null when it is gone. */
  onRoom?: (room: RoomLike | null) => void;
  onWelcome?: (message: WelcomeMessage) => void;
  /** Own entity id in `state.players` (idempotent; sent again after a reconnection). */
  onSelf?: (entityId: number) => void;
  /** The server planned a path for this client's character (owner only, M2). */
  onPath?: (message: PathMessage) => void;
  /** The server refused a `move_to` / `stop` of this client (owner only, M2). */
  onMoveRejected?: (message: MoveRejectedMessage) => void;
  /** Visible swings of the last tick (M3; only called with at least one event). */
  onCombatEvents?: (message: CombatEventsMessage) => void;
  /** Exact HP/MP of the own character (M3). */
  onVitals?: (message: VitalsMessage) => void;
  /** The own auto-attack started or stopped (M3). */
  onAutoAttack?: (message: AutoAttackMessage) => void;
  /** A `target` / `attack` / `respawn` was refused (M3). */
  onCombatRejected?: (message: CombatRejectedMessage) => void;
  /** The own character died (M3). */
  onDied?: (message: DiedMessage) => void;
  /** Level, XP inside the level and SP of the own character (M4). */
  onProgress?: (message: ProgressMessage) => void;
  /** Attributes and derived stats of the own character (M4). */
  onStats?: (message: StatsMessage) => void;
  /** The own character gained XP/SP from a kill (M4). */
  onXpGain?: (message: XpGainMessage) => void;
  /** The own character reached a new level (M4). */
  onLevelUp?: (message: LevelUpMessage) => void;
  /** M4.5: run intent and combat lockout of the own character (ADR 0016). */
  onRunState?: (message: RunStateMessage) => void;
  /** M4.6: authoritative result of a steering intent (ADR 0022, reconciliation). */
  onSteerAck?: (message: SteerAckMessage) => void;
  /** M4.8: seated state of the own character and the regeneration factor (ADR 0025). */
  onSitState?: (message: SitStateMessage) => void;
  /** M4.8: a `sit {sit: true}` of this client was refused (dead, in combat, invalid). */
  onSitRejected?: (message: SitRejectedMessage) => void;
  /** P1.2: validated `server_notice` of the current room (maintenance countdown, close, restart). */
  onServerNotice?: (notice: ServerNoticeMessage) => void;
  /** M5: full own inventory (after `self` and after a server-side resync). */
  onInventory?: (message: InventoryMessage) => void;
  /** M5: one committed change of the own inventory. */
  onInventoryDelta?: (message: InventoryDeltaMessage) => void;
  /** M5: an `item_*` intent was refused. */
  onInventoryRejected?: (message: InventoryRejectedMessage) => void;
  /** M5: a `loot_pickup*` intent was refused. */
  onLootRejected?: (message: LootRejectedMessage) => void;
  /** M4.16: load of the server (staff only). */
  onServerPerf?: (message: ServerPerfMessage) => void;
  /** M7: active effects of the own character or of its current target. */
  onEffects?: (message: EffectsMessage) => void;
  /** M4.15 (ADR 0048): the server gave up the rest of a long walk (combat, no next leg). */
  onRouteEnded?: (message: RouteEndedMessage) => void;
  /** M4.15: the staff test mode of the own character (after `self` for staff, on every change). */
  onSuperState?: (message: SuperStateMessage) => void;
  /** M6.1: quests. */
  onQuestLog?: (message: QuestLogMessage) => void;
  onQuestUpdate?: (message: QuestUpdateMessage) => void;
  onQuestCompleted?: (message: QuestCompletedMessage) => void;
  onQuestRejected?: (message: QuestRejectedMessage) => void;
  onQuestUseState?: (message: QuestUseStateMessage) => void;
  /** M4.18: the rare mob of a running hunt appeared, moved on or is gone. */
  onRareSighting?: (message: RareSightingMessage) => void;
  /** M4.20: messages the features read themselves (`WorldHost.routes`): `onRoom` has listened to the room before. */
  routes?: RawRoutes;
  /**
   * M4.6 dev-only latency simulation (`?lag=<ms>`, `net/lag.ts`): simulated round trip in ms; every
   * outgoing `send` and every incoming room message is delayed by half of it. 0/absent = off.
   */
  simulatedLagMs?: number;
  createClient?: (endpoint: string) => ClientLike;
  /**
   * A phone (docs/modules/client-phone.md „Návrat po zamčení“): it is locked and called all the time, so the way back is looked for faster
   * and `pageSeen` asks whether the socket still lives.
   */
  handheld?: boolean;
  /** Returns [0, 1); jitters reconnect delays so clients do not reconnect in lockstep. */
  random?: () => number;
}

/** Errors that answer a single message and never precede a close (not a disconnect reason). */
const NON_FATAL_ERROR_CODES: ReadonlySet<number> = new Set([
  ERROR_CODES.invalid_message.code,
  ERROR_CODES.rate_limited.code,
]);

const RETRY_BASE_MS = 1_000;
const RETRY_MAX_MS = 15_000;
/** P1.2: base delay between join attempts while the zone is closed for maintenance. */
export const MAINTENANCE_RETRY_MS = 15_000;

/** A phone: the longest wait of the SDK between two tries for the kept seat (its own is 5 s). */
export const HANDHELD_RETRY_MS = 1_000;
/** A phone that is looked at again: a socket that does not answer this long is a dead one. */
export const SILENT_SOCKET_MS = 2_500;
/** As long the server keeps the seat of a lost connection (`RECONNECT_WINDOW_S`); later only a new join helps. */
export const SEAT_KEPT_MS = 20_000;
/** As long it may take the server to notice that the old socket of this phone is dead: until then „somebody else plays“ is this phone itself. */
export const OWN_GHOST_MS = 12_000;
/** `CloseCode.MAY_TRY_RECONNECT` of Colyseus: the SDK takes the socket for lost at once and looks for its seat. */
const MAY_TRY_RECONNECT = 4010;

/** P1.2: 0.8–1.2 × MAINTENANCE_RETRY_MS, so clients do not rejoin in lockstep after maintenance. */
export function maintenanceRetryDelayMs(random: () => number = Math.random): number {
  return Math.round(MAINTENANCE_RETRY_MS * (0.8 + 0.4 * random()));
}

/** Exponential backoff with jitter: attempt 0 waits 0.5-1 s, capped at RETRY_MAX_MS. */
export function retryDelayMs(attempt: number, random: () => number = Math.random): number {
  const ceiling = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** attempt);
  return Math.round(ceiling * (0.5 + random() * 0.5));
}

/** Colyseus endpoint behind the public entrypoint (nginx in prod, Vite proxy in dev). */
export function colyseusEndpoint(origin: string): string {
  return `${origin}${COLYSEUS_PATH_PREFIX}`;
}

/** Shape check of a `path` message (the server is trusted, but a bad message must not crash). */
export function isPathMessage(value: unknown): value is PathMessage {
  if (typeof value !== 'object' || value === null) return false;
  const { seq, tick, speed, points, partial, retimed, route, extended, ride } = value as Record<
    string,
    unknown
  >;
  return (
    Number.isInteger(seq) &&
    // M4.2 (ADR 0012): optional flag of a path cut short of a long detour.
    (partial === undefined || typeof partial === 'boolean') &&
    // M4.5 (ADR 0016): optional flag of a path re-timed after a walk/run switch.
    (retimed === undefined || typeof retimed === 'boolean') &&
    // M4.15 (ADR 0048): the final destination of a long walk, and the next leg of a running one.
    (route === undefined || isPathRoute(route)) &&
    (extended === undefined || typeof extended === 'boolean') &&
    // P1 (ADR 0095): the current of a gully carries the character.
    (ride === undefined || typeof ride === 'boolean') &&
    typeof tick === 'number' &&
    typeof speed === 'number' &&
    Number.isFinite(speed) &&
    speed > 0 &&
    Array.isArray(points) &&
    points.length >= 2 &&
    points.length % 2 === 0 &&
    points.length <= PROTOCOL_LIMITS.maxPathPoints * 2 &&
    points.every((v) => typeof v === 'number' && Number.isFinite(v))
  );
}

/** M4.5: shape check of a `run_state` message (extra fields are dropped). */
export function toRunState(value: unknown): RunStateMessage | null {
  if (typeof value !== 'object' || value === null) return null;
  const { run, locked } = value as Record<string, unknown>;
  return typeof run === 'boolean' && typeof locked === 'boolean' ? { run, locked } : null;
}

/** Shape check of a `move_rejected` message; unknown reasons fall back to `invalid`. */
export function toMoveRejected(value: unknown): MoveRejectedMessage | null {
  if (typeof value !== 'object' || value === null) return null;
  const { seq, reason, i18nKey } = value as Record<string, unknown>;
  if (!Number.isInteger(seq)) return null;
  const known =
    typeof reason === 'string' && Object.hasOwn(MOVE_REJECT_REASONS, reason)
      ? (reason as keyof typeof MOVE_REJECT_REASONS)
      : 'invalid';
  // The text comes from the protocol table, never from the wire. The one exception is the
  // M4.9 "stand up first" marker, which the server sends only as the key of an `immobile` refusal.
  const standFirst = known === 'immobile' && i18nKey === SIT_STAND_FIRST_I18N_KEY;
  return {
    seq: seq as number,
    reason: known,
    i18nKey: standFirst ? SIT_STAND_FIRST_I18N_KEY : MOVE_REJECT_REASONS[known].i18nKey,
  };
}

/** G1: a guest loses his place or gets none: refused at the door, or let go from inside. */
const GUEST_ENDS: readonly [number, ConnectionEndReason][] = [
  [ERROR_CODES.guest_full.code, 'kicked'],
  [ERROR_CODES.guest_closed.code, 'kicked'],
  [ERROR_CODES.guest_idle.code, 'kicked'],
];

/** Join rejections that end the connection instead of being retried. */
const END_BY_JOIN_CODE = new Map<number, ConnectionEndReason>([
  [ERROR_CODES.outdated_client.code, 'outdated'],
  [ERROR_CODES.character_not_found.code, 'character_not_found'],
  // An automatic rejoin was refused: another tab/device plays the character now.
  [ERROR_CODES.kicked_duplicate_login.code, 'kicked_duplicate'],
  // M4.1: the account must confirm its e-mail before joining; retrying cannot help.
  [ERROR_CODES.email_not_verified.code, 'email_not_verified'],
  // M4.7: a banned account cannot join until the ban ends.
  [ERROR_CODES.banned.code, 'banned'],
  ...GUEST_ENDS,
]);

/**
 * M4.7: `error` messages sent right before the server closes the connection for good (live ban
 * from the moderation poll, GM kick). Like a duplicate-login kick, the client ends at once and
 * never auto-rejoins.
 */
const END_BY_ERROR_CODE = new Map<number, ConnectionEndReason>([
  [ERROR_CODES.banned.code, 'banned'],
  [ERROR_CODES.kicked.code, 'kicked'],
  ...GUEST_ENDS,
]);

/**
 * Keeps the client joined to the zone room with one character: joins with fresh credentials,
 * reports status changes and rejoins with backoff. Transient drops are first handled by the SDK's
 * own reconnection. An expired token is refreshed once per join; outdated client, unknown
 * character and a duplicate-login kick end the connection (`onEnd`).
 *
 * Only the join started by `start()` (a user action) is explicit; every automatic rejoin sends
 * `resume: true`, which the server refuses with 4006 while another connection plays the
 * character. So a stale tab or a device waking from sleep ends as `kicked_duplicate` instead of
 * stealing the character back from the newer session (ADR 0006 §4).
 */
export class ZoneConnection {
  private readonly client: ClientLike;
  private readonly random: () => number;
  private room: RoomLike | null = null;
  /** M4.6: what messages go through: the room itself, or its lag-simulating wrapper. */
  private transport: (RoomLike & { dispose?: () => void }) | null = null;
  /** R2.1: the monitor and the marks on the ground ask; null = the room cannot. */
  private pings: SharedPing | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private attempt = 0;
  private stopped = true;
  private serverVersion: string | null = null;
  /**
   * Bumped by every start()/stop()/end. A join that resolves after its generation ended (stop,
   * or stop + start while it was in flight) leaves its room instead of adopting it, so there is
   * never more than one live room or retry loop.
   */
  private generation = 0;
  /**
   * P1.2: maintenance mode (4010 seen, no successful join since). Every failed attempt stays in it
   * and retries after `maintenanceRetryDelayMs` instead of the exponential backoff.
   */
  private maintenance = false;
  /** The SDK is looking for the seat of `room`. */
  private dropped = false;
  /** Epoch ms since when nobody looks at the page. */
  private unseenSinceMs = Date.now();
  /** Epoch ms: until then a 4006 is the own old connection (`OWN_GHOST_MS`). */
  private ghostUntilMs = 0;
  private silence: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly options: ConnectionOptions) {
    const createClient = options.createClient ?? ((endpoint: string) => new Client(endpoint));
    this.client = createClient(options.endpoint);
    this.random = options.random ?? Math.random;
  }

  get active(): boolean {
    return !this.stopped;
  }

  /** True while joined to a room (messages can be sent). */
  get connected(): boolean {
    return this.room !== null;
  }

  /**
   * Sends an intent to the zone room after validating it with the protocol schema (the server
   * validates again). Returns false, sending nothing, when the payload is invalid or there is no
   * room (connecting, reconnecting, stopped).
   */
  send<K extends ClientMessageType>(type: K, payload: ClientMessage<K>): boolean {
    const room = this.transport;
    if (!room || !this.room) return false;
    const schema = CLIENT_MESSAGE_SCHEMAS[type];
    if (!schema) return false;
    const parsed = schema.safeParse(payload);
    if (!parsed.success) return false;
    room.send(type, parsed.data);
    return true;
  }

  /**
   * M4.5: measures the round trip to the server (Colyseus protocol ping, not a room message).
   * Returns false when there is no room or the SDK room cannot ping; the callback may never run
   * when the socket drops meanwhile.
   */
  ping(callback: (ms: number) => void): boolean {
    const room = this.room;
    if (!room || !this.pings) return false;
    this.pings.ask((ms) => {
      if (this.room === room && Number.isFinite(ms) && ms >= 0) callback(ms);
    }, performance.now());
    return true;
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.attempt = 0;
    this.maintenance = false;
    void this.join(++this.generation, false, false);
  }

  /**
   * P1.2: "Zkusit hned" – while a retry is pending (maintenance mode, or a transient disconnect)
   * cancels its timer and joins at once (automatic join, `resume: true`). Otherwise a no-op.
   */
  retryNow(): void {
    if (this.stopped || this.retryTimer === null) return;
    this.clearRetry();
    void this.join(this.generation, false, true);
  }

  /** The page went out of sight, or is looked at again. */
  pageSeen(seen: boolean): void {
    if (seen) this.comeBack(Date.now() - this.unseenSinceMs);
    else this.unseenSinceMs = Date.now();
  }

  /**
   * The player looks at the page again after `awayMs`. On a phone the socket is often dead by then and nobody says so: asks it, and
   * whoever was away longer than the server keeps the seat joins anew at once.
   */
  private comeBack(awayMs: number): void {
    if (this.stopped) return;
    if (this.options.handheld) this.ghostUntilMs = Date.now() + OWN_GHOST_MS;
    if (this.retryTimer !== null || !this.options.handheld) {
      this.retryNow();
      return;
    }
    const room = this.room;
    if (!room) return;
    this.clearSilence();
    if (this.dropped) {
      if (awayMs >= SEAT_KEPT_MS) this.joinAnew(room);
      return;
    }
    this.silence = setTimeout(() => {
      this.silence = null;
      if (this.room !== room) return;
      if (!this.dropped) room.connection?.close(MAY_TRY_RECONNECT);
      if (this.room === room && this.dropped && awayMs >= SEAT_KEPT_MS) this.joinAnew(room);
    }, SILENT_SOCKET_MS);
    if (!this.ping(() => this.clearSilence())) this.clearSilence();
  }

  /** Gives up the seat the SDK is looking for and asks for a new one, never one that somebody else plays (`resume`). */
  private joinAnew(room: RoomLike): void {
    this.setRoom(null);
    void room.leave(true).catch(() => {});
    void this.join(this.generation, false, true);
  }

  /** Consented leave: the server despawns the character at once. */
  async stop(): Promise<void> {
    this.stopped = true;
    this.maintenance = false;
    this.generation++;
    this.clearRetry();
    const room = this.room;
    this.setRoom(null);
    if (room) await room.leave(true);
  }

  private async join(generation: number, authRetried: boolean, resume: boolean): Promise<void> {
    this.options.onStatus(
      this.maintenance ? { kind: 'maintenance', retryInMs: null } : { kind: 'connecting' },
    );
    let credentials: JoinCredentials | null;
    try {
      credentials = await this.options.credentials();
    } catch {
      if (generation === this.generation) this.fail(SERVER_UNAVAILABLE_KEY);
      return;
    }
    if (generation !== this.generation) return;
    if (!credentials) {
      this.end('unauthorized', ERROR_CODES.unauthorized.i18nKey);
      return;
    }

    let room: RoomLike;
    try {
      room = await this.client.joinOrCreate(ZONE_ROOM_NAME, {
        protocolVersion: PROTOCOL_VERSION,
        accessToken: credentials.accessToken,
        characterId: credentials.characterId,
        ...(resume ? { resume: true } : {}),
        // M6: a build with other content (map, items, NPCs) is refused with 4001 like an old one.
        ...(typeof __CONTENT_HASH__ === 'undefined' ? {} : { contentHash: __CONTENT_HASH__ }),
      });
    } catch (error) {
      if (generation !== this.generation) return;
      await this.joinFailed(generation, errorCodeOf(error), authRetried, resume);
      return;
    }
    if (generation !== this.generation) {
      await room.leave(true);
      return;
    }
    this.attempt = 0;
    this.maintenance = false;
    this.ghostUntilMs = 0;
    if (this.options.handheld && room.reconnection) room.reconnection.maxDelay = HANDHELD_RETRY_MS;
    const lag = this.options.simulatedLagMs ?? 0;
    const transport = lag > 0 ? withSimulatedLag(room, lag) : room;
    this.watch(room, transport);
    this.setRoom(room, transport);
    for (const [type, hear] of this.options.routes ?? []) {
      transport.onMessage(type, (message: unknown) => {
        if (this.room === room) hear(message);
      });
    }
    this.options.onStatus({ kind: 'connected', serverVersion: this.serverVersion });
  }

  private async joinFailed(
    generation: number,
    code: unknown,
    authRetried: boolean,
    resume: boolean,
  ) {
    if (code === ERROR_CODES.unauthorized.code) {
      // The access token expired between credentials() and the join: renew it once.
      let renewed: boolean;
      try {
        renewed = !authRetried && (await this.options.refreshCredentials());
      } catch {
        // Nobody could say whether the session still holds: no reason to sign anybody out.
        if (generation === this.generation) this.fail(SERVER_UNAVAILABLE_KEY);
        return;
      }
      if (generation !== this.generation) return;
      if (renewed) await this.join(generation, true, resume);
      else this.end('unauthorized', ERROR_CODES.unauthorized.i18nKey);
      return;
    }
    if (
      code === ERROR_CODES.kicked_duplicate_login.code &&
      resume &&
      Date.now() < this.ghostUntilMs
    ) {
      this.fail(SERVER_UNAVAILABLE_KEY);
      return;
    }
    const reason = typeof code === 'number' ? END_BY_JOIN_CODE.get(code) : undefined;
    if (reason) this.end(reason, errorKeyForCode(code));
    // P1.2: the zone is closed for maintenance (fail() keeps maintenance mode for other errors).
    else if (code === ERROR_CODES.maintenance.code) this.enterMaintenance();
    else this.fail(errorKeyForCode(code));
  }

  /** `room` identifies the connection; messages are read through `io` (M4.6: maybe lagged). */
  private watch(room: RoomLike, io: RoomLike): void {
    let serverError: ErrorMessage | null = null;
    const current = () => this.room === room;

    io.onMessage('welcome', (message: WelcomeMessage) => {
      if (!current()) return;
      this.serverVersion = message.serverVersion;
      this.options.onWelcome?.(message);
      this.options.onStatus({ kind: 'connected', serverVersion: message.serverVersion });
    });
    io.onMessage('self', (message: SelfMessage) => {
      if (current()) this.options.onSelf?.(message.entityId);
    });
    io.onMessage('path', (message: unknown) => {
      if (current() && isPathMessage(message)) this.options.onPath?.(message);
    });
    io.onMessage('move_rejected', (message: unknown) => {
      const rejected = current() ? toMoveRejected(message) : null;
      if (rejected) this.options.onMoveRejected?.(rejected);
    });
    io.onMessage('combat_events', (message: unknown) => {
      const events = current() ? toCombatEvents(message) : null;
      if (events && events.events.length > 0) this.options.onCombatEvents?.(events);
    });
    io.onMessage('vitals', (message: unknown) => {
      if (current() && isVitalsMessage(message)) this.options.onVitals?.(message);
    });
    io.onMessage('auto_attack', (message: unknown) => {
      const parsed = current() ? toAutoAttack(message) : null;
      if (parsed) this.options.onAutoAttack?.(parsed);
    });
    io.onMessage('combat_rejected', (message: unknown) => {
      const parsed = current() ? toCombatRejected(message) : null;
      if (parsed) this.options.onCombatRejected?.(parsed);
    });
    io.onMessage('died', (message: unknown) => {
      const parsed = current() ? toDied(message) : null;
      if (parsed) this.options.onDied?.(parsed);
    });
    io.onMessage('progress', (message: unknown) => {
      const parsed = current() ? toProgress(message) : null;
      if (parsed) this.options.onProgress?.(parsed);
    });
    io.onMessage('stats', (message: unknown) => {
      const parsed = current() ? toStats(message) : null;
      if (parsed) this.options.onStats?.(parsed);
    });
    io.onMessage('xp_gain', (message: unknown) => {
      const parsed = current() ? toXpGain(message) : null;
      if (parsed) this.options.onXpGain?.(parsed);
    });
    io.onMessage('level_up', (message: unknown) => {
      const parsed = current() ? toLevelUp(message) : null;
      if (parsed) this.options.onLevelUp?.(parsed);
    });
    io.onMessage('run_state', (message: unknown) => {
      const parsed = current() ? toRunState(message) : null;
      if (parsed) this.options.onRunState?.(parsed);
    });
    io.onMessage('steer_ack', (message: unknown) => {
      const parsed = current() ? toSteerAck(message) : null;
      if (parsed) this.options.onSteerAck?.(parsed);
    });
    io.onMessage('sit_state', (message: unknown) => {
      const parsed = current() ? toSitState(message) : null;
      if (parsed) this.options.onSitState?.(parsed);
    });
    io.onMessage('sit_rejected', (message: unknown) => {
      const parsed = current() ? toSitRejected(message) : null;
      if (parsed) this.options.onSitRejected?.(parsed);
    });
    io.onMessage('server_notice', (message: unknown) => {
      const parsed = current() ? parseServerNotice(message) : null;
      if (parsed) this.options.onServerNotice?.(parsed);
    });
    // M5 (protocol v9): inventory and loot owner messages.
    io.onMessage('inventory', (message: unknown) => {
      const parsed = current() ? toInventory(message) : null;
      if (parsed) this.options.onInventory?.(parsed);
    });
    io.onMessage('inventory_delta', (message: unknown) => {
      const parsed = current() ? toInventoryDelta(message) : null;
      if (parsed) this.options.onInventoryDelta?.(parsed);
    });
    io.onMessage('inventory_rejected', (message: unknown) => {
      const parsed = current() ? toInventoryRejected(message) : null;
      if (parsed) this.options.onInventoryRejected?.(parsed);
    });
    io.onMessage('loot_rejected', (message: unknown) => {
      const parsed = current() ? toLootRejected(message) : null;
      if (parsed) this.options.onLootRejected?.(parsed);
    });
    const relay = <T>(
      type: string,
      parse: (value: unknown) => T | null,
      handler?: (m: T) => void,
    ) =>
      io.onMessage(type, (message: unknown) => {
        const parsed = current() ? parse(message) : null;
        if (parsed) handler?.(parsed);
      });
    relay('server_perf', toServerPerf, this.options.onServerPerf);
    relay('effects', toEffects, this.options.onEffects);
    // M4.15 (protocol v10): long walks and the staff test mode.
    relay('route_ended', toRouteEnded, this.options.onRouteEnded);
    relay('super_state', toSuperState, this.options.onSuperState);
    // M6.1: quests.
    relay('quest_log', toQuestLog, this.options.onQuestLog);
    relay('quest_update', toQuestUpdate, this.options.onQuestUpdate);
    relay('quest_completed', toQuestCompleted, this.options.onQuestCompleted);
    relay('quest_rejected', toQuestRejected, this.options.onQuestRejected);
    relay('quest_use_state', toQuestUseState, this.options.onQuestUseState);
    // M4.18: rare hunts.
    relay('rare_sighting', toRareSighting, this.options.onRareSighting);
    // Not lagged (M4.6): the reason of a close must be known before the (undelayed) leave.
    room.onMessage('error', (message: ErrorMessage) => {
      // Rate-limit and invalid-message errors are answers to single messages, not the reason the
      // connection ends: keep only errors that come right before the server closes the socket.
      if (!NON_FATAL_ERROR_CODES.has(message.code)) serverError = message;
      if (current() && message.code === ERROR_CODES.kicked_duplicate_login.code) {
        // Another tab/device took over the character. Leave with consent so the SDK does not
        // auto-reconnect into the seat that now belongs to the other connection.
        this.setRoom(null);
        this.end('kicked_duplicate', message.i18nKey);
        void room.leave(true).catch(() => {});
      }
      const moderated = END_BY_ERROR_CODE.get(message.code);
      if (current() && moderated) {
        this.setRoom(null);
        this.end(moderated, errorKeyForCode(message.code));
        void room.leave(true).catch(() => {});
      }
    });
    room.onDrop(() => {
      if (!current()) return;
      if (serverError?.code === ERROR_CODES.maintenance.code) {
        // P1.2: the server announced the close (maintenance or SIGTERM): reconnecting to the seat
        // cannot work. Leaving from the drop ends the SDK's reconnection at once (no frame reaches
        // the server, the socket is gone) and the maintenance retries take over.
        this.setRoom(null);
        this.enterMaintenance();
        void room.leave(true).catch(() => {});
        return;
      }
      this.dropped = true;
      this.options.onStatus({ kind: 'reconnecting' });
    });
    room.onReconnect(() => {
      if (current()) {
        this.dropped = false;
        this.options.onStatus({ kind: 'connected', serverVersion: this.serverVersion });
      }
    });
    // Close codes here are Colyseus' own (e.g. 4001 = server shutdown), not protocol error codes;
    // the reason for an application-level kick arrives first as an `error` message.
    room.onLeave(() => {
      if (!current()) return;
      this.setRoom(null);
      if (serverError?.code === ERROR_CODES.outdated_client.code) {
        this.end('outdated', serverError.i18nKey);
      } else if (serverError?.code === ERROR_CODES.maintenance.code) {
        // P1.2: `error` 4010 came right before the close: transient, retry until the zone reopens.
        this.enterMaintenance();
      } else {
        this.fail(serverError?.i18nKey ?? SERVER_UNAVAILABLE_KEY);
      }
    });
  }

  private setRoom(room: RoomLike | null, transport: RoomLike | null = room): void {
    if (this.room === room) return;
    // M4.6: calls still queued by the lag simulation belong to the old room.
    this.transport?.dispose?.();
    this.room = room;
    this.dropped = false;
    this.clearSilence();
    this.transport = transport;
    this.pings = transport?.ping ? new SharedPing((answer) => transport.ping?.(answer)) : null;
    this.options.onRoom?.(room);
  }

  /** Transient failure: report and rejoin with backoff. */
  private fail(errorKey: string): void {
    if (this.stopped) return;
    // P1.2: while the server is down for maintenance (restarting, network gone) keep waiting.
    if (this.maintenance) {
      this.enterMaintenance();
      return;
    }
    const retryInMs = retryDelayMs(this.attempt++, this.random);
    const generation = this.generation;
    this.options.onStatus({ kind: 'disconnected', errorKey, retryInMs });
    this.clearRetry();
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      // Automatic rejoin: never takes the character from a connection that plays it now.
      void this.join(generation, false, true);
    }, retryInMs);
  }

  /**
   * P1.2: the zone is closed for maintenance (4010): report it and try an automatic join after
   * ~15 s; stays in this mode until a join succeeds or the connection ends/stops.
   */
  private enterMaintenance(): void {
    if (this.stopped) return;
    this.maintenance = true;
    const retryInMs = maintenanceRetryDelayMs(this.random);
    const generation = this.generation;
    this.options.onStatus({ kind: 'maintenance', retryInMs });
    this.clearRetry();
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.join(generation, false, true);
    }, retryInMs);
  }

  /** Final failure: stop retrying and let the app decide. */
  private end(reason: ConnectionEndReason, errorKey: string): void {
    if (this.stopped) return;
    this.maintenance = false;
    this.stopped = true;
    this.generation++;
    this.clearRetry();
    this.options.onStatus({ kind: 'disconnected', errorKey, retryInMs: null });
    this.options.onEnd?.({ reason, errorKey });
  }

  private clearSilence(): void {
    if (this.silence) clearTimeout(this.silence);
    this.silence = null;
  }

  private clearRetry(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }
}
