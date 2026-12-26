/**
 * M6.1 quests (ADR 0051, docs/milestones/M6.1.md §7): the room adapter of the sim module `quests`,
 * modelled on ZoneWorld (zone-world.ts). The four client messages map 1:1 to sim commands
 * (src/features/quests); this adapter
 *
 * - loads the stored log in onAuth (`loadJoinQuests`; any failure = a closed log, never a join
 *   error) and queues `quests.restore` for the spawned entity. A character that comes back within the
 *   leave window (`RecentLeave`), or whose log was written since its onAuth, NEVER uses the rows of
 *   that onAuth: it loads them again behind every queued transaction and quest write of its old
 *   entity. `quests.resync` and a failed load take the same path (`reload`), a failed one again on
 *   every autosave;
 * - writes changes behind (quest-writes.ts): accept, stage, abandon and the flush on leave or linger
 *   in the character's transaction chain, bare counters every few seconds;
 * - marks paid XP on the binding (quest-xp-marks.ts) the moment it is granted and saves the character
 *   right after the step (save trigger `quest`), never inside the event;
 * - tells the owner: `quest_log` after `self`, a restore and a new contract day; at most one
 *   `quest_update` per quest and step; `quest_completed` after the step's `inventory_delta`;
 *   `quest_rejected` and `quest_use_state`; M4.18 `rare_sighting` (rare-sightings.ts);
 * - keeps the contract day (`questDay`) and queues `quests.day_changed`.
 *
 * Finishing a quest is NOT here: it is the inventory transaction (`InventoryMutationInput.quest`).
 * Without `content.quests` the adapter does nothing (the sim answers every message `unavailable`).
 */
import { chainOfObject, isContractId, type ContentBundle } from '@ronnage/content-schema';
import {
  QUEST_LIMITS,
  QUEST_REJECT_REASONS,
  type QUEST_USE_END_REASONS,
  type QuestAction,
  type QuestChange,
  type QuestEntry,
  type QuestLogMessage,
  type QuestRejectedMessage,
  type QuestRejectReason,
  type ServerMessages,
} from '@ronnage/protocol';
import { questTaskOf, type QuestProgress } from '@ronnage/shared';
import {
  isHuntComing,
  questDayOf,
  questLogOf,
  QUESTS_COMMANDS,
  questUseStateOf,
  isBot, // M4.19
  type Command,
  type EntityId,
  type QuestCancelUsePayload,
  type QuestDayChangedPayload,
  type QuestRestorePayload,
  type QUESTS_ERRORS,
  type SIM_QUEST_USE_END_REASONS,
  type SimEvents,
  type Simulation,
  type TickReport,
} from '@ronnage/sim';
import { questDay, questDayBefore, type QuestDay } from '../characters/quest-day';
import {
  EMPTY_QUEST_LOG,
  mergeQuestLog,
  type ActiveQuestRow,
  type QuestLogChanges,
  type QuestRepository,
  type QuestRowKey,
  type StoredQuestLog,
} from '../characters/quests';
import { type Logger, loggableError } from '../logger';
import type { ServerMetrics } from '../metrics';
import { QuestWrites, type QuestWritesDeps } from './quest-writes';
import type { QuestXpMarks } from './quest-xp-marks';
import { RareSightings } from './rare-sightings';

// --- compile-time guard: the sim mirrors the protocol vocabulary (docs/milestones/M6.1.md §8) -----

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const REASONS_MATCH: Same<keyof typeof QUESTS_ERRORS, QuestRejectReason> = true;
const END_REASONS_MATCH: Same<typeof SIM_QUEST_USE_END_REASONS, typeof QUEST_USE_END_REASONS> =
  true;
void [REASONS_MATCH, END_REASONS_MATCH];

/** Bare counters of a character go out at most this often. */
const COUNTER_WRITE_MS = 5_000;
/** A new contract day reaches the players spread over this time. */
const DAY_SPREAD_MS = 5_000;
/** Finished contracts are loaded from this many days back (the current day is what counts). */
const CONTRACT_DAYS_LOADED = 1;
/** Metric label for ids that are not in the content. */
const UNKNOWN_LABEL = 'unknown';

