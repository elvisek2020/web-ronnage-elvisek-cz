/**
 * Questing bots (docs/milestones/M6.1.md §14, ADR 0051): with `--quests <share>` that share of the
 * clicking bots visits a quest giver about once a minute: hand in what is finished, take a quest or a
 * contract, drop the oldest one when the log is long. Kills of `--attack` bots then move the counters on
 * by themselves. What is available is computed with the shared functions, like in the client, so a
 * refusal means server and bundle disagree; every message waits for its answer. A pure state machine
 * like ShopController (time as `nowMs`); the bot sends what `tick` returns.
 */
import { isContractId, type ContentBundle, type QuestsContent } from '@ronnage/content-schema';
import type {
  InventoryDeltaMessage,
  InventoryItemView,
  InventoryMessage,
  QuestCompletedMessage,
  QuestEntry,
  QuestLogMessage,
  QuestRejectedMessage,
  QuestUpdateMessage,
} from '@ronnage/protocol';
import {
  acceptedTodayOf,
  contractAvailability,
  contractsOfDay,
  isPlacedFor,
  isReady,
  npcMark,
  questAvailability,
  questTaskOf,
  rewardChoice,
  type QuestWho,
} from '@ronnage/shared';
import type { Point, Random } from './nav';
import { isRunningBot } from './run';

export const QUEST_TIMING = {
  /** Between the ends of two visits, ±30 %; the first one starts anywhere within it. */
  intervalMs: 60_000,
  /** Pause after a refused or lost step before the next visit. */
  retryMs: 15_000,
  /** Longest wait for a dialogue (the walk there included) or the answer to a quest message. */
  walkTimeoutMs: 25_000,
  answerTimeoutMs: 8_000,
  /** One move towards a far person. */
  hopTimeoutMs: 15_000,
} as const;

/** A person farther than this is not worth the way. */
export const QUEST_MAX_DISTANCE_M = 150;
const HOP_M = 50;
const MAX_HOPS = 6;
/** Quest messages of one visit. */
const MAX_STEPS = 3;
/** With this many running quests the oldest is dropped instead of taking another one. */
const FULL_LOG = 6;

/** What a questing bot needs to know from the content bundle. */
export interface QuestWorld {
  quests: QuestsContent;
  items: ContentBundle['items'];
  /** Givers and takers per zone; those who walk (M6.5) belong to players. */
  people: Readonly<Record<string, readonly { npcId: string; x: number; z: number }[]>>;
  /** Straight distance from which `npc_interact` walks on its own (a little below the limit). */
  approachM: number;
}

/** Undefined when the content has no quests. */
export function questWorldOf(content: ContentBundle): QuestWorld | undefined {
  const { quests } = content;
  if (!quests) return undefined;
  const wanted = new Set<string>([
    ...quests.quests.flatMap((quest) => [quest.giver, quest.turn_in ?? quest.giver]),
    ...quests.boards.map((board) => board.npc),
  ]);
  return {
    quests,
    items: content.items,
    people: Object.fromEntries(
      Object.values(content.zones).map((zone) => [
        zone.id,
        zone.npcs
          .filter((one) => !one.route && isPlacedFor(one, () => false) && wanted.has(one.npc))
          .map(({ npc, x, z }) => ({ npcId: npc, x, z })),
      ]),
    ),
    approachM: content.balance.npc.approach_max_m * 0.8,
  };
}

/** Whether bot `index` quests (`--quests <share>`): the same even spread as `--run`. */
export function isQuestBot(index: number, share: number): boolean {
  return isRunningBot(index, share);
}

export interface QuestCounters {
  /** Visits started. */
  trips: number;
  accepted: number;
  completed: number;
  abandoned: number;
  /** `quest_update` with a counter or a stage. */
  progressed: number;
  /** `quest_rejected` and `npc_rejected` by reason. */
  rejected: Record<string, number>;
  npcRejected: Record<string, number>;
  /** Quest messages without any answer. */
  unanswered: number;
}

