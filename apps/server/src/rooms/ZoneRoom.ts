import { randomInt } from 'node:crypto';
import { type AuthContext, type Client, Room, ServerError } from '@colyseus/core';
import type { ContentBundle } from '@ronnage/content-schema';
import {
  ERROR_CODES,
  parseClientMessage,
  parseJoinOptions,
  PROTOCOL_VERSION,
  type ServerMessages,
} from '@ronnage/protocol';
import { createSimulation, type EntityId, type GameModule, type Simulation } from '@ronnage/sim';
import type { Logger } from '../logger';
import type { ServerMetrics } from '../metrics';
import { toCommand } from './commands';
import { MAX_MESSAGES_PER_SECOND, MessageRateLimiter } from './rate-limit';
import { ZoneState } from './zone-state';

export interface ZoneRoomDeps {
  readonly zoneId: string;
  readonly content: ContentBundle;
  readonly modules: readonly GameModule[];
  readonly tickRateHz: number;
  readonly serverVersion: string;
  readonly logger: Logger;
  readonly metrics: ServerMetrics;
  /** Fixed sim seed (tests); a random seed is drawn and logged otherwise. */
  readonly seed?: number;
}

interface ZoneClientData {
  /** The player's sim entity; assigned by the join flow from M1 on, null until then. */
  entity: EntityId | null;
}

export type ZoneClient = Client<{ userData: ZoneClientData; messages: ServerMessages }>;

/**
 * Thin adapter between Colyseus and the sim (PRD §6): validates client messages with
 * @ronnage/protocol, turns them into sim commands, steps the sim at a fixed rate and projects
 * sim state into the Schema state. No game rules live here.
 */
export abstract class ZoneRoom extends Room<{ state: ZoneState; client: ZoneClient }> {
  protected abstract readonly deps: ZoneRoomDeps;
  override maxMessagesPerSecond = MAX_MESSAGES_PER_SECOND;

  private sim!: Simulation;
  private log!: Logger;
  private readonly rateLimiters = new WeakMap<ZoneClient, MessageRateLimiter>();

  /**
   * Runs during matchmaking, before a seat is reserved: an outdated client is rejected with
   * `ServerError(4001)`, other malformed options with `invalid_message`, and neither reaches the
   * room (rules in `parseJoinOptions`). M1 adds token verification here.
   */
  static override onAuth(_token: string, options: unknown, _context: AuthContext): Promise<true> {
    const parsed = parseJoinOptions(options);
    if (!parsed.ok) {
      const { code, i18nKey } = parsed.error;
      return Promise.reject(new ServerError(code, i18nKey));
    }
    return Promise.resolve(true);
  }

  override onCreate(): void {
    const { zoneId, content, modules, tickRateHz, logger } = this.deps;
    const seed = this.deps.seed ?? randomInt(2 ** 31);
    const tickMs = 1000 / tickRateHz;

    this.log = logger.child({ room: this.roomId, zone: zoneId });
    this.sim = createSimulation({ modules, content, seed, tickMs });
    this.state = new ZoneState({ zoneId, tick: 0, playerCount: 0 });

    this.patchRate = tickMs;
    this.setFixedTimestep(() => this.step(), tickRateHz);
    this.onMessage('*', (client: ZoneClient, type, message) =>
      this.handleMessage(client, type, message),
    );

    this.log.info({ seed, tickRateHz }, 'zone room created');
  }

  override onJoin(client: ZoneClient): void {
    client.userData = { entity: null };
    this.state.playerCount = this.clients.length;
    this.deps.metrics.ccu.inc();
    client.send('welcome', {
      protocolVersion: PROTOCOL_VERSION,
      serverVersion: this.deps.serverVersion,
      tickRateHz: this.deps.tickRateHz,
    });
    this.log.info({ sessionId: client.sessionId }, 'client joined');
  }

  override onLeave(client: ZoneClient, code?: number): void {
    this.state.playerCount = this.clients.length;
    this.deps.metrics.ccu.dec();
    this.log.info({ sessionId: client.sessionId, code }, 'client left');
  }

  override onDispose(): void {
    this.deps.metrics.entitiesPerZone.remove({ zone: this.deps.zoneId });
    this.log.info('zone room disposed');
  }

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
    const command = toCommand(parsed, client.userData?.entity ?? null);
    if (command) this.sim.enqueue(command);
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
    this.state.tick = report.tick;
    metrics.tickDuration.observe({ zone: zoneId }, performance.now() - started);
    metrics.entitiesPerZone.set({ zone: zoneId }, this.sim.world.entityCount);
  }
}

/** Binds dependencies to a concrete room class (Colyseus instantiates rooms without arguments). */
export function defineZoneRoom(deps: ZoneRoomDeps) {
  return class BoundZoneRoom extends ZoneRoom {
    protected readonly deps = deps;
  };
}
