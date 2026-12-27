/**
 * M4.19 (docs/modules/bots.md, „Služba“): one bot of the life in the game: the thin body around `LifeMind`.
 * It joins through the public `/ws`, turns the state and messages into a `Sight`, and the intents of the mind
 * into messages. Skills, trades and quest visits are the controllers of the load tool (`@ronnage/loadtest/kit`).
 * It never sends `chat`, never switches the automatic pickup on and takes only drops that are its own.
 */
import { Client, type Room } from '@colyseus/sdk';
import {
  type AutoAttackMessage,
  type CastEndMessage,
  type CastMessage,
  COLYSEUS_PATH_PREFIX,
  type CombatEventsMessage,
  type CombatRejectedMessage,
  type CooldownsMessage,
  type DiedMessage,
  type ErrorMessage,
  type EventStateMessage,
  type GroundMarkEndMessage,
  type GroundMarkMessage,
  type HazardStateMessage,
  type InventoryDeltaMessage,
  type InventoryItemView,
  type InventoryMessage,
  type InventoryRejectedMessage,
  type LootRejectedMessage,
  type MoveRejectedMessage,
  type NpcClosedMessage,
  type NpcDialogueMessage,
  type NpcRejectedMessage,
  type PathMessage,
  PROTOCOL_VERSION,
  playerKey,
  type QuestCompletedMessage,
  type QuestLogMessage,
  type QuestRejectedMessage,
  type QuestUpdateMessage,
  type RouteEndedMessage,
  type SelfMessage,
  type ServerMessageType,
  type ShopOpenMessage,
  type ShopRejectedMessage,
  type SkillApproachMessage,
  type SkillRejectedMessage,
  type SkillsMessage,
  type VitalsMessage,
  type WalkersMessage,
  type WalkerStateMessage,
  type WelcomeMessage,
  ZONE_ROOM_NAME,
  type ZoneStateView,
} from '@ronnage/protocol';
import {
  BOT_SERVER_MESSAGES,
  pathLength,
  QUEST_TIMING,
  QuestController,
  type Random,
  SHOP_TIMING,
  ShopController,
  seededRandom,
  SkillController,
  type SkillInfo,
  StepOff,
} from '@ronnage/loadtest/kit';
import { type EndReason, reasonOfCode } from '../outcome';
import type { BotPlayer, PlayerHooks } from '../player';
import type { Commons } from './commons';
import { questSteps, wantedItems, withEntry } from './errand';
import { betterPiece, draught } from './gear';
import { type Intent, LifeMind, type Sight, type TalkStatus, type WalkStatus } from './mind';
import { chainPlaceKey, distance, type LifeWorld } from './world';

/** Calm enough for people around, quick enough to give way. */
const THINK_MS = 400;
const JOIN_TIMEOUT_MS = 10_000;
const READY_TIMEOUT_MS = 8_000;
const LEAVE_TIMEOUT_MS = 5_000;
const ANSWER_MS = 5_000;
const RESUME_MS = 1_000;
/** A walk that ends this near its goal has arrived. */
const ARRIVED_M = 3;

export interface LifeBotDeps {
  slot: number;
  gameUrl: string;
  contentHash: string;
  /** What the bot knows about a zone (computed once for all bots). */
  worldOf: (zoneId: string) => LifeWorld;
  commons: Commons;
  skillCatalog: Readonly<Record<string, SkillInfo>>;
  regions: () => readonly string[];
  random: Random;
  now: () => number;
  /** Tests and the tuning: every intent with what the bot saw. */
  watch?: (intent: Intent, sight: Sight) => void;
  /** The server refused something, or the bot died (`died`, of what). */
  refused?: (what: string, reason: string) => void;
}

interface Walk {
  seq: number;
  goal: { x: number; z: number };
  /** The server has answered with a path. */
  planned: boolean;
  /** Expected arrival, or the end of waiting for the answer. */
  dueMs: number;
  moved: boolean;
}