export function emptyQuestCounters(): QuestCounters {
  return {
    trips: 0,
    accepted: 0,
    completed: 0,
    abandoned: 0,
    progressed: 0,
    rejected: {},
    npcRejected: {},
    unanswered: 0,
  };
}

const bump = (record: Record<string, number>, key: string, by = 1): void => {
  record[key] = (record[key] ?? 0) + by;
};

export function addQuestCounters(into: QuestCounters, from: QuestCounters): void {
  for (const key of [
    'trips',
    'accepted',
    'completed',
    'abandoned',
    'progressed',
    'unanswered',
  ] as const) {
    into[key] += from[key];
  }
  for (const key of ['rejected', 'npcRejected'] as const) {
    for (const [reason, count] of Object.entries(from[key])) bump(into[key], reason, count);
  }
}

/** What can happen to a well-behaved bot: hit on the way, a full bag, a slow transaction. */
const HARMLESS_REASONS = new Set(['no_session', 'dead', 'busy', 'bag_full', 'missing_items']);

/** Problems of a `--quests` run (empty = fine). */
export function questProblems(counters: QuestCounters): string[] {
  const problems: string[] = [];
  const broken = Object.entries(counters.rejected).filter(([r]) => !HARMLESS_REASONS.has(r));
  if (broken.length > 0) {
    problems.push(
      `quests: unexpected refusals (${broken.map(([r, count]) => `${r} ${count}`).join(', ')})`,
    );
  }
  if (counters.unanswered > 0) {
    problems.push(`quests: ${counters.unanswered} unanswered message(s)`);
  }
  if (counters.accepted === 0) problems.push('quests: nobody took a quest');
  return problems;
}

/** A message for the server. */
export type QuestSend =
  | { type: 'move_to'; payload: { x: number; z: number; seq: number } }
  | { type: 'npc_interact'; payload: { npcId: string } }
  | { type: 'npc_close'; payload: Record<string, never> }
  | { type: 'quest_accept'; payload: { npcId: string; questId: string } }
  | { type: 'quest_turn_in'; payload: { npcId: string; questId: string; choice?: string } }
  | { type: 'quest_abandon'; payload: { questId: string } };

export interface QuestBotSelf extends Point {
  moving: boolean;
  level: number;
  classId: string;
}

type Phase =
  | { kind: 'idle' }
  /** Walking towards a far person. */
  | { kind: 'hop'; untilMs: number }
  /** Waiting for `npc_dialogue`, or for the answer about `questId`. */
  | { kind: 'talk'; untilMs: number }
  | { kind: 'answer'; untilMs: number; questId: string }
  | { kind: 'decide' };

export class QuestController {
  readonly counters: QuestCounters = emptyQuestCounters();
  private phase: Phase = { kind: 'idle' };
  private nextTripMs: number;
  private npcId = '';
  private hops = 0;
  private steps = 0;
  private seq = 0;
  private available = false;
  private day = '';
  private active = new Map<string, QuestEntry>();
  private done = new Set<string>();
  private doneToday = new Set<string>();
  private bag = new Map<string, InventoryItemView>();

  constructor(
    private readonly world: QuestWorld,
    private readonly random: Random,
    startMs: number,
    /** Reachable point near (x, z) for a hop. */
    private readonly near: (x: number, z: number) => Point,
  ) {
    this.nextTripMs = startMs + random() * QUEST_TIMING.intervalMs;
  }

  /** True during a visit: no wandering, attacks or loot walks. */
  get busy(): boolean {
    return this.phase.kind !== 'idle';
  }

  onInventory(message: InventoryMessage): void {
    this.bag = new Map(message.items.map((item) => [item.slot, item]));
  }

  onDelta(message: InventoryDeltaMessage): void {
    for (const slot of message.removed) this.bag.delete(slot);
    for (const item of message.upserted) this.bag.set(item.slot, item);
  }

  onLog(message: QuestLogMessage): void {
    this.available = message.available;
    this.day = message.day;
    this.active = new Map(message.active.map((entry) => [entry.questId, entry]));
    this.done = new Set(message.done);
    this.doneToday = new Set(message.doneToday);
  }

