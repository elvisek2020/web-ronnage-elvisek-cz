/**
 * M6.2 "Větší svět" (ADR 0040, docs/milestones/M6.2.md §6.6): the room adapter of the sim modules
 * `discovery` and `travel`, like ZoneEvents (zone-events.ts). It
 *
 * - loads the stored discoveries in onAuth (`loadJoinDiscoveries`; any failure = only the
 *   `known_by_default` stones, never a join error). After a failed load the restore says
 *   `unknown: true`, so the sim pauses the character's discovery scan (a stored landmark must not
 *   pay its XP again); every autosave retries the load and a successful one queues a complete
 *   restore that resumes the scan;
 * - queues `discovery.restore` for every spawned entity (from `presence.player_entered`, so it runs
 *   at the start of the next tick; the sim's scan skips the spawn tick) and answers it with
 *   `discoveries`;
 * - sends `discoveries` and `travel_state` after every `self` (takeover, reconnection: at once from
 *   the sim);
 * - turns `waystone_travel` into `travel.start`, R2.4: `portal_use` into `travel.portal` (the protocol `seq` is kept here and echoed in
 *   `travel_rejected`) and refused commands into `travel_rejected` (`cooldown` with
 *   `params.seconds`);
 * - persists every `discovery.found` (`DiscoveryRepository.add`, one insert per character and tick,
 *   `ON CONFLICT DO NOTHING`) and sends `discovery_found` once the insert settled; failed rows stay
 *   in memory, are merged into a later restore of the character in this process and retried on
 *   every autosave until stored;
 * - P1: a find of the ebb goes the same way, but its owner hears of it (`find_found`) only once it is stored, however late; `finds` (what he
 *   has, where today's lies) follows every `discoveries`, every find and the change of the day;
 * - forwards `travel.started` / `travel.ended` as `travel_state` (D1b: also of „Sejít se“, `meet`), counts respawn points, and queues
 *   `travel.cancel` for takeover, combat-logout linger and maintenance drain;
 * - after each step updates the dormant mob gauge and the A* window histogram.
 *
 * A teleport (`movement.teleported`, reasons `travel` and `respawn`) needs nothing here: like
 * `gm.teleported` the position change reaches the state projection and AOI in the same tick, and
 * the owner's client snaps (jump > STEER_SNAP_M); the sim already ended path and steering, whose
 * `steer_ack {active: false}` goes out as usual.
 */
import type { ContentBundle } from '@ronnage/content-schema';
import {
  TRAVEL_REJECT_REASONS,
  type PortalUseMessage,
  type ServerMessages,
  type TravelEndReason,
  type TravelRejectedMessage,
  type TravelRejectReason,
  type TravelStateMessage,
  type WaystoneTravelMessage,
} from '@ronnage/protocol';
import {
  areFindsKnown,
  DISCOVERY_COMMANDS,
  discoveriesOf,
  dormantMobCount,
  drainPathWindowSamples,
  findsOf,
  isBot,
  openFindOf,
  Player,
  questDayOf,
  QUESTS_COMMANDS,
  TRAVEL_COMMANDS,
  travelStateOf,
  type Command,
  type DiscoveryRestorePayload,
  type EntityId,
  type SIM_DISCOVERY_KINDS,
  type SIM_TRAVEL_END_REASONS,
  type SimEvents,
  type Simulation,
  type TickReport,
  type TravelCancelPayload,
  type TravelPortalPayload,
  type TravelStartPayload,
} from '@ronnage/sim';
import { questDay } from '../characters/quest-day';
import type { CharacterRecord } from '../characters/types';
import type { DiscoveryRepository, DiscoveryRow } from '../characters/discoveries';
import { type Logger, loggableError } from '../logger';
import type { ServerMetrics } from '../metrics';
import type { DISCOVERY_KINDS, TRAVEL_END_REASONS } from '@ronnage/protocol';

// --- compile-time guard: the sim mirrors the protocol vocabulary (docs/milestones/M6.2.md §5) ----

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
/** P1: a `find` has messages of its own (`find_found`). */
type PlaceKind = Exclude<(typeof SIM_DISCOVERY_KINDS)[number], 'find'>;
const KINDS_MATCH: Same<PlaceKind, (typeof DISCOVERY_KINDS)[number]> = true;
const END_REASONS_MATCH: Same<typeof SIM_TRAVEL_END_REASONS, typeof TRAVEL_END_REASONS> = true;
void [KINDS_MATCH, END_REASONS_MATCH];