const ACTION_OF: ReadonlyMap<string, QuestAction> = new Map([
  [QUESTS_COMMANDS.accept, 'accept'],
  [QUESTS_COMMANDS.turnIn, 'turn_in'],
  [QUESTS_COMMANDS.abandon, 'abandon'],
  [QUESTS_COMMANDS.use, 'use'],
]);

export interface QuestClient {
  send<T extends keyof ServerMessages>(type: T, message: ServerMessages[T]): void;
}

/** What the room provides (features/quests/feature.ts). */
export interface ZoneQuestsHost {
  /**
   * Sends to the current (non-lingering, not reconnecting) binding of a player entity; false when
   * there is none.
   */
  sendToEntity<T extends keyof ServerMessages>(
    entity: EntityId,
    type: T,
    message: ServerMessages[T],
  ): boolean;
  /** Character id of a spawned player entity (lingering ones included), else undefined. */
  characterIdOf(entity: EntityId): string | undefined;
  /** Completions whose XP is inside the level of this entity (its binding holds them). */
  xpMarksOf(entity: EntityId): QuestXpMarks | undefined;
  /** Queues a save of the entity with trigger `quest`; no-op for one that already left. */
  saveProgress(entity: EntityId): void;
  /** Entities with a player at the other end (a new contract day). */
  playedEntities(): EntityId[];
  /** M4.19: also of a bot that already left the zone. */
  isBotCharacter(characterId: string): boolean;
}

export interface ZoneQuestsDeps {
  readonly content: ContentBundle;
  readonly sim: Simulation;
  readonly repository: QuestRepository;
  /** The character's transaction chain (`ZoneInventory`). */
  readonly chain: QuestWritesDeps['chain'];
  readonly metrics: ServerMetrics;
  readonly log: Logger;
  /** Length of a step. */
  readonly tickMs: number;
  /** Wall clock (the contract day). */
  readonly now: () => number;
}

/** Sim `QUESTS_ERRORS` code → protocol reason (`forbidden` and unknown codes → `invalid`). */
export function questRejectReasonOf(code: string): QuestRejectReason {
  return Object.hasOwn(QUEST_REJECT_REASONS, code) ? (code as QuestRejectReason) : 'invalid';
}

/** `quest_rejected`; `params` carry only what the text of the reason asks for. */
export function questRejectedMessage(
  action: QuestAction,
  code: string,
  questId?: string,
  params: { level?: number; slots?: number } = {},
): QuestRejectedMessage {
  const reason = questRejectReasonOf(code);
  const message: QuestRejectedMessage = {
    action,
    reason,
    i18nKey: QUEST_REJECT_REASONS[reason].i18nKey,
  };
  if (questId !== undefined) message.questId = questId;
  if (reason === 'level_too_low' && params.level !== undefined) {
    message.params = { level: params.level };
  } else if (reason === 'bag_full' && params.slots !== undefined) {
    message.params = { slots: params.slots };
  }
  return message;
}

export function questEntryOf(questId: string, progress: QuestProgress, coming = false): QuestEntry {
  const entry: QuestEntry = {
    questId,
    period: progress.period,
    stage: progress.stage,
    counts: { ...progress.counts },
  };
  const points = Object.entries(progress.points).filter(([, used]) => used.length > 0);
  if (points.length > 0) {
    entry.points = Object.fromEntries(points.map(([id, used]) => [id, [...used]]));
  }
  if (progress.hunt) entry.hunt = { ...progress.hunt }; // M4.18
  if (coming) entry.coming = true;
  return entry;
}

const rowOf = (questId: string, progress: QuestProgress): ActiveQuestRow => ({
  questId,
  period: progress.period,
  stage: progress.stage,
  counts: { ...progress.counts },
  points: Object.fromEntries(Object.entries(progress.points).map(([id, used]) => [id, [...used]])),
  ...(progress.hunt ? { hunt: { ...progress.hunt } } : {}),
});

