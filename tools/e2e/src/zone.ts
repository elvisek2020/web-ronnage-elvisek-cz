/** Zone room connections of the E2E run (@colyseus/sdk through the public `/ws` prefix). */
import { Client, type Room } from '@colyseus/sdk';
import {
  COLYSEUS_PATH_PREFIX,
  type BlockListMessage,
  type ChatMessage,
  type ChatPayload,
  type ChatRejectedMessage,
  type ChatStatusMessage,
  type GmCommandPayload,
  type GmResultMessage,
  type ReportCategory,
  type SocialResultMessage,
  type SystemMessage,
  PROTOCOL_VERSION,
  ZONE_ROOM_NAME,
  mobKey,
  playerKey,
  type AutoAttackMessage,
  type CombatEventMessage,
  type CombatEventsMessage,
  type CombatRejectedMessage,
  type DiedMessage,
  type ErrorMessage,
  type LevelUpMessage,
  type MobStateView,
  type MoveRejectedMessage,
  type PathMessage,
  type PlayerStateView,
  type ProgressMessage,
  type RunStateMessage,
  type StatsMessage,
  STEER_HEARTBEAT_MS,
  type SteerAckMessage,
  type SteerMessage,
  type VitalsMessage,
  type SelfMessage,
  type WelcomeMessage,
  type XpGainMessage,
  type ZoneStateView,
} from '@ronnage/protocol';
import { E2eError, describeError, waitFor, withTimeout } from './assert';
import { TIMEOUTS } from './config';

/** Join options as sent on the wire; `unknown` fields let the scenario send invalid ones on purpose. */
export type RawJoinOptions = Record<string, unknown>;

export function joinOptions(accessToken: string, characterId: string): RawJoinOptions {
  return { protocolVersion: PROTOCOL_VERSION, accessToken, characterId };
}

/** One entry of `ZoneClient.chatLog` (M4.7). */
export type ChatLogEntry =
  { kind: 'message'; message: ChatMessage } | { kind: 'rejected'; message: ChatRejectedMessage };

/** One live zone connection plus everything the server told it. */
export class ZoneClient {
  welcome: WelcomeMessage | undefined;
  /** Own entity id from the latest `self` message. */
  self: number | undefined;
  readonly errors: ErrorMessage[] = [];
  /** `path` answers to this client's `move_to` (M2), in arrival order. */
  readonly paths: PathMessage[] = [];
  /** `move_rejected` answers to this client's `move_to` / `stop` (M2), in arrival order. */
  readonly moveRejections: MoveRejectedMessage[] = [];
  /** Every `combat_events` entry this client saw (M3), in arrival order. */
  readonly combatEvents: CombatEventMessage[] = [];
  /** `Date.now()` of the last `combat_events` entry with the own entity as `src` or `dst` (M4). */
  lastOwnCombatAt: number | undefined;
  /** Latest `vitals` (own exact HP/MP, M3) and how many arrived. */
  vitals: VitalsMessage | undefined;
  vitalsCount = 0;
  /** `auto_attack` starts/stops of the own character (M3). */
  readonly autoAttacks: AutoAttackMessage[] = [];
  /** `combat_rejected` answers (M3). */
  readonly combatRejections: CombatRejectedMessage[] = [];
  /** `died` messages of the own character (M3). */
  readonly deaths: DiedMessage[] = [];
  /** Every `vitals` message in arrival order (M4: the refill right after a level-up). */
  readonly vitalsLog: VitalsMessage[] = [];
  /** Latest `progress` (M4) and every one in arrival order. */
  progress: ProgressMessage | undefined;
  readonly progressLog: ProgressMessage[] = [];
  /** Latest `stats` (M4) and how many arrived. */
  stats: StatsMessage | undefined;
  statsCount = 0;
  /** `xp_gain` messages of the own character (M4). */
  readonly xpGains: XpGainMessage[] = [];
  /**
   * `level_up` messages (M4) with the lengths of `vitalsLog` / `combatEvents` / `progressLog` at
   * their arrival, so a check can look at what came right after.
   */
  readonly levelUps: {
    message: LevelUpMessage;
    vitalsAt: number;
    combatEventsAt: number;
    progressAt: number;
  }[] = [];
  /** M4.5: every `run_state` (own run intent and combat lockout) in arrival order, and the latest. */
  readonly runStates: RunStateMessage[] = [];
  runState: RunStateMessage | undefined;
  /** M4.6: every `steer_ack` (owner-only steering reconciliation) in arrival order. */
  readonly steerAcks: SteerAckMessage[] = [];
  /** M4.6: the steering message repeated as heartbeat, while one runs. */
  private steerTimer: ReturnType<typeof setInterval> | undefined;
  /**
   * M4.7: `chat_message` and `chat_rejected` in one arrival-ordered log, so a check can find the
   * answer to its own `chat` (the first echo or rejection after the send).
   */
  readonly chatLog: ChatLogEntry[] = [];
  /** M4.7: every `chat_status` (role, mute) in arrival order, and the latest. */
  readonly chatStatuses: ChatStatusMessage[] = [];
  chatStatus: ChatStatusMessage | undefined;
  /** M4.7: `system_msg` lines (announce, mute notices, welcome) in arrival order. */
  readonly systemMessages: SystemMessage[] = [];
  /** M4.7: `gm_result`, `social_result` and `block_list` messages in arrival order. */
  readonly gmResults: GmResultMessage[] = [];
  readonly socialResults: SocialResultMessage[] = [];
  readonly blockLists: BlockListMessage[] = [];
  /** Close code once the room has left. */
  leftWith: number | undefined;
  private seq = 0;