/** Sends typed server messages (a Colyseus client). */
export interface WorldClient {
  send<T extends keyof ServerMessages>(type: T, message: ServerMessages[T]): void;
}

/** What the room provides (features/world/feature.ts). */
export interface ZoneWorldHost {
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
  /** Epoch ms. */
  now(): number;
}

export interface ZoneWorldDeps {
  readonly zoneId: string;
  readonly content: ContentBundle;
  readonly sim: Simulation;
  readonly repository: DiscoveryRepository;
  readonly metrics: ServerMetrics;
  readonly log: Logger;
}

/** Sim `TRAVEL_ERRORS` code → protocol reason (`invalid_actor`, `invalid_payload`, `disabled` → `invalid`). */
export function travelRejectReasonOf(code: string): TravelRejectReason {
  return code !== 'invalid' && Object.hasOwn(TRAVEL_REJECT_REASONS, code)
    ? (code as TravelRejectReason)
    : 'invalid';
}

/** `travel_rejected` for a refused `travel.start` (`cooldownMs` only used for `cooldown`). */
export function travelRejectedMessage(
  code: string,
  seq: number | undefined,
  cooldownMs: number,
): TravelRejectedMessage {
  const reason = travelRejectReasonOf(code);
  const message: TravelRejectedMessage = {
    reason,
    i18nKey: TRAVEL_REJECT_REASONS[reason].i18nKey,
  };
  if (reason === 'cooldown')
    message.params = { seconds: Math.max(1, Math.ceil(cooldownMs / 1000)) };
  if (seq !== undefined) message.seq = seq;
  return message;
}

/**
 * M6.2 (§6.6): the joining character's stored discoveries. Never fails a join: any error gives
 * `null` (= unknown: the session starts with only the `known_by_default` stones and a paused scan,
 * `ZoneWorld.restoreOnSpawn`) and a log line.
 */
export async function loadJoinDiscoveries(
  repository: DiscoveryRepository | null,
  character: CharacterRecord,
  zoneId: string,
  log: Logger,
): Promise<DiscoveryRow[] | null> {
  if (!repository) return [];
  try {
    return await repository.load(character.id, zoneId);
  } catch (err) {
    log.error(
      { err: loggableError(err), characterId: character.id },
      'zone join: loading the discoveries failed, scan paused until a reload succeeds',
    );
    return null;
  }
}

/** P1: the simulation hears of a new day at most this late (ms). */
const LATE_DAY_MS = 600_000;

const rowKey = (row: DiscoveryRow) => `${row.kind}:${row.refId}`;

/** Character id → `rowKey` → row. */
type RowsByCharacter = Map<string, Map<string, DiscoveryRow>>;

/** Adds rows to those of a character. */
function keep(map: RowsByCharacter, characterId: string, rows: readonly DiscoveryRow[]): void {
  const kept = map.get(characterId) ?? new Map<string, DiscoveryRow>();
  for (const row of rows) kept.set(rowKey(row), row);
  map.set(characterId, kept);
}

/** A found discovery waiting for its insert (and the owner's `discovery_found`). */
interface FoundRow {
  readonly entity: EntityId;
  readonly row: DiscoveryRow;
  readonly xp: number;
}

export class ZoneWorld {
  /** Restore commands of this or the previous step → entity (answered with `discoveries`). */
  private readonly restores = new Map<Command, EntityId>();
  /** `travel.start` and `travel.portal` commands queued from the client → its `seq`. */
  private readonly starts = new Map<Command, number | undefined>();
  /** Discoveries of the current step per character (flushed after the step, one insert each). */
  private found = new Map<string, FoundRow[]>();
  /** Rows not yet confirmed stored per character id (merged into restores, retried on autosave). */
  private readonly unsaved: RowsByCharacter = new Map();
  /**
   * Rows stored since the last and since the last but one autosave: whoever comes back while his insert runs may have been read before it, and a
   * restore without them would lay the find of the day out again (and pay the XP of a place twice).
   */
  private justStored: [recent: RowsByCharacter, older: RowsByCharacter] = [new Map(), new Map()];
  /** P1: where a character with an unsaved find is now; it hears of it once it is stored. */
  private readonly finders = new Map<string, EntityId>();
  /**
   * Rows loaded in onAuth per character id, until its entity spawned (`restoreOnSpawn`); null =
   * the load failed (the stored set is unknown).
   */
  private readonly staged = new Map<string, readonly DiscoveryRow[] | null>();
  /** Spawned characters whose stored set is unknown → entity (load retried on every autosave). */
  private readonly unloaded = new Map<string, EntityId>();
  /** Characters with a reload in flight. */
  private readonly reloading = new Set<string>();
  /** Running insert chain per character id (inserts of one character run one after another). */
  private readonly chains = new Map<string, Promise<void>>();
  private disposed = false;