const contractsSince = (day: QuestDay): string => questDayBefore(day.day, CONTRACT_DAYS_LOADED);

/**
 * The stored log of a joining character. Never fails a join: any error gives null (= unknown: the
 * log stays closed until a reload on autosave succeeds) and a log line.
 */
export async function loadJoinQuests(
  { content, metrics, log }: Pick<ZoneQuestsDeps, 'content' | 'metrics' | 'log'>,
  repository: QuestRepository | null,
  characterId: string,
  nowMs = Date.now(),
): Promise<StoredQuestLog | null> {
  if (!repository || !content.quests) return EMPTY_QUEST_LOG;
  try {
    return await repository.load(characterId, {
      contractsSince: contractsSince(questDay(nowMs, content.quests.rules.daily)),
    });
  } catch (err) {
    metrics.quests.storeErrors.inc({ op: 'load' });
    log.error(
      { err: loggableError(err), characterId },
      'zone join: loading the quests failed, the log stays closed until a reload succeeds',
    );
    return null;
  }
}

/** What happened to one quest of one entity in the current step. */
interface StepChange {
  accepted: boolean;
  /** Periods under which it was abandoned. */
  abandoned: string[];
  stage: boolean;
}

export class ZoneQuests {
  private readonly writes: QuestWrites;
  private readonly enabled: boolean;
  private day: QuestDay = { day: '', endsAtMs: Infinity };
  /** Rows loaded in onAuth per character id until its entity spawned; null = the load failed. */
  private readonly staged = new Map<string, { rows: StoredQuestLog | null; readAtMs: number }>();
  /** Characters whose log is closed → entity (a load runs, or failed and is retried on autosave). */
  private readonly closed = new Map<string, EntityId>();
  /** Loads in flight: character id → the entity they are for. */
  private readonly reloading = new Map<string, EntityId>();
  /** Restore and day commands of this or the previous step. */
  private readonly restores = new Map<Command, EntityId>();
  /** Stored ids without a quest in the content that were logged already (M6.1.md §3 rule 12). */
  private readonly unknownLogged = new Set<string>();
  /** The queued change of a running day; the first day needs no message (every log carries it). */
  private dayCommand: Command | null = null;
  /** Entities still to be told the new contract day, and how many per step. */
  private dayQueue: EntityId[] = [];
  private dayBatch = 1;
  // --- the current step ---
  private changes = new Map<EntityId, Map<string, StepChange>>();
  private completed: SimEvents['quests.completed'][] = [];
  private readonly toSave = new Set<EntityId>();
  /** Character id → sim time at which its bare counters are due. */
  private readonly countersDue = new Map<string, number>();
  private disposed = false;
  /** M4.18: where the rare mobs of the running hunts are. */
  private readonly rare: RareSightings;

  constructor(
    private readonly deps: ZoneQuestsDeps,
    private readonly host: ZoneQuestsHost,
  ) {
    this.enabled = deps.content.quests !== undefined;
    this.rare = new RareSightings(deps, host);
    this.writes = new QuestWrites({
      repository: deps.repository,
      chain: deps.chain,
      onError: (characterId, err) => {
        deps.metrics.quests.storeErrors.inc({ op: 'save' });
        deps.log.error(
          { err: loggableError(err), characterId },
          'storing quest progress failed, retrying on the next autosave',
        );
      },
      now: deps.now,
    });
  }