  constructor(
    readonly label: string,
    readonly room: Room,
  ) {
    room.onMessage('welcome', (message: WelcomeMessage) => {
      this.welcome = message;
    });
    room.onMessage('self', (message: SelfMessage) => {
      this.self = message.entityId;
    });
    room.onMessage('error', (message: ErrorMessage) => {
      this.errors.push(message);
    });
    room.onMessage('path', (message: PathMessage) => {
      this.paths.push(message);
    });
    room.onMessage('move_rejected', (message: MoveRejectedMessage) => {
      this.moveRejections.push(message);
    });
    room.onMessage('combat_events', (message: CombatEventsMessage) => {
      this.combatEvents.push(...message.events);
      if (message.events.some((e) => e.src === this.self || e.dst === this.self)) {
        this.lastOwnCombatAt = Date.now();
      }
    });
    room.onMessage('vitals', (message: VitalsMessage) => {
      this.vitals = message;
      this.vitalsCount++;
      this.vitalsLog.push(message);
    });
    room.onMessage('progress', (message: ProgressMessage) => {
      this.progress = message;
      this.progressLog.push(message);
    });
    room.onMessage('stats', (message: StatsMessage) => {
      this.stats = message;
      this.statsCount++;
    });
    room.onMessage('xp_gain', (message: XpGainMessage) => {
      this.xpGains.push(message);
    });
    room.onMessage('level_up', (message: LevelUpMessage) => {
      this.levelUps.push({
        message,
        vitalsAt: this.vitalsLog.length,
        combatEventsAt: this.combatEvents.length,
        progressAt: this.progressLog.length,
      });
    });
    room.onMessage('auto_attack', (message: AutoAttackMessage) => {
      this.autoAttacks.push(message);
    });
    room.onMessage('combat_rejected', (message: CombatRejectedMessage) => {
      this.combatRejections.push(message);
    });
    room.onMessage('died', (message: DiedMessage) => {
      this.deaths.push(message);
    });
    room.onMessage('run_state', (message: RunStateMessage) => {
      this.runState = message;
      this.runStates.push(message);
    });
    room.onMessage('steer_ack', (message: SteerAckMessage) => {
      this.steerAcks.push(message);
    });
    room.onMessage('chat_message', (message: ChatMessage) => {
      this.chatLog.push({ kind: 'message', message });
    });
    room.onMessage('chat_rejected', (message: ChatRejectedMessage) => {
      this.chatLog.push({ kind: 'rejected', message });
    });
    room.onMessage('chat_status', (message: ChatStatusMessage) => {
      this.chatStatus = message;
      this.chatStatuses.push(message);
    });
    room.onMessage('system_msg', (message: SystemMessage) => {
      this.systemMessages.push(message);
    });
    room.onMessage('gm_result', (message: GmResultMessage) => {
      this.gmResults.push(message);
    });
    room.onMessage('social_result', (message: SocialResultMessage) => {
      this.socialResults.push(message);
    });
    room.onMessage('block_list', (message: BlockListMessage) => {
      this.blockLists.push(message);
    });
    room.onLeave((code: number) => {
      this.leftWith = code;
      this.stopSteerHeartbeat();
    });
  }