export class LifeBot implements BotPlayer {
  private room: Room | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private world: LifeWorld | undefined;
  private mind: LifeMind | undefined;
  private readonly skills: SkillController;
  private shopper: ShopController | null = null;
  private quester: QuestController | null = null;
  /** The controller had its chance to begin. */
  private errandAsked = false;
  private zoneId = '';
  private self: number | undefined;
  private vitals: VitalsMessage | undefined;
  private bag = new Map<string, InventoryItemView>();
  private inventory: InventoryMessage | null = null;
  private log: QuestLogMessage | null = null;
  private target: {
    id: number;
    sinceMs: number;
    /** The server said that the attack runs. */
    confirmed: boolean;
    /** The attack stopped for a cast and goes on by itself; given up at this time. */
    resumeByMs: number | null;
  } | null = null;
  private readonly killed = new Set<number>();
  private walk: Walk | null = null;
  private walkStatus: WalkStatus = 'none';
  private talk: TalkStatus = 'none';
  private invasion: string | null = null;
  private chain: string | null = null;
  private readonly stepOff: StepOff;
  private seq = 0;
  private lastError: number | null = null;
  private stopping = false;
  private ended = false;

  constructor(
    private readonly deps: LifeBotDeps,
    private readonly hooks: PlayerHooks,
  ) {
    this.skills = new SkillController(deps.skillCatalog);
    this.stepOff = new StepOff(null, null, seededRandom(deps.slot));
  }

  get calm(): boolean {
    return this.mind?.calm ?? true;
  }

  /** What it is busy with (tests, tuning). */
  get activity(): string {
    return this.mind?.activity ?? 'none';
  }