  constructor(
    private readonly deps: ZoneWorldDeps,
    private readonly host: ZoneWorldHost,
  ) {}

  /** Subscribes to the sim events (call once, after the room's own presence handlers). */
  subscribe(): void {
    const { bus } = this.deps.sim;
    bus.on('discovery.found', (event) => this.guard('discovery.found', () => this.onFound(event)));
    bus.on('travel.started', (event) =>
      this.guard('travel.started', () => this.onTravelStarted(event)),
    );
    bus.on('travel.ended', (event) => this.guard('travel.ended', () => this.onTravelEnded(event)));
    bus.on('travel.respawn_point', (event) =>
      this.guard('travel.respawn_point', () =>
        this.deps.metrics.world.respawnPoints.inc({ point: event.pointId }),
      ),
    );
  }

  /**
   * Keeps the rows loaded in onAuth for the character's coming spawn (room `spawn`); null = the
   * load failed.
   */
  stageJoin(characterId: string, loaded: readonly DiscoveryRow[] | null): void {
    this.staged.set(characterId, loaded);
  }

  /**
   * Called from the room's `presence.player_entered` handler: queues `discovery.restore` with the
   * staged rows loaded in onAuth plus the rows of this character still waiting for their insert
   * (a quick rejoin may have read the DB before them). A failed load (staged null) restores with
   * `unknown: true` and remembers the character for the autosave reload.
   */
  restoreOnSpawn(characterId: string, entity: EntityId): void {
    const staged = this.staged.get(characterId);
    this.staged.delete(characterId);
    const unknown = staged === null;
    if (unknown) this.unloaded.set(characterId, entity);
    else this.unloaded.delete(characterId);
    if (this.finders.has(characterId)) this.finders.set(characterId, entity);
    this.queueRestore(characterId, entity, staged ?? [], unknown);
  }

  /** Queues `discovery.restore` with `loaded` plus the character's rows still waiting for their insert or stored a moment ago. */
  private queueRestore(
    characterId: string,
    entity: EntityId,
    loaded: readonly DiscoveryRow[],
    unknown: boolean,
  ): void {
    const rows = new Map<string, DiscoveryRow>();
    // What was read wins over what is only remembered.
    for (const map of [...this.justStored, this.unsaved])
      for (const [key, row] of map.get(characterId) ?? []) rows.set(key, row);
    for (const row of loaded) rows.set(rowKey(row), row);
    const payload: DiscoveryRestorePayload = { entity, waystones: [], landmarks: [] };
    for (const row of rows.values()) {
      if (row.kind === 'waystone') payload.waystones.push(row.refId);
      else if (row.kind === 'landmark') payload.landmarks.push(row.refId);
      else (payload.finds ??= []).push({ id: row.refId, day: this.dayOf(row.foundAtMs) });
    }
    if (unknown) payload.unknown = true;
    const command: Command<DiscoveryRestorePayload> = {
      type: DISCOVERY_COMMANDS.restore,
      actor: null,
      payload,
    };
    this.restores.set(command, entity);
    this.deps.sim.enqueue(command);
  }

  /** P1: the day a find belongs to: the one of the contracts (04:00 in Prague), so everything new comes at one hour. */
  private dayOf(foundAtMs = this.host.now()): string {
    const daily = this.deps.content.quests?.rules.daily;
    return daily ? questDay(foundAtMs, daily).day : new Date(foundAtMs).toISOString().slice(0, 10);
  }