  /** Received chat lines (no rejections), in arrival order. */
  chatMessages(): ChatMessage[] {
    const list: ChatMessage[] = [];
    for (const entry of this.chatLog) if (entry.kind === 'message') list.push(entry.message);
    return list;
  }

  /** Sends `chat` (M4.7: say / zone / whisper). */
  chat(payload: ChatPayload): void {
    this.room.send('chat', payload);
  }

  /** Sends `gm_command` (M4.7, limit 2/s). */
  gm(payload: GmCommandPayload): void {
    this.room.send('gm_command', payload);
  }

  /** Sends `block` / `unblock` (M4.7). */
  block(name: string): void {
    this.room.send('block', { name });
  }

  unblock(name: string): void {
    this.room.send('unblock', { name });
  }

  /** Sends `report_player` (M4.7). */
  reportPlayer(name: string, category: ReportCategory, note?: string): void {
    this.room.send(
      'report_player',
      note === undefined ? { name, category } : { name, category, note },
    );
  }

  get state(): ZoneStateView | undefined {
    return this.room.state as ZoneStateView | undefined;
  }

  players(): PlayerStateView[] {
    const list: PlayerStateView[] = [];
    this.state?.players?.forEach((player) => list.push(player));
    return list.sort((a, b) => a.id - b.id);
  }

  player(entityId: number): PlayerStateView | undefined {
    return this.state?.players?.get(playerKey(entityId));
  }

  /** Mobs in this client's view (M3), ascending by id. */
  mobs(): MobStateView[] {
    const list: MobStateView[] = [];
    this.state?.mobs?.forEach((mob) => list.push(mob));
    return list.sort((a, b) => a.id - b.id);
  }

  mob(entityId: number): MobStateView | undefined {
    return this.state?.mobs?.get(mobKey(entityId));
  }

  /**
   * Sends `move_to` with a fresh `seq` (1, 2, … per connection) and returns that seq. M4.5: `run`
   * given = the run intent of this click (`move_to.run`); absent = keep the server's intent.
   */
  moveTo(x: number, z: number, run?: boolean): number {
    this.seq = (this.seq + 1) >>> 0;
    this.room.send(
      'move_to',
      run === undefined ? { x, z, seq: this.seq } : { x, z, seq: this.seq, run },
    );
    return this.seq;
  }

  /** Sends `set_run` (M4.5: run intent, limit 4/s). */
  setRun(run: boolean): void {
    this.room.send('set_run', { run });
  }

  /** Sends `attack` with a fresh `seq` from the same counter as `move_to` (M3) and returns it. */
  attack(entityId: number): number {
    this.seq = (this.seq + 1) >>> 0;
    this.room.send('attack', { entityId, seq: this.seq });
    return this.seq;
  }

  /** Sends `stop` with a fresh `seq` (cancels walking and the auto-attack) and returns it. */
  stop(): number {
    this.seq = (this.seq + 1) >>> 0;
    this.room.send('stop', { seq: this.seq });
    return this.seq;
  }

  /**
   * M4.6: sends `steer {angle, seq, run?}` with a fresh `seq` from the shared counter and returns
   * the seq. Unless `heartbeat` is false, a non-null intent is repeated every `STEER_HEARTBEAT_MS`
   * (same payload, like the client) until the next `steer` or `stopSteerHeartbeat()`.
   */
  steer(angle: number | null, options: { run?: boolean; heartbeat?: boolean } = {}): number {
    this.stopSteerHeartbeat();
    this.seq = (this.seq + 1) >>> 0;
    const message: SteerMessage =
      options.run === undefined
        ? { angle, seq: this.seq }
        : { angle, seq: this.seq, run: options.run };
    this.room.send('steer', message);
    if (angle !== null && options.heartbeat !== false) {
      this.steerTimer = setInterval(() => this.room.send('steer', message), STEER_HEARTBEAT_MS);
    }
    return this.seq;
  }