  /** Subscribes to the sim events and opens the contract day (once per room). */
  subscribe(): void {
    if (!this.enabled) return;
    const { sim, metrics } = this.deps;
    const on = <K extends keyof SimEvents>(type: K, handler: (event: SimEvents[K]) => void) =>
      sim.bus.on(type, (event) => this.guard(type, () => handler(event)));
    // M4.19: the story funnel is about players, not about the server's bots.
    const isPlayer = (entity: EntityId) => !isBot(sim.world, entity);
    on('quests.accepted', ({ entity, questId }) => {
      if (isPlayer(entity)) metrics.quests.accepted.inc({ category: this.categoryOf(questId) });
      this.changeOf(entity, questId).accepted = true;
    });
    on('quests.progressed', ({ entity, questId }) => void this.changeOf(entity, questId));
    on('quests.hunt_counted', ({ entity, questId }) => void this.changeOf(entity, questId)); // M4.18
    on('quests.stage_changed', ({ entity, questId }) => {
      this.changeOf(entity, questId).stage = true;
    });
    on('quests.abandoned', ({ entity, questId, period }) => {
      if (isPlayer(entity)) metrics.quests.abandoned.inc({ category: this.categoryOf(questId) });
      this.changeOf(entity, questId).abandoned.push(period);
    });
    on('quests.xp_granted', (event) => this.onXpGranted(event));
    on('quests.completed', (event) => {
      // Every quest pays gold or an item, so an empty reward is XP paid by a restore.
      if (event.currency === 0 && event.items.length === 0) metrics.quests.xpRepaid.inc();
      this.writes.finished(event.characterId, event.questId);
      this.completed.push(event);
    });
    on('quests.turn_in_failed', ({ entity, questId, reason, slotsNeeded }) =>
      this.reject(
        entity,
        'turn_in',
        reason,
        questId,
        slotsNeeded === undefined ? {} : { slots: slotsNeeded },
      ),
    );
    on('quests.use_started', ({ entity }) => this.sendUseState(entity));
    on('quests.use_ended', ({ entity, reason }) =>
      this.host.sendToEntity(entity, 'quest_use_state', {
        objectId: null,
        castMs: 0,
        remainingMs: 0,
        reason,
      }),
    );
    on('quests.resync', ({ entity }) => this.onResync(entity));
    on('inventory.committed', ({ mutation }) => {
      // The bot may have left before its hand-in was committed.
      if (!mutation.quest || this.host.isBotCharacter(mutation.characterId)) return;
      const category = this.categoryOf(mutation.quest.questId);
      metrics.quests.completed.inc({ category });
      if (category === 'main') metrics.quests.mainQuest.inc({ quest: mutation.quest.questId });
    });
    on('spawn.mob_spawned', ({ entity, templateId }) => this.rare.appeared(entity, templateId));
    on('vitals.died', ({ entity }) => this.rare.gone(entity));
    on('spawn.mob_removed', ({ entity }) => this.rare.gone(entity));
    this.openDay();
  }

  // --- join and leave ---------------------------------------------------------------------------

  /**
   * Keeps the rows loaded in onAuth for the character's coming spawn; null = the load failed.
   * `readAtMs` = a moment just before they were read.
   */
  stageJoin(characterId: string, rows: StoredQuestLog | null, readAtMs: number): void {
    if (this.enabled) this.staged.set(characterId, { rows, readAtMs });
  }

  /**
   * Called from the room's `presence.player_entered` handler. `returning` = level and XP come from a
   * `RecentLeave`: the rows of the onAuth may be older than what the old entity still had to write, so
   * the log stays closed until they are read again behind it (M6.1.md §7.3 rule 2). The same when a
   * write of the character finished since that read: the retry of a leave flush that had failed.
   */
  restoreOnSpawn(characterId: string, entity: EntityId, returning: boolean): void {
    if (!this.enabled) return;
    const staged = this.staged.get(characterId);
    this.staged.delete(characterId);
    this.closed.delete(characterId);
    const current =
      staged !== undefined && !returning && !this.writes.writtenSince(characterId, staged.readAtMs);
    if (current && staged.rows) {
      this.queueRestore(characterId, entity, staged.rows);
      return;
    }
    this.closed.set(characterId, entity);
    this.reload(characterId, entity);
  }