  async start(): Promise<void> {
    const { deps, hooks } = this;
    const login = await hooks.session();
    if (!login.ok) return this.end(login.reason);
    if (this.stopping) return;
    try {
      const client = new Client(`${deps.gameUrl}${COLYSEUS_PATH_PREFIX}`);
      this.room = await within(
        client.joinOrCreate(ZONE_ROOM_NAME, {
          protocolVersion: PROTOCOL_VERSION,
          accessToken: login.accessToken,
          characterId: login.characterId,
          contentHash: deps.contentHash,
        }),
        JOIN_TIMEOUT_MS,
      );
    } catch (error) {
      const code = (error as { code?: number | string } | null)?.code ?? null;
      return this.end(
        error instanceof TimeoutError ? 'timeout' : (reasonOfCode(code) ?? 'join_failed'),
      );
    }
    // The service starts again with a fresh token instead.
    this.room.reconnection.enabled = false;
    this.listen(this.room);
    const deadline = deps.now() + READY_TIMEOUT_MS;
    while (!this.zoneId || this.self === undefined || !this.vitals) {
      if (this.stopping || this.ended) return this.leave();
      if (deps.now() >= deadline) {
        await this.leave();
        return this.end('timeout');
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    if (this.stopping) return this.leave();
    const world = deps.worldOf(this.zoneId);
    this.world = world;
    this.stepOff.ground = world.hazards;
    this.stepOff.grid = world.grid;
    this.mind = new LifeMind(
      {
        slot: deps.slot,
        world,
        commons: deps.commons,
        regions: deps.regions,
        questSteps: (sight) =>
          questSteps(world, this.log, this.bag, {
            ...sight.own,
            classId: this.own()?.classId ?? '',
          }),
        random: deps.random,
      },
      deps.now(),
    );
    this.timer = setInterval(() => this.think(), THINK_MS);
    hooks.playing();
  }

  async stop(): Promise<void> {
    this.stopping = true;
    await this.leave();
  }

  private end(reason: EndReason): void {
    this.clear();
    if (this.ended || this.stopping) return;
    this.ended = true;
    this.hooks.ended(reason);
  }

  private clear(): void {
    if (this.timer !== undefined) clearInterval(this.timer);
    this.timer = undefined;
    this.deps.commons.leave(this.deps.slot);
  }

  private async leave(): Promise<void> {
    this.clear();
    const { room } = this;
    this.room = undefined;
    if (!room) return;
    try {
      await within(room.leave(true), LEAVE_TIMEOUT_MS);
    } catch {
      // The server notices the closed socket by itself.
    }
  }

  private state(): ZoneStateView | undefined {
    return this.room?.state as ZoneStateView | undefined;
  }

  private own() {
    return this.self === undefined ? undefined : this.state()?.players?.get(playerKey(this.self));
  }

  // --- messages ------------------------------------------------------------------------------------

  private listen(room: Room): void {
    const now = this.deps.now;
    const heard = new Set<string>();
    const on = <T>(type: ServerMessageType, handle: (message: T) => void) => {
      heard.add(type);
      room.onMessage(type, handle);
    };
    on<WelcomeMessage>('welcome', (message) => {
      this.zoneId = message.zone.id;
    });
    on<SelfMessage>('self', (message) => {
      this.self = message.entityId;
      this.target = null;
      this.stopWalk('none');
      this.dropErrand();
      // Not kept by the server: automatic pickup would also take what a player left behind.
      room.send('set_auto_loot', { on: false });
    });
    on<VitalsMessage>('vitals', (message) => {
      this.vitals = message;
    });
    on<PathMessage>('path', (message) => {
      const { walk } = this;
      if (!walk || message.seq !== walk.seq) return;
      const metres = message.route?.remainingM ?? pathLength(message.points);
      walk.planned = true;
      walk.dueMs = now() + (message.speed > 0 ? (metres / message.speed) * 1000 : 0) + 2000;
    });
    on<MoveRejectedMessage>('move_rejected', (message) => {
      this.deps.refused?.('move', message.reason);
      if (message.seq === this.walk?.seq) this.stopWalk('failed');
    });
    on<RouteEndedMessage>('route_ended', () => {
      if (this.walk) this.stopWalk('failed');
    });
    on<DiedMessage>('died', ({ hazard, killerNameKey }) => {
      this.deps.refused?.('died', hazard ?? killerNameKey ?? 'unknown');
      this.target = null;
      this.stopWalk('none');
      this.dropErrand();
    });
    on<AutoAttackMessage>('auto_attack', (message) => {
      if (message.target !== null) {
        this.target = { id: message.target, sinceMs: now(), confirmed: true, resumeByMs: null };
      } else if (this.target && this.skills.holding(now()) && this.isAlive(this.target.id)) {
        this.target.resumeByMs = now() + RESUME_MS;
      } else this.target = null;
    });
    on<CombatRejectedMessage>('combat_rejected', (message) => {
      this.deps.refused?.(message.action, message.reason);
      if (message.action === 'attack' && this.target?.confirmed === false) this.target = null;
    });
    on<CombatEventsMessage>('combat_events', (message) => {
      for (const event of message.events) {
        if (!event.killed) continue;
        // The state says so up to a patch later; until then the bot would strike it again.
        if (this.killed.size > 200) this.killed.clear();
        this.killed.add(event.dst);
        if (event.dst === this.target?.id) this.target = null;
      }
    });
    on<InventoryMessage>('inventory', (message) => {
      this.inventory = message;
      this.bag = new Map(message.items.map((item) => [item.slot, item]));
      this.shopper?.onInventory(message);
      this.quester?.onInventory(message);
    });
    on<InventoryDeltaMessage>('inventory_delta', (message) => {
      for (const slot of message.removed) this.bag.delete(slot);
      for (const item of message.upserted) this.bag.set(item.slot, item);
      if (this.inventory) {
        this.inventory = {
          ...this.inventory,
          revision: message.revision,
          currency: message.currency ?? this.inventory.currency,
          items: [...this.bag.values()],
        };
      }
      this.shopper?.onDelta(message);
      this.quester?.onDelta(message);
    });
    on<NpcDialogueMessage>('npc_dialogue', (message) => {
      if (this.talk === 'waiting') this.talk = 'open';
      this.shopper?.onDialogue(message);
      this.quester?.onDialogue();
    });
    on<NpcClosedMessage>('npc_closed', (message) => {
      if (this.talk !== 'none') this.talk = 'over';
      this.shopper?.onClosed(now(), message.reason);
      this.quester?.onClosed(now());
    });
    on<NpcRejectedMessage>('npc_rejected', (message) => {
      this.deps.refused?.('npc', message.reason);
      if (this.talk === 'waiting') this.talk = 'over';
      this.shopper?.onNpcRejected(now(), message.reason);
      this.quester?.onNpcRejected(now(), message.reason);
    });
    // What it sold stays sold: the controller would take a sale back when the money is short.
    on<ShopOpenMessage>('shop_open', (message) =>
      this.shopper?.onShopOpen({ ...message, buyback: [] }),
    );
    on<ShopRejectedMessage>('shop_rejected', (message) => {
      this.deps.refused?.('shop', message.reason);
      this.shopper?.onShopRejected(now(), message.reason);
    });
    on<QuestLogMessage>('quest_log', (message) => {
      this.log = message;
      this.quester?.onLog(message);
    });
    on<QuestUpdateMessage>('quest_update', (message) => {
      if (this.log) this.log = withEntry(this.log, message.questId, message.entry);
      this.quester?.onUpdate(message);
    });
    on<QuestCompletedMessage>('quest_completed', (message) => {
      const { log } = this;
      if (log) {
        const { questId, period } = message;
        this.log = {
          ...withEntry(log, questId, null),
          ...(period === ''
            ? { done: [...log.done, questId] }
            : period === log.day
              ? { doneToday: [...log.doneToday, questId] }
              : {}),
        };
      }
      this.quester?.onCompleted(message);
    });
    on<QuestRejectedMessage>('quest_rejected', (message) => {
      this.deps.refused?.('quest', message.reason);
      this.quester?.onRejected(now(), message);
    });
    on<EventStateMessage>('event_state', (message) => {
      const active = message.phase === 'announced' || message.phase === 'running';
      if (message.kind === 'invasion') this.invasion = active ? message.id : null;
      if (message.kind !== 'chain') return;
      // R2.3: the state of the step that ended comes before the one of the next.
      this.chain = active ? chainPlaceKey(message.id, message.step ?? '') : null;
    });
    on<HazardStateMessage>('hazard_state', (message) => this.stepOff.onState(message.hazard));
    // P1: what time it is says when the gullies run.
    on<WalkersMessage>('walkers', ({ worldMs }) => this.stepOff.clock.hear(worldMs, now()));
    on<WalkerStateMessage>('walker_state', ({ worldMs }) => {
      this.stepOff.clock.hear(worldMs, now());
    });
    on<GroundMarkMessage>('ground_mark', (message) => this.stepOff.onMark(now(), message));
    on<GroundMarkEndMessage>('ground_mark_end', ({ id }) => this.stepOff.onMarkEnd(id));
    on<SkillsMessage>('skills', (message) => this.skills.onSkills(message.known));
    on<CooldownsMessage>('cooldowns', (message) => this.skills.onCooldowns(now(), message));
    on<SkillApproachMessage>('skill_approach', (message) => this.skills.onApproach(now(), message));
    on<SkillRejectedMessage>('skill_rejected', (message) =>
      this.skills.onRejected(now(), message.reason),
    );
    on<CastMessage>('cast', (message) => this.skills.onCast(now(), message.castMs));
    on<CastEndMessage>('cast_end', (message) => this.skills.onCastEnd(message));
    on<LootRejectedMessage>('loot_rejected', (message) =>
      this.deps.refused?.('loot', message.reason),
    );
    on<InventoryRejectedMessage>('inventory_rejected', (message) =>
      this.deps.refused?.('inventory', message.reason),
    );
    on<ErrorMessage>('error', (message) => {
      this.deps.refused?.('error', String(message.code));
      this.lastError = message.code;
    });
    // The SDK warns about every message nobody listens to.
    for (const type of Object.keys(BOT_SERVER_MESSAGES) as ServerMessageType[]) {
      if (!heard.has(type)) room.onMessage(type, () => undefined);
    }
    room.onLeave((code) => this.end(reasonOfCode(this.lastError) ?? reasonOfCode(code) ?? 'lost'));
  }

  // --- one thought ---------------------------------------------------------------------------------

  private think(): void {
    const { room, mind, world } = this;
    const own = this.own();
    if (!room || !mind || !world || !own) return;
    const nowMs = this.deps.now();
    if (
      this.target &&
      nowMs - this.target.sinceMs > ANSWER_MS &&
      (!this.target.confirmed || !this.isAlive(this.target.id))
    ) {
      this.target = null;
    }
    if (this.target && this.target.resumeByMs !== null) {
      if (this.skills.holding(nowMs)) this.target.resumeByMs = nowMs + RESUME_MS;
      else if (nowMs >= this.target.resumeByMs) this.target = null;
    }
    if (!own.dead && this.leaveFire(own, nowMs)) return;
    this.followWalk(own, nowMs);
    this.finishErrand();
    const sight = this.look(own, nowMs, world);
    const intent = mind.tick(sight);
    if (intent) {
      this.deps.watch?.(intent, sight);
      this.carryOut(intent, nowMs);
      return;
    }
    if (own.dead) return;
    // A controller on its trip decides by itself: conversations, trades, hand-ins.
    const errand = this.shopper ?? this.quester;
    if (errand && this.target === null) {
      const send = errand.tick(nowMs, this.zoneId, own, true);
      if (send?.type === 'move_to' || send?.type === 'npc_interact') {
        room.send(send.type, { ...send.payload, seq: ++this.seq });
      } else if (send) room.send(send.type, send.payload);
      return;
    }
    const use = this.skills.tick(nowMs, this.target?.confirmed ? this.target.id : null);
    if (use) room.send('skill_use', { ...use, seq: ++this.seq });
  }

  /** A reflex before every thought: out of a mark (R2.1), off burning ground. True = nothing else now; the mind sees a broken walk. */
  private leaveFire(
    own: { x: number; z: number; moving: boolean; sitting: boolean },
    nowMs: number,
  ) {
    const to = this.stepOff.tick(nowMs, own);
    if (to === null || to === 'wait') return to !== null;
    this.dropErrand();
    this.target = null;
    this.stopWalk('failed');
    // Whoever sits stands up on a hit, and burning is one; a seat taken just now is left by hand.
    if (own.sitting) this.room?.send('sit', { sit: false });
    this.room?.send('move_to', { ...to, seq: ++this.seq, run: true });
    return true;
  }

  private isAlive(id: number): boolean {
    const mob = this.state()?.mobs?.get(String(id));
    return mob !== undefined && !mob.dead;
  }

  private look(
    own: NonNullable<ReturnType<LifeBot['own']>>,
    nowMs: number,
    world: LifeWorld,
  ): Sight {
    const state = this.state();
    const others: Sight['others'][number][] = [];
    state?.players?.forEach(({ id, x, z, dead, targetId, bot }) => {
      if (id !== own.id) others.push({ id, x, z, dead, targetId, bot: bot === true });
    });
    const creatures: Sight['creatures'][number][] = [];
    state?.mobs?.forEach((mob) => {
      const { id, templateId, level, x, z, dead, targetId } = mob;
      const special = mob.rare || mob.eventMob || world.creaturePeople.has(templateId);
      creatures.push({
        id,
        templateId,
        level,
        x,
        z,
        dead: dead || this.killed.has(id),
        targetId,
        special,
        burning: world.hurts(mob),
        hurt: mob.hpPct < 100,
      });
    });
    const drops: Sight['drops'][number][] = [];
    state?.loot?.forEach((drop) => {
      if (drop.isProtected && drop.ownerId === own.id) {
        drops.push({ id: drop.id, x: drop.x, z: drop.z });
      }
    });
    const { hp, maxHp } = this.vitals ?? { hp: own.hpPct, maxHp: 100 };
    return {
      nowMs,
      own: {
        id: own.id,
        x: own.x,
        z: own.z,
        level: own.level,
        dead: own.dead,
        sitting: own.sitting,
        hp: maxHp > 0 ? hp / maxHp : 1,
      },
      others,
      creatures,
      drops,
      target: this.target?.id ?? null,
      casting: this.skills.holding(nowMs),
      walk: this.walkStatus,
      talk: this.talk,
      errand: this.shopper !== null || this.quester !== null,
      invasion: this.invasion,
      chain: this.chain,
      better: betterPiece(this.bag, world.items, own.level, own.classId),
      draught: draught(this.bag, world.items, own.level),
    };
  }

  private carryOut(intent: Intent, nowMs: number): void {
    const { room, world } = this;
    if (!room || !world) return;
    if (!['errand', 'drink', 'equip', 'bye'].includes(intent.do)) this.dropErrand();
    switch (intent.do) {
      case 'go':
        this.target = null;
        this.walk = {
          seq: ++this.seq,
          goal: { x: intent.x, z: intent.z },
          planned: false,
          dueMs: nowMs + ANSWER_MS,
          moved: false,
        };
        this.walkStatus = 'going';
        room.send('move_to', { x: intent.x, z: intent.z, seq: this.seq, run: intent.run });
        return;
      case 'halt':
        this.target = null;
        this.stopWalk('none');
        room.send('stop', { seq: ++this.seq });
        return;
      case 'attack':
        this.stopWalk('none');
        this.target = { id: intent.id, sinceMs: nowMs, confirmed: false, resumeByMs: null };
        room.send('attack', { entityId: intent.id, seq: ++this.seq });
        return;
      case 'sit':
      case 'stand':
        this.stopWalk('none');
        room.send('sit', { sit: intent.do === 'sit' });
        return;
      case 'respawn':
        room.send('respawn', {});
        return;
      case 'pick':
        this.stopWalk('none');
        room.send('loot_pickup', { lootId: intent.id, seq: ++this.seq });
        return;
      case 'talk':
        this.stopWalk('none');
        this.talk = 'waiting';
        room.send('npc_interact', { npcId: intent.npcId, seq: ++this.seq });
        return;
      case 'bye':
        this.talk = 'none';
        room.send('npc_close', {});
        return;
      case 'errand':
        this.stopWalk('none');
        this.startErrand(intent.what, nowMs, world);
        return;
      case 'use':
        this.stopWalk('none');
        room.send('quest_use', { objectId: intent.objectId });
        return;
      case 'equip':
        room.send('item_equip', { instanceId: intent.id });
        return;
      case 'drink':
        room.send('item_use', { instanceId: intent.id });
        return;
    }
  }

  // --- walking -------------------------------------------------------------------------------------

  private stopWalk(status: WalkStatus): void {
    this.walk = null;
    this.walkStatus = status;
  }

  private followWalk(own: { x: number; z: number; moving: boolean }, nowMs: number): void {
    const { walk } = this;
    if (!walk) return;
    if (!walk.planned) {
      if (nowMs >= walk.dueMs) this.stopWalk('failed');
      return;
    }
    if (own.moving) {
      walk.moved = true;
      // Slowed down on the way: the walk goes on as long as the character moves.
      return;
    }
    if (!walk.moved && nowMs < walk.dueMs) {
      // The first patch after the answer may still show it standing.
      if (distance(own, walk.goal) > ARRIVED_M) return;
    }
    this.stopWalk(distance(own, walk.goal) <= ARRIVED_M ? 'arrived' : 'failed');
  }

  // --- errands (controllers of the kit) --------------------------------------------------------------

  private startErrand(what: 'shop' | 'quests', nowMs: number, world: LifeWorld): void {
    const { random } = this.deps;
    const near = (x: number, z: number) => world.near({ x, z }, 8, random) ?? { x, z };
    // A controller plans its first visit within one interval from its start: this one begins now.
    if (what === 'shop') {
      this.shopper = new ShopController(
        world.shopWorld,
        random,
        nowMs - SHOP_TIMING.intervalMs,
        near,
      );
      if (this.inventory) {
        const keep = wantedItems(this.log, world);
        const items = this.inventory.items.filter(({ itemId }) => !keep.has(itemId));
        this.shopper.onInventory({ ...this.inventory, items });
      }
      return;
    }
    if (!world.questWorld || !this.log) return;
    this.quester = new QuestController(
      world.questWorld,
      random,
      nowMs - QUEST_TIMING.intervalMs,
      near,
    );
    if (this.inventory) this.quester.onInventory(this.inventory);
    this.quester.onLog(this.log);
  }

  /** The visit is over (or never began): one errand = one visit. */
  private finishErrand(): void {
    const errand = this.shopper ?? this.quester;
    if (!errand || errand.busy) return;
    if (errand.counters.trips === 0 && !this.errandAsked) {
      this.errandAsked = true;
      return;
    }
    this.errandAsked = false;
    this.shopper = null;
    this.quester = null;
  }

  private dropErrand(): void {
    const errand = this.shopper ?? this.quester;
    this.errandAsked = false;
    this.shopper = null;
    this.quester = null;
    if (errand?.busy || this.talk === 'open') this.room?.send('npc_close', {});
    this.talk = 'none';
  }
}

export class TimeoutError extends Error {
  override name = 'TimeoutError';
}

export function within<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new TimeoutError(`no answer in ${ms} ms`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}
