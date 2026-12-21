/**
 * One bot (docs/milestones/M2.md §8.2, M3.md §8): account + character over the HTTP API, then a
 * zone connection with @colyseus/sdk through the public `/ws` prefix, walking with WalkController
 * and fighting/respawning with CombatController. `start` never throws: failures end up in `report`.
 */
import { Client, type Room } from '@colyseus/sdk';
import {
  COLYSEUS_PATH_PREFIX,
  PROTOCOL_VERSION,
  ZONE_ROOM_NAME,
  playerKey,
  type AutoAttackMessage,
  type CombatEventsMessage,
  type CombatRejectedMessage,
  type ErrorMessage,
  type MoveRejectedMessage,
  type PathMessage,
  type SelfMessage,
  type ServerMessageType,
  type WelcomeMessage,
  type ZoneStateView,
} from '@ronnage/protocol';
import { BotFailure, type BotApi } from './api';
import { CombatController, type VisibleMob } from './combat';
import { pickWalkTarget, type BotGrid, type Random } from './nav';
import type { BotReport, VisibilitySample } from './summary';
import { verifyBotEmail } from './verify';
import { WalkController } from './walk';

export interface BotConfig {
  index: number;
  label: string;
  email: string;
  password: string;
  characterName: string;
  classId: string;
  /** M4.3: appearance of a newly created character (random valid choice from `/api/meta`). */
  appearance?: Readonly<Record<string, string>>;
  baseUrl: string;
  wanderRadiusM: number;
  /** `--attack`: attack the nearest visible mob now and then (M3). */
  attack: boolean;
  random: Random;
  api: BotApi;
  /**
   * M4.1: mail sink to confirm an unverified account through; set only when the server requires
   * e-mail verification (meta.emailVerification.required).
   */
  mailSinkUrl?: string;
  /** Navigation grid of a zone (throws when the bundle does not know it). */
  gridFor: (zoneId: string) => BotGrid;
  log: (line: string) => void;
}

/** How often a bot checks whether to walk (ms). */
export const BOT_TICK_MS = 250;
const JOIN_TIMEOUT_MS = 10_000;
const READY_TIMEOUT_MS = 5_000;
const LEAVE_TIMEOUT_MS = 5_000;

/** Server messages a bot does not use; registered as no-ops so the SDK does not warn. */
const IGNORED_MESSAGES: ServerMessageType[] = [
  'vitals',
  'xp_gain',
  'level_up',
  'progress',
  'stats',
  'inventory_delta',
  'system_msg',
];

function timeout<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new BotFailure(`${what}: timeout after ${ms} ms`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

function describeJoinError(error: unknown): string {
  if (error instanceof BotFailure) return error.message;
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code === 'number' || typeof code === 'string') return `join: rejected ${code}`;
  return `join: ${error instanceof Error ? error.message : String(error)}`;
}

export class Bot {
  readonly report: BotReport;
  private room: Room | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private welcome: WelcomeMessage | undefined;
  private self: number | undefined;
  private walker: WalkController | undefined;
  private combat: CombatController | undefined;
  private stopping = false;

  constructor(private readonly config: BotConfig) {
    this.report = {
      label: config.label,
      joined: false,
      walk: { sent: 0, paths: 0, partial: 0, rejected: {}, unanswered: 0 },
      combat: {
        attacks: 0,
        started: 0,
        stopped: 0,
        kills: 0,
        deaths: 0,
        respawns: 0,
        rejected: {},
      },
      errors: {},
      drops: 0,
      unexpectedLeave: false,
    };
  }

  async start(): Promise<void> {
    const { config } = this;
    try {
      const { accessToken, emailVerified } = await config.api.session(
        config.email,
        config.password,
      );
      if (!emailVerified && config.mailSinkUrl !== undefined) {
        await verifyBotEmail(config.email, accessToken, {
          api: config.api,
          sinkUrl: config.mailSinkUrl,
        });
      }
      const character = await config.api.character(
        accessToken,
        config.characterName,
        config.classId,
        config.appearance,
      );
      if (this.stopping) return;
      const client = new Client(`${config.baseUrl}${COLYSEUS_PATH_PREFIX}`);
      let room: Room;
      try {
        room = await timeout(
          client.joinOrCreate(ZONE_ROOM_NAME, {
            protocolVersion: PROTOCOL_VERSION,
            accessToken,
            characterId: character.id,
          }),
          JOIN_TIMEOUT_MS,
          'join',
        );
      } catch (error) {
        throw new BotFailure(describeJoinError(error));
      }
      this.room = room;
      this.listen(room);
      if (this.stopping) {
        await this.leaveRoom();
        return;
      }
      const { zoneId } = await this.ready();
      const grid = config.gridFor(zoneId);
      this.walker = new WalkController(
        config.random,
        (from) => pickWalkTarget(grid, from, config.random, { radiusM: config.wanderRadiusM }),
        Date.now(),
      );
      this.report.walk = this.walker.counters;
      this.combat = new CombatController(config.random, { attack: config.attack }, Date.now());
      this.report.combat = this.combat.counters;
      this.report.joined = true;
      if (!this.stopping) this.timer = setInterval(() => this.step(), BOT_TICK_MS);
    } catch (error) {
      this.report.failure =
        error instanceof BotFailure
          ? error.message
          : error instanceof Error
            ? error.message
            : String(error);
      config.log(`${config.label}: ${this.report.failure}`);
      await this.leaveRoom();
    }
  }

