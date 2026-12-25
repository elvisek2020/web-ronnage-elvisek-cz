/**
 * M6.5 (ADR 0085, docs/modules/walkers.md): people who walk, server side. Gives the simulation the time of day and tells
 * the clients what they cannot compute: how late somebody is and since when somebody holds it.
 */
import {
  WALKER_STATE_INTERVAL_MS,
  type ServerMessages,
  type WalkersMessage,
} from '@ronnage/protocol';
import {
  NPC_WALK_COMMANDS,
  walkersOf,
  worldMsOf,
  type Command,
  type EntityId,
  type NpcWorldClockPayload,
  type Simulation,
} from '@ronnage/sim';
import type { RoomSurface } from '../../rooms/host/room-host';

/** The ticks fall behind the real time after a hitch (Colyseus drops the backlog): set right this often … */
export const WORLD_CLOCK_INTERVAL_MS = 60_000;
/** … and at once when a hitch was this long: until then every client would see the walkers farther on than they are. */
export const CLOCK_LATE_MS = 500;
/** Everybody hears of a clock that moved by this much since the last time. */
export const CLOCK_NEWS_MS = 250;

export type ZoneWalkersHost = Pick<
  RoomSurface,
  'now' | 'broadcast' | 'sendToEntity' | 'setInterval'
>;

export class ZoneWalkers {
  /** Changed since the last `walker_state` about them. */
  private readonly changed = new Set<string>();
  /** NPC id → simulation time of the last message about it. */
  private readonly toldAtMs = new Map<string, number>();
  /** The clock everybody knows: world time minus simulation time; null before the first step. */
  private toldOffsetMs: number | null = null;
  private clockToldAtMs = 0;
  private clockSetAtMs = 0;
  private timer: { clear(): void } | null = null;

  constructor(
    private readonly sim: Simulation,
    private readonly host: ZoneWalkersHost,
  ) {}

  subscribe(): void {
    this.sim.bus.on('npc.walker_changed', ({ npcId }) => void this.changed.add(npcId));
    this.setClock();
    this.timer = this.host.setInterval(() => this.setClock(), WORLD_CLOCK_INTERVAL_MS);
  }

  dispose(): void {
    this.timer?.clear();
  }

  /** After every `self`. */
  sendJoinState(entity: EntityId): void {
    this.host.sendToEntity(entity, 'walkers', this.everybody());
  }

  /** After every step: the clock (with everybody, whatever it says), then who changed, each at most once a second. */
  report(): void {
    const { nowMs } = this.sim.clock;
    const worldMs = worldMsOf(this.sim);
    const offsetMs = worldMs - nowMs;
    this.toldOffsetMs ??= offsetMs;
    if (
      Math.abs(this.host.now() - worldMs) >= CLOCK_LATE_MS &&
      nowMs - this.clockSetAtMs >= WALKER_STATE_INTERVAL_MS
    ) {
      this.setClock();
    }
    if (
      Math.abs(offsetMs - this.toldOffsetMs) >= CLOCK_NEWS_MS &&
      nowMs - this.clockToldAtMs >= WALKER_STATE_INTERVAL_MS
    ) {
      this.host.broadcast('walkers', this.everybody());
      this.toldOffsetMs = offsetMs;
      this.clockToldAtMs = nowMs;
      for (const { npcId } of walkersOf(this.sim.world)) this.toldAtMs.set(npcId, nowMs);
      this.changed.clear();
    }
    if (this.changed.size === 0) return;
    for (const { npcId, delayMs, heldAtMs } of walkersOf(this.sim.world)) {
      if (!this.changed.has(npcId)) continue;
      const toldAtMs = this.toldAtMs.get(npcId) ?? Number.NEGATIVE_INFINITY;
      if (nowMs - toldAtMs < WALKER_STATE_INTERVAL_MS) continue;
      const message: ServerMessages['walker_state'] = {
        worldMs: Math.round(worldMs),
        npcId,
        delayMs: Math.round(delayMs),
        heldAtMs: heldAtMs === null ? null : Math.round(heldAtMs),
      };
      this.host.broadcast('walker_state', message);
      this.toldAtMs.set(npcId, nowMs);
      this.changed.delete(npcId);
    }
  }

  private everybody(): WalkersMessage {
    return {
      worldMs: Math.round(worldMsOf(this.sim)),
      list: walkersOf(this.sim.world).map(({ npcId, delayMs, heldAtMs }) => ({
        npcId,
        delayMs: Math.round(delayMs),
        ...(heldAtMs !== null && { heldAtMs: Math.round(heldAtMs) }),
      })),
    };
  }

  private setClock(): void {
    this.clockSetAtMs = this.sim.clock.nowMs;
    const command: Command<NpcWorldClockPayload> = {
      type: NPC_WALK_COMMANDS.worldClock,
      actor: null,
      payload: { epochMs: this.host.now() },
    };
    this.sim.enqueue(command);
  }
}