  /**
   * After every `self`. A fresh spawn whose rows are at hand gets its log when the restore ran (next
   * step); everybody else gets what the sim has now (closed = `available: false`).
   */
  sendJoinState(client: QuestClient, entity: EntityId, fresh = false): void {
    if (!this.enabled) return;
    const characterId = this.host.characterIdOf(entity);
    if (fresh && characterId !== undefined && !this.closed.has(characterId)) return;
    client.send('quest_log', this.logMessage(entity));
    this.rare.tellAgain(entity);
    const use = questUseStateOf(this.deps.sim.world, entity, this.deps.sim.clock.nowMs);
    if (use.objectId !== null) client.send('quest_use_state', use);
  }

  /** Queues the trusted `quests.cancel_use` (takeover, linger, maintenance). */
  cancelUse(entity: EntityId | null): void {
    if (!this.enabled || entity === null) return;
    const command: Command<QuestCancelUsePayload> = {
      type: QUESTS_COMMANDS.cancelUse,
      actor: null,
      payload: { entity },
    };
    this.deps.sim.enqueue(command);
  }

  /**
   * Everything the entity has goes to the DB, in the character's transaction chain: the start of a
   * combat-logout linger, and `presence.player_left` (the entity still exists while it is handled).
   */
  flush(characterId: string, entity: EntityId | null): void {
    if (!this.enabled || entity === null) return;
    const changes = this.changes.get(entity);
    if (changes) this.keep(characterId, entity, changes);
    this.countersDue.delete(characterId);
    this.writes.flush(characterId);
  }

  /** `presence.player_left`: nothing more will be sent to this entity. */
  leave(characterId: string, entity: EntityId): void {
    this.flush(characterId, entity);
    this.changes.delete(entity);
    this.rare.leave(entity);
    if (this.closed.get(characterId) === entity) this.closed.delete(characterId);
  }

  // --- the step ----------------------------------------------------------------------------------

  /** After every step, after the adapters whose messages come first (inventory). */
  handleTickReport(report: TickReport): void {
    /** Entities that get the whole log in this step anyway. */
    const logged = new Set<EntityId>();
    for (const { command, result } of report.commands) {
      if (command.type === QUESTS_COMMANDS.restore) {
        const entity = this.restores.get(command);
        this.restores.delete(command);
        if (entity === undefined) continue;
        if (result.ok) {
          logged.add(entity);
          continue;
        }
        // Refused for an entity that has just left: nothing to restore.
        const characterId = this.host.characterIdOf(entity);
        if (characterId === undefined) continue;
        this.deps.log.error({ characterId, reason: result.reason }, 'quest restore refused');
        // The log is still closed: read it again on the next autosave.
        this.closed.set(characterId, entity);
        continue;
      }
      if (command === this.dayCommand) {
        this.dayCommand = null;
        this.dayQueue = this.host.playedEntities();
        const steps = DAY_SPREAD_MS / this.deps.tickMs;
        this.dayBatch = Math.max(1, Math.ceil(this.dayQueue.length / steps));
        continue;
      }
      const action = ACTION_OF.get(command.type);
      if (!action || result.ok || command.actor === null) continue;
      const { questId, objectId } = command.payload as { questId?: string; objectId?: string };
      // R2.3: an object of an event asks for the level of its chain.
      const level =
        questId !== undefined
          ? this.minLevelOf(questId)
          : objectId !== undefined
            ? chainOfObject(this.deps.content.events, objectId)?.min_level
            : undefined;
      this.reject(
        command.actor,
        action,
        result.reason,
        questId,
        level === undefined ? {} : { level },
      );
    }
    if (!this.enabled) return;

    const { changes, completed } = this;
    this.changes = new Map();
    this.completed = [];
    for (const [entity, quests] of changes) {
      const characterId = this.host.characterIdOf(entity);
      if (characterId === undefined) continue;
      if (this.keep(characterId, entity, quests)) this.writes.flush(characterId);
      // Taken and dropped in one step: no single change says that, the whole log does.
      if ([...quests.values()].some((c) => c.accepted && c.abandoned.length > 0)) {
        logged.add(entity);
      }
      if (!logged.has(entity)) this.sendUpdates(entity, quests);
    }
    for (const entity of logged) this.sendLog(entity);
    for (const { entity, characterId: _, items, ...rest } of completed) {
      this.host.sendToEntity(entity, 'quest_completed', {
        ...rest,
        items: items.map(({ itemId, qty }) => ({ itemId, qty })),
      });
    }
  }