  /** P1: the moment to store for a find of `day`: now, or the end of that day when the simulation has not heard of the new one yet. */
  private foundAt(day: string | undefined): number {
    const now = this.host.now();
    const daily = this.deps.content.quests?.rules.daily;
    if (!daily || day === undefined || day === this.dayOf(now)) return now;
    const before = questDay(now - LATE_DAY_MS, daily);
    return before.day === day ? before.endsAtMs - 1 : now;
  }

  /** P1: what the character has and where today's find lies; not in a zone without finds, for a bot, or while nobody knows. */
  private sendFinds(entity: EntityId): void {
    const { content, sim, zoneId } = this.deps;
    const finds = content.zones[zoneId]?.tide?.finds;
    if (!finds || !areFindsKnown(sim, entity) || isBot(sim.world, entity)) return;
    const { ids } = findsOf(sim.world, entity);
    this.host.sendToEntity(entity, 'finds', {
      found: finds.ids.filter((id) => ids.includes(id)),
      place: openFindOf(sim, entity, questDayOf(sim.world))?.place ?? null,
    });
  }

  /**
   * After a `self` of a takeover or reconnection (the entity already has its discoveries): sends
   * `discoveries` and `travel_state` now. A fresh spawn gets `travel_state` now and `discoveries`
   * when its restore ran (`fresh`).
   */
  sendJoinState(client: WorldClient, entity: EntityId, fresh = false): void {
    if (!fresh) {
      client.send('discoveries', this.discoveriesMessage(entity));
      this.sendFinds(entity);
    }
    client.send('travel_state', this.travelState(entity));
  }

  /** `waystone_travel` of the client controlling `actor` (already Zod-validated and rate limited). */
  handleTravel(actor: EntityId, message: WaystoneTravelMessage): void {
    const command: Command<TravelStartPayload> = {
      type: TRAVEL_COMMANDS.start,
      actor,
      payload: { to: message.to },
    };
    this.starts.set(command, message.seq);
    this.deps.sim.enqueue(command);
  }

  /** R2.4: `portal_use` of the client controlling `actor`. */
  handlePortal(actor: EntityId, { portalId, seq }: PortalUseMessage): void {
    const command: Command<TravelPortalPayload> = {
      type: TRAVEL_COMMANDS.portal,
      actor,
      payload: { portalId },
    };
    this.starts.set(command, seq);
    this.deps.sim.enqueue(command);
  }

  /**
   * Queues the trusted `travel.cancel` (takeover, combat-logout linger, maintenance drain). A
   * running channel ends `cancelled`; no-op otherwise.
   */
  cancelTravel(entity: EntityId | null): void {
    if (entity === null) return;
    const command: Command<TravelCancelPayload> = {
      type: TRAVEL_COMMANDS.cancel,
      actor: null,
      payload: { entity },
    };
    this.deps.sim.enqueue(command);
  }

  /** Command outcomes of the last step: restore answers and refused travel starts. */
  handleTickReport(report: TickReport): void {
    const { metrics } = this.deps;
    for (const { command, result } of report.commands) {
      if (command.type === DISCOVERY_COMMANDS.restore) {
        const entity = this.restores.get(command);
        if (entity === undefined) continue;
        this.restores.delete(command);
        if (result.ok) {
          this.host.sendToEntity(entity, 'discoveries', this.discoveriesMessage(entity));
          this.sendFinds(entity);
        } else this.deps.log.warn({ entity, reason: result.reason }, 'discovery restore refused');
        continue;
      }
      if (command.type === QUESTS_COMMANDS.dayChanged && result.ok) {
        // Whoever has just come hears of it once what he has stored is known.
        const waiting = new Set(this.restores.values());
        for (const entity of this.deps.sim.world.query(Player))
          if (!waiting.has(entity)) this.sendFinds(entity);
        continue;
      }
      if (!this.starts.has(command)) continue;
      const seq = this.starts.get(command);
      this.starts.delete(command);
      if (result.ok || command.actor === null) continue;
      const cooldownMs = travelStateOf(
        this.deps.sim.world,
        command.actor,
        this.deps.sim.clock.nowMs,
      ).cooldownMs;
      const message = travelRejectedMessage(result.reason, seq, cooldownMs);
      if (command.type === TRAVEL_COMMANDS.start) {
        metrics.world.waystoneRejects.inc({ reason: message.reason });
        metrics.world.waystoneTravels.inc({ result: 'rejected' });
      }
      this.host.sendToEntity(command.actor, 'travel_rejected', message);
    }
  }