  private listen(room: Room): void {
    room.onMessage('welcome', (message: WelcomeMessage) => {
      this.welcome = message;
    });
    room.onMessage('self', (message: SelfMessage) => {
      this.self = message.entityId;
    });
    room.onMessage('path', (message: PathMessage) => this.walker?.onPath(Date.now(), message));
    room.onMessage('move_rejected', (message: MoveRejectedMessage) => {
      if (this.walker) this.walker.onRejected(Date.now(), message.seq, message.reason);
      else
        this.report.walk.rejected[message.reason] =
          (this.report.walk.rejected[message.reason] ?? 0) + 1;
    });
    room.onMessage('died', () => {
      if (this.combat) this.combat.onDied(Date.now());
      else this.report.combat.deaths++;
    });
    room.onMessage('auto_attack', (message: AutoAttackMessage) => {
      this.combat?.onAutoAttack(Date.now(), message.target);
    });
    room.onMessage('combat_rejected', (message: CombatRejectedMessage) => {
      if (this.combat) this.combat.onRejected(Date.now(), message.action, message.reason);
      else
        this.report.combat.rejected[message.reason] =
          (this.report.combat.rejected[message.reason] ?? 0) + 1;
    });
    room.onMessage('combat_events', (message: CombatEventsMessage) => {
      if (this.self === undefined) return;
      for (const event of message.events) {
        if (event.src === this.self && event.killed) this.combat?.onKill();
      }
    });
    room.onMessage('error', (message: ErrorMessage) => {
      const key = String(message.code);
      this.report.errors[key] = (this.report.errors[key] ?? 0) + 1;
    });
    for (const type of IGNORED_MESSAGES) room.onMessage(type, () => undefined);
    room.onDrop(() => {
      this.report.drops++;
    });
    room.onLeave(() => {
      if (!this.stopping) this.report.unexpectedLeave = true;
      this.clearTimer();
    });
  }

  private async ready(): Promise<{ zoneId: string }> {
    const deadline = Date.now() + READY_TIMEOUT_MS;
    while (this.welcome === undefined || this.self === undefined) {
      if (Date.now() >= deadline) throw new BotFailure('no welcome/self after the join');
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    return { zoneId: this.welcome.zone.id };
  }

  private get state(): ZoneStateView | undefined {
    return this.room?.state as ZoneStateView | undefined;
  }

  private mobs(): VisibleMob[] {
    const list: VisibleMob[] = [];
    this.state?.mobs?.forEach((mob) =>
      list.push({ id: mob.id, x: mob.x, z: mob.z, dead: mob.dead }),
    );
    return list;
  }

  private step(): void {
    const room = this.room;
    if (!room || !this.walker || this.self === undefined) return;
    const own = this.state?.players?.get(playerKey(this.self));
    const now = Date.now();
    if (this.combat) {
      const action = this.combat.tick(
        now,
        own ? { x: own.x, z: own.z, dead: own.dead } : undefined,
        this.mobs(),
      );
      if (action?.type === 'respawn') room.send('respawn', {});
      else if (action?.type === 'attack') room.send('attack', { entityId: action.entityId });
      // Dead or auto-attacking: no walking (move_to would cancel the attack / be `immobile`).
      if (this.combat.busy) return;
    }
    const request = this.walker.tick(
      now,
      own ? { x: own.x, z: own.z, moving: own.moving } : undefined,
    );
    if (request) room.send('move_to', request);
  }

  /** Players in this bot's view vs. all players in the zone; null until joined. */
  sample(steady: boolean): VisibilitySample | null {
    const state = this.state;
    if (!this.report.joined || this.stopping || !state?.players) return null;
    return { visible: state.players.size, total: state.playerCount, steady };
  }

  private clearTimer(): void {
    if (this.timer !== undefined) clearInterval(this.timer);
    this.timer = undefined;
  }

  private async leaveRoom(): Promise<void> {
    this.stopping = true;
    this.clearTimer();
    const room = this.room;
    if (!room) return;
    try {
      await timeout(room.leave(true), LEAVE_TIMEOUT_MS, 'leave');
    } catch {
      // the summary already has what matters; a slow close must not hang the run
    }
  }

  /** Consented leave at the end of the run. */
  async stop(): Promise<void> {
    await this.leaveRoom();
  }
}
