/**
 * M4.19 (docs/milestones/M4.19.md §5, docs/modules/bots.md „Služba“): the bots of this process. Makes the plan
 * of the server true: starts and stops them one by one, starts again what fell, and says how it goes. The
 * brains are in `life/` and `load/`; `FleetCore` knows only `BotPlayer` and is driven by `tick`.
 */
import type { ContentBundle } from '@ronnage/content-schema';
import {
  type BotGrid,
  botGridFor,
  type HurtingGround,
  hurtingGroundOf,
  seededRandom,
  type SkillInfo,
} from '@ronnage/loadtest/kit';
import type {
  BotsPlan,
  BotsServiceBotState,
  BotsSyncRequest,
} from '@ronnage/protocol/bots-service';
import type { Logger } from 'pino';
import { Commons } from './life/commons';
import { LifeBot } from './life/life-bot';
import { LifeWorld } from './life/world';
import { LoadBot } from './load/load-bot';
import { type EndReason, reasonOfSession, reportedAs } from './outcome';
import type { BotMode, BotPlayer, PlayerFactory } from './player';
import type { ServerApi } from './server-api';

export const FLEET_TIMING = {
  tickMs: 100,
  /** Between two joins of a load test and of bots that come back (nginx: 2 a second, burst 20). */
  joinGapMs: 700,
  /** At most this many unanswered joins: a slow server is not pushed further. */
  maxJoining: 6,
  /** First pause after a lost connection, doubled up to the longest one. */
  retryMs: 5_000,
  maxRetryMs: 60_000,
  /** A connection that held this long starts the pauses from the beginning. */
  settledMs: 30_000,
  /** After 4001 nobody tries for this long. */
  outdatedMs: 60_000,
  /** The server sends unwanted bots of the life away after 5 minutes: they are gone before. */
  leaveAllMs: 240_000,
  /** How long a leaving bot may finish what it does. */
  farewellMs: 45_000,
  /** No plan for this long means that the server was away: everybody tries again soon. */
  gapMs: 8_000,
} as const;

export interface FleetDeps {
  readonly content: ContentBundle;
  /** Join option of every bot. */
  readonly contentHash: string;
  readonly gameUrl: string;
  readonly api: Pick<ServerApi, 'session'>;
  readonly log: Logger;
  readonly now: () => number;
}

export interface Fleet {
  /** The newest plan; returns at once. */
  apply(plan: BotsPlan): void;
  /** For the next `sync`: the bots now and the failures since the last `reported()`. */
  report(): Pick<BotsSyncRequest, 'bots' | 'errors'>;
  /** The last report reached the server. */
  reported(): void;
  /** Everybody leaves (consented), at most `timeoutMs`. */
  stop(timeoutMs: number): Promise<void>;
}

interface Slot {
  readonly slot: number;
  state: BotsServiceBotState;
  player: BotPlayer | null;
  mode: BotMode;
  retryAtMs: number;
  failures: number;
  playingSinceMs: number | null;
  /** The server let it go (4009): unlike after a lost connection its place is not kept. */
  sentAway: boolean;
  tokenRefused: boolean;
}

export interface FleetCoreDeps {
  readonly api: Pick<ServerApi, 'session'>;
  readonly log: Logger;
  readonly now: () => number;
  readonly random: () => number;
  readonly createPlayer: PlayerFactory;
  /** `life.arrival_s` of the content in ms. */
  readonly arrivalMs: { readonly min: number; readonly max: number };
}

export class FleetCore implements Fleet {
  plan: BotsPlan = { mode: 'off', count: 0 };
  private readonly slots = new Map<number, Slot>();
  /** Slot → its leave in progress; the character joins again only after it. */
  private readonly leaving = new Map<number, Promise<void>>();
  private readonly errors = new Map<string, number>();
  /** What the last `report()` carried (failures may come between it and `reported()`). */
  private sent: { reason: string; count: number }[] = [];
  private lastPlanMs: number | null = null;
  private nextJoinMs = 0;
  private nextArrivalMs = 0;
  private nextLeaveMs = 0;
  private leaveSinceMs: number | null = null;
  private holdUntilMs = 0;
  private stopped = false;

  constructor(private readonly deps: FleetCoreDeps) {}

  apply(plan: BotsPlan): void {
    const now = this.deps.now();
    if (this.lastPlanMs !== null && now - this.lastPlanMs >= FLEET_TIMING.gapMs) {
      for (const slot of this.slots.values()) {
        slot.retryAtMs = Math.min(slot.retryAtMs, now + this.jitter(FLEET_TIMING.retryMs / 2));
      }
    }
    this.lastPlanMs = now;
    if (plan.mode !== this.plan.mode || plan.count !== this.plan.count) {
      this.deps.log.info({ mode: plan.mode, count: plan.count }, 'bots: plan');
    }
    this.plan = plan;
    this.tick();
  }