  /** End of every step: the saves that carry new XP, due counters, the contract day. */
  afterStep(): void {
    if (!this.enabled) return;
    for (const entity of this.toSave) this.host.saveProgress(entity);
    this.toSave.clear();
    const { nowMs } = this.deps.sim.clock;
    for (const [characterId, dueMs] of this.countersDue) {
      if (dueMs > nowMs) continue;
      if (this.writes.writeCounters(characterId)) this.countersDue.delete(characterId);
    }
    if (this.deps.now() >= this.day.endsAtMs) this.openDay();
    for (const entity of this.dayQueue.splice(0, this.dayBatch)) this.sendLog(entity);
    this.rare.afterStep();
  }

  /** Autosave tick: writes everything that waits and loads the logs that are still closed. */
  autosave(): void {
    if (!this.enabled) return;
    for (const characterId of this.writes.dirty()) this.writes.writeCounters(characterId);
    for (const [characterId, entity] of this.closed) this.reload(characterId, entity);
  }

  /**
   * Drain and shutdown: resolves once every quest write settled and what had failed earlier was tried
   * once more. Never rejects.
   */
  async settled(): Promise<void> {
    const characterIds = await this.writes.finish();
    if (characterIds.length === 0) return;
    this.deps.log.error(
      { characterIds },
      'quest progress could not be stored before the drain ended',
    );
  }

  dispose(): void {
    this.disposed = true;
  }

  // --- loading -----------------------------------------------------------------------------------

  /** The DB knows more than the log: the sim closed it, what it held is written, then all is read. */
  private onResync(entity: EntityId): void {
    const characterId = this.host.characterIdOf(entity);
    if (characterId === undefined) return;
    this.deps.log.warn({ characterId }, 'quest log out of sync: reading it again');
    const changes = this.changes.get(entity);
    if (changes) this.keep(characterId, entity, changes);
    this.changes.delete(entity);
    this.closed.set(characterId, entity);
    this.sendLog(entity);
    this.reload(characterId, entity);
  }

  /**
   * Reads the log behind every queued transaction of the character, after writing what is still
   * missing in the DB, and queues the complete `quests.restore`. One load per entity at a time; on
   * failure the log stays closed until the next autosave.
   */
  private reload(characterId: string, entity: EntityId): void {
    const { chain, repository, metrics, log } = this.deps;
    if (this.disposed || this.reloading.get(characterId) === entity) return;
    this.reloading.set(characterId, entity);
    chain
      .runExclusive(characterId, async () => {
        await this.writes.write(characterId);
        return repository.load(characterId, { contractsSince: contractsSince(this.day) });
      })
      .then(
        (rows) => {
          if (this.disposed || this.closed.get(characterId) !== entity) return;
          this.closed.delete(characterId);
          if (this.host.characterIdOf(entity) !== characterId) return;
          this.queueRestore(characterId, entity, rows);
        },
        (err: unknown) => {
          metrics.quests.storeErrors.inc({ op: 'load' });
          log.warn(
            { err: loggableError(err), characterId },
            'loading the quests failed, retrying on the next autosave',
          );
        },
      )
      .finally(() => {
        if (this.reloading.get(characterId) === entity) this.reloading.delete(characterId);
      });
  }