  /** M4.6: sends a raw `steer` message (repeats of an old seq, rate-limit floods). */
  sendSteer(message: SteerMessage): void {
    this.room.send('steer', message);
  }

  /** M4.6: stops repeating the current steering intent (the server ends it after the timeout). */
  stopSteerHeartbeat(): void {
    if (this.steerTimer !== undefined) clearInterval(this.steerTimer);
    this.steerTimer = undefined;
  }

  /** Sends `target` (M3; null clears the selection). */
  target(entityId: number | null): void {
    this.room.send('target', { entityId });
  }

  /** Sends `respawn` (M3). */
  respawn(): void {
    this.room.send('respawn', {});
  }

  /** Compact description of the visible players for error messages. */
  describe(): string {
    const players = this.players().map(
      (p) => `#${p.id} ${p.name} ${p.classId} @(${p.x.toFixed(2)}, ${p.z.toFixed(2)})`,
    );
    return `${this.label} sees ${players.length} player(s)${players.length ? `: ${players.join('; ')}` : ''}`;
  }

  /** Waits for `welcome` and `self` (both sent right after the join / first tick). */
  async ready(): Promise<{ welcome: WelcomeMessage; self: number }> {
    const welcome = await waitFor(
      `${this.label} receives welcome`,
      TIMEOUTS.message,
      () => this.welcome,
    );
    const self = await waitFor(`${this.label} receives self`, TIMEOUTS.message, () => this.self);
    return { welcome, self };
  }

  /** Consented leave; resolves when the room has left (no-op if it already did). */
  async leave(): Promise<void> {
    this.stopSteerHeartbeat();
    if (this.leftWith !== undefined) return;
    await withTimeout(`${this.label} leaves the zone`, TIMEOUTS.leave, this.room.leave(true));
  }

  /** Best-effort cleanup at the end of a (possibly failed) run. */
  async leaveQuietly(): Promise<void> {
    try {
      await this.leave();
    } catch {
      // cleanup only: the scenario already reported its own result
    }
  }
}

function endpoint(baseUrl: string): string {
  return `${baseUrl}${COLYSEUS_PATH_PREFIX}`;
}

/** Joins the zone with a fresh SDK client (one client = one browser tab). */
export async function joinZone(
  baseUrl: string,
  label: string,
  options: RawJoinOptions,
): Promise<ZoneClient> {
  const client = new Client(endpoint(baseUrl));
  let room: Room;
  try {
    room = await withTimeout(
      `${label} joins the zone`,
      TIMEOUTS.http,
      client.joinOrCreate(ZONE_ROOM_NAME, options),
    );
  } catch (error) {
    if (error instanceof E2eError) throw error;
    throw new E2eError(`${label}: join rejected: ${describeError(error)}`);
  }
  return new ZoneClient(label, room);
}

/** Asserts that a join is rejected in `onAuth` with the protocol error `code`. */
export async function expectJoinRejected(
  baseUrl: string,
  label: string,
  options: RawJoinOptions,
  code: number,
): Promise<void> {
  const client = new Client(endpoint(baseUrl));
  let room: Room;
  try {
    room = await withTimeout(
      `${label}: rejected join`,
      TIMEOUTS.http,
      client.joinOrCreate(ZONE_ROOM_NAME, options),
    );
  } catch (error) {
    if (error instanceof E2eError) throw error;
    const actual = (error as { code?: unknown }).code;
    if (actual !== code) {
      throw new E2eError(
        `${label}: expected the join to be rejected with ${code}, got: ${describeError(error)}`,
      );
    }
    return;
  }
  await room.leave(true).catch(() => undefined);
  throw new E2eError(`${label}: expected the join to be rejected with ${code}, but it succeeded`);
}