  report(): Pick<BotsSyncRequest, 'bots' | 'errors'> {
    this.sent = [...this.errors].map(([reason, count]) => ({ reason, count }));
    return {
      bots: [...this.slots.values()]
        .filter((slot) => slot.player !== null || this.isWanted(slot.slot))
        .map(({ slot, state }) => ({ slot, state }))
        .sort((a, b) => a.slot - b.slot),
      errors: this.sent,
    };
  }

  reported(): void {
    for (const { reason, count } of this.sent) {
      const left = (this.errors.get(reason) ?? 0) - count;
      if (left > 0) this.errors.set(reason, left);
      else this.errors.delete(reason);
    }
    this.sent = [];
  }

  async stop(timeoutMs: number): Promise<void> {
    this.stopped = true;
    for (const slot of this.slots.values()) this.dismiss(slot);
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      Promise.all(this.leaving.values()),
      new Promise((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
      }),
    ]);
    clearTimeout(timer);
  }

  /** One decision; called often. */
  tick(): void {
    if (this.stopped) return;
    const now = this.deps.now();
    this.letGo(now);
    this.bringIn(now);
  }

  private isWanted(slot: number): boolean {
    return this.plan.mode !== 'off' && slot < this.plan.count;
  }

  private jitter(ms: number): number {
    return Math.round(ms * (0.8 + this.deps.random() * 0.4));
  }

  private arrival(): number {
    const { min, max } = this.deps.arrivalMs;
    return min + this.deps.random() * (max - min);
  }

  // --- leaving ---------------------------------------------------------------------------------------

  private letGo(now: number): void {
    const { mode } = this.plan;
    const excess: Slot[] = [];
    for (const slot of this.slots.values()) {
      if (slot.player === null) {
        // Who fell out with the server keeps its place: it comes back first and without waiting.
        if (slot.sentAway && (mode !== slot.mode || !this.isWanted(slot.slot))) {
          this.slots.delete(slot.slot);
        }
      } else if (mode !== slot.mode) this.dismiss(slot);
      else if (!this.isWanted(slot.slot)) excess.push(slot);
    }
    if (excess.length === 0) {
      this.leaveSinceMs = null;
      return;
    }
    // A load step ends at once, people of the life go home one by one.
    if (mode === 'load') {
      for (const slot of excess) this.dismiss(slot);
      return;
    }
    if (this.leaveSinceMs === null) {
      this.leaveSinceMs = now;
      this.nextLeaveMs = now;
    }
    if (now < this.nextLeaveMs) return;
    const overdue = now - this.nextLeaveMs >= FLEET_TIMING.farewellMs;
    const next = excess.find(({ player }) => player?.calm) ?? (overdue ? excess[0] : undefined);
    if (!next) return;
    this.dismiss(next);
    const left = FLEET_TIMING.leaveAllMs - (now - this.leaveSinceMs);
    this.nextLeaveMs = now + Math.min(this.arrival(), Math.max(0, left) / excess.length);
  }

  private dismiss(slot: Slot): void {
    const { player } = slot;
    slot.player = null;
    this.slots.delete(slot.slot);
    if (!player) return;
    const before = this.leaving.get(slot.slot);
    const gone = Promise.all([player.stop(), before]).then(
      () => this.leaving.delete(slot.slot),
      () => this.leaving.delete(slot.slot),
    );
    this.leaving.set(
      slot.slot,
      gone.then(() => undefined),
    );
  }

  // --- joining ---------------------------------------------------------------------------------------

  private bringIn(now: number): void {
    const { plan } = this;
    if (plan.mode === 'off' || now < this.holdUntilMs || now < this.nextJoinMs) return;
    const joining = [...this.slots.values()].filter(
      ({ state, player }) => player && state === 'joining',
    );
    if (joining.length >= FLEET_TIMING.maxJoining) return;
    let fresh: number | null = null;
    let back: Slot | null = null;
    for (let index = 0; index < plan.count; index++) {
      if (this.leaving.has(index)) continue;
      const slot = this.slots.get(index);
      if (!slot) fresh ??= index;
      else if (slot.player === null && now >= slot.retryAtMs) back ??= slot;
    }
    if (back) return this.join(back, plan.mode, now);
    if (fresh === null) return;
    if (plan.mode === 'life') {
      if (now < this.nextArrivalMs) return;
      this.nextArrivalMs = now + this.arrival();
    }
    const slot: Slot = {
      slot: fresh,
      state: 'waiting',
      player: null,
      mode: plan.mode,
      retryAtMs: 0,
      failures: 0,
      playingSinceMs: null,
      sentAway: false,
      tokenRefused: false,
    };
    this.slots.set(fresh, slot);
    this.join(slot, plan.mode, now);
  }

  private join(slot: Slot, mode: BotMode, now: number): void {
    this.nextJoinMs = now + FLEET_TIMING.joinGapMs;
    slot.mode = mode;
    slot.state = 'joining';
    slot.sentAway = false;
    const player = this.deps.createPlayer(mode, slot.slot, {
      session: async () => {
        try {
          return { ok: true, ...(await this.deps.api.session(slot.slot)) };
        } catch (error) {
          return { ok: false, reason: reasonOfSession(error) };
        }
      },
      playing: () => {
        if (slot.player !== player) return;
        slot.state = 'playing';
        slot.playingSinceMs = this.deps.now();
        slot.tokenRefused = false;
      },
      ended: (reason) => {
        if (slot.player === player) this.ended(slot, reason);
      },
    });
    slot.player = player;
    player.start().catch((err: unknown) => {
      this.deps.log.error({ err, slot: slot.slot }, 'bots: a bot failed to start');
      if (slot.player === player) this.ended(slot, 'join_failed');
    });
  }

  private ended(slot: Slot, reason: EndReason): void {
    const now = this.deps.now();
    const { retryMs, maxRetryMs, settledMs, outdatedMs } = FLEET_TIMING;
    if (slot.playingSinceMs !== null && now - slot.playingSinceMs >= settledMs) slot.failures = 0;
    slot.sentAway = reason === 'not_wanted';
    slot.player = null;
    slot.playingSinceMs = null;
    slot.state = 'waiting';
    const error = reportedAs(reason);
    if (error !== null) this.errors.set(error, (this.errors.get(error) ?? 0) + 1);
    this.deps.log.debug({ slot: slot.slot, reason }, 'bots: left the game');
    if (reason === 'token' && !slot.tokenRefused) {
      // It may have waited too long for its turn: once more with a new one.
      slot.tokenRefused = true;
      slot.retryAtMs = now;
      return;
    }
    if (reason === 'outdated') this.holdUntilMs = now + outdatedMs;
    slot.retryAtMs = now + this.jitter(Math.min(maxRetryMs, retryMs * 2 ** slot.failures));
    slot.failures++;
  }
}