  /** `quests.restore` with the stored rows, what is not stored yet, and the XP still to be paid. */
  private queueRestore(characterId: string, entity: EntityId, stored: StoredQuestLog): void {
    const log = mergeQuestLog(stored, this.writes.pendingOf(characterId));
    this.logUnknown(log);
    const marks = this.host.xpMarksOf(entity);
    const command: Command<QuestRestorePayload> = {
      type: QUESTS_COMMANDS.restore,
      actor: null,
      payload: {
        entity,
        active: log.active.map(({ questId, period, stage, counts, points, hunt }) => ({
          questId,
          period,
          stage,
          counts: { ...counts },
          points: Object.fromEntries(Object.entries(points).map(([id, used]) => [id, [...used]])),
          ...(hunt ? { hunt: { ...hunt } } : {}),
        })),
        done: [...log.done],
        doneToday: log.contractsDone.map(({ questId, period }) => ({ questId, period })),
        // Rule 1 of M6.1.md §7.3: what the level of this entity already contains is never paid again.
        unpaid: log.unpaid.filter((row) => !marks?.has(row)).map((row) => ({ ...row })),
      },
    };
    this.restores.set(command, entity);
    this.deps.sim.enqueue(command);
  }

  /** A quest that left the content is left out of the log (its row stays): one log line per id. */
  private logUnknown({ active, done }: StoredQuestLog): void {
    const { quests } = this.deps.content;
    if (!quests) return;
    const ids = [...active.map(({ questId }) => questId), ...done].filter(
      (id) => !this.unknownLogged.has(id) && !questTaskOf(quests, id),
    );
    if (ids.length === 0) return;
    for (const id of ids) this.unknownLogged.add(id);
    this.deps.log.warn(
      { questIds: ids },
      'stored quests are not in the content: left out of the log',
    );
  }

  // --- changes and messages ------------------------------------------------------------------------

  private onXpGranted(event: SimEvents['quests.xp_granted']): void {
    const { entity, questId, period, xp } = event;
    this.deps.metrics.quests.xp.inc({ category: this.categoryOf(questId) }, xp);
    const key: QuestRowKey = { questId, period };
    const marks = this.host.xpMarksOf(entity);
    // Without marks the next save would store the XP and leave the row unpaid (XP twice).
    if (!marks) throw new Error(`quest XP for entity ${entity} without a binding`);
    marks.add(key);
    this.toSave.add(entity);
  }

  private changeOf(entity: EntityId, questId: string): StepChange {
    let quests = this.changes.get(entity);
    if (!quests) {
      quests = new Map();
      this.changes.set(entity, quests);
    }
    let change = quests.get(questId);
    if (!change) {
      change = { accepted: false, abandoned: [], stage: false };
      quests.set(questId, change);
    }
    return change;
  }

  /**
   * Hands the changes of a step to the writer, as the log is NOW (a quest that is not in it any more
   * was finished: its transaction took care of the row). True = worth writing at once.
   */
  private keep(
    characterId: string,
    entity: EntityId,
    quests: ReadonlyMap<string, StepChange>,
  ): boolean {
    const active = questLogOf(this.deps.sim.world, entity)?.active;
    const remove: QuestRowKey[] = [];
    const insert: ActiveQuestRow[] = [];
    const update: ActiveQuestRow[] = [];
    let urgent = false;
    for (const [questId, change] of quests) {
      for (const period of change.abandoned) remove.push({ questId, period });
      const progress = active?.get(questId);
      if (progress) (change.accepted ? insert : update).push(rowOf(questId, progress));
      if (change.accepted || change.stage || change.abandoned.length > 0) urgent = true;
    }
    const changes: QuestLogChanges = { remove, insert, update };
    this.writes.add(characterId, changes);
    if (!urgent && update.length > 0 && !this.countersDue.has(characterId)) {
      this.countersDue.set(characterId, this.deps.sim.clock.nowMs + COUNTER_WRITE_MS);
    }
    return urgent;
  }