  onUpdate(message: QuestUpdateMessage): void {
    const { change, questId, entry } = message;
    if (entry) this.active.set(questId, entry);
    else this.active.delete(questId);
    if (change === 'accepted') this.counters.accepted++;
    else if (change === 'abandoned') this.counters.abandoned++;
    else this.counters.progressed++;
    if (change === 'accepted' || change === 'abandoned') this.answered(questId);
  }

  onCompleted(message: QuestCompletedMessage): void {
    const { questId, period } = message;
    this.counters.completed++;
    this.active.delete(questId);
    if (!isContractId(questId)) this.done.add(questId);
    else if (period === this.day) this.doneToday.add(questId);
    this.answered(questId);
  }

  onRejected(nowMs: number, message: Pick<QuestRejectedMessage, 'questId' | 'reason'>): void {
    bump(this.counters.rejected, message.reason);
    if (this.phase.kind === 'answer' && this.phase.questId === message.questId) {
      this.end(nowMs, true);
    }
  }

  onDialogue(): void {
    if (this.phase.kind === 'talk') this.phase = { kind: 'decide' };
  }

  onNpcRejected(nowMs: number, reason: string): void {
    if (this.phase.kind !== 'talk') return;
    bump(this.counters.npcRejected, reason);
    this.end(nowMs, true);
  }

  onClosed(nowMs: number): void {
    // A hand-in that was sent is still answered after the conversation.
    if (this.phase.kind === 'talk' || this.phase.kind === 'decide') this.end(nowMs, true);
  }

  /** The bot died, was moved or got a new entity: the visit is off. */
  abort(nowMs: number): void {
    if (this.busy) this.end(nowMs, true);
  }

  private answered(questId: string): void {
    if (this.phase.kind === 'answer' && this.phase.questId === questId) {
      this.phase = { kind: 'decide' };
    }
  }

  private end(nowMs: number, early: boolean): void {
    this.phase = { kind: 'idle' };
    const { intervalMs, retryMs } = QUEST_TIMING;
    this.nextTripMs = nowMs + (early ? retryMs : intervalMs * (0.7 + this.random() * 0.6));
  }

  /** The next message to send, if any. `free` = alive, neither fighting, trading nor picking up. */
  tick(
    nowMs: number,
    zoneId: string,
    own: QuestBotSelf | undefined,
    free: boolean,
  ): QuestSend | null {
    if (!own) return null;
    const { phase } = this;
    switch (phase.kind) {
      case 'idle': {
        if (!free || !this.available || nowMs < this.nextTripMs) return null;
        const target = this.destination(zoneId, own);
        if (!target) {
          this.nextTripMs = nowMs + QUEST_TIMING.retryMs;
          return null;
        }
        this.counters.trips++;
        this.npcId = target;
        this.hops = 0;
        this.steps = 0;
        return this.approach(nowMs, zoneId, own);
      }
      case 'hop':
        if (own.moving && nowMs < phase.untilMs) return null;
        // Give the server a moment to start the walk.
        if (nowMs < phase.untilMs - QUEST_TIMING.hopTimeoutMs + 1_000) return null;
        return this.approach(nowMs, zoneId, own);
      case 'decide':
        return this.decide(nowMs, own);
      default:
        if (nowMs < phase.untilMs) return null;
        if (phase.kind === 'answer') this.counters.unanswered++;
        this.end(nowMs, true);
        return { type: 'npc_close', payload: {} };
    }
  }

  private who(own: QuestBotSelf): QuestWho {
    const who = {
      level: own.level,
      classId: own.classId,
      done: this.done,
      active: new Map(
        [...this.active].map(([id, entry]) => [id, { ...entry, points: entry.points ?? {} }]),
      ),
      day: this.day,
      doneToday: this.doneToday,
      acceptedToday: 0,
    };
    return { ...who, acceptedToday: acceptedTodayOf(who) };
  }