  /** After every step: persists the step's discoveries, then the gauges. */
  afterStep(): void {
    const { metrics, zoneId, sim } = this.deps;
    const found = this.found;
    this.found = new Map();
    for (const [characterId, rows] of found) this.persist(characterId, rows);
    if (sim.clock.tick % 10 === 0) {
      metrics.world.mobsDormant.set({ zone: zoneId }, dormantMobCount(sim.world));
    }
    for (const cells of drainPathWindowSamples(sim.world)) {
      metrics.world.pathWindowCells.observe({ zone: zoneId }, cells);
    }
  }

  /**
   * Autosave tick: retries every unsaved row (the sim emits each discovery only once) and the load
   * of every character whose stored set is unknown.
   */
  autosave(): void {
    this.reloadUnknown();
    this.justStored = [new Map(), this.justStored[0]];
    for (const [characterId, rows] of this.unsaved) {
      if (rows.size > 0 && !this.chains.has(characterId)) this.persistAgain(characterId, rows);
    }
  }

  /**
   * Resolves once every running insert settled and what had failed was tried once more (drain, shutdown: no autosave comes any more,
   * and the level with the XP of the place is stored). Never rejects.
   */
  async settled(): Promise<void> {
    await Promise.all(this.chains.values());
    for (const [characterId, rows] of this.unsaved)
      if (rows.size > 0) this.persistAgain(characterId, rows);
    await Promise.all(this.chains.values());
  }

  dispose(): void {
    this.disposed = true;
    this.deps.metrics.world.mobsDormant.remove({ zone: this.deps.zoneId });
  }

  // --- internals ------------------------------------------------------------------------------

  /**
   * Retries the load of every spawned character whose stored set is unknown (one load per
   * character at a time). Success queues a complete restore, which resumes the sim's scan; a
   * character that left meanwhile is forgotten.
   */
  private reloadUnknown(): void {
    const { repository, zoneId, log } = this.deps;
    for (const [characterId, entity] of this.unloaded) {
      if (this.reloading.has(characterId)) continue;
      if (this.host.characterIdOf(entity) !== characterId) {
        this.unloaded.delete(characterId);
        continue;
      }
      this.reloading.add(characterId);
      repository
        .load(characterId, zoneId)
        .then(
          (rows) => {
            if (this.disposed || this.unloaded.get(characterId) !== entity) return;
            this.unloaded.delete(characterId);
            if (this.host.characterIdOf(entity) !== characterId) return;
            this.queueRestore(characterId, entity, rows, false);
          },
          (err: unknown) => {
            log.warn(
              { err: loggableError(err), characterId },
              'reloading the discoveries failed, retrying on the next autosave',
            );
          },
        )
        .finally(() => this.reloading.delete(characterId));
    }
  }

  private discoveriesMessage(entity: EntityId): ServerMessages['discoveries'] {
    const { waystones, landmarks } = discoveriesOf(this.deps.sim.world, this.deps.content, entity);
    return { waystones: [...waystones], landmarks: [...landmarks] };
  }

  /** `ended` = the channel that is just over. */
  private travelState(
    entity: EntityId,
    ended?: { reason: TravelEndReason; portal?: true; meet?: true },
  ): TravelStateMessage {
    const state = travelStateOf(this.deps.sim.world, entity, this.deps.sim.clock.nowMs);
    const message: TravelStateMessage = {
      to: state.to,
      castMs: state.castMs,
      remainingMs: state.remainingMs,
      cooldownMs: state.cooldownMs,
    };
    if (state.portal ?? ended?.portal) message.portal = true;
    if (state.meet ?? ended?.meet) message.meet = true; // D1b
    if (ended) message.reason = ended.reason;
    return message;
  }