  /** At most one `quest_update` per quest: abandoned > accepted > stage > progress. */
  private sendUpdates(entity: EntityId, quests: ReadonlyMap<string, StepChange>): void {
    const active = questLogOf(this.deps.sim.world, entity)?.active;
    for (const [questId, change] of quests) {
      const progress = active?.get(questId);
      if (!progress) {
        // Not abandoned and not there = finished in this step: `quest_completed` says it.
        if (change.abandoned.length > 0) {
          this.host.sendToEntity(entity, 'quest_update', {
            change: 'abandoned',
            questId,
            entry: null,
          });
        }
        continue;
      }
      const kind: QuestChange = change.accepted ? 'accepted' : change.stage ? 'stage' : 'progress';
      this.host.sendToEntity(entity, 'quest_update', {
        change: kind,
        questId,
        entry: questEntryOf(questId, progress, this.isComing(entity, questId)),
      });
    }
  }

  /** M4.18: the rare mob of this hunt was called a moment ago. */
  private isComing(entity: EntityId, questId: string): boolean {
    const { sim, content } = this.deps;
    return isHuntComing({ world: sim.world, content }, entity, questId);
  }

  private sendLog(entity: EntityId): void {
    if (this.deps.sim.world.exists(entity)) {
      this.host.sendToEntity(entity, 'quest_log', this.logMessage(entity));
      this.rare.tellAgain(entity);
    }
  }

  private logMessage(entity: EntityId): QuestLogMessage {
    const { world } = this.deps.sim;
    const log = questLogOf(world, entity);
    const day = questDayOf(world);
    const base = {
      day,
      resetInS: Math.max(0, Math.ceil((this.day.endsAtMs - this.deps.now()) / 1000)),
    };
    if (!log || log.unknown) {
      return { available: false, ...base, acceptedToday: 0, active: [], done: [], doneToday: [] };
    }
    const doneToday = [...log.doneToday].filter(([, period]) => day !== '' && period === day);
    return {
      available: true,
      ...base,
      acceptedToday: log.acceptedToday,
      active: [...log.active]
        .slice(0, QUEST_LIMITS.maxActive)
        .map(([questId, progress]) =>
          questEntryOf(questId, progress, this.isComing(entity, questId)),
        ),
      done: [...log.done].slice(-QUEST_LIMITS.maxDone),
      doneToday: doneToday.map(([questId]) => questId).slice(-QUEST_LIMITS.maxDoneToday),
    };
  }

  private sendUseState(entity: EntityId): void {
    const { world, clock } = this.deps.sim;
    this.host.sendToEntity(entity, 'quest_use_state', questUseStateOf(world, entity, clock.nowMs));
  }

  private reject(
    entity: EntityId,
    action: QuestAction,
    code: string,
    questId?: string,
    params: { level?: number; slots?: number } = {},
  ): void {
    const message = questRejectedMessage(action, code, questId, params);
    this.deps.metrics.quests.rejected.inc({ action, reason: message.reason });
    this.host.sendToEntity(entity, 'quest_rejected', message);
  }

  // --- the contract day ------------------------------------------------------------------------------

  /** Computes the current contract day and tells the sim; the players follow after its command. */
  private openDay(): void {
    const { content, sim, now, log } = this.deps;
    if (!content.quests) return;
    const next = questDay(now(), content.quests.rules.daily);
    const first = this.day.day === '';
    this.day = next;
    const command: Command<QuestDayChangedPayload> = {
      type: QUESTS_COMMANDS.dayChanged,
      actor: null,
      payload: { day: next.day },
    };
    sim.enqueue(command);
    if (first) return;
    this.dayCommand = command;
    log.info({ day: next.day }, 'new contract day');
  }

  // --- content lookups ----------------------------------------------------------------------------------

  private categoryOf(questId: string): string {
    const { quests } = this.deps.content;
    const task = quests && questTaskOf(quests, questId);
    return task ? (isContractId(questId) ? 'contract' : task.kind) : UNKNOWN_LABEL;
  }

  private minLevelOf(questId: string): number | undefined {
    const { quests } = this.deps.content;
    return (quests && questTaskOf(quests, questId))?.minLevel;
  }

  /** Sim event handlers must never throw into `sim.step()`. */
  private guard(label: string, fn: () => void): void {
    try {
      fn();
    } catch (err) {
      this.deps.log.error({ err: loggableError(err), event: label }, 'quest event handler failed');
    }
  }
}