  private readonly bagCount = (itemId: string): number => {
    let count = 0;
    for (const { slot, itemId: id, qty } of this.bag.values()) {
      if (id === itemId && slot.startsWith('bag:')) count += qty;
    }
    return count;
  };

  /** Where something is ready first, then where something new waits, then the nearest person. */
  private destination(zoneId: string, own: QuestBotSelf): string | undefined {
    const who = this.who(own);
    const rank = (npcId: string) => {
      const kind = npcMark(npcId, this.world.quests, who, this.bagCount)?.kind;
      if (kind === 'ready') return 0;
      return kind === 'main' || kind === 'side' || kind === 'daily' ? 1 : 2;
    };
    return (this.world.people[zoneId] ?? [])
      .map(({ npcId, x, z }) => ({
        npcId,
        rank: rank(npcId),
        distance: Math.hypot(x - own.x, z - own.z),
      }))
      .filter(({ distance }) => distance <= QUEST_MAX_DISTANCE_M)
      .sort((a, b) => a.rank - b.rank || a.distance - b.distance)[0]?.npcId;
  }

  private approach(nowMs: number, zoneId: string, own: Point): QuestSend | null {
    const npc = this.world.people[zoneId]?.find((candidate) => candidate.npcId === this.npcId);
    if (!npc || ++this.hops > MAX_HOPS) {
      this.end(nowMs, true);
      return null;
    }
    const distance = Math.hypot(npc.x - own.x, npc.z - own.z);
    if (distance <= this.world.approachM) {
      this.phase = { kind: 'talk', untilMs: nowMs + QUEST_TIMING.walkTimeoutMs };
      return { type: 'npc_interact', payload: { npcId: this.npcId } };
    }
    const k = Math.min(1, HOP_M / distance);
    const target = this.near(own.x + (npc.x - own.x) * k, own.z + (npc.z - own.z) * k);
    this.phase = { kind: 'hop', untilMs: nowMs + QUEST_TIMING.hopTimeoutMs };
    this.seq++;
    return { type: 'move_to', payload: { ...target, seq: this.seq } };
  }

  private decide(nowMs: number, own: QuestBotSelf): QuestSend | null {
    const send = this.steps++ < MAX_STEPS ? this.nextMessage(own) : null;
    if (!send) {
      this.end(nowMs, false);
      return { type: 'npc_close', payload: {} };
    }
    this.phase = {
      kind: 'answer',
      untilMs: nowMs + QUEST_TIMING.answerTimeoutMs,
      questId: send.payload.questId,
    };
    return send;
  }

  private nextMessage(
    own: QuestBotSelf,
  ): Extract<QuestSend, { payload: { questId: string } }> | null {
    const { npcId, world } = this;
    const { quests } = world;
    const who = this.who(own);
    for (const [questId, progress] of who.active) {
      const task = questTaskOf(quests, questId);
      if (task?.turnIn !== npcId || !isReady(task, progress, this.bagCount)) continue;
      const pieces = rewardChoice(task.rewards, own.classId, world.items);
      const choice = pieces.length > 1 ? pieces[0] : undefined;
      return {
        type: 'quest_turn_in',
        payload: choice === undefined ? { npcId, questId } : { npcId, questId, choice },
      };
    }
    const [oldest] = who.active.keys();
    if (oldest !== undefined && who.active.size >= FULL_LOG) {
      return { type: 'quest_abandon', payload: { questId: oldest } };
    }
    const offered =
      quests.quests.find(
        (quest) =>
          quest.giver === npcId && questAvailability(quest, who, quests.rules) === 'available',
      ) ??
      quests.boards
        .filter((board) => board.npc === npcId)
        .flatMap((board) =>
          contractsOfDay(board, who.day).filter(
            // R2.3: an event belongs to players, a bot could never finish its contract.
            (contract) =>
              contract.objective.kind !== 'event' &&
              contractAvailability(board, contract, who, quests.rules) === 'available',
          ),
        )[0];
    return offered ? { type: 'quest_accept', payload: { npcId, questId: offered.id } } : null;
  }
}
