/**
 * D2 (ADR 0100, docs/modules/companions.md), server side: the module `companions` leads them, here their friend hears what they do and where they are. Nobody else hears of
 * them at all: he has no entry in the state, his entity is private, and every message goes to one client. Asleep there is only the refusal of an order.
 */
import {
  COMPANION_REJECT_REASONS,
  type CompanionBodyMessage,
  type CompanionStateMessage,
} from '@ronnage/protocol';
import {
  type Command,
  type CompanionAwayPayload,
  type CompanionChange,
  type CompanionFood,
  companionOf,
  type CompanionOrderPayload,
  COMPANIONS_COMMANDS,
  COMPANIONS_ERRORS,
  companionsOut,
  type EntityId,
  isMoving,
  Position,
  type TickReport,
} from '@ronnage/sim';
import type { RoomSurface } from '../../rooms/host/room-host';

type Body = NonNullable<CompanionBodyMessage['body']>;

const cm = (value: number): number => Math.round(value * 100) / 100;

export class ZoneCompanions {
  /** Whose companion changed in this step, with the last reason. */
  private readonly changed = new Map<EntityId, CompanionChange | undefined>();
  /** Whose pebble flies since this step, and at whom. */
  private pebbles: { owner: EntityId; target: EntityId }[] = [];
  /** K1: who got something to eat in this step, and what it was worth. */
  private meals: { owner: EntityId; kind: CompanionFood; amount: number }[] = [];
  /** Who has something in the bag he fetched in this step. */
  private readonly brought = new Set<EntityId>();
  /** The last `companion_body` of everybody who has seen one. */
  private readonly told = new Map<EntityId, string>();

  constructor(
    private readonly room: Pick<RoomSurface, 'sim' | 'metrics' | 'sendToEntity' | 'characterIdOf'>,
    private readonly awake: boolean,
  ) {}

  subscribe(): void {
    const { sim, metrics } = this.room;
    const { bus } = sim;
    bus.on('companions.rejected', ({ owner, order, reason }) => {
      const { i18nKey } = COMPANION_REJECT_REASONS[reason];
      this.room.sendToEntity(owner, 'companion_rejected', { do: order, reason, i18nKey });
    });
    if (!this.awake) return;
    bus.on('companions.changed', ({ owner, reason, lost }) => {
      this.changed.set(owner, reason ?? this.changed.get(owner));
      if (lost) metrics.companions.lost.inc();
    });
    bus.on('companions.pebble', ({ owner, target }) => {
      this.pebbles.push({ owner, target });
      metrics.companions.pebbles.inc();
    });
    bus.on('companions.food', ({ owner, kind, amount }) => {
      this.meals.push({ owner, kind, amount });
      metrics.companions.food.inc({ kind });
    });
    bus.on('companions.brought', ({ owner }) => {
      this.brought.add(owner);
      metrics.companions.brought.inc();
    });
  }

  /** After every `self`: somebody is there again, and learns everything anew. */
  sendJoinState(entity: EntityId): void {
    if (!this.awake) return;
    this.away(entity, false);
    this.changed.delete(entity);
    this.told.delete(entity);
    this.room.sendToEntity(entity, 'companion_state', this.stateOf(entity) ?? { own: null });
    this.sendBody(
      entity,
      companionsOut(this.room.sim.world).find((out) => out.owner === entity),
    );
  }

  /** Nobody is connected to the friend, or somebody is again. */
  away(entity: EntityId, away: boolean): void {
    const payload: CompanionAwayPayload = { entity, away };
    this.order({ type: COMPANIONS_COMMANDS.away, actor: null, payload }, entity);
  }

  /** The friend lingers after a fight, or the zone closes. */
  leave(entity: EntityId): void {
    this.order({ type: COMPANIONS_COMMANDS.leave, actor: null, payload: { entity } }, entity);
  }

  /** No command for all who have none. Whoever may have one gets it also while he sits at home: a whistle may wait in the queue before it. */
  private order(command: Command, friend: EntityId): void {
    const { sim, characterIdOf } = this.room;
    const characterId = characterIdOf(friend);
    if (characterId !== undefined && companionOf(sim.world, characterId)) sim.enqueue(command);
  }

  left(entity: EntityId): void {
    this.changed.delete(entity);
    this.told.delete(entity);
  }

  /** What the step said, the state before the pebble. */
  report({ commands }: TickReport): void {
    for (const { command, result } of commands) {
      if (command.type !== COMPANIONS_COMMANDS.order) continue;
      const { do: order } = command.payload as CompanionOrderPayload;
      const known = !result.ok && Object.hasOwn(COMPANIONS_ERRORS, result.reason);
      const label = result.ok ? 'ok' : known ? result.reason : 'invalid';
      this.room.metrics.companions.orders.inc({ order, result: label });
    }
    for (const [entity, reason] of this.changed) {
      const state = this.stateOf(entity, reason);
      if (state) this.room.sendToEntity(entity, 'companion_state', state);
    }
    this.changed.clear();
    for (const { owner, target } of this.pebbles) {
      this.room.sendToEntity(owner, 'companion_pebble', { target });
    }
    this.pebbles = [];
    for (const { owner, kind, amount } of this.meals) {
      this.room.sendToEntity(owner, 'companion_food', { kind, amount });
    }
    this.meals = [];
    for (const owner of this.brought) this.room.sendToEntity(owner, 'companion_brought', {});
    this.brought.clear();
  }

  /** Where everybody is now. */
  afterStep(): void {
    if (!this.awake) return;
    const out = companionsOut(this.room.sim.world);
    this.room.metrics.companions.out.set(out.length);
    const seen = new Map(out.map((one) => [one.owner, one]));
    for (const one of out) this.sendBody(one.owner, one);
    for (const owner of this.told.keys()) if (!seen.has(owner)) this.sendBody(owner, undefined);
  }

  /** Only what is news; whoever never saw him needs no word that he is not to be seen. */
  private sendBody(owner: EntityId, out: { entity: EntityId | null } | undefined): void {
    const body = out && out.entity !== null ? this.bodyOf(out.entity) : null;
    const text = body ? JSON.stringify(body) : '';
    if (text === (this.told.get(owner) ?? '')) return;
    if (!this.room.sendToEntity(owner, 'companion_body', { body })) return;
    if (body) this.told.set(owner, text);
    else this.told.delete(owner);
  }

  private bodyOf(entity: EntityId): Body {
    const { world } = this.room.sim;
    const { x, z, heading } = world.require(entity, Position);
    return { x: cm(x), z: cm(z), heading: cm(heading), moving: isMoving(world, entity) };
  }

  private stateOf(entity: EntityId, reason?: CompanionChange): CompanionStateMessage | null {
    const { sim, characterIdOf } = this.room;
    const characterId = characterIdOf(entity);
    const own = characterId === undefined ? null : companionOf(sim.world, characterId);
    if (!own) return null;
    const left = (untilMs: number) => Math.max(0, Math.round(untilMs - sim.clock.nowMs));
    const pebbleMs = left(own.pebbleAtMs);
    return {
      own: {
        id: own.companionId,
        mood: own.mood,
        ...(reason ? { reason } : {}),
        ...(own.arrivesAtMs === null ? {} : { leftMs: left(own.arrivesAtMs) }),
        ...(own.refusal === null ? {} : { refusal: own.refusal }),
        ...(own.watches ? { watches: true } : {}),
        ...(pebbleMs > 0 ? { pebbleMs } : {}),
      },
    };
  }
}