export function createFleet(deps: FleetDeps): Fleet {
  const { content, contentHash, gameUrl, log, now } = deps;
  const rules = content.bots;
  const commons = new Commons();
  const grounds = new Map<string, { grid: BotGrid; hazards: HurtingGround | null }>();
  const groundOf = (zoneId: string) => {
    let ground = grounds.get(zoneId);
    if (!ground) {
      const grid = botGridFor(content, zoneId);
      const hazards = hurtingGroundOf(content, grid);
      grounds.set(zoneId, (ground = { grid: hazards?.grid ?? grid, hazards }));
    }
    return ground;
  };
  const skillCatalog: Record<string, SkillInfo> = Object.fromEntries(
    Object.entries(content.skills).map(([id, skill]) => [
      id,
      { target: skill.target, effects: skill.effects.map(({ kind }) => ({ kind })) },
    ]),
  );
  const worlds = new Map<string, LifeWorld>();
  const seed = Math.floor(Math.random() * 2 ** 32);
  let started = 0;
  const randomOf = (slot: number) =>
    seededRandom((seed ^ Math.imul(slot + 1, 0x9e3779b1) ^ Math.imul(++started, 0x85ebca6b)) >>> 0);

  const core: FleetCore = new FleetCore({
    api: deps.api,
    log,
    now,
    random: Math.random,
    arrivalMs: {
      min: (rules?.life.arrival_s.min ?? 0) * 1000,
      max: (rules?.life.arrival_s.max ?? 0) * 1000,
    },
    createPlayer: (mode, slot, hooks) => {
      if (mode === 'load' || !rules) {
        return new LoadBot(
          {
            slot,
            gameUrl,
            contentHash,
            content,
            skillCatalog,
            gridFor: (zoneId) => groundOf(zoneId).grid,
            hazardsFor: (zoneId) => groundOf(zoneId).hazards,
            plan: () => (core.plan.mode === 'load' ? core.plan : null),
            random: randomOf(slot),
            log: (line) => log.debug({ line }, 'bots: load bot'),
          },
          hooks,
        );
      }
      return new LifeBot(
        {
          slot,
          gameUrl,
          contentHash,
          worldOf: (zoneId) => {
            let world = worlds.get(zoneId);
            if (!world) worlds.set(zoneId, (world = new LifeWorld(content, zoneId, rules.life)));
            return world;
          },
          commons,
          skillCatalog,
          regions: () => (core.plan.mode === 'life' ? core.plan.regions : []),
          random: randomOf(slot),
          now,
          ...(log.isLevelEnabled('trace')
            ? {
                watch: (intent) => log.trace({ slot, intent }, 'bots: intent'),
                refused: (what, reason) => log.trace({ slot, what, reason }, 'bots: refused'),
              }
            : {}),
        },
        hooks,
      );
    },
  });
  const timer = setInterval(() => core.tick(), FLEET_TIMING.tickMs);
  return {
    apply: (plan) => core.apply(plan),
    report: () => core.report(),
    reported: () => core.reported(),
    stop: (timeoutMs) => {
      clearInterval(timer);
      return core.stop(timeoutMs);
    },
  };
}