  private onFound(event: SimEvents['discovery.found']): void {
    const { kind } = event;
    this.deps.metrics.world.discoveries.inc({ kind });
    const characterId = this.host.characterIdOf(event.entity);
    if (characterId === undefined) {
      this.deps.log.warn({ entity: event.entity, id: event.id }, 'discovery of an unknown entity');
      return;
    }
    const row: DiscoveryRow = {
      kind,
      refId: event.id,
      ...(kind === 'find' && { foundAtMs: this.foundAt(event.day) }),
    };
    if (kind === 'find') this.finders.set(characterId, event.entity);
    keep(this.unsaved, characterId, [row]);
    const list = this.found.get(characterId);
    const found: FoundRow = { entity: event.entity, row, xp: event.xp };
    if (list) list.push(found);
    else this.found.set(characterId, [found]);
  }

  /**
   * One insert per call, chained per character. On success the rows leave `unsaved`; either way
   * the owner then gets `discovery_found` for the rows found in this step (`notify`): the
   * discovery is real for the session (the sim knows it) and a failed insert is retried. P1: a find is told only once it is stored,
   * so a failed one with the retry.
   */
  private persist(characterId: string, found: readonly FoundRow[], notify = true): void {
    const { repository, zoneId, log, metrics } = this.deps;
    const rows = found.map((f) => f.row);
    const previous = this.chains.get(characterId) ?? Promise.resolve();
    const chain = previous
      .then(() => repository.add(characterId, zoneId, rows))
      .then(
        () => {
          const pending = this.unsaved.get(characterId);
          for (const row of rows) pending?.delete(rowKey(row));
          if (pending?.size === 0) this.unsaved.delete(characterId);
          keep(this.justStored[0], characterId, rows);
          this.tellFinds(characterId, rows);
        },
        (err: unknown) => {
          metrics.world.discoveryWriteFailures.inc();
          log.error(
            { err: loggableError(err), characterId, rows: rows.length },
            'storing discoveries failed, retrying on the next autosave',
          );
          // It lies there no more, although nobody says „found“ yet.
          const finder = this.finders.get(characterId);
          if (notify && !this.disposed && finder !== undefined) this.sendFinds(finder);
        },
      )
      .then(() => {
        if (!notify || this.disposed) return;
        for (const { entity, row, xp } of found) {
          const { kind, refId: id } = row;
          if (kind !== 'find') this.host.sendToEntity(entity, 'discovery_found', { kind, id, xp });
        }
      })
      .finally(() => {
        if (this.chains.get(characterId) === chain) this.chains.delete(characterId);
      });
    this.chains.set(characterId, chain);
  }

  private persistAgain(characterId: string, rows: ReadonlyMap<string, DiscoveryRow>): void {
    const found = [...rows.values()].map((row) => ({ entity: 0, row, xp: 0 }));
    this.persist(characterId, found, false);
  }

  /** P1: stored now. Its owner may be somewhere else than when he found it, or gone. */
  private tellFinds(characterId: string, rows: readonly DiscoveryRow[]): void {
    const finds = rows.filter(({ kind }) => kind === 'find');
    const entity = this.finders.get(characterId);
    if (finds.length === 0 || entity === undefined) return;
    if (![...(this.unsaved.get(characterId)?.values() ?? [])].some(({ kind }) => kind === 'find'))
      this.finders.delete(characterId);
    if (this.disposed || this.host.characterIdOf(entity) !== characterId) return;
    for (const { refId: id } of finds) this.host.sendToEntity(entity, 'find_found', { id });
    this.sendFinds(entity);
  }

  private onTravelStarted(event: SimEvents['travel.started']): void {
    this.host.sendToEntity(event.entity, 'travel_state', this.travelState(event.entity));
  }

  private onTravelEnded(event: SimEvents['travel.ended']): void {
    const { entity, meet, to, portal } = event;
    const { world, encounters } = this.deps.metrics;
    const result = event.reason === 'arrived' ? 'arrived' : 'interrupted';
    if (portal) encounters.portals.inc({ portal: to, result });
    // D1b: „Sejít se“ is counted by the feature `party`.
    else if (!meet) world.waystoneTravels.inc({ result });
    this.host.sendToEntity(entity, 'travel_state', this.travelState(entity, event));
  }

  /** Sim event handlers must never throw into `sim.step()`. */
  private guard(label: string, fn: () => void): void {
    try {
      fn();
    } catch (err) {
      this.deps.log.error({ err: loggableError(err), event: label }, 'world event handler failed');
    }
  }
}
